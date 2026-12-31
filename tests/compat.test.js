import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
import { fixture, MASTER, PREVIOUS, BACKUP, NEXT } from './helpers/compat.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const checkpoints = await import('../src/vault/checkpoints.js');
const { restoreExternalRecord } = await import('../src/vault/recovery.js');
const { previewBackup, commitBackup } = await import('../src/vault/backupService.js');
const { decryptRecord } = await import('../src/vault/crypto.js');
const { scanRecoveryArchive } = await import('../src/recoveryArchive.js');

beforeEach(async () => { await vault.lockVault(); resetStorage(); });

// Puts a frozen profile in IndexedDB exactly as stored, without going through any conversion.
async function install({ record, recovery }) {
  await storage.writeLocalVaultRecordRaw(record, undefined, { recoveryRecords: recovery || [] });
}
const stored = () => storage.readLocalVaultRecordRaw();
const ids = entries => entries.map(entry => entry.id).sort();
const secrets = entries => Object.fromEntries(entries.map(entry => [entry.id, entry.password]));
const payload = async passphrase => decryptRecord(await stored(), passphrase);
const added = { id: 'added', site: 'https://added.example', username: 'added-user', password: 'Fictional added secret 1!' };

for (const [name, expected] of [
  ['legacy-vault.json', ['alpha', 'unicode']],
  ['v2-vault.json', ['alpha', 'alpha-copy', 'restored', 'unicode']],
  ['v2-plain-payload.json', ['alpha', 'unicode']]
]) {
  const load = async () => { const data = await fixture(name); return data.record ? data : { record: data }; };

  test(`${name}: opens with every field intact`, async () => {
    await install(await load());
    await vault.unlockVault(MASTER);
    const entries = await vault.listCredentials();
    assert.deepEqual(ids(entries), expected);
    const unicode = entries.find(entry => entry.id === 'unicode');
    assert.equal(unicode.username, 'utilizador-çãé');
    assert.equal(unicode.notes, 'Linha 1\nLinha 2 — 漢字');
    assert.equal(unicode.password, 'Fictional unicode secret 1!');
    assert.equal(unicode.createdAt, '2026-05-01T10:00:00.000Z');
    assert.equal((await stored()).version, 2);
  });

  test(`${name}: can be edited and reopened`, async () => {
    await install(await load());
    await vault.unlockVault(MASTER);
    await vault.storeCredential(added);
    await vault.updateCredential('alpha', { password: 'Fictional edited secret 1!' });
    await vault.deleteCredential('unicode');
    await vault.lockVault();
    await vault.unlockVault(MASTER);
    const entries = await vault.listCredentials();
    assert.deepEqual(ids(entries), [...expected.filter(id => id !== 'unicode'), 'added'].sort());
    assert.equal(secrets(entries).alpha, 'Fictional edited secret 1!');
  });

  test(`${name}: master password can be changed`, async () => {
    await install(await load());
    await vault.unlockVault(MASTER);
    // Migrating an unversioned vault keeps the original as a checkpoint under the old protection. Today it
    // blocks rotation until that checkpoint is unlocked once, even though the password is the same.
    if (name === 'legacy-vault.json') {
      await assert.rejects(vault.changeMasterPassword(MASTER, NEXT), /older checkpoint needs its previous password/);
      const [original] = (await checkpoints.checkpointStatus()).filter(item => item.needsPassword);
      await checkpoints.unlockCheckpoint(original.id, MASTER, (await stored()).revision);
    }
    const before = secrets(await vault.listCredentials());
    await vault.changeMasterPassword(MASTER, NEXT);
    await vault.lockVault();
    await assert.rejects(vault.unlockVault(MASTER), /Invalid master password/);
    await vault.unlockVault(NEXT);
    assert.deepEqual(secrets(await vault.listCredentials()), before);
  });
}

test('v2-vault.json: deletion and restore history survive an edit and a password change', async () => {
  await install(await fixture('v2-vault.json'));
  await vault.unlockVault(MASTER);
  await vault.storeCredential(added);
  await vault.changeMasterPassword(MASTER, NEXT);
  const { tombstones, provenance } = await payload(NEXT);
  assert.deepEqual(tombstones, [{ id: 'removed', revision: 'revision-removed' }]);
  assert.deepEqual(provenance.map(item => item.id).sort(), ['alpha-copy', 'restored']);
  assert.deepEqual(provenance.find(item => item.originalId).revisions, ['revision-a', 'revision-b']);
  await assert.rejects(vault.storeCredential({ ...added, id: 'removed' }), /deleted/);
});

test('legacy-vault.json: the original saved before migration can restore the whole vault', async () => {
  await install({ record: await fixture('legacy-vault.json') });
  await vault.unlockVault(MASTER);
  await vault.deleteCredential('alpha');
  const original = (await vault.recoveryStatus()).find(item => item.legacy);
  await vault.restoreRecovery(original.id, MASTER, (await stored()).revision);
  await vault.lockVault();
  await vault.unlockVault(MASTER);
  assert.deepEqual(ids(await vault.listCredentials()), ['alpha', 'unicode']);
  assert.equal(secrets(await vault.listCredentials()).alpha, 'Fictional alpha secret 1!');
});

