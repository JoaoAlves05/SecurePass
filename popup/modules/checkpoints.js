import { state } from '../state.js';
import { checked, runManagement } from './management.js';
import { requestOperation } from './operationDialog.js';
import { ensureVaultAccessible } from './vault.js';
import { showToast } from './toast.js';
import { reviewCheckpoint, attachCheckpointReviewListeners } from './checkpointReview.js';

const $ = id => document.getElementById(id);
let sequence = 0;
const date = value => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value)) : 'Date unavailable';
const plural = (count, word) => `${count} ${count === 1 ? word : word.endsWith('entry') ? word.replace(/entry$/, 'entries') : `${word}s`}`;

export function renderCheckpoints(snapshots) {
  const list = $('snapshotList');
  const focused = list.contains(document.activeElement) ? { id: document.activeElement.dataset.snapshotId, action: document.activeElement.dataset.snapshotAction } : null;
  list.replaceChildren();
  $('recoveryStatus').textContent = snapshots.length
    ? `${plural(snapshots.length, 'automatic checkpoint')}. Up to 3 previous states are kept on this device.`
    : 'No checkpoints yet. They are saved automatically when your vault contents change.';
  for (const [index, item] of snapshots.entries()) {
    const locked = !state.vaultUnlocked || item.locked;
    const row = document.createElement('article'); row.className = 'snapshot-item card'; row.dataset.checkpointId = item.id;
    const heading = document.createElement('div'); heading.className = 'checkpoint-heading';
    const title = document.createElement('h4'); title.textContent = date(item.updatedAt);
    const tag = document.createElement('span'); tag.className = 'checkpoint-tag';
    tag.textContent = index === 0 ? 'Latest checkpoint' : `${index + 1} states back`;
    heading.append(title, tag);
    const description = document.createElement('p'); description.className = 'row-sub checkpoint-summary';
    description.textContent = item.unsupported ? 'Saved in a format SecurePass does not open. It can only be removed.'
      : locked ? 'Unlock your vault to see entry counts and compare this checkpoint.'
        : item.needsPassword ? 'Older protection or damaged data. Unlock with its previous master password before recovery or a password change.'
          : `${plural(item.count, 'entry')} saved${!item.count ? ' · Empty vault' : ''}`;
    row.append(heading, description);
    if (!item.unsupported && !locked && !item.needsPassword) {
      const differences = document.createElement('ul'); differences.className = 'checkpoint-differences';
      const lines = [item.missing ? `${plural(item.missing, 'deleted entry')} available to recover` : '', item.changed ? `${plural(item.changed, 'entry')} with different details` : '', item.newer ? `${plural(item.newer, 'entry')} added since this checkpoint` : ''].filter(Boolean);
      if (!lines.length) lines.push('Same contents as your current vault');
      for (const line of lines) { const li = document.createElement('li'); li.textContent = line; differences.append(li); }
      row.append(differences);
    }
    const actions = document.createElement('div'); actions.className = 'snapshot-actions';
    const choices = item.unsupported ? [['remove', 'Remove']] : [['review', locked ? 'Unlock to review' : 'Review checkpoint'], ['remove', 'Remove']];
    for (const [action, label] of choices) {
      const button = document.createElement('button'); button.type = 'button'; button.className = `${action === 'review' ? 'primary' : 'secondary'} compact-btn`;
      button.textContent = label; button.dataset.snapshotId = item.id; button.dataset.snapshotAction = action;
      button.setAttribute('aria-label', `${label} · ${date(item.updatedAt)} · ${item.id.slice(0, 8)}`);
      if (focused?.id === item.id && focused.action === action) button.dataset.restoreFocus = 'true';
      actions.append(button);
    }
    row.append(actions); list.append(row);
  }
  list.querySelector('[data-restore-focus]')?.focus({ preventScroll: true });
}

export async function handleCheckpointAction(selected, action) {
  if (action === 'review') return reviewCheckpoint(selected, { managed: true });
  if (action !== 'remove') return;
  return deleteHistory(selected);
}

async function deleteHistory(selected) {
  if (!await ensureVaultAccessible('Unlock your vault before removing history.')) return;
  const { status } = await checked('VAULT_STATUS');
  const result = await requestOperation({
    layout: 'recovery',
    title: selected ? 'Remove checkpoint' : 'Clear history',
    description: selected ? 'Delete this local recovery point. Your current vault is kept.' : 'Permanently delete History, the Undo of the last large change and all saved checkpoints on this device. Your current vault and exported backups are kept. Future changes are recorded again.',
    fields: [{ name: 'password', label: 'Current master password', type: 'password' }], danger: true,
    confirmLabel: selected ? 'Remove checkpoint' : 'Clear history',
    submit: values => selected
      ? checked('REMOVE_CHECKPOINTS', { passphrase: values.password, expectedRevision: status.revision, id: selected.id })
      : checked('CLEAR_HISTORY', { passphrase: values.password, expectedRevision: status.revision })
  });
  if (result) showToast(selected ? 'Checkpoint removed.' : 'History cleared.', 'success');
}

async function refreshCheckpoints() {
  // Comparing checkpoints decrypts the whole vault several times: only while the section is open.
  if (!$('wholeVault').open) return;
  const request = ++sequence;
  try {
    const { snapshots } = await checked('RECOVERY_ARCHIVE_STATUS');
    if (request === sequence) renderCheckpoints(snapshots);
  } catch (error) { if (request === sequence) $('recoveryStatus').textContent = `Could not read local history: ${error.message}`; }
}

// Also makes any answer still on its way stale.
function forget() {
  sequence++;
  $('snapshotList').replaceChildren();
  $('recoveryStatus').textContent = 'Checking saved versions…';
}

export function attachCheckpointListeners() {
  attachCheckpointReviewListeners();
  document.addEventListener('management-refresh', refreshCheckpoints);
  document.addEventListener('vault-ui-state', refreshCheckpoints);
  $('wholeVault').addEventListener('toggle', () => {
    if ($('wholeVault').open) refreshCheckpoints();
    else forget();
  });
  $('clearCheckpointHistory').addEventListener('click', () => runManagement(() => deleteHistory()));
  document.addEventListener('vault-ui-locked', forget);
  // Offered whenever there is a vault: it is the way out of a history that cannot be read.
  document.addEventListener('vault-ui-state', () => { $('clearCheckpointHistory').hidden = !state.vaultInitialized; });
}
