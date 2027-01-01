// "Last large change": one point, made before an import or a clear, that can be undone for 30 days.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
import { historyItems, fillStorage, fullUntilDeleted } from './helpers/history.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const backup = await import('../src/vault/backupService.js');
const { wipeDevice } = await import('../src/vault/recovery.js');
const { decryptRecord } = await import('../src/vault/crypto.js');
const { authorizeMessage } = await import('../src/security/messages.js');
const { vaultHandlers } = await import('../src/messageHandlers/vaultHandlers.js');
const PASS = 'Disposable point master 123!';
const NEXT = 'Disposable point master 456?';
const entry = (id, extra = {}) => ({ id, site: `https://${id}.example`, username: id, password: `Fictional ${id} secret`, notes: `Private note ${id}`, ...extra });
const call = (type, message = {}) => vaultHandlers.get(type)(message);
const point = async () => (await call('HISTORY_LIST')).lastChange;
const ids = async () => (await vault.listCredentials()).map(item => item.id).sort();
const passwords = async () => Object.fromEntries((await vault.listCredentials()).map(item => [item.id, item.password]));
const kept = async () => (await historyItems()).map(item => [item.entry.id, item.entry.password]).sort();
const payload = async (passphrase = PASS) => { const { entries, tombstones, provenance } = await decryptRecord(await storage.readLocalVaultRecordRaw(), passphrase); return { entries, tombstones, provenance }; };
async function importEntries(entries, strategy = 'keep-both') {
  const data = { entries };
  const review = await backup.previewBackup(data, undefined, strategy);
  return backup.commitBackup({ data, token: review.token });
}
const clearVault = async () => { const report = {}; await vault.clearVaultEntries(PASS, undefined, report); return report; };
async function undo() {
  const review = await call('LAST_CHANGE_REVIEW');
  return call('LAST_CHANGE_UNDO', { id: review.id, expectedRevision: review.revision });
}
beforeEach(async () => {
  await vault.lockVault(); resetStorage(); await vault.initializeVault(PASS);
  await vault.storeCredential(entry('a')); await vault.storeCredential(entry('b'));
});

test('only an import that changes something and a clear of a vault with entries make a point', async () => {
  assert.equal(await point(), undefined);
  await vault.updateCredential('a', { password: 'edited' });
  await vault.deleteCredential('a'); await vault.storeCredential(entry('c'));
  assert.equal(await storage.readLastChange(), null, 'ordinary changes do not use it');
  await importEntries([entry('d')]);
  assert.equal((await point()).type, 'import');
  const first = await storage.readLastChange();
  await importEntries([entry('d')]);
  await vault.updateCredential('b', { password: 'edited' });
  assert.deepEqual(await storage.readLastChange(), first, 'an import with nothing new and an edit keep it');
  await clearVault();
  assert.equal((await point()).type, 'clear');
  const second = await storage.readLastChange();
  await clearVault();
  assert.deepEqual(await storage.readLastChange(), second, 'clearing an empty vault keeps it');
});

test('the point is encrypted and says when it was made, how big the vault was and until when it lasts', async () => {
  await clearVault();
  const stored = await storage.readLastChange();
  assert.doesNotMatch(Buffer.from(stored.data).toString('latin1') + JSON.stringify(stored), /Fictional|Private|a\.example/);
  const shown = await point();
  assert.equal(shown.count, 2);
  assert.equal(Date.parse(shown.until) - Date.parse(shown.at), 30 * 86400000);
  assert.doesNotMatch(JSON.stringify(await call('HISTORY_LIST')), /Fictional|Private/);
});

test('undoing a clear brings the vault back exactly, deletion history included, and uses up the point', async () => {
  await vault.storeCredential(entry('gone')); await vault.deleteCredential('gone');
  const before = await payload();
  await clearVault();
  const review = await call('LAST_CHANGE_REVIEW');
  assert.deepEqual([review.leaving, review.returning, review.reverting, review.kept], [0, 2, 0, 0]);
  await undo();
  assert.deepEqual(await payload(), before);
  assert.equal(await storage.readLastChange(), null);
  await assert.rejects(call('LAST_CHANGE_REVIEW'), /can no longer be undone/);
});

