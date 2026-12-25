import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js'); const crypt = await import('../src/vault/crypto.js'); const session = await import('../src/vault/session.js'); const storage = await import('../src/utils/storage.js');
const admin = await import('../src/sync/administration.js'); const { readAdministration } = await import('../src/sync/administrationStore.js'); const { publicationStore } = await import('../src/sync/publicationStore.js');
const { createAuthorityAdoption } = await import('../src/sync/authorityAdoption.js'); const { createGlobalRotation } = await import('../src/sync/globalRotation.js');
const { createRecoveryActivationService } = await import('../src/sync/recoveryActivation.js'); const { createDeviceKey } = await import('../src/sync/signingKeyProtection.js');
const { readSignedHistory } = await import('../src/sync/signedHistoryStore.js'); const { loadAuthorization } = await import('../src/sync/authorizationStore.js');
const { verifyContentHistory } = await import('../src/sync/contentHistory2.js'); const { requireAuthorityState } = await import('../src/sync/authorizationGraph.js');
const { provider, options, deliverAll, dump, restore } = await import('./helpers/driveDevices.js');
const PASS = 'Fictional rotation master 123!'; const NEXT = 'Fictional replacement master 456!';
const entry = id => ({ id, site: 'https://example.com', username: id, password: `Fictional ${id} secret`, notes: '' });
const ids = async () => (await vault.listCredentials()).map(value => value.id).sort();
beforeEach(async () => { await vault.lockVault(); resetStorage(); });

async function setup({ linked = true, kit = false } = {}) {
  const created = await crypt.createRecord([], PASS, { version: 3 });
  await storage.writeLocalVaultRecordRaw(created.record, null); await session.activate(created.record, [], created.bytes, session.generation(), { authenticated: true }); created.bytes.fill(0);
  const vaultId = created.record.vaultId; if (linked) await publicationStore.configure({ vaultId, accountId: 'fictional-account', generation: 'generation' }, true);
  let { head } = await admin.bootstrapAdministration(PASS, { operationId: 'bootstrap', deviceId: 'first' });
  const server = provider(); const adoption = createAuthorityAdoption(options(server)); const f = { vaultId, server, adoption, service: createGlobalRotation({ adoption }) };
  if (kit) {
    const controller = createRecoveryActivationService(); const input = { draftId: crypto.randomUUID(), operationId: 'kit', expectedHead: head };
    f.code = (await controller.begin('document', PASS, input)).code; await controller.test('document', { draftId: input.draftId, code: f.code }); head = (await controller.activate('document', { ...input, saved: true })).head; controller.close();
  }
  await vault.storeCredential(entry('one')); await vault.storeCredential(entry('two')); if (linked) await deliverAll(server);
  return { ...f, head };
}
const input = async (f, values = {}) => ({ operationId: 'rotation', expectedHead: f.head, review: await f.adoption.review(), ...values });

