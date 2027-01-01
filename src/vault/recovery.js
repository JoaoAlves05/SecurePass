import { withVaultOperation } from './queue.js';
import { decryptRecord } from './crypto.js';
import { commitRecord } from './repository.js';
import { validateMaster } from '../validation.js';
import { readLocalVaultRecordRaw, getStorage, removeStorage, clearStorage, deleteIndexedDb, setStorage } from '../utils/storage.js';
import { clearHibpCache } from '../hibp.js';
import * as session from './session.js';
import { afterOpen } from './housekeeping.js';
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
// A vault created from a backup starts with nothing left over from an earlier one.
export async function commitLocalRecovery(next, entries, epoch) {
  session.assertGeneration(epoch);
  // This durable safety marker lets startup finish the setup if a later storage write fails.
  await setStorage('local', { localRestorePending: { revision: next.record.revision } });
  session.assertGeneration(epoch);
  await commitRecord(next.record, null, { history: null, lastChange: null });
  await finishLocalRecovery();
  await session.activate(next.record, entries, next.bytes, epoch);
  await afterOpen(next.record, next.bytes);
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
