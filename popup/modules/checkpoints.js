import { state } from '../state.js';
import { checked, runManagement } from './management.js';
import { requestOperation } from './operationDialog.js';
import { ensureVaultAccessible } from './vault.js';
import { showToast } from './toast.js';
import { requestVaultUnlock } from './vaultUnlock.js';

const $ = id => document.getElementById(id);
// Binds checkpoint previews to this popup document in the background.
const clientId = crypto.randomUUID();
const request = (type, data = {}) => checked(type, { ...data, clientId });
const date = value => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value)) : 'Date unavailable';
const plural = (count, word) => `${count} ${count === 1 ? word : word.endsWith('entry') ? word.replace(/entry$/, 'entries') : `${word}s`}`;

export function renderCheckpoints(snapshots) {
  const list = $('snapshotList');
  const focused = list.contains(document.activeElement) ? { id: document.activeElement.dataset.snapshotId, action: document.activeElement.dataset.snapshotAction, source: document.activeElement.dataset.snapshotSource } : null;
  list.replaceChildren();
  const localCount = snapshots.filter(item => item.source === 'Local').length;
  $('clearCheckpointHistory').hidden = !localCount;
  $('recoveryStatus').textContent = localCount
    ? `${plural(localCount, 'automatic checkpoint')}. Up to 3 previous states are kept on this device.`
    : 'No checkpoints yet. They are saved automatically when your vault contents change.';
  for (const [index, item] of snapshots.entries()) {
    const local = true;
    const locked = local && (!state.vaultUnlocked || item.locked);
    const row = document.createElement('article'); row.className = 'snapshot-item card'; row.dataset.checkpointId = item.id;
    const heading = document.createElement('div'); heading.className = 'checkpoint-heading';
    const title = document.createElement('h4'); title.textContent = date(item.updatedAt);
    const tag = document.createElement('span'); tag.className = 'checkpoint-tag';
    tag.textContent = index === 0 ? 'Latest checkpoint' : `${index + 1} states back`;
    heading.append(title, tag);
    const description = document.createElement('p'); description.className = 'row-sub checkpoint-summary';
    description.textContent = locked ? 'Unlock your vault to see entry counts and compare this checkpoint.'
      : item.needsPassword ? 'Older protection or damaged data. It can only be removed.'
        : `${plural(item.count, 'entry')} saved${!item.count ? ' · Empty vault' : ''}`;
    row.append(heading, description);
    if (!locked && !item.needsPassword) {
      const differences = document.createElement('ul'); differences.className = 'checkpoint-differences';
      const lines = [item.missing ? `${plural(item.missing, 'deleted entry')} available to recover` : '', item.changed ? `${plural(item.changed, 'entry')} with different details` : '', item.newer ? `${plural(item.newer, 'entry')} added since this checkpoint` : ''].filter(Boolean);
      if (!lines.length) lines.push('Same contents as your current vault');
      for (const line of lines) { const li = document.createElement('li'); li.textContent = line; differences.append(li); }
      row.append(differences);
    }
    const actions = document.createElement('div'); actions.className = 'snapshot-actions';
    const choices = item.needsPassword ? [['remove', 'Remove']] : [['restore', locked ? 'Unlock to restore' : 'Restore'], ['remove', 'Remove']];
    for (const [action, label] of choices) {
      const button = document.createElement('button'); button.type = 'button'; button.className = `${action === 'restore' ? 'primary' : 'secondary'} compact-btn`;
      button.textContent = label; button.dataset.snapshotId = item.id; button.dataset.snapshotAction = action;
      button.dataset.snapshotSource = item.source;
      button.setAttribute('aria-label', `${label} · ${date(item.updatedAt)} · ${item.id.slice(0, 8)}`);
      if (focused?.id === item.id && focused.action === action && focused.source === item.source) button.dataset.restoreFocus = 'true';
      actions.append(button);
    }
    row.append(actions); list.append(row);
  }
  list.querySelector('[data-restore-focus]')?.focus({ preventScroll: true });
}

export async function handleCheckpointAction(selected, action) {
  if (action === 'restore') return restoreCheckpoint(selected);
  if (action === 'remove') return deleteHistory(selected);
}

async function restoreCheckpoint(selected) {
  if (!await ensureVaultAccessible('Unlock your vault to restore a checkpoint.')) return;
  for (;;) {
    const preview = await request('PREVIEW_CHECKPOINT', { id: selected.id, mode: 'vault' });
    try {
      if (preview.requiresAuthentication) {
        if (!await requestVaultUnlock('Confirm to restore the whole vault.', { confirmIdentity: true })) return;
        continue; // authentication never commits; review again with a fresh token
      }
      const result = await requestOperation({
        layout: 'checkpoint', title: 'Restore whole vault',
        description: 'Replace all current entries with this checkpoint. Your master password and biometrics stay the same.',
        details: [{ label: 'Entries restored', value: plural(preview.count, 'entry') }, { label: 'Added since, to be removed', value: plural(preview.newer, 'entry'), danger: preview.newer > 0 }],
        notice: { text: 'Your current contents are kept as a new checkpoint.' },
        confirmLabel: 'Restore vault', busyLabel: 'Restoring…', danger: true,
        submit: () => request('RECOVER_CHECKPOINT', { token: preview.token })
      });
      if (result) showToast(result.unchanged ? 'Your vault already matches this checkpoint.' : 'Vault restored from checkpoint.', 'success');
      return;
    } finally { await request('CANCEL_CHECKPOINT_PREVIEW', { token: preview.token }).catch(() => {}); }
  }
}

async function deleteHistory(selected) {
  if (!await ensureVaultAccessible('Unlock your vault before removing recovery history.')) return;
  const { status } = await checked('VAULT_STATUS');
  const result = await requestOperation({
    layout: 'recovery',
    title: selected ? 'Remove checkpoint' : 'Clear checkpoint history',
    description: selected ? 'Delete this local recovery point. Your current vault is kept.' : 'Delete all local checkpoints. Your current vault and exported backups are kept. Future changes will create new checkpoints.',
    fields: [{ name: 'password', label: 'Current master password', type: 'password' }], danger: true,
    confirmLabel: selected ? 'Remove checkpoint' : 'Clear local history',
    submit: values => checked('REMOVE_CHECKPOINTS', { passphrase: values.password, expectedRevision: status.revision, id: selected?.id })
  });
  if (result) showToast(selected ? 'Checkpoint removed.' : 'Local checkpoint history cleared.', 'success');
}

let refreshSequence = 0;
async function refreshCheckpoints() {
  const sequence = ++refreshSequence;
  try {
    const { snapshots } = await checked('RECOVERY_ARCHIVE_STATUS');
    if (sequence === refreshSequence) renderCheckpoints(snapshots);
  } catch (error) {
    if (sequence === refreshSequence) $('recoveryStatus').textContent = `Could not read local history: ${error.message}`;
  }
}

export function attachCheckpointListeners() {
  document.addEventListener('management-refresh', () => refreshCheckpoints());
  document.addEventListener('vault-ui-state', () => refreshCheckpoints());
  $('clearCheckpointHistory').addEventListener('click', () => runManagement(() => deleteHistory()));
  document.addEventListener('vault-ui-locked', () => { $('snapshotList').replaceChildren(); $('clearCheckpointHistory').hidden = true; });
}
