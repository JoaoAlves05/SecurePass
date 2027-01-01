// Public vault service. Only background handlers call mutations; UI and content use messages.
import { getStorage, setStorage, removeStorage, readLocalVaultRecordRaw, readHistoryRecord, readLastChange, deleteCheckpoints } from './utils/storage.js';
import { openHistory, sealHistory } from './vault/historyRecord.js';
import { validateEntry, validateImportData, validateMaster, MAX_ENTRIES, MAX_VAULT_BYTES } from './validation.js';
import { createRecord, decryptRecord, decryptWithKey, decryptPayloadWithKey, encryptEntries, reprotectRecord, restorePayload, validateRecord } from './vault/crypto.js';
import { formatProblem } from './vault/format.js';
import { withVaultOperation as operation } from './vault/queue.js';
import { loadRecord, commitRecord, commitVault, commitUndo, assertCurrent } from './vault/repository.js';
import * as session from './vault/session.js';
import { createPoint, openPoint, openPointContents, sealPoint, undoPlan, expired, expiresAt, LAST_CHANGE_UNREADABLE } from './vault/lastChange.js';
import { afterOpen, CHECKPOINT_NOTICE } from './vault/housekeeping.js';
import { summarize, versionsOf, changedFields, wouldDuplicate, HISTORY_LIMIT_BYTES } from './vault/accountHistory.js';
import { HISTORY_UNREADABLE } from './historyWarnings.js';
import { issueMasterAuthorization, consumeMasterAuthorization } from './vault/masterAuthorization.js';


export const lockVault = session.revokeSession;
export const onVaultLock = session.observeLock;
export const vaultGeneration = session.generation;
export const assertVaultGeneration = session.assertGeneration;

export async function vaultStatus() {
  const record = await readLocalVaultRecordRaw();
  const problem = record ? formatProblem(record) : null;
  const notice = (await getStorage('local', CHECKPOINT_NOTICE))[CHECKPOINT_NOTICE] === 'pending';
  return { ...(notice && { checkpointsRemoved: true }), initialized: Boolean(record), unsupported: Boolean(problem), formatMessage: problem || undefined, unlocked: record && !problem ? await session.sessionStatus(record) : false, revision: record?.revision, erasurePending: (await getStorage('local', 'localRestorePending')).localRestorePending?.operation === 'erase' };
}

export const dismissCheckpointNotice = () => setStorage('local', { [CHECKPOINT_NOTICE]: 'seen' });

export function initializeVault(passphrase) {
  validateMaster(passphrase, true);
  return operation(async epoch => {
    if (await loadRecord()) return false;
    const { record, bytes } = await createRecord([], passphrase);
    session.assertGeneration(epoch);
    await deleteCheckpoints();
    await commitRecord(record, null, { history: null, lastChange: null });
    await session.activate(record, [], bytes, epoch, { authenticated: true });
    return true;
  });
}

export function unlockVault(passphrase, authorizationOwner) {
  validateMaster(passphrase);
  return operation(async epoch => {
    const attempt = (await getStorage('session', 'unlockAttempts')).unlockAttempts || { count: 0, until: 0 };
    if (attempt.until > Date.now()) throw new Error('Too many attempts. Wait 30 seconds.');
    const record = await loadRecord();
    if (!record) throw new Error('Vault not initialized. Create it explicitly.');
    validateRecord(record);
    let decrypted;
    try { decrypted = await decryptRecord(record, passphrase); } catch {
      const count = attempt.count + 1;
      await setStorage('session', { unlockAttempts: { count: count >= 5 ? 0 : count, until: count >= 5 ? Date.now() + 30000 : 0 } });
      throw new Error('Invalid master password or corrupted vault.');
    }
    session.assertGeneration(epoch);
    await setStorage('session', { unlockAttempts: { count: 0, until: 0 } });
    await session.activate(record, decrypted.entries, decrypted.bytes, epoch, { authenticated: true });
    await afterOpen(record, decrypted.bytes);
    await removeStorage('local', ['securepassMeta', 'securepassTrustedDeviceKey']);
    const authorization = authorizationOwner ? await issueMasterAuthorization(record, authorizationOwner) : {};
    session.assertGeneration(epoch);
    return { entries: structuredClone(decrypted.entries), ...authorization };
  });
}

export async function requireVault({ touch = false } = {}) {
  const record = await loadRecord();
  if (!record) throw new Error('Vault not initialized.');
  return session.current(record, { touch });
}

