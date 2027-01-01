import { withVaultOperation } from './queue.js';
import { decryptRecord, decryptWithKey } from './crypto.js';
import { commitRecord, commitVault } from './repository.js';
import { validateMaster } from '../validation.js';
import { readLocalVaultRecordRaw, recordRevision, getStorage, removeStorage, clearStorage, deleteIndexedDb, setStorage } from '../utils/storage.js';
import { clearHibpCache } from '../hibp.js';
import * as session from './session.js';
// Caller holds the shared operation lock. This is safe to repeat after a worker restart.
export async function finishLocalRecovery() {
  const pending = (await getStorage('local', 'localRestorePending')).localRestorePending;
  if (!pending) return;
  if (pending.operation === 'erase') throw new Error('Local erasure was interrupted. Repeat Delete local SecurePass data to finish.');
  await removeStorage('local', [...(pending.preserveBiometric ? [] : ['securepassBiometric'])]);
  // The marker stays until every cleanup step has completed.
  await removeStorage('local', 'localRestorePending');
}
export function reconcileLocalRecovery() {
  return withVaultOperation(() => finishLocalRecovery());
}
// Accounts replaced in an existing vault go to the history; a new vault starts with an empty one.
export async function commitLocalRecovery(next, entries, expectedRecord, epoch, { report } = {}) {
  session.assertGeneration(epoch);
  // Read from the record being replaced, so no caller can leave them out.
  const before = expectedRecord && await decryptWithKey(expectedRecord, next.bytes);
  // This durable safety marker lets startup finish the restore if a later storage write fails.
  await setStorage('local', { localRestorePending: { revision: next.record.revision, preserveBiometric: Boolean(expectedRecord && expectedRecord.keyEpoch === next.record.keyEpoch) } });
  session.assertGeneration(epoch);
  if (expectedRecord) await commitVault(next.record, recordRevision(expectedRecord), { before, after: entries, bytes: next.bytes, report });
  else await commitRecord(next.record, null, { history: null, lastChange: null });
  await finishLocalRecovery();
  await session.activate(next.record, entries, next.bytes, epoch);
}
export function wipeDevice(passphrase, { force = false, confirmation } = {}) {
  return withVaultOperation(async epoch => {
    if (force) {
      if (confirmation !== 'ERASE THIS DEVICE') throw new Error('Type ERASE THIS DEVICE to erase local data without unlocking.');
    } else {
      const record = await readLocalVaultRecordRaw();
      if (record) await decryptRecord(record, validateMaster(passphrase));
      else throw new Error('No current vault can verify this password. Choose erase without unlocking and type ERASE THIS DEVICE.');
    }
    session.assertGeneration(epoch);
    // A failed deletion leaves the marker so the erasure can be repeated.
    await setStorage('local', { localRestorePending: { operation: 'erase' } });
    await session.revokeSession();
    await clearHibpCache();
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'CLEAR_OWNED' }).catch(() => {});
    await deleteIndexedDb('SecurePassDB');
    await clearStorage('local');
    await clearStorage('session');
  });
}
