import { getDB, readLocalVaultRecordRaw } from '../utils/storage.js';
import { DB_STORE_NAME } from '../constants.js';
import { contentInventory } from './contentDiscovery.js';
import { revisionBodyIdentity } from './revisionProtocol2.js';
import { signedHistoryKey } from './signedHistoryModel.js';
import { readSignedHistory } from './signedHistoryStore.js';

const BATCH = 20; const MIN_AGE = 30 * 24 * 60 * 60 * 1000; const CROWDED = 160; const CROWDED_BYTES = 40 * 1024 * 1024;
async function forget(vaultId, revisions) {
  const db = await getDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readwrite'); const store = tx.objectStore(DB_STORE_NAME); const request = store.get(signedHistoryKey(vaultId));
    request.onsuccess = () => {
      const { retired = [], ...value } = request.result || {}; if (!value.packets) return;
      const kept = retired.filter(item => !revisions.has(item.revision)); store.put({ ...value, ...(kept.length ? { retired: kept } : {}) }, signedHistoryKey(vaultId));
    };
    tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('Retention update failed.')); };
  });
}
// Removes only versions that this device already replaced at least 64 versions
// ago, by exact authenticated digest. Current versions, other branches, unknown
// or damaged files and administrative history are never candidates. Stopping at
// any point is safe: the next run lists again and continues.
export async function retireRemoteContent({ transport, binding, now = Date.now }) {
  const { packets, retired = [] } = await readSignedHistory(binding.vaultId);
  if (!retired.length) return { removed: 0 };
  const files = await transport.list(binding); const inventory = contentInventory(files, binding.vaultId).files; const sizes = new Map(files.map(file => [file.id, Number(file.size) || 0]));
  const record = await readLocalVaultRecordRaw(); const current = new Set(packets.map(packet => packet.publication.revisionId));
  // The replacement must really be there before anything older goes away.
  if (record?.vaultId !== binding.vaultId || !inventory.some(file => file.revision === record.revision)) return { removed: 0 };
  const crowded = inventory.length > CROWDED || inventory.reduce((sum, file) => sum + sizes.get(file.id), 0) > CROWDED_BYTES;
  const done = new Set(); let removed = 0; let examined = 0;
  for (const item of retired) {
    if (current.has(item.revision)) { done.add(item.revision); continue; }
    const matches = inventory.filter(file => file.revision === item.revision); let waiting = false;
    for (const file of matches) {
      if (examined >= BATCH) { waiting = true; break; }
      examined++; const body = await transport.download(binding, file.id); let found;
      try { found = { ...await revisionBodyIdentity(body), updatedAt: Date.parse(JSON.parse(body).payload.record.updatedAt) }; } catch { continue; }
      if (found.vaultId !== binding.vaultId || found.revision !== item.revision || found.digest !== item.digest || found.authorization !== item.authorization) continue;
      if (!crowded && now() - found.updatedAt < MIN_AGE) { waiting = true; break; }
      await transport.remove(binding, file.id); removed++;
    }
    if (!waiting) done.add(item.revision);
    if (examined >= BATCH || waiting) break;
  }
  if (done.size) await forget(binding.vaultId, done);
  return { removed };
}
