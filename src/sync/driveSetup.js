import { withVaultOperation } from '../vault/queue.js';
import { decryptRecord, decryptPayloadWithKey, encryptEntries, encryptPayloadForEpoch, protectCheckpoint } from '../vault/crypto.js';
import { createPayload } from '../vault/payload.js';
import * as session from '../vault/session.js';
import { readLocalVaultRecordRaw, readRecoveryRecords, getStorage } from '../utils/storage.js';
import { validateMaster } from '../validation.js';
import { loadSettings } from '../settings.js';
import { createDriveReader } from './driveTransport.js';
import { getBoundGoogleToken, assertGoogleBinding, connectedGoogleAccount } from './googleConnection.js';
import { discoverAuthority } from './authorityDiscovery.js';
import { readContent } from './contentDiscovery.js';
import { verifyAdministrationPublication2, unlockAdministrationPublication2, MAX_ADMINISTRATION_BYTES } from './administrationProtocol2.js';
import { createAuthorityState, verifyAuthorityGraph, authorityState, authorityDigest } from './authorizationGraph.js';
import { signingKeyFingerprint } from './signedProtocol.js';
import { createSignedRevision2, revisionReference } from './revisionProtocol2.js';
import { openRecoveryKit } from './recoveryKit.js';
import { openKeyHistory } from './keyHistory.js';
import { verifyAdministration2, withAnchor, currentContentReference } from './administration2.js';
import { bootstrapAdministration } from './administration.js';
import { readAdministration, commitAdministration } from './administrationStore.js';
import { readSignedHistory } from './signedHistoryStore.js';
import { unlockDeviceKey } from './signingKeyProtection.js';
import { publicationStore } from './publicationStore.js';
import { enrolledWriter, activateEpoch } from './epochTransition.js';
import { prepareEpoch, newWriter } from './epochPreparation.js';
import { migrateVault } from './vaultMigration.js';
import { installReceivedVault } from './vaultInstallStore.js';

const REVIEW_MS = 5 * 60 * 1000;
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clear = keys => { for (const value of keys.values()) value.fill(0); };

function catalogue(files) {
  const vaults = new Map();
  for (const { appProperties } of files) {
    if (!id(appProperties?.vaultId)) continue;
    const entry = vaults.get(appProperties.vaultId) || { vaultId: appProperties.vaultId, managed: false, versions: 0 };
    if (appProperties.kind === 'authorization') entry.managed = true; else entry.versions++;
    vaults.set(entry.vaultId, entry);
  }
  return [...vaults.values()].sort((a, b) => a.vaultId < b.vaultId ? -1 : 1);
}
// Two separate vaults never share history, so equal IDs prove nothing. Exact
// duplicates are skipped; everything else is kept as its own login.
function combine(payload, local) {
  const key = entry => JSON.stringify([entry.site, entry.username, entry.password, entry.notes || '']);
  const present = new Set(payload.entries.map(key)); const ids = new Set([...payload.entries, ...payload.tombstones].map(value => value.id)); const entries = [...payload.entries];
  for (const entry of local.entries) {
    if (present.has(key(entry))) continue;
    present.add(key(entry)); const entryId = ids.has(entry.id) ? crypto.randomUUID() : entry.id; ids.add(entryId);
    entries.push({ ...entry, id: entryId });
  }
  return { payload: createPayload(entries, payload), added: entries.length - payload.entries.length };
}

