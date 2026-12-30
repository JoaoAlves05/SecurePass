import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome } from './helpers/chrome.js';
installChrome();
const { authorizeMessage } = await import('../src/security/messages.js');
const { matchesOrigin, normalizeSite, senderOrigin } = await import('../src/security/origins.js');
const content = { id: chrome.runtime.id, tab: { id: 1 }, frameId: 0, documentId: 'doc', url: 'https://bank.example/login', origin: 'https://bank.example' };
test('content cannot list vault, unlock or forge biometric completion', () => {
  for (const type of ['LIST_CREDENTIALS', 'GET_CREDENTIAL', 'UNLOCK_VAULT', 'UNLOCK_AND_FILL', 'BIOMETRIC_AUTH_COMPLETE', 'STORE_CREDENTIAL', 'SAVE_SETTINGS']) assert.throws(() => authorizeMessage({ type }, content), /Forbidden/);
  assert.equal(authorizeMessage({ type: 'REQUEST_AUTOFILL' }, content), 'content');
});
test('content script is refused the unused site-credential listing and breach-check routes', () => {
  for (const type of ['LIST_SITE_CREDENTIALS', 'HIBP_CHECK']) assert.throws(() => authorizeMessage({ type }, content), /Forbidden/);
  const popup = { id: chrome.runtime.id, url: chrome.runtime.getURL('popup/popup.html'), tab: { id: 2 } };
  assert.equal(authorizeMessage({ type: 'HIBP_CHECK' }, popup), 'management');
});
test('extension management page in a tab is trusted but auth window has limited capabilities', () => {
  const sender = { id: chrome.runtime.id, url: chrome.runtime.getURL('popup/popup.html'), tab: { id: 2 } };
  assert.equal(authorizeMessage({ type: 'INITIALIZE_VAULT' }, sender), 'management');
  sender.url = chrome.runtime.getURL('auth/auth.html?requestId=example');
  assert.throws(() => authorizeMessage({ type: 'LIST_CREDENTIALS' }, sender), /Forbidden/);
});
test('origin matching never crosses scheme, port or subdomain', () => {
  assert.equal(normalizeSite('bank.example/path'), 'https://bank.example');
  for (const site of ['http://bank.example', 'https://sub.bank.example', 'https://bank.example:8443', 'https://other.example']) assert.equal(matchesOrigin(site, 'https://bank.example'), false);
  assert.throws(() => normalizeSite('javascript:alert(1)')); assert.throws(() => normalizeSite('https://user:pass@bank.example'));
});
test('malformed envelopes and unbound documents are rejected', () => {
  assert.throws(() => authorizeMessage(null, content)); assert.throws(() => authorizeMessage({ type: 'REQUEST_AUTOFILL' }, { ...content, documentId: undefined }));
});
test('sender origin ignores long paths and queries but rejects unsafe origins', () => {
  const longPage = { ...content, url: `https://bank.example/${'x'.repeat(300)}?return=${'y'.repeat(300)}` };
  assert.equal(senderOrigin(longPage), 'https://bank.example');
  assert.throws(() => senderOrigin({ ...content, url: 'javascript:alert(1)' }), /Only HTTP and HTTPS/);
  assert.throws(() => senderOrigin({ ...content, url: 'https://user:pass@bank.example/login' }), /Only HTTP and HTTPS/);
  assert.throws(() => senderOrigin({ ...content, url: 'https://bank.example/login', origin: 'https://other.example' }), /mismatched/);
});

test('SC56: new backup/cache/recovery management handlers remain forbidden to content and auth contexts', () => {
  const content = { id: chrome.runtime.id, url: 'https://example.com/', origin: 'https://example.com', tab: { id: 1 }, frameId: 0, documentId: 'document' };
  const auth = { id: chrome.runtime.id, url: chrome.runtime.getURL('auth/auth.html'), tab: { id: 2 } };
  for (const type of ['PREVIEW_BACKUP', 'COMMIT_BACKUP', 'EXPORT_RECOVERY_SNAPSHOT', 'RECOVERY_ARCHIVE_STATUS', 'HIBP_CACHE_STATUS', 'HIBP_CLEAR_CACHE', 'WIPE_DEVICE', 'SYNC_SETUP_CHECK', 'OPEN_CHROME_SYNC_SETTINGS', 'SYNC_PREVIEW', 'SYNC_COMMIT_REVIEW', 'SYNC_DEVICE_TEST_START', 'SYNC_DEVICE_TEST_INSPECT', 'SYNC_DEVICE_TEST_CONFIRM', 'SYNC_DEVICE_TEST_STATUS']) {
    assert.throws(() => authorizeMessage({ type }, content), /Forbidden/);
    assert.throws(() => authorizeMessage({ type }, auth), /Forbidden/);
  }
  assert.equal(authorizeMessage({ type: 'COMMIT_BACKUP' }, { id: chrome.runtime.id, url: chrome.runtime.getURL('popup/popup.html?manage=1') }), 'management');
});

test('Google account routes are exclusive to management, including selector frames', () => {
  for (const type of ['GOOGLE_CONNECT', 'GOOGLE_DISCONNECT', 'GOOGLE_INSPECT', 'GOOGLE_CONNECTION_STATUS']) {
    assert.throws(() => authorizeMessage({ type }, content), /Forbidden/);
    for (const path of ['auth/auth.html', 'selector/selector.html']) assert.throws(() => authorizeMessage({ type }, { id: chrome.runtime.id, url: chrome.runtime.getURL(path) }), /Forbidden/);
    assert.equal(authorizeMessage({ type }, { id: chrome.runtime.id, url: chrome.runtime.getURL('popup/popup.html') }), 'management');
  }
});
test('every Drive route, including vault, device, password and kit management, is exclusive to the management page', async () => {
  const { driveHandlers } = await import('../src/messageHandlers/driveHandlers.js'); const types = [...driveHandlers.keys()].filter(type => type.startsWith('DRIVE_'));
  assert.ok(types.length >= 24 && types.includes('DRIVE_VAULT_LEAVE') && types.includes('DRIVE_KIT_ACTIVATE'));
  for (const type of types) {
    assert.throws(() => authorizeMessage({ type }, content), /Forbidden/, type);
    for (const path of ['auth/auth.html', 'selector/selector.html']) assert.throws(() => authorizeMessage({ type }, { id: chrome.runtime.id, url: chrome.runtime.getURL(path) }), /Forbidden/, type);
    assert.equal(authorizeMessage({ type }, { id: chrome.runtime.id, url: chrome.runtime.getURL('popup/popup.html?manage=1') }), 'management', type);
  }
});
test('a pasted recovery code tolerates its label and line breaks and never keeps extra text', async () => {
  const { kit } = await import('../src/messageHandlers/driveHandlers.js');
  const code = `SPREC1:${'a'.repeat(8)}-aaaa-aaaa-aaaa-${'a'.repeat(12)}:${'b'.repeat(8)}-bbbb-bbbb-bbbb-${'b'.repeat(12)}:${'c'.repeat(43)}:${'d'.repeat(16)}`;
  for (const pasted of [code, `  ${code}\n`, `Recovery code\n${code}`, `${code.slice(0, 30)}\n${code.slice(30)}`, `${code.slice(0, 50)} ${code.slice(50)}`, `${code}\r\n`]) assert.equal(kit(pasted), code);
  assert.equal(kit(`${code}:extra`), code, 'trailing text is dropped, never kept'); assert.equal(kit('not a code'), 'notacode'); assert.notEqual(kit(code.replace('SPREC1', 'SPREC2')), code);
});
