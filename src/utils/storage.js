import { formatProblem } from '../vault/format.js';
import { VAULT_KEY, HISTORY_KEY, LAST_CHANGE_KEY, SECUREPASS_DB_NAME, DB_VERSION, DB_STORE_NAME } from '../constants.js';

function handleRuntimeError(reject) {
  const err = chrome.runtime?.lastError;
  if (err) {
    reject(new Error(err.message));
    return true;
  }
  return false;
}

export function getStorage(area = 'local', keys = null) {
  return new Promise((resolve, reject) => {
    try {
      chrome.storage[area].get(keys, items => {
        if (!handleRuntimeError(reject)) resolve(items);
      });
    } catch (e) {
      reject(e);
    }
  });
}

export function setStorage(area = 'local', items) {
  return new Promise((resolve, reject) => {
    try {
      chrome.storage[area].set(items, () => {
        if (!handleRuntimeError(reject)) resolve();
      });
    } catch (e) {
      reject(e);
    }
  });
}

export function removeStorage(area = 'local', keys) {
  return new Promise((resolve, reject) => {
    try {
      chrome.storage[area].remove(keys, () => {
        if (!handleRuntimeError(reject)) resolve();
      });
    } catch (e) {
      reject(e);
    }
  });
}

export function clearStorage(area = 'local') {
  return new Promise((resolve, reject) => {
    try {
      chrome.storage[area].clear(() => {
        if (!handleRuntimeError(reject)) resolve();
      });
    } catch (e) {
      reject(e);
    }
  });
}

export function onStorageChanged(listener) {
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export function deleteIndexedDb(name) {
  return new Promise((resolve, reject) => {
    try {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error(`Failed to delete ${name}`));
      request.onblocked = () => reject(new Error(`Unable to delete ${name} because it is still open.`));
    } catch (e) {
      reject(e);
    }
  });
}

export function getDB() {
  return new Promise((resolve, reject) => {
    try {
      const request = indexedDB.open(SECUREPASS_DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(DB_STORE_NAME)) {
          db.createObjectStore(DB_STORE_NAME);
        }
      };
      request.onsuccess = (e) => resolve(e.target.result);
      request.onerror = () => reject(request.error);
    } catch (e) {
      reject(e);
    }
  });
}

export const recordRevision = record => record?.revision || null;

export async function readLocalVaultRecordRaw() {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readonly');
    let result;
    const request = tx.objectStore(DB_STORE_NAME).get(VAULT_KEY);
    request.onsuccess = () => { result = request.result || null; };
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('Vault read aborted.')); };
  });
}

export const CHECKPOINT_LIMIT = 3;

// `history` is the account history and `lastChange` the point of the last large change to store with
// this write: undefined leaves them, null deletes them.
export async function writeLocalVaultRecordRaw(record, expectedRevision, { recoveryRecords, expectedRecoveryRecords, historyOnly = false, history, lastChange } = {}) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readwrite');
    const store = tx.objectStore(DB_STORE_NAME);
    let failure;
    const request = store.get(VAULT_KEY);
    request.onsuccess = () => {
      const previous = request.result || null;
      // A vault in another format is never overwritten, whatever the caller expected to find.
      const problem = previous && formatProblem(previous);
      if (problem) {
        failure = new Error(problem);
        tx.abort();
        return;
      }
      if (expectedRevision !== undefined && recordRevision(previous) !== expectedRevision) {
        failure = new Error('Vault changed in another context. Unlock again.');
        tx.abort();
        return;
      }
      const recovery = store.get('recovery');
      recovery.onsuccess = () => {
        const existing = recovery.result || [];
        if (expectedRecoveryRecords !== undefined && JSON.stringify(existing) !== JSON.stringify(expectedRecoveryRecords)) {
          failure = new Error('Recovery history changed. Review the checkpoints again.');
          tx.abort();
          return;
        }
        try {
          if (recoveryRecords !== undefined) store.put(recoveryRecords.slice(0, CHECKPOINT_LIMIT), 'recovery');
          else if (previous && !historyOnly) store.put([previous, ...existing].slice(0, CHECKPOINT_LIMIT), 'recovery');
          if (history === null) store.delete(HISTORY_KEY);
          else if (history !== undefined) store.put(history, HISTORY_KEY);
          if (lastChange === null) store.delete(LAST_CHANGE_KEY);
          else if (lastChange !== undefined) store.put(lastChange, LAST_CHANGE_KEY);
          if (!historyOnly) store.put(record, VAULT_KEY);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    };
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = tx.onabort = () => { db.close(); reject(failure || tx.error || new Error('Vault write aborted.')); };
  });
}

export const readHistoryRecord = () => readStored(HISTORY_KEY);
export const readLastChange = () => readStored(LAST_CHANGE_KEY);
async function readStored(key) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readonly');
    const request = tx.objectStore(DB_STORE_NAME).get(key);
    tx.oncomplete = () => { db.close(); resolve(request.result || null); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('History read failed.')); };
  });
}

export async function readRecoveryRecords() {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readwrite');
    const request = tx.objectStore(DB_STORE_NAME).get('recovery');
    request.onsuccess = () => {
      if (request.result?.length > CHECKPOINT_LIMIT) tx.objectStore(DB_STORE_NAME).put(request.result.slice(0, CHECKPOINT_LIMIT), 'recovery');
    };
    tx.oncomplete = () => { db.close(); resolve((request.result || []).slice(0, CHECKPOINT_LIMIT)); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('Recovery read failed.')); };
  });
}

export async function snapshotId(record) {
  if (record.revision) return record.revision;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(record)));
  return `unversioned-${Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}
