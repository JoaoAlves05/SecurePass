// Reads the stored account history with the active session key, as the History screen would.
export async function historyItems() {
  const storage = await import('../../src/utils/storage.js');
  const session = await import('../../src/vault/session.js');
  const { openHistory } = await import('../../src/vault/historyRecord.js');
  const active = await session.current(await storage.readLocalVaultRecordRaw());
  const stored = await storage.readHistoryRecord();
  return stored ? openHistory(stored, active.record, active.bytes) : [];
}

// The vault cannot be written while the named records are still stored, as on a disk that has room
// only once they are deleted.
export async function fullUntilDeleted(...keys) {
  const { IDBObjectStore } = await import('fake-indexeddb');
  const { put, delete: remove } = IDBObjectStore.prototype;
  const held = new Set(keys);
  IDBObjectStore.prototype.put = function (value, key) {
    if (keys.includes(key) || (key === 'securepassVault' && held.size)) throw new DOMException('Full.', 'QuotaExceededError');
    return put.apply(this, arguments);
  };
  IDBObjectStore.prototype.delete = function (key) { held.delete(key); return remove.apply(this, arguments); };
  return () => { IDBObjectStore.prototype.put = put; IDBObjectStore.prototype.delete = remove; };
}

// Every write of the named keys fails as a full disk would.
export async function fillStorage(...keys) {
  const { IDBObjectStore } = await import('fake-indexeddb');
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    if (keys.includes(key)) throw new DOMException('Full.', 'QuotaExceededError');
    return original.apply(this, arguments);
  };
  return () => { IDBObjectStore.prototype.put = original; };
}
