import { googleConnectionStatus, connectGoogle, disconnectGoogle, inspectGoogleFiles } from '../sync/googleConnection.js';
import { driveReview } from '../vault/driveReview.js';
import { masterAuthorizationOwner } from '../vault/masterAuthorization.js';
import { validateString, validateMaster } from '../validation.js';
import { driveManagement } from '../sync/driveManagement.js';

// A pasted code may carry its label or line breaks from the page or file. Neither can be part of
// a valid code, and the checksum inside it is still verified in full.
export const kit = value => {
  const text = validateString(value, 512, 'recovery code', true).replace(/\s+/g, '');
  const found = text.match(/SPREC1(?::[A-Za-z0-9_-]+){4}/);
  return found ? found[0] : text.slice(0, 256);
};
const choices = m => ({ operationId: m.operationId, revision: m.revision || undefined, codeConfirmed: m.codeConfirmed === true, localMode: m.localMode || 'none', localPassphrase: m.localPassphrase, retainDevices: m.retainDevices === true });
// The page needs outcomes, not keys, signatures or device public keys.
const result = ({ count, added, remainingVersions, recoveryActive, masterChanged, reviewContent }) => ({ count, added, remainingVersions, recoveryActive, masterChanged, reviewContent });

// authorizeMessage admits these only from the bundled management page. These
// account routes only read Drive. Review routes may commit locally and queue
// signed revisions; no route can open the production write gate.
export const driveHandlers = new Map([
  ['GOOGLE_CONNECTION_STATUS', async () => ({ connection: await googleConnectionStatus() })],
  ['GOOGLE_CONNECT', async () => ({ connection: await connectGoogle() })],
  ['GOOGLE_DISCONNECT', async () => { driveReview.clear(); return { connection: await disconnectGoogle() }; }],
  ['GOOGLE_INSPECT', inspectGoogleFiles],
  ['DRIVE_REVIEW_STATUS', async () => ({ review: await driveReview.status() })],
  ['DRIVE_REVIEW_INSPECT', async (m, s) => driveReview.inspect(masterAuthorizationOwner(m, s), m.token)],
  ['DRIVE_REVIEW_PREVIEW', async (m, s) => driveReview.preview(validateString(m.revision, 64, 'revision', true), masterAuthorizationOwner(m, s), m.token)],
  ['DRIVE_REVIEW_COMMIT', async (m, s) => driveReview.commit(validateString(m.token, 64, 'review', true), masterAuthorizationOwner(m, s), m.decisions)],
  ['DRIVE_REVIEW_CANCEL', async (m, s) => { driveReview.cancel(validateString(m.token, 64, 'review', true), masterAuthorizationOwner(m, s)); return {}; }],
  // Vault, device and recovery management. The controller refuses everything
  // that converts, links or signs a vault while Drive writes are not released.
  ['DRIVE_VAULT_STATUS', async () => ({ drive: await driveManagement.status() })],
  ['DRIVE_VAULT_FIND', async () => driveManagement.find()],
  ['DRIVE_VAULT_CREATE', async m => result(await driveManagement.create(validateMaster(m.passphrase), m))],
  ['DRIVE_VAULT_INSPECT', async (m, s) => driveManagement.inspect(masterAuthorizationOwner(m, s), validateString(m.vaultId, 64, 'vault', true))],
  ['DRIVE_VAULT_CONNECT', async (m, s) => result(await driveManagement.connect(masterAuthorizationOwner(m, s), validateMaster(m.passphrase), m.token, choices(m)))],
  ['DRIVE_VAULT_RECOVER', async (m, s) => result(await driveManagement.recover(masterAuthorizationOwner(m, s), kit(m.code), validateMaster(m.newPassphrase, true), m.token, choices(m)))],
  ['DRIVE_VAULT_RESUME', async () => driveManagement.resume()],
  ['DRIVE_VAULT_LEAVE', async m => { driveReview.clear(); return result(await driveManagement.leave(validateMaster(m.passphrase))); }],
  ['DRIVE_VAULT_PAUSE', async () => { driveReview.clear(); await driveManagement.pause(); return {}; }],
  ['DRIVE_DEVICES_CHECK', async (m, s) => driveManagement.check(masterAuthorizationOwner(m, s))],
  ['DRIVE_DEVICES_ADOPT', async (m, s) => result(await driveManagement.adopt(masterAuthorizationOwner(m, s), validateMaster(m.passphrase), m.token))],
  ['DRIVE_DEVICES_RESOLVE', async (m, s) => result(await driveManagement.resolve(masterAuthorizationOwner(m, s), { ...m, passphrase: validateMaster(m.passphrase), newPassphrase: validateMaster(m.newPassphrase, true), otherPassphrase: m.otherPassphrase ? validateMaster(m.otherPassphrase) : '' }))],
  ['DRIVE_DEVICE_REMOVE', async m => result(await driveManagement.removeDevice(validateMaster(m.passphrase), { ...m, deviceId: validateString(m.deviceId, 64, 'device', true) }))],
  ['DRIVE_PASSWORD_CHANGE', async m => result(await driveManagement.changePassword(validateMaster(m.passphrase), validateMaster(m.newPassphrase, true), m))],
  ['DRIVE_PASSWORD_RECOVER', async m => result(await driveManagement.recoverPassword(kit(m.code), validateMaster(m.newPassphrase, true), m))],
  ['DRIVE_KIT_BEGIN', async (m, s) => driveManagement.beginKit(masterAuthorizationOwner(m, s), validateMaster(m.passphrase), m)],
  ['DRIVE_KIT_ACTIVATE', async (m, s) => result(await driveManagement.activateKit(masterAuthorizationOwner(m, s), { ...m, code: kit(m.code) }))],
  ['DRIVE_KIT_CANCEL', async (m, s) => { driveManagement.cancelKit(masterAuthorizationOwner(m, s), validateString(m.draftId, 64, 'kit', true)); return {}; }],
  ['DRIVE_KIT_DISABLE', async m => result(await driveManagement.disableKit(validateMaster(m.passphrase), m))]
]);
