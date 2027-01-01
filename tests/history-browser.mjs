// History in the real extension, with fictional accounts only.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import http from 'node:http';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { screenshotPath } from './helpers/screenshots.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = screenshotPath('history');
const profile = await mkdtemp(`${tmpdir()}/securepass-history-ui-`);
const PASS = 'Fictional history UI master 123!';
const errors = [];
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><h1>Fictional sign in</h1><form><input name="username" autocomplete="username"><input id="password" name="password" type="password" autocomplete="current-password"><button id="submit">Sign in</button></form><script>document.querySelector("form").addEventListener("submit",e=>e.preventDefault());</script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let context;

async function send(page, type, data = {}) {
  const response = await page.evaluate(({ type, data }) => chrome.runtime.sendMessage({ type, ...data }), { type, data });
  assert.equal(response.ok, true, `${type}: ${response.error}`);
  return response;
}
// Every write of the history fails as on a full disk, inside the real service worker.
const fillHistoryStorage = worker => worker.evaluate(() => {
  globalThis.originalPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    if (key === 'accountHistory') throw new DOMException('Full.', 'QuotaExceededError');
    return globalThis.originalPut.apply(this, arguments);
  };
});
const freeStorage = worker => worker.evaluate(() => { IDBObjectStore.prototype.put = globalThis.originalPut; });