async function mutate(transform, epoch, { report, largeChange, ...options } = {}) {
  const state = await requireVault();
  await assertCurrent(state.record);
  session.assertGeneration(epoch);
  const contents = list => JSON.stringify(list.map(({ updatedAt: _updatedAt, ...entry }) => entry));
  const previousContents = contents(state.entries);
  const before = structuredClone(state.entries);
  const entries = await transform(state.entries);
  if (contents(entries) === previousContents) return state.entries;
  if (entries.length > MAX_ENTRIES || new TextEncoder().encode(JSON.stringify({ entries })).length > MAX_VAULT_BYTES) throw new Error('Vault capacity reached (5,000 entries or 3 MB). Export a backup before reducing entries.');
  const record = await encryptEntries(state.record, entries, state.bytes, undefined, options);
  const point = largeChange ? await createPoint(largeChange, state.record, before, entries, state.bytes) : undefined;
  session.assertGeneration(epoch);
  await commitVault(record, state.record.revision, { before, after: entries, bytes: state.bytes, point, report });
  await session.activate(record, entries, state.bytes, epoch);
  return entries;
}

function normalize(entry, existing) {
  const now = new Date().toISOString();
  return { username: '', notes: '', ...existing, ...validateEntry(entry, Boolean(existing)),
    id: existing?.id || entry.id || crypto.randomUUID(), createdAt: existing?.createdAt || entry.createdAt || now, updatedAt: now };
}

export function storeCredential(entry, report) {
  return operation(async epoch => {
    const normalized = normalize(entry);
    await mutate(entries => {
      if (entries.some(e => e.id === normalized.id)) throw new Error('Credential ID already exists.');
      return [...entries, normalized];
    }, epoch, { report });
    return normalized;
  });
}

export function updateCredential(id, updates, report) {
  return operation(async epoch => {
    let updated;
    await mutate(entries => {
      const index = entries.findIndex(e => e.id === id);
      if (index < 0) throw new Error('Credential not found.');
      updated = normalize(updates, entries[index]);
      entries[index] = updated;
      return entries;
    }, epoch, { report });
    return updated;
  });
}

export function deleteCredential(id, report) {
  return operation(epoch => mutate(entries => {
    if (!entries.some(e => e.id === id)) throw new Error('Credential not found.');
    return entries.filter(e => e.id !== id);
  }, epoch, { report }));
}

export function clearVaultEntries(passphrase, expectedRevision, report) {
  return operation(async epoch => {
    const state = await requireVault();
    if (expectedRevision !== undefined && state.record.revision !== expectedRevision) throw new Error('Vault changed. Review the deletion again.');
    await decryptRecord(state.record, validateMaster(passphrase));
    session.assertGeneration(epoch);
    await mutate(() => [], epoch, { report, largeChange: 'clear' });
  });
}

export function overwriteVaultEntries(entries) {
  return operation(epoch => mutate(() => validateImportData({ entries }).entries, epoch));
}

// A history this close to its limit has had its oldest versions removed.
const FULL_HISTORY_BYTES = HISTORY_LIMIT_BYTES - 64 * 1024;

// Opens the history of the unlocked vault and answers from it. Anything wrong with the stored
// history is one fixed state, because parse errors can quote what was being parsed.
async function fromHistory(read) {
  const state = await requireVault();
  const stored = await readHistoryRecord();
  try {
    const items = stored ? await openHistory(stored, state.record, state.bytes) : [];
    return read(state, items, stored?.data.byteLength || 0);
  } catch { return { unreadable: true }; }
}

// Neither of these answers carries a password or notes.
export function historyList() {
  return operation(async epoch => {
    const answer = await fromHistory((state, items, size) => ({
      rows: summarize(items, state.entries), revision: state.record.revision,
      ...(size >= FULL_HISTORY_BYTES && items.length ? { startsAt: items[0].at } : {})
    }));
    const state = await requireVault();
    let lastChange;
    try {
      const point = await currentPoint(state);
      if (point) lastChange = { type: point.meta.type, at: point.meta.at, until: expiresAt(point.meta), count: point.meta.count };
    } catch { lastChange = { unreadable: true }; }
    session.assertGeneration(epoch);
    return { ...answer, ...(lastChange && { lastChange }) };
  });
}

// The point of the last large change while it can still be used. An expired one is deleted.
async function currentPoint(state) {
  const stored = await readLastChange();
  if (!stored) return null;
  const point = await openPoint(stored, state.record, state.bytes);
  if (!expired(point.meta)) return point;
  await commitRecord(state.record, state.record.revision, { historyOnly: true, lastChange: null });
  return null;
}
async function usablePoint(state) {
  const point = await currentPoint(state);
  if (!point) throw new Error('This can no longer be undone.');
  return point;
}

