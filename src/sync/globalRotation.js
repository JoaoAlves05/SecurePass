import { withVaultOperation } from '../vault/queue.js';
import { createRecord, decryptRecord, decryptPayloadWithKey } from '../vault/crypto.js';
import * as session from '../vault/session.js';
import { readLocalVaultRecordRaw } from '../utils/storage.js';
import { validateMaster } from '../validation.js';
import { authenticateAdministration } from './administrationContext.js';
import { readAdministration, commitAdministration } from './administrationStore.js';
import { verifyAdministration2, currentContentReference, withAnchor } from './administration2.js';
import { createAuthorityState, verifyAuthorityGraph, authorityState, authorityDigest } from './authorizationGraph.js';
import { createAdministrativeKey, unlockAdministrativeKey, createDeviceKey } from './signingKeyProtection.js';
import { createKeyHistory, openKeyHistory, keyHistoryDigest } from './keyHistory.js';
import { openRecoveryKit, rewrapRecoveryRoot, recoveryPolicy } from './recoveryKit.js';
import { createSignedRevision2, protectionDigest } from './revisionProtocol2.js';
import { vaultProtectionFromRecord } from './vaultProtection.js';
import { enrolledWriter, reprotectCheckpoints, rewrapWriter, requireProtocol2, activateEpoch } from './epochTransition.js';
import { authorityAdoption } from './authorityAdoption.js';

const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function request(value) {
  if (!id(value?.operationId) || !hash(value.expectedHead) || value.deviceId !== undefined && !id(value.deviceId)) throw new Error('A stable operation and reviewed administrative head are required.');
  return { operationId: value.operationId, expectedHead: value.expectedHead, retainDevices: value.retainDevices !== false, ...(value.deviceId ? { deviceId: value.deviceId } : {}) };
}
const summary = (state, operation, record, replayed = false) => ({ head: state.hash, operationId: operation.id, operationHead: operation.head, phase: operation.phase, keyEpoch: record.keyEpoch, recoveryActive: state.payload.recovery !== null, devices: state.payload.devices.map(device => ({ ...device })), replayed });

async function prepare(kind, { newPassphrase, input, record, bytes, previous, state, signer }) {
  const owned = []; // Every temporary root is cleared on all paths.
  let created;
  try {
    if (previous.administration.operations.length >= 256 || previous.administration.operations.filter(value => value.phase !== 'published').length >= 32) throw new Error('Administrative queue is full. Preserve pending operations before continuing.');
    const payload = await decryptPayloadWithKey(record, bytes);
    const content = await currentContentReference(record, state);
    created = await createRecord(payload.entries, newPassphrase, { version: 3, vaultId: record.vaultId, parents: [content.reference.revision], history: payload });
    const older = previous.administration.keyHistory ? await openKeyHistory(previous.administration.keyHistory, bytes, state) : [];
    owned.push(...older.map(value => value.bytes));
    const keyHistory = await createKeyHistory([...older, { keyEpoch: record.keyEpoch, bytes }], created.bytes, created.record);
    const admin = await createAdministrativeKey(newPassphrase, created.record);
    const local = previous.administration.localWriter; let writer; let privateKey;
    if (enrolledWriter(local, state.payload.devices)) ({ writer, privateKey } = await rewrapWriter(local, record, bytes, created.record, created.bytes));
    else {
      const deviceId = input.deviceId || crypto.randomUUID();
      if (state.payload.devices.some(device => device.id === deviceId)) throw new Error('Device identity already exists. Do not replace its key implicitly.');
      const device = await createDeviceKey(created.bytes, created.record); writer = { author: deviceId, envelope: device.envelope }; privateKey = device.privateKey;
    }
    const own = { id: writer.author, publicKey: writer.envelope.publicKey };
    const devices = input.retainDevices ? [...state.payload.devices.filter(device => device.id !== own.id), own].sort((a, b) => a.id < b.id ? -1 : 1) : [own];
    // A used kit is consumed. An unused one keeps its printed code.
    const recovery = kind === 'rotate' && previous.administration.recoveryMaterial ? (await rewrapRecoveryRoot(previous.administration.recoveryMaterial, created.record, created.bytes, state)).material : null;
    const signed = await createAuthorityState({
      ...state.payload, keyEpoch: created.record.keyEpoch, revision: crypto.randomUUID(), parents: [state.hash], reason: kind, adminKey: admin.envelope.publicKey, devices,
      protectionDigest: await protectionDigest(created.record), keyHistoryDigest: await keyHistoryDigest(keyHistory), recovery: recovery ? await recoveryPolicy(recovery) : null,
      contentAnchors: withAnchor(state.payload.contentAnchors, content.reference)
    }, [{ parent: state.hash, role: kind === 'recover' ? 'recovery' : 'admin', privateKey: signer }]);
    const chain = [...previous.authority.chain, signed];
    const next = authorityState(await verifyAuthorityGraph(chain, { vaultId: record.vaultId, rootFingerprint: previous.authority.rootFingerprint, checkpoint: state.hash, expectedHead: await authorityDigest(signed.payload) }));
    const body = await createSignedRevision2(created.record, { author: writer.author, privateKey, state: next, parents: [content.reference] });
    const material = { vaultProtection: vaultProtectionFromRecord(created.record), keyHistory, recovery };
    const operation = { id: input.operationId, kind, request: input, previousHead: state.hash, head: next.hash, signed, administrativeKey: admin.envelope, material, phase: 'pending-publication' };
    return {
      entries: payload.entries, bytes: created.bytes, operation,
      commit: {
        state: next, nextRecord: created.record, writer,
        authority: { ...previous.authority, head: next.hash, chain },
        administration: { version: 2, envelope: admin.envelope, operations: [...previous.administration.operations, operation], localWriter: writer, keyHistory, ...(recovery ? { recoveryMaterial: recovery } : {}) },
        signedPacket: { authorization: next.hash, publication: { vaultId: record.vaultId, revisionId: created.record.revision, body } },
        epochChange: await reprotectCheckpoints(record, bytes, created.record, created.bytes)
      }
    };
  } catch (error) { created?.bytes.fill(0); throw error;
  } finally { owned.forEach(value => value.fill(0)); }
}

