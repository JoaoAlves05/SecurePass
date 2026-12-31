import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const backup = await import('../src/vault/backupService.js');
const { encryptBackupPayload } = await import('../src/backupCrypto.js');
const PASS = 'Fictional master 123!';
const entry = id => ({ id, site: 'https://bank.example/login', username: id, password: 'Fictional secret 1!', notes: '' });
beforeEach(async () => { await vault.lockVault(); resetStorage(); });
// SC55: a profile that holds a vault written by a newer SecurePass (after the extension was
// downgraded) must be preserved byte for byte and never be taken for an empty or damaged vault.
async function newerVault() {
  await vault.initializeVault(PASS); await vault.storeCredential(entry('kept')); await vault.lockVault();
  const record = await storage.readLocalVaultRecordRaw(); const future = { ...record, version: 4, futureField: 'unknown' };
  await storage.writeLocalVaultRecordRaw(future, record.revision); return structuredClone(await storage.readLocalVaultRecordRaw());
}
test('SC55: an unknown vault version is reported as newer, is never opened, replaced or created over', async () => {
  const before = await newerVault();
  assert.equal((await vault.vaultStatus()).unsupported, true);
  await assert.rejects(vault.unlockVault(PASS), /newer version of SecurePass/);
  assert.equal(await vault.initializeVault(PASS), false);
  await assert.rejects(vault.storeCredential(entry('new')));
  await assert.rejects(vault.changeMasterPassword(PASS, 'Another fictional master 456!'));
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before);
  assert.equal((await storage.getStorage('session', 'unlockAttempts')).unlockAttempts, undefined, 'a newer format is not a wrong password');
});
test('SC55: importing a backup cannot replace a vault in an unknown version', async () => {
  const before = await newerVault();
  const file = await encryptBackupPayload({ entries: [entry('imported')] }, 'Separate backup password');
  await assert.rejects(backup.previewBackup(file, 'Separate backup password', 'keep-both'), /newer version of SecurePass/);
  await assert.rejects(backup.commitBackup({ data: file, backupPassword: 'Separate backup password', token: crypto.randomUUID(), newMasterPassword: PASS }), /Import review expired|newer version/);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before);
});
test('SC55: a current vault still reports supported and the same code opens it', async () => {
  await vault.initializeVault(PASS); await vault.lockVault();
  assert.equal((await vault.vaultStatus()).unsupported, false); await vault.unlockVault(PASS);
  assert.equal((await vault.listCredentials()).length, 0);
});
test('SC55: a damaged current-format record is still reported as supported', async () => {
  await vault.initializeVault(PASS); await vault.lockVault();
  const record = await storage.readLocalVaultRecordRaw();
  await storage.writeLocalVaultRecordRaw({ ...record, data: { ...record.data, ciphertext: 'broken' } }, record.revision);
  assert.equal((await vault.vaultStatus()).unsupported, false);
  await assert.rejects(vault.unlockVault(PASS), /Invalid encrypted data/);
});
