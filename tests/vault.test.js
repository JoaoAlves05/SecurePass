import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas, failWhen } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const checkpoints = await import('../src/vault/checkpoints.js');
const storage = await import('../src/utils/storage.js');
const crypt = await import('../src/vault/crypto.js');
const settings = await import('../src/settings.js');
const PASS = 'Fictional master 123!';
const entry = (id = crypto.randomUUID()) => ({ id, site: 'https://bank.example/login', username: ' a<> user ', password: ' a<>秘密😀 b ', notes: 'two words\nnext line' });
beforeEach(async () => { await vault.lockVault(); resetStorage(); });

test('secrets survive create, save, unlock, edit, delete without modification', async () => {
  await vault.initializeVault(PASS); const original = entry('one'); await vault.storeCredential(original); await vault.lockVault();
  await assert.rejects(vault.unlockVault('wrong'));
  await vault.unlockVault(PASS); const [saved] = await vault.listCredentials();
  assert.equal(saved.password, original.password); assert.equal(saved.username, original.username); assert.equal(saved.notes, original.notes);
  assert.equal(saved.site, 'https://bank.example');
  await vault.updateCredential('one', { notes: 'another note' });
  assert.equal((await vault.listCredentials())[0].password, original.password);
  await vault.deleteCredential('one'); await vault.lockVault(); await vault.unlockVault(PASS); assert.equal((await vault.listCredentials()).length, 0);
});
test('unlock never initializes an absent vault', async () => { await assert.rejects(vault.unlockVault(PASS), /not initialized/); assert.equal(await storage.readLocalVaultRecordRaw(), null); });
test('concurrent accepted writes all survive reopening', async () => {
  await vault.initializeVault(PASS); await Promise.all(Array.from({ length: 12 }, (_, i) => vault.storeCredential(entry(`entry-${i}`))));
  await vault.lockVault(); await vault.unlockVault(PASS); assert.equal((await vault.listCredentials()).length, 12);
});
test('lock during encryption cannot reactivate a session', async () => {
  await vault.initializeVault(PASS);
  const original = crypto.subtle.encrypt.bind(crypto.subtle); let reached, release;
  const barrier = new Promise(resolve => { reached = resolve; });
  crypto.subtle.encrypt = async (...args) => { reached(); await new Promise(resolve => { release = resolve; }); return original(...args); };
  try {
    const pending = vault.storeCredential(entry()); await barrier; await vault.lockVault(); release();
    await assert.rejects(pending, /cancelled/); assert.equal((await vault.vaultStatus()).unlocked, false);
  } finally { crypto.subtle.encrypt = original; }
});
test('failure before local commit leaves visible and persisted entries unchanged', async () => {
  await vault.initializeVault(PASS);
  const original = indexedDB.open.bind(indexedDB); indexedDB.open = () => { throw new Error('Injected DB failure'); };
  await assert.rejects(vault.storeCredential(entry()), /Injected/); indexedDB.open = original;
  assert.equal((await vault.listCredentials()).length, 0); await vault.lockVault(); await vault.unlockVault(PASS); assert.equal((await vault.listCredentials()).length, 0);
});
test('session survives module reload without storing master password', async () => {
  await vault.initializeVault(PASS); await vault.storeCredential(entry());
  const fresh = await import(`../src/vault/session.js?restart=${crypto.randomUUID()}`);
  const record = await storage.readLocalVaultRecordRaw();
  assert.equal((await fresh.current(record)).entries.length, 1);
  assert.equal(JSON.stringify(areas.session).includes(PASS), false);
  await vault.lockVault(); await assert.rejects(fresh.current(record), /locked/);
});
test('session deadline is enforced even without an alarm event', async () => {
  await vault.initializeVault(PASS); await vault.lockVault();
  const record = await storage.readLocalVaultRecordRaw();
  areas.session.vaultSessionV2 = { revision: record.revision, keyEpoch: record.keyEpoch, key: 'invalid', deadline: Date.now() - 1 };
  assert.equal((await vault.vaultStatus()).unlocked, false);
});
test('master rotation keeps data and revokes biometric wrapper', async () => {
  await vault.initializeVault(PASS); await vault.storeCredential(entry()); areas.local.securepassBiometric = { enabled: true };
  await vault.changeMasterPassword(PASS, 'New fictional master 123!'); assert.equal(areas.local.securepassBiometric, undefined);
  await vault.lockVault(); await assert.rejects(vault.unlockVault(PASS)); await vault.unlockVault('New fictional master 123!'); assert.equal((await vault.listCredentials()).length, 1);
});
test('import IDs normalized, duplicates rejected and repeated backups skipped', async () => {
  await vault.initializeVault(PASS); const input = { entries: [entry('one')] };
  const backup = await import('../src/vault/backupService.js');
  const imported = async data => {
    const review = await backup.previewBackup(data, undefined, 'skip');
    return (await backup.commitBackup({ data, token: review.token })).count;
  };
  assert.equal(await imported(input), 1); assert.equal(await imported(input), 0);
  await assert.rejects(imported({ entries: [entry('same'), entry('same')] }), /Duplicate/);
  assert.equal((await vault.listCredentials()).length, 1);
});
test('recovery restores prior encrypted snapshot without deleting current copy', async () => {
  await vault.initializeVault(PASS); await vault.storeCredential(entry('one')); await vault.deleteCredential('one');
  const [latest] = await checkpoints.checkpointStatus();
  const preview = await checkpoints.previewCheckpoint(latest.id, 'vault', 'vault-test');
  await checkpoints.recoverCheckpoint(preview.token, undefined, 'vault-test'); assert.equal((await vault.listCredentials()).length, 1);
  assert.ok((await storage.readRecoveryRecords()).length >= 2);
});
test('unversioned data is refused without migration and keeps its exact bytes', async () => {
  const salt = crypto.getRandomValues(new Uint8Array(16)); const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypt.deriveMasterKey('legacy', salt); const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify({ entries: [entry('legacy')] })));
  const legacy = { salt: crypt.encodeKey(salt), iv: crypt.encodeKey(iv), ciphertext: Buffer.from(data).toString('base64'), iterations: 600000 };
  await storage.writeLocalVaultRecordRaw(legacy, null);
  await assert.rejects(vault.unlockVault('legacy'), /not in a format SecurePass opens/);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), legacy);
  assert.deepEqual(await storage.readRecoveryRecords(), []);
});



test('a transaction abort after a put never publishes a successful mutation', async () => {
  await vault.initializeVault(PASS);
  const { IDBObjectStore } = await import('fake-indexeddb');
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    const result = original.apply(this, args);
    if (args[1] === 'securepassVault') result.addEventListener('success', () => this.transaction.abort());
    return result;
  };
  try { await assert.rejects(vault.storeCredential(entry('must-not-commit')), /aborted/); }
  finally { IDBObjectStore.prototype.put = original; }
  assert.equal((await vault.listCredentials()).length, 0);
  await vault.lockVault(); await vault.unlockVault(PASS); assert.equal((await vault.listCredentials()).length, 0);
});
