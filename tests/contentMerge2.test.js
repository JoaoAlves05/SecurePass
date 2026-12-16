import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js'); const crypt = await import('../src/vault/crypto.js'); const session = await import('../src/vault/session.js'); const storage = await import('../src/utils/storage.js');
const admin = await import('../src/sync/administration.js'); const { publicationStore } = await import('../src/sync/publicationStore.js'); const { createDeviceKey } = await import('../src/sync/signingKeyProtection.js');
const { createDriveReviewService } = await import('../src/vault/driveReview.js'); const { createDriveReader } = await import('../src/sync/driveTransport.js');
const { createAuthorityAdoption } = await import('../src/sync/authorityAdoption.js'); const { createGlobalRotation } = await import('../src/sync/globalRotation.js'); const { readSignedHistory } = await import('../src/sync/signedHistoryStore.js');
const { provider, options, deliverAll, dump, restore, asDevice } = await import('./helpers/driveDevices.js');
const PASS = 'Fictional merge master 123!'; const OWNER = 'document';
const entry = (id, password = `Fictional ${id} secret`) => ({ id, site: 'https://example.com', username: id, password, notes: '' });
const all = async () => Object.fromEntries((await vault.listCredentials()).map(value => [value.id, value.password]));
beforeEach(async () => { await vault.lockVault(); resetStorage(); });
async function setup() {
  chrome.identity = { getAuthToken: async () => ({ token: 'fictional-token' }) };
  chrome.runtime.getManifest = () => ({ permissions: ['identity'], oauth2: { client_id: '123-fictional.apps.googleusercontent.com', scopes: ['https://www.googleapis.com/auth/drive.appdata'] } });
  areas.local.googleDriveConnection = { state: 'connected', generation: 'generation', accountId: 'fictional-account' };
  const created = await crypt.createRecord([], PASS, { version: 3 }); await storage.writeLocalVaultRecordRaw(created.record, null);
  await session.activate(created.record, [], created.bytes, session.generation(), { authenticated: true }); const vaultId = created.record.vaultId;
  await publicationStore.configure({ vaultId, accountId: 'fictional-account', generation: 'generation' }, true);
  const first = await admin.bootstrapAdministration(PASS, { operationId: 'bootstrap', deviceId: 'first' });
  const other = await createDeviceKey(created.bytes, created.record); created.bytes.fill(0);
  const { head } = await admin.enrollDevice(PASS, { operationId: 'enroll', deviceId: 'second', publicKey: other.envelope.publicKey, expectedHead: first.head });
  await vault.storeCredential(entry('shared')); const server = provider(); await deliverAll(server);
  const review = createDriveReviewService({ makeReader: async () => createDriveReader({ ...options(server), assertBinding: async () => {} }) });
  return { vaultId, head, server, review, second: await asDevice('second', other.envelope), first: await dump() };
}
const inspect = f => f.review.inspect(OWNER, crypto.randomUUID());
async function merge(f, revision, decisions = {}) { const token = crypto.randomUUID(); const preview = await f.review.preview(revision, OWNER, token); return { preview, result: await f.review.commit(token, OWNER, decisions) }; }

