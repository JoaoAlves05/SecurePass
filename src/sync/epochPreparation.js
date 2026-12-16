import { createRecord } from '../vault/crypto.js';
import { withAnchor } from './administration2.js';
import { createAuthorityState, verifyAuthorityGraph, authorityState, authorityDigest } from './authorizationGraph.js';
import { createAdministrativeKey, createDeviceKey } from './signingKeyProtection.js';
import { createKeyHistory, keyHistoryDigest } from './keyHistory.js';
import { rewrapRecoveryRoot, recoveryPolicy } from './recoveryKit.js';
import { createSignedRevision2, protectionDigest } from './revisionProtocol2.js';
import { vaultProtectionFromRecord } from './vaultProtection.js';

export function requireAdministrativeCapacity(operations) {
  if (operations.length >= 256 || operations.filter(value => value.phase !== 'published').length >= 32) throw new Error('Administrative queue is full. Preserve pending operations before continuing.');
}
export async function newWriter(deviceId, record, bytes) {
  const device = await createDeviceKey(bytes, record);
  return { writer: { author: deviceId, envelope: device.envelope }, privateKey: device.privateKey };
}
// Builds, without storing, one new content epoch authorized by every parent:
// rotation and recovery have one parent, fork resolution has two.
//   parents: [{ state, role, privateKey }]   references: direct content parents
//   anchors: every content reference that must remain verifiable afterwards
//   keys: every older epoch root             chain: all known authority nodes
export async function prepareEpoch({ kind, newPassphrase, input, payload, parents, references, anchors = references, keys, chain, rootFingerprint, operations, recovery = null, selectWriter, selectDevices }) {
  requireAdministrativeCapacity(operations);
  const [first] = parents; const { vaultId } = first.state.payload; let created;
  try {
    created = await createRecord(payload.entries, newPassphrase, { version: 3, vaultId, parents: references.map(value => value.revision), history: payload });
    const keyHistory = await createKeyHistory(keys, created.bytes, created.record);
    const admin = await createAdministrativeKey(newPassphrase, created.record);
    const { writer, privateKey } = await selectWriter(created.record, created.bytes);
    const devices = selectDevices({ id: writer.author, publicKey: writer.envelope.publicKey }).sort((a, b) => a.id < b.id ? -1 : 1);
    const kit = recovery ? (await rewrapRecoveryRoot(recovery.material, created.record, created.bytes, recovery.state)).material : null;
    let contentAnchors = first.state.payload.contentAnchors;
    for (const reference of [...parents.slice(1).flatMap(value => value.state.payload.contentAnchors), ...anchors]) contentAnchors = withAnchor(contentAnchors, reference);
    const ordered = [...parents].sort((a, b) => a.state.hash < b.state.hash ? -1 : 1);
    const signed = await createAuthorityState({
      ...first.state.payload, keyEpoch: created.record.keyEpoch, revision: crypto.randomUUID(), parents: ordered.map(value => value.state.hash), reason: kind, adminKey: admin.envelope.publicKey, devices,
      protectionDigest: await protectionDigest(created.record), keyHistoryDigest: await keyHistoryDigest(keyHistory), recovery: kit ? await recoveryPolicy(kit) : null, contentAnchors
    }, ordered.map(value => ({ parent: value.state.hash, role: value.role, privateKey: value.privateKey })));
    const nodes = [...chain, signed];
    const next = authorityState(await verifyAuthorityGraph(nodes, { vaultId, rootFingerprint, checkpoint: first.state.hash, expectedHead: await authorityDigest(signed.payload) }));
    const body = await createSignedRevision2(created.record, { author: writer.author, privateKey, state: next, parents: references });
    const operation = { id: input.operationId, kind, request: input, previousHead: first.state.hash, head: next.hash, signed, administrativeKey: admin.envelope, material: { vaultProtection: vaultProtectionFromRecord(created.record), keyHistory, recovery: kit }, phase: 'pending-publication' };
    return {
      entries: payload.entries, bytes: created.bytes, operation,
      commit: {
        state: next, nextRecord: created.record, writer,
        authority: { format: 2, rootFingerprint, head: next.hash, chain: nodes },
        administration: { version: 2, envelope: admin.envelope, operations: [...operations, operation], localWriter: writer, keyHistory, ...(kit ? { recoveryMaterial: kit } : {}) },
        signedPacket: { authorization: next.hash, publication: { vaultId, revisionId: created.record.revision, body } }
      }
    };
  } catch (error) { created?.bytes.fill(0); throw error; }
}
