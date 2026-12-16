import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome, resetStorage } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js'); const crypt = await import('../src/vault/crypto.js'); const session = await import('../src/vault/session.js');
const admin = await import('../src/sync/administration.js'); const storage = await import('../src/utils/storage.js');
const { DB_STORE_NAME } = await import('../src/constants.js');
const { readAdministration } = await import('../src/sync/administrationStore.js');
const { publicationStore } = await import('../src/sync/publicationStore.js');
const { createAdministrationRuntime } = await import('../src/sync/administrationRuntime.js');
const { createAuthorityAdoption } = await import('../src/sync/authorityAdoption.js');
const { discoverAuthority } = await import('../src/sync/authorityDiscovery.js');
const { readSignedHistory } = await import('../src/sync/signedHistoryStore.js');
const signatures = await import('../src/sync/signedProtocol.js');
const PASS = 'Fictional adoption master 123!';
beforeEach(async () => { await vault.lockVault(); resetStorage(); });

function provider() {
  const files = []; const server = { files, posts: 0, onList: null, async fetchImpl(url, options) {
    if (options.method === 'POST') {
      server.posts++; const boundary = options.headers['Content-Type'].split('boundary=')[1]; const parts = options.body.split(`--${boundary}`);
      const metadata = JSON.parse(parts[1].split('\r\n\r\n')[1].trim()); const body = parts[2].split('\r\n\r\n')[1].slice(0, -2);
      const file = { id: `file-${files.length + 1}`, body, appProperties: metadata.appProperties }; files.push(file); return Response.json({ id: file.id });
    }
    if (url.includes('alt=media')) return new Response(files.find(file => file.id === new URL(url).pathname.split('/').pop()).body);
    const listing = files.map(({ body, ...file }) => file); await server.onList?.();
    return Response.json({ files: listing });
  } };
  return server;
}
const options = server => ({ assertAccount: async () => {}, getToken: async () => 'fictional-token', fetchImpl: server.fetchImpl });
const deliver = server => createAdministrationRuntime({ ...options(server), writesReviewed: () => true }).run();
async function dump() {
  const db = await storage.getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readonly'); const keys = tx.objectStore(DB_STORE_NAME).getAllKeys(); const values = tx.objectStore(DB_STORE_NAME).getAll();
    tx.oncomplete = () => { db.close(); resolve(keys.result.map((key, index) => [key, values.result[index]])); }; tx.onabort = tx.onerror = reject;
  });
}
async function restore(device) {
  const db = await storage.getDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readwrite'); const store = tx.objectStore(DB_STORE_NAME); store.clear(); for (const [key, value] of device) store.put(value, key);
    tx.oncomplete = resolve; tx.onabort = tx.onerror = reject;
  }); db.close();
  const record = await storage.readLocalVaultRecordRaw(); const opened = await crypt.decryptRecord(record, PASS);
  await session.activate(record, opened.entries, opened.bytes, session.generation(), { authenticated: true }); opened.bytes.fill(0);
}
async function setup() {
  const created = await crypt.createRecord([], PASS, { version: 3 });
  await storage.writeLocalVaultRecordRaw(created.record, null); await session.activate(created.record, [], created.bytes, session.generation(), { authenticated: true }); created.bytes.fill(0);
  const binding = { vaultId: created.record.vaultId, accountId: 'fictional-account', generation: 'generation' }; await publicationStore.configure(binding, true);
  const first = await admin.bootstrapAdministration(PASS, { operationId: 'bootstrap', deviceId: 'first' });
  const server = provider(); await deliver(server);
  return { binding, first, server, vaultId: binding.vaultId, behind: await dump(), service: createAuthorityAdoption(options(server)) };
}
const enroll = async (head, deviceId = 'second') => admin.enrollDevice(PASS, { operationId: `enroll-${deviceId}`, deviceId, publicKey: (await signatures.generateSigningKey()).publicKey, expectedHead: head });