test('a strictly newer remote version is applied unchanged without creating another revision', async () => {
  const f = await setup(); await vault.storeCredential(entry('new')); await vault.deleteCredential('shared'); const remote = await storage.readLocalVaultRecordRaw(); await deliverAll(f.server);
  await restore(f.second, PASS); const found = await inspect(f); assert.deepEqual(found.copies.map(copy => copy.revision), [remote.revision]); const posts = f.server.posts;
  const { result } = await merge(f, remote.revision); assert.equal(result.forwarded, true); assert.deepEqual(await storage.readLocalVaultRecordRaw(), remote); assert.deepEqual(await all(), { new: 'Fictional new secret' });
  assert.equal((await deliverAll(f.server)).idle, true); assert.equal(f.server.posts, posts); assert.deepEqual((await inspect(f)).copies, []);
  await vault.storeCredential(entry('follow-up')); assert.equal((await deliverAll(f.server)).idle, true);
});
test('two devices converge after independent edits and an explicit conflict decision', async () => {
  const f = await setup(); await vault.updateCredential('shared', { password: 'first version' }); await vault.storeCredential(entry('from-first')); await deliverAll(f.server); const first = await dump();
  await restore(f.second, PASS); await vault.updateCredential('shared', { password: 'second version' }); await vault.storeCredential(entry('from-second')); await deliverAll(f.server);
  const [copy] = (await inspect(f)).copies; const { preview } = await merge(f, copy.revision, { shared: 'remote' }); assert.deepEqual(preview.conflicts.map(item => item.id), ['shared']);
  const expected = { shared: 'first version', 'from-first': 'Fictional from-first secret', 'from-second': 'Fictional from-second secret' }; assert.deepEqual(await all(), expected); await deliverAll(f.server);
  await restore(first, PASS); const [merged] = (await inspect(f)).copies; assert.equal((await merge(f, merged.revision)).result.forwarded, true); assert.deepEqual(await all(), expected); assert.deepEqual((await inspect(f)).copies, []);
});
test('damaged and unauthenticated files are counted but never hide valid versions', async () => {
  const f = await setup(); await vault.storeCredential(entry('valid')); await deliverAll(f.server); const good = (await storage.readLocalVaultRecordRaw()).revision;
  f.server.files.push({ id: 'garbage', body: 'not json', appProperties: { vaultId: f.vaultId, revisionId: 'garbage' } });
  const copied = f.server.files.find(file => file.appProperties.revisionId === good); f.server.files.push({ ...copied, id: 'forged', body: copied.body.replace(good, 'forged-id'), appProperties: { ...copied.appProperties, revisionId: 'forged-id' } });
  await restore(f.second, PASS); const found = await inspect(f); assert.deepEqual(found.copies.map(copy => copy.revision), [good]); assert.equal(found.issues, 2);
});
test('a removed writer cannot add content after its removal', async () => {
  const f = await setup(); await restore(f.second, PASS); await vault.storeCredential(entry('intruder')); const { operations } = await publicationStore.context().then(async () => (await dump()).find(([key]) => key === 'drivePublicationState')[1]);
  await restore(f.first, PASS); await admin.revokeDevice(PASS, { operationId: 'revoke', deviceId: 'second', expectedHead: f.head }); await deliverAll(f.server);
  const { publication } = operations.at(-1); f.server.files.push({ id: 'late', body: publication.body, appProperties: { vaultId: f.vaultId, revisionId: publication.revisionId, digest: 'a'.repeat(64) } });
  const found = await inspect(f); assert.deepEqual(found.copies, []); assert.equal(found.issues, 1); assert.deepEqual(Object.keys(await all()), ['shared']);
});
test('offline edits made before a received rotation merge with the other device afterwards', async () => {
  const f = await setup(); const NEXT = 'Fictional rotated merge master 456!'; const adoption = createAuthorityAdoption(options(f.server)); const rotation = createGlobalRotation({ adoption });
  await vault.storeCredential(entry('before-rotation')); await deliverAll(f.server); await rotation.rotate(PASS, NEXT, { operationId: 'rotate', expectedHead: f.head, review: await adoption.review() }); await vault.storeCredential(entry('after-rotation')); await deliverAll(f.server);
  await restore(f.second, PASS); await vault.storeCredential(entry('offline')); await adoption.adopt(NEXT, await adoption.review());
  const [copy] = (await inspect(f)).copies; const { preview } = await merge(f, copy.revision); assert.deepEqual(preview.conflicts, []);
  assert.deepEqual(Object.keys(await all()).sort(), ['after-rotation', 'before-rotation', 'offline', 'shared']); assert.equal((await deliverAll(f.server)).idle, true);
});
test('long use does not exhaust signed history, and undelivered packets are never retired', async () => {
  const f = await setup();
  for (let index = 0; index < 140; index++) { await vault.updateCredential('shared', { password: `version ${index}` }); if (index % 20 === 19) await deliverAll(f.server); }
  const { packets } = await readSignedHistory(f.vaultId); assert.ok(packets.length <= 97); assert.deepEqual(await all(), { shared: 'version 139' });
  const { retireSignedHistory } = await import('../src/sync/signedHistoryModel.js'); const value = { version: 2, packets: Array.from({ length: 100 }, (_, index) => ({ authorization: 'a'.repeat(64), publication: { vaultId: 'v', revisionId: `r${index}`, body: '{}' } })) };
  assert.equal(retireSignedHistory(value, new Set(['r0'])).packets.length, 100); assert.equal(retireSignedHistory(value, new Set(['r10'])).packets[0].publication.revisionId, 'r10'); assert.equal(retireSignedHistory(value, new Set()).packets.length, 64);
  await restore(f.second, PASS); const [copy] = (await inspect(f)).copies; await merge(f, copy.revision); assert.deepEqual(await all(), { shared: 'version 139' });
});
test('a criss-cross history asks for decisions instead of guessing a base', async () => {
  const f = await setup(); await vault.storeCredential(entry('a')); await deliverAll(f.server); const a1 = await dump(); const aRevision = (await storage.readLocalVaultRecordRaw()).revision;
  await restore(f.second, PASS); await vault.storeCredential(entry('b')); await deliverAll(f.server); const bRevision = (await storage.readLocalVaultRecordRaw()).revision;
  await merge(f, aRevision); const second = await dump(); await restore(a1, PASS); await merge(f, bRevision); await vault.updateCredential('shared', { password: 'changed later' }); await deliverAll(f.server);
  await restore(second, PASS); await deliverAll(f.server); const [copy] = (await inspect(f)).copies; const token = crypto.randomUUID(); const preview = await f.review.preview(copy.revision, OWNER, token);
  assert.deepEqual(preview.conflicts.map(item => item.id), ['shared']); await f.review.commit(token, OWNER, { shared: 'remote' }); assert.deepEqual(await all(), { shared: 'changed later', a: 'Fictional a secret', b: 'Fictional b secret' });
});
