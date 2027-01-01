import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { IDBObjectStore } from 'fake-indexeddb';
import { installChrome, resetStorage, failWhen, areas } from './helpers/chrome.js';
import { historyItems, fillStorage } from './helpers/history.js';
installChrome();
const vault = await import('../src/cryptoVault.js');
const storage = await import('../src/utils/storage.js');
const PASS = 'Disposable rotation master 123!';
const NEXT = 'Another rotation master 456?';
const entry = id => ({ id, site: `https://${id}.example`, username: id, password: `Fictional ${id} secret`, notes: `Private note ${id}` });

beforeEach(async () => {
  await vault.lockVault(); resetStorage(); await vault.initializeVault(PASS);
  await vault.storeCredential(entry('a')); await vault.storeCredential(entry('b'));
  await vault.updateCredential('a', { password: 'second' });
  await vault.deleteCredential('b');
  // An import that only adds gives a point to re-encrypt and leaves the history with two versions.
  const backup = await import('../src/vault/backupService.js');
  const data = { entries: [entry('c')] };
  await backup.commitBackup({ data, token: (await backup.previewBackup(data)).token });
});

const everything = async () => ({
  record: await storage.readLocalVaultRecordRaw(),
  point: await storage.readLastChange(),
  history: await storage.readHistoryRecord()
});
async function assertUntouched(before) {
  assert.deepEqual(await everything(), before);
  await vault.lockVault();
  await vault.unlockVault(PASS);
  assert.equal((await historyItems()).length, 2);
}

test('rotation re-encrypts the vault, the point and the history together', async () => {
  const before = await everything();
  const items = await historyItems();
  await vault.changeMasterPassword(PASS, NEXT);
  const after = await everything();
  assert.notEqual(after.history.keyEpoch, before.history.keyEpoch);
  assert.equal(after.history.keyEpoch, after.record.keyEpoch);
  assert.equal(after.point.record.revision, before.point.record.revision);
  assert.equal(after.point.record.keyEpoch, after.record.keyEpoch);
  await vault.lockVault();
  await assert.rejects(vault.unlockVault(PASS));
  await vault.unlockVault(NEXT);
  assert.deepEqual(await historyItems(), items);
});

test('rotation of a vault without history stores none', async () => {
  await vault.lockVault(); resetStorage(); await vault.initializeVault(PASS);
  await vault.storeCredential(entry('a'));
  await vault.changeMasterPassword(PASS, NEXT);
  assert.equal(await storage.readHistoryRecord(), null);
});

// Fails the Nth call of a Web Crypto operation, for every N the rotation reaches.
for (const operation of ['encrypt', 'decrypt']) {
  test(`a failing ${operation} at any point of the rotation changes nothing`, async () => {
    const original = crypto.subtle[operation].bind(crypto.subtle);
    const before = await everything();
    let failures = 0;
    for (let failAt = 1; failAt < 30; failAt++) {
      let calls = 0;
      // Only the rotation is made to fail: the password check before it is not under test.
      crypto.subtle[operation] = (...args) => ++calls === failAt ? Promise.reject(new Error('Injected crypto failure')) : original(...args);
      let failed = false;
      try { await vault.changeMasterPassword(PASS, NEXT); } catch { failed = true; }
      finally { delete crypto.subtle[operation]; }
      if (!failed) break;
      failures++;
      await assertUntouched(before);
      Object.assign(before, await everything());
    }
    assert.ok(failures >= 4, `only ${failures} ${operation} calls were exercised`);
  });
}

for (const key of ['lastLargeChange', 'accountHistory', 'securepassVault']) {
  test(`a failed write of ${key} changes nothing`, async () => {
    const before = await everything();
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, name) {
      if (name === key) throw new Error('Injected write failure');
      return original.apply(this, arguments);
    };
    try { await assert.rejects(vault.changeMasterPassword(PASS, NEXT), /Injected write failure/); }
    finally { IDBObjectStore.prototype.put = original; }
    await assertUntouched(before);
  });
}

test('an aborted transaction changes nothing', async () => {
  const before = await everything();
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    const request = original.apply(this, args);
    if (args[1] === 'securepassVault') request.addEventListener('success', () => this.transaction.abort());
    return request;
  };
  try { await assert.rejects(vault.changeMasterPassword(PASS, NEXT), /aborted/); }
  finally { IDBObjectStore.prototype.put = original; }
  await assertUntouched(before);
});

test('a history that cannot be read stops the rotation and says how to go on', async () => {
  const active = await storage.readLocalVaultRecordRaw();
  const stored = await storage.readHistoryRecord();
  await storage.writeLocalVaultRecordRaw(active, active.revision, { historyOnly: true, history: { ...stored, data: new ArrayBuffer(32) } });
  const before = await everything();
  await assert.rejects(vault.changeMasterPassword(PASS, NEXT), /History can.t be read.*Clear history.*No password was changed/);
  assert.deepEqual(await everything(), before);
});

test('no room for the re-encrypted history stops the rotation and says how to go on', async () => {
  const before = await everything();
  const restore = await fillStorage('accountHistory');
  try { await assert.rejects(vault.changeMasterPassword(PASS, NEXT), /not enough storage space.*Clear history.*No password was changed/i); }
  finally { restore(); }
  await assertUntouched(before);
});

test('locking the vault during the rotation changes nothing', async () => {
  const before = await everything();
  const original = crypto.subtle.encrypt.bind(crypto.subtle);
  let locked;
  crypto.subtle.encrypt = (...args) => { locked ||= vault.lockVault(); return original(...args); };
  try { await assert.rejects(vault.changeMasterPassword(PASS, NEXT), /locked/); }
  finally { delete crypto.subtle.encrypt; }
  await locked;
  await assertUntouched(before);
});

test('a session failure after the commit reports the change as done', async () => {
  failWhen((area, items) => area === 'session' && items.vaultSessionV2 !== undefined);
  let result;
  try { result = await vault.changeMasterPassword(PASS, NEXT); }
  finally { failWhen(null); }
  assert.deepEqual(result, { unlockRequired: true });
  assert.equal((await vault.vaultStatus()).unlocked, false);
  await vault.unlockVault(NEXT);
  assert.equal((await historyItems()).length, 2);
});

test('a biometric cleanup failure after the commit reports the change as done', async () => {
  areas.local.securepassBiometric = { version: 2 };
  const remove = chrome.storage.local.remove;
  chrome.storage.local.remove = (keys, callback) => {
    chrome.runtime.lastError = { message: 'Injected storage failure' }; callback(); delete chrome.runtime.lastError;
  };
  let result;
  try { result = await vault.changeMasterPassword(PASS, NEXT); }
  finally { chrome.storage.local.remove = remove; }
  assert.deepEqual(result, { unlockRequired: true });
  await vault.lockVault();
  await vault.unlockVault(NEXT);
});
