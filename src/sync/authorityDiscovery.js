import { verifyAuthorityGraph, authorityState, authorityDigest } from './authorizationGraph.js';
import { canonicalAdministrationGraph, verifyAdministrationPublication2, MAX_ADMINISTRATION_BYTES } from './administrationProtocol2.js';

export const MAX_DISCOVERY_FILES = 512;
export const MAX_DISCOVERY_BYTES = 64 * 1024 * 1024;
const encoder = new TextEncoder();
const opaque = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const hashId = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function inventory(files, vaultId) {
  if (!Array.isArray(files) || files.length > 10000) throw new Error('Incomplete or oversized authority discovery.');
  const ids = new Set(); const selected = [];
  for (const file of files) {
    if (typeof file?.id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(file.id) || ids.has(file.id)) throw new Error('Inconsistent authority discovery.');
    ids.add(file.id);
    const properties = file.appProperties;
    if (properties?.vaultId !== vaultId || properties.kind !== 'authorization') continue;
    if (!hashId(properties.revisionId) || !hashId(properties.digest)) throw new Error('Invalid administrative file identity.');
    if (selected.length >= MAX_DISCOVERY_FILES) throw new Error('Authority discovery exceeds file budget.');
    selected.push({ id: file.id, head: properties.revisionId, digest: properties.digest });
  }
  return selected.sort((a, b) => a.id < b.id ? -1 : 1);
}

function contentInventory(files, vaultId) {
  const revisions = files.filter(file => file.appProperties?.vaultId === vaultId && (file.appProperties.kind ?? 'revision') === 'revision').map(file => file.appProperties.revisionId);
  return [...new Set(revisions)].sort();
}

// Read-only. Either every administrative packet of the bound vault is read and
// verified against the caller's independent trust, or the whole discovery fails.
// A complete listing still cannot prove that the provider returned fresh data.
export async function discoverAuthority({ reader, binding, trust, localChain = null, published = [], assertCurrent, signal }) {
  if (typeof reader?.list !== 'function' || typeof reader?.download !== 'function' || typeof assertCurrent !== 'function') throw new Error('A bounded Drive reader and live context guard are required.');
  if (!['accountId', 'vaultId', 'generation'].every(key => opaque(binding?.[key])) || trust?.vaultId !== binding.vaultId || !hashId(trust.rootFingerprint)) throw new Error('Exact Drive binding and an independent root are required.');
  if (!Array.isArray(published) || !published.every(hashId) || trust.checkpoint !== undefined && !hashId(trust.checkpoint)) throw new Error('Invalid known administrative checkpoint.');
  const pinned = Object.freeze({ accountId: binding.accountId, vaultId: binding.vaultId, generation: binding.generation });
  const root = { vaultId: pinned.vaultId, rootFingerprint: trust.rootFingerprint };
  const required = [...new Set([...published, ...(trust.checkpoint === undefined ? [] : [trust.checkpoint])])];
  const local = localChain === null ? null : canonicalAdministrationGraph(localChain);
  const guard = async () => { signal?.throwIfAborted(); await assertCurrent(pinned); signal?.throwIfAborted(); };
  const union = new Map();
  let localHead = null;
  if (local) {
    localHead = authorityState(await verifyAuthorityGraph(local, root));
    if (!localHead.live) throw new Error('Local authority has an unresolved fork.');
    for (const node of local) union.set(await authorityDigest(node.payload), node);
  }
  await guard();
  const listed = await reader.list(pinned, { signal });
  const files = inventory(listed, pinned.vaultId);
  // Identifiers only. They are untrusted hints that unread content exists.
  const contentRevisions = Object.freeze(contentInventory(listed, pinned.vaultId));
  const packets = new Map(); const remote = new Map(); let size = 0;
  for (const file of files) {
    await guard();
    const body = await reader.download(pinned, file.id, { signal });
    if (typeof body !== 'string' || body.length > MAX_ADMINISTRATION_BYTES) throw new Error('Administrative packet exceeds limit.');
    const data = encoder.encode(body); size += data.length;
    if (size > MAX_DISCOVERY_BYTES) throw new Error('Authority discovery exceeds byte budget.');
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(value => value.toString(16).padStart(2, '0')).join('');
    if (digest !== file.digest) throw new Error('Administrative packet differs from its declared digest.');
    const known = packets.get(file.head);
    if (known) {
      if (known.body !== body) throw new Error('Same administrative state has inconsistent packets.');
      continue;
    }
    const verified = await verifyAdministrationPublication2(body, { vaultId: pinned.vaultId, revisionId: file.head }, root);
    packets.set(file.head, { body, verified });
    for (const node of verified.chain) {
      const hash = await authorityDigest(node.payload);
      if (!remote.has(hash)) remote.set(hash, node);
      // Local proof bytes win: pending journal entries refer to those exact bytes.
      if (!union.has(hash)) union.set(hash, node);
    }
  }
  await guard();
  const after = inventory(await reader.list(pinned, { signal }), pinned.vaultId);
  if (JSON.stringify(files) !== JSON.stringify(after)) throw new Error('Administrative history changed. Review again.');
  await guard();
  if (required.some(hash => !remote.has(hash))) throw new Error('Known published authority is missing remotely. Preserve local state and review the account.');
  if (!remote.size) return Object.freeze({ relation: 'absent', binding: pinned, localHead: localHead?.hash ?? null, remoteHeads: Object.freeze([]), packet: null, chain: null, contentRevisions });
  const graph = await verifyAuthorityGraph([...union.values()], root);
  const remoteHeads = Object.freeze([...(await verifyAuthorityGraph([...remote.values()], root)).heads]);
  let relation = 'received';
  if (graph.heads.length > 1) relation = 'fork';
  else if (localHead) relation = graph.heads[0] !== localHead.hash ? 'remote-ahead' : remote.has(localHead.hash) ? 'current' : 'local-ahead';
  const selected = ['received', 'remote-ahead'].includes(relation) ? packets.get(graph.heads[0]) : null;
  if (['received', 'remote-ahead'].includes(relation) && !selected) throw new Error('Administrative head packet is missing.');
  return Object.freeze({
    relation, binding: pinned, localHead: localHead?.hash ?? null, remoteHeads, heads: graph.heads, contentRevisions,
    chain: canonicalAdministrationGraph([...union.values()]),
    headPackets: Object.freeze(graph.heads.filter(hash => packets.has(hash)).map(hash => Object.freeze({ head: hash, body: packets.get(hash).body }))),
    packet: selected ? Object.freeze({ body: selected.body, head: graph.heads[0] }) : null
  });
}
