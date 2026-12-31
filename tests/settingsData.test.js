import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas, failWhen } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const cryptoVault = await import('../src/vault/crypto.js');
const settings = await import('../src/settings.js');
const recovery = await import('../src/vault/recovery.js');
const backup = await import('../src/vault/backupService.js');
const { encryptBackupPayload } = await import('../src/backupCrypto.js');
const { utilHandlers } = await import('../src/messageHandlers/utilHandlers.js');
const { vaultHandlers } = await import('../src/messageHandlers/vaultHandlers.js');
const PASS = 'Disposable local master 123!';
const REMOTE = 'Different remote master 123!';
const entry = (id, notes = '') => ({ id, site: 'https://example.com', username: id, password: `disposable ${id}`, notes });
beforeEach(async () => { await vault.lockVault(); resetStorage(); });

test('SC45: lowering timeout immediately expires an already idle session', async () => {
  await vault.initializeVault(PASS);
  areas.session.vaultSessionV2.lastActivity = Date.now() - 2 * 60000;
  await utilHandlers.get('SAVE_SETTINGS')({ patch: { vaultTimeout: 1 } });
  assert.equal((await vault.vaultStatus()).unlocked, false);
});
test('SC36/37: encrypted backup creates a fresh local vault only after valid source and new master password', async () => {
  const file = await encryptBackupPayload({ entries: [entry('restored', 'exact <> 秘密')] }, 'Separate backup password');
  await assert.rejects(backup.previewBackup(file, 'wrong'));
  assert.equal(await storage.readLocalVaultRecordRaw(), null);
  const preview = await backup.previewBackup(file, 'Separate backup password'); assert.equal(preview.destinationExists, false);
  await backup.commitBackup({ data: file, backupPassword: 'Separate backup password', token: preview.token, newMasterPassword: PASS });
  await vault.lockVault(); await vault.unlockVault(PASS); assert.equal((await vault.listCredentials())[0].notes, 'exact <> 秘密');
  await assert.rejects(vault.unlockVault('Separate backup password'));
});
test('SC38: preview reports real conflicts; a changed destination or source invalidates the commit', async () => {
  await vault.initializeVault(PASS); await vault.storeCredential(entry('same'));
  const data = { entries: [{ ...entry('same'), password: 'different' }, entry('new')] };
  const preview = await backup.previewBackup(data, undefined, 'keep-both'); assert.equal(preview.conflicts, 1); assert.equal(preview.new, 1); assert.equal(preview.imported, 2);
  await vault.storeCredential(entry('intervening'));
  await assert.rejects(backup.commitBackup({ data, token: preview.token }), /Vault changed/);
  const second = await backup.previewBackup(data);
  await assert.rejects(backup.commitBackup({ data: { entries: [entry('tampered')] }, token: second.token }), /Backup changed/);
  assert.equal((await vault.listCredentials()).length, 2);
});
test('SC23/35: keep-both import preserves full-length notes and leaves master key unchanged', async () => {
  await vault.initializeVault(PASS); await vault.storeCredential(entry('same'));
  const data = { entries: [{ ...entry('same', 'x'.repeat(4096)), password: 'new value' }] };
  const preview = await backup.previewBackup(data, undefined, 'keep-both');
  await backup.commitBackup({ data, token: preview.token }); await vault.lockVault(); await vault.unlockVault(PASS);
  assert.equal((await vault.listCredentials()).length, 2); assert.equal((await vault.listCredentials()).find(e => e.password === 'new value').notes.length, 4096);
});
test('SC39: stable snapshot IDs survive history reordering', async () => {
  await vault.initializeVault(PASS); await vault.storeCredential(entry('a')); await vault.storeCredential(entry('b'));
  const selected = (await vault.recoveryStatus())[0]; await vault.storeCredential(entry('c'));
  await vault.restoreRecovery(selected.id, PASS); assert.deepEqual((await vault.listCredentials()).map(e => e.id), ['a']);
});
test('SC40: a snapshot export is independently importable and uses a stable ID', async () => {
  await vault.initializeVault(PASS); await vault.storeCredential(entry('a'));
  const { snapshots } = await vaultHandlers.get('RECOVERY_ARCHIVE_STATUS')();
  const { data } = await vaultHandlers.get('EXPORT_RECOVERY_SNAPSHOT')({ id: snapshots[0].id });
  assert.equal(data.snapshots.length, 1); assert.equal('sync' in data, false); assert.ok(JSON.stringify(data).length < 16 * 1024 * 1024);
});
test('SC41: force erase works with damaged local data; confirmation is mandatory', async () => {
  await vault.initializeVault(PASS);
  const record = await storage.readLocalVaultRecordRaw(); await storage.writeLocalVaultRecordRaw({ ...record, data: { ...record.data, ciphertext: 'invalid' } }, record.revision);
  await assert.rejects(recovery.wipeDevice(undefined, { force: true, confirmation: 'wrong' }), /Type ERASE/);
  assert.ok(await storage.readLocalVaultRecordRaw());
  await recovery.wipeDevice(undefined, { force: true, confirmation: 'ERASE THIS DEVICE' });
  assert.deepEqual(areas.local, {}); assert.equal(await storage.readLocalVaultRecordRaw(), null);
});


test('SC29: transaction abort rolls back the encrypted revision', async () => {
  await vault.initializeVault(PASS);
  const before = await storage.readLocalVaultRecordRaw();
  const { IDBObjectStore } = await import('fake-indexeddb'); const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    const request = original.apply(this, args);
    if (args[1] === 'securepassVault') request.addEventListener('success', () => this.transaction.abort());
    return request;
  };
  try { await assert.rejects(vault.storeCredential(entry('aborted')), /aborted/); }
  finally { IDBObjectStore.prototype.put = original; }
  assert.equal((await storage.readLocalVaultRecordRaw()).revision, before.revision);
  assert.equal((await vault.listCredentials()).length, 0);
});
