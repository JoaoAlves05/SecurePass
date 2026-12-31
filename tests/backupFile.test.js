import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage } from './helpers/chrome.js';
import { fixture, MASTER } from './helpers/compat.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const { previewBackup } = await import('../src/vault/backupService.js');
const { readBackupFile } = await import('../src/backupFile.js');
const { MAX_IMPORT_BYTES } = await import('../src/validation.js');

beforeEach(async () => { await vault.lockVault(); resetStorage(); });
const file = value => new Blob([typeof value === 'string' ? value : JSON.stringify(value)]);
const REFUSED = /recovery file from an earlier version of SecurePass.*Nothing was changed/;

test('a recovery file from an earlier version is refused by name', async () => {
  await assert.rejects(readBackupFile(file(await fixture('recovery-archive.json'))), REFUSED);
});

test('a recovery file too large to parse is still recognised', async () => {
  const large = `{"kind":"securepass-encrypted-recovery","version":1,"snapshots":["${'x'.repeat(MAX_IMPORT_BYTES)}"]}`;
  await assert.rejects(readBackupFile(file(large)), REFUSED);
});

test('other files that are too large, empty or not JSON are refused', async () => {
  await assert.rejects(readBackupFile(file(`{"padding":"${'x'.repeat(MAX_IMPORT_BYTES)}"}`)), /16 MiB/);
  await assert.rejects(readBackupFile(file('')), /empty/);
  await assert.rejects(readBackupFile(file('not json')), /not a valid JSON backup/);
  await assert.rejects(readBackupFile(file('null')), /not a valid JSON backup/);
});

test('backups are returned as they are', async () => {
  for (const name of ['backup-encrypted.json', 'backup-plain.json']) {
    const data = await fixture(name);
    assert.deepEqual(await readBackupFile(file(data)), data);
  }
});

test('the background also refuses a recovery file and changes nothing', async () => {
  await vault.initializeVault(MASTER);
  const before = await storage.readLocalVaultRecordRaw();
  const data = await fixture('recovery-archive.json');
  await assert.rejects(previewBackup(data, undefined, 'keep-both'), REFUSED);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before);
});
