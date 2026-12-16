import { withVaultOperation } from '../vault/queue.js';
import { encryptEntries, encryptPayloadForEpoch, decryptPayloadWithKey } from '../vault/crypto.js';
import * as session from '../vault/session.js';
import { readLocalVaultRecordRaw } from '../utils/storage.js';
import { authenticateAdministration } from './administrationContext.js';
import { readAdministration, commitAdministration } from './administrationStore.js';
import { verifyAdministration2, currentContentReference } from './administration2.js';
import { unlockAdministrationPublication2, canonicalAdministrationGraph } from './administrationProtocol2.js';
import { verifyAuthorityGraph, authorityState, authorityDigest, requireAuthorityState } from './authorizationGraph.js';
import { createSignedRevision2 } from './revisionProtocol2.js';
import { readSignedHistory } from './signedHistoryStore.js';
import { unlockDeviceKey } from './signingKeyProtection.js';
import { openKeyHistory } from './keyHistory.js';
import { enrolledWriter, reprotectCheckpoints, rewrapWriter, requireProtocol2, activateEpoch } from './epochTransition.js';
import { sameBinding } from './publicationModel.js';
import { createDriveReader } from './driveTransport.js';
import { getBoundGoogleToken, assertGoogleBinding } from './googleConnection.js';
import { discoverAuthority } from './authorityDiscovery.js';