export function reviewLastChange() {
  return operation(async epoch => {
    const state = await requireVault();
    const point = await usablePoint(state);
    const previous = await openPointContents(point, state.bytes);
    const { later, ...counts } = await undoPlan(state.entries, previous.entries, point.meta);
    session.assertGeneration(epoch);
    const { id, type, at, count } = point.meta;
    return { id, type, at, until: expiresAt(point.meta), count, ...counts, kept: later.length, revision: state.record.revision, requiresAuthentication: !session.hasRecentAuthentication(state) };
  });
}

export function undoLastChange(id, expectedRevision) {
  return operation(async epoch => {
    const state = await requireVault();
    await assertCurrent(state.record);
    if (state.record.revision !== expectedRevision) throw new Error('Vault changed. Review the undo again.');
    const point = await usablePoint(state);
    if (point.meta.id !== id) throw new Error('Review the undo again.');
    if (!session.hasRecentAuthentication(state)) return { requiresAuthentication: true };
    const previous = await openPointContents(point, state.bytes);
    const { later } = await undoPlan(state.entries, previous.entries, point.meta);
    const record = await restorePayload(state.record, previous, state.bytes);
    session.assertGeneration(epoch);
    await commitUndo(record, state.record.revision, { later, restored: previous.entries, bytes: state.bytes });
    await session.activate(record, previous.entries, state.bytes, epoch);
    return { undone: true };
  });
}

export function historyVersions(accountId) {
  return operation(async epoch => {
    const answer = await fromHistory((state, items) => {
      const versions = versionsOf(items, state.entries, accountId);
      const current = state.entries.find(entry => entry.id === accountId);
      const named = current || versions[0];
      const site = named?.site || ''; const username = named?.username || '';
      const login = entry => entry.id !== accountId && entry.site === site && (entry.username || '') === username;
      return {
        site, username, deleted: !current, versions, revision: state.record.revision,
        current: current ? { site: current.site, username: current.username || '', hasNotes: Boolean(current.notes) } : null,
        elsewhere: { vault: Boolean(current), sameLogin: state.entries.some(login) || items.some(item => login(item.entry)) }
      };
    });
    if (!answer.unreadable) {
      const state = await requireVault();
      // A point that cannot be read is reported by the list; here there is nothing to say about it.
      const point = await currentPoint(state).catch(() => null);
      if (point?.meta.before.includes(accountId)) answer.elsewhere.lastChange = expiresAt(point.meta);
    }
    session.assertGeneration(epoch);
    return answer;
  });
}

// One password or one set of notes, from the account as it is or from one of its earlier versions.
async function secret(accountId, versionId, field) {
  if (!['password', 'notes'].includes(field)) throw new Error('This value is not available.');
  const found = await fromHistory((state, items) => ({
    state, entry: versionId
      ? items.find(item => item.id === versionId && item.entry.id === accountId)?.entry
      : state.entries.find(entry => entry.id === accountId)
  }));
  if (found.unreadable) throw new Error(HISTORY_UNREADABLE);
  if (!found.entry) throw new Error('This version is no longer in History.');
  return found.entry[field] || '';
}

export function historyValue(accountId, versionId, field) {
  return operation(async epoch => {
    const value = await secret(accountId, versionId, field);
    session.assertGeneration(epoch);
    return value;
  });
}

// Deletes one account's earlier versions. The vault is not touched.
export function removeFromHistory(accountId, expectedRevision) {
  return operation(async epoch => {
    const found = await fromHistory((state, items) => ({ state, items }));
    if (found.unreadable) throw new Error(HISTORY_UNREADABLE);
    const { state, items } = found;
    if (state.record.revision !== expectedRevision) throw new Error('Vault changed. Review History again.');
    const kept = items.filter(item => item.entry.id !== accountId);
    if (kept.length === items.length) return;
    const history = kept.length ? await sealHistory(kept, state.record, state.bytes) : null;
    session.assertGeneration(epoch);
    await commitRecord(state.record, state.record.revision, { historyOnly: true, history });
  });
}

// Changes one account to what it was, or brings it back. No other account is touched.
export function restoreAccountVersion(accountId, versionId, expectedRevision, { allowDuplicate = false, report } = {}) {
  return operation(async epoch => {
    const found = await fromHistory((state, items) => ({ state, version: items.find(item => item.id === versionId && item.entry.id === accountId)?.entry }));
    if (found.unreadable) throw new Error(HISTORY_UNREADABLE);
    const { state, version } = found;
    if (state.record.revision !== expectedRevision) throw new Error('Vault changed. Review History again.');
    if (!version) throw new Error('This version is no longer in History.');
    const live = state.entries.find(entry => entry.id === accountId);
    if (live && !changedFields(version, live).length) return { unchanged: true };
    if (!allowDuplicate && wouldDuplicate(state.entries, accountId, version)) return { duplicate: true };
    const restored = { ...version, updatedAt: new Date().toISOString() };
    await mutate(entries => live ? entries.map(entry => entry.id === accountId ? restored : entry) : [...entries, restored], epoch, { report, allowRestore: true });
    return { restored: true };
  });
}

