import { sendMessage } from './messaging.js';
import { showToast } from './toast.js';
import { state, ICONS, sanitizeValue } from '../state.js';
import { resetInactivityTimer, renderVaultState, clearSensitiveUI } from './vaultSession.js';
import { setView, closeModal, detectActiveOrigin, openEntryModal } from './ui.js';
import { requestVaultUnlock } from './vaultUnlock.js';
import { copyToClipboard } from '../../src/utils/clipboard.js';
import { createWeakGate } from '../../src/strength/gate.js';
import { reportHistoryWarning } from './historyWarning.js';

const vaultList = document.getElementById('vaultList');
const vaultEmptyPanel = document.getElementById('vaultEmpty');
const vaultLockedPanel = document.getElementById('vaultLocked');
const vaultUnlockedPanel = document.getElementById('vaultUnlocked');
const createMasterSection = document.getElementById('createMaster');
const unlockMasterSection = document.getElementById('unlockMaster');
const biometricUnlockContainer = document.getElementById('biometricUnlockContainer');
const vaultSearch = document.getElementById('vaultSearch');
const searchContainer = document.querySelector('.search-container');
const entryForm = document.getElementById('entryForm');
const entrySiteInput = document.getElementById('entrySite');
const entryUsernameInput = document.getElementById('entryUsername');
const entryPasswordInput = document.getElementById('entryPassword');
const entryNotesInput = document.getElementById('entryNotes');
const entryModalTitle = document.getElementById('entryModalTitle');
const newMasterInput = document.getElementById('newMaster');
const confirmMasterInput = document.getElementById('confirmMaster');
const vaultPassphraseInput = document.getElementById('vaultPassphrase');

let revealTimers = new Map();

function clearRevealTimer(id) {
  if (revealTimers.has(id)) {
    clearTimeout(revealTimers.get(id));
    revealTimers.delete(id);
  }
}

function createVaultIconButton(iconSvg, title, variant = 'secondary') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `icon-btn ${variant === 'danger' ? 'danger' : ''}`;
  btn.innerHTML = iconSvg;
  btn.title = title;
  btn.setAttribute('aria-label', title);
  return btn;
}