test('undoing an import keeps in History only what was created or changed after it', async () => {
  await importEntries([entry('a', { password: 'from the file' }), entry('new'), entry('edited')], 'replace');
  await vault.updateCredential('edited', { password: 'changed after' });
  await vault.storeCredential(entry('added'));
  await vault.deleteCredential('b');
  const before = (await kept()).length;
  const review = await call('LAST_CHANGE_REVIEW');
  assert.deepEqual([review.leaving, review.returning, review.reverting, review.kept, review.count], [3, 1, 1, 2, 2]);
  await undo();
  assert.deepEqual(await passwords(), { a: 'Fictional a secret', b: 'Fictional b secret' });
  const added = (await kept()).filter(([id]) => ['edited', 'added', 'new'].includes(id));
  assert.deepEqual(added, [['added', 'Fictional added secret'], ['edited', 'Fictional edited secret'], ['edited', 'changed after']]);
  assert.equal((await kept()).length, before + 2, 'the untouched imported accounts are not recorded');
});

test('undo is refused, changing nothing, when the later changes cannot be kept', async () => {
  await importEntries([entry('c')]);
  await vault.updateCredential('a', { password: 'changed after' });
  const record = await storage.readLocalVaultRecordRaw(); const history = await storage.readHistoryRecord(); const held = await storage.readLastChange();
  const untouched = async () => {
    assert.deepEqual(await storage.readLocalVaultRecordRaw(), record);
    assert.deepEqual(await storage.readLastChange(), held);
  };
  const free = await fillStorage('accountHistory');
  try { await assert.rejects(undo(), /Nothing was changed/); } finally { free(); }
  await untouched();
  assert.deepEqual(await storage.readHistoryRecord(), history);
  await storage.writeLocalVaultRecordRaw(record, record.revision, { historyOnly: true, history: { ...history, data: new ArrayBuffer(32) } });
  await assert.rejects(undo(), /History can’t be read/);
  await untouched();
});

test('undo needs the reviewed vault and point, and a recent master password', async () => {
  await clearVault();
  const review = await call('LAST_CHANGE_REVIEW');
  await assert.rejects(call('LAST_CHANGE_UNDO', { id: 'another', expectedRevision: review.revision }), /Review/);
  await vault.storeCredential(entry('c'));
  await assert.rejects(call('LAST_CHANGE_UNDO', { id: review.id, expectedRevision: review.revision }), /Vault changed/);
  const key = Object.keys(areas.session).find(name => areas.session[name]?.authenticatedAt);
  areas.session[key].authenticatedAt = 1;
  const current = await call('LAST_CHANGE_REVIEW');
  assert.equal(current.requiresAuthentication, true);
  assert.deepEqual(await call('LAST_CHANGE_UNDO', { id: current.id, expectedRevision: current.revision }), { requiresAuthentication: true });
  assert.deepEqual(await ids(), ['c']);
  await vault.unlockVault(PASS);
  await undo();
  assert.deepEqual(await ids(), ['a', 'b']);
});

test('after thirty days the point is no longer shown and is deleted when the vault is next opened', async () => {
  await clearVault();
  const now = Date.now; const later = now() + 30 * 86400000 + 1000;
  await vault.lockVault();
  Date.now = () => later;
  try {
    await vault.unlockVault(PASS);
    assert.equal(await storage.readLastChange(), null);
    assert.equal(await point(), undefined);
    await assert.rejects(call('LAST_CHANGE_REVIEW'), /can no longer be undone/);
  } finally { Date.now = now; }
});

test('a new large change replaces the point', async () => {
  await clearVault();
  await importEntries([entry('c')]);
  await undo();
  assert.deepEqual(await ids(), []);
});

