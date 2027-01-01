// The History screen: deleted and changed accounts, their earlier versions and restoring them.
// The list and the versions never carry a password or notes. One value at a time is asked for when
// it is to be shown, and copying happens in the background.
import { state, ICONS } from '../state.js';
import { sendMessage } from './messaging.js';
import { resetInactivityTimer } from './vaultSession.js';
import { checked, runManagement } from './management.js';
import { requestOperation } from './operationDialog.js';
import { ensureVaultAccessible } from './vault.js';
import { requestVaultUnlock } from './vaultUnlock.js';
import { showToast } from './toast.js';
import { reportHistoryWarning } from './historyWarning.js';
import { HISTORY_UNREADABLE } from '../../src/historyWarnings.js';

const $ = id => document.getElementById(id);
const PAGE = 50;
const NAMES = { site: 'website', username: 'username', password: 'password', notes: 'notes' };
const FIELDS = ['site', 'username', 'password', 'notes'];
const SECRET = ['password', 'notes'];
const DOTS = '••••••••';
const REVEAL_MS = 15000;
const EMPTY = 'Nothing here yet. Accounts you change or delete will appear here.';
let sequence = 0;
let rows = [];
let limit = PAGE;
let account = null;
let listPosition = 0;
let scheduled = 0;
let shown = '';
let revealed = null;
let revealRequest = 0;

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
const listed = fields => fields.map(field => NAMES[field]).join(', ').replace(/, ([^,]+)$/, ' and $1');

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(label, className, action, data, description) {
  const node = element('button', className, label);
  node.type = 'button'; node.dataset.historyAction = action; Object.assign(node.dataset, data);
  node.setAttribute('aria-label', description);
  return node;
}

function deletedRow(row) {
  const item = element('article', 'history-item card');
  const open = element('button', 'history-open history-name', title(row));
  open.type = 'button'; open.dataset.historyAction = 'versions'; open.dataset.accountId = row.accountId;
  const actions = element('div', 'history-actions');
  actions.append(button('Restore', 'primary compact-btn', 'restore', { accountId: row.accountId, versionId: row.latestVersionId }, `Restore ${title(row)}`));
  item.append(open, element('p', 'row-sub', `Deleted ${when(row.at)}`), actions);
  return item;
}
// The whole row opens the account.
function changedRow(row) {
  const item = element('button', 'history-item history-row card');
  item.type = 'button'; item.dataset.historyAction = 'versions'; item.dataset.accountId = row.accountId;
  const text = element('span');
  text.append(element('span', 'history-name', title(row)), element('span', 'row-sub', `${row.versions} previous ${row.versions === 1 ? 'version' : 'versions'}`));
  item.append(text);
  item.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>');
  return item;
}

const LARGE_CHANGES = { clear: 'Cleared entries', import: 'Imported a backup' };
const day = value => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
const accountsCount = count => `${count} ${count === 1 ? 'account' : 'accounts'}`;
function renderLastChange(point) {
  $('lastChange').hidden = !point;
  $('lastChangeUndo').hidden = Boolean(point?.unreadable);
  if (!point) { $('lastChangeTitle').textContent = $('lastChangeDetail').textContent = ''; return; }
  $('lastChangeTitle').textContent = point.unreadable ? 'Last large change' : `Last large change · ${LARGE_CHANGES[point.type]}, ${when(point.at)}`;
  $('lastChangeDetail').textContent = point.unreadable ? 'It can’t be read. Use Clear history to remove it.'
    : `${accountsCount(point.count)} before it. Undo is available until ${day(point.until)}.`;
}

function undoDescription(review) {
  const moves = [
    `${accountsCount(review.leaving)} ${review.leaving === 1 ? 'leaves' : 'leave'} the vault`,
    `${review.returning} ${review.returning === 1 ? 'comes' : 'come'} back`,
    ...(review.reverting ? [`${review.reverting} ${review.reverting === 1 ? 'goes' : 'go'} back to how ${review.reverting === 1 ? 'it was' : 'they were'}`] : [])
  ];
  const later = review.kept
    ? `${review.kept} ${review.kept === 1 ? 'account created or changed since then is' : 'accounts created or changed since then are'} kept in History.`
    : 'Nothing created or changed since then needs to be kept in History.';
  return `Your vault goes back to how it was before: ${accountsCount(review.count)}.\n${moves.join(', ')}.\n${later}`;
}