test('rotation replaces every local protection, keeps contents and checkpoints, and survives reopening', async () => {
  const f = await setup(); areas.local.securepassBiometric = { version: 2 }; const before = await storage.readLocalVaultRecordRaw(); const count = (await storage.readRecoveryRecords()).length;
  const request = await input(f); const result = await f.service.rotate(PASS, NEXT, request);
  const record = await storage.readLocalVaultRecordRaw(); assert.notEqual(record.keyEpoch, before.keyEpoch); assert.equal(result.keyEpoch, record.keyEpoch); assert.equal(areas.local.securepassBiometric, undefined);
  assert.deepEqual(await ids(), ['one', 'two']); await vault.lockVault(); await assert.rejects(vault.unlockVault(PASS)); await vault.unlockVault(NEXT); assert.deepEqual(await ids(), ['one', 'two']);
  const history = await storage.readRecoveryRecords(); assert.equal(history.length, count);
  for (const checkpoint of history) { await assert.rejects(crypt.decryptRecord(checkpoint, PASS)); (await crypt.decryptRecord(checkpoint, NEXT)).bytes.fill(0); }
  const replay = await f.service.rotate(PASS, NEXT, request); assert.equal(replay.replayed, true); assert.equal(replay.head, result.head);
  await vault.storeCredential(entry('three')); assert.equal((await deliverAll(f.server)).idle, true); assert.equal((await f.adoption.review()).relation, 'current');
  const again = await f.service.rotate(NEXT, PASS, { operationId: 'second-rotation', expectedHead: result.head, review: await f.adoption.review() });
  const state = await loadAuthorization(f.vaultId); assert.equal(state.hash, again.head);
  const content = await verifyContentHistory((await readSignedHistory(f.vaultId)).packets, requireAuthorityState(state, { live: true }).graph);
  assert.deepEqual(content.unverified, []); assert.deepEqual(content.missing, []); assert.deepEqual(content.heads, [(await storage.readLocalVaultRecordRaw()).revision]);
});
test('another device adopts the rotation with only the new password and keeps its own unsent edit', async () => {
  const f = await setup(); const { bytes } = await session.current(await storage.readLocalVaultRecordRaw()); const other = await createDeviceKey(bytes, await storage.readLocalVaultRecordRaw()); bytes.fill(0);
  f.head = (await admin.enrollDevice(PASS, { operationId: 'enroll', deviceId: 'second', publicKey: other.envelope.publicKey, expectedHead: f.head })).head; await deliverAll(f.server);
  // Turn the copied storage into the second enrolled device.
  const second = (await dump()).map(([key, value]) => { const copy = structuredClone(value); const writer = { author: 'second', envelope: other.envelope }; if (key === 'drivePublicationState') copy.writer = writer; if (key.startsWith('driveAdministration:')) copy.localWriter = writer; return [key, copy]; });
  const rotated = await f.service.rotate(PASS, NEXT, await input(f)); await deliverAll(f.server);
  await restore(second, PASS); await vault.storeCredential(entry('offline')); await vault.lockVault(); const before = await dump();
  const review = await f.adoption.review(); assert.equal(review.relation, 'remote-ahead');
  await assert.rejects(f.adoption.adopt(PASS, review)); assert.deepEqual(await dump(), before);
  const adopted = await f.adoption.adopt(NEXT, review); assert.equal(adopted.head, rotated.head); assert.equal(adopted.masterChanged, true);
  assert.deepEqual(await ids(), ['offline', 'one', 'two']); await vault.lockVault(); await assert.rejects(vault.unlockVault(PASS)); await vault.unlockVault(NEXT);
  await vault.storeCredential(entry('after')); assert.equal((await deliverAll(f.server)).idle, true);
  for (const checkpoint of await storage.readRecoveryRecords()) (await crypt.decryptRecord(checkpoint, NEXT)).bytes.fill(0);
});
test('a rotation can leave out other devices; their local copy stays readable and cannot adopt', async () => {
  const f = await setup(); const behind = await dump(); await restore(behind, PASS);
  const { bytes } = await session.current(await storage.readLocalVaultRecordRaw()); const other = await createDeviceKey(bytes, await storage.readLocalVaultRecordRaw()); bytes.fill(0);
  f.head = (await admin.enrollDevice(PASS, { operationId: 'enroll', deviceId: 'second', publicKey: other.envelope.publicKey, expectedHead: f.head })).head; await deliverAll(f.server);
  const second = (await dump()).map(([key, value]) => { const copy = structuredClone(value); const writer = { author: 'second', envelope: other.envelope }; if (key === 'drivePublicationState') copy.writer = writer; if (key.startsWith('driveAdministration:')) copy.localWriter = writer; return [key, copy]; });
  const result = await f.service.rotate(PASS, NEXT, await input(f, { retainDevices: false })); assert.deepEqual(result.devices.map(device => device.id), ['first']); await deliverAll(f.server);
  await restore(second, PASS); const before = await dump();
  await assert.rejects(f.adoption.adopt(NEXT, await f.adoption.review()), /was removed/); assert.deepEqual(await dump(), before); assert.deepEqual(await ids(), ['one', 'two']);
});
test('a linked vault needs a complete, matching and recent review', async () => {
  const f = await setup(); const behind = await dump(); const first = await input(f); const before = await dump();
  await assert.rejects(f.service.rotate(PASS, NEXT, { ...first, review: undefined }), /Check Google Drive/);
  f.server.files.push({ id: 'unknown', body: '{}', appProperties: { vaultId: f.vaultId, revisionId: 'unseen-revision', digest: 'a'.repeat(64) } });
  await assert.rejects(f.service.rotate(PASS, NEXT, await input(f)), /not combined/); f.server.files.pop(); assert.deepEqual(await dump(), before);
  await f.service.rotate(PASS, NEXT, first); await deliverAll(f.server); await restore(behind, PASS);
  await assert.rejects(f.service.rotate(PASS, 'Fictional competing master 789!', await input(f, { operationId: 'late' })), /Adopt that change/); assert.deepEqual(await dump(), behind);
});
test('wrong password, weak password, stale head, damaged checkpoint and a lock leave the vault unchanged', async () => {
  const f = await setup({ linked: false }); const request = { operationId: 'rotation', expectedHead: f.head }; const before = await dump();
  await assert.rejects(f.service.rotate('Wrong fictional master 1!', NEXT, request)); await assert.rejects(f.service.rotate(PASS, 'short', request));
  await assert.rejects(f.service.rotate(PASS, NEXT, { ...request, expectedHead: 'a'.repeat(64) }), /head changed/); assert.deepEqual(await dump(), before);
  const damaged = before.map(([key, value]) => key === 'recovery' ? [key, [{ ...value[0], data: { ...value[0].data, iv: value[0].wrappedKey.iv } }, ...value.slice(1)]] : [key, value]);
  await restore(damaged, PASS); await assert.rejects(f.service.rotate(PASS, NEXT, request), /checkpoint/); assert.deepEqual(await dump(), damaged);
  await restore(before, PASS); const pending = assert.rejects(f.service.rotate(PASS, NEXT, request)); setTimeout(() => session.revokeSession(), 20); await pending;
  assert.deepEqual(await dump(), before); await vault.unlockVault(PASS); assert.deepEqual(await ids(), ['one', 'two']);
});
test('a kit recovers a locked vault, is consumed, and cannot be replaced by a wrong code', async () => {
  const f = await setup({ kit: true }); await vault.lockVault(); const before = await dump();
  const wrong = f.code.replace(/[a-f0-9]{16}$/, value => [...value].reverse().join('') === value ? '0'.repeat(16) : [...value].reverse().join(''));
  await assert.rejects(f.service.recover(wrong, NEXT, await input(f))); assert.deepEqual(await dump(), before);
  const result = await f.service.recover(f.code, NEXT, await input(f)); assert.equal(result.recoveryActive, false); assert.deepEqual(await ids(), ['one', 'two']);
  await vault.lockVault(); await assert.rejects(vault.unlockVault(PASS)); await vault.unlockVault(NEXT); assert.equal((await deliverAll(f.server)).idle, true);
  await assert.rejects(f.service.recover(f.code, 'Fictional third master 789!', { operationId: 'reuse', expectedHead: result.head, review: await f.adoption.review() }), /no active recovery kit/);
  assert.equal(JSON.stringify(await dump()).includes(f.code), false);
});
test('a normal rotation keeps the printed kit usable for the new keys', async () => {
  const f = await setup({ kit: true, linked: false }); const rotated = await f.service.rotate(PASS, NEXT, { operationId: 'rotation', expectedHead: f.head }); assert.equal(rotated.recoveryActive, true); await vault.lockVault();
  const recovered = await f.service.recover(f.code, 'Fictional third master 789!', { operationId: 'recovery', expectedHead: rotated.head }); assert.equal(recovered.recoveryActive, false); assert.deepEqual(await ids(), ['one', 'two']);
});
test('edits made while publication was paused are carried forward from the last signed revision', async () => {
  const f = await setup({ linked: false }); const signed = await readSignedHistory(f.vaultId); await vault.storeCredential(entry('unsigned'));
  await f.service.rotate(PASS, NEXT, { operationId: 'rotation', expectedHead: f.head }); const record = await storage.readLocalVaultRecordRaw();
  assert.deepEqual(record.parents, [signed.packets.at(-1).publication.revisionId]); assert.deepEqual(await ids(), ['one', 'two', 'unsigned']);
});
test('the ordinary password change refuses to detach an administered vault', async () => {
  const f = await setup({ linked: false }); const before = await dump(); await assert.rejects(vault.changeMasterPassword(PASS, NEXT), /managed across devices/); assert.deepEqual(await dump(), before); assert.ok(f.head);
});