// Internal service. A vault linked to Drive needs a complete current review:
// rotating blindly would create an administrative fork.
export function createGlobalRotation({ adoption = authorityAdoption } = {}) {
  async function replayed(record, previous, kind, input, passphrase) {
    const found = previous.administration?.operations.find(value => value.id === input.operationId);
    if (!found) return null;
    if (found.kind !== kind || JSON.stringify(found.request) !== JSON.stringify(input)) throw new Error('Administrative operation ID was reused with different inputs.');
    // After the commit only the new password is valid. Prove it before replying.
    const opened = await decryptRecord(record, passphrase); opened.bytes.fill(0);
    return summary(await verifyAdministration2(previous, record), found, record, true);
  }
  async function execute(kind, values, newPassphrase, authenticate) {
    const input = request(values); validateMaster(newPassphrase, true);
    const options = { review: values.review, acknowledgeUnreviewed: values.acknowledgeUnreviewed === true };
    return withVaultOperation(async generation => {
      const record = await readLocalVaultRecordRaw(); await requireProtocol2(record);
      const previous = await readAdministration(record.vaultId);
      const repeated = await replayed(record, previous, kind, input, newPassphrase); if (repeated) return repeated;
      const state = await verifyAdministration2(previous, record);
      if (state.hash !== input.expectedHead) throw new Error('Administrative head changed. Review again.');
      const linked = previous.publication?.binding?.vaultId === record.vaultId && (previous.publication.administrationEnabled ?? previous.publication.enabled);
      const assertReview = linked ? await adoption.requireReview(options.review, previous, options) : () => {};
      const proof = await authenticate(record, previous, state);
      let prepared;
      try {
        const validateCommit = () => { session.assertGeneration(generation); proof.assertCurrent?.(); assertReview(); };
        prepared = await prepare(kind, { newPassphrase, input, record, bytes: proof.bytes, previous, state, signer: proof.privateKey });
        await commitAdministration({ record, previous, ...prepared.commit, validateCommit });
        await activateEpoch(prepared.commit.nextRecord, prepared.entries, prepared.bytes, generation);
        return summary(prepared.commit.state, prepared.operation, prepared.commit.nextRecord);
      } finally { proof.bytes.fill(0); prepared?.bytes.fill(0); }
    });
  }
  return {
    rotate(passphrase, newPassphrase, values) {
      return execute('rotate', values, newPassphrase, async (record, previous, state) => {
        const { active, assertCurrent } = await authenticateAdministration(passphrase);
        try {
          if (previous.administration.envelope?.publicKey !== state.payload.adminKey) throw new Error('Current administrative private key unavailable. Use recovery.');
          return { bytes: active.bytes, assertCurrent, privateKey: await unlockAdministrativeKey(previous.administration.envelope, passphrase, record) };
        } catch (error) { active.bytes.fill(0); throw error; }
      });
    },
    // Works while locked: the printed code replaces the forgotten password.
    recover(code, newPassphrase, values) {
      return execute('recover', values, newPassphrase, async (record, previous, state) => {
        if (!previous.administration.recoveryMaterial) throw new Error('This vault has no active recovery kit.');
        return openRecoveryKit(code, previous.administration.recoveryMaterial, record, state);
      });
    }
  };
}
export const globalRotation = createGlobalRotation();
