import { checked, runManagement } from './management.js';
import { requestOperation } from './operationDialog.js';
import { showToast } from './toast.js';
import { state } from '../state.js';
import { refreshGoogleView } from './drive.js';

const $ = id => document.getElementById(id);
const clientId = crypto.randomUUID();
const ask = (type, payload = {}) => checked(type, { clientId, ...payload });
let drive; let sequence = 0;
let CHROME_SYNC_INTRO = '';
const ACTIONS = ['driveResume', 'driveCreate', 'driveJoin', 'driveCheck', 'driveKit', 'driveKitDisable', 'drivePassword', 'driveForgot', 'driveLeave', 'drivePause'];
const password = (name, label, hint) => ({ name, label, type: 'password', hint });
const NEW_PASSWORD = [{ ...password('next', 'New master password', 'At least 16 characters. A long, unique passphrase is a good choice.'), minLength: 16 }, password('confirmation', 'Confirm new master password')];
const matching = values => { if (values.next !== values.confirmation) throw new Error('The new passwords do not match. Nothing was changed.'); };
const ERRORS = {
  'authentication-required': 'Google needs you to sign in again. Disconnect and connect your account.',
  'permission-denied': 'Google refused access. Disconnect and connect your account again.',
  'account-changed': 'A different Google account is signed in. Connect the account that holds this vault.',
  'binding-changed': 'The Google connection changed. Check it and try again.',
  capacity: 'Your Google storage is full. Free some space; your changes are saved here.',
  'temporarily-unavailable': 'Google Drive is temporarily unavailable. Try again later.',
  'connection-interrupted': 'Could not reach Google Drive. Check your network and try again.'
};
const explain = error => new Error(Object.entries(ERRORS).find(([code]) => error.message.includes(`Drive request failed: ${code}`))?.[1] || error.message.replace(/^Drive request failed: .*/, 'Google Drive could not complete this request. Nothing was changed here.'));
const request = async (type, payload) => { try { return await ask(type, payload); } catch (error) { throw explain(error); } };
// Reviews live in the background worker, which Chrome stops when idle.
async function attended(task) {
  const timer = setInterval(() => { ask('GOOGLE_CONNECTION_STATUS').catch(() => {}); }, 20000);
  try { return await task(); } finally { clearInterval(timer); }
}
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
function deviceName({ id, current }) {
  const [os, ...rest] = id.split('-'); const names = { mac: 'Mac', win: 'Windows', linux: 'Linux', cros: 'ChromeOS', android: 'Android' };
  return `${names[os] || 'Device'} ${(names[os] ? rest.join('') : id).slice(0, 8)}${current ? ' (this device)' : ''}`;
}
function statusText() {
  if (!drive.linked) return drive.hasVault ? 'This vault is only on this device.' : 'There is no vault on this device yet.';
  if (drive.removed) return 'This device was removed from the vault. Its local copy is still here, but changes are not sent.';
  const waiting = drive.pending ? ` ${plural(drive.pending, 'change is', 'changes are')} waiting to be sent.` : '';
  if (drive.paused) return `Syncing is paused. Changes are saved only on this device.${waiting}`;
  if (drive.crowded) return `Many changes are waiting. New ones are saved on this device until you resume.${waiting}`;
  if (drive.blocked) return `Sending stopped. ${ERRORS[drive.errorCode] || 'Check the Google connection, then resume syncing.'}${waiting}`;
  return drive.pending ? `Saved on this device.${waiting}` : 'All changes on this device have been sent.';
}
function render() {
  const visible = Boolean(drive?.available && (drive.connected || drive.linked));
  $('driveVault').hidden = !visible; state.driveLinked = Boolean(drive?.linked);
  // A vault kept in Google Drive cannot also be published through Chrome Sync, so those options only add noise.
  $('chromeSyncHeading').hidden = $('chromeSyncCard').hidden = Boolean(drive?.linked);
  if (!CHROME_SYNC_INTRO) CHROME_SYNC_INTRO = $('chromeSyncIntro').textContent;
  $('chromeSyncIntro').textContent = drive?.available ? 'Older method. Google Drive above sends changes automatically and is the better choice for new setups. Restoring or combining Chrome copies on another device is manual.' : CHROME_SYNC_INTRO;
  $('driveAvailability').textContent = drive?.available ? 'Keep one encrypted vault on all your devices. Google cannot read it.' : 'Check your Google connection. Vault synchronization is not available yet.';
  if (!visible) { $('driveDevices').replaceChildren(); return; }
  $('driveVaultStatus').textContent = statusText();
  const active = drive.linked && !drive.removed; const open = active && drive.unlocked && drive.connected;
  const show = {
    driveCreate: !drive.linked && drive.hasVault && drive.connected, driveJoin: !drive.linked && drive.connected,
    driveResume: open && (drive.paused || drive.crowded || drive.blocked), driveCheck: open && !drive.paused,
    driveKit: open && !drive.recoveryActive, driveKitDisable: open && drive.recoveryActive, drivePassword: open && !drive.paused, driveLeave: open, drivePause: active && !drive.paused,
    driveForgot: active && !drive.unlocked && drive.recoveryActive && drive.connected
  };
  for (const id of ACTIONS) $(id).hidden = !show[id];
  // Rarely needed actions stay one click away instead of crowding the panel.
  $('driveMore').hidden = !['driveCheck', 'driveKitDisable', 'driveLeave', 'drivePause'].some(id => show[id]);
  $('driveDevicesGroup').hidden = !drive.linked; $('driveSecurityCode').textContent = drive.securityCode || '';
  $('driveDevices').replaceChildren(...(drive.devices || []).map(device => {
    const item = document.createElement('li'); const name = document.createElement('span'); name.textContent = deviceName(device); item.append(name);
    if (!device.current && open) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'secondary compact-btn'; button.textContent = 'Remove'; button.setAttribute('aria-label', `Remove ${deviceName(device)}`);
      button.addEventListener('click', () => runManagement(() => removeDevice(device))); item.append(button);
    }
    return item;
  }));
}
async function refresh() {
  const current = ++sequence;
  let next = null;
  try { next = (await ask('DRIVE_VAULT_STATUS')).drive; } catch { /* Unknown is shown as unavailable, never as an empty account. */ }
  if (current !== sequence || JSON.stringify(next) === JSON.stringify(drive)) return;
  const wasLinked = Boolean(drive?.linked); drive = next; render();
  if (wasLinked !== Boolean(drive?.linked)) refreshGoogleView().catch(() => {});
}
function notice(text = '') { $('driveVaultNotice').textContent = text; $('driveVaultNotice').hidden = !text; if (text) $('driveVaultNotice').focus(); }

