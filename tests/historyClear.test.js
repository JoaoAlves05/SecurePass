// "Clear history" and "Delete local SecurePass data".
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const checkpoints = await import('../src/vault/checkpoints.js');
const { wipeDevice } = await import('../src/vault/recovery.js');
const { createRecord } = await import('../src/vault/crypto.js');
const PASS = 'Disposable clear master 123!';
const NEXT = 'Disposable clear master 456!';
const entry = { id: 'a', site: 'https://a.example', username: 'a', password: 'Fictional a secret' };
const revision = async () => (await storage.readLocalVaultRecordRaw()).revision;
const clearAll = async (passphrase = PASS) => checkpoints.removeCheckpoints(passphrase, await revision());
beforeEach(async () => {
  await vault.lockVault(); resetStorage(); await vault.initializeVault(PASS);
  await vault.storeCredential(entry); await vault.updateCredential('a', { password: 'second' });
});

async function damageHistory() {
  const stored = await storage.readHistoryRecord();
  const db = await storage.getDB();
  await new Promise(resolve => { const tx = db.transaction('vault', 'readwrite'); tx.objectStore('vault').put({ ...stored, data: new ArrayBuffer(32) }, 'accountHistory'); tx.oncomplete = resolve; });
  db.close();
}

test('clear history deletes the history and the checkpoints and keeps the vault', async () => {
  const before = await storage.readLocalVaultRecordRaw();
  await clearAll();
  assert.equal(await storage.readHistoryRecord(), null);
  assert.deepEqual(await storage.readRecoveryRecords(), []);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before);
});

test('a history that cannot be read can be cleared, with no checkpoints left, and the password then changes', async () => {
  for (const point of await checkpoints.checkpointStatus()) await checkpoints.removeCheckpoints(PASS, await revision(), point.id);
  await damageHistory();
  await assert.rejects(vault.changeMasterPassword(PASS, NEXT), /History can’t be read/);
  await clearAll();
  assert.equal(await storage.readHistoryRecord(), null);
  await vault.changeMasterPassword(PASS, NEXT);
  assert.equal((await vault.listCredentials())[0].password, 'second');
});

test('removing one checkpoint leaves the history as it was', async () => {
  const history = await storage.readHistoryRecord();
  const [point] = await checkpoints.checkpointStatus();
  await checkpoints.removeCheckpoints(PASS, await revision(), point.id);
  assert.deepEqual(await storage.readHistoryRecord(), history);
});

test('unlocking an older checkpoint leaves the history as it was', async () => {
  const older = await createRecord([entry], NEXT);
  const active = await storage.readLocalVaultRecordRaw();
  await storage.writeLocalVaultRecordRaw(active, active.revision, { historyOnly: true, recoveryRecords: [older.record] });
  const history = await storage.readHistoryRecord();
  await checkpoints.unlockCheckpoint(older.record.revision, NEXT, active.revision);
  assert.deepEqual(await storage.readHistoryRecord(), history);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), active);
});

test('a wrong password clears nothing', async () => {
  const history = await storage.readHistoryRecord(); const points = await storage.readRecoveryRecords();
  await assert.rejects(clearAll('Disposable wrong master 000!'));
  assert.deepEqual(await storage.readHistoryRecord(), history);
  assert.deepEqual(await storage.readRecoveryRecords(), points);
});

for (const [name, options] of [['with the password', {}], ['without unlocking', { force: true, confirmation: 'ERASE THIS DEVICE' }]]) {
  test(`deleting local data ${name} removes the history too`, async () => {
    assert.ok(await storage.readHistoryRecord());
    await wipeDevice(PASS, options);
    assert.equal(await storage.readHistoryRecord(), null);
    assert.equal(await storage.readLocalVaultRecordRaw(), null);
  });
}