try {
  await mkdir(output, { recursive: true });
  context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--no-sandbox'] });
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');
  const popup = await context.newPage();
  popup.on('pageerror', error => errors.push(error.message));
  await popup.setViewportSize({ width: 400, height: 700 });
  await popup.goto(`chrome-extension://${worker.url().split('/')[2]}/popup/popup.html`);
  await popup.locator('#passwordInput').waitFor();
  await send(popup, 'INITIALIZE_VAULT', { passphrase: PASS });
  await send(popup, 'STORE_CREDENTIAL', { entry: { site: origin, username: 'student', password: 'Fictional first login', notes: 'Fictional note' } });
  await send(popup, 'STORE_CREDENTIAL', { entry: { site: 'https://mail.example', username: 'ana', password: 'Fictional mail login' } });
  await popup.reload();
  await popup.locator('#tab-vault').click();
  await popup.locator('#vaultList .vault-item').first().waitFor();

  // A delete from the popup that cannot be recorded says so, and waits to be read.
  await fillHistoryStorage(worker);
  popup.once('dialog', dialog => dialog.accept());
  await popup.locator('#vaultList .vault-item').filter({ hasText: 'mail.example' }).getByRole('button', { name: 'Delete credential' }).click();
  await popup.locator('#operationDialog').waitFor({ state: 'visible' });
  assert.equal(await popup.locator('#operationTitle').textContent(), 'Saved without History');
  assert.match(await popup.locator('#operationDescription').textContent(), /previous version could not be kept/);
  assert.equal(await popup.locator('#operationCancel').isVisible(), false);
  await popup.screenshot({ path: `${output}/warning-popup.png` });
  await popup.locator('#operationConfirm').click();
  await popup.locator('#operationDialog').waitFor({ state: 'hidden' });
  await freeStorage(worker);

  // Saving from a website keeps the confirmation window open until the warning is read.
  const site = await context.newPage();
  site.on('pageerror', error => errors.push(error.message));
  await site.goto(origin);
  await site.locator('[name="username"]').fill('student');
  await site.locator('#password').fill('Fictional second login');
  await site.locator('#submit').click();
  let candidate;
  for (let attempt = 0; attempt < 60 && !candidate; attempt++) {
    [candidate] = (await send(popup, 'LIST_SAVE_CANDIDATES')).candidates;
    if (!candidate) await popup.waitForTimeout(50);
  }
  assert.ok(candidate, 'The submitted login is offered for review.');
  const opened = context.waitForEvent('page');
  await send(popup, 'REVIEW_SAVE_CANDIDATE', { candidateId: candidate.id });
  const auth = await opened;
  auth.on('pageerror', error => errors.push(error.message));
  await auth.locator('#save').waitFor({ state: 'visible' });
  await fillHistoryStorage(worker);
  await auth.locator('#save').click();
  await auth.locator('#error').waitFor({ state: 'visible' });
  assert.match(await auth.locator('#error').textContent(), /previous version could not be kept/);
  assert.equal(await auth.locator('#status').textContent(), 'Login saved.');
  assert.equal(await auth.locator('#save').isVisible(), false);
  assert.equal(await auth.locator('#cancel').textContent(), 'Done');
  assert.equal(await auth.locator('#cancel').isEnabled(), true);
  await auth.setViewportSize({ width: 360, height: 560 });
  await auth.screenshot({ path: `${output}/warning-auth.png` });
  const closed = auth.waitForEvent('close');
  await auth.locator('#cancel').click();
  await closed;
  await freeStorage(worker);
  assert.equal((await send(popup, 'LIST_CREDENTIALS')).entries[0].password, 'Fictional second login');

  // The History screen, from an empty vault.
  await send(popup, 'WIPE_DEVICE', { force: true, confirmation: 'ERASE THIS DEVICE' });
  await send(popup, 'INITIALIZE_VAULT', { passphrase: PASS });
  const idle = () => popup.waitForFunction(() => !document.querySelector('#managementActivity').textContent);
  const openBackups = async () => {
    await popup.reload();
    await popup.locator('#openSettings').click();
    // The section is remembered in the address, so it may already be showing.
    const link = popup.locator('[data-settings-section="backupsSection"]');
    await link.or(popup.locator('#history')).filter({ visible: true }).first().waitFor();
    if (await link.isVisible()) await link.click();
  };
  const add = async (site, username, password, notes = '') => (await send(popup, 'STORE_CREDENTIAL', { entry: { site, username, password, notes } })).entry.id;
  const accounts = async () => (await send(popup, 'LIST_CREDENTIALS')).entries;
  const byId = async id => (await accounts()).find(item => item.id === id);
  const four = ({ site, username, password, notes }) => ({ site, username, password, notes });
  const row = name => popup.locator('#historyList .history-item').filter({ hasText: name });
  const capture = name => popup.screenshot({ path: `${output}/${name}.png` });
  const confirmRestore = async () => {
    await popup.locator('#operationConfirm').click();
    await popup.locator('#operationDialog').waitFor({ state: 'hidden' });
    await idle();
  };

  await openBackups();
  await popup.waitForFunction(() => document.querySelector('#historyStatus').textContent.startsWith('Nothing here yet.'));
  assert.equal(await popup.locator('#lastChange').isVisible(), false);
  assert.equal(await popup.locator('#checkpointNotice').isVisible(), false);

  // Delete an account, edit others fifty times, then get it back through the screen.
  const original = { site: 'https://bank.example', username: 'ana', password: 'Fictional bank login', notes: 'Fictional branch 12' };
  const bank = await add(original.site, original.username, original.password, original.notes);
  const others = [];
  for (const [site, username] of [['https://mail.example', 'ana'], ['https://shop.example', 'a.silva'], ['https://forum.example', 'ana_s'], ['https://travel.example', 'ana'], ['https://library.example', '4021']]) {
    others.push(await add(site, username, `Fictional ${username} at ${site}`));
  }
  await openBackups();
  await popup.locator('#closeSettings').click();
  await popup.locator('#closeSettings').click();
  await popup.locator('#tab-vault').click();
  popup.once('dialog', dialog => { assert.match(dialog.message(), /stays in History/); dialog.accept(); });
  await popup.locator('#vaultList .vault-item').filter({ hasText: 'bank.example' }).getByRole('button', { name: 'Delete credential' }).click();
  await popup.locator('#vaultList .vault-item').filter({ hasText: 'bank.example' }).waitFor({ state: 'detached' });
  for (let edit = 0; edit < 50; edit++) await send(popup, 'UPDATE_CREDENTIAL', { id: others[edit % 5], updates: { password: `Fictional edit ${edit}` } });
  const untouched = await accounts();
  await openBackups();
  await row('bank.example · ana').getByText(/^Deleted today/).waitFor();
  assert.doesNotMatch(await popup.locator('#backupsSection').textContent(), /Fictional bank login|Fictional branch|Fictional edit/);
  await capture('history-list');
  // The name of a deleted account opens everything it was, with nothing revealed.
  await row('bank.example · ana').getByRole('button', { name: 'https://bank.example · ana', exact: true }).click();
  await popup.locator('#historyAccount').waitFor({ state: 'visible' });
  assert.equal(await popup.locator('#historyAccountState').textContent(), 'Deleted');
  assert.equal(await popup.locator('#historyVersions .history-item').count(), 1);
  assert.equal(await popup.locator('#historyVersions .history-field').count(), 4);
  assert.doesNotMatch(await popup.locator('#backupsSection').textContent(), /Fictional bank login|Fictional branch/);
  await capture('history-detail-deleted');
  await popup.locator('#historyBack').click();
  await row('bank.example · ana').getByRole('button', { name: /^Restore/ }).click();
  await popup.locator('#operationDialog').waitFor({ state: 'visible' });
  assert.equal(await popup.locator('#operationTitle').textContent(), 'Restore https://bank.example · ana?');
  await capture('history-restore-deleted');
  await confirmRestore();
  assert.deepEqual(four(await byId(bank)), original);
  assert.deepEqual((await accounts()).filter(item => item.id !== bank), untouched, 'Restoring one account changes no other.');
  await row('bank.example').waitFor({ state: 'detached' });

  // Earlier versions of one account.
  const mail = others[0];
  await send(popup, 'UPDATE_CREDENTIAL', { id: mail, updates: { notes: 'Fictional recovery codes' } });
  await openBackups();
  const mailRow = row('mail.example · ana');
  const count = Number((await mailRow.textContent()).match(/(\d+) previous versions/)[1]);
  assert.equal(await mailRow.getByRole('button', { name: /^Restore/ }).count(), 0, 'A changed account has no Restore on its row.');
  await mailRow.click();
  await popup.locator('#historyAccount').waitFor({ state: 'visible' });
  assert.equal(await popup.locator('#historyList').isVisible(), false);
  const cards = popup.locator('#historyVersions .history-item');
  assert.equal(await cards.count(), count + 1, 'The current version and exactly the versions the row announced.');
  assert.equal(await cards.first().locator('h5').textContent(), 'Current');
  assert.match(await cards.nth(1).locator('h5').textContent(), /^Used until today/);
  assert.doesNotMatch(await popup.locator('#backupsSection').textContent(), /Fictional recovery|Fictional edit/);

  // One value at a time, hidden again on losing the window, on leaving and after fifteen seconds.
  const current = cards.first();
  const value = (card, label) => card.locator('.history-field').filter({ hasText: label }).locator('.history-value');
  await current.getByRole('button', { name: 'Show notes' }).click();
  await popup.waitForFunction(() => document.querySelector('#historyVersions').textContent.includes('Fictional recovery codes'));
  const notesToggle = current.getByRole('button', { name: 'Hide notes' });
  assert.equal(await notesToggle.getAttribute('title'), 'Hide notes');
  const box = await notesToggle.boundingBox();
  assert.ok(box.width >= 32 && box.height >= 32, `The click area is ${box.width} by ${box.height}.`);
  await capture('history-detail');
  await current.getByRole('button', { name: 'Show password' }).click();
  await current.getByRole('button', { name: 'Hide password' }).waitFor();
  assert.equal(await value(current, 'Notes').textContent(), '••••••••', 'Only one value is ever shown.');
  await popup.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal(await value(current, 'Password').textContent(), '••••••••');
  await current.getByRole('button', { name: 'Show password' }).click();
  await current.getByRole('button', { name: 'Hide password' }).waitFor();
  await popup.locator('#historyBack').click();
  assert.equal(await popup.locator('#historyVersions > *').count(), 0);
  await mailRow.click();
  await popup.locator('#historyAccount').waitFor({ state: 'visible' });
  await idle();
  const shownAt = Date.now();
  await current.getByRole('button', { name: 'Show password' }).click();
  await current.getByRole('button', { name: 'Hide password' }).waitFor();
  await current.getByRole('button', { name: 'Show password' }).waitFor({ timeout: 20000 });
  assert.ok(Date.now() - shownAt >= 14000, 'The value stayed for fifteen seconds.');
  assert.equal(await value(current, 'Password').textContent(), '••••••••');
  await current.getByRole('button', { name: 'Copy notes' }).click();
  await popup.getByText('Notes copied to clipboard.').waitFor();

  const beforeRestore = await accounts();
  await cards.nth(1).getByRole('button', { name: /^Use the version/ }).click();
  await popup.locator('#operationDialog').waitFor({ state: 'visible' });
  assert.match(await popup.locator('#operationDescription').textContent(), /^Only this account changes: notes go back to what was used until today/);
  await capture('history-restore-version');
  await confirmRestore();
  await popup.getByText('Notes restored. The ones you replaced are now in History.').waitFor();
  assert.equal((await byId(mail)).notes, '');
  assert.deepEqual((await accounts()).filter(item => item.id !== mail), beforeRestore.filter(item => item.id !== mail));

  // Removing one account from History says which copies remain.
  await popup.locator('#historyRemove').click();
  await popup.locator('#operationDialog').waitFor({ state: 'visible' });
  assert.match(await popup.locator('#operationNoticeText').textContent(), /stays in your vault[\s\S]*Backup files/);
  await capture('history-remove');
  await confirmRestore();
  await popup.locator('#historyList').waitFor({ state: 'visible' });
  await mailRow.waitFor({ state: 'detached' });

  // A second account with the same website and username is announced before restoring.
  await send(popup, 'DELETE_CREDENTIAL', { id: others[1] });
  await add('https://shop.example', 'a.silva', 'Fictional replacement');
  await openBackups();
  await row('shop.example · a.silva').getByRole('button', { name: /^Restore/ }).click();
  await popup.locator('#operationDialog').waitFor({ state: 'visible' });
  assert.equal(await popup.locator('#operationNoticeTitle').textContent(), 'This makes a duplicate');
  assert.equal(await popup.locator('#operationConfirm').textContent(), 'Restore anyway');
  await capture('history-restore-duplicate');
  await popup.locator('#operationCancel').click();
  await idle();
  assert.equal((await accounts()).filter(item => item.site === 'https://shop.example').length, 1, 'Cancelling restores nothing.');
  await row('shop.example · a.silva').getByRole('button', { name: /^Restore/ }).click();
  await popup.locator('#operationDialog').waitFor({ state: 'visible' });
  await confirmRestore();
  assert.equal((await accounts()).filter(item => item.site === 'https://shop.example').length, 2);

  // A clear can be undone from the screen, and only what came after it is kept.
  const beforeClear = await accounts();
  await send(popup, 'CLEAR_VAULT_ENTRIES', { passphrase: PASS });
  await add('https://after.example', 'ana', 'Fictional added afterwards');
  await openBackups();
  await popup.locator('#lastChange').waitFor({ state: 'visible' });
  assert.match(await popup.locator('#lastChangeTitle').textContent(), /^Last large change · Cleared entries, today /);
  assert.ok((await popup.locator('#historyStatus').boundingBox())?.height === 0 || !await popup.locator('#historyStatus').isVisible(), 'an empty status leaves no gap above the card');
  assert.match(await popup.locator('#lastChangeDetail').textContent(), new RegExp(`^${beforeClear.length} accounts before it. Undo is available until `));
  await capture('history-last-change');
  await popup.locator('#lastChangeUndo').click();
  await popup.locator('#operationDialog').waitFor({ state: 'visible' });
  assert.equal(await popup.locator('#operationDescription').textContent(), `Your vault goes back to how it was before: ${beforeClear.length} accounts.\n1 account leaves the vault, ${beforeClear.length} come back.\n1 account created or changed since then is kept in History.`);
  await capture('history-undo');
  await confirmRestore();
  assert.deepEqual((await accounts()).map(item => four(item)), beforeClear.map(item => four(item)));
  await popup.locator('#lastChange').waitFor({ state: 'hidden' });
  await row('after.example').waitFor();

  // Search and paging.
  for (let i = 0; i < 55; i++) await add(`https://many${String(i).padStart(2, '0')}.example`, 'ana', `Fictional many ${i}`);
  await send(popup, 'CLEAR_VAULT_ENTRIES', { passphrase: PASS });
  await openBackups();
  await popup.locator('#historyList .history-item').first().waitFor();
  assert.equal(await popup.locator('#historyList .history-item').count(), 50);
  await popup.locator('#historyMore').click();
  assert.ok(await popup.locator('#historyList .history-item').count() > 55);
  // Earlier versions open at the top, and going back leaves the list where it was.
  const scrollTop = () => popup.locator('.settings-scroll-container').evaluate(element => element.scrollTop);
  const focused = () => popup.evaluate(() => [document.activeElement.id, document.activeElement.textContent]);
  const earlier = row('travel.example').getByRole('button', { name: 'https://travel.example · ana', exact: true });
  await earlier.scrollIntoViewIfNeeded();
  const position = await scrollTop();
  assert.ok(position > 1000, 'The account is far down the list.');
  await earlier.click();
  await popup.locator('#historyAccount').waitFor({ state: 'visible' });
  await idle();
  assert.equal(await scrollTop(), 0);
  assert.equal((await focused())[0], 'historyAccountTitle');
  await popup.locator('#historyBack').click();
  assert.equal(await scrollTop(), position);
  assert.match((await focused())[1], /travel\.example/);
  await popup.locator('#historySearch').fill('MANY07');
  assert.equal(await popup.locator('#historyList .history-item').count(), 1);
  await popup.locator('#historySearch').fill('nothing like this');
  await popup.locator('#historyNoMatch').waitFor({ state: 'visible' });
  await popup.locator('#historySearch').fill('');

  // Locking takes every account name off the screen.
  await send(popup, 'LOCK_VAULT');
  await popup.waitForFunction(() => document.querySelector('#historyStatus').textContent === 'Unlock your vault to see History.');
  assert.equal(await popup.locator('#historyList .history-item, #historyVersions > *').count(), 0);
  assert.equal(await popup.locator('#historyAccountTitle').textContent(), '');
  await capture('history-locked');

  // A history that cannot be read is cleared from the screen.
  await send(popup, 'UNLOCK_VAULT', { passphrase: PASS });
  const storedHistory = () => popup.evaluate(async () => Boolean(await (await import('../src/utils/storage.js')).readHistoryRecord()));
  await popup.evaluate(async () => {
    const storage = await import('../src/utils/storage.js');
    const stored = await storage.readHistoryRecord();
    const db = await storage.getDB();
    await new Promise(resolve => { const tx = db.transaction('vault', 'readwrite'); tx.objectStore('vault').put({ ...stored, data: new ArrayBuffer(32) }, 'accountHistory'); tx.oncomplete = resolve; });
    db.close();
  });
  await openBackups();
  await popup.waitForFunction(() => document.querySelector('#historyStatus').textContent.includes('History can’t be read'));
  assert.equal(await popup.locator('#historyList .history-item').count(), 0);
  await capture('history-unreadable');
  await popup.locator('#clearHistory').click();
  await popup.locator('#operationDialog').waitFor({ state: 'visible' });
  assert.equal(await popup.locator('#operationTitle').textContent(), 'Clear history');
  assert.match(await popup.locator('#operationDescription').textContent(), /History and the Undo of the last large change/);
  await popup.locator('#operation-password').fill(PASS);
  await capture('history-clear');
  await confirmRestore();
  await popup.waitForFunction(() => document.querySelector('#historyStatus').textContent.startsWith('Nothing here yet.'));
  assert.equal(await storedHistory(), false);
  await send(popup, 'AUTHORIZE_MASTER_PASSWORD', { passphrase: PASS, clientId: '00000000-0000-4000-8000-000000000001' }).then(({ authorization }) =>
    send(popup, 'CHANGE_MASTER_PASSWORD', { authorization, newPassphrase: `${PASS} next`, clientId: '00000000-0000-4000-8000-000000000001' }));
  await send(popup, 'LOCK_VAULT');
  await send(popup, 'UNLOCK_VAULT', { passphrase: `${PASS} next` });
  // Checkpoints left by an earlier version go when the vault opens, and that is said once.
  await send(popup, 'LOCK_VAULT');
  await popup.evaluate(async () => {
    const db = await (await import('../src/utils/storage.js')).getDB();
    await new Promise(resolve => { const tx = db.transaction('vault', 'readwrite'); tx.objectStore('vault').put([{ revision: 'left-over' }], 'recovery'); tx.oncomplete = resolve; });
    db.close();
  });
  await popup.reload();
  await popup.locator('#tab-vault').click();
  await popup.locator('#vaultPassphrase').fill(`${PASS} next`);
  await popup.locator('#vaultPassphrase').press('Enter');
  await popup.locator('#checkpointNotice').waitFor({ state: 'visible' });
  await capture('checkpoint-notice');
  await popup.locator('#dismissCheckpointNotice').click();
  await popup.locator('#checkpointNotice').waitFor({ state: 'hidden' });
  await popup.reload();
  await popup.locator('#passwordInput').waitFor({ state: 'attached' });
  assert.equal(await popup.locator('#checkpointNotice').isVisible(), false);

  // Something to show again.
  await add('https://bank.example', 'ana', 'Fictional bank login');
  await send(popup, 'DELETE_CREDENTIAL', { id: (await accounts()).find(item => item.site === 'https://bank.example').id });
  await send(popup, 'LOCK_VAULT');

  // The wide management page, in the dark theme.
  await send(popup, 'UNLOCK_VAULT', { passphrase: `${PASS} next` });
  await popup.emulateMedia({ colorScheme: 'dark' });
  await popup.setViewportSize({ width: 1100, height: 800 });
  await popup.goto(`${popup.url().split('?')[0].split('#')[0]}?manage=1#backupsSection`);
  await popup.locator('#historyList .history-item').first().waitFor();
  assert.ok(await popup.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture('history-management-dark');

  assert.deepEqual(errors, []);
  console.log('History browser scenario passed');
} finally {
  await context?.close();
  server.close();
  await rm(profile, { recursive: true, force: true });
}
