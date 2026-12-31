import { readLocalVaultRecordRaw, writeLocalVaultRecordRaw, recordRevision } from '../utils/storage.js';
export async function loadRecord() {
  return await readLocalVaultRecordRaw() || null;
}
export async function commitRecord(record, expected, options) {
  await writeLocalVaultRecordRaw(record, expected, options);
}
export async function assertCurrent(record) {
  if (recordRevision(await readLocalVaultRecordRaw()) !== recordRevision(record)) throw new Error('The vault changed. Unlock again.');
}
