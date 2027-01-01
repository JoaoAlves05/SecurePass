import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { screenshotPath } from './helpers/screenshots.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const profile = await mkdtemp(`${tmpdir()}/securepass-recovery-ui-`);
const captures = screenshotPath('recovery-ui');
const password = 'Disposable recovery design master 123!';
let context;
const errors = [];
async function send(page, type, data = {}) {
  const response = await page.evaluate(({ type, data }) => chrome.runtime.sendMessage({ type, ...data }), { type, data });
  assert.equal(response.ok, true, response.error); return response;
}
async function expireAuthentication(page) {
  await page.evaluate(async () => {
    const { vaultSessionV2 } = await chrome.storage.session.get('vaultSessionV2');
    // Well past the five minutes: the wall clock of a virtual machine can step back a couple of seconds.
    await chrome.storage.session.set({ vaultSessionV2: { ...vaultSessionV2, authenticatedAt: Date.now() - 6 * 60000 } });
  });
}
// An unlock that just happened, moved a little into the past so a clock stepping back cannot put it in the future.
async function settleAuthentication(page) {
  const age = await page.evaluate(async () => {
    const { vaultSessionV2 } = await chrome.storage.session.get('vaultSessionV2');
    const age = Date.now() - vaultSessionV2.authenticatedAt;
    await chrome.storage.session.set({ vaultSessionV2: { ...vaultSessionV2, authenticatedAt: Date.now() - 10000 } });
    return age;
  });
  assert.ok(Math.abs(age) < 60000, `the unlock recorded when it happened (${age} ms ago)`);
}
async function idle(page) {
  await page.waitForFunction(() => !document.querySelector('#managementActivity').textContent && !document.querySelector('#operationDialog').open);
}
async function fit(page, selector) {
  const bounds = await page.locator(selector).evaluate(element => {
    const box = element.getBoundingClientRect();
    return { x: box.x, y: box.y, right: box.right, bottom: box.bottom, width: innerWidth, height: innerHeight, overflow: element.scrollWidth > element.clientWidth };
  });
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= bounds.width && bounds.bottom <= bounds.height && !bounds.overflow, JSON.stringify(bounds));
}
async function authRow(page, inputId, buttonId, enabled) {
  await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))));
  const layout = await page.locator(`#${inputId}`).evaluate((input, buttonId) => {
    const row = input.closest('.auth-method-row').getBoundingClientRect();
    const field = input.closest('.input-wrapper').getBoundingClientRect();
    const button = document.getElementById(buttonId).getBoundingClientRect();
    return { rowWidth: row.width, fieldWidth: field.width, fieldHeight: field.height, gap: button.x - field.right, top: button.y - field.y, width: button.width, height: button.height, inputWidth: input.getBoundingClientRect().width };
  }, buttonId);
  assert.ok(layout.inputWidth >= 100, 'Password remains usable on narrow screens');
  if (enabled) {
    assert.equal(layout.width, 40); assert.equal(layout.height, 40);
    assert.equal(layout.fieldHeight, 40); assert.equal(layout.top, 0); assert.equal(layout.gap, 8);
  } else assert.equal(layout.fieldWidth, layout.rowWidth, 'Password fills the row without biometrics');
}
async function capture(page, name) {
  await page.screenshot({ path: `${captures}/${name}.png`, animations: 'disabled' });
}
try {
  await mkdir(captures, { recursive: true });
  context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--no-sandbox'] });
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent('serviceworker');
  const base = `chrome-extension://${worker.url().split('/')[2]}/popup/popup.html`;
  const page = await context.newPage();
  await page.goto(`${base}?manage=1#backupsSection`);
  await send(page, 'INITIALIZE_VAULT', { passphrase: password });
  await send(page, 'STORE_CREDENTIAL', { entry: { id: 'mail', site: 'https://mail.example', username: 'alex@example.com', password: 'Fictional saved password' } });
  await send(page, 'CLEAR_VAULT_ENTRIES', { passphrase: password });
  await send(page, 'LOCK_VAULT'); await page.reload();
  for (const [mode, width, height, theme] of [['popup', 320, 480, 'light'], ['popup', 400, 600, 'dark'], ['tab', 1280, 800, 'light']]) {
    await page.setViewportSize({ width, height }); await page.emulateMedia({ colorScheme: theme });
    await page.goto(`${base}${mode === 'tab' ? '?manage=1' : ''}#backupsSection`);
    await page.reload();
    if (mode === 'popup') await page.locator('#openSettings').click();
    await page.locator('#historyUnlock').click();
    await page.locator('#unlockSetupModal').waitFor({ state: 'visible' });
    await fit(page, '#unlockSetupModal');
    assert.ok((await page.locator('#unlockSetupModal').boundingBox()).height < 280, 'Unlock stays compact');
    assert.equal(await page.locator('#modalBackdrop').evaluate(node => node.classList.contains('unlock-backdrop')), true);
    await authRow(page, 'unlockSetupPassword', 'unlockWithBiometric', false);
    await capture(page, `unlock-${mode}-${theme}`);
    await page.locator('#unlockSetupPassword').fill('Wrong disposable password');
    await page.locator('#unlockSetupForm [type="submit"]').click();
    await page.locator('#unlockSetupError').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#unlockSetupPassword').inputValue(), '');
    assert.equal(await page.locator('#unlockSetupPassword').getAttribute('aria-invalid'), 'true');
    await fit(page, '#unlockSetupModal');
    assert.ok((await page.locator('#unlockSetupModal').boundingBox()).height < 280, 'Unlock stays compact');
    await capture(page, `unlock-error-${mode}-${theme}`);
    await page.keyboard.press('Escape');
    await page.locator('#unlockSetupModal').waitFor({ state: 'hidden' });
    await idle(page);
    await page.locator('#historyUnlock').click();
    await page.locator('#unlockSetupPassword').fill(password);
    await page.locator('#unlockSetupForm [type="submit"]').click();
    await page.locator('#lastChangeUndo').waitFor({ state: 'visible' });
    await idle(page);
    await settleAuthentication(page);
    await page.locator('#lastChangeUndo').click();
    await page.locator('#operationDialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#operationDialog input').count(), 0, 'A recent unlock needs no second check');
    await fit(page, '#operationDialog'); await capture(page, `undo-${mode}-${theme}`);
    await page.locator('#operationCancel').click();
    await idle(page);
    if (width === 320) {
      // Inactivity and recent authentication are separate. Expiry also applies after opening the confirmation.
      await page.locator('#lastChangeUndo').click();
      await page.locator('#operationDialog').waitFor({ state: 'visible' });
      await expireAuthentication(page);
      await page.locator('#operationConfirm').click();
      await page.locator('#unlockSetupModal').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#unlockSetupTitle').textContent(), 'Confirm identity');
      assert.equal(await page.locator('#unlockWithBiometric').isVisible(), false);
      assert.equal((await page.locator('#unlockSetupLead').textContent()).includes('biometric'), false);
      assert.deepEqual((await send(page, 'LIST_CREDENTIALS')).entries, []);
      await fit(page, '#unlockSetupModal'); await capture(page, 'undo-identity-password');
      await page.locator('#unlockSetupPassword').fill('Wrong disposable password');
      await page.locator('#unlockSetupForm [type="submit"]').click();
      await page.locator('#unlockSetupError').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#unlockSetupPassword').inputValue(), '');
      assert.ok((await page.locator('#unlockSetupModal').boundingBox()).height < 280);
      await capture(page, 'undo-identity-error');
      await page.keyboard.press('Escape'); await idle(page);
      assert.deepEqual((await send(page, 'LIST_CREDENTIALS')).entries, []);
      await page.locator('#lastChangeUndo').click();
      await page.locator('#unlockSetupModal').waitFor({ state: 'visible' });
      await page.locator('#unlockSetupPassword').fill(password);
      await page.locator('#unlockSetupForm [type="submit"]').click();
      await page.locator('#operationDialog').waitFor({ state: 'visible' });
      assert.deepEqual((await send(page, 'LIST_CREDENTIALS')).entries, [], 'Authentication alone never undoes');
      await page.locator('#operationCancel').click(); await idle(page);
    }
    await send(page, 'LOCK_VAULT');
  }
  // A pending WebAuthn prompt can be cancelled without resuming recovery.
  await send(page, 'UNLOCK_VAULT', { passphrase: password });
  const webauthn = await context.newCDPSession(page);
  await webauthn.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await webauthn.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true } });
  await page.bringToFront();
  await page.evaluate(async password => { const { enrollBiometric } = await import('../src/biometric/client.js'); await enrollBiometric(password); }, password);
  await send(page, 'LOCK_VAULT');
  await page.setViewportSize({ width: 320, height: 480 }); await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${base}?manage=1#backupsSection`); await page.reload();
  await page.locator('#historyUnlock').click();
  await page.locator('#unlockWithBiometric').waitFor({ state: 'visible' });
  await fit(page, '#unlockSetupModal');
  assert.ok((await page.locator('#unlockSetupModal').boundingBox()).height < 280);
  assert.equal(await page.locator('#unlockWithBiometric svg').count(), 1);
  assert.equal(await page.locator('#unlockWithBiometric').getAttribute('aria-label'), 'Use biometric unlock');
  await authRow(page, 'unlockSetupPassword', 'unlockWithBiometric', true);
  assert.equal(await page.locator('.unlock-actions #unlockWithBiometric').count(), 0);
  await capture(page, 'unlock-biometric-dark');
  await webauthn.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: false });
  await page.locator('#unlockWithBiometric').click();
  await page.waitForFunction(() => document.querySelector('#unlockSetupModal').dataset.busy === 'biometric');
  assert.equal(await page.locator('#unlockWithBiometric svg').count(), 1, 'Fingerprint survives pending state');
  await page.locator('#unlockSetupModal [data-close]').click();
  await page.locator('#unlockSetupModal').waitFor({ state: 'hidden' });
  await idle(page);
  assert.equal((await send(page, 'VAULT_STATUS')).status.unlocked, false);
  assert.equal(await page.locator('#lastChange').isVisible(), false);
  await webauthn.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: true });
  await page.locator('#historyUnlock').click();
  await page.locator('#unlockWithBiometric').click();
  await page.locator('#lastChangeUndo').waitFor({ state: 'visible' });
  await idle(page);
  await expireAuthentication(page);
  await page.locator('#lastChangeUndo').click();
  await page.locator('#unlockSetupModal').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#unlockSetupTitle').textContent(), 'Confirm identity');
  assert.equal(await page.locator('#unlockWithBiometric').getAttribute('aria-label'), 'Confirm with biometrics');
  await authRow(page, 'unlockSetupPassword', 'unlockWithBiometric', true);
  await fit(page, '#unlockSetupModal'); await capture(page, 'undo-identity-biometric');
  await webauthn.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: false });
  await page.locator('#unlockWithBiometric').click();
  await page.waitForFunction(() => document.querySelector('#unlockSetupModal').dataset.busy === 'biometric');
  await page.locator('#unlockSetupModal [data-close]').click(); await idle(page);
  assert.deepEqual((await send(page, 'LIST_CREDENTIALS')).entries, [], 'Cancelled biometric confirmation never undoes');
  await webauthn.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled: true });
  await page.locator('#lastChangeUndo').click();
  await page.locator('#unlockSetupModal').waitFor({ state: 'visible' });
  await page.locator('#unlockWithBiometric').click();
  await page.locator('#operationDialog').waitFor({ state: 'visible' });
  assert.deepEqual((await send(page, 'LIST_CREDENTIALS')).entries, []);
  assert.equal(await page.locator('#operationDialog input').count(), 0);
  await page.locator('#operationConfirm').click();
  await idle(page);
  assert.equal((await send(page, 'LIST_CREDENTIALS')).entries[0].id, 'mail');
  assert.equal((await send(page, 'BIOMETRIC_STATUS')).enabled, true);
  const vaultPage = await context.newPage(); await vaultPage.setViewportSize({ width: 320, height: 480 });
  await vaultPage.emulateMedia({ colorScheme: 'dark' }); await send(page, 'LOCK_VAULT');
  await vaultPage.goto(base); await vaultPage.locator('[data-view="vault"]').click();
  await vaultPage.locator('#biometricUnlockBtn').waitFor({ state: 'visible' });
  await authRow(vaultPage, 'vaultPassphrase', 'biometricUnlockBtn', true);
  await capture(vaultPage, 'vault-unlock-biometric-dark');
  await vaultPage.close();
  await page.goto(`${base}?manage=1#securitySection`);
  await page.locator('#changeMasterKeyBtn').click();
  await page.locator('#masterUseBiometric').waitFor({ state: 'visible' });
  await authRow(page, 'currentMaster', 'masterUseBiometric', true);
  assert.equal(await page.locator('#masterUseBiometric').innerText(), '');
  await capture(page, 'master-identity-biometric-dark');
  await page.locator('#masterIdentityForm [data-cancel-master]').click();
  await webauthn.detach();
  assert.deepEqual(errors, []);
  console.log('Recovery surfaces passed: recent-authentication expiry, password/virtual-PRF reauthentication and cancellation, explicit undo confirmation, cleared secrets and compact popup/tab light/dark layouts.');
} finally { await context?.close(); await rm(profile, { recursive: true, force: true }); }
