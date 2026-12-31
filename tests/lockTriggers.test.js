import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
installChrome();

// The service worker registers its own listeners; keep them so the test can fire the browser events.
const listeners = {};
const capture = name => ({ addListener: listener => { listeners[name] = listener; } });
let openWindows = [];
chrome.runtime.onMessage = capture('message');
chrome.alarms.onAlarm = capture('alarm');
chrome.idle.onStateChanged = capture('idle');
chrome.tabs = { onRemoved: capture('tabRemoved'), query: async () => [], sendMessage: async () => ({}) };
chrome.windows = { onRemoved: capture('windowRemoved'), getAll: async () => openWindows };
chrome.action = { setBadgeText: async () => {} };

await import('../background/serviceWorker.js');
const vault = await import('../src/cryptoVault.js');
const PASS = 'Fictional lock trigger master 123!';

beforeEach(async () => { await vault.lockVault(); resetStorage(); openWindows = []; await vault.initializeVault(PASS); });

const settle = async () => { for (let index = 0; index < 50; index++) await new Promise(resolve => setImmediate(resolve)); };
const unlocked = async () => (await vault.vaultStatus()).unlocked;

test('a simulated operating system lock removes the session key', async () => {
  assert.equal(await unlocked(), true);
  listeners.idle('locked');
  await settle();
  assert.equal(await unlocked(), false);
  assert.equal(areas.session.vaultSessionV2, undefined);
});

test('inactivity states that are not a lock leave the vault open', async () => {
  for (const state of ['idle', 'active']) listeners.idle(state);
  await settle();
  assert.equal(await unlocked(), true);
});

test('closing the last browser window locks the vault', async () => {
  await listeners.windowRemoved(1);
  await settle();
  assert.equal(await unlocked(), false);
  assert.equal(areas.session.vaultSessionV2, undefined);
});

test('closing one window while another stays open does not lock', async () => {
  openWindows = [{ id: 2 }];
  await listeners.windowRemoved(1);
  await settle();
  assert.equal(await unlocked(), true);
});
