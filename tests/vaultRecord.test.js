import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
const crypt = await import('../src/vault/crypto.js');

const PASS = 'Fictional record master password 123!';
const entries = [{ id: 'one', site: 'https://example.com', password: 'Fictional secret', notes: '汉'.repeat(4096) }];
const random = length => crypt.encodeKey(crypto.getRandomValues(new Uint8Array(length)));

test('revision, epoch, ancestry and ciphertext tampering fail authenticated decryption', async () => {
  const { record, bytes } = await crypt.createRecord(entries, PASS);
  assert.equal((await crypt.decryptWithKey(record, bytes))[0].notes, entries[0].notes);
  for (const changed of [{ ...record, revision: crypto.randomUUID() }, { ...record, keyEpoch: crypto.randomUUID() }, { ...record, vaultId: crypto.randomUUID() }, { ...record, parents: ['other-parent'] }, { ...record, data: { ...record.data, ciphertext: random(48) } }]) {
    await assert.rejects(crypt.decryptWithKey(changed, bytes));
  }
});

test('a checkpoint reprotected under the same content ID gets fresh ciphertext with the same contents', async () => {
  const first = await crypt.createRecord(entries, PASS);
  const payload = await crypt.decryptPayloadWithKey(first.record, first.bytes);
  const a = await crypt.protectCheckpoint(first.record, payload.entries, first.record, first.bytes, payload);
  const b = await crypt.protectCheckpoint(first.record, payload.entries, first.record, first.bytes, payload);
  assert.equal(a.revision, b.revision); assert.notEqual(a.data.ciphertext, b.data.ciphertext);
  assert.deepEqual(await crypt.decryptPayloadWithKey(a, first.bytes), await crypt.decryptPayloadWithKey(b, first.bytes));
});

test('invalid master passwords and root keys are rejected', async () => {
  for (const passphrase of [undefined, '', {}, 'x'.repeat(1025)]) await assert.rejects(crypt.createRecord(entries, passphrase), /master password/);
  const { record } = await crypt.createRecord(entries, PASS);
  await assert.rejects(crypt.decryptWithKey(record, new Uint8Array(16)), /256-bit/);
});
