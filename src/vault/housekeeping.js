// What is tidied up once the current vault has been opened. None of it may stop the vault opening.
import { readLastChange } from '../utils/storage.js';
import { openPoint, expired } from './lastChange.js';
import { commitRecord } from './repository.js';

export async function afterOpen(record, bytes) {
  try {
    const stored = await readLastChange();
    if (stored && expired((await openPoint(stored, record, bytes)).meta)) await commitRecord(record, record.revision, { historyOnly: true, lastChange: null });
  } catch { /* A point that cannot be read stays until Clear history removes it. */ }
}
