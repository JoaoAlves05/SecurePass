import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas, failWhen } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const backup = await import('../src/vault/backupService.js');
const recovery = await import('../src/vault/recovery.js');
const crypt = await import('../src/vault/crypto.js');
const PASS = 'Disposable review master 123!';
const entry = (id, password = 'Disposable secret') => ({ id, site: 'https://example.com', username: 'account', password, notes: '' });
const session = await import('../src/vault/session.js');
beforeEach(async () => { await vault.lockVault(); resetStorage(); });

test('an unversioned record cannot leave a recovery marker or be re-protected', async () => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypt.deriveMasterKey(PASS, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify({ entries: [entry('legacy')] })));
  const legacy = { salt: crypt.encodeKey(salt), iv: crypt.encodeKey(iv), ciphertext: crypt.encodeKey(ciphertext), iterations: crypt.ITERATIONS, vaultId: { malformed: true } };
  await assert.rejects(crypt.decryptRecord(legacy, PASS), /not in a format SecurePass opens/);
  assert.equal(await storage.readLocalVaultRecordRaw(), null);
  assert.equal(areas.local.localRestorePending, undefined);
  const active = await crypt.createRecord([entry('active')], PASS);
  await assert.rejects(crypt.reprotectRecord({ revision: { malformed: true } }, [entry('legacy')], active.record, active.bytes), /Invalid vault identity/);
});

test('repeated keep-both imports recognize an identical conflict copy', () => {
  const original = entry('original');
  const incoming = entry('original', 'Updated secret');
  const first = backup.planImport([original], [incoming]);
  const second = backup.planImport(first.entries, [incoming]);
  assert.equal(second.imported, 0);
  assert.equal(second.identical, 1);
  assert.equal(second.entries.length, 2);
});

test('replace prioritizes a stable ID over another account match', () => {
  const a = entry('a'); const b = { ...entry('b'), username: 'other' };
  const result = backup.planImport([a, b], [entry('b', 'New secret')], 'replace');
  assert.equal(result.entries.find(item => item.id === 'a').password, a.password);
  assert.equal(result.entries.find(item => item.id === 'b').password, 'New secret');
});

test('replace updates the selected ID even when a separate identical copy exists', () => {
  const result = backup.planImport([entry('a'), entry('copy', 'New secret')], [entry('a', 'New secret')], 'replace');
  assert.equal(result.imported, 1);
  assert.equal(result.entries.find(item => item.id === 'a').password, 'New secret');
});

test('an identical backup does not consume history, change revision or publish', async () => {
  await vault.initializeVault(PASS); await vault.storeCredential(entry('a'));
  const data = { entries: await vault.listCredentials() };
  const before = await storage.readLocalVaultRecordRaw(); const history = await storage.readHistoryRecord();
  const preview = await backup.previewBackup(data);
  assert.equal((await backup.commitBackup({ data, token: preview.token })).count, 0);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before);
  assert.deepEqual(await storage.readHistoryRecord(), history);
  assert.equal(await storage.readLastChange(), null);
});

test('expired and locked backup reviews cannot change the vault', async () => {
  await vault.initializeVault(PASS);
  const data = { entries: [entry('a')] }; let preview = await backup.previewBackup(data);
  areas.session.backupPreview.expires = Date.now() - 1;
  await assert.rejects(backup.commitBackup({ data, token: preview.token }), /expired/);
  preview = await backup.previewBackup(data); await vault.lockVault(); await vault.unlockVault(PASS);
  await assert.rejects(backup.commitBackup({ data, token: preview.token }), /cancelled|expired/);
  assert.equal((await vault.listCredentials()).length, 0);
});


test('force erase validates confirmation and never needs to open the damaged database', async () => {
  await vault.initializeVault(PASS);
  const original = indexedDB.open;
  indexedDB.open = () => { throw new Error('Database cannot be opened'); };
  try {
    await assert.rejects(recovery.wipeDevice(undefined, { force: true, confirmation: 'wrong' }), /Type ERASE/);
    await recovery.wipeDevice(undefined, { force: true, confirmation: 'ERASE THIS DEVICE' });
    assert.deepEqual(areas.local, {}); assert.deepEqual(areas.session, {});
  } finally { indexedDB.open = original; }
  assert.equal(await storage.readLocalVaultRecordRaw(), null);
});





test('invalid import policies, duplicate IDs and capacity overflow leave local data unchanged', async () => {
  const { MAX_ENTRIES, MAX_VAULT_BYTES } = await import('../src/validation.js');
  await vault.initializeVault(PASS); const before = await storage.readLocalVaultRecordRaw();
  await assert.rejects(backup.previewBackup({ entries: [entry('a')] }, undefined, 'invalid'), /policy/);
  await assert.rejects(backup.previewBackup({ entries: [entry('a'), entry('a')] }), /Duplicate/);
  const many = Array.from({ length: MAX_ENTRIES }, (_, i) => ({ ...entry(String(i)), username: String(i) }));
  assert.equal(backup.planImport([], many).entries.length, MAX_ENTRIES);
  assert.throws(() => backup.planImport([entry('existing')], many), /entries/);
  const large = Array.from({ length: 800 }, (_, i) => ({ ...entry(String(i)), username: String(i), notes: 'x'.repeat(4096) }));
  assert.ok(new TextEncoder().encode(JSON.stringify(large)).length > MAX_VAULT_BYTES);
  await assert.rejects(backup.previewBackup({ entries: large }), /capacity/);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before);
});

test('a failed write while creating a vault from a backup leaves no vault and reconciles', async () => {
  const next = await crypt.createRecord([entry('restored')], PASS);
  const { IDBObjectStore } = await import('fake-indexeddb'); const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    const request = original.apply(this, args);
    if (args[1] === 'securepassVault') request.addEventListener('success', () => this.transaction.abort());
    return request;
  };
  const { putCheckpoints, storedCheckpoints } = await import('./helpers/checkpoints.js');
  await putCheckpoints([{ revision: 'left-over' }]);
  try { await assert.rejects(recovery.commitLocalRecovery(next, [entry('restored')], session.generation()), /aborted/); }
  finally { IDBObjectStore.prototype.put = original; }
  await recovery.reconcileLocalRecovery();
  assert.equal(await storage.readLocalVaultRecordRaw(), null);
  assert.equal(areas.local.localRestorePending, undefined);
  assert.equal((await storedCheckpoints()).length, 1, 'kept until a current vault opens');
  await recovery.commitLocalRecovery(next, [entry('restored')], session.generation());
  assert.deepEqual(await storedCheckpoints(), []);
});

test('blocked erasure stays pending and requires explicit retry', async () => {
  await vault.initializeVault(PASS);
  const original = indexedDB.deleteDatabase;
  indexedDB.deleteDatabase = () => { throw new Error('Database deletion blocked'); };
  try { await assert.rejects(recovery.wipeDevice(undefined, { force: true, confirmation: 'ERASE THIS DEVICE' }), /blocked/); }
  finally { indexedDB.deleteDatabase = original; }
  await assert.rejects(recovery.reconcileLocalRecovery(), /erasure was interrupted/);
  await recovery.wipeDevice(undefined, { force: true, confirmation: 'ERASE THIS DEVICE' });
  assert.equal(await storage.readLocalVaultRecordRaw(), null);
  assert.deepEqual(areas.local, {});
});

test('a device with no current vault still requires explicit erase confirmation', async () => {
  await assert.rejects(recovery.wipeDevice(), /erase without unlocking/);
});
