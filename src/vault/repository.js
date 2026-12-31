import { readLocalVaultRecordRaw, writeLocalVaultRecordRaw, readHistoryRecord, recordRevision } from '../utils/storage.js';
import { replacedVersions, appendVersions } from './accountHistory.js';
import { openHistory, sealHistory } from './historyRecord.js';
export async function loadRecord() {
  return await readLocalVaultRecordRaw() || null;
}
export async function commitRecord(record, expected, options) {
  await writeLocalVaultRecordRaw(record, expected, options);
}
export async function assertCurrent(record) {
  if (recordRevision(await readLocalVaultRecordRaw()) !== recordRevision(record)) throw new Error('The vault changed. Unlock again.');
}

// The one way account changes are written. The previous version of everything changed or deleted
// goes into the history in the same transaction. A save never fails because of the history:
// `report.historyWarning` says what could not be kept.
export async function commitVault(record, expected, { before, after, bytes, report = {} }) {
  if (!Array.isArray(before) || !Array.isArray(after)) throw new Error('The accounts before and after a change are required.');
  const versions = replacedVersions(before, after, record.updatedAt);
  if (!versions.length) return commitRecord(record, expected);
  const stored = await readHistoryRecord();
  let items = [];
  if (stored) {
    try { items = await openHistory(stored, record, bytes); }
    catch {
      await commitRecord(record, expected);
      report.historyWarning = 'unreadable';
      return;
    }
  }
  const history = await sealHistory(appendVersions(items, versions, after), record, bytes);
  const attempts = [[{ history }], [{}, 'not-recorded'], [{ history: null, recoveryRecords: [] }, 'cleared']];
  for (const [index, [options, warning]] of attempts.entries()) {
    try {
      await commitRecord(record, expected, options);
      if (warning) report.historyWarning = warning;
      return;
    } catch (error) {
      if (error?.name !== 'QuotaExceededError' || index === attempts.length - 1) throw error;
    }
  }
}
