import { MAX_IMPORT_BYTES, RECOVERY_FILE_MESSAGE, RECOVERY_FILE_KIND } from './validation.js';

const NOT_A_BACKUP = 'This file is not a valid JSON backup. Nothing was changed.';

// Reads a file chosen for import. Only backups are accepted.
export async function readBackupFile(file) {
  if (!file?.size) throw new Error('This file is empty. Nothing was changed.');
  if (file.size > MAX_IMPORT_BYTES) {
    // Old recovery files could be far larger than a backup: name them without reading them whole.
    if ((await file.slice(0, 4096).text()).includes(RECOVERY_FILE_KIND)) throw new Error(RECOVERY_FILE_MESSAGE);
    throw new Error('Backup files support up to 16 MiB. Nothing was changed.');
  }
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error(NOT_A_BACKUP); }
  if (!data || typeof data !== 'object') throw new Error(NOT_A_BACKUP);
  if (data.kind === RECOVERY_FILE_KIND) throw new Error(RECOVERY_FILE_MESSAGE);
  return data;
}
