// The History screen: deleted and changed accounts, and restoring one of them.
// The list never receives a password or notes; restoring happens in the background.
import { state } from '../state.js';
import { checked, runManagement } from './management.js';
import { requestOperation } from './operationDialog.js';
import { ensureVaultAccessible } from './vault.js';
import { showToast } from './toast.js';
import { reportHistoryWarning } from './historyWarning.js';
import { HISTORY_UNREADABLE } from '../../src/historyWarnings.js';

const $ = id => document.getElementById(id);
const PAGE = 50;
const NAMES = { site: 'website', username: 'username', password: 'password', notes: 'notes' };
const EMPTY = 'Nothing here yet. Accounts you change or delete will appear here.';
let sequence = 0;
let rows = [];
let limit = PAGE;
let account = null;
let listPosition = 0;
let scheduled = 0;

function when(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'an unknown date';
  const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return `today ${time}`;
  const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' }).format(date);
  return `${day} ${time}`;
}
const scroller = () => document.querySelector('.settings-scroll-container');
const title = item => `${item.site} · ${item.username || 'No username'}`;
const sentence = text => text.charAt(0).toUpperCase() + text.slice(1);
const changed = fields => fields.length ? `${sentence(fields.map(field => NAMES[field]).join(', '))} changed` : 'Changed';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(label, kind, action, data, description) {
  const node = element('button', `${kind} compact-btn`, label);
  node.type = 'button'; node.dataset.historyAction = action; Object.assign(node.dataset, data);
  node.setAttribute('aria-label', description);
  return node;
}

function renderRows() {
  const term = $('historySearch').value.trim().toLowerCase();
  const found = rows.filter(row => !term || `${row.site}\n${row.username}`.toLowerCase().includes(term));
  const list = $('historyList'); list.replaceChildren();
  for (const row of found.slice(0, limit)) {
    const item = element('article', 'history-item card');
    const summary = `${row.deleted ? 'Deleted' : changed(row.fields)} · ${when(row.at)}`;
    item.append(element('h5', '', title(row)), element('p', 'row-sub', summary));
    const actions = element('div', 'history-actions');
    actions.append(button('Restore', 'primary', 'restore', { accountId: row.accountId, versionId: row.latestVersionId }, `Restore ${title(row)}`));
    if (row.versions > 1) actions.append(button(`${row.versions - 1} earlier ›`, 'secondary', 'versions', { accountId: row.accountId }, `Earlier versions of ${title(row)}`));
    item.append(actions); list.append(item);
  }
  $('historyNoMatch').hidden = Boolean(found.length) || !rows.length;
  $('historyMore').hidden = found.length <= limit;
}

function closeAccount() {
  account = null;
  delete $('backupsSection').dataset.historyAccount;
  $('historyAccount').hidden = true;
  $('historyVersions').replaceChildren();
  $('historyAccountTitle').textContent = $('historyAccountState').textContent = '';
}

// The list comes back as it was left, with the focus on the account that was open.
function backToList() {
  const accountId = account;
  closeAccount();
  scroller().scrollTop = listPosition;
  const opener = accountId && $('historyList').querySelector(`[data-history-action="versions"][data-account-id="${CSS.escape(accountId)}"]`);
  (opener || $('historyHeading')).focus({ preventScroll: true });
}

// Removes every account name from the screen, and makes any answer still on its way stale.
function clear(message) {
  sequence++;
  rows = []; limit = PAGE;
  closeAccount();
  $('historySearch').value = '';
  renderRows();
  $('historyTools').hidden = true;
  $('historyStatus').textContent = message;
}

const visible = () => !$('backupsSection').hidden && $('settingsPanel').getAttribute('aria-hidden') === 'false';

async function refresh() {
  if (!visible()) return;
  if (!state.vaultUnlocked) {
    clear(state.vaultInitialized ? 'Unlock your vault to see History.' : EMPTY);
    $('historyUnlock').hidden = !state.vaultInitialized;
    return;
  }
  $('historyUnlock').hidden = true;
  const request = ++sequence;
  try {
    const answer = await checked('HISTORY_LIST');
    if (request !== sequence) return;
    if (answer.unreadable) return clear(HISTORY_UNREADABLE);
    rows = answer.rows;
    $('historyTools').hidden = !rows.length;
    $('historyStatus').textContent = !rows.length ? EMPTY
      : answer.startsAt ? `History is full, so the oldest versions are removed first. History starts on ${when(answer.startsAt)}.` : '';
    renderRows();
    if (account) await showAccount(account, { focus: false });
  } catch (error) { if (request === sequence) clear(`Could not read History: ${error.message}`); }
}
function schedule() {
  if (!scheduled) scheduled = setTimeout(() => { scheduled = 0; refresh(); }, 30);
}

