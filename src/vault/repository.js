import { readLocalVaultRecordRaw, writeLocalVaultRecordRaw, readHistoryRecord, readLastChange, recordRevision } from '../utils/storage.js';
import { replacedVersions, appendVersions } from './accountHistory.js';
import { openHistory, sealHistory } from './historyRecord.js';
import { HISTORY_UNREADABLE } from '../historyWarnings.js';
export async function loadRecord() {
  return await readLocalVaultRecordRaw() || null;
}
export async function commitRecord(record, expected, options) {
  await writeLocalVaultRecordRaw(record, expected, options);
}
export async function assertCurrent(record) {
  if (recordRevision(await readLocalVaultRecordRaw()) !== recordRevision(record)) throw new Error('The vault changed. Unlock again.');
}

const NOT_ENOUGH = 'There is not enough storage space to keep the later changes in History. Nothing was changed.';

// Writes with the first set of options that fits, and says what had to be left out for it.
async function commitFirst(record, expected, attempts, report) {
  for (const [index, [options, warning]] of attempts.entries()) {
    try {
      await commitRecord(record, expected, options);
      if (warning) report.historyWarning = typeof warning === 'function' ? await warning() : warning;
      return;
    } catch (error) {
      if (error?.name !== 'QuotaExceededError' || index === attempts.length - 1) throw error;
    }
  }
}

async function storedVersions(record, bytes) {
  const stored = await readHistoryRecord();
  return stored ? openHistory(stored, record, bytes) : [];
}

// The one way account changes are written. The previous version of everything changed or deleted
// goes into the history in the same transaction, and `point` is what a large change can be undone
// from. A save never fails because of either: `report.historyWarning` says what could not be kept.
export async function commitVault(record, expected, { before, after, bytes, point, report = {} }) {
  if (!Array.isArray(before) || !Array.isArray(after)) throw new Error('The accounts before and after a change are required.');
  const versions = replacedVersions(before, after, record.updatedAt);
  let history; let unreadable;
  if (versions.length) {
    let items;
    try { items = await storedVersions(record, bytes); } catch { unreadable = 'unreadable'; }
    if (items) history = await sealHistory(appendVersions(items, versions, after), record, bytes);
  }
  const recorded = history !== undefined;
  // Room is made in this order: the new versions, then the point, and the history only at the end.
  const everything = [{ history: null, lastChange: null, recoveryRecords: [] }, 'cleared'];
  if (point) return commitFirst(record, expected, [
    [{ history, lastChange: point }, unreadable],
    [{ history, lastChange: null }, 'no-undo'],
    ...(recorded ? [[{ lastChange: point }, 'not-recorded'], [{ lastChange: null }, 'not-recorded-no-undo']] : []),
    everything
  ], report);
  const held = Boolean(await readLastChange());
  return commitFirst(record, expected, [
    [{ history }, unreadable],
    ...(recorded ? [[{}, 'not-recorded']] : []),
    ...(held ? [[{ lastChange: null }, recorded ? 'not-recorded-undo-dropped' : 'undo-dropped']] : []),
    everything
  ], report);
}

// Undoing a large change. It is a choice and not a save: if what was done after that change cannot
// be kept, nothing happens.
export async function commitUndo(record, expected, { later, restored, bytes }) {
  const versions = replacedVersions(later, restored, record.updatedAt);
  if (!versions.length) return commitRecord(record, expected, { lastChange: null });
  let items;
  try { items = await storedVersions(record, bytes); } catch { throw new Error(HISTORY_UNREADABLE); }
  const kept = appendVersions(items, versions, restored);
  const ids = new Set(kept.map(item => item.id));
  if (!versions.every(item => ids.has(item.id))) throw new Error(NOT_ENOUGH);
  try {
    await commitRecord(record, expected, { history: await sealHistory(kept, record, bytes), lastChange: null });
  } catch (error) {
    if (error?.name !== 'QuotaExceededError') throw error;
    throw new Error(NOT_ENOUGH);
  }
}
