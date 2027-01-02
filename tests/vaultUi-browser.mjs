import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { SCREENSHOT_ROOT } from './helpers/screenshots.js';
const captures = join(SCREENSHOT_ROOT, 'vault-ui');
const root = fileURLToPath(new URL('../', import.meta.url));
const profile = await mkdtemp(`${tmpdir()}/securepass-vault-ui-`);
const PASS = 'Fictional vault interface master 123!';
let context;
async function send(page, type, data = {}) {
  const result = await page.evaluate(({ type, data }) => chrome.runtime.sendMessage({ type, ...data }), { type, data });
  assert.equal(result.ok, true, `${type}: ${result.error}`); return result;
}
try {
  await mkdir(captures, { recursive: true });
  context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--no-sandbox'] });
  let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent('serviceworker');
  const page = await context.newPage(); const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`chrome-extension://${worker.url().split('/')[2]}/popup/popup.html`);
  await send(page, 'INITIALIZE_VAULT', { passphrase: PASS });
  for (const [site, username, notes] of [['https://alpha.example', 'first-user', ''], ['https://beta.example', 'Second-User', ''], ['https://gamma.example', 'third', 'recovery codes in the drawer']]) {
    await send(page, 'STORE_CREDENTIAL', { entry: { site, username, notes, password: 'Fictional listed secret 1!' } });
  }
  await page.reload();
  await page.locator('#tab-vault').click();
  const items = page.locator('.vault-item');
  const empty = page.locator('#vaultEmpty');
  const noMatch = async () => {
    await empty.waitFor({ state: 'visible' });
    assert.equal(await empty.textContent(), 'No saved accounts match your search.');
  };
  const shows = async (count, text) => {
    await page.waitForFunction(count => document.querySelectorAll('.vault-item').length === count, count);
    if (text) assert.match(await items.first().textContent(), text);
  };
  await shows(3);
  await page.locator('#searchToggle').click();
  const search = page.locator('#vaultSearch');
  await search.fill('BETA'); await shows(1, /beta\.example/);
  await search.fill('second-user'); await shows(1, /Second-User/);
  await search.fill('drawer'); await shows(1, /gamma\.example/);
  await search.fill('Fictional listed secret'); await page.locator('#vaultList').waitFor({ state: 'hidden' });
  await search.fill('nothing matches this'); await page.locator('#vaultList').waitFor({ state: 'hidden' });
  await noMatch();
  await search.fill(''); await shows(3);
  await empty.waitFor({ state: 'hidden' });
  await search.fill('alpha'); await shows(1);
  await page.locator('#searchToggle').click(); await shows(3);
  assert.equal(await search.inputValue(), '');

  await send(page, 'CLEAR_VAULT_ENTRIES', { passphrase: PASS, expectedRevision: (await send(page, 'VAULT_STATUS')).status.revision });
  await page.reload();
  await page.locator('#tab-vault').click();
  await empty.waitFor({ state: 'visible' });
  assert.equal(await empty.textContent(), 'No credentials saved yet.');
  await page.locator('#searchToggle').click();
  await search.fill('anything');
  assert.equal(await empty.textContent(), 'No credentials saved yet.', 'an empty vault is still empty while searching');

  // The tab indicator stays on its tab when the width changes after the tab was chosen.
  const nav = () => page.evaluate(() => {
    const indicator = document.querySelector('#navIndicator').getBoundingClientRect();
    const tab = document.querySelector('.nav-item.active').getBoundingClientRect();
    return { width: document.querySelector('.main-nav').getBoundingClientRect().width, offLeft: indicator.left - tab.left, offRight: indicator.right - tab.right };
  });
  const aligned = async label => {
    // The indicator slides for half a second before it comes to rest.
    await page.evaluate(() => Promise.all(document.querySelector('#navIndicator').getAnimations().map(animation => animation.finished)));
    const { offLeft, offRight } = await nav();
    assert.ok(Math.abs(offLeft) <= 1 && Math.abs(offRight) <= 1, `${label}: the indicator is off its tab by ${offLeft.toFixed(1)} and ${offRight.toFixed(1)} px`);
  };
  const widths = [360, 420, 640, 900];
  for (const name of ['generator', 'tester', 'vault']) {
    await page.setViewportSize({ width: widths[0], height: 600 });
    await page.locator(`#tab-${name}`).click();
    for (const width of widths) {
      await page.setViewportSize({ width, height: 600 });
      await aligned(`${name} tab at ${width}px`);
    }
  }
  const wide = (await nav()).width;
  await page.setViewportSize({ width: widths[0], height: 600 });
  assert.ok((await nav()).width < wide, 'the navigation really changed width');
  await page.locator('#lockVault').click();
  await page.locator('#vaultLocked').waitFor({ state: 'visible' });
  await page.setViewportSize({ width: widths[2], height: 600 });
  await aligned('locked');
  await page.locator('#vaultPassphrase').fill(PASS);
  await page.locator('#vaultPassphrase').press('Enter');
  await page.locator('#vaultUnlocked').waitFor({ state: 'visible' });
  await page.setViewportSize({ width: widths[1], height: 600 });
  await aligned('unlocked again');
  await page.screenshot({ path: `${captures}/tab-indicator.png`, animations: 'disabled' });

  await page.locator('#tab-tester').click();
  const input = page.locator('#passwordInput');
  const rating = () => page.evaluate(() => ({ verdict: document.querySelector('#strengthVerdict').textContent, width: parseFloat(document.querySelector('#strengthBar').style.width) }));
  // The estimate arrives from a worker after a pause in typing.
  const rated = async value => {
    await input.fill(value);
    await page.waitForFunction(() => document.querySelector('#strengthDetail').textContent.includes('time to crack'));
    return rating();
  };
  const weak = await rated('short'); assert.equal(weak.verdict, 'Weak');
  assert.match(await page.locator('#strengthDetail').textContent(), /less than a second$/);
  await input.fill('');
  const excellent = await rated('kW7!pZ2#mQ9$vB4&nH6*jL8?'); assert.equal(excellent.verdict, 'Excellent');
  assert.match(await page.locator('#strengthDetail').textContent(), /over 1,000 years$/);
  assert.ok(excellent.width > weak.width);
  assert.deepEqual(errors, []);
  console.log('Vault interface passed: search by site, username and notes (never by password), reset on close, and the strength meter rating and bar.');
} finally { await context?.close(); await rm(profile, { recursive: true, force: true }); }

// The master password screens share this area and command.
await import('./strength-browser.mjs');