async function preview(id, mode) {
  return checkpoints.previewCheckpoint(id, mode, 'compat-test');
}

test('v2-checkpoints.json: a checkpoint can restore one entry and then the whole vault', async () => {
  await install(await fixture('v2-checkpoints.json'));
  await vault.unlockVault(MASTER);
  const [current] = await checkpoints.checkpointStatus();
  const one = await preview(current.id, 'entry');
  await checkpoints.recoverCheckpoint(one.token, 'gone', 'compat-test');
  assert.deepEqual(ids(await vault.listCredentials()), ['alpha', 'gone', 'unicode']);
  assert.equal(secrets(await vault.listCredentials()).alpha, 'Fictional alpha secret 1!');
  const target = (await checkpoints.checkpointStatus()).find(item => item.id === current.id);
  const whole = await preview(target.id, 'vault');
  await checkpoints.recoverCheckpoint(whole.token, undefined, 'compat-test');
  assert.equal(secrets(await vault.listCredentials()).alpha, 'Fictional earlier secret 1!');
});

test('v2-checkpoints.json: an older-password checkpoint blocks rotation until it is unlocked', async () => {
  await install(await fixture('v2-checkpoints.json'));
  await vault.unlockVault(MASTER);
  const older = (await checkpoints.checkpointStatus()).find(item => item.needsPassword);
  assert.ok(older);
  const before = await stored();
  await assert.rejects(vault.changeMasterPassword(MASTER, NEXT), /older checkpoint needs its previous password/);
  assert.deepEqual(await stored(), before);
  await checkpoints.unlockCheckpoint(older.id, PREVIOUS, before.revision);
  await vault.changeMasterPassword(MASTER, NEXT);
  await vault.lockVault();
  await vault.unlockVault(NEXT);
  const rotated = await checkpoints.checkpointStatus();
  assert.equal(rotated.some(item => item.needsPassword), false);
});

test('v2-checkpoints.json: a saved version restores the whole vault', async () => {
  await install(await fixture('v2-checkpoints.json'));
  await vault.unlockVault(MASTER);
  const [first] = await vault.recoveryStatus();
  await vault.restoreRecovery(first.id, MASTER, (await stored()).revision);
  assert.deepEqual(ids(await vault.listCredentials()), ['alpha', 'gone', 'unicode']);
});

for (const [name, password] of [['backup-encrypted.json', BACKUP], ['backup-plain.json', undefined]]) {
  test(`${name}: creates a vault on an empty install`, async () => {
    const data = await fixture(name);
    const review = await previewBackup(data, password, 'keep-both');
    assert.equal(review.destinationExists, false);
    await commitBackup({ data, backupPassword: password, token: review.token, newMasterPassword: NEXT });
    await vault.lockVault();
    await vault.unlockVault(NEXT);
    assert.deepEqual(ids(await vault.listCredentials()), ['alpha', 'unicode']);
  });

  test(`${name}: merges into an existing vault`, async () => {
    await vault.initializeVault(MASTER);
    await vault.storeCredential(added);
    const data = await fixture(name);
    const review = await previewBackup(data, password, 'keep-both');
    await commitBackup({ data, backupPassword: password, token: review.token });
    assert.deepEqual(ids(await vault.listCredentials()), ['added', 'alpha', 'unicode']);
  });
}

test('recovery-archive.json: both the snapshots and the sync lists are still read and restorable', async () => {
  const data = await fixture('recovery-archive.json');
  const archive = await scanRecoveryArchive(new Blob([JSON.stringify(data)]));
  assert.equal(archive.snapshots.length, 2);
  assert.equal(archive.issues, 0);
  const records = await Promise.all(archive.snapshots.map(item => archive.readSnapshot(item.id)));
  await restoreExternalRecord(records[0], MASTER, null);
  await vault.lockVault(); await vault.unlockVault(MASTER);
  assert.deepEqual(ids(await vault.listCredentials()), ['alpha', 'gone', 'unicode']);
  await vault.lockVault(); resetStorage();
  await restoreExternalRecord(records[1], PREVIOUS, null);
  await vault.lockVault(); await vault.unlockVault(PREVIOUS);
  assert.deepEqual(ids(await vault.listCredentials()), ['synced']);
});

test('archived Sync copies kept in local storage can still be listed and exported', async () => {
  const { sync } = await fixture('recovery-archive.json');
  areas.local.syncRecovery = structuredClone(sync);
  const { exportRecoverySnapshot, recoveryExportInventory } = await import('../src/vault/recoveryExport.js');
  const { snapshots, issues } = await recoveryExportInventory();
  assert.deepEqual(issues, []);
  const [archived] = snapshots.filter(item => item.source === 'Archived Sync');
  const { data } = await exportRecoverySnapshot(archived);
  assert.deepEqual(data.snapshots, sync);
});