// Internal service. Network access happens before, never under, the vault lock.
// `account()` returns the connected { accountId, generation }.
export function createDriveSetup({ account = connectedGoogleAccount, getToken = getBoundGoogleToken, assertAccount = assertGoogleBinding, fetchImpl, now = Date.now } = {}) {
  const reviews = new WeakMap();
  const bind = async vaultId => { const value = await account(); return { accountId: value.accountId, generation: value.generation, vaultId }; };
  const readerFor = binding => createDriveReader({ getToken, assertBinding: () => assertAccount(binding), fetchImpl });
  async function requireLocalMode() {
    if ((await loadSettings()).useSync) throw new Error('Turn off Chrome Sync on this device before using Google Drive.');
    if ((await getStorage('local', 'localRestorePending')).localRestorePending) throw new Error('Finish the pending local restore first.');
  }

  // "None" is only ever reported after a complete listing.
  async function catalog({ signal } = {}) {
    const binding = await bind('catalog'); const files = await readerFor(binding).list(binding, { signal });
    await assertAccount(binding); return { accountId: binding.accountId, vaults: catalogue(files) };
  }

  // First device: converts, links and signs this local vault. Each step repeats
  // safely, so an interrupted setup continues with the same operation ID.
  async function createRemote(passphrase, { operationId, deviceId, acknowledgeOthers = false }) {
    validateMaster(passphrase); if (![operationId, deviceId].every(id)) throw new Error('A stable setup operation and device are required.');
    await requireLocalMode();
    const local = await readLocalVaultRecordRaw(); if (!local?.vaultId) throw new Error('Create or unlock a local vault first.');
    const existing = await readAdministration(local.vaultId); const repeated = existing.administration?.operations.some(value => value.id === operationId);
    const { vaults } = await catalog();
    if (!repeated) {
      if (existing.authority) throw new Error('This vault is already set up for Google Drive.');
      if (vaults.some(value => value.vaultId === local.vaultId)) throw new Error('This vault is already in this Google account. Connect to it instead of creating it again.');
      if (vaults.length && !acknowledgeOthers) throw new Error('This Google account already has a SecurePass vault. Connect to it, or confirm that you want a separate one.');
    }
    await migrateVault(passphrase);
    const binding = await bind(local.vaultId); await assertAccount(binding);
    if (!repeated) await publicationStore.configure(binding, true);
    return bootstrapAdministration(passphrase, { operationId, deviceId });
  }

  async function inspect(vaultId, { signal } = {}) {
    if (!id(vaultId)) throw new Error('Choose a vault to connect.');
    const binding = await bind(vaultId); const reader = readerFor(binding);
    const files = (await reader.list(binding, { signal })).filter(file => file.appProperties?.vaultId === vaultId && file.appProperties.kind === 'authorization');
    if (!files.length) throw new Error('This vault is not ready to connect yet. Finish setting it up on the first device.');
    const body = await reader.download(binding, files[0].id, { signal });
    if (typeof body !== 'string' || body.length > MAX_ADMINISTRATION_BYTES) throw new Error('Administrative packet exceeds limit.');
    // The root claimed by Drive is only a candidate. The person compares its code
    // with another device; the master password then has to open the same authority.
    let rootFingerprint;
    try {
      const roots = JSON.parse(body).chain.filter(node => node.payload.parents.length === 0);
      if (roots.length !== 1) throw new Error('Ambiguous root.');
      rootFingerprint = await signingKeyFingerprint(roots[0].payload.adminKey);
    } catch { throw new Error('The vault information in Google Drive is damaged. Nothing was changed.'); }
    const found = await discoverAuthority({ reader, binding, assertCurrent: () => assertAccount(binding), signal, trust: { vaultId, rootFingerprint } });
    if (found.relation === 'fork') throw new Error('Two devices changed this vault at the same time. Resolve it on one of them before connecting another.');
    const verified = await verifyAdministrationPublication2(found.packet.body, { vaultId, revisionId: found.packet.head }, { vaultId, rootFingerprint });
    const content = await readContent({ reader, binding, graph: verified.graph, signal });
    if (!content.history.heads.length) throw new Error('The vault contents have not finished uploading. Open SecurePass on the other device and try again.');
    const token = Object.freeze({
      vaultId, securityCode: rootFingerprint.slice(0, 32).match(/.{4}/g).join(' '), devices: verified.state.payload.devices.length, recoveryAvailable: verified.state.payload.recovery !== null, issues: content.issues,
      versions: Object.freeze(content.history.heads.map(revision => Object.freeze({ revision, updatedAt: content.history.verified.get(revision).record.updatedAt }))), expiresAt: now() + REVIEW_MS
    });
    reviews.set(token, { binding, found, rootFingerprint, content, expiresAt: token.expiresAt }); return token;
  }

  async function connect(token, values, authenticate) {
    const held = reviews.get(token); if (!held) throw new Error('Check the vault in Google Drive again before connecting.');
    const { operationId, deviceId, revision, codeConfirmed, localMode = 'none', localPassphrase } = values;
    if (![operationId, deviceId].every(id) || !['none', 'combine', 'archive'].includes(localMode)) throw new Error('A stable operation, device and local choice are required.');
    if (codeConfirmed !== true) throw new Error('Confirm the security code before connecting.');
    const { binding, content } = held; const { heads, verified } = content.history; const selected = revision ?? (heads.length === 1 ? heads[0] : null);
    if (!heads.includes(selected)) throw new Error('Choose which version to open first. The others stay available for review.');
    return withVaultOperation(async generation => {
      const validateCommit = () => { session.assertGeneration(generation); if (now() >= held.expiresAt) throw new Error('This check expired. Check Google Drive again.'); };
      validateCommit(); await requireLocalMode(); await assertAccount(binding);
      const expectedLocal = await readLocalVaultRecordRaw(); const expectedRecovery = await readRecoveryRecords();
      if (expectedLocal && localMode === 'none') throw new Error('This device already has a vault. Choose whether to combine it or keep it as a recoverable copy.');
      if (expectedLocal?.vaultId && (await readAdministration(expectedLocal.vaultId)).authority) throw new Error('The vault on this device is already linked to Google Drive. Nothing was changed.');
      let local = null; const keys = new Map(); let prepared;
      try {
        if (expectedLocal) {
          try { local = await decryptRecord(expectedLocal, validateMaster(localPassphrase)); } catch { throw new Error('The password for the vault on this device is incorrect. Nothing was changed.'); }
        }
        const opened = await authenticate(held, values, keys);
        const source = verified.get(selected).record; const root = keys.get(source.keyEpoch);
        if (!root) throw new Error('That version uses a key this vault no longer lists. Nothing was changed.');
        const received = await decryptPayloadWithKey(source, root, { requireIdentity: true });
        const { payload, added } = local && localMode === 'combine' ? combine(received, local) : { payload: received, added: 0 };
        const references = heads.map(value => revisionReference(verified.get(value))); const reference = references.find(value => value.revision === selected);
        prepared = await opened.prepare({ payload, reference, references });
        const { record, bytes, commit } = prepared;
        // The replaced local vault and its older copies stay recoverable here,
        // protected by the password of the vault that is now active.
        const recoveryRecords = [];
        if (local) {
          const archive = [[expectedLocal, local]];
          for (const checkpoint of expectedRecovery) {
            try { archive.push([checkpoint, local.legacy ? await decryptRecord(checkpoint, localPassphrase) : await decryptPayloadWithKey(checkpoint, local.bytes)]); }
            catch { throw new Error('An older copy on this device needs a different password. Export or remove it in Backups & recovery first. Nothing was changed.'); }
          }
          for (const [item, contents] of archive.slice(0, 3)) recoveryRecords.push(await protectCheckpoint(item, contents.entries, record, bytes, contents.legacy ? undefined : contents));
        } else if (expectedRecovery.length) throw new Error('This device has recoverable copies of another vault. Export or remove them in Backups & recovery first.');
        await assertAccount(binding);
        await installReceivedVault({
          expectedLocal, expectedRecovery, recoveryRecords, record, binding, validateCommit, state: commit.state, authority: commit.authority, administration: commit.administration, writer: commit.writer, signedPacket: commit.signedPacket,
          packets: heads.map(value => ({ authorization: verified.get(value).authorization, publication: { vaultId: binding.vaultId, revisionId: value, body: content.fetched.get(value) } }))
        });
        reviews.delete(token); await activateEpoch(record, payload.entries, bytes, generation);
        return { vaultId: binding.vaultId, head: commit.state.hash, count: payload.entries.length, added, remainingVersions: heads.length - 1, recoveryActive: commit.state.payload.recovery !== null, masterChanged: opened.masterChanged };
      } finally { clear(keys); local?.bytes?.fill(0); prepared?.bytes.fill(0); }
    });
  }
  const request = values => ({ operationId: values.operationId, deviceId: values.deviceId });
  async function openKeys(keys, state, material, bytes) {
    keys.set(state.payload.keyEpoch, bytes);
    if (material.keyHistory) for (const value of await openKeyHistory(material.keyHistory, bytes, state)) keys.set(value.keyEpoch, value.bytes);
  }

  function join(passphrase, token, values) {
    validateMaster(passphrase);
    return connect(token, values, async ({ binding, found, rootFingerprint }, _values, keys) => {
      let opened;
      try { opened = await unlockAdministrationPublication2(found.packet.body, { vaultId: binding.vaultId, revisionId: found.packet.head }, { vaultId: binding.vaultId, rootFingerprint }, passphrase); }
      catch { throw new Error('Could not unlock this vault. Check the password and the selected vault; its data may also be damaged. Nothing was changed.'); }
      const { state, material, administrativeKey, bytes } = opened; await openKeys(keys, state, material, bytes);
      return { masterChanged: false, async prepare({ payload, reference, references }) {
        if (state.payload.devices.some(device => device.id === values.deviceId)) throw new Error('Device identity already exists. Do not replace its key implicitly.');
        const record = await encryptPayloadForEpoch(material.vaultProtection, payload, bytes, [reference.revision]);
        const { writer, privateKey } = await newWriter(values.deviceId, record, bytes);
        const signed = await createAuthorityState({
          ...state.payload, revision: crypto.randomUUID(), parents: [state.hash], reason: 'enroll', contentAnchors: references.reduce(withAnchor, state.payload.contentAnchors),
          devices: [...state.payload.devices, { id: writer.author, publicKey: writer.envelope.publicKey }].sort((a, b) => a.id < b.id ? -1 : 1)
        }, [{ parent: state.hash, role: 'admin', privateKey: opened.privateKey }]);
        const chain = [...found.chain, signed];
        const next = authorityState(await verifyAuthorityGraph(chain, { vaultId: binding.vaultId, rootFingerprint, checkpoint: state.hash, expectedHead: await authorityDigest(signed.payload) }));
        const body = await createSignedRevision2(record, { author: writer.author, privateKey, state: next, parents: [reference] });
        const operation = { id: values.operationId, kind: 'enroll', request: request(values), previousHead: state.hash, head: next.hash, signed, administrativeKey, material, phase: 'pending-publication' };
        return { record, bytes: new Uint8Array(bytes), commit: {
          state: next, writer, authority: { format: 2, rootFingerprint, head: next.hash, chain }, signedPacket: { authorization: next.hash, publication: { vaultId: binding.vaultId, revisionId: record.revision, body } },
          administration: { version: 2, envelope: administrativeKey, operations: [operation], localWriter: writer, ...(material.keyHistory ? { keyHistory: material.keyHistory } : {}), ...(material.recovery ? { recoveryMaterial: material.recovery } : {}) }
        } };
      } };
    });
  }
  // Lost devices and a forgotten password: the printed kit authorizes a new
  // password and this device. The kit is consumed.
  function recover(code, newPassphrase, token, values) {
    validateMaster(newPassphrase, true);
    return connect(token, values, async ({ binding, found, rootFingerprint, content }, _values, keys) => {
      const { state, material } = await verifyAdministrationPublication2(found.packet.body, { vaultId: binding.vaultId, revisionId: found.packet.head }, { vaultId: binding.vaultId, rootFingerprint });
      if (!material.recovery) throw new Error('This vault has no active recovery kit.');
      const probe = [...content.history.verified.values()].find(value => value.record.keyEpoch === state.payload.keyEpoch)?.record ?? null;
      let kit; try { kit = await openRecoveryKit(code, material.recovery, probe, state); } catch { throw new Error('This recovery kit does not open the selected vault. Check the code. Nothing was changed.'); }
      await openKeys(keys, state, material, kit.bytes);
      return { masterChanged: true, async prepare({ payload, reference, references }) {
        const result = await prepareEpoch({
          kind: 'recover', newPassphrase, input: request(values), payload, references: [reference], anchors: references, keys: [...keys].map(([keyEpoch, bytes]) => ({ keyEpoch, bytes })),
          parents: [{ state, role: 'recovery', privateKey: kit.privateKey }], chain: found.chain, rootFingerprint, operations: [],
          selectWriter: (record, bytes) => newWriter(values.deviceId, record, bytes),
          selectDevices: own => values.retainDevices === true ? [...state.payload.devices, own] : [own]
        });
        return { record: result.commit.nextRecord, bytes: result.bytes, commit: result.commit };
      } };
    });
  }

  // Reconnects the same account. Edits made while paused become one signed child
  // of this device's last signed version; nothing is sent to another account.
  async function resume() {
    await requireLocalMode(); const record = await readLocalVaultRecordRaw();
    if (record?.version !== 3) throw new Error('This vault is not set up for Google Drive.');
    const binding = await bind(record.vaultId); await assertAccount(binding);
    return withVaultOperation(async generation => {
      const current = await readLocalVaultRecordRaw(); if (!same(current, record)) throw new Error('Vault changed. Try again.');
      const active = await session.current(record);
      try {
        const before = await readAdministration(record.vaultId); const state = await verifyAdministration2(before, record); const writer = before.administration.localWriter;
        if (before.publication?.binding && before.publication.binding.vaultId === record.vaultId && before.publication.binding.accountId !== binding.accountId) throw new Error('This vault is linked to a different Google account. Connect that account to continue.');
        if (!enrolledWriter(writer, state.payload.devices)) throw new Error('This device was removed from the vault. Its local copy was kept.');
        const { packets } = await readSignedHistory(record.vaultId); const stored = packets.some(packet => packet.publication.revisionId === record.revision);
        const validateCommit = () => { session.assertGeneration(generation); if (active.deadline <= Date.now()) throw new Error('Vault is locked'); };
        await publicationStore.configure(binding, true);
        const previous = await readAdministration(record.vaultId); const administration = structuredClone(previous.administration);
        for (const operation of administration.operations) if (operation.phase !== 'published' && operation.binding?.accountId === binding.accountId) { Object.assign(operation, { binding, phase: 'pending-publication', nextAttempt: 0, blocked: false }); delete operation.uploadSession; }
        let nextRecord; let signedPacket;
        if (!stored) {
          const { reference } = await currentContentReference(record, state); const privateKey = await unlockDeviceKey(writer.envelope, active.bytes, record);
          nextRecord = await encryptEntries(record, active.entries, active.bytes, [reference.revision]);
          signedPacket = { authorization: state.hash, publication: { vaultId: record.vaultId, revisionId: nextRecord.revision, body: await createSignedRevision2(nextRecord, { author: writer.author, privateKey, state, parents: [reference] }) } };
        }
        try { await commitAdministration({ record, previous, state, authority: previous.authority, administration, writer, nextRecord, signedPacket, validateCommit }); }
        catch (error) { await publicationStore.disable(); throw error; }
        if (nextRecord) await session.activate(nextRecord, active.entries, active.bytes, active.epoch);
        // Versions signed while sending was paused were never queued. Sending one
        // that already arrived is harmless: the same revision is recognised.
        await publicationStore.requeue(binding, packets);
        return { enabled: true, signed: Boolean(nextRecord) };
      } finally { active.bytes.fill(0); }
    });
  }
  return { catalog, createRemote, inspect, join, recover, resume };
}
export const driveSetup = createDriveSetup();
