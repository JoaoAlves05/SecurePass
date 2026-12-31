// The encrypted form of the account history: AES-GCM under the vault's data key, bound to the vault
// and to the key generation. It is local only and not part of the vault or backup formats.
const KIND = 'securepass-account-history';
const encoder = new TextEncoder();
const context = record => JSON.stringify({ kind: KIND, version: 1, vaultId: record.vaultId, keyEpoch: record.keyEpoch });
const aesKey = bytes => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function sealHistory(items, record, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(context(record)) }, await aesKey(bytes), encoder.encode(JSON.stringify({ items })));
  return { kind: KIND, version: 1, vaultId: record.vaultId, keyEpoch: record.keyEpoch, iv, data };
}

export async function openHistory(stored, record, bytes) {
  if (stored?.kind !== KIND || stored.version !== 1) throw new Error('History is not in a format SecurePass opens.');
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: stored.iv, additionalData: encoder.encode(context(record)) }, await aesKey(bytes), stored.data);
  const { items } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  if (!Array.isArray(items)) throw new Error('History is damaged.');
  return items;
}
