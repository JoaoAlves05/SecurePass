// Public vault service. Only background handlers call mutations; UI and content use messages.
import { getStorage, setStorage, removeStorage, readLocalVaultRecordRaw, writeLocalVaultRecordRaw, readRecoveryRecords, readHistoryRecord, recordRevision, snapshotId } from './utils/storage.js';
import { openHistory, sealHistory } from './vault/historyRecord.js';
import { validateEntry, validateImportData, validateMaster, MAX_ENTRIES, MAX_VAULT_BYTES } from './validation.js';
import { createRecord, decryptRecord, decryptWithKey, decryptPayloadWithKey, encryptEntries, protectCheckpoint, validateRecord } from './vault/crypto.js';
import { formatProblem } from './vault/format.js';
import { withVaultOperation as operation } from './vault/queue.js';
import { loadRecord, commitRecord, commitVault, assertCurrent } from './vault/repository.js';
import * as session from './vault/session.js';
import { commitLocalRecovery } from './vault/recovery.js';
import { issueMasterAuthorization, consumeMasterAuthorization } from './vault/masterAuthorization.js';


export const lockVault = session.revokeSession;
export const onVaultLock = session.observeLock;
export const vaultGeneration = session.generation;
export const assertVaultGeneration = session.assertGeneration;

export async function vaultStatus() {
  const record = await readLocalVaultRecordRaw();
  const problem = record ? formatProblem(record) : null;
  return { initialized: Boolean(record), unsupported: Boolean(problem), formatMessage: problem || undefined, unlocked: record && !problem ? await session.sessionStatus(record) : false, revision: record?.revision, erasurePending: (await getStorage('local', 'localRestorePending')).localRestorePending?.operation === 'erase' };
}

export function initializeVault(passphrase) {
  validateMaster(passphrase, true);
  return operation(async epoch => {
    if (await loadRecord()) return false;
    const { record, bytes } = await createRecord([], passphrase);
    session.assertGeneration(epoch);
    await commitRecord(record, null, { history: null });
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

async function mutate(transform, epoch, { report, ...options } = {}) {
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
  session.assertGeneration(epoch);
  await commitVault(record, state.record.revision, { before, after: entries, bytes: state.bytes, report });
  await session.activate(record, entries, state.bytes, epoch);
  return entries;
}

function normalize(entry, existing) {
  const now = new Date().toISOString();
  return { username: '', notes: '', ...existing, ...validateEntry(entry, Boolean(existing)),
    id: existing?.id || entry.id || crypto.randomUUID(), createdAt: existing?.createdAt || entry.createdAt || now, updatedAt: now };
}

export function storeCredential(entry) {
  return operation(async epoch => {
    const normalized = normalize(entry);
    await mutate(entries => {
      if (entries.some(e => e.id === normalized.id)) throw new Error('Credential ID already exists.');
      return [...entries, normalized];
    }, epoch);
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
    await mutate(() => [], epoch, { report });
  });
}

export function overwriteVaultEntries(entries) {
  return operation(epoch => mutate(() => validateImportData({ entries }).entries, epoch));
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
  const history = await readRecoveryRecords();
  const contents = [];
  if (history.some(formatProblem)) throw new Error('A checkpoint is in a format SecurePass does not open. Remove it in Backups & recovery before changing your master password. No password was changed.');
  for (const checkpoint of history) {
    try { contents.push(await decryptPayloadWithKey(checkpoint, state.bytes)); }
    catch { throw new Error('An older checkpoint needs its previous password or is damaged. Review it in Backups & recovery before changing your master password. No password was changed.'); }
  }
  // The account history is opened before anything is derived: if it cannot be, nothing changes.
  const stored = await readHistoryRecord();
  let versions;
  if (stored) {
    try { versions = await openHistory(stored, state.record, state.bytes); }
    catch { throw new Error('History can’t be read. Use Clear history in Backups & recovery before changing your master password. No password was changed.'); }
  }
  const historyState = await decryptPayloadWithKey(state.record, state.bytes);
  const rotated = await createRecord(state.entries, newPassphrase, { vaultId: state.record.vaultId, parents: [state.record.revision, ...state.record.parents], history: historyState });
  const protectedHistory = [];
  for (let i = 0; i < history.length; i++) protectedHistory.push(await protectCheckpoint(history[i], contents[i].entries, rotated.record, rotated.bytes, contents[i]));
  const resealed = versions ? await sealHistory(versions, rotated.record, rotated.bytes) : undefined;
  session.assertGeneration(epoch);
  try {
    await commitRecord(rotated.record, state.record.revision, { recoveryRecords: protectedHistory, expectedRecoveryRecords: history, history: resealed });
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
    const authorization = authorizationOwner ? await issueMasterAuthorization(record, authorizationOwner) : {};
    session.assertGeneration(epoch);
    return authorization;
  });
}

export async function recoveryStatus() {
  return Promise.all((await readRecoveryRecords()).map(async (record, index) => ({ index, id: await snapshotId(record), revision: record.revision, updatedAt: record.updatedAt })));
}

export function restoreRecovery(identity, passphrase, expectedRevision) {
  return operation(async epoch => {
    const records = await readRecoveryRecords();
    // Numeric legacy callers remain supported; the UI exclusively uses stable IDs.
    const record = Number.isInteger(identity) ? records[identity] : (await Promise.all(records.map(async record => ({ record, id: await snapshotId(record) })))).find(item => item.id === identity)?.record;
    if (!record) throw new Error('Recovery snapshot not found. Refresh and select again.');
    const recovered = await decryptRecord(record, validateMaster(passphrase));
    const current = await readLocalVaultRecordRaw();
    if (current && formatProblem(current)) throw new Error(formatProblem(current));
    if (expectedRevision !== undefined && recordRevision(current) !== expectedRevision) throw new Error('Vault changed. Review the restore again.');
    const active = current ? await session.current(current) : null;
    if (active && !session.hasRecentAuthentication(active)) throw new Error('Confirm your identity again before restoring the whole vault.');
    const next = active
      ? { record: await encryptEntries(active.record, recovered.entries, active.bytes, undefined, { allowRestore: true }), bytes: active.bytes }
      : await createRecord(recovered.entries, passphrase, { vaultId: record.vaultId, history: recovered });
    await commitLocalRecovery(next, recovered.entries, current, epoch);
  });
}
