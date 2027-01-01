import * as vault from '../cryptoVault.js';
import { createVaultBackup, validateMaster, validateBackupPassword, validateString, validateEntry } from '../validation.js';
import { encryptBackupPayload } from '../backupCrypto.js';
import { wipeDevice } from '../vault/recovery.js';

import { previewBackup, commitBackup } from '../vault/backupService.js';
import { masterAuthorizationOwner, cancelMasterAuthorization } from '../vault/masterAuthorization.js';
import { withVaultLock } from '../vault/queue.js';
import { copyInBackground } from '../clipboard/service.js';
import { checkpointStatus, unlockCheckpoint, previewCheckpoint, recoverCheckpoint, removeCheckpoints, clearCheckpointPreviews } from '../vault/checkpoints.js';

const historyTarget = m => [validateString(m.accountId, 64, 'id', true),
  m.versionId === undefined ? undefined : validateString(m.versionId, 64, 'version', true), validateString(m.field, 16, 'field', true)];

export const vaultHandlers = new Map([
  ['VAULT_STATUS', async () => withVaultLock(async () => ({ status: await vault.vaultStatus() }))],
  ['INITIALIZE_VAULT', async m => ({ created: await vault.initializeVault(validateMaster(m.passphrase, true)) })],
  ['UNLOCK_VAULT', async m => ({ data: await vault.unlockVault(validateMaster(m.passphrase)) })],
  ['LOCK_VAULT', async () => { await vault.lockVault(); return {}; }],
  ['LIST_CREDENTIALS', async () => withVaultLock(async () => ({ ...await vault.vaultStatus(), entries: await vault.listCredentials() }))],
  ['STORE_CREDENTIAL', async m => {
    const report = {};
    const entry = await vault.storeCredential(validateEntry(m.entry), report);
    return { entry, ...report };
  }],
  ['UPDATE_CREDENTIAL', async m => {
    const report = {};
    const entry = await vault.updateCredential(validateString(m.id, 64, 'id', true), validateEntry(m.updates, true), report);
    return { entry, ...report };
  }],
  ['DELETE_CREDENTIAL', async m => { const report = {}; await vault.deleteCredential(validateString(m.id, 64, 'id', true), report); return report; }],
  ['HISTORY_LIST', async () => vault.historyList()],
  ['HISTORY_VERSIONS', async m => vault.historyVersions(validateString(m.accountId, 64, 'id', true))],
  ['HISTORY_RESTORE', async m => {
    const report = {};
    const result = await vault.restoreAccountVersion(validateString(m.accountId, 64, 'id', true), validateString(m.versionId, 64, 'version', true),
      validateString(m.expectedRevision, 64, 'revision', true), { allowDuplicate: m.allowDuplicate === true, report });
    return { ...result, ...report };
  }],
  ['HISTORY_REVEAL', async m => ({ value: await vault.historyValue(...historyTarget(m)) })],
  ['HISTORY_COPY', async m => {
    const value = await vault.historyValue(...historyTarget(m));
    if (!value) throw new Error('There is nothing to copy.');
    await copyInBackground(value);
    return {};
  }],
  ['HISTORY_REMOVE', async m => {
    await vault.removeFromHistory(validateString(m.accountId, 64, 'id', true), validateString(m.expectedRevision, 64, 'revision', true));
    return {};
  }],
  ['LAST_CHANGE_REVIEW', async () => vault.reviewLastChange()],
  ['LAST_CHANGE_UNDO', async m => vault.undoLastChange(validateString(m.id, 64, 'id', true), validateString(m.expectedRevision, 64, 'revision', true))],
  ['CLEAR_HISTORY', async m => { await removeCheckpoints(validateMaster(m.passphrase), m.expectedRevision); return {}; }],
  ['KEEP_ALIVE', async () => ({ alive: await vault.keepAlive() })],
  ['AUTHORIZE_MASTER_PASSWORD', async (m, s) => {
    const owner = masterAuthorizationOwner(m, s);
    const { authorization, expiresAt } = await vault.unlockVault(validateMaster(m.passphrase), owner);
    return { authorization, expiresAt };
  }],
  ['CANCEL_MASTER_PASSWORD', async (m, s) => {
    const owner = masterAuthorizationOwner(m, s);
    if (typeof m.authorization !== 'string' || m.authorization.length > 64) throw new Error('Invalid authorization.');
    await withVaultLock(() => cancelMasterAuthorization(owner, m.authorization));
    return {};
  }],
  ['CHANGE_MASTER_PASSWORD', async (m, s) => {
    return vault.changeMasterPasswordAuthorized(m.authorization, validateMaster(m.newPassphrase, true), masterAuthorizationOwner(m, s));
  }],
  ['EXPORT_VAULT', async m => {
    const state = await vault.requireVault();
    const data = await encryptBackupPayload(createVaultBackup(state.entries), validateBackupPassword(m.backupPassword, true));
    vault.assertVaultGeneration(state.epoch);
    return { data, encrypted: true };
  }],
  ['PREVIEW_BACKUP', async m => previewBackup(m.data, m.backupPassword, m.strategy)],
  ['COMMIT_BACKUP', commitBackup],
  ['CLEAR_VAULT_ENTRIES', async m => {
    const report = {};
    await vault.clearVaultEntries(m.passphrase, m.expectedRevision, report);
    return report;
  }],
  ['WIPE_DEVICE', async m => { await wipeDevice(m.passphrase, { force: m.force === true, confirmation: m.confirmation }); return {}; }],
  ['RECOVERY_ARCHIVE_STATUS', async () => ({ snapshots: await checkpointStatus() })],
  ['UNLOCK_CHECKPOINT', async m => unlockCheckpoint(validateString(m.id, 80, 'checkpoint', true), validateMaster(m.passphrase), m.expectedRevision)],
  ['PREVIEW_CHECKPOINT', async (m, s) => previewCheckpoint(validateString(m.id, 80, 'checkpoint', true), m.mode, masterAuthorizationOwner(m, s))],
  ['RECOVER_CHECKPOINT', async (m, s) => recoverCheckpoint(m.token, m.entryId, masterAuthorizationOwner(m, s))],
  ['REMOVE_CHECKPOINTS', async m => { await removeCheckpoints(validateMaster(m.passphrase), m.expectedRevision, m.id === undefined ? undefined : validateString(m.id, 80, 'checkpoint', true)); return {}; }],
  ['CANCEL_CHECKPOINT_PREVIEW', async (m, s) => {
    const owner = masterAuthorizationOwner(m, s);
    await withVaultLock(() => clearCheckpointPreviews(owner, validateString(m.token, 64, 'preview', true)));
    return {};
  }]
]);
