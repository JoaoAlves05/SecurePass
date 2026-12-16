import { verifyContentHistory, MAX_CONTENT_PACKETS } from '../sync/contentHistory2.js';
import { requireAuthorityState } from '../sync/authorizationGraph.js';
import { openKeyHistory } from '../sync/keyHistory.js';
import { decryptPayloadWithKey } from './crypto.js';
import { createPayload } from './payload.js';
import { planThreeWayMerge } from './threeWayMerge.js';
import { registerAuthenticatedPlan } from './authenticatedMerge.js';

const MAX_BYTES = 64 * 1024 * 1024; const MAX_PACKET = 16 * 1024 * 1024;
const encoder = new TextEncoder();
const identity = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);

export async function openEpochKeys(record, bytes, administration, state) {
  const older = administration?.keyHistory ? await openKeyHistory(administration.keyHistory, bytes, state) : [];
  return new Map([[record.keyEpoch, new Uint8Array(bytes)], ...older.map(value => [value.keyEpoch, value.bytes])]);
}
export const clearEpochKeys = keys => { for (const bytes of keys?.values() || []) bytes.fill(0); };

function inventory(files, vaultId) {
  if (!Array.isArray(files) || files.length > 10000) throw new Error('Incomplete Drive inventory. Retry inspection.');
  const ids = new Set(); const selected = []; let invalid = 0;
  for (const file of files) {
    if (typeof file?.id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(file.id) || ids.has(file.id)) throw new Error('Inconsistent Drive inventory. Retry inspection.');
    ids.add(file.id);
    if (file.appProperties?.vaultId !== vaultId || (file.appProperties.kind ?? 'revision') !== 'revision') continue;
    if (identity(file.appProperties.revisionId)) selected.push({ id: file.id, revision: file.appProperties.revisionId }); else invalid++;
  }
  return { files: selected.sort((a, b) => a.id < b.id ? -1 : 1), invalid };
}
// Retired ancestors may be absent: their exact digests stay signed in children.
function ancestry(verified, start) {
  const seen = new Set(); const queue = [start];
  while (queue.length) { const id = queue.pop(); if (seen.has(id)) continue; seen.add(id); queue.push(...(verified.get(id)?.record.parents || [])); }
  return seen;
}

// Reads every unknown content file. Damaged or unauthenticated files are counted
// and left untouched on Drive; they never hide or block authenticated versions.
export async function inspectContent2({ reader, binding, packets, record, state, guard, signal }) {
  const { graph } = requireAuthorityState(state, { live: true }); guard();
  const listed = inventory(await reader.list(binding, { signal }), binding.vaultId); guard();
  const known = new Map(packets.map(packet => [packet.publication.revisionId, packet.publication.body])); const fetched = new Map(); const damaged = new Set();
  let size = 0;
  for (const file of listed.files) {
    if (known.has(file.revision)) continue;
    if (fetched.size + packets.length >= MAX_CONTENT_PACKETS) throw new Error('Drive has too many unread versions. Clean up older versions from an up-to-date device first.');
    const body = await reader.download(binding, file.id, { signal }); guard();
    size += typeof body === 'string' ? encoder.encode(body).length : MAX_BYTES + 1;
    if (size > MAX_BYTES) throw new Error('Unread Drive versions exceed the supported size.');
    if (body.length > MAX_PACKET || fetched.has(file.revision) && fetched.get(file.revision) !== body) { damaged.add(file.revision); continue; }
    fetched.set(file.revision, body);
  }
  for (const revision of damaged) fetched.delete(revision);
  const remote = [...fetched].map(([revisionId, body]) => ({ body, publication: { vaultId: binding.vaultId, revisionId } }));
  let history;
  try { history = await verifyContentHistory([...packets, ...remote], graph); } catch (error) {
    // Isolate a malformed packet instead of making all the others unavailable.
    const usable = [];
    for (const packet of remote) { try { await verifyContentHistory([...packets, packet], graph); usable.push(packet); } catch { damaged.add(packet.publication.revisionId); } }
    if (usable.length === remote.length) throw error;
    history = await verifyContentHistory([...packets, ...usable], graph);
  }
  guard();
  if (!history.verified.has(record.revision)) throw new Error('This device has unsigned changes. Sign them before comparing versions.');
  const after = inventory(await reader.list(binding, { signal }), binding.vaultId); guard();
  if (JSON.stringify(listed) !== JSON.stringify(after)) throw new Error('Drive inventory changed. Inspect again.');
  const own = ancestry(history.verified, record.revision);
  return {
    history, fetched, files: listed.files, own,
    heads: history.heads.filter(revision => !own.has(revision)),
    issues: listed.invalid + damaged.size + history.unverified.filter(revision => fetched.has(revision)).length
  };
}
export async function decryptContent2(value, keys) {
  const key = keys.get(value.record.keyEpoch);
  if (!key) throw new Error('This version uses a key this device does not have. It was preserved.');
  return decryptPayloadWithKey(value.record, key, { requireIdentity: true });
}
export async function planContentMerge2({ inspection, record, remote, keys, state, binding, guard }) {
  const { verified } = inspection.history;
  if (!inspection.heads.includes(remote)) throw new Error('Selected remote revision is missing. Preserve branches and review discovery again.');
  const theirs = ancestry(verified, remote); const shared = [...inspection.own].filter(id => theirs.has(id));
  const nearest = shared.filter(id => !shared.some(other => other !== id && ancestry(verified, other).has(id)));
  const local = await decryptContent2(verified.get(record.revision), keys); const incoming = await decryptContent2(verified.get(remote), keys); guard();
  // Without one readable common base nothing is inferred: every difference
  // becomes an explicit decision instead of an automatic deletion or overwrite.
  const single = nearest.length === 1 && verified.has(nearest[0]) ? nearest[0] : null;
  const base = single ? await decryptContent2(verified.get(single), keys) : createPayload([]); guard();
  const plan = planThreeWayMerge({ base: base.entries, local: local.entries, remote: incoming.entries, history: [base, local, incoming], assertCurrent: guard,
    identity: { vaultId: record.vaultId, keyEpoch: record.keyEpoch, base: single || 'no-common-base', local: record.revision, remote } });
  const packets = [...theirs].filter(id => inspection.fetched.has(id) && verified.has(id)).reverse()
    .map(id => ({ authorization: verified.get(id).authorization, publication: { vaultId: record.vaultId, revisionId: id, body: inspection.fetched.get(id) } }));
  registerAuthenticatedPlan(plan, {
    binding: Object.freeze({ accountId: binding.accountId, vaultId: binding.vaultId, generation: binding.generation }), authorization: state.hash, protocol: 2, packets,
    // A direct descendant is applied byte for byte, without another revision.
    forward: single === record.revision ? { record: structuredClone(verified.get(remote).record), payload: incoming } : null
  });
  return plan;
}
