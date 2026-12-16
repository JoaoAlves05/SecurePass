import { readContent } from '../sync/contentDiscovery.js';
import { requireAuthorityState } from '../sync/authorizationGraph.js';
import { openKeyHistory } from '../sync/keyHistory.js';
import { decryptPayloadWithKey } from './crypto.js';
import { createPayload } from './payload.js';
import { planThreeWayMerge } from './threeWayMerge.js';
import { registerAuthenticatedPlan } from './authenticatedMerge.js';

export async function openEpochKeys(record, bytes, administration, state) {
  const older = administration?.keyHistory ? await openKeyHistory(administration.keyHistory, bytes, state) : [];
  return new Map([[record.keyEpoch, new Uint8Array(bytes)], ...older.map(value => [value.keyEpoch, value.bytes])]);
}
export const clearEpochKeys = keys => { for (const bytes of keys?.values() || []) bytes.fill(0); };

// Retired ancestors may be absent: their exact digests stay signed in children.
function ancestry(verified, start) {
  const seen = new Set(); const queue = [start];
  while (queue.length) { const id = queue.pop(); if (seen.has(id)) continue; seen.add(id); queue.push(...(verified.get(id)?.record.parents || [])); }
  return seen;
}

export async function inspectContent2({ reader, binding, packets, record, state, guard, signal }) {
  const { graph } = requireAuthorityState(state, { live: true });
  const { history, fetched, issues } = await readContent({ reader, binding, packets, graph, guard, signal });
  if (!history.verified.has(record.revision)) throw new Error('This device has unsigned changes. Sign them before comparing versions.');
  const own = ancestry(history.verified, record.revision);
  return { history, fetched, own, issues, heads: history.heads.filter(revision => !own.has(revision)) };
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