test('a device behind adopts received authority, keeps content and queue, and can edit again', async () => {
  const f = await setup();
  await vault.storeCredential({ id: 'local', site: 'https://example.com', username: 'user', password: 'Fictional local secret', notes: '' });
  const behind = await dump();
  const ahead = await enroll(f.first.head); await deliver(f.server);
  await restore(behind); const before = await readAdministration(f.vaultId); const old = await storage.readLocalVaultRecordRaw(); const signed = await readSignedHistory(f.vaultId);
  const review = await f.service.review();
  assert.equal(review.relation, 'remote-ahead'); assert.equal((await readAdministration(f.vaultId)).authority.head, f.first.head);
  const result = await f.service.adopt(PASS, review);
  assert.equal(result.head, ahead.head); assert.equal(result.writerAuthorized, true);
  assert.deepEqual(result.devices.map(device => device.id), ['first', 'second']);
  const after = await readAdministration(f.vaultId); const kept = new Set(after.publication.operations.map(operation => operation.id));
  assert.ok(before.publication.operations.length && before.publication.operations.every(operation => kept.has(operation.id)));
  assert.deepEqual(after.administration.operations, before.administration.operations);
  const history = await readSignedHistory(f.vaultId); assert.deepEqual(history.packets.slice(0, signed.packets.length), signed.packets);
  assert.deepEqual((await storage.readLocalVaultRecordRaw()).parents, [old.revision]);
  await vault.storeCredential({ id: 'later', site: 'https://example.org', username: 'user', password: 'Fictional later secret', notes: '' });
  assert.deepEqual((await vault.listCredentials()).map(entry => entry.id).sort(), ['later', 'local']);
  assert.equal((await f.service.review()).relation, 'current');
  const next = await enroll(ahead.head, 'third'); assert.equal(next.devices.length, 3);
});
test('concurrent administrations are reported as a fork and neither branch is replaced', async () => {
  const f = await setup(); const remote = await enroll(f.first.head); await deliver(f.server);
  await restore(f.behind); const local = await enroll(f.first.head, 'rival'); const before = await dump();
  const review = await f.service.review();
  assert.equal(review.relation, 'fork'); assert.equal(review.localHead, local.head); assert.deepEqual(review.remoteHeads, [remote.head]);
  assert.throws(() => f.service.adopt(PASS, review), /fork/i); assert.deepEqual(await dump(), before);
});
test('received revocation removes only local write permission', async () => {
  const f = await setup(); const second = await enroll(f.first.head); await deliver(f.server); const behind = await dump();
  await admin.revokeDevice(PASS, { operationId: 'revoke', deviceId: 'first', expectedHead: second.head }); await deliver(f.server);
  await restore(behind); const record = await storage.readLocalVaultRecordRaw(); const queued = (await readAdministration(f.vaultId)).publication.operations;
  const result = await f.service.adopt(PASS, await f.service.review()); assert.equal(result.writerAuthorized, false);
  const after = await readAdministration(f.vaultId);
  assert.deepEqual(await storage.readLocalVaultRecordRaw(), record); assert.deepEqual(after.publication.operations, queued);
  assert.equal(after.publication.writer, undefined); assert.equal(after.publication.enabled, false); assert.equal(after.administration.localWriter, undefined);
});
test('missing, altered or changing remote history never looks empty or current', async () => {
  const f = await setup(); const [file] = f.server.files;
  f.server.files.length = 0; await assert.rejects(f.service.review(), /missing remotely/);
  f.server.files.push({ ...file, body: `${file.body} ` }); await assert.rejects(f.service.review(), /digest/);
  f.server.files[0] = file; let lists = 0;
  f.server.onList = () => { if (++lists === 1) f.server.files.push({ ...file, id: 'copy' }); };
  await assert.rejects(f.service.review(), /changed/);
  f.server.onList = null; assert.equal((await f.service.review()).relation, 'current');
  f.server.files[1] = { ...file, id: 'renamed', appProperties: { ...file.appProperties, revisionId: 'a'.repeat(64) } };
  await assert.rejects(f.service.review(), /identity mismatch/);
});
test('wrong password, expiry, changed authority and forged reviews leave storage unchanged', async () => {
  const f = await setup(); await enroll(f.first.head); await deliver(f.server); await restore(f.behind);
  let clock = 1000; const service = createAuthorityAdoption({ ...options(f.server), now: () => clock }); const before = await dump();
  const review = await service.review();
  await assert.rejects(service.adopt('Wrong fictional password 1!', review));
  assert.throws(() => service.adopt(PASS, { ...review }), /review is required/);
  clock += 2 * 60 * 1000; await assert.rejects(service.adopt(PASS, review), /expired/); assert.deepEqual(await dump(), before);
  const fresh = await service.review(); await enroll(f.first.head, 'rival'); const changed = await dump();
  await assert.rejects(service.adopt(PASS, fresh), /changed/); assert.deepEqual(await dump(), changed);
});
test('a lock during adoption aborts the whole transaction and the same review can be retried', async () => {
  const f = await setup(); const ahead = await enroll(f.first.head); await deliver(f.server); await restore(f.behind);
  let lock = false; const service = createAuthorityAdoption({ ...options(f.server), assertAccount: async () => { if (lock) await session.revokeSession(); } });
  const review = await service.review(); lock = true;
  await assert.rejects(service.adopt(PASS, review)); assert.deepEqual(await dump(), f.behind);
  lock = false; await restore(f.behind); assert.equal((await service.adopt(PASS, review)).head, ahead.head);
});
test('undelivered local authority is local-ahead and stays pending', async () => {
  const f = await setup(); await enroll(f.first.head); const before = await dump(); const review = await f.service.review();
  assert.equal(review.relation, 'local-ahead'); assert.throws(() => f.service.adopt(PASS, review), /no newer/); assert.deepEqual(await dump(), before);
});
test('a profile without authority needs an independent root, and absence needs a complete listing', async () => {
  const f = await setup(); const { authority } = await readAdministration(f.vaultId); const trust = { vaultId: f.vaultId, rootFingerprint: authority.rootFingerprint };
  const reader = { list: async () => f.server.files, download: async (_binding, id) => f.server.files.find(file => file.id === id).body };
  const input = { reader, binding: f.binding, trust, assertCurrent: async () => {} };
  const found = await discoverAuthority(input); assert.equal(found.relation, 'received'); assert.equal(found.packet.head, f.first.head);
  await assert.rejects(discoverAuthority({ ...input, trust: { ...trust, rootFingerprint: 'b'.repeat(64) } }), /Untrusted/);
  await assert.rejects(discoverAuthority({ ...input, trust: { vaultId: f.vaultId } }), /independent root/);
  assert.equal((await discoverAuthority({ ...input, reader: { ...reader, list: async () => [] } })).relation, 'absent');
  await assert.rejects(discoverAuthority({ ...input, reader: { ...reader, list: async () => undefined } }), /Incomplete/);
  await assert.rejects(discoverAuthority({ ...input, assertCurrent: async () => { throw new Error('Account changed'); } }), /Account changed/);
});
test('a validly signed key rotation is refused without changing local data', async () => {
  const f = await setup(); const graph = await import('../src/sync/authorizationGraph.js'); const keys = await import('../src/sync/signingKeyProtection.js');
  const { protectionDigest } = await import('../src/sync/revisionProtocol2.js'); const { vaultProtectionFromRecord } = await import('../src/sync/vaultProtection.js');
  const { createAdministrationPublication2 } = await import('../src/sync/administrationProtocol2.js');
  const { authority, administration } = await readAdministration(f.vaultId); const record = await storage.readLocalVaultRecordRaw(); const [root] = authority.chain;
  const rotated = await crypt.createRecord([], PASS, { version: 3, vaultId: f.vaultId }); rotated.bytes.fill(0);
  const next = await keys.createAdministrativeKey(PASS, rotated.record); const privateKey = await keys.unlockAdministrativeKey(administration.envelope, PASS, record);
  const signed = await graph.createAuthorityState({ ...root.payload, keyEpoch: rotated.record.keyEpoch, revision: 'rotated', parents: [authority.head], reason: 'rotate', adminKey: next.envelope.publicKey, protectionDigest: await protectionDigest(rotated.record) }, [{ parent: authority.head, role: 'admin', privateKey }]);
  const packet = await createAdministrationPublication2([root, signed], next.envelope, { vaultProtection: vaultProtectionFromRecord(rotated.record), keyHistory: null, recovery: null }, { vaultId: f.vaultId, rootFingerprint: authority.rootFingerprint });
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(packet.body))).toString('hex');
  f.server.files.push({ id: 'rotated', body: packet.body, appProperties: { vaultId: f.vaultId, revisionId: packet.revisionId, digest, kind: 'authorization' } });
  const before = await dump(); const review = await f.service.review(); assert.equal(review.relation, 'remote-ahead');
  await assert.rejects(f.service.adopt(PASS, review), /rotated the vault keys/); assert.deepEqual(await dump(), before);
});
