// Every other way of changing accounts keeps the previous version too.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
import { historyItems, fillStorage } from './helpers/history.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const requests = await import('../src/autofill/requests.js');
const checkpoints = await import('../src/vault/checkpoints.js');
const backup = await import('../src/vault/backupService.js');
const storage = await import('../src/utils/storage.js');
const { vaultHandlers } = await import('../src/messageHandlers/vaultHandlers.js');
const PASS = 'Disposable paths master 123!';
const OWNER = 'history-paths-test';
const origin = 'https://fictional.example';
const sender = { id: chrome.runtime.id, tab: { id: 1 }, documentId: 'original-doc', frameId: 0, url: `${origin}/login`, origin };
const entry = (id, password = `Fictional ${id} secret`) => ({ id, site: origin, username: id, password, notes: `Private note ${id}` });
const kept = async () => (await historyItems()).map(item => [item.entry.id, item.entry.password]);
let nextTab;

beforeEach(async () => {
  await vault.lockVault(); resetStorage(); await vault.initializeVault(PASS); nextTab = 10;
  chrome.action = { setBadgeText: async () => {} };
  chrome.windows = { create: async () => ({ id: nextTab, tabs: [{ id: nextTab++ }] }), update: async () => {} };
  chrome.tabs = { update: async () => {}, remove: async () => {}, sendMessage: async () => ({ ok: true, origin, selectorVisible: true }) };
});

async function saveFromSite(captured, extra) {
  const { requestId } = await requests.createRequest({ entry: captured }, sender, 'save');
  const owner = { id: chrome.runtime.id, tab: { id: areas.session[`autofill:${requestId}`].authTabId }, url: chrome.runtime.getURL('auth/auth.html') };
  const details = await requests.requestDetails({ requestId }, owner);
  return requests.completeRequest({ requestId, expectedRevision: details.revision, username: captured.username, ...extra }, owner);
}

test('updating a password from a website keeps the previous one', async () => {
  await vault.storeCredential(entry('student'));
  const result = await saveFromSite({ username: 'student', password: 'from the site' }, { saveAction: 'update', credentialId: 'student' });
  assert.equal(result.historyWarning, undefined);
  assert.deepEqual(await kept(), [['student', 'Fictional student secret']]);
});

test('saving a new login from a website replaces nothing', async () => {
  await vault.storeCredential(entry('student'));
  await saveFromSite({ username: 'other', password: 'from the site' }, { saveAction: 'create' });
  assert.equal(await storage.readHistoryRecord(), null);
});

async function importEntries(entries, strategy, extra) {
  const data = { entries };
  const review = await backup.previewBackup(data, undefined, strategy);
  return backup.commitBackup({ data, token: review.token, ...extra });
}

test('an import that replaces matching accounts keeps what they had', async () => {
  await vault.storeCredential(entry('a')); await vault.storeCredential(entry('b'));
  await importEntries([entry('a', 'from the file'), entry('c')], 'replace');
  assert.deepEqual(await kept(), [['a', 'Fictional a secret']]);
});

test('an import that keeps both versions replaces nothing', async () => {
  await vault.storeCredential(entry('a'));
  await importEntries([entry('a', 'from the file')], 'keep-both');
  assert.equal(await storage.readHistoryRecord(), null);
});

test('a vault created from a backup does not inherit a leftover history', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  const db = await storage.getDB();
  await new Promise(resolve => { const tx = db.transaction('vault', 'readwrite'); tx.objectStore('vault').delete('securepassVault'); tx.oncomplete = resolve; });
  db.close();
  await vault.lockVault();
  await importEntries([entry('b')], 'keep-both', { newMasterPassword: PASS });
  assert.equal(await storage.readHistoryRecord(), null);
});

const restore = async (checkpointId, mode, entryId) => {
  const preview = await checkpoints.previewCheckpoint(checkpointId, mode, OWNER);
  return checkpoints.recoverCheckpoint(preview.token, entryId, OWNER);
};
// The newest checkpoint holds the state before the last change.
const latest = async () => (await checkpoints.checkpointStatus())[0].id;

test('restoring one account from a checkpoint keeps the version it replaces', async () => {
  await vault.storeCredential(entry('a'));
  await vault.updateCredential('a', { password: 'second' });
  await restore(await latest(), 'entry', 'a');
  assert.deepEqual(await kept(), [['a', 'Fictional a secret'], ['a', 'second']]);
});

test('restoring a deleted account from a checkpoint replaces nothing', async () => {
  await vault.storeCredential(entry('a'));
  await vault.deleteCredential('a');
  await restore(await latest(), 'entry', 'a');
  assert.deepEqual(await kept(), [['a', 'Fictional a secret']]);
});

test('restoring the whole vault keeps every account it changes or removes', async () => {
  await vault.storeCredential(entry('a')); await vault.storeCredential(entry('b'));
  const before = await latest(); // holds only "a"
  await vault.updateCredential('a', { password: 'second' });
  const target = (await checkpoints.checkpointStatus())[1].id;
  assert.equal(target, before);
  await restore(target, 'vault');
  assert.deepEqual((await vault.listCredentials()).map(e => [e.id, e.password]), [['a', 'Fictional a secret']]);
  assert.deepEqual((await kept()).slice(1).sort(), [['a', 'second'], ['b', 'Fictional b secret']]);
});

test('each of these says when the previous version could not be kept', async () => {
  await vault.storeCredential(entry('a')); await vault.updateCredential('a', { password: 'second' });
  const history = await storage.readHistoryRecord();
  const free = await fillStorage('accountHistory');
  try {
    assert.equal((await saveFromSite({ username: 'a', password: 'third' }, { saveAction: 'update', credentialId: 'a' })).historyWarning, 'not-recorded');
    assert.equal((await importEntries([entry('a', 'fourth')], 'replace')).historyWarning, 'not-recorded');
    assert.equal((await restore(await latest(), 'entry', 'a')).historyWarning, 'not-recorded');
    await vault.updateCredential('a', { password: 'fifth' });
    assert.equal((await restore(await latest(), 'vault')).historyWarning, 'not-recorded');
  } finally { free(); }
  assert.deepEqual(await storage.readHistoryRecord(), history);
});

test('clearing a nearly full vault keeps every account in history', async () => {
  const many = Array.from({ length: 700 }, (_, i) => ({ ...entry(`n${i}`), notes: 'x'.repeat(4096) }));
  await vault.overwriteVaultEntries(many);
  const report = {};
  await vault.clearVaultEntries(PASS, undefined, report);
  assert.equal(report.historyWarning, undefined);
  const items = await historyItems();
  assert.equal(new Set(items.map(item => item.entry.id)).size, 700);
});

test('the popup is told when an edit, a delete or a clear could not keep the previous version', async () => {
  for (const id of ['a', 'b', 'c']) await vault.storeCredential(entry(id));
  const free = await fillStorage('accountHistory');
  const call = (type, message) => vaultHandlers.get(type)(message);
  try {
    assert.equal((await call('UPDATE_CREDENTIAL', { id: 'a', updates: { password: 'second' } })).historyWarning, 'not-recorded');
    assert.equal((await call('DELETE_CREDENTIAL', { id: 'b' })).historyWarning, 'not-recorded');
    assert.equal((await call('CLEAR_VAULT_ENTRIES', { passphrase: PASS })).historyWarning, 'not-recorded');
  } finally { free(); }
  assert.equal((await call('STORE_CREDENTIAL', { entry: entry('d') })).historyWarning, undefined);
  assert.equal((await call('DELETE_CREDENTIAL', { id: 'd' })).historyWarning, undefined);
});