export function renderEntries() {
  if (!vaultList || !vaultEmptyPanel) return;
  for (const timer of revealTimers.values()) clearTimeout(timer);
  revealTimers.clear();
  vaultList.replaceChildren();
  const filtered = state.entries.filter(e => {
    if (!state.filter) return true;
    const term = state.filter.toLowerCase();
    return (
      (e.site || '').toLowerCase().includes(term) ||
      (e.username || '').toLowerCase().includes(term) ||
      (e.notes || '').toLowerCase().includes(term)
    );
  });

  if (filtered.length === 0) {
    vaultEmptyPanel.textContent = state.entries.length ? 'No saved accounts match your search.' : 'No credentials saved yet.';
    vaultEmptyPanel.classList.remove('hidden');
    vaultList.classList.add('hidden');
    return;
  }

  vaultEmptyPanel.classList.add('hidden');
  vaultList.classList.remove('hidden');

  filtered.forEach(entry => {
    const item = document.createElement('div');
    item.className = 'vault-item';

    const header = document.createElement('div');
    header.className = 'vault-item-header';
    const siteTitle = document.createElement('strong');
    siteTitle.className = 'vault-site';
    siteTitle.textContent = entry.site;
    header.appendChild(siteTitle);
    item.appendChild(header);

    if (entry.username) {
      const usernameRow = document.createElement('div');
      usernameRow.className = 'vault-credential-row vault-username-row';
      const userIcon = document.createElement('span');
      userIcon.className = 'vault-field-icon';
      userIcon.setAttribute('aria-hidden', 'true');
      userIcon.innerHTML = ICONS.user;
      const username = document.createElement('span');
      username.className = 'vault-field-value';
      username.textContent = entry.username;
      usernameRow.append(userIcon, username);
      item.appendChild(usernameRow);
    }

    const passRow = document.createElement('div');
    passRow.className = 'password-display vault-credential-row';

    const passwordContainer = document.createElement('div');
    passwordContainer.className = 'password-value-container';

    const keyIcon = document.createElement('span');
    keyIcon.className = 'key-icon vault-field-icon';
    keyIcon.setAttribute('aria-hidden', 'true');
    keyIcon.innerHTML = ICONS.key;

    const passText = document.createElement('span');
    passText.className = 'password-value';
    passText.textContent = '••••••••••••';

    let isRevealed = false;
    const toggleBtn = createVaultIconButton(ICONS.eye, 'Show password');
    toggleBtn.classList.add('reveal-toggle');
    toggleBtn.addEventListener('click', () => {
      resetInactivityTimer();
      isRevealed = !isRevealed;
      if (isRevealed) {
        passText.textContent = entry.password;
        toggleBtn.innerHTML = ICONS.eyeOff;
        toggleBtn.title = 'Hide password';
        toggleBtn.setAttribute('aria-label', 'Hide password');
        clearRevealTimer(entry.id);
        const timer = setTimeout(() => {
          isRevealed = false;
          passText.textContent = '••••••••••••';
          toggleBtn.innerHTML = ICONS.eye;
          toggleBtn.title = 'Show password';
        toggleBtn.setAttribute('aria-label', 'Show password');
        }, 10000);
        revealTimers.set(entry.id, timer);
      } else {
        passText.textContent = '••••••••••••';
        toggleBtn.innerHTML = ICONS.eye;
        toggleBtn.title = 'Show password';
        toggleBtn.setAttribute('aria-label', 'Show password');
        clearRevealTimer(entry.id);
      }
    });

    passwordContainer.appendChild(keyIcon);
    passwordContainer.appendChild(passText);
    passwordContainer.appendChild(toggleBtn);
    passRow.appendChild(passwordContainer);
    item.appendChild(passRow);

    if (entry.notes) {
      const notes = document.createElement('div');
      notes.className = 'vault-notes';
      notes.textContent = entry.notes;
      item.appendChild(notes);
    }

    const actions = document.createElement('div');
    actions.className = 'vault-actions';

    const copyBtn = createVaultIconButton(ICONS.copy, 'Copy password');
    copyBtn.addEventListener('click', async () => {
      resetInactivityTimer();
      const ok = await copyToClipboard(entry.password);
      showToast(ok ? 'Password copied to clipboard.' : 'Unable to copy password.', ok ? 'success' : 'warning');
    });

    const editBtn = createVaultIconButton(ICONS.edit, 'Edit credential');
    editBtn.addEventListener('click', () => {
      // Need to open entry modal for this entry
      openEntryModal(entry);
    });

    const deleteBtn = createVaultIconButton(ICONS.trash, 'Delete credential', 'danger');
    deleteBtn.addEventListener('click', async () => {
      const confirmed = window.confirm('Delete this credential? It stays in History, encrypted, until you clear History.');
      if (!confirmed) return;
      await deleteCredential(entry.id);
    });

    actions.append(copyBtn, editBtn, deleteBtn);
    item.appendChild(actions);
    vaultList.appendChild(item);
  });
}

export function clearEntryForm() {
  if (entryForm) entryForm.reset();
  if (entrySiteInput) entrySiteInput.value = '';
  if (entryUsernameInput) entryUsernameInput.value = '';
  if (entryPasswordInput) entryPasswordInput.value = '';
  if (entryNotesInput) entryNotesInput.value = '';
}

export function requireUnlockedVault() {
  if (state.vaultUnlocked) {
    resetInactivityTimer();
    return true;
  }
  showToast('Unlock the vault first to continue.', 'warning');
  setView('vault');
  return false;
}

export async function ensureVaultAccessible(promptLabel = 'Enter your master password to continue.') {
  const statusRes = await sendMessage('VAULT_STATUS');
  if (!statusRes?.ok) {
    showToast(statusRes?.error || 'Could not check vault status.', 'error');
    return false;
  }
  if (statusRes.status?.unlocked) {
    state.vaultUnlocked = true;
    resetInactivityTimer();
    return true;
  }

  return requestVaultUnlock(promptLabel);
}

export async function lockVault(showMessage = false) {
  const response = await sendMessage('LOCK_VAULT');
  if (!response.ok) { showToast(response.error, 'error'); return; }
  state.vaultUnlocked = false;

  state.entries = [];
  clearSensitiveUI();
  renderVaultState();
  renderEntries();
  if (showMessage) {
    showToast('Vault locked.', 'info');
  }
}

export async function refreshVaultEntries() {
  if (!state.vaultUnlocked) return;
  const response = await sendMessage('LIST_CREDENTIALS');
  if (!response?.ok) return;
  if (!response.unlocked) {
    await lockVault();
    return;
  }
  state.entries = response.entries || [];
  renderEntries();
}

