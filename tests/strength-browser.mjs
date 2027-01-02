// The five screens that create or change a master password, with a working, a hung and a broken estimator.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import http from 'node:http';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runtimeFiles } from '../scripts/runtimeFiles.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const WEAK = 'girafamarmelada48213';
const OTHER_WEAK = 'portugalcampeao2026';
const STRONG = 'kW7!pZ2#mQ9$vB4&nH6*jL8?';
const BLOCKED = 'SecurePass2026!!!!';
const BACKUP = 'Fictional backup password 9!';
// Matches the lifetime in src/vault/masterAuthorization.js.
const AUTHORIZATION_MS = 2 * 60 * 1000;

const server = http.createServer((request, response) => { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><form><input name="username"><input type="password" id="password"></form>'); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function extensionCopy(workerSource) {
  const copy = await mkdtemp(`${tmpdir()}/securepass-strength-copy-`);
  for (const name of runtimeFiles) await cp(`${root}${name}`, `${copy}/${name}`, { recursive: true });
  await writeFile(`${copy}/src/strength/worker.js`, workerSource);
  return copy;
}

async function scenario(mode, extension) {
  const profile = await mkdtemp(`${tmpdir()}/securepass-strength-`);
  const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-sandbox'] });
  const working = mode === 'working';
  try {
    let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent('serviceworker');
    const base = `chrome-extension://${worker.url().split('/')[2]}`;
    const errors = [];
    context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
    const page = await context.newPage();
    const open = async () => { await page.goto(`${base}/popup/popup.html`); };
    const send = (type, data = {}) => page.evaluate(({ type, data }) => chrome.runtime.sendMessage({ type, ...data }), { type, data });
    const initialized = async () => (await send('VAULT_STATUS')).status.initialized;
    const until = async (predicate, label) => {
      for (let i = 0; i < 400; i++) { if (await predicate()) return; await page.waitForTimeout(25); }
      throw new Error(`Timed out: ${label}`);
    };
    const erase = async () => {
      await open();
      assert.equal((await send('WIPE_DEVICE', { force: true, confirmation: 'ERASE THIS DEVICE' })).ok, true);
      await open();
    };
    const message = async locator => { await locator.waitFor({ state: 'visible' }); return locator.textContent(); };

    // Drives one screen through: blocked refused, weak warned and then accepted, edits warned again.
    async function check(name, { fill, submit, warning, done, before }) {
      await before();
      await fill(BLOCKED); await submit();
      assert.match(await message(warning), /name SecurePass/, `${name}: blocked`);
      assert.equal(await done(BLOCKED), false, `${name}: blocked must not be accepted`);
      if (working) {
        await before();
        await fill(WEAK); await submit();
        await until(async () => /rated (Weak|Fair)/.test(await warning.textContent()), `${name}: warning`);
        assert.equal(await done(WEAK), false, `${name}: warned values are not saved yet`);
        await fill(OTHER_WEAK); await submit();
        await until(async () => /rated (Weak|Fair)/.test(await warning.textContent()), `${name}: warned again after an edit`);
        assert.equal(await done(OTHER_WEAK), false);
        await submit();
        await until(() => done(OTHER_WEAK), `${name}: accepted on the second submit`);
        await before();
        await fill(STRONG); await submit();
        await until(() => done(STRONG), `${name}: strong accepted at once`);
      } else {
        await before();
        const started = Date.now();
        await fill(WEAK); await submit();
        await until(() => done(WEAK), `${name}: created without an estimate`);
        assert.ok(Date.now() - started < 9000, `${name}: the screen must not stay blocked`);
      }
      console.log(`  ${mode}: ${name} passed`);
    }

    await open();
    await check('popup create form', {
      before: async () => { await erase(); await page.locator('#tab-vault').click(); await page.locator('#newMaster').waitFor(); },
      fill: async value => { await page.locator('#newMaster').fill(value); await page.locator('#confirmMaster').fill(value); },
      submit: () => page.locator('#createMasterForm [type="submit"]').click(),
      // A refusal from the vault is a toast; a warning stays beside the form.
      warning: page.locator('#createMasterWarning:not([hidden]), #toast:has-text("SecurePass")').first(),
      done: () => initialized()
    });

    const dialogError = page.locator('#operationError');
    const submitDialog = () => page.locator('#operationConfirm').click();
    const settings = async section => {
      if (await page.locator('#settingsPanel').getAttribute('aria-hidden') !== 'false') await page.locator('#openSettings').click();
      await page.locator(`[data-settings-section="${section}"]`).click();
    };
    await check('settings create dialog', {
      before: async () => { await erase(); await settings('backupsSection'); await page.locator('#createLocalVault').click(); await page.locator('#operationDialog[open]').waitFor(); },
      fill: async value => { await page.locator('#operation-password').fill(value); await page.locator('#operation-confirmation').fill(value); },
      submit: submitDialog, warning: dialogError, done: () => initialized()
    });

    let auth;
    const openAuth = async () => {
      await auth?.close().catch(() => {});
      await erase();
      const site = await context.newPage(); await site.goto(origin);
      auth = await context.newPage();
      // The website asks for a fill; the extension opens its own window for the answer.
      await auth.close();
      const opened = context.waitForEvent('page');
      await site.waitForSelector('#securepass-extension-root');
      await clickShadow(context, site, '.securepass-floating');
      for (let i = 0; i < 100 && !site.frames().some(frame => frame.url().includes('/selector/selector.html')); i++) await site.waitForTimeout(20);
      if (site.frames().some(frame => frame.url().includes('/selector/selector.html'))) await clickShadow(context, site, '[data-action="native"]');
      auth = await opened; await auth.waitForURL('**/auth/auth.html?**'); await auth.locator('#confirm').waitFor();
    };
    const authWarning = { waitFor: options => auth.locator('#error').waitFor(options), textContent: () => auth.locator('#error').textContent() };
    await check('confirmation window', {
      before: openAuth,
      fill: async value => { await auth.locator('#passphrase').fill(value); await auth.locator('#confirm').fill(value); },
      submit: () => auth.locator('#unlock').click(), warning: authWarning, done: () => initialized()
    });
    await auth?.close().catch(() => {});

    let current;
    const unlocks = async value => { await send('LOCK_VAULT'); return (await send('UNLOCK_VAULT', { passphrase: value })).ok; };
    const changed = async value => page.locator('#masterChangeSuccess').isVisible() && await page.locator('#masterChangeSuccess').isVisible() && value !== current;
    await check('change master password', {
      before: async () => {
        await erase();
        current = 'Fictional current master 77!';
        assert.equal((await send('INITIALIZE_VAULT', { passphrase: current })).ok, true);
        await open(); await settings('securitySection');
        await page.locator('#changeMasterKeyBtn').click(); await page.locator('#currentMaster').fill(current);
        await page.locator('#masterIdentityForm [type="submit"]').click(); await page.locator('#masterForm').waitFor();
      },
      fill: async value => { await page.locator('#nextMaster').fill(value); await page.locator('#confirmNextMaster').fill(value); },
      submit: () => page.locator('#masterForm [type="submit"]').click(),
      warning: page.locator('#masterChangeError'), done: changed
    });
    assert.equal(await unlocks(WEAK) || await unlocks(STRONG), true, 'the new password opens the vault');

    await erase();
    assert.equal((await send('INITIALIZE_VAULT', { passphrase: STRONG })).ok, true);
    assert.equal((await send('UNLOCK_VAULT', { passphrase: STRONG, timeoutMinutes: 15 })).ok, true);
    assert.equal((await send('STORE_CREDENTIAL', { entry: { site: 'https://a.example', username: 'u', password: 'Fictional stored secret' } })).ok, true);
    const exported = await send('EXPORT_VAULT', { backupPassword: BACKUP });
    assert.equal(exported.ok, true, exported.error);
    const file = { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported.data)) };
    await check('create from a backup', {
      before: async () => {
        await erase(); await settings('backupsSection');
        await page.locator('#importVaultFile').setInputFiles(file);
        await page.locator('#operation-backupPassword').fill(BACKUP); await submitDialog();
        await page.locator('#operation-masterPassword').waitFor();
      },
      fill: async value => { await page.locator('#operation-masterPassword').fill(value); await page.locator('#operation-confirmation').fill(value); },
      submit: submitDialog, warning: dialogError, done: () => initialized()
    });
    assert.equal((await send('LIST_CREDENTIALS')).entries.length, 1, 'the backup was imported');

    // After a refusal the same dialog accepts another password and finishes the import.
    await erase(); await settings('backupsSection');
    await page.locator('#importVaultFile').setInputFiles(file);
    await page.locator('#operation-backupPassword').fill(BACKUP); await submitDialog();
    await page.locator('#operation-masterPassword').waitFor();
    for (const value of [BLOCKED, STRONG]) {
      await page.locator('#operation-masterPassword').fill(value); await page.locator('#operation-confirmation').fill(value);
      await submitDialog();
      if (value === BLOCKED) assert.match(await message(dialogError), /name SecurePass/);
    }
    await until(initialized, 'import finishes in the same dialog');
    assert.equal((await send('LIST_CREDENTIALS')).entries.length, 1);

    if (mode === 'hung') {
      await erase();
      assert.equal((await send('INITIALIZE_VAULT', { passphrase: STRONG })).ok, true);
      const timed = await context.newPage();
      await timed.clock.install();
      await timed.goto(`${base}/popup/popup.html`);
      await timed.locator('#openSettings').click(); await timed.locator('[data-settings-section="securitySection"]').click();
      await timed.locator('#changeMasterKeyBtn').click(); await timed.locator('#currentMaster').fill(STRONG);
      await timed.locator('#masterIdentityForm [type="submit"]').click(); await timed.locator('#masterForm').waitFor();
      // Stop the page clock shortly before the expiry, so that typing and clicking cannot outlast it.
      await timed.clock.pauseAt(await timed.evaluate(() => Date.now()) + AUTHORIZATION_MS - 2000);
      await timed.locator('#nextMaster').fill(WEAK); await timed.locator('#confirmNextMaster').fill(WEAK);
      await timed.locator('#masterForm [type="submit"]').click();
      await timed.clock.runFor(5000);
      await timed.locator('#masterIdentityForm').waitFor();
      assert.match(await timed.locator('#masterChangeError').textContent(), /confirmation expired/);
      assert.equal(await timed.locator('#currentMaster').isEnabled(), true, 'the expired form must not stay busy');
      assert.equal(await timed.locator('#masterIdentityForm [type="submit"]').isEnabled(), true);
      await timed.clock.resume(); // the clock belongs to the whole context
      await timed.close();
      console.log('  hung: confirmation expiring during the check passed');
    }

    await open(); await page.locator('#tab-tester').click();
    const verdict = page.locator('#strengthVerdict');
    await page.locator('#passwordInput').pressSequentially(STRONG, { delay: 5 });
    await until(async () => await verdict.textContent() === (working ? 'Excellent' : 'Unavailable'), 'tester verdict');
    assert.deepEqual(errors, []);
  } finally { await context.close(); await rm(profile, { recursive: true, force: true }); }
}

