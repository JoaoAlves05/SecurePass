import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
installChrome();

const event = { addListener() {} };
chrome.runtime.onMessage = event;
chrome.alarms.onAlarm = event;
chrome.idle.onStateChanged = event;
chrome.tabs = { onRemoved: event, query: async () => [], sendMessage: async () => ({}) };
chrome.windows = { onRemoved: event, getAll: async () => [] };
chrome.action = { setBadgeText: async () => {} };

const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const { createRecord } = await import('../src/vault/crypto.js');
const session = await import('../src/vault/session.js');
const { commitLocalRecovery, wipeDevice } = await import('../src/vault/recovery.js');
const PASS = 'Fictional startup recovery master 123!';
const entry = id => ({ id, site: `https://${id}.example`, username: id, password: `Fictional ${id} secret`, notes: '' });
let boots = 0;
// Each query string evaluates the worker again, as a restarted service worker would.
async function startWorker() {
  await import(`../background/serviceWorker.js?boot=${++boots}`);
  for (let index = 0; index < 200; index++) await new Promise(resolve => setImmediate(resolve));
}
beforeEach(async () => { await vault.lockVault(); resetStorage(); await vault.initializeVault(PASS); });

test('a setup from a backup interrupted after the vault was written is finished at worker startup', async () => {
  const db = await storage.getDB();
  await new Promise(resolve => { const tx = db.transaction('vault', 'readwrite'); tx.objectStore('vault').delete('securepassVault'); tx.oncomplete = resolve; });
  db.close();
  await vault.lockVault();
  areas.local.securepassBiometric = { version: 2 };
  const next = await createRecord([entry('restored')], PASS);
  const remove = chrome.storage.local.remove;
  chrome.storage.local.remove = () => { throw new Error('Worker stopped'); };
  try { await assert.rejects(commitLocalRecovery(next, [entry('restored')], session.generation()), /Worker stopped/); }
  finally { chrome.storage.local.remove = remove; }
  assert.ok(areas.local.localRestorePending);
  await startWorker();
  assert.equal(areas.local.localRestorePending, undefined);
  assert.equal(areas.local.securepassBiometric, undefined, 'biometric setup of an earlier vault is removed');
  await vault.lockVault();
  await vault.unlockVault(PASS);
  assert.deepEqual((await vault.listCredentials()).map(item => item.id), ['restored']);
});

test('a marker left by an earlier version still keeps biometric setup of the same key', async () => {
  areas.local.securepassBiometric = { version: 2 };
  areas.local.localRestorePending = { revision: 'earlier', preserveBiometric: true };
  await startWorker();
  assert.equal(areas.local.localRestorePending, undefined);
  assert.deepEqual(areas.local.securepassBiometric, { version: 2 });
});

test('an interrupted erasure stays pending after startup until the user repeats it', async () => {
  const before = await storage.readLocalVaultRecordRaw();
  const deleteDatabase = indexedDB.deleteDatabase;
  indexedDB.deleteDatabase = () => { throw new Error('Database deletion blocked'); };
  try { await assert.rejects(wipeDevice(undefined, { force: true, confirmation: 'ERASE THIS DEVICE' }), /blocked/); }
  finally { indexedDB.deleteDatabase = deleteDatabase; }
  await startWorker();
  assert.deepEqual(areas.local.localRestorePending, { operation: 'erase' });
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before, 'startup never erases on its own');
  assert.equal((await vault.vaultStatus()).erasurePending, true);
  await wipeDevice(undefined, { force: true, confirmation: 'ERASE THIS DEVICE' });
  assert.equal(await storage.readLocalVaultRecordRaw(), null);
  assert.deepEqual(areas.local, {});
});
