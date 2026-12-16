import { createAdministrativeKey, createDeviceKey, unlockAdministrativeKey, unlockDeviceKey } from './signingKeyProtection.js';
import { signingKeyFingerprint } from './signedProtocol.js';
import { createAuthorityState, verifyAuthorityGraph, authorityState, authorityDigest, requireAuthorityState } from './authorizationGraph.js';
import { protectionDigest, canonicalRecord3, createSignedRevision2, revisionReference } from './revisionProtocol2.js';
import { verifyContentHistory } from './contentHistory2.js';
import { readSignedHistory } from './signedHistoryStore.js';
import { encryptEntries } from '../vault/crypto.js';
import { vaultProtectionFromRecord } from './vaultProtection.js';
import { canonicalRecoveryMaterial, recoveryPolicy } from './recoveryKit.js';

const materialFor = (record, previous) => ({ vaultProtection: vaultProtectionFromRecord(record), keyHistory: previous.administration?.keyHistory || null, recovery: previous.administration?.recoveryMaterial || null });

function append(previous, envelope, operation, writer) {
  const operations = previous.administration?.operations || [];
  if (operations.length >= 256 || operations.filter(value => value.phase !== 'published').length >= 32) throw new Error('Administrative queue is full. Preserve pending operations before continuing.');
  return { version: 2, envelope, operations: [...operations, operation], ...(writer ? { localWriter: writer } : {}), ...(previous.administration?.keyHistory ? { keyHistory: previous.administration.keyHistory } : {}), ...(previous.administration?.recoveryMaterial ? { recoveryMaterial: previous.administration.recoveryMaterial } : {}) };
}
async function packetFor(record, writer, privateKey, state, parents = []) {
  const body = await createSignedRevision2(record, { author: writer.author, privateKey, state, parents });
  return { authorization: state.hash, publication: { vaultId: record.vaultId, revisionId: record.revision, body } };
}
// Edits made while publication was paused are unsigned. This device may carry
// them forward from its last authenticated revision, but never invent signatures
// for the intermediate states.
export async function currentContentReference(record, state) {
  const { packets } = await readSignedHistory(record.vaultId); const { graph } = requireAuthorityState(state, { live: true });
  const stored = packets.find(packet => packet.publication.revisionId === record.revision);
  const source = stored || packets.at(-1);
  if (!source) throw new Error('Current signed content is unavailable. Preserve the branch and review rebase.');
  const original = (await verifyContentHistory(packets, graph)).verified.get(source.publication.revisionId);
  if (!original) throw new Error('Current historical content has no authenticated administrative anchor.');
  if (stored && JSON.stringify(original.record) !== JSON.stringify(canonicalRecord3(record))) throw new Error('Current signed content differs from the local record.');
  return { reference: revisionReference(original), signed: Boolean(stored) };
}
export function withAnchor(current, reference) {
  const anchors = [...current]; const existing = anchors.find(value => value.revision === reference.revision);
  if (existing && JSON.stringify(existing) !== JSON.stringify(reference)) throw new Error('Conflicting authenticated content anchor.');
  if (!existing) anchors.push({ ...reference });
  return anchors.sort((a, b) => a.revision < b.revision ? -1 : 1);
}
export async function verifyAdministration2(snapshot, record) {
  if (snapshot.authority?.format !== 2 || snapshot.administration?.version !== 2 || !Array.isArray(snapshot.administration.operations) || snapshot.administration.operations.length > 256 || snapshot.administration.operations.filter(value => value.phase !== 'published').length > 32) throw new Error('Administrative-v2 state is damaged. Preserve it for recovery.');
  const graph = await verifyAuthorityGraph(snapshot.authority.chain, { vaultId: record.vaultId, rootFingerprint: snapshot.authority.rootFingerprint, expectedHead: snapshot.authority.head });
  const state = authorityState(graph);
  if (state.payload.keyEpoch !== record.keyEpoch || await protectionDigest(record) !== state.payload.protectionDigest) throw new Error('Administrative protection does not match the current vault.');
  return state;
}
export async function prepareBootstrap2(passphrase, input, record, active, previous) {
  if (record.parents.length) throw new Error('Unsigned ancestry requires explicit migration. No signed parent history was invented.');
  const admin = await createAdministrativeKey(passphrase, record); const device = await createDeviceKey(active.bytes, record);
  const payload = { kind: 'securepass-authorization', version: 2, vaultId: record.vaultId, keyEpoch: record.keyEpoch, revision: crypto.randomUUID(), parents: [], reason: 'bootstrap', adminKey: admin.envelope.publicKey, devices: [{ id: input.deviceId, publicKey: device.envelope.publicKey }], protectionDigest: await protectionDigest(record), keyHistoryDigest: null, recovery: null, contentAnchors: [], contentVersion: 3, writerVersion: 2 };
  const signed = await createAuthorityState(payload, [{ parent: null, role: 'admin', privateKey: admin.privateKey }]);
  const rootFingerprint = await signingKeyFingerprint(payload.adminKey); const chain = [signed];
  const state = authorityState(await verifyAuthorityGraph(chain, { vaultId: record.vaultId, rootFingerprint }));
  const writer = { author: input.deviceId, envelope: device.envelope };
  const operation = { id: input.operationId, kind: 'bootstrap', request: input, previousHead: null, head: state.hash, signed, administrativeKey: admin.envelope, material: materialFor(record, previous), phase: 'pending-publication' };
  return { state, operation, authority: { format: 2, rootFingerprint, head: state.hash, chain }, administration: append(previous, admin.envelope, operation, writer), writer, signedPacket: await packetFor(record, writer, device.privateKey, state) };
}
export async function prepareDeviceChange2(kind, passphrase, input, record, active, previous, state) {
  if (!['enroll', 'revoke'].includes(kind)) throw new Error('Invalid device administrative change.');
  let devices = [...state.payload.devices]; const found = devices.find(device => device.id === input.deviceId);
  if (kind === 'enroll') {
    if (found) throw new Error('Device identity already exists. Do not replace its key implicitly.');
    devices.push({ id: input.deviceId, publicKey: input.publicKey }); devices.sort((a, b) => a.id < b.id ? -1 : 1);
  } else {
    if (!found) throw new Error('This device is not currently enrolled.');
    if (devices.length === 1) throw new Error('Cannot revoke the last authorized device.');
    devices = devices.filter(device => device.id !== input.deviceId);
  }
  return prepareChange2(kind, passphrase, input, record, active, previous, state, { devices });
}
export async function prepareRecoveryChange2(kind, passphrase, input, record, active, previous, state, value) {
  if (!['recovery-set', 'recovery-clear'].includes(kind) || kind === 'recovery-clear' && !state.payload.recovery) throw new Error('Invalid recovery administrative change.');
  const material = kind === 'recovery-clear' ? null : canonicalRecoveryMaterial(value);
  if (material && (material.privateEnvelope.vaultId !== record.vaultId || material.rootEnvelope.keyEpoch !== record.keyEpoch)) throw new Error('Recovery candidate context mismatch.');
  return prepareChange2(kind, passphrase, input, record, active, previous, state, { recovery: material ? await recoveryPolicy(material) : null }, material);
}
async function prepareChange2(kind, passphrase, input, record, active, previous, state, changes, recoveryMaterial) {
  const protectedKey = previous.administration.envelope;
  if (protectedKey?.publicKey !== state.payload.adminKey) throw new Error('Current administrative private key unavailable. Use recovery.');
  const privateKey = await unlockAdministrativeKey(protectedKey, passphrase, record);
  const devices = changes.devices || state.payload.devices;
  const { reference: parent } = await currentContentReference(record, state); const anchors = withAnchor(state.payload.contentAnchors, parent);
  const signed = await createAuthorityState({ ...state.payload, ...changes, revision: crypto.randomUUID(), parents: [state.hash], reason: kind, devices, contentAnchors: anchors }, [{ parent: state.hash, role: 'admin', privateKey }]);
  const chain = [...previous.authority.chain, signed];
  const next = authorityState(await verifyAuthorityGraph(chain, { vaultId: record.vaultId, rootFingerprint: previous.authority.rootFingerprint, checkpoint: state.hash, expectedHead: await authorityDigest(signed.payload) }));
  const material = materialFor(record, previous);
  if (recoveryMaterial !== undefined) material.recovery = recoveryMaterial;
  const operation = { id: input.operationId, kind, request: input, previousHead: state.hash, head: next.hash, signed, administrativeKey: protectedKey, material, phase: 'pending-publication' };
  const writer = previous.administration.localWriter;
  const retained = writer && devices.some(device => device.id === writer.author && device.publicKey === writer.envelope.publicKey) ? writer : null;
  const result = { state: next, operation, authority: { ...previous.authority, head: next.hash, chain }, administration: append(previous, protectedKey, operation, retained) };
  if (recoveryMaterial === null) delete result.administration.recoveryMaterial;
  else if (recoveryMaterial !== undefined) result.administration.recoveryMaterial = recoveryMaterial;
  if (retained) {
    const signer = await unlockDeviceKey(retained.envelope, active.bytes, record);
    result.nextRecord = await encryptEntries(record, active.entries, active.bytes, [parent.revision]);
    result.signedPacket = await packetFor(result.nextRecord, retained, signer, next, [parent]);
  }
  return result;
}
