import { assessStrength, createLatestAssessment } from '../../src/strength/client.js';
import { crackTime } from '../../src/strength/crackTime.js';
import { sendMessage } from './messaging.js';
import { showToast } from './toast.js';
import { detectActiveOrigin, openEntryModal } from './ui.js';
import { copyToClipboard } from '../../src/utils/clipboard.js';

const passwordInput = document.getElementById('passwordInput');
const strengthBar = document.getElementById('strengthBar');
const strengthVerdict = document.getElementById('strengthVerdict');
const detailEl = document.getElementById('strengthDetail');
const suggestionsList = document.getElementById('suggestionsList');
const suggestionsEmpty = document.getElementById('suggestionsEmpty');
const hibpStatus = document.getElementById('hibpStatus');
const hibpButton = document.getElementById('checkHibp');
const copyTestPasswordBtn = document.getElementById('copyTestPassword');
const saveTestedBtn = document.getElementById('saveTested');

const LOOKS = {
  Weak: { width: 25, color: 'linear-gradient(90deg, #ef4444, #dc2626)', badge: 'badge-weak' },
  Fair: { width: 50, color: 'linear-gradient(90deg, #f97316, #f59e0b)', badge: 'badge-medium' },
  Strong: { width: 75, color: 'linear-gradient(90deg, #84cc16, #16a34a)', badge: 'badge-strong' },
  Excellent: { width: 100, color: 'linear-gradient(90deg, #22c55e, #16a34a)', badge: 'badge-strong' }
};
const REUSE_TIP = 'Use a unique password for every account. This local estimate cannot detect breaches or reuse.';
const latest = createLatestAssessment(assessStrength);

function toggleCollapsible(button) {
  if (!button) return;
  const targetId = button.getAttribute('data-toggle-target');
  if (!targetId) return;
  const target = document.getElementById(targetId);
  if (!target) return;
  const isExpanded = button.getAttribute('aria-expanded') === 'true';
  const nextState = !isExpanded;
  button.setAttribute('aria-expanded', String(nextState));
  target.hidden = !nextState;
  // Update label handled in caller if needed
}

function view(password, result) {
  if (!password) return { ...LOOKS.Weak, width: 6, verdict: 'Weak', detail: '', suggestions: [] };
  if (!result) return { width: 0, color: 'none', badge: 'badge-medium', verdict: 'Unavailable', detail: 'No strength estimate', suggestions: [REUSE_TIP] };
  const time = `Estimated time to crack: ${crackTime(result.guessesLog10)}`;
  return { ...LOOKS[result.verdict], verdict: result.verdict, detail: result.truncated ? `${time} (first 32 characters)` : time, suggestions: [...result.suggestions, REUSE_TIP] };
}

function renderStrength({ width, color, badge, verdict, detail, suggestions }) {
  if (strengthBar) {
    strengthBar.style.width = `${width}%`;
    strengthBar.style.background = color;
  }
  if (strengthVerdict) {
    strengthVerdict.textContent = verdict;
    strengthVerdict.classList.remove('badge-weak', 'badge-medium', 'badge-strong');
    strengthVerdict.classList.add(badge);
  }
  if (detailEl) detailEl.textContent = detail;

  if (suggestionsList) {
    suggestionsList.innerHTML = '';
    if (suggestions.length) {
      if (suggestionsEmpty) suggestionsEmpty.classList.add('hidden');
      suggestionsList.classList.add('visible');
      suggestions.forEach(tip => {
        const li = document.createElement('li');
        li.textContent = tip;
        suggestionsList.appendChild(li);
      });
    } else {
      suggestionsList.classList.remove('visible');
      if (suggestionsEmpty) suggestionsEmpty.classList.remove('hidden');
    }
  }

  const tipsToggle = document.querySelector('[data-toggle-target="tipsContent"]');
  const tipsContent = document.getElementById('tipsContent');
  if (tipsToggle && tipsContent) {
    const wasExpanded = tipsToggle.getAttribute('aria-expanded') === 'true';
    if (suggestions.length) {
      if (!wasExpanded) {
        toggleCollapsible(tipsToggle);
        tipsToggle.dataset.autoOpened = 'true';
      }
    } else {
      if (tipsToggle.dataset.autoOpened === 'true' && wasExpanded) {
        toggleCollapsible(tipsToggle);
      }
      delete tipsToggle.dataset.autoOpened;
    }
  }
}

export function updateStrength(password) {
  if (!password) {
    latest.cancel();
    renderStrength(view(password));
    return;
  }
  latest.update(password, result => renderStrength(view(password, result)));
}

function setLoading(button, loading) {
  if (!button) return;
  button.disabled = loading;
  button.dataset.loading = loading;
}

export async function saveTestedToVault() {
  if (!passwordInput || !passwordInput.value) {
    showToast('Enter a password first.', 'warning');
    return;
  }
  await openEntryModal({
    id: null,
    site: await detectActiveOrigin(),
    username: '',
    password: passwordInput.value,
    notes: ''
  });
}

export function attachTesterListeners() {
  const togglePasswordBtn = document.getElementById('togglePassword');
  if (togglePasswordBtn && passwordInput) {
    togglePasswordBtn.addEventListener('click', () => {
      const visible = passwordInput.type === 'password';
      passwordInput.type = visible ? 'text' : 'password';
      togglePasswordBtn.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
      togglePasswordBtn.setAttribute('title', visible ? 'Hide password' : 'Show password');
      togglePasswordBtn.setAttribute('aria-pressed', String(visible));
    });
  }

  if (passwordInput) {
    passwordInput.addEventListener('input', event => {
      updateStrength(event.target.value);
      if (hibpStatus) {
        hibpStatus.textContent = 'Not checked yet.';
        hibpStatus.className = 'text-muted';
      }
    });
  }

  if (copyTestPasswordBtn) {
    copyTestPasswordBtn.addEventListener('click', async () => {
      if (!passwordInput || !passwordInput.value) {
        showToast('Enter a password first.', 'warning');
        return;
      }
      const ok = await copyToClipboard(passwordInput.value);
      if (ok) {
        showToast('Password copied.', 'success');
      } else {
        showToast('Clipboard unavailable.', 'warning');
      }
    });
  }

  if (hibpButton) {
    hibpButton.addEventListener('click', async () => {
      if (!passwordInput || !passwordInput.value) {
        showToast('Enter a password to check.', 'warning');
        return;
      }
      setLoading(hibpButton, true);
      if (hibpStatus) {
        hibpStatus.textContent = 'Checking…';
        hibpStatus.className = 'text-muted';
      }

      const checkedPassword = passwordInput.value;
      const response = await sendMessage('HIBP_CHECK', { password: checkedPassword });
      setLoading(hibpButton, false);
      if (passwordInput.value !== checkedPassword) return;

      if (!response?.ok) {
        if (hibpStatus) {
          hibpStatus.textContent = response?.error || 'Could not check breaches.';
          hibpStatus.className = 'text-warning';
        }
        return;
      }

      if (response.result?.compromised) {
        if (hibpStatus) {
          hibpStatus.innerHTML = `<strong class="breach-count">${response.result.count.toLocaleString()}</strong> breaches found`;
          hibpStatus.className = 'text-default';
        }
        showToast(`Password found in ${response.result.count.toLocaleString()} breaches!`, 'error');
      } else {
        if (hibpStatus) {
          hibpStatus.textContent = 'No known breaches found.';
          hibpStatus.className = 'text-success';
        }
        showToast('Password not found in breaches.', 'success');
      }
    });
  }

  if (saveTestedBtn) {
    saveTestedBtn.addEventListener('click', saveTestedToVault);
  }
}
