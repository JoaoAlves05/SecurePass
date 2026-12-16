import { authorityState, requireAuthorityState } from './authorizationGraph.js';
import { verifySignedRevision2, parentReferences, anchorReferences } from './revisionProtocol2.js';

export const MAX_CONTENT_PACKETS = 256;
// Accepts content only when a currently authorized writer signed it, or when
// such content/current administration names its exact digest. An old signature
// alone is never enough. Anything else is returned as unverified, not dropped.
export async function verifyContentHistory(packets, graph) {
  if (!Array.isArray(packets) || packets.length > MAX_CONTENT_PACKETS) throw new Error('Signed content history exceeds limit.');
  const state = authorityState(graph); requireAuthorityState(state, { live: true });
  const sources = new Map();
  for (const packet of packets) {
    const copy = { body: packet?.body ?? packet?.publication?.body, publication: { vaultId: packet?.publication?.vaultId, revisionId: packet?.publication?.revisionId } };
    const previous = sources.get(copy.publication.revisionId);
    if (previous && previous.body !== copy.body) throw new Error('Same signed revision has inconsistent contents.');
    sources.set(copy.publication.revisionId, copy);
  }
  const verified = new Map(); const missing = new Set(); const live = []; const queue = [...anchorReferences(state)];
  for (const [revision, source] of sources) {
    try {
      const value = await verifySignedRevision2(source.body, source.publication, { graph });
      verified.set(revision, value); live.push(revision); queue.push(...parentReferences(value));
    } catch { /* Historical or untrusted; only an authenticated reference decides. */ }
  }
  while (queue.length) {
    const reference = queue.pop(); const known = verified.get(reference.revision);
    if (known) { if (known.digest !== reference.digest) throw new Error('Authenticated ancestry has conflicting contents.'); continue; }
    const source = sources.get(reference.revision);
    if (!source) { missing.add(reference.revision); continue; }
    const value = await verifySignedRevision2(source.body, source.publication, { graph, reference });
    verified.set(reference.revision, value); queue.push(...parentReferences(value));
  }
  const parents = new Set([...verified.values()].flatMap(value => value.record.parents));
  return {
    verified, live, missing: [...missing].sort(),
    heads: [...verified.keys()].filter(revision => !parents.has(revision)).sort(),
    unverified: [...sources.keys()].filter(revision => !verified.has(revision)).sort()
  };
}
