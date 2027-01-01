// What is tidied up once the current vault has been opened. None of it may stop the vault opening.
import { readLastChange, deleteCheckpoints, getStorage, setStorage } from '../utils/storage.js';
import { openPoint, expired } from './lastChange.js';
import { commitRecord } from './repository.js';

export const CHECKPOINT_NOTICE = 'checkpointNotice';

// Automatic checkpoints are gone. They are deleted only now that the current vault is known to open,
// and the person is told once.
async function removeCheckpoints() {
  if (!await deleteCheckpoints()) return;
  const stored = await getStorage('local', CHECKPOINT_NOTICE);
  if (!stored[CHECKPOINT_NOTICE]) await setStorage('local', { [CHECKPOINT_NOTICE]: 'pending' });
}
async function removeExpiredPoint(record, bytes) {
  const stored = await readLastChange();
  if (stored && expired((await openPoint(stored, record, bytes)).meta)) await commitRecord(record, record.revision, { historyOnly: true, lastChange: null });
}

export async function afterOpen(record, bytes) {
  await removeCheckpoints().catch(() => {});
  // A point that cannot be read stays until Clear history removes it.
  await removeExpiredPoint(record, bytes).catch(() => {});
}
