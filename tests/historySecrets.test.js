// Revealing, copying and removing from History: one value at a time, from the extension page only.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage } from './helpers/chrome.js';
import { historyItems } from './helpers/history.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const { authorizeMessage } = await import('../src/security/messages.js');
const { vaultHandlers } = await import('../src/messageHandlers/vaultHandlers.js');
const PASS = 'Disposable secrets master 123!';
const entry = (id, extra = {}) => ({ id, site: `https://${id}.example`, username: id, password: `Fictional ${id} secret`, notes: `Private note ${id}`, ...extra });
const call = (type, message) => vaultHandlers.get(type)(message);
const revision = async () => (await storage.readLocalVaultRecordRaw()).revision;
const versions = accountId => call('HISTORY_VERSIONS', { accountId });
let copied;
beforeEach(async () => {
  await vault.lockVault(); resetStorage(); await vault.initializeVault(PASS); copied = [];
  chrome.runtime.getContexts = async () => [{}];
  chrome.runtime.sendMessage = async message => { if (message.type === 'COPY') copied.push(message.value); return { ok: true }; };
});

test('one password or notes of the current account or of an earlier version is revealed at a time', async () => {
  await vault.storeCredential(entry('a'));
  await vault.updateCredential('a', { password: 'second', notes: 'second note' });
  const [old] = (await versions('a')).versions;
  assert.deepEqual(await call('HISTORY_REVEAL', { accountId: 'a', versionId: old.versionId, field: 'password' }), { value: 'Fictional a secret' });
  assert.deepEqual(await call('HISTORY_REVEAL', { accountId: 'a', versionId: old.versionId, field: 'notes' }), { value: 'Private note a' });
  assert.deepEqual(await call('HISTORY_REVEAL', { accountId: 'a', field: 'password' }), { value: 'second' });
  for (const request of [{ accountId: 'a', field: 'username' }, { accountId: 'b', versionId: old.versionId, field: 'password' }, { accountId: 'a', versionId: 'missing', field: 'password' }, { accountId: 'b', field: 'password' }]) {
    await assert.rejects(call('HISTORY_REVEAL', request), error => !/Fictional|Private|second/.test(error.message));
  }
});

test('copying happens in the background, notes of any allowed length included, and answers nothing', async () => {
  const notes = 'n'.repeat(4096);
  await vault.storeCredential(entry('a', { notes }));
  await vault.deleteCredential('a');
  const [old] = (await versions('a')).versions;
  assert.deepEqual(await call('HISTORY_COPY', { accountId: 'a', versionId: old.versionId, field: 'notes' }), {});
  assert.deepEqual(copied, [notes]);
});

test('History values need an unlocked vault', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  await vault.lockVault();
  for (const type of ['HISTORY_REVEAL', 'HISTORY_COPY']) await assert.rejects(call(type, { accountId: 'a', field: 'password' }), /locked/);
  await assert.rejects(call('HISTORY_REMOVE', { accountId: 'a', expectedRevision: 'x' }), /locked/);
  assert.deepEqual(copied, []);
});

test('removing one account from History leaves the vault and the others as they were', async () => {
  await vault.storeCredential(entry('a')); await vault.storeCredential(entry('b'));
  await vault.updateCredential('a', { password: 'second' }); await vault.deleteCredential('b');
  const record = await storage.readLocalVaultRecordRaw();
  await assert.rejects(call('HISTORY_REMOVE', { accountId: 'a', expectedRevision: 'stale' }), /Vault changed/);
  await call('HISTORY_REMOVE', { accountId: 'a', expectedRevision: record.revision });
  assert.deepEqual((await historyItems()).map(item => item.entry.id), ['b']);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), record);
  await call('HISTORY_REMOVE', { accountId: 'b', expectedRevision: await revision() });
  assert.equal(await storage.readHistoryRecord(), null);
});

test('the account page says where else copies of the account are', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  assert.deepEqual((await versions('a')).elsewhere, { vault: true, sameLogin: false });
  await vault.deleteCredential('a');
  assert.deepEqual((await versions('a')).elsewhere, { vault: false, sameLogin: false });
  await vault.storeCredential(entry('again', { site: 'https://a.example', username: 'a' }));
  assert.deepEqual((await versions('a')).elsewhere, { vault: false, sameLogin: true });
});

test('a version identical to the current one gives up its place first', async () => {
  await vault.storeCredential(entry('a', { password: 'p0' }));
  for (const password of ['p1', 'p2', 'p3', 'p4', 'p5']) await vault.updateCredential('a', { password });
  const oldest = (await versions('a')).versions.at(-1);
  await call('HISTORY_RESTORE', { accountId: 'a', versionId: oldest.versionId, expectedRevision: await revision() });
  assert.deepEqual((await historyItems()).map(item => item.entry.password), ['p1', 'p2', 'p3', 'p4', 'p5'].slice(-5));
  assert.equal((await versions('a')).versions.length, 5);
});

test('History values are refused to content scripts, the confirmation window and the selector', () => {
  const page = path => ({ id: chrome.runtime.id, url: chrome.runtime.getURL(path) });
  const senders = [{ id: chrome.runtime.id, url: 'https://fictional.example/', origin: 'https://fictional.example', tab: { id: 1 } }, page('auth/auth.html'), page('selector/selector.html')];
  for (const type of ['HISTORY_REVEAL', 'HISTORY_COPY', 'HISTORY_REMOVE']) {
    assert.ok(vaultHandlers.has(type));
    assert.equal(authorizeMessage({ type }, page('popup/popup.html')), 'management');
    for (const sender of senders) assert.throws(() => authorizeMessage({ type }, sender), /Forbidden/);
  }
});