export async function deleteCredential(id) {
  if (!requireUnlockedVault()) return;
  const response = await sendMessage('DELETE_CREDENTIAL', {
    id
  });
  if (!response?.ok) {
    showToast(response?.error || 'Unable to delete credential.', 'error');
    return;
  }
  if (!response.historyWarning) showToast('Credential removed from vault.', 'success');
  await refreshVaultEntries();
  await reportHistoryWarning(response);
  resetInactivityTimer();
}

export async function handleEntrySubmit(event) {
  event.preventDefault();
  if (!requireUnlockedVault()) return;
  const site = sanitizeValue(entrySiteInput.value, 255);
  const username = sanitizeValue(entryUsernameInput.value, 255);
  const password = sanitizeValue(entryPasswordInput.value, 1024, false);
  const notes = sanitizeValue(entryNotesInput.value, 4096);

  if (!site) {
    showToast('Website is required.', 'warning');
    entrySiteInput.focus();
    return;
  }
  if (!password) {
    showToast('Password is required.', 'warning');
    entryPasswordInput.focus();
    return;
  }

  const payload = { site, username, password, notes };
  let response;
  if (state.editingEntryId) {
    response = await sendMessage('UPDATE_CREDENTIAL', {
      id: state.editingEntryId,
      updates: payload
    });
  } else {
    response = await sendMessage('STORE_CREDENTIAL', {
      entry: payload
    });
  }

  if (!response?.ok) {
    showToast(response?.error || 'Unable to save credential.', 'error');
    return;
  }

  closeModal('entryModal');
  if (!response.historyWarning) showToast(state.editingEntryId ? 'Credential updated.' : 'Credential saved to vault.', 'success');
  state.editingEntryId = null;
  await refreshVaultEntries();
  await reportHistoryWarning(response);
  resetInactivityTimer();
}

export async function handleUnlock(event) {
  event.preventDefault();
  const passphrase = sanitizeValue(vaultPassphraseInput.value, 1024, false);
  if (!passphrase) return;
  const timeoutMinutes = state.settings?.vaultTimeout || 15;
  const response = await sendMessage('UNLOCK_VAULT', { passphrase, timeoutMinutes });
  if (!response?.ok) {
    showToast(response?.error || 'Unable to unlock vault.', 'error');
    return;
  }

  state.vaultUnlocked = true;
  state.vaultInitialized = true;
  vaultPassphraseInput.value = '';
  state.entries = response.data?.entries || [];
  renderVaultState();
  renderEntries();
  resetInactivityTimer();
  showToast('Vault unlocked.', 'success');
}

const createGate = createWeakGate();
for (const input of [newMasterInput, confirmMasterInput]) input?.addEventListener('input', () => {
  createGate.reset();
  showCreateWarning('');
});

function showCreateWarning(message) {
  const warning = document.getElementById('createMasterWarning');
  warning.textContent = message;
  warning.hidden = !message;
}

export async function handleCreateMaster(event) {
  event.preventDefault();
  const submit = event.submitter;
  const master = sanitizeValue(newMasterInput.value, 1024, false);
  const confirm = sanitizeValue(confirmMasterInput.value, 1024, false);
  if (!master || !confirm) {
    showToast('Enter and confirm the master password.', 'warning');
    return;
  }
  if (master !== confirm) {
    showToast('Master passwords do not match.', 'error');
    return;
  }
  if (submit) submit.disabled = true;
  const warning = await createGate.check(master);
  if (submit) submit.disabled = false;
  showCreateWarning(warning || '');
  if (warning) return;
  const initResponse = await sendMessage('INITIALIZE_VAULT', { passphrase: master });
  if (!initResponse?.ok) {
    showToast(initResponse?.error || 'Unable to initialise vault.', 'error');
    return;
  }
  if (initResponse.created === false) {
    state.vaultInitialized = true;
    renderVaultState();
    showToast('Vault already exists. Unlock it with your master password.', 'warning');
    return;
  }
  const timeoutMinutes = state.settings?.vaultTimeout || 15;
  const unlockResponse = await sendMessage('UNLOCK_VAULT', { passphrase: master, timeoutMinutes });
  newMasterInput.value = '';
  confirmMasterInput.value = '';
  createGate.reset();
  if (!unlockResponse?.ok) {
    state.vaultInitialized = true;
    renderVaultState();
    showToast('Vault created. Unlock with your new master password.', 'success');
    return;
  }

  state.vaultInitialized = true;
  state.vaultUnlocked = true;
  state.entries = unlockResponse.data?.entries || [];
  renderVaultState();
  renderEntries();
  resetInactivityTimer();
  showToast('Vault created and unlocked.', 'success');
}
