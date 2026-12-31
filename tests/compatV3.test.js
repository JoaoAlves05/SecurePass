import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage } from './helpers/chrome.js';
import { fixture, MASTER, NEXT } from './helpers/compat.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');

beforeEach(async () => { await vault.lockVault(); resetStorage(); });

test('v3-vault.json: opens, can be edited and can change its password', async () => {
  const { record } = await fixture('v3-vault.json');
  await storage.writeLocalVaultRecordRaw(record, undefined);
  await vault.unlockVault(MASTER);
  assert.equal((await vault.listCredentials()).length, 4);
  await vault.deleteCredential('unicode');
  await vault.changeMasterPassword(MASTER, NEXT);
  await vault.lockVault();
  await vault.unlockVault(NEXT);
  assert.equal((await vault.listCredentials()).length, 3);
  assert.equal((await storage.readLocalVaultRecordRaw()).version, 3);
});

test('v3-vault.json: a saved version restores the whole vault and stays v3', async () => {
  const { record } = await fixture('v3-vault.json');
  await storage.writeLocalVaultRecordRaw(record, undefined);
  await vault.unlockVault(MASTER);
  await vault.deleteCredential('unicode');
  const [saved] = await vault.recoveryStatus();
  await vault.restoreRecovery(saved.id, MASTER, (await storage.readLocalVaultRecordRaw()).revision);
  await vault.lockVault();
  await vault.unlockVault(MASTER);
  assert.equal((await vault.listCredentials()).length, 4);
  assert.equal((await storage.readLocalVaultRecordRaw()).version, 3);
});