async function versionsOf(accountId) {
  const detail = await checked('HISTORY_VERSIONS', { accountId });
  if (detail.unreadable) throw new Error(HISTORY_UNREADABLE);
  return detail;
}

async function showAccount(accountId, { focus = true } = {}) {
  const request = sequence;
  const detail = await versionsOf(accountId);
  if (request !== sequence) return;
  if (!detail.versions.length) return account ? backToList() : undefined;
  // Read before the list is hidden. A refresh of the account already open keeps the first reading.
  if (!account) listPosition = scroller().scrollTop;
  account = accountId;
  $('backupsSection').dataset.historyAccount = 'true';
  $('historyAccount').hidden = false;
  $('historyAccountTitle').textContent = title(detail);
  $('historyAccountState').textContent = detail.deleted ? 'Deleted' : 'Current';
  const list = $('historyVersions'); list.replaceChildren();
  for (const version of detail.versions) {
    const item = element('article', 'history-item card');
    item.append(element('h5', '', sentence(when(version.at))), element('p', 'row-sub', version.fields.length || !detail.deleted ? changed(version.fields) : 'Deleted'));
    const actions = element('div', 'history-actions');
    actions.append(button('Restore this version', 'primary', 'restore', { accountId, versionId: version.versionId }, `Restore the version of ${when(version.at)}`));
    item.append(actions); list.append(item);
  }
  if (focus) {
    scroller().scrollTop = 0;
    $('historyAccountTitle').focus({ preventScroll: true });
  }
}

async function restore(accountId, versionId) {
  if (!await ensureVaultAccessible('Unlock your vault to restore from History.')) return;
  const detail = await versionsOf(accountId);
  const version = detail.versions.find(item => item.versionId === versionId);
  if (!version) throw new Error('This version is no longer in History.');
  const what = version.differs.map(field => NAMES[field]);
  const goes = what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what.at(-1)} go` : what[0] === 'notes' ? 'notes go' : `${what[0]} goes`;
  const description = detail.deleted
    ? `The account comes back with the version of ${when(version.at)}. No other account changes.`
    : `Only this account changes: ${goes} back to the version of ${when(version.at)}. The current version is kept in History.`;
  const result = await requestOperation({
    title: `Restore ${title(detail)}?`, description, cancelOnLock: true,
    details: [{ label: 'Website', value: version.site }, { label: 'Username', value: version.username || 'No username' }],
    notice: version.duplicate ? { title: 'This makes a duplicate', text: 'Another account already has this website and username. It stays as it is.' } : undefined,
    confirmLabel: version.duplicate ? 'Restore anyway' : 'Restore', busyLabel: 'Restoring…',
    submit: () => checked('HISTORY_RESTORE', { accountId, versionId, expectedRevision: detail.revision, allowDuplicate: version.duplicate })
  });
  if (result && !await reportHistoryWarning(result)) showToast(result.unchanged ? 'This account already matches that version.' : 'Account restored.', 'success');
}

export function attachHistoryListeners() {
  document.addEventListener('settings-section-changed', event => { if (event.detail.id === 'backupsSection') schedule(); });
  for (const event of ['management-refresh', 'vault-ui-state']) document.addEventListener(event, schedule);
  document.addEventListener('vault-ui-locked', () => clear('Unlock your vault to see History.'));
  $('historySearch').addEventListener('input', () => { limit = PAGE; renderRows(); });
  $('historyMore').addEventListener('click', () => {
    const shown = limit; limit += PAGE; renderRows();
    $('historyList').querySelectorAll('[data-history-action="restore"]')[shown]?.focus();
  });
  $('historyUnlock').addEventListener('click', () => runManagement(() => ensureVaultAccessible('Unlock your vault to see History.')));
  $('historyBack').addEventListener('click', backToList);
  for (const id of ['historyList', 'historyVersions']) $(id).addEventListener('click', event => {
    const target = event.target.closest('button[data-history-action]');
    if (!target) return;
    const { historyAction, accountId, versionId } = target.dataset;
    runManagement(() => historyAction === 'versions' ? showAccount(accountId) : restore(accountId, versionId));
  });
}