test('a password change re-encrypts the point, and an unreadable one refuses the change', async () => {
  await clearVault();
  const before = await storage.readLastChange();
  await vault.changeMasterPassword(PASS, NEXT);
  const after = await storage.readLastChange();
  assert.equal(after.record.keyEpoch, (await storage.readLocalVaultRecordRaw()).keyEpoch);
  assert.notEqual(after.record.keyEpoch, before.record.keyEpoch);
  await vault.lockVault(); await vault.unlockVault(NEXT);
  await undo();
  assert.deepEqual(await ids(), ['a', 'b']);
  await clearVaultWith(NEXT);
  const record = await storage.readLocalVaultRecordRaw();
  await storage.writeLocalVaultRecordRaw(record, record.revision, { historyOnly: true, lastChange: { ...await storage.readLastChange(), data: new ArrayBuffer(32) } });
  assert.deepEqual(await point(), { unreadable: true });
  await assert.rejects(vault.changeMasterPassword(NEXT, PASS), /Last large change can’t be read/);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), record);
});
async function clearVaultWith(passphrase) { await vault.clearVaultEntries(passphrase, undefined); }

test('with no room for the point the operation still happens, says so and drops the older point', async () => {
  await importEntries([entry('c')]);
  const free = await fillStorage('lastLargeChange');
  try { assert.equal((await clearVault()).historyWarning, 'no-undo'); } finally { free(); }
  assert.deepEqual(await ids(), []);
  assert.equal(await storage.readLastChange(), null);
  assert.equal((await historyItems()).length, 3);
});

test('an ordinary change with no room gives up the point before it gives up History', async () => {
  await vault.updateCredential('a', { password: 'second' });
  await clearVault(); await vault.storeCredential(entry('c'));
  const history = await storage.readHistoryRecord();
  // The history already stored fits; the new version and the point do not.
  const free = await fullUntilDeleted('lastLargeChange');
  const unfill = await fillStorage('accountHistory');
  const report = {};
  try { await vault.updateCredential('c', { password: 'second' }, report); }
  finally { unfill(); free(); }
  assert.equal(report.historyWarning, 'not-recorded-undo-dropped');
  assert.equal(await storage.readLastChange(), null);
  assert.deepEqual(await storage.readHistoryRecord(), history);
});

test('an account kept by the point is named as such, and clearing history removes the point', async () => {
  await clearVault();
  const detail = await call('HISTORY_VERSIONS', { accountId: 'a' });
  assert.equal(detail.elsewhere.lastChange, (await point()).until);
  await call('CLEAR_HISTORY', { passphrase: PASS, expectedRevision: detail.revision });
  assert.equal(await storage.readLastChange(), null);
  assert.equal(await storage.readHistoryRecord(), null);
});

test('deleting local data removes the point', async () => {
  await clearVault();
  await wipeDevice(PASS, { force: true, confirmation: 'ERASE THIS DEVICE' });
  assert.equal(await storage.readLastChange(), null);
});

test('the routes are refused outside the extension page', () => {
  const page = path => ({ id: chrome.runtime.id, url: chrome.runtime.getURL(path) });
  const senders = [{ id: chrome.runtime.id, url: 'https://fictional.example/', origin: 'https://fictional.example', tab: { id: 1 } }, page('auth/auth.html'), page('selector/selector.html')];
  for (const type of ['LAST_CHANGE_REVIEW', 'LAST_CHANGE_UNDO', 'CLEAR_HISTORY']) {
    assert.ok(vaultHandlers.has(type));
    assert.equal(authorizeMessage({ type }, page('popup/popup.html')), 'management');
    for (const sender of senders) assert.throws(() => authorizeMessage({ type }, sender), /Forbidden/);
  }
});

test('a point that expires while the vault stays open is deleted the next time it is looked up', async () => {
  await clearVault();
  const record = await storage.readLocalVaultRecordRaw();
  const now = Date.now; const later = now() + 30 * 86400000 + 1000;
  // The session deadline is left valid, so this is not an unlock tidying up.
  for (const value of Object.values(areas.session)) if (value?.deadline) value.deadline = later + 60000;
  Date.now = () => later;
  try { assert.equal(await point(), undefined); }
  finally { Date.now = now; }
  assert.equal(await storage.readLastChange(), null);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), record);
});
