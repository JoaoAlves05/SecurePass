import { sendMessage } from './modules/messaging.js';
import { initToast, showToast } from './modules/toast.js';
import { applyTheme, watchSystemTheme } from './modules/theme.js';
import { attachGeneratorListeners, syncGeneratorControls } from './modules/generator.js';
import { attachTesterListeners } from './modules/tester.js';
import { attachSettingsListeners, syncSettingsView, initialiseSettings } from './modules/settings.js';
import { renderEntries, handleEntrySubmit, handleUnlock, handleCreateMaster, lockVault } from './modules/vault.js';
import { attachUIListeners, setView, openSettingsPanel, closeModal, openEntryModal } from './modules/ui.js';
import { attachBiometricListeners, syncBiometricView } from './modules/biometricSetup.js';
import { attachVaultUnlockListeners } from './modules/vaultUnlock.js';
import { attachDataListeners } from './modules/dataManagement.js';
import { refreshCandidates, attachCandidateListeners } from './modules/candidates.js';
import { attachManagementListeners } from './modules/management.js';
import { attachMasterPasswordListeners } from './modules/masterPassword.js';
import { attachSettingsNavigation } from './modules/settingsNavigation.js';

import { state } from './state.js';
import { resetInactivityTimer, clearSensitiveUI, refreshState } from './modules/vaultSession.js';
const $ = id => document.getElementById(id);

async function initialise() {
  initToast($('toast'));
  setView('tester');
  const managementMode = new URL(location.href).searchParams.get('manage') === '1';
  document.body.classList.toggle('management-mode', managementMode);
  const response = await sendMessage('LOAD_SETTINGS');
  if (!response.ok) { showToast(response.error, 'error'); return; }
  initialiseSettings(response);
  applyTheme(state.settings.theme); watchSystemTheme(() => state.settings.theme);
  document.addEventListener('vault-entries-changed', renderEntries);
  attachCandidateListeners(); attachUIListeners(); attachVaultUnlockListeners(); attachGeneratorListeners(); attachTesterListeners(); attachSettingsListeners(); attachBiometricListeners(); attachDataListeners(); attachManagementListeners(); attachSettingsNavigation(); attachMasterPasswordListeners();
  $('dismissCheckpointNotice').addEventListener('click', async () => {
    if ((await sendMessage('DISMISS_CHECKPOINT_NOTICE')).ok) $('checkpointNotice').hidden = true;
  });
  // Unlocking is what removes them, so the notice is looked up whenever the vault opens.
  document.addEventListener('vault-ui-state', async () => {
    if (!state.vaultUnlocked) return;
    const answer = await sendMessage('VAULT_STATUS');
    if (answer.ok) $('checkpointNotice').hidden = !answer.status.checkpointsRemoved;
  });
  $('addEntry').addEventListener('click', () => openEntryModal());
  $('lockVault').addEventListener('click', () => lockVault(true));
  $('vaultSearch').addEventListener('input', event => { state.filter = event.target.value; renderEntries(); resetInactivityTimer(); });
  $('searchToggle').addEventListener('click', () => {
    const container = document.querySelector('.search-container');
    container.classList.toggle('active');
    if (container.classList.contains('active')) $('vaultSearch').focus();
    else { state.filter = ''; $('vaultSearch').value = ''; renderEntries(); }
  });
  const forms = { entryForm: handleEntrySubmit, unlockForm: handleUnlock, createMasterForm: handleCreateMaster };
  for (const [id, handler] of Object.entries(forms)) $(id).addEventListener('submit', async event => {
    event.preventDefault();
    const submit = $(id).querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    try { await handler(event); } catch (error) { showToast(error.message, 'error'); }
    finally { submit.disabled = false; }
  });
  syncGeneratorControls(); syncSettingsView();
  $('openManagement').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL(`popup/popup.html?manage=1${location.hash}`) }));
  if (managementMode) { openSettingsPanel(); $('openManagement').hidden = true; document.title = 'SecurePass · Vault management'; }
  if (response.repaired?.length) showToast('Some invalid preferences were replaced with safe defaults. Review your settings.', 'warning');
  document.querySelector('.app-version').textContent = `v${chrome.runtime.getManifest().version}`;
  chrome.runtime.onMessage.addListener(message => {
    if (message.type === 'VAULT_LOCKED') clearSensitiveUI();
    if (message.type === 'VAULT_ENTRIES_CHANGED') refreshState().catch(() => {});
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshState().catch(() => clearSensitiveUI()); });
  let refreshing = false;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings && !refreshing) {
      refreshing = true;
      setTimeout(async () => {
        try { const current = await sendMessage('LOAD_SETTINGS'); if (current.ok) { initialiseSettings(current); applyTheme(state.settings.theme); syncSettingsView(); } document.dispatchEvent(new CustomEvent('management-refresh')); await refreshState(); }
        finally { refreshing = false; }
      }, 100);
    }
  });
  await refreshState(); await refreshCandidates();
}
initialise().catch(error => { initToast($('toast')); showToast(error.message, 'error'); });
