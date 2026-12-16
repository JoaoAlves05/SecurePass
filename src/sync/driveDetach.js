import { withVaultOperation } from '../vault/queue.js';
import { decryptRecord, decryptPayloadWithKey, createRecord, protectCheckpoint } from '../vault/crypto.js';
import * as session from '../vault/session.js';
import { readLocalVaultRecordRaw, readRecoveryRecords } from '../utils/storage.js';
import { validateMaster } from '../validation.js';
import { readAdministration } from './administrationStore.js';
import { activateEpoch } from './epochTransition.js';
import { installDetachedVault } from './vaultInstallStore.js';

// Moving to another Google account is a new vault, not a transfer: the remote copy in the old
// account is never touched, and the old vault stays recoverable here under the new password
// protection. Every device does this once, then joins the vault set up in the new account.
export function createDriveDetach() {
  function detach(passphrase) {
    validateMaster(passphrase);
    return withVaultOperation(async generation => {
      const expectedLocal = await readLocalVaultRecordRaw(); if (!expectedLocal) throw new Error('There is no vault on this device.');
      if (!(await readAdministration(expectedLocal.vaultId)).authority) throw new Error('This vault is not linked to Google Drive. Nothing was changed.');
      const expectedRecovery = await readRecoveryRecords(); let opened; let created;
      try {
        try { opened = await decryptRecord(expectedLocal, passphrase); } catch { throw new Error('The master password is incorrect. Nothing was changed.'); }
        created = await createRecord(opened.entries, passphrase, { history: opened });
        const archive = [[expectedLocal, opened]];
        for (const checkpoint of expectedRecovery) {
          try { archive.push([checkpoint, await decryptPayloadWithKey(checkpoint, opened.bytes)]); }
          catch { throw new Error('An older copy on this device needs a different password. Export or remove it in Backups & recovery first. Nothing was changed.'); }
        }
        const recoveryRecords = [];
        for (const [item, contents] of archive.slice(0, 3)) recoveryRecords.push(await protectCheckpoint(item, contents.entries, created.record, created.bytes, contents.legacy ? undefined : contents));
        const check = await decryptPayloadWithKey(created.record, created.bytes, { requireIdentity: true });
        if (JSON.stringify(check.entries) !== JSON.stringify(opened.entries)) throw new Error('The new copy could not be verified. Nothing was changed.');
        await installDetachedVault({ expectedLocal, expectedRecovery, recoveryRecords, record: created.record, validateCommit: () => session.assertGeneration(generation) });
        await activateEpoch(created.record, opened.entries, created.bytes, generation);
        return { count: opened.entries.length, vaultId: created.record.vaultId };
      } finally { opened?.bytes?.fill(0); created?.bytes?.fill(0); }
    });
  }
  return { detach };
}
export const driveDetach = createDriveDetach();
