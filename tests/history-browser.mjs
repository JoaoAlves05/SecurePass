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

  assert.deepEqual(errors, []);
  console.log('History browser scenario passed');
} finally {
  await context?.close();
  server.close();
  await rm(profile, { recursive: true, force: true });
}
