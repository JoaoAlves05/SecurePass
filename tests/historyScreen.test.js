// The routes behind the History screen: list, versions of one account, restore one account.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage } from './helpers/chrome.js';
import { historyItems, fillStorage } from './helpers/history.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const session = await import('../src/vault/session.js');
const { authorizeMessage } = await import('../src/security/messages.js');
const { vaultHandlers } = await import('../src/messageHandlers/vaultHandlers.js');
const PASS = 'Disposable screen master 123!';
const FIELDS = ['site', 'username', 'password', 'notes'];
const entry = (id, extra = {}) => ({ id, site: `https://${id}.example`, username: id, password: `Fictional ${id} secret`, notes: `Private note ${id}`, ...extra });
const SECRETS = /Fictional|Private|second/;
const call = (type, message) => vaultHandlers.get(type)(message);
const list = () => call('HISTORY_LIST', {});
const versions = accountId => call('HISTORY_VERSIONS', { accountId });
const four = item => FIELDS.map(field => item[field]);
const account = async id => (await vault.listCredentials()).find(item => item.id === id);
async function restore(accountId, extra = {}) {
  const page = await versions(accountId);
  return call('HISTORY_RESTORE', { accountId, versionId: page.versions[0].versionId, expectedRevision: page.revision, ...extra });
}
beforeEach(async () => { await vault.lockVault(); resetStorage(); await vault.initializeVault(PASS); });

test('a deleted account survives fifty edits of other accounts and is restored with its four fields', async () => {
  await vault.storeCredential(entry('gone'));
  for (let i = 0; i < 5; i++) await vault.storeCredential(entry(`other${i}`));
  await vault.deleteCredential('gone');
  for (let edit = 0; edit < 50; edit++) await vault.updateCredential(`other${edit % 5}`, { password: `edit-${edit}` });
  const others = await vault.listCredentials();
  const row = (await list()).rows.find(item => item.accountId === 'gone');
  assert.deepEqual([row.deleted, row.site, row.username], [true, 'https://gone.example', 'gone']);
  assert.deepEqual(await restore('gone'), { restored: true });
  assert.deepEqual(four(await account('gone')), four(entry('gone')));
  assert.deepEqual((await vault.listCredentials()).filter(item => item.id !== 'gone'), others, 'no other account changed');
  assert.equal((await list()).rows.some(item => item.accountId === 'gone'), false);
});

test('restoring an earlier version changes only that account and keeps the current one', async () => {
  await vault.storeCredential(entry('a')); await vault.storeCredential(entry('b'));
  await vault.updateCredential('a', { password: 'second', notes: 'second note' });
  const other = await account('b');
  assert.deepEqual(await restore('a'), { restored: true });
  assert.deepEqual(four(await account('a')), four(entry('a')));
  assert.deepEqual(await account('b'), other);
  assert.deepEqual((await historyItems()).map(item => item.entry.password), ['Fictional a secret', 'second']);
});

test('the list and the versions carry no password or notes, and say what restoring would change', async () => {
  await vault.storeCredential(entry('a'));
  await vault.updateCredential('a', { password: 'second' });
  await vault.updateCredential('a', { username: 'renamed' });
  const page = await list(); const detail = await versions('a');
  assert.doesNotMatch(JSON.stringify([page, detail]), SECRETS);
  assert.equal(page.rows[0].versions, 2);
  assert.equal(page.revision, (await storage.readLocalVaultRecordRaw()).revision);
  assert.deepEqual([detail.site, detail.username, detail.deleted], ['https://a.example', 'renamed', false]);
  assert.deepEqual(detail.versions.map(v => [v.username, v.fields, v.differs]), [
    ['a', ['username'], ['username']], ['a', ['password'], ['username', 'password']]
  ]);
});

test('restoring into a website and username another account has is refused until confirmed', async () => {
  await vault.storeCredential(entry('a'));
  await vault.updateCredential('a', { username: 'moved' });
  await vault.storeCredential(entry('b', { site: 'https://a.example', username: 'a' }));
  assert.equal((await versions('a')).versions[0].duplicate, true, 'a live account');
  const before = await storage.readLocalVaultRecordRaw();
  assert.deepEqual(await restore('a'), { duplicate: true });
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before);
  assert.deepEqual(await restore('a', { allowDuplicate: true }), { restored: true });
  assert.equal((await account('b')).username, 'a');
});

test('a deleted account created again is flagged and needs confirmation', async () => {
  await vault.storeCredential(entry('a')); await vault.deleteCredential('a');
  await vault.storeCredential(entry('again', { site: 'https://a.example', username: 'a' }));
  assert.equal((await list()).rows[0].duplicate, true);
  assert.deepEqual(await restore('a'), { duplicate: true });
  assert.deepEqual(await restore('a', { allowDuplicate: true }), { restored: true });
  assert.equal((await vault.listCredentials()).length, 2);
});

test('an account that already shared its website and username is not flagged for another change', async () => {
  await vault.storeCredential(entry('a')); await vault.storeCredential(entry('twin', { site: 'https://a.example', username: 'a' }));
  await vault.updateCredential('a', { password: 'second' });
  assert.equal((await versions('a')).versions[0].duplicate, false);
});

