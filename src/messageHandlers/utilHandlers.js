import { checkPassword, clearHibpCache, hibpCacheStatus } from '../hibp.js';
import { generatePassword } from '../passwordGenerator.js';
import { loadSettings, saveSettings, loadSettingsState, patchSettings } from '../settings.js';
import { validateString, validateConstraints } from '../validation.js';
import * as requests from '../autofill/requests.js';
import * as candidates from '../autofill/candidates.js';
import { copyInBackground } from '../clipboard/service.js';

import { reconfigureTimeout } from '../vault/session.js';

export const utilHandlers = new Map([
  ['PROPOSE_CREDENTIAL', candidates.proposeCandidate],
  ['LIST_SAVE_CANDIDATES', candidates.listCandidates],
  ['REVIEW_SAVE_CANDIDATE', candidates.reviewCandidate],
  ['DISMISS_SAVE_CANDIDATE', candidates.dismissCandidate],
  ['REVIEW_INLINE_CANDIDATE', async (m, sender) => candidates.inlineCandidate(m, sender)],
  ['DISMISS_INLINE_CANDIDATE', async (m, sender) => candidates.inlineCandidate(m, sender, true)],
  ['LOAD_SETTINGS', loadSettingsState],
  ['PUBLIC_SETTINGS', async () => { const s = await loadSettings(); return { settings: { theme: s.theme, clipboardTimeout: s.clipboardTimeout } }; }],
  ['SAVE_SETTINGS', async m => {
    const old = await loadSettings();
    const result = m.patch ? await patchSettings(m.patch, m.expectedRevision) : { settings: await saveSettings(m.settings) };
    if (old.vaultTimeout !== result.settings.vaultTimeout) await reconfigureTimeout(result.settings.vaultTimeout, old.vaultTimeout);
    return { ...await loadSettingsState() };
  }],
  ['GENERATE_PASSWORD', async m => ({ password: await generatePassword(validateConstraints(m.constraints)) })],
  ['HIBP_CACHE_STATUS', hibpCacheStatus],
  ['HIBP_CLEAR_CACHE', async () => { await clearHibpCache(); return {}; }],
  ['HIBP_CHECK', async m => ({ result: await checkPassword(validateString(m.password, 1024, 'password', true)) })],
  ['LIST_SITE_CREDENTIALS', requests.listForOrigin],
  ['REQUEST_AUTOFILL', requests.createRequest],
  ['PROMPT_SAVE_CREDENTIAL', (m, s) => requests.createRequest(m, s, 'save')],
  ['AUTH_REQUEST_DETAILS', requests.requestDetails],
  ['AUTH_REQUEST_COMPLETE', requests.completeRequest],
  ['AUTH_REQUEST_CANCEL', requests.cancelRequest],
  ['AUTH_REQUEST_HANDOFF', requests.handoffSelection],
  ['AUTH_REQUEST_USE_WINDOW', requests.useNativeSelection],
  ['SELECTOR_DETAILS', requests.requestDetails],
  ['SELECTOR_COMPLETE', requests.completeRequest],
  ['SELECTOR_CANCEL', requests.cancelRequest],
  ['SELECTOR_LAYOUT', requests.selectorLayout],
  ['COPY_PASSWORD', async m => { await copyInBackground(validateString(m.value, 1024, 'password', true)); return {}; }],
  ['COPY_INLINE_PASSWORD', async m => { await copyInBackground(validateString(m.value, 1024, 'password', true)); return {}; }]
]);
