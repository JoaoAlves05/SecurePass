import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { generateKeyPairSync, createHash, webcrypto as crypto } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { screenshotPath } from './helpers/screenshots.js';
const root = fileURLToPath(new URL('../', import.meta.url)); const temporary = await mkdtemp(join(tmpdir(), 'securepass-drive-vault-'));
const PASS = 'Fictional shared master 123!'; const NEXT = 'Fictional changed master 456!'; const LAST = 'Fictional recovered master 789!'; const captures = screenshotPath('drive-vault');
const files = []; const errors = []; const opened = []; let next = 1; let output; let offline = false;
// Emulated provider shared by both profiles. It only ever sees what Drive would.
const provider = createServer(async (request, response) => {
  const chunks = []; for await (const chunk of request) chunks.push(chunk); const body = Buffer.concat(chunks).toString(); const url = new URL(request.url, 'http://provider'); const id = url.pathname.split('/').pop();
  const reply = (status, value, type = 'application/json') => { response.writeHead(status, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' }); response.end(status === 204 ? undefined : typeof value === 'string' ? value : JSON.stringify(value)); };
  if (offline) return reply(503, {});
  if (url.pathname.endsWith('/about')) return reply(200, { user: { permissionId: 'fictional-account', emailAddress: 'fictional@example.com' } });
  if (request.method === 'POST') { const boundary = request.headers['x-content-type'].split('boundary=')[1]; const parts = body.split(`--${boundary}`); const file = { id: `file-${next++}`, appProperties: JSON.parse(parts[1].split('\r\n\r\n')[1].trim()).appProperties, body: parts[2].split('\r\n\r\n')[1].slice(0, -2) }; files.push(file); return reply(200, { id: file.id }); }
  if (url.searchParams.get('alt') === 'media') return reply(200, files.find(file => file.id === id).body);
  return reply(200, { files: files.map(({ body: _body, ...file }) => file) });
});
await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve)); const origin = `http://127.0.0.1:${provider.address().port}`;
async function device(name) {
  const context = await chromium.launchPersistentContext(join(temporary, name), { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${output}`, `--load-extension=${output}`, '--no-sandbox'] }); opened.push(context);
  let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent('serviceworker');
  const page = await context.newPage(); page.on('pageerror', error => errors.push(`${name}: ${error.message}`)); await page.setViewportSize({ width: 1200, height: 900 });
  const base = `chrome-extension://${worker.url().split('/')[2]}/popup/popup.html`; await page.goto(`${base}?manage=1#advancedSection`);
  const send = (type, payload = {}) => page.evaluate(message => chrome.runtime.sendMessage(message), { type, ...payload });
  const dialog = page.locator('#operationDialog');
  return { page, base, send, dialog, worker,
    async more() { await page.evaluate(() => { const more = document.querySelector('#driveMore'); if (more) more.open = true; }); },
    async start(id) { await this.more(); await page.locator(`#${id}:visible`).click(); await dialog.waitFor({ state: 'visible' }); },
    async fill(values) { for (const [key, value] of Object.entries(values)) { const field = dialog.locator(`#operation-${key}`); if (value === true) await field.check(); else if (await field.evaluate(node => node.tagName) === 'SELECT') await field.selectOption(value); else await field.fill(value); } },
    async submit() { await dialog.locator('#operationConfirm').click(); },
    async done() { await dialog.waitFor({ state: 'hidden', timeout: 60000 }); await page.waitForFunction(() => !document.getElementById('managementActivity').textContent); },
    async sent() { for (let index = 0; index < 200; index++) { if ((await send('DRIVE_VAULT_STATUS')).drive.pending === 0) return; await page.waitForTimeout(300); }
          throw new Error(`${name}: changes were not sent. ${JSON.stringify((await send('DRIVE_VAULT_STATUS')).drive)}`); },
    // Keeps the one-minute alarm and nudges it until nothing is waiting, as the real alarm would.
    async flush() { for (let index = 0; index < 40; index++) { if ((await send('DRIVE_VAULT_STATUS')).drive.pending === 0) return; await worker.evaluate(() => chrome.alarms.create('driveOutboxRetry', { when: Date.now() + 200, periodInMinutes: 1 })); await page.waitForTimeout(1500); } await this.sent(); },
    async add(username) { const result = await send('STORE_CREDENTIAL', { entry: { site: 'https://example.com', username, password: `Fictional ${username}` } }); assert.equal(result.ok, true, result.error); },
    async names() { return (await send('LIST_CREDENTIALS')).entries.map(entry => entry.username).sort(); },
    async merge() { await this.sent(); await page.locator('#driveCopySelection').waitFor({ state: 'visible' }); await page.locator('#compareDriveCopy').click(); await page.locator('#driveReviewForm').waitFor({ state: 'visible' }); await page.locator('#commitDriveReview:enabled').click(); await page.locator('#driveReviewPanel').waitFor({ state: 'hidden', timeout: 20000 }).catch(async error => { throw new Error(`${error.message} review: ${await page.locator('#driveReviewMessage').innerText()} notice: ${await page.locator('#driveVaultNotice').innerText()}`); }); },
    async capture(label) {
      await mkdir(captures, { recursive: true });
      for (const [size, width, height] of [['tab', 1200, 900], ['narrow', 320, 640]]) for (const colorScheme of ['light', 'dark']) {
        await page.setViewportSize({ width, height }); await page.emulateMedia({ colorScheme }); await page.waitForFunction(theme => document.body.dataset.theme === theme, colorScheme); await page.waitForTimeout(150);
        const overflow = await page.evaluate(() => [document.documentElement, document.querySelector('#driveVault'), document.querySelector('#operationDialog')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.id || node.tagName)); assert.deepEqual(overflow, [], `${label} ${size}`);
        await page.screenshot({ path: join(captures, `${label}-${size}-${colorScheme}.png`) });
      }
      await page.setViewportSize({ width: 1200, height: 900 }); await page.emulateMedia({ colorScheme: 'light' });
    } };
}
try {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }); const der = publicKey.export({ type: 'spki', format: 'der' }); const extensionId = createHash('sha256').update(der).digest('hex').slice(0, 32).replace(/[0-9a-f]/g, value => String.fromCharCode(97 + parseInt(value, 16)));
  const config = join(temporary, 'public.json'); await writeFile(config, JSON.stringify({ clientId: '123456-fictional.apps.googleusercontent.com', extensionId, publicKey: der.toString('base64') }));
  output = (await promisify(execFile)(process.execPath, [join(root, 'scripts/configureGoogle.mjs'), '--config', config])).stdout.match(/^Prepared (.+)$/m)[1]; assert.ok(output.startsWith(join(root, 'dist', 'SecurePass-google-')));
  const worker = await readFile(join(output, 'background/serviceWorker.js'), 'utf8'); const manifest = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8'));
  manifest.content_security_policy.extension_pages = manifest.content_security_policy.extension_pages.replace('https://www.googleapis.com', `https://www.googleapis.com ${origin}`); manifest.host_permissions.push('http://127.0.0.1/*'); await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(join(output, 'background/fictionalGoogle.js'), `const original = globalThis.fetch.bind(globalThis);\nglobalThis.fetch = (url, options = {}) => String(url).startsWith('https://www.googleapis.com/') ? original(String(url).replace('https://www.googleapis.com', '${origin}'), { method: options.method, body: options.body, headers: { 'x-content-type': options.headers?.['Content-Type'] || '' }, signal: options.signal }) : original(url, options);\nchrome.identity.getAuthToken = async () => ({ token: 'fictional-private-token', grantedScopes: ['https://www.googleapis.com/auth/drive.appdata'] });\nchrome.identity.clearAllCachedAuthTokens = async () => {};\n`);
  await writeFile(join(output, 'background/serviceWorker.js'), `import ${JSON.stringify('./fictionalGoogle.js')};\n${worker}`);

  // With the shipped gate, every state-changing route refuses before any effect.
  const shipped = await device('shipped'); assert.equal((await shipped.send('INITIALIZE_VAULT', { passphrase: PASS })).ok, true); await shipped.page.locator('#connectGoogle:enabled').click(); await shipped.page.locator('#inspectGoogle').waitFor({ state: 'visible' });
  assert.equal(await shipped.page.locator('#driveVault').isVisible(), false);
  for (const [type, payload] of [['DRIVE_VAULT_CREATE', { passphrase: PASS, operationId: crypto.randomUUID() }], ['DRIVE_VAULT_FIND', {}], ['DRIVE_VAULT_RESUME', {}], ['DRIVE_PASSWORD_CHANGE', { passphrase: PASS, newPassphrase: NEXT, operationId: crypto.randomUUID() }]]) assert.match((await shipped.send(type, payload)).error, /not available in this version/);
  assert.equal(files.length, 0); await opened.pop().close();

  // From here on: a disposable copy with the gate opened, never the product.
  const runtime = join(output, 'src/sync/driveRuntime.js'); const source = await readFile(runtime, 'utf8'); assert.equal(source.split('export const reviewedForProduction = () => false;').length, 2);
  await writeFile(runtime, source.replace('export const reviewedForProduction = () => false;', 'export const reviewedForProduction = () => true;'));
  const a = await device('first'); await a.send('INITIALIZE_VAULT', { passphrase: PASS }); await a.add('shared'); await a.page.reload(); await a.page.locator('#connectGoogle:enabled').click();
  await a.start('driveCreate'); await a.fill({ passphrase: 'Wrong fictional master 1!' }); await a.submit(); await a.dialog.locator('#operationError').waitFor({ state: 'visible' }); await a.fill({ passphrase: PASS }); await a.submit(); await a.done(); await a.sent();
  await a.page.locator('#driveDevices li').waitFor();
  assert.equal(await a.page.locator('#driveMore summary').isVisible(), true, 'rare actions are grouped under More options'); assert.equal(await a.page.locator('#chromeSyncCard').isHidden(), true, 'Chrome Sync is hidden for a vault kept in Google Drive');
  // A saved edit is sent on its own, without waiting for the minute alarm, and the status line follows it.
  { const [{ id }] = (await a.send('LIST_CREDENTIALS')).entries; assert.equal((await a.send('UPDATE_CREDENTIAL', { id, updates: { notes: 'sent by itself' } })).ok, true); await a.page.waitForFunction(() => /All changes on this device have been sent/.test(document.getElementById('driveVaultStatus').textContent), null, { timeout: 20000 }); assert.equal((await a.send('DRIVE_VAULT_STATUS')).drive.pending, 0); }
  // Offline, the status line shows the wait.
  offline = true; { const [{ id }] = (await a.send('LIST_CREDENTIALS')).entries; const edit = await a.send('UPDATE_CREDENTIAL', { id, updates: { notes: 'status check' } }); assert.equal(edit.ok, true, edit.error); } await a.page.waitForFunction(() => /waiting to be sent/.test(document.getElementById('driveVaultStatus').textContent), null, { timeout: 15000 }); offline = false;
  await a.flush(); await a.page.waitForFunction(() => /All changes on this device have been sent/.test(document.getElementById('driveVaultStatus').textContent), null, { timeout: 30000 }); await a.capture('linked'); const securityCode = await a.page.locator('#driveSecurityCode').innerText();

  // Recovery kit: shown once, typed back, then active.
  await a.start('driveKit'); await a.fill({ passphrase: PASS }); await a.submit(); await a.dialog.locator('#operation-code').waitFor(); const kit = await a.dialog.locator('#operationSummary dd').innerText(); assert.match(kit, /^SPREC1:/); await a.capture('kit');
  const download = a.page.waitForEvent('download'); await a.dialog.getByRole('button', { name: 'Save as a file' }).click(); assert.ok((await readFile(await (await download).path(), 'utf8')).includes(kit)); assert.match((await download).suggestedFilename(), /^SecurePass-recovery-kit-\d{4}-\d{2}-\d{2}-\d{6}\.txt$/);
  await a.fill({ code: `${kit.slice(0, -1)}${kit.endsWith('0') ? '1' : '0'}`, saved: true }); await a.submit(); await a.dialog.locator('#operationError').waitFor({ state: 'visible' }); await a.fill({ code: kit }); await a.submit(); await a.done(); await a.sent(); await a.page.locator('#driveKitDisable').waitFor();

  // Second profile: compares the code, connects with the same password.
  const b = await device('second'); await b.page.locator('#connectGoogle:enabled').click(); await b.start('driveJoin'); await b.fill({ method: 'password' }); await b.submit(); await b.dialog.locator('#operation-confirmed').waitFor(); assert.ok((await b.dialog.locator('#operationSummary').innerText()).includes(securityCode)); await b.capture('connect');
  await b.fill({ passphrase: 'Wrong fictional master 1!', confirmed: true }); await b.submit(); await b.dialog.locator('#operationError').waitFor({ state: 'visible' }); assert.equal((await b.send('VAULT_STATUS')).status.initialized, false);
  await b.fill({ passphrase: PASS }); await b.submit(); await b.done(); assert.deepEqual(await b.names(), ['shared']); await b.add('from-second'); await b.flush();

  // The first device adopts the new device, then combines the new login.
  await a.add('from-first'); await a.start('driveCheck'); await a.fill({ passphrase: PASS }); await a.submit(); await a.done(); await a.merge(); assert.deepEqual(await a.names(), ['from-first', 'from-second', 'shared']); assert.equal(await a.page.locator('#driveDevices li').count(), 2); await a.flush();

  // Offline edits stay local. Changing the password everywhere reaches the other device.
  await b.page.locator('#driveCheck:visible').click(); await b.merge(); assert.deepEqual(await b.names(), ['from-first', 'from-second', 'shared']); await b.flush();
  // Two devices on the same line receive each other's edits without any click.
  { const [{ id }] = (await b.send('LIST_CREDENTIALS')).entries.filter(entry => entry.username === 'shared'); assert.equal((await b.send('UPDATE_CREDENTIAL', { id, updates: { notes: 'arrived by itself' } })).ok, true); await b.flush();
    const notes = async () => (await a.send('LIST_CREDENTIALS')).entries.find(entry => entry.username === 'shared').notes;
    for (let index = 0; index < 40 && await notes() !== 'arrived by itself'; index++) { await a.worker.evaluate(() => chrome.alarms.create('driveOutboxRetry', { when: Date.now() + 200, periodInMinutes: 1 })); await a.page.waitForTimeout(1500); }
    assert.equal(await notes(), 'arrived by itself'); }
  await a.page.evaluate(() => { location.hash = '#securitySection'; }); await a.page.locator('#changeMasterKeyBtn:enabled').click(); await a.page.locator('#drivePassword').waitFor({ state: 'visible' });
  await a.start('drivePassword'); await a.fill({ passphrase: PASS, next: NEXT, confirmation: 'different fictional value' }); await a.submit(); await a.dialog.locator('#operationError').waitFor({ state: 'visible' }); await a.fill({ passphrase: PASS, next: NEXT, confirmation: NEXT }); await a.submit(); await a.done(); await a.flush();
  offline = true; await b.add('offline'); await b.page.locator('#driveCheck:visible').click(); await b.page.locator('#driveVaultNotice:visible').waitFor({ timeout: 60000 }); assert.match(await b.page.locator('#driveVaultNotice').innerText(), /temporarily unavailable/); offline = false;
  await b.start('driveCheck'); await b.fill({ passphrase: NEXT }); await b.submit(); await b.done(); assert.deepEqual(await b.names(), ['from-first', 'from-second', 'offline', 'shared']); await b.flush();

  // Forgotten password on a locked device: the same printed code still works once.
  await a.more(); await a.page.locator('#driveCheck:visible').click(); await a.merge(); await a.flush(); await a.send('LOCK_VAULT'); await a.start('driveForgot'); await a.fill({ code: kit, next: LAST, confirmation: LAST }); await a.submit(); await a.done(); await a.flush();
  await a.send('LOCK_VAULT'); assert.equal((await a.send('UNLOCK_VAULT', { passphrase: NEXT })).ok, false); assert.equal((await a.send('UNLOCK_VAULT', { passphrase: LAST })).ok, true); assert.deepEqual(await a.names(), ['from-first', 'from-second', 'offline', 'shared']);

  // Removal, pausing, document ownership, and nothing readable at the provider.
  await a.page.reload(); await a.page.locator('#driveDevices button').click(); await a.dialog.waitFor({ state: 'visible' }); await a.fill({ passphrase: LAST }); await a.submit(); await a.done(); assert.equal(await a.page.locator('#driveDevices li').count(), 1); await a.sent();
  await b.start('driveCheck'); await b.fill({ passphrase: LAST }); await b.submit(); await b.dialog.locator('#operationError').waitFor({ state: 'visible' }); assert.match(await b.dialog.locator('#operationError').innerText(), /was removed/); await b.dialog.locator('#operationCancel').click(); assert.deepEqual(await b.names(), ['from-first', 'from-second', 'offline', 'shared']);
  await a.more(); await a.page.locator('#drivePause:visible').click(); await a.page.locator('#driveResume:visible').waitFor(); await a.add('paused'); const before = files.length; await a.page.locator('#driveResume:visible').click(); await a.page.locator('#drivePause:visible').waitFor(); await a.sent(); assert.ok(files.length > before);
  const check = await a.send('DRIVE_DEVICES_CHECK', { clientId: crypto.randomUUID() }); assert.match((await a.send('DRIVE_DEVICES_ADOPT', { clientId: crypto.randomUUID(), token: check.token, passphrase: LAST })).error, /expired/);
  const kept = files.length; await a.more(); await a.page.locator('#driveLeave:visible').click(); await a.dialog.waitFor({ state: 'visible' }); await a.fill({ passphrase: LAST }); await a.submit(); await a.done();
  assert.equal(files.length, kept); assert.match(await a.page.locator('#driveVaultStatus').innerText(), /only on this device/); assert.equal(await a.page.locator('#chromeSyncCard').isVisible(), true); await a.page.locator('#driveCreate:visible').waitFor(); assert.deepEqual(await a.names(), ['from-first', 'from-second', 'offline', 'paused', 'shared']);
  const remote = JSON.stringify(files); for (const secret of [PASS, NEXT, LAST, kit, kit.split(':')[3], 'Fictional shared', 'from-first', 'example.com', 'fictional-private-token']) assert.equal(remote.includes(secret), false, secret);
  assert.equal(JSON.stringify(await a.page.evaluate(() => chrome.storage.local.get(null))).includes('fictional-private-token'), false);
  assert.deepEqual(errors, []);
  console.log('Drive vault UI passed: closed shipped gate, setup, recovery kit, second profile, adoption, merge, edits that arrive by themselves, offline error, password change, locked recovery, device removal, pause/resume, leaving for another account, document ownership, 320/1200px light/dark, ciphertext-only provider. Emulated Google only.');
} catch (error) {
  for (const context of opened) for (const page of context.pages()) console.error(await page.evaluate(() => ({ status: document.querySelector('#driveVaultStatus')?.textContent, notice: document.querySelector('#driveVaultNotice')?.textContent, error: document.querySelector('#operationError')?.textContent, toast: document.querySelector('#toast')?.textContent, review: document.querySelector('#driveReviewMessage')?.textContent })).catch(() => null));
  console.error(errors); throw error;
} finally { for (const context of opened) await context.close().catch(() => {}); provider.close(); if (output?.startsWith(join(root, 'dist', 'SecurePass-google-'))) await rm(output, { recursive: true, force: true }); await rm(temporary, { recursive: true, force: true }); }