const REVIEW_MS = 2 * 60 * 1000;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Internal controller; no message route invokes it. Network access happens only
// during review, never under the vault lock.
export function createAuthorityAdoption({ getToken = getBoundGoogleToken, assertAccount = assertGoogleBinding, fetchImpl, now = Date.now } = {}) {
  const reviews = new WeakMap();

  // Read-only bound discovery shared by adoption and fork resolution.
  async function inspectAuthority({ signal } = {}) {
    const record = await readLocalVaultRecordRaw();
    if (record?.version !== 3) throw new Error('A local vault-v3 is required for authority adoption.');
    const snapshot = await readAdministration(record.vaultId);
    await verifyAdministration2(snapshot, record);
    const binding = snapshot.publication?.binding;
    if (binding?.vaultId !== record.vaultId) throw new Error('Bind this vault to a Drive account first.');
    const assertCurrent = async () => {
      await assertAccount(binding);
      const live = await readAdministration(record.vaultId);
      if (!sameBinding(live.publication?.binding, binding) || !same(live.authority, snapshot.authority)) throw new Error('Authority or Drive binding changed. Review again.');
    };
    const reader = createDriveReader({ getToken, assertBinding: assertCurrent, fetchImpl });
    const found = await discoverAuthority({
      reader, binding, assertCurrent, signal,
      trust: { vaultId: record.vaultId, rootFingerprint: snapshot.authority.rootFingerprint },
      localChain: snapshot.authority.chain,
      // Receipts belong to one account; another account owes us no history.
      published: snapshot.administration.operations.filter(value => value.phase === 'published' && value.receipt?.binding?.accountId === binding.accountId).map(value => value.head)
    });
    return { found, snapshot, binding, reader, assertCurrent };
  }
  async function review(options) {
    const { found, snapshot } = await inspectAuthority(options);
    const token = Object.freeze({ relation: found.relation, localHead: found.localHead, remoteHeads: found.remoteHeads, expiresAt: now() + REVIEW_MS });
    reviews.set(token, { found, authority: snapshot.authority, expiresAt: token.expiresAt });
    return token;
  }

  // Another operation may rely on a complete review instead of adopting it.
  async function requireReview(token, previous, { acknowledgeUnreviewed = false } = {}) {
    const held = reviews.get(token);
    if (!held) throw new Error('Check Google Drive for changes before changing this vault\'s keys.');
    const { found } = held;
    if (found.relation === 'fork') throw new Error('Administrative fork found. Resolve it before changing keys.');
    if (found.relation === 'remote-ahead') throw new Error('Another device changed this vault. Adopt that change first.');
    if (!same(previous.authority, held.authority) || !sameBinding(previous.publication?.binding, found.binding)) throw new Error('Authority or Drive binding changed. Review again.');
    await assertAccount(found.binding);
    const { packets } = await readSignedHistory(found.binding.vaultId); const known = new Set();
    for (const { publication } of packets) { known.add(publication.revisionId); JSON.parse(publication.body).payload.parents.forEach(parent => known.add(parent.revision)); }
    for (const node of previous.authority.chain) node.payload.contentAnchors.forEach(anchor => known.add(anchor.revision));
    if (!acknowledgeUnreviewed && found.contentRevisions.some(revision => !known.has(revision))) throw new Error('Google Drive has vault versions this device has not combined. Review them first, or continue and keep them as a separate branch.');
    return () => { if (now() >= held.expiresAt) throw new Error('Authority review expired. Review again.'); };
  }

  // The new master opens the received root; its authenticated key history then
  // opens this device's older local copy. The old password is not needed.
  async function adoptEpoch(passphrase, token, held, generation) {
    const { found } = held;
    const record = await readLocalVaultRecordRaw(); await requireProtocol2(record);
    const previous = await readAdministration(record.vaultId);
    if (!same(previous.authority, held.authority) || !sameBinding(previous.publication?.binding, found.binding)) throw new Error('Authority or Drive binding changed. Review again.');
    await assertAccount(found.binding);
    const before = await verifyAdministration2(previous, record);
    const opened = await unlockAdministrationPublication2(found.packet.body, { vaultId: record.vaultId, revisionId: found.packet.head }, { vaultId: record.vaultId, rootFingerprint: previous.authority.rootFingerprint, checkpoint: before.hash }, passphrase);
    let keys = [];
    try {
      const { state, material } = opened; const writer = previous.administration.localWriter;
      if (material.keyHistory) keys = await openKeyHistory(material.keyHistory, opened.bytes, state);
      const old = keys.find(value => value.keyEpoch === record.keyEpoch)?.bytes;
      if (!old) throw new Error('The new authority does not include this device\'s previous key. Local data was not changed.');
      if (!enrolledWriter(writer, state.payload.devices)) throw new Error('This device was removed when the vault keys changed. Its local copy was kept; connect it again as a new device.');
      const payload = await decryptPayloadWithKey(record, old); const content = await currentContentReference(record, before);
      const nextRecord = await encryptPayloadForEpoch(material.vaultProtection, payload, opened.bytes, [content.reference.revision]);
      const moved = await rewrapWriter(writer, record, old, nextRecord, opened.bytes);
      const body = await createSignedRevision2(nextRecord, { author: writer.author, privateKey: moved.privateKey, state, parents: [content.reference] });
      const epochChange = await reprotectCheckpoints(record, old, nextRecord, opened.bytes);
      await commitAdministration({
        record, previous, state, nextRecord, epochChange, writer: moved.writer,
        signedPacket: { authorization: state.hash, publication: { vaultId: record.vaultId, revisionId: nextRecord.revision, body } },
        administration: { version: 2, envelope: opened.administrativeKey, operations: previous.administration.operations, localWriter: moved.writer, ...(material.keyHistory ? { keyHistory: material.keyHistory } : {}), ...(material.recovery ? { recoveryMaterial: material.recovery } : {}) },
        authority: { ...previous.authority, head: state.hash, chain: found.chain },
        validateCommit: () => { session.assertGeneration(generation); if (now() >= held.expiresAt) throw new Error('Authority review expired. Review again.'); }
      });
      reviews.delete(token);
      await activateEpoch(nextRecord, payload.entries, opened.bytes, generation);
      return { head: state.hash, previousHead: before.hash, devices: state.payload.devices.map(device => ({ ...device })), writerAuthorized: true, contentRevision: nextRecord.revision, masterChanged: true };
    } finally { opened.bytes.fill(0); keys.forEach(value => value.bytes.fill(0)); }
  }

  function adopt(passphrase, token) {
    const held = reviews.get(token);
    if (!held) throw new Error('A current authority review is required.');
    const { found } = held;
    if (found.relation === 'fork') throw new Error('Administrative fork found. Both branches were preserved; explicit resolution is required.');
    if (found.relation !== 'remote-ahead') throw new Error('There is no newer received authority to adopt.');
    return withVaultOperation(async generation => {
      const target = canonicalAdministrationGraph(found.chain); const hashes = await Promise.all(target.map(node => authorityDigest(node.payload)));
      const headEpoch = target[hashes.indexOf(found.packet.head)].payload.keyEpoch; const local = await readLocalVaultRecordRaw();
      if (headEpoch !== local?.keyEpoch) return adoptEpoch(passphrase, token, held, generation);
      const { record, active, assertCurrent } = await authenticateAdministration(passphrase);
      const validateCommit = () => { assertCurrent(); if (now() >= held.expiresAt) throw new Error('Authority review expired. Review again.'); };
      try {
        validateCommit();
        const previous = await readAdministration(record.vaultId);
        if (!same(previous.authority, held.authority) || !sameBinding(previous.publication?.binding, found.binding)) throw new Error('Authority or Drive binding changed. Review again.');
        await assertAccount(found.binding);
        const before = await verifyAdministration2(previous, record);
        const trust = { vaultId: record.vaultId, rootFingerprint: previous.authority.rootFingerprint, checkpoint: before.hash };
        const state = authorityState(await verifyAuthorityGraph(found.chain, { ...trust, expectedHead: found.packet.head }));
        const { payload } = requireAuthorityState(state, { live: true });
        if (payload.keyEpoch !== record.keyEpoch || payload.protectionDigest !== before.payload.protectionDigest) throw new Error('Received authority does not match the active vault keys. Local data was not changed.');
        // Proves the received admin key and root wrapper, not just public signatures.
        const opened = await unlockAdministrationPublication2(found.packet.body, { vaultId: record.vaultId, revisionId: found.packet.head }, trust, passphrase);
        try {
          if (opened.bytes.length !== active.bytes.length || opened.bytes.some((value, index) => value !== active.bytes[index])) throw new Error('Received authority protects a different vault key.');
        } finally { opened.bytes.fill(0); }

        const { keyHistory: _history, recoveryMaterial: _recovery, localWriter, ...kept } = previous.administration;
        const authorized = enrolledWriter(localWriter, payload.devices);
        const administration = {
          ...kept, envelope: opened.administrativeKey,
          ...(authorized ? { localWriter } : {}),
          ...(opened.material.keyHistory ? { keyHistory: opened.material.keyHistory } : {}),
          ...(opened.material.recovery ? { recoveryMaterial: opened.material.recovery } : {})
        };
        let nextRecord; let signedPacket;
        if (authorized) {
          // Content signed under the previous authority continues as a same-content child.
          const { packets } = await readSignedHistory(record.vaultId);
          if (packets.length || previous.publication.enabled) {
            const { reference } = await currentContentReference(record, before);
            const privateKey = await unlockDeviceKey(localWriter.envelope, active.bytes, record);
            nextRecord = await encryptEntries(record, active.entries, active.bytes, [reference.revision]);
            const body = await createSignedRevision2(nextRecord, { author: localWriter.author, privateKey, state, parents: [reference] });
            signedPacket = { authorization: state.hash, publication: { vaultId: record.vaultId, revisionId: nextRecord.revision, body } };
          }
        }
        await commitAdministration({
          record, previous, state, nextRecord, signedPacket, administration, validateCommit,
          authority: { ...previous.authority, head: state.hash, chain: found.chain }
        });
        reviews.delete(token);
        if (nextRecord) await session.activate(nextRecord, active.entries, active.bytes, active.epoch);
        return { head: state.hash, previousHead: before.hash, devices: payload.devices.map(device => ({ ...device })), writerAuthorized: authorized, contentRevision: (nextRecord || record).revision, masterChanged: false };
      } finally { active.bytes.fill(0); }
    });
  }
  return { review, adopt, requireReview, inspectAuthority };
}
export const authorityAdoption = createAuthorityAdoption();