async function create() {
  const { vaults } = await request('DRIVE_VAULT_FIND'); const operationId = crypto.randomUUID();
  const result = await requestOperation({
    title: 'Set up this vault', confirmLabel: 'Set up vault', busyLabel: 'Setting up…',
    description: 'SecurePass encrypts your vault before sending it. The same master password opens it on your other devices.',
    notice: vaults.length ? { title: 'This account already has a vault', text: 'To use that vault here, cancel and choose “Connect an existing vault”. Setting up this one keeps both, separately.' } : undefined,
    fields: [password('passphrase', 'Master password'), ...(vaults.length ? [{ name: 'separate', label: 'Keep this as a separate vault', type: 'checkbox' }] : [])],
    submit: values => request('DRIVE_VAULT_CREATE', { passphrase: values.passphrase, operationId, acknowledgeOthers: values.separate === 'yes' })
  });
  if (result) showToast('Vault set up. Create a recovery kit in case you forget the password.', 'success');
}
async function join() {
  const { vaults } = await request('DRIVE_VAULT_FIND'); const ready = vaults.filter(value => value.managed);
  if (!ready.length) { notice(vaults.length ? 'A vault was found, but it is still being set up on another device. Open SecurePass there and try again.' : 'No SecurePass vault was found in this Google account. Check that you connected the right account.'); return; }
  await attended(async () => {
    let { vaultId } = ready[0];
    if (ready.length > 1) {
      const choice = await requestOperation({ title: 'Choose a vault', description: 'This Google account has more than one vault. They are separate and may have different passwords.', worksLocked: true,
        fields: [{ name: 'vaultId', label: 'Vault', options: ready.map(value => ({ value: value.vaultId, label: `Vault ${value.vaultId.slice(0, 8)}, ${plural(value.versions, 'saved version', 'saved versions')}` })) }] });
      if (!choice) return; vaultId = choice.vaultId;
    }
    const found = await request('DRIVE_VAULT_INSPECT', { vaultId }); let useKit = false; const operationId = crypto.randomUUID();
    if (found.recoveryAvailable) {
      const choice = await requestOperation({ title: 'Open this vault', description: 'Choose how to prove that this vault is yours.', worksLocked: true,
        fields: [{ name: 'method', label: 'Open with', options: [{ value: 'password', label: 'Master password' }, { value: 'kit', label: 'Recovery kit' }] }] });
      if (!choice) return; useKit = choice.method === 'kit';
    }
    const result = await requestOperation({
      title: useKit ? 'Recover this vault' : 'Connect this vault', confirmLabel: useKit ? 'Recover vault' : 'Connect vault', busyLabel: 'Opening vault…', worksLocked: true, layout: 'recovery',
      description: useKit ? 'Enter the code you saved and choose a new master password. The code works once.' : 'Enter the master password of the vault in Google Drive.',
      details: [{ label: 'Security code', value: found.securityCode }, { label: 'Devices', value: String(found.devices) }],
      notice: { title: 'Compare the security code', text: 'On a device that already uses this vault, open Settings, Advanced, Google Drive. Stop if the codes differ. Without another device, SecurePass cannot confirm that Google Drive returned the latest vault.' },
      fields: [
        ...(useKit ? [{ name: 'code', label: 'Recovery code', maxLength: 256 }, ...NEW_PASSWORD] : [password('passphrase', 'Master password of that vault')]),
        ...(found.versions.length > 1 ? [{ name: 'revision', label: 'Version to open first', hint: 'The others stay available to combine afterwards.', options: found.versions.map(value => ({ value: value.revision, label: new Date(value.updatedAt).toLocaleString() })) }] : []),
        ...(drive.hasVault ? [{ name: 'localMode', label: 'Vault already on this device', options: [{ value: 'combine', label: 'Add its logins to the connected vault' }, { value: 'archive', label: 'Keep it only as a recoverable copy' }] }, password('localPassphrase', 'Master password of this device’s vault', 'A copy stays in Backups & recovery, protected by the connected vault’s password.')] : []),
        ...(useKit ? [{ name: 'retainDevices', label: 'Keep the other devices connected', type: 'checkbox', required: false }] : []),
        { name: 'confirmed', label: 'The code matches, or I have no other device to compare', type: 'checkbox' }
      ],
      submit: values => {
        const common = { token: found.token, operationId, codeConfirmed: values.confirmed === 'yes', revision: values.revision, localMode: values.localMode, localPassphrase: values.localPassphrase };
        if (!useKit) return request('DRIVE_VAULT_CONNECT', { ...common, passphrase: values.passphrase });
        matching(values); return request('DRIVE_VAULT_RECOVER', { ...common, code: values.code, newPassphrase: values.next, retainDevices: values.retainDevices === 'yes' });
      }
    });
    if (!result) return;
    showToast(useKit ? 'Vault recovered. Your old code no longer works; create a new recovery kit.' : `Vault connected with ${plural(result.count, 'login', 'logins')}.`, 'success');
    if (result.remainingVersions) notice('Other versions of this vault exist. Choose “Review Drive copies” to combine them.');
  });
}
async function check() {
  notice(); const found = await request('DRIVE_DEVICES_CHECK');
  if (found.relation === 'fork') {
    const operationId = crypto.randomUUID();
    const result = await requestOperation({
      title: found.remaining ? 'Several devices changed this vault' : 'Two devices changed this vault', confirmLabel: 'Keep both changes', busyLabel: 'Resolving…', description: `Device or password changes were made in ${found.remaining ? 'several places' : 'two places'} at the same time. ${found.remaining ? 'They are joined two at a time, and every change is kept. This step joins this device with one other.' : 'Both sets of logins are kept.'} Choose a new master password for every device.`,
      notice: { title: 'Removed devices stay removed', text: 'A device that either side removed will not be connected again.' },
      fields: [password('passphrase', 'Master password on this device'), ...(found.keysDiffer ? [password('otherPassphrase', 'Master password set on the other device')] : []), ...NEW_PASSWORD],
      submit: values => { matching(values); return request('DRIVE_DEVICES_RESOLVE', { token: found.token, operationId, passphrase: values.passphrase, otherPassphrase: values.otherPassphrase, newPassphrase: values.next }); }
    });
    if (result) { showToast('Both changes were kept. Use the new password on your other devices.', 'success'); if (result.remaining) notice('Another change is still waiting. Choose “Check for changes” again to join it.'); else if (result.reviewContent) notice('Choose “Review Drive copies” to combine the logins saved on the other device.'); }
    return;
  }
  if (found.relation === 'remote-ahead') {
    const result = await requestOperation({ title: 'Update this device', confirmLabel: 'Update', busyLabel: 'Updating…', description: 'Another device changed the connected devices, recovery kit or master password. Enter the current master password. If it was changed, use the new one.', fields: [password('passphrase', 'Current master password')],
      submit: values => request('DRIVE_DEVICES_ADOPT', { token: found.token, passphrase: values.passphrase }) });
    if (!result) return; showToast(result.masterChanged ? 'Updated. This device now uses the new master password.' : 'This device is up to date with your other devices.', 'success');
  }
  return true;
}
async function removeDevice(device) {
  const operationId = crypto.randomUUID(); const { head } = drive;
  const result = await requestOperation({ title: `Remove ${deviceName(device)}?`, danger: true, confirmLabel: 'Remove device', busyLabel: 'Removing…', cancelOnLock: true,
    description: 'SecurePass will refuse new changes from this device.', notice: { title: 'It keeps what it already has', text: 'If the device was lost or stolen, also change the master password everywhere and replace your most important passwords.' },
    fields: [password('passphrase', 'Master password')], submit: values => request('DRIVE_DEVICE_REMOVE', { deviceId: device.id, expectedHead: head, operationId, passphrase: values.passphrase }) });
  if (result) showToast('Device removed.', 'success');
}
function saveCode(code) {
  const now = new Date(); const pad = value => String(value).padStart(2, '0'); const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  // Every new code replaces the previous one, so each file says when it was made.
  const url = URL.createObjectURL(new Blob([`SecurePass recovery kit\nCreated ${now.toLocaleString()}\n\nAnyone with this code can open your vault. Keep it offline, outside this Google account. Only the most recent kit works.\n\n${code}\n`], { type: 'text/plain' }));
  const link = document.createElement('a'); link.href = url; link.download = `SecurePass-recovery-kit-${stamp}.txt`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function createKit() {
  const draftId = crypto.randomUUID(); const operationId = crypto.randomUUID(); const expectedHead = drive.head;
  await attended(async () => {
    let finished = false;
    try {
      const draft = await requestOperation({ title: 'Create a recovery kit', confirmLabel: 'Create code', busyLabel: 'Creating…', cancelOnLock: true, description: 'The kit is a code that opens your vault without the master password. Print it or save it outside this computer.', fields: [password('passphrase', 'Master password')],
        submit: values => request('DRIVE_KIT_BEGIN', { draftId, operationId, expectedHead, passphrase: values.passphrase }) });
      if (!draft) return;
      const result = await requestOperation({
        title: 'Save your recovery code', confirmLabel: 'Turn on recovery kit', busyLabel: 'Testing the code…', cancelOnLock: true, layout: 'recovery', description: 'This code is shown only once. Save it, then enter it from the copy you saved.',
        details: [{ label: 'Recovery code', value: draft.code }], notice: { title: 'Treat it like your master password', text: 'Anyone with this code and access to your Google Drive can open the vault.' },
        action: { label: 'Save as a file', run: () => saveCode(draft.code) },
        fields: [{ name: 'code', label: 'Enter the saved code', maxLength: 256 }, { name: 'saved', label: 'I saved this code outside SecurePass and Google Drive', type: 'checkbox' }],
        submit: values => request('DRIVE_KIT_ACTIVATE', { draftId, operationId, expectedHead, code: values.code, saved: values.saved === 'yes' })
      });
      if (result) { finished = true; showToast('Recovery kit turned on.', 'success'); }
    } finally { if (!finished) await ask('DRIVE_KIT_CANCEL', { draftId }).catch(() => {}); }
  });
}
async function disableKit() {
  const operationId = crypto.randomUUID(); const expectedHead = drive.head;
  const result = await requestOperation({ title: 'Turn off the recovery kit?', danger: true, confirmLabel: 'Turn off', busyLabel: 'Turning off…', cancelOnLock: true, description: 'Without a kit, a forgotten master password cannot be recovered. If someone saw the code, also change the master password everywhere.', fields: [password('passphrase', 'Master password')],
    submit: values => request('DRIVE_KIT_DISABLE', { operationId, expectedHead, passphrase: values.passphrase }) });
  if (result) showToast('Recovery kit turned off.', 'success');
}
async function replacePassword(withKit) {
  const operationId = crypto.randomUUID(); const expectedHead = drive.head;
  const result = await requestOperation({
    title: withKit ? 'Use a recovery kit' : 'Change master password everywhere', confirmLabel: 'Change password', busyLabel: 'Changing…', worksLocked: withKit, cancelOnLock: !withKit, layout: 'recovery',
    description: withKit ? 'Enter the code you saved and choose a new master password. The code works once.' : 'Your other devices will ask for the new password the next time they check for changes.',
    notice: { title: 'Older copies keep the old password', text: 'Backups or copies made before this change can still be opened with the previous password. Biometric unlock must be set up again.' },
    fields: [withKit ? { name: 'code', label: 'Recovery code', maxLength: 256 } : password('passphrase', 'Current master password'), ...NEW_PASSWORD, { name: 'removeOthers', label: 'Remove all other devices', type: 'checkbox', required: false }, { name: 'separate', label: 'Continue even if Google Drive has changes not combined here', type: 'checkbox', required: false }],
    submit: values => {
      matching(values); const common = { operationId, expectedHead, newPassphrase: values.next, removeOthers: values.removeOthers === 'yes', acknowledgeUnreviewed: values.separate === 'yes' };
      return withKit ? request('DRIVE_PASSWORD_RECOVER', { ...common, code: values.code }) : request('DRIVE_PASSWORD_CHANGE', { ...common, passphrase: values.passphrase });
    }
  });
  if (result) showToast(`Master password changed.${!result.recoveryActive ? ' Create a recovery kit for the new password.' : ''}`, 'success');
}
async function leave() {
  const result = await requestOperation({ title: 'Move to another Google account', danger: true, confirmLabel: 'Leave this vault', busyLabel: 'Moving…', cancelOnLock: true,
    description: 'Your logins are copied into a new vault on this device that is not linked to Google Drive.',
    notice: { title: 'Do this on every device', text: 'The vault in the old Google account is not changed or deleted, and stays here as a recoverable copy. Afterwards connect the other Google account, set up the vault on one device, and connect the others to it. Biometric unlock must be set up again.' },
    fields: [password('passphrase', 'Master password')], submit: values => request('DRIVE_VAULT_LEAVE', { passphrase: values.passphrase }) });
  if (result) { showToast(`Vault moved out with ${plural(result.count, 'login', 'logins')}.`, 'success'); notice('Disconnect Google, connect the other account, then choose “Set up this vault”.'); }
}
const handlers = {
  driveCreate: create, driveJoin: join, driveCheck: check, driveKit: createKit, driveKitDisable: disableKit, drivePassword: () => replacePassword(false), driveForgot: () => replacePassword(true), driveLeave: leave,
  driveResume: async () => { await request('DRIVE_VAULT_RESUME'); showToast('Syncing resumed.', 'success'); },
  drivePause: async () => { await request('DRIVE_VAULT_PAUSE'); showToast('Syncing paused. Your vault stays on this device.', 'info'); }
};
export function attachDriveVaultListeners() {
  for (const [id, task] of Object.entries(handlers)) $(id).addEventListener('click', async () => {
    let reviewCopies = false;
    await runManagement(async () => {
      notice(); $(id).setAttribute('aria-busy', 'true');
      try { reviewCopies = await task() === true; } catch (error) { notice(explain(error).message); } finally { $(id).removeAttribute('aria-busy'); await refresh(); }
    });
    if (reviewCopies && !$('driveMergeTools').hidden) $('inspectDriveCopies').click();
  });
  for (const event of ['management-refresh', 'vault-ui-state', 'vault-ui-locked', 'vault-entries-changed', 'google-connection-changed']) document.addEventListener(event, refresh);
  document.addEventListener('settings-section-changed', event => { if (event.detail.id === 'advancedSection') refresh(); });
  setInterval(() => { if (!document.hidden && drive?.linked && !$('driveVault').hidden && !$('advancedSection').hidden) refresh(); }, 5000);
  refresh();
}