// "Clear history": the account history and the Undo go. Neither is opened, so what cannot be read
// can always be cleared.
export function clearHistory(passphrase, expectedRevision) {
  validateMaster(passphrase);
  return operation(async epoch => {
    const state = await requireVault();
    if (state.record.revision !== expectedRevision) throw new Error('Vault changed. Review the history again.');
    await decryptRecord(state.record, passphrase);
    session.assertGeneration(epoch);
    await commitRecord(state.record, state.record.revision, { historyOnly: true, history: null, lastChange: null });
  });
}

export async function listCredentials() {
  try { return (await requireVault()).entries; } catch (error) {
    if (error.message === 'Vault is locked') return [];
    throw error;
  }
}

export function keepAlive() {
  return operation(async () => { await requireVault({ touch: true }); return true; });
}

export function changeMasterPassword(oldPassphrase, newPassphrase) {
  validateMaster(newPassphrase, true);
  return operation(async epoch => {
    const state = await requireVault();
    await assertCurrent(state.record);
    await decryptRecord(state.record, validateMaster(oldPassphrase));
    return rotateMasterPassword(state, newPassphrase, epoch);
  });
}

export function changeMasterPasswordAuthorized(authorization, newPassphrase, owner) {
  validateMaster(newPassphrase, true);
  return operation(async epoch => {
    const state = await requireVault();
    await assertCurrent(state.record);
    await consumeMasterAuthorization(state.record, authorization, owner);
    return rotateMasterPassword(state, newPassphrase, epoch);
  });
}

async function rotateMasterPassword(state, newPassphrase, epoch) {
  // The account history is opened before anything is derived: if it cannot be, nothing changes.
  const stored = await readHistoryRecord();
  let versions;
  if (stored) {
    try { versions = await openHistory(stored, state.record, state.bytes); }
    catch { throw new Error('History can’t be read. Use Clear history in Backups & recovery before changing your master password. No password was changed.'); }
  }
  let point; let pointContents;
  try {
    point = await currentPoint(state);
    pointContents = point && await openPointContents(point, state.bytes);
  } catch { throw new Error(`${LAST_CHANGE_UNREADABLE} No password was changed.`); }
  const historyState = await decryptPayloadWithKey(state.record, state.bytes);
  const rotated = await createRecord(state.entries, newPassphrase, { vaultId: state.record.vaultId, parents: [state.record.revision, ...state.record.parents], history: historyState });
  const resealed = versions ? await sealHistory(versions, rotated.record, rotated.bytes) : undefined;
  const movedPoint = point && await sealPoint(await reprotectRecord(point.record, pointContents.entries, rotated.record, rotated.bytes, pointContents), point.meta, rotated.record, rotated.bytes);
  session.assertGeneration(epoch);
  try {
    await commitRecord(rotated.record, state.record.revision, { history: resealed, lastChange: movedPoint });
  } catch (error) {
    if (error?.name !== 'QuotaExceededError') throw error;
    throw new Error('There is not enough storage space to re-encrypt your vault and History. Use Clear history in Backups & recovery and try again. No password was changed.');
  }
  // The password has changed from here on: a failure must not be reported as if it had not.
  try {
    await removeStorage('local', ['securepassBiometric', 'securepassTrustedDeviceKey']);
    await session.activate(rotated.record, state.entries, rotated.bytes, epoch, { authenticated: true });
    return {};
  } catch {
    await session.revokeSession().catch(() => {});
    return { unlockRequired: true };
  }
}

export function unlockWithBiometricKey(bytes, vaultId, keyEpoch, expectedEpoch, credentialId, authorizationOwner) {
  return operation(async epoch => {
    session.assertGeneration(expectedEpoch);
    const config = (await getStorage('local', 'securepassBiometric')).securepassBiometric;
    if (config?.version !== 2 || config.credentialId !== credentialId || config.keyEpoch !== keyEpoch || config.vaultId !== vaultId) throw new Error('Biometric setup was revoked.');
    const record = await loadRecord();
    if (record?.vaultId !== vaultId || record.keyEpoch !== keyEpoch) throw new Error('Biometric setup was revoked. Use the master password.');
    const entries = await decryptWithKey(record, bytes);
    await session.activate(record, entries, bytes, epoch, { authenticated: true });
    await afterOpen(record, bytes);
    const authorization = authorizationOwner ? await issueMasterAuthorization(record, authorizationOwner) : {};
    session.assertGeneration(epoch);
    return authorization;
  });
}
