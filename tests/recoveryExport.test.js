import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const { createRecord, decryptRecord } = await import('../src/vault/crypto.js');
const { vaultHandlers } = await import('../src/messageHandlers/vaultHandlers.js');
const { authorizeMessage } = await import('../src/security/messages.js');
const preview = () => vaultHandlers.get('PREVIEW_RECOVERY_EXPORT')();
const exported = data => vaultHandlers.get('EXPORT_RECOVERY_SNAPSHOT')(data);
const PASS = 'Fictional export batch master 123!';
beforeEach(async () => { await vault.lockVault(); resetStorage(); });
// Replaces the local checkpoint list without touching the current vault.
async function checkpoints(records) {
  const active = await storage.readLocalVaultRecordRaw();
  await storage.writeLocalVaultRecordRaw(active, active.revision, { historyOnly: true, recoveryRecords: records });
}
test('batch inventory holds metadata only and every file is independently decryptable', async () => {
  await vault.initializeVault(PASS);
  for (const id of ['one', 'two']) await vault.storeCredential({ id, site: 'https://example.com', username: id, password: 'Fictional secret' });
  const before = structuredClone(areas.local); const history = await storage.readRecoveryRecords(); const inventory = await preview();
  assert.equal(inventory.snapshots.length, 2); assert.equal(inventory.issues.length, 0);
  assert.equal(JSON.stringify(inventory).includes('ciphertext'), false);
  for (const [index, selected] of inventory.snapshots.entries()) {
    const { data } = await exported(selected);
    assert.equal(data.snapshots.length, 1); assert.equal('sync' in data, false);
    assert.equal((await decryptRecord(data.snapshots[0], PASS)).entries.length, 1 - index);
    assert.equal(new TextEncoder().encode(JSON.stringify(data)).length, selected.bytes);
  }
  assert.deepEqual(areas.local, before);
  assert.deepEqual(await storage.readRecoveryRecords(), history);
});
test('same-ID replacement and removal after preview fail rather than exporting another version', async () => {
  await vault.initializeVault(PASS);
  const created = await createRecord([], PASS); await checkpoints([created.record]);
  const selected = (await preview()).snapshots[0];
  await checkpoints([{ ...created.record, updatedAt: '2026-10-01T00:00:00Z' }]);
  await assert.rejects(exported(selected), /changed after review/);
  await checkpoints([]);
  await assert.rejects(exported(selected), /no longer available/);
});
test('invalid envelopes and oversized outputs are identified without silently exporting them', async () => {
  await vault.initializeVault(PASS);
  const created = await createRecord([], PASS); const oversized = { ...created.record, padding: 'x'.repeat(16 * 1024 * 1024) };
  await checkpoints([{ ...created.record, data: { ...created.record.data, ciphertext: 'broken' } }, oversized, (await createRecord([], PASS)).record]);
  const inventory = await preview(); assert.equal(inventory.issues.length, 2); assert.equal(inventory.snapshots.length, 1);
  assert.match(inventory.issues[1].error, /16 MiB/);
  await checkpoints([oversized]);
  await assert.rejects(exported({ id: created.record.revision }), /16 MiB/);
});
test('duplicate IDs and invalid digest or identity reject with no storage effects', async () => {
  await vault.initializeVault(PASS);
  const created = await createRecord([], PASS); await checkpoints([created.record, created.record]);
  assert.equal((await preview()).issues.length, 2); assert.equal((await preview()).snapshots.length, 0);
  await assert.rejects(exported({ id: created.record.revision }), /duplicate identity/);
  for (const input of [{ id: {} }, { id: 'valid', digest: 'bad' }]) await assert.rejects(exported(input), /Invalid recovery/);
});
test('batch routes are management-only, including authentication and selector exclusions', () => {
  for (const type of ['PREVIEW_RECOVERY_EXPORT', 'EXPORT_RECOVERY_SNAPSHOT']) {
    for (const path of ['auth/auth.html', 'selector/selector.html']) assert.throws(() => authorizeMessage({ type }, { id: chrome.runtime.id, url: `chrome-extension://${chrome.runtime.id}/${path}` }), /Forbidden/);
    assert.throws(() => authorizeMessage({ type }, { id: chrome.runtime.id, url: 'https://example.com', origin: 'https://example.com', tab: { id: 1 } }), /Forbidden/);
  }
});