test('a restore needs the revision that was reviewed and a version that is still there', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  const page = await versions('a');
  const request = { accountId: 'a', versionId: page.versions[0].versionId, expectedRevision: page.revision };
  await assert.rejects(call('HISTORY_RESTORE', { ...request, expectedRevision: undefined }), /Invalid|revision/);
  await assert.rejects(call('HISTORY_RESTORE', { ...request, versionId: 'missing' }), /no longer/);
  await assert.rejects(call('HISTORY_RESTORE', { ...request, accountId: 'b' }), /no longer/);
  await vault.storeCredential(entry('b'));
  await assert.rejects(call('HISTORY_RESTORE', request), /Vault changed/);
  assert.equal((await account('a')).password, 'second');
});

test('a restore that does not fit in the vault changes nothing', async () => {
  await vault.storeCredential(entry('gone', { notes: 'y'.repeat(4096) }));
  await vault.deleteCredential('gone');
  const filler = i => entry(`n${i}`, { notes: 'x'.repeat(4096) });
  let fits = 700;
  for (;;) {
    try { await vault.overwriteVaultEntries(Array.from({ length: fits + 5 }, (_, i) => filler(i))); fits += 5; }
    catch { break; }
  }
  await vault.overwriteVaultEntries(Array.from({ length: fits }, (_, i) => filler(i)));
  for (let i = fits; ; i++) { try { await vault.storeCredential(filler(i)); } catch { break; } }
  const before = await storage.readLocalVaultRecordRaw(); const history = await storage.readHistoryRecord();
  await assert.rejects(restore('gone'), /capacity/);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), before);
  assert.deepEqual(await storage.readHistoryRecord(), history);
});

test('a restore says when the version it replaces could not be kept', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  const free = await fillStorage('accountHistory');
  try { assert.deepEqual(await restore('a'), { restored: true, historyWarning: 'not-recorded' }); }
  finally { free(); }
});

async function writeHistory(change) {
  const db = await storage.getDB();
  const stored = await storage.readHistoryRecord();
  await new Promise(resolve => { const tx = db.transaction('vault', 'readwrite'); tx.objectStore('vault').put(change(stored), 'accountHistory'); tx.oncomplete = resolve; });
  db.close();
}

test('a history that cannot be read is reported as such, never as an empty list or with its contents', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  const active = await session.current(await storage.readLocalVaultRecordRaw());
  const notJson = async stored => {
    const context = JSON.stringify({ kind: stored.kind, version: 1, vaultId: stored.vaultId, keyEpoch: stored.keyEpoch });
    const key = await crypto.subtle.importKey('raw', active.bytes, 'AES-GCM', false, ['encrypt']);
    return { ...stored, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv: stored.iv, additionalData: new TextEncoder().encode(context) }, key, new TextEncoder().encode('Private note a')) };
  };
  const good = await storage.readHistoryRecord();
  const flipped = { ...good, data: new Uint8Array(new Uint8Array(good.data).map((byte, i) => i ? byte : byte ^ 1)).buffer };
  for (const broken of [flipped, await notJson(good)]) {
    await writeHistory(() => broken);
    for (const answer of [await list(), await versions('a')]) assert.deepEqual(answer, { unreadable: true });
    await assert.rejects(call('HISTORY_RESTORE', { accountId: 'a', versionId: 'any', expectedRevision: (await storage.readLocalVaultRecordRaw()).revision }), error => {
      assert.match(error.message, /History can’t be read/);
      assert.doesNotMatch(error.message, SECRETS);
      return true;
    });
  }
});

test('an empty history is an empty list', async () => {
  assert.deepEqual((await list()).rows, []);
});

test('a full history says where it starts', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  assert.equal((await list()).startsAt, undefined);
  const many = Array.from({ length: 700 }, (_, i) => entry(`n${i}`, { notes: 'x'.repeat(4096) }));
  for (let round = 0; round < 4; round++) await vault.overwriteVaultEntries(many.map(item => ({ ...item, password: `round ${round}` })));
  assert.equal((await list()).startsAt, (await historyItems())[0].at);
});

test('History needs an unlocked vault', async () => {
  await vault.storeCredential(entry('a')); await vault.deleteCredential('a');
  await vault.lockVault();
  await assert.rejects(list(), /locked/);
  await assert.rejects(versions('a'), /locked/);
  await assert.rejects(call('HISTORY_RESTORE', { accountId: 'a', versionId: 'x', expectedRevision: 'x' }), /locked/);
});

test('History messages are refused to content scripts, the confirmation window and the selector', () => {
  const page = path => ({ id: chrome.runtime.id, url: chrome.runtime.getURL(path) });
  const senders = [{ id: chrome.runtime.id, url: 'https://fictional.example/', origin: 'https://fictional.example', tab: { id: 1 } }, page('auth/auth.html'), page('selector/selector.html')];
  for (const type of ['HISTORY_LIST', 'HISTORY_VERSIONS', 'HISTORY_RESTORE']) {
    assert.ok(vaultHandlers.has(type));
    assert.equal(authorizeMessage({ type }, page('popup/popup.html')), 'management');
    for (const sender of senders) assert.throws(() => authorizeMessage({ type }, sender), /Forbidden/);
  }
});