async function confirmUndo(review) {
  return requestOperation({
    title: `Undo “${LARGE_CHANGES[review.type]}” of ${when(review.at)}?`, description: undoDescription(review), cancelOnLock: true,
    confirmLabel: 'Undo', busyLabel: 'Undoing…',
    submit: () => checked('LAST_CHANGE_UNDO', { id: review.id, expectedRevision: review.revision })
  });
}
async function undoLastChange() {
  if (!await ensureVaultAccessible('Unlock your vault to undo.')) return;
  let review = await checked('LAST_CHANGE_REVIEW');
  // A large change is undone only soon after the master password or biometrics were checked. That
  // check can also run out while the confirmation is open.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (review.requiresAuthentication) {
      if (!await requestVaultUnlock('Confirm to undo a large change.', { confirmIdentity: true })) return;
      review = await checked('LAST_CHANGE_REVIEW');
    }
    const result = await confirmUndo(review);
    if (!result?.requiresAuthentication) {
      if (result) showToast('Undone. Your vault is back to how it was.', 'success');
      return;
    }
    review = { ...review, requiresAuthentication: true };
  }
}

async function clearAllHistory() {
  if (!await ensureVaultAccessible('Unlock your vault to clear History.')) return;
  const { status } = await checked('VAULT_STATUS');
  const result = await requestOperation({
    layout: 'recovery', title: 'Clear history', danger: true, confirmLabel: 'Clear history',
    description: 'Permanently delete History and the Undo of the last large change on this device. Your current vault and exported backups are kept. Future changes are recorded again.',
    fields: [{ name: 'password', label: 'Current master password', type: 'password' }],
    submit: values => checked('CLEAR_HISTORY', { passphrase: values.password, expectedRevision: status.revision })
  });
  if (result) showToast('History cleared.', 'success');
}

function renderRows() {
  const term = $('historySearch').value.trim().toLowerCase();
  const found = rows.filter(row => !term || `${row.site}\n${row.username}`.toLowerCase().includes(term));
  let more = false;
  for (const [id, deleted, render] of [['historyDeleted', true, deletedRow], ['historyChanged', false, changedRow]]) {
    const group = found.filter(row => row.deleted === deleted);
    $(id).hidden = !group.length;
    $(id).querySelector('.history-list').replaceChildren(...group.slice(0, limit).map(render));
    more ||= group.length > limit;
  }
  $('historyNoMatch').hidden = Boolean(found.length) || !rows.length;
  $('historyMore').hidden = !more;
}

// Puts the dots back, and makes any value still on its way stale.
function conceal() {
  revealRequest++;
  if (!revealed) return;
  clearTimeout(revealed.timer);
  revealed.text.textContent = DOTS;
  nameToggle(revealed.button, false);
  revealed = null;
}
function nameToggle(node, visible) {
  const label = `${visible ? 'Hide' : 'Show'} ${NAMES[node.dataset.field]}`;
  node.setAttribute('aria-label', label); node.title = label;
  node.innerHTML = visible ? ICONS.eyeOff : ICONS.eye;
}
async function toggleValue(node) {
  const open = revealed?.button === node;
  conceal();
  if (open) return;
  const request = revealRequest;
  const { accountId, versionId, field } = node.dataset;
  resetInactivityTimer();
  const answer = await sendMessage('HISTORY_REVEAL', { accountId, versionId, field });
  if (request !== revealRequest || !node.isConnected) return;
  if (!answer.ok) return showToast(answer.error, 'error');
  const text = node.closest('.history-field').querySelector('.history-value');
  text.textContent = answer.value;
  nameToggle(node, true);
  revealed = { button: node, text, timer: setTimeout(conceal, REVEAL_MS) };
}
async function copyValue(node) {
  const { accountId, versionId, field } = node.dataset;
  resetInactivityTimer();
  const answer = await sendMessage('HISTORY_COPY', { accountId, versionId, field });
  showToast(answer.ok ? `${sentence(NAMES[field])} copied to clipboard.` : `Unable to copy ${NAMES[field]}.`, answer.ok ? 'success' : 'warning');
}

