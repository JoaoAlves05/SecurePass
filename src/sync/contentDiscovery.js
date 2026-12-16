import { verifyContentHistory, MAX_CONTENT_PACKETS } from './contentHistory2.js';

const MAX_BYTES = 64 * 1024 * 1024; const MAX_PACKET = 16 * 1024 * 1024;
const encoder = new TextEncoder();
const identity = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);

export function contentInventory(files, vaultId) {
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
// Reads every unknown content file. Damaged or unauthenticated files are counted
// and left untouched on Drive; they never hide or block authenticated versions.
export async function readContent({ reader, binding, packets = [], graph, guard = () => {}, signal }) {
  guard();
  const listed = contentInventory(await reader.list(binding, { signal }), binding.vaultId); guard();
  const known = new Set(packets.map(packet => packet.publication.revisionId)); const fetched = new Map(); const damaged = new Set();
  let size = 0;
  for (const file of listed.files) {
    if (known.has(file.revision)) continue;
    if (fetched.size + packets.length >= MAX_CONTENT_PACKETS) throw new Error('Drive has too many unread versions. Open SecurePass on an up-to-date device so it can remove older ones, then try again.');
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
  const after = contentInventory(await reader.list(binding, { signal }), binding.vaultId); guard();
  if (JSON.stringify(listed) !== JSON.stringify(after)) throw new Error('Drive inventory changed. Inspect again.');
  return { history, fetched, issues: listed.invalid + damaged.size + history.unverified.filter(revision => fetched.has(revision)).length };
}
