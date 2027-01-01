// "Last large change": the vault as it was before an import or a clear, kept so it can be undone.
// It holds the previous encrypted vault record and, encrypted with the same data key, what the
// operation left behind, so later changes can be told apart from the operation itself.
import { decryptPayloadWithKey } from './crypto.js';
import { changedFields } from './accountHistory.js';

const KIND = 'securepass-last-change';
const DAY = 86400000;
export const LAST_CHANGE_DAYS = 30;
export const LAST_CHANGE_UNREADABLE = 'Last large change can’t be read. Use Clear history in Backups & recovery to remove it.';

const encoder = new TextEncoder();
const context = (current, record) => encoder.encode(JSON.stringify({ kind: KIND, version: 1, vaultId: current.vaultId, keyEpoch: current.keyEpoch, revision: record.revision }));
const aesKey = bytes => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
const hex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
const fingerprint = async entry => hex(await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(['site', 'username', 'password', 'notes'].map(field => entry[field] || '')))));

export const expiresAt = meta => new Date(Date.parse(meta.at) + LAST_CHANGE_DAYS * DAY).toISOString();
export const expired = meta => Date.now() >= Date.parse(meta.at) + LAST_CHANGE_DAYS * DAY;

export async function sealPoint(record, meta, current, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context(current, record) }, await aesKey(bytes), encoder.encode(JSON.stringify(meta)));
  return { kind: KIND, version: 1, record, iv, data };
}

// `before` and `after` are the accounts around the operation that is about to be saved.
export async function createPoint(type, previousRecord, before, after, bytes) {
  const fingerprints = {};
  for (const entry of after) fingerprints[entry.id] = await fingerprint(entry);
  const meta = { id: crypto.randomUUID(), type, at: new Date().toISOString(), count: before.length, before: before.map(entry => entry.id), after: fingerprints };
  return sealPoint(previousRecord, meta, previousRecord, bytes);
}

// Opens what describes the point. The accounts themselves are opened only when they are needed.
export async function openPoint(stored, current, bytes) {
  if (stored?.kind !== KIND || stored.version !== 1) throw new Error(LAST_CHANGE_UNREADABLE);
  try {
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: stored.iv, additionalData: context(current, stored.record) }, await aesKey(bytes), stored.data);
    const meta = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
    return { meta, record: stored.record };
  } catch { throw new Error(LAST_CHANGE_UNREADABLE); }
}

export async function openPointContents(point, bytes) {
  try { return await decryptPayloadWithKey(point.record, bytes); }
  catch { throw new Error(LAST_CHANGE_UNREADABLE); }
}

// What undoing does, and which accounts were created or changed after the operation and would be
// lost by it. Only those are kept in History.
export async function undoPlan(current, restored, meta) {
  const back = new Map(restored.map(entry => [entry.id, entry]));
  const now = new Set(current.map(entry => entry.id));
  const differs = entry => back.has(entry.id) && changedFields(back.get(entry.id), entry).length > 0;
  const later = [];
  for (const entry of current) {
    if (back.has(entry.id) && !differs(entry)) continue;
    if (!Object.hasOwn(meta.after, entry.id) || meta.after[entry.id] !== await fingerprint(entry)) later.push(entry);
  }
  return {
    leaving: current.filter(entry => !back.has(entry.id)).length,
    returning: restored.filter(entry => !now.has(entry.id)).length,
    reverting: current.filter(differs).length,
    later
  };
}
