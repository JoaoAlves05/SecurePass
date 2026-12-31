// Reads the stored account history with the active session key, as the History screen would.
export async function historyItems() {
  const storage = await import('../../src/utils/storage.js');
  const session = await import('../../src/vault/session.js');
  const { openHistory } = await import('../../src/vault/historyRecord.js');
  const active = await session.current(await storage.readLocalVaultRecordRaw());
  const stored = await storage.readHistoryRecord();
  return stored ? openHistory(stored, active.record, active.bytes) : [];
}

// Every write of the named keys fails as a full disk would.
export async function fillStorage(...keys) {
  const { IDBObjectStore } = await import('fake-indexeddb');
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    if (keys.includes(key) && (key !== 'recovery' || value.length)) throw new DOMException('Full.', 'QuotaExceededError');
    return original.apply(this, arguments);
  };
  return () => { IDBObjectStore.prototype.put = original; };
}
