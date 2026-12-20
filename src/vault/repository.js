import { readLocalVaultRecordRaw, writeLocalVaultRecordRaw, recordRevision } from '../utils/storage.js';

// The local IndexedDB record is the only copy of the vault.
export const loadRecord = readLocalVaultRecordRaw;

export function commitRecord(record, expected, options = {}) {
  return writeLocalVaultRecordRaw(record, expected, options);
}

export async function assertCurrent(record) {
  if (recordRevision(await readLocalVaultRecordRaw()) !== recordRevision(record)) throw new Error('The vault changed. Unlock again.');
}
