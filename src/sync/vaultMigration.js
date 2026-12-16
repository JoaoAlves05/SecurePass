import { withVaultOperation } from '../vault/queue.js';
import { createRecord, decryptRecord, decryptPayloadWithKey } from '../vault/crypto.js';
import * as session from '../vault/session.js';
import { readLocalVaultRecordRaw, writeLocalVaultRecordRaw } from '../utils/storage.js';
import { validateMaster } from '../validation.js';
import { readAdministration } from './administrationStore.js';
import { reprotectCheckpoints, activateEpoch } from './epochTransition.js';
import { loadSettings } from '../settings.js';

// Explicit, local and repeatable. Extensions that predate vault-v3 refuse the
// new record instead of overwriting it. Chrome Sync data is neither read nor
// removed; a late change from an older device stays there for explicit import.
export function migrateVault(passphrase) {
  validateMaster(passphrase);
  return withVaultOperation(async generation => {
    if ((await loadSettings()).useSync) throw new Error('Turn off Chrome Sync on this device before preparing this vault for Google Drive.');
    const record = await readLocalVaultRecordRaw();
    if (![2, 3].includes(record?.version)) throw new Error('Unlock this vault once before preparing it for Google Drive.');
    const { authority } = await readAdministration(record.vaultId);
    // Edits made between conversion and signing have no signed parents. Convert
    // once more, so the first signed version starts a clean history.
    if (record.version === 3 && (authority || !record.parents.length)) return { migrated: false, revision: record.revision };
    if (authority) throw new Error('This vault has older device authority that cannot be converted. Nothing was changed.');
    const opened = await decryptRecord(record, passphrase); let created;
    try {
      created = await createRecord(opened.entries, passphrase, { version: 3, vaultId: record.vaultId, history: opened });
      const { recoveryRecords, expectedRecoveryRecords } = await reprotectCheckpoints(record, opened.bytes, created.record, created.bytes);
      // Prove that the new copy opens with the same contents before replacing anything.
      const check = await decryptPayloadWithKey(created.record, created.bytes, { requireIdentity: true });
      if (JSON.stringify(check.entries) !== JSON.stringify(opened.entries)) throw new Error('The converted copy could not be verified. Nothing was changed.');
      await writeLocalVaultRecordRaw(created.record, record.revision, { recoveryRecords, expectedRecoveryRecords, validateCommit: () => session.assertGeneration(generation) });
      await activateEpoch(created.record, opened.entries, created.bytes, generation);
      return { migrated: true, revision: created.record.revision };
    } finally { opened.bytes.fill(0); created?.bytes.fill(0); }
  });
}
