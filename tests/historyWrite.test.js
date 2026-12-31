import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { IDBObjectStore } from 'fake-indexeddb';
import { installChrome, resetStorage } from './helpers/chrome.js';
import { historyItems, fillStorage } from './helpers/history.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const PASS = 'Disposable history master 123!';
const entry = (id, password = `Fictional ${id} secret`) => ({ id, site: `https://${id}.example`, username: id, password, notes: `Private note ${id}` });
beforeEach(async () => { await vault.lockVault(); resetStorage(); await vault.initializeVault(PASS); });
const passwords = async () => (await historyItems()).map(item => item.entry.password);

test('an edit keeps the previous version, encrypted, and an unchanged save keeps nothing', async () => {
  await vault.storeCredential(entry('a'));
  assert.equal(await storage.readHistoryRecord(), null, 'adding an account replaces nothing');
  await vault.updateCredential('a', { password: 'second' });
  await vault.updateCredential('a', { password: 'second' });
  await vault.updateCredential('a', { notes: 'changed' });
  assert.deepEqual(await passwords(), ['Fictional a secret', 'second']);
  const stored = await storage.readHistoryRecord();
  assert.ok(stored.data.byteLength > 16);
  assert.doesNotMatch(Buffer.from(stored.data).toString('latin1') + JSON.stringify(stored), /Fictional|Private|second|a\.example/);
});

test('a deleted account survives fifty edits of other accounts and comes back', async () => {
  await vault.storeCredential(entry('gone'));
  for (let i = 0; i < 5; i++) await vault.storeCredential(entry(`other${i}`));
  await vault.deleteCredential('gone');
  for (let edit = 0; edit < 50; edit++) await vault.updateCredential(`other${edit % 5}`, { password: `edit-${edit}` });
  const kept = (await historyItems()).filter(item => item.entry.id === 'gone');
  assert.equal(kept.length, 1);
  assert.equal(kept[0].entry.password, 'Fictional gone secret');
  assert.equal(kept[0].entry.notes, 'Private note gone');
});

test('an aborted write leaves both the vault and the history as they were', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  const before = await storage.readLocalVaultRecordRaw(); const history = await storage.readHistoryRecord();
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    const request = original.apply(this, args);
    if (args[1] === 'securepassVault') request.addEventListener('success', () => this.transaction.abort());
    return request;
  };
  try { await assert.rejects(vault.deleteCredential('a'), /aborted/); }
  finally { IDBObjectStore.prototype.put = original; }
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before);
  assert.deepEqual(await storage.readHistoryRecord(), history);
});

test('with no room for the history, the save still happens and says so', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  const history = await storage.readHistoryRecord();
  const restore = await fillStorage('accountHistory'); const report = {};
  try { await vault.updateCredential('a', { password: 'third' }, report); } finally { restore(); }
  assert.equal(report.historyWarning, 'not-recorded');
  assert.equal((await vault.listCredentials())[0].password, 'third');
  assert.deepEqual(await storage.readHistoryRecord(), history, 'what was already kept stays');
  assert.equal((await storage.readRecoveryRecords()).length, 3);
});

test('with no room for any history, the history is dropped to save the vault and says so', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  const restore = await fillStorage('accountHistory', 'recovery'); const report = {};
  try { await vault.deleteCredential('a', report); } finally { restore(); }
  assert.equal(report.historyWarning, 'cleared');
  assert.deepEqual(await vault.listCredentials(), []);
  assert.equal(await storage.readHistoryRecord(), null);
  assert.deepEqual(await storage.readRecoveryRecords(), []);
});

test('a vault too large to write still fails and changes nothing', async () => {
  await vault.storeCredential(entry('a'));
  const before = await storage.readLocalVaultRecordRaw();
  const restore = await fillStorage('securepassVault');
  try { await assert.rejects(vault.deleteCredential('a'), { name: 'QuotaExceededError' }); } finally { restore(); }
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before);
});

test('a history that cannot be read is left alone and reported', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  const active = await storage.readLocalVaultRecordRaw();
  const stored = await storage.readHistoryRecord();
  const damaged = { ...stored, data: new ArrayBuffer(32) };
  await storage.writeLocalVaultRecordRaw(active, active.revision, { historyOnly: true, history: damaged });
  const report = {};
  await vault.updateCredential('a', { password: 'third' }, report);
  assert.equal(report.historyWarning, 'unreadable');
  assert.equal((await vault.listCredentials())[0].password, 'third');
  assert.deepEqual(await storage.readHistoryRecord(), damaged);
});

test('a new vault does not inherit a leftover history', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  const db = await storage.getDB();
  await new Promise(resolve => { const tx = db.transaction('vault', 'readwrite'); tx.objectStore('vault').delete('securepassVault'); tx.oncomplete = resolve; });
  db.close();
  await vault.lockVault(); await vault.initializeVault(PASS);
  assert.equal(await storage.readHistoryRecord(), null);
});