function closeAccount() {
  conceal();
  account = null; shown = '';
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
  renderLastChange();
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
    if (answer.unreadable) {
      clear(HISTORY_UNREADABLE);
      return renderLastChange(answer.lastChange);
    }
    renderLastChange(answer.lastChange);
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

function fieldRow(accountId, version, field, value) {
  const line = element('div', 'history-field');
  line.append(element('span', 'history-label', sentence(NAMES[field])));
  if (!SECRET.includes(field)) line.append(element('span', 'history-value', value || 'No username'));
  else if (field === 'notes' && !version.hasNotes) line.append(element('span', 'history-value', 'No notes'));
  else {
    line.append(element('span', 'history-value', DOTS));
    const data = { accountId, field, ...(version.versionId && { versionId: version.versionId }) };
    const toggle = button('', 'icon-btn', 'reveal', data, '');
    nameToggle(toggle, false);
    const copy = button('', 'icon-btn', 'copy', data, `Copy ${NAMES[field]}`);
    copy.title = `Copy ${NAMES[field]}`; copy.innerHTML = ICONS.copy;
    line.append(toggle, copy);
  }
  return line;
}
function versionCard(accountId, version, heading, fields) {
  const item = element('article', 'history-item card');
  const rowsNode = element('div', 'history-fields');
  rowsNode.append(...fields.map(field => fieldRow(accountId, version, field, version[field])));
  item.append(element('h5', 'history-name', heading), rowsNode);
  if (!fields.length) item.append(element('p', 'history-also', 'Same details as the version after it.'));
  return item;
}

function renderAccount(accountId, detail) {
  conceal();
  $('historyAccountTitle').textContent = title(detail);
  $('historyAccountState').textContent = detail.deleted ? 'Deleted' : '';
  const cards = detail.current ? [versionCard(accountId, detail.current, 'Current', FIELDS)] : [];
  detail.versions.forEach((version, index) => {
    // A deleted account's last version is everything it was; the others show what changed then.
    const fields = detail.deleted && !index ? FIELDS : version.fields;
    const card = versionCard(accountId, version, `Used until ${when(version.at)}`, fields);
    const others = version.differs.filter(field => !fields.includes(field));
    if (others.length) card.append(element('p', 'history-also', `Also changes: ${listed(others)}`));
    const actions = document.createElement('div'); actions.className = 'history-actions';
    actions.append(button('Use this version', 'secondary compact-btn history-use', 'restore', { accountId, versionId: version.versionId }, `Use the version used until ${when(version.at)}`));
    card.append(actions);
    cards.push(card);
  });
  $('historyVersions').replaceChildren(...cards);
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
  // An unchanged account is left alone, so a refresh takes neither the focus nor a shown value.
  const next = JSON.stringify([accountId, detail]);
  if (next !== shown) renderAccount(accountId, detail);
  shown = next;
  if (focus) {
    scroller().scrollTop = 0;
    $('historyAccountTitle').focus({ preventScroll: true });
  }
}

function restoredText(detail, version) {
  if (detail.deleted) return 'Account restored.';
  const fields = version.differs;
  if (fields.length > 1) return `${sentence(listed(fields))} restored. The version you replaced is now in History.`;
  return `${sentence(NAMES[fields[0]])} restored. ${fields[0] === 'notes' ? 'The ones you replaced are' : 'The one you replaced is'} now in History.`;
}

async function restore(accountId, versionId, use) {
  if (!await ensureVaultAccessible('Unlock your vault to restore from History.')) return;
  const detail = await versionsOf(accountId);
  const version = detail.versions.find(item => item.versionId === versionId);
  if (!version) throw new Error('This version is no longer in History.');
  const what = version.differs;
  const goes = what.length > 1 ? `${listed(what)} go` : what[0] === 'notes' ? 'notes go' : `${NAMES[what[0]]} goes`;
  const description = detail.deleted
    ? `The account comes back as it was until ${when(version.at)}. No other account changes.`
    : `Only this account changes: ${goes} back to what was used until ${when(version.at)}. The current version is kept in History.`;
  const result = await requestOperation({
    title: use ? `Use this version of ${title(detail)}?` : `Restore ${title(detail)}?`, description, cancelOnLock: true,
    details: [{ label: 'Website', value: version.site }, { label: 'Username', value: version.username || 'No username' }],
    notice: version.duplicate ? { title: 'This makes a duplicate', text: 'Another account already has this website and username. It stays as it is.' } : undefined,
    confirmLabel: version.duplicate ? 'Restore anyway' : use ? 'Use this version' : 'Restore', busyLabel: 'Restoring…',
    submit: () => checked('HISTORY_RESTORE', { accountId, versionId, expectedRevision: detail.revision, allowDuplicate: version.duplicate })
  });
  // A warning means the replaced version was not kept, so nothing may say that it was.
  if (result && !await reportHistoryWarning(result)) showToast(result.unchanged ? 'This account already matches that version.' : restoredText(detail, version), 'success');
}

function remainingCopies(detail) {
  return [
    detail.elsewhere.vault && 'The account stays in your vault as it is now.',
    detail.elsewhere.sameLogin && 'Another entry has the same website and username. It is not removed.',
    detail.elsewhere.lastChange && `It is also kept in Last large change until ${day(detail.elsewhere.lastChange)}. To delete it there too, use Clear history, which deletes all of History and the Undo.`,
    'Backup files you exported earlier may still contain it.'
  ].filter(Boolean).join('\n');
}

async function remove(accountId) {
  if (!await ensureVaultAccessible('Unlock your vault to change History.')) return;
  const detail = await versionsOf(accountId);
  const result = await requestOperation({
    title: `Remove ${title(detail)} from History?`, description: 'Its earlier versions are deleted from History on this device. This cannot be undone.',
    notice: { title: 'Copies that remain', text: remainingCopies(detail) }, danger: true, cancelOnLock: true,
    confirmLabel: 'Remove', busyLabel: 'Removing…',
    submit: () => checked('HISTORY_REMOVE', { accountId, expectedRevision: detail.revision })
  });
  if (!result) return;
  closeAccount();
  $('historyHeading').focus({ preventScroll: true });
  showToast('Removed from History.', 'success');
}

export function attachHistoryListeners() {
  document.addEventListener('settings-section-changed', event => { conceal(); if (event.detail.id === 'backupsSection') schedule(); });
  document.addEventListener('settings-closed', conceal);
  window.addEventListener('blur', conceal);
  document.addEventListener('visibilitychange', () => { if (document.hidden) conceal(); });
  for (const event of ['management-refresh', 'vault-ui-state']) document.addEventListener(event, schedule);
  document.addEventListener('vault-ui-locked', () => clear('Unlock your vault to see History.'));
  $('historySearch').addEventListener('input', () => { limit = PAGE; renderRows(); });
  $('historyMore').addEventListener('click', () => {
    const before = limit; limit += PAGE; renderRows();
    ($('historyDeleted').querySelectorAll('.history-open')[before] || $('historyChanged').querySelectorAll('.history-row')[before])?.focus();
  });
  $('historyUnlock').addEventListener('click', () => runManagement(() => ensureVaultAccessible('Unlock your vault to see History.')));
  $('historyBack').addEventListener('click', backToList);
  $('clearHistory').addEventListener('click', () => runManagement(clearAllHistory));
  // Offered whenever there is a vault: it is the way out of a history that cannot be read.
  document.addEventListener('vault-ui-state', () => { $('clearHistory').hidden = !state.vaultInitialized; });
  $('lastChangeUndo').addEventListener('click', () => runManagement(undoLastChange));
  $('historyRemove').addEventListener('click', () => runManagement(() => remove(account)));
  for (const id of ['historyList', 'historyVersions']) $(id).addEventListener('click', event => {
    const target = event.target.closest('button[data-history-action]');
    if (!target) return;
    const { historyAction, accountId, versionId } = target.dataset;
    // Showing and copying do not run as operations: the refresh after one would redraw the screen.
    if (historyAction === 'reveal') toggleValue(target);
    else if (historyAction === 'copy') copyValue(target);
    else runManagement(() => historyAction === 'versions' ? showAccount(accountId) : restore(accountId, versionId, id === 'historyVersions'));
  });
}
