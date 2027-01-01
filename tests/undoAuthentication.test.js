// Undoing a large change is allowed only soon after the master password or biometrics were checked.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const session = await import('../src/vault/session.js');
const PASS = 'Disposable undo master 123!';
const entry = id => ({ id, site: `https://${id}.example`, username: id, password: `Fictional ${id} secret`, notes: `Private note ${id}` });
const ids = async () => (await vault.listCredentials()).map(item => item.id).sort();
const stored = async () => [await storage.readLocalVaultRecordRaw(), await storage.readHistoryRecord(), await storage.readLastChange()];
const confirm = review => vault.undoLastChange(review.id, review.revision);
const expire = () => { areas.session.vaultSessionV2.authenticatedAt = Date.now() - 5 * 60000; };

beforeEach(async () => {
  await vault.lockVault(); resetStorage(); await vault.initializeVault(PASS);
  await vault.storeCredential(entry('a'));
  await vault.clearVaultEntries(PASS);
});

test('undo requires authentication within five minutes, even while the vault remains unlocked', async () => {
  expire();
  const before = await stored();
  const review = await vault.reviewLastChange();
  assert.equal(review.requiresAuthentication, true);
  assert.equal((await vault.vaultStatus()).unlocked, true);
  assert.deepEqual(await confirm(review), { requiresAuthentication: true });
  assert.deepEqual(await stored(), before);
  await assert.rejects(vault.unlockVault('Wrong fictional password'));
  assert.equal((await vault.reviewLastChange()).requiresAuthentication, true);
  await vault.unlockVault(PASS);
  const fresh = await vault.reviewLastChange();
  assert.equal(fresh.requiresAuthentication, false);
  await confirm(fresh);
  assert.deepEqual(await ids(), ['a']);
});

test('undo checks authentication again at confirmation', async () => {
  const review = await vault.reviewLastChange();
  assert.equal(review.requiresAuthentication, false);
  expire();
  assert.deepEqual(await confirm(review), { requiresAuthentication: true });
  assert.deepEqual(await ids(), []);
});

test('keep-alive, writes and timeout changes do not renew the authentication window, nor does undoing', async () => {
  const authenticatedAt = Date.now() - 4 * 60000;
  areas.session.vaultSessionV2.authenticatedAt = authenticatedAt;
  await vault.keepAlive();
  await vault.storeCredential(entry('b'));
  await session.reconfigureTimeout(30);
  assert.equal(areas.session.vaultSessionV2.authenticatedAt, authenticatedAt);
  const review = await vault.reviewLastChange();
  assert.equal(review.requiresAuthentication, false);
  await confirm(review);
  assert.equal(areas.session.vaultSessionV2.authenticatedAt, authenticatedAt);
});

test('the five-minute boundary is strict, and a clock set back before the authentication does not pass it', async () => {
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    assert.equal(session.hasRecentAuthentication({ authenticatedAt: now - 5 * 60000 + 1 }), true);
    assert.equal(session.hasRecentAuthentication({ authenticatedAt: now - 5 * 60000 }), false);
    expire();
    const review = await vault.reviewLastChange();
    assert.equal(review.requiresAuthentication, true);
    now -= 11 * 60000;
    assert.deepEqual(await confirm(review), { requiresAuthentication: true });
    assert.deepEqual(await ids(), []);
  } finally { Date.now = originalNow; }
});

test('a session without valid authentication metadata requires identity verification', async () => {
  for (const value of [undefined, null, 'invalid', Date.now() + 60000]) {
    areas.session.vaultSessionV2.authenticatedAt = value;
    const review = await vault.reviewLastChange();
    assert.equal(review.requiresAuthentication, true);
    assert.deepEqual(await confirm(review), { requiresAuthentication: true });
  }
  delete areas.session.vaultSessionV2.vaultId;
  await vault.keepAlive();
  assert.equal((await vault.reviewLastChange()).requiresAuthentication, true);
});

test('undo keeps the password, the key and the biometric setup', async () => {
  const before = await storage.readLocalVaultRecordRaw();
  areas.local.securepassBiometric = { version: 2, keyEpoch: before.keyEpoch };
  await confirm(await vault.reviewLastChange());
  const after = await storage.readLocalVaultRecordRaw();
  assert.equal(after.keyEpoch, before.keyEpoch);
  assert.deepEqual(after.wrappedKey, before.wrappedKey);
  assert.equal(areas.local.securepassBiometric.keyEpoch, before.keyEpoch);
  await vault.lockVault(); await vault.unlockVault(PASS);
  assert.deepEqual(await ids(), ['a']);
});

test('two confirmations at once undo only once', async () => {
  const review = await vault.reviewLastChange();
  const results = await Promise.allSettled([1, 2].map(() => confirm(review)));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.deepEqual(await ids(), ['a']);
});

test('a locked vault neither describes nor undoes the change', async () => {
  const review = await vault.reviewLastChange();
  await vault.lockVault();
  const before = await stored();
  await assert.rejects(vault.reviewLastChange(), /locked/i);
  await assert.rejects(confirm(review), /locked/i);
  await assert.rejects(vault.historyList(), /locked/i);
  assert.deepEqual(await stored(), before);
});

test('clearing history with a stale revision changes nothing', async () => {
  const before = await stored();
  await assert.rejects(vault.clearHistory(PASS, 'stale'), /Vault changed/);
  assert.deepEqual(await stored(), before);
});