async function clickShadow(context, page, selector) {
  const session = await context.newCDPSession(page);
  try {
    const { root: document } = await session.send('DOM.getDocument', { depth: -1, pierce: true });
    const find = node => {
      if (node.attributes?.includes('securepass-extension-root')) return node.shadowRoots?.[0];
      for (const child of node.children || []) { const found = find(child); if (found) return found; }
    };
    const { nodeId } = await session.send('DOM.querySelector', { nodeId: find(document).nodeId, selector });
    const { model } = await session.send('DOM.getBoxModel', { nodeId });
    await page.mouse.click((model.border[0] + model.border[4]) / 2, (model.border[1] + model.border[5]) / 2);
  } finally { await session.detach(); }
}

// A marker typed into the meter and into a new-password field must not show up anywhere else.
async function privacy() {
  const marker = 'Zarolho-7f3a9c-marcador';
  const profile = await mkdtemp(`${tmpdir()}/securepass-privacy-`);
  const context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--no-sandbox'] });
  try {
    let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent('serviceworker');
    const base = `chrome-extension://${worker.url().split('/')[2]}`;
    const seen = [];
    worker.on('console', message => seen.push(message.text()));
    context.on('console', message => seen.push(message.text()));
    context.on('request', request => seen.push(`${request.url()} ${request.postData() || ''}`));
    const listener = await context.newPage(); await listener.goto(`${base}/offscreen.html`);
    await listener.evaluate(() => { window.messages = []; chrome.runtime.onMessage.addListener(message => { window.messages.push(JSON.stringify(message)); }); });
    const page = await context.newPage();
    page.on('worker', dedicated => dedicated.on('console', message => seen.push(message.text())));
    page.on('request', request => seen.push(`${request.url()} ${request.postData() || ''}`));
    await page.goto(`${base}/popup/popup.html`);
    await page.locator('#passwordInput').pressSequentially(marker, { delay: 5 });
    await page.waitForFunction(() => document.querySelector('#strengthDetail').textContent.includes('time to crack'));
    assert.doesNotMatch(await page.locator('#suggestionsList').textContent(), /7f3a9c|Zarolho/i);
    await page.locator('#tab-vault').click(); await page.locator('#newMaster').fill(marker);
    await page.locator('#confirmMaster').fill(marker);
    const stored = await page.evaluate(async () => {
      const dump = [await chrome.storage.local.get(), await chrome.storage.session.get(), await chrome.storage.sync.get(), { ...localStorage }, { ...sessionStorage }];
      for (const { name } of await indexedDB.databases()) {
        const db = await new Promise((resolve, reject) => { const open = indexedDB.open(name); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
        for (const store of db.objectStoreNames) dump.push(await new Promise((resolve, reject) => { const all = db.transaction(store).objectStore(store).getAll(); all.onsuccess = () => resolve(all.result); all.onerror = () => reject(all.error); }));
        db.close();
      }
      return JSON.stringify(dump);
    });
    // Control: the listener does hear a message sent from the popup.
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'VAULT_STATUS', probe: 'listener-control' }));
    await listener.waitForFunction(() => window.messages.some(message => message.includes('listener-control')));
    const messages = await listener.evaluate(() => window.messages);
    for (const [label, text] of [['storage', stored], ['console and network', seen.join('\n')], ['runtime messages', messages.join('\n')]]) assert.equal(text.includes('7f3a9c'), false, label);
    assert.ok(seen.length > 0 && seen.every(line => !line.startsWith('http')), 'no web request is made');
    console.log('  privacy: the typed value is absent from storage, consoles, requests and runtime messages');
  } finally { await context.close(); await rm(profile, { recursive: true, force: true }); }
}

const copies = [];
try {
  await privacy();
  await scenario('working', root);
  for (const [mode, source] of [['hung', 'self.onmessage = () => {};\n'], ['broken', "throw new Error('broken estimator');\n"]]) {
    const copy = await extensionCopy(source); copies.push(copy);
    await scenario(mode, copy);
  }
  console.log('Master password strength passed: five screens with a working, hung and broken estimator, and privacy of the typed value.');
} finally {
  server.close();
  for (const copy of copies) await rm(copy, { recursive: true, force: true });
}
