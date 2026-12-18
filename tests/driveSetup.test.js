import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { IDBObjectStore } from 'fake-indexeddb';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js'); const crypt = await import('../src/vault/crypto.js'); const session = await import('../src/vault/session.js'); const storage = await import('../src/utils/storage.js');
const { createDriveSetup } = await import('../src/sync/driveSetup.js'); const { migrateVault } = await import('../src/sync/vaultMigration.js'); const { administrationStatus, revokeDevice } = await import('../src/sync/administration.js');
const { publicationStore } = await import('../src/sync/publicationStore.js'); const { createAuthorityAdoption } = await import('../src/sync/authorityAdoption.js'); const { createGlobalRotation } = await import('../src/sync/globalRotation.js');
const { createForkResolution } = await import('../src/sync/forkResolution.js'); const { createRecoveryActivationService } = await import('../src/sync/recoveryActivation.js'); const { readAdministration } = await import('../src/sync/administrationStore.js');
const { createDriveReviewService } = await import('../src/vault/driveReview.js'); const { createDriveReader } = await import('../src/sync/driveTransport.js'); const { readSignedHistory } = await import('../src/sync/signedHistoryStore.js');
const { checkpointStatus } = await import('../src/vault/checkpoints.js');
const { provider, options, deliverAll, dump, load, restore } = await import('./helpers/driveDevices.js');
const PASS = 'Fictional setup master 123!'; const LOCAL = 'Fictional local master 456!'; const NEXT = 'Fictional changed master 789!'; const OWNER = 'document';
const account = { accountId: 'fictional-account', generation: 'generation' };
const entry = (id, password = `Fictional ${id} secret`) => ({ id, site: 'https://example.com', username: id, password, notes: '' });
const all = async () => Object.fromEntries((await vault.listCredentials()).map(value => [value.id, value.password]));
const names = async () => (await vault.listCredentials()).map(value => value.username).sort();
const setupFor = (server, value = account) => createDriveSetup({ ...options(server), account: async () => value });
beforeEach(async () => { await vault.lockVault(); resetStorage(); await load([]); });
async function first(server = provider()) {
  chrome.identity = { getAuthToken: async () => ({ token: 'fictional-token' }) };
  chrome.runtime.getManifest = () => ({ permissions: ['identity'], oauth2: { client_id: '123-fictional.apps.googleusercontent.com', scopes: ['https://www.googleapis.com/auth/drive.appdata'] } });
  areas.local.googleDriveConnection = { state: 'connected', ...account };
  await vault.initializeVault(PASS); await vault.storeCredential(entry('shared')); const setup = setupFor(server);
  const { head } = await setup.createRemote(PASS, { operationId: 'setup', deviceId: 'first' }); await deliverAll(server);
  return { server, setup, head, vaultId: (await storage.readLocalVaultRecordRaw()).vaultId };
}
async function blank() { await vault.lockVault(); await load([]); }
const choice = (deviceId, extra) => ({ operationId: `join-${deviceId}`, deviceId, codeConfirmed: true, ...extra });
async function joined(f, deviceId = 'second', extra = {}) { await blank(); return f.setup.join(PASS, await f.setup.inspect(f.vaultId), choice(deviceId, extra)); }
const reviewFor = server => createDriveReviewService({ makeReader: async () => createDriveReader({ ...options(server), assertBinding: async () => {} }) });
async function mergeAll(server, decisions = {}) {
  const review = reviewFor(server);
  for (let index = 0; index < 5; index++) { const { copies } = await review.inspect(OWNER, crypto.randomUUID()); if (!copies.length) return; const token = crypto.randomUUID(); await review.preview(copies[0].revision, OWNER, token); await review.commit(token, OWNER, decisions); }
  throw new Error('Versions did not converge.');
}

test('migration converts a local vault and its checkpoints once, without changing its contents', async () => {
  await vault.initializeVault(PASS); await vault.storeCredential(entry('one')); await vault.storeCredential(entry('two')); const before = await all(); const { vaultId } = await storage.readLocalVaultRecordRaw();
  await assert.rejects(migrateVault('Wrong fictional master 1!')); assert.equal((await storage.readLocalVaultRecordRaw()).version, 2);
  assert.equal((await migrateVault(PASS)).migrated, true); const record = await storage.readLocalVaultRecordRaw(); assert.deepEqual([record.version, record.vaultId, record.parents], [3, vaultId, []]); assert.deepEqual(await all(), before);
  for (const checkpoint of await storage.readRecoveryRecords()) { assert.equal(checkpoint.keyEpoch, record.keyEpoch); await crypt.decryptRecord(checkpoint, PASS); }
  assert.equal((await migrateVault(PASS)).migrated, false); await vault.lockVault(); await vault.unlockVault(PASS); assert.deepEqual(await all(), before);
});
test('an interrupted setup continues after edits, and a second vault needs an explicit choice', async () => {
  const server = provider(); await vault.initializeVault(PASS); await vault.storeCredential(entry('one')); await migrateVault(PASS); await vault.storeCredential(entry('between')); const setup = setupFor(server);
  const created = await setup.createRemote(PASS, { operationId: 'setup', deviceId: 'first' }); assert.equal((await setup.createRemote(PASS, { operationId: 'setup', deviceId: 'first' })).head, created.head);
  await deliverAll(server); assert.deepEqual(Object.keys(await all()).sort(), ['between', 'one']); await assert.rejects(setup.createRemote(PASS, { operationId: 'again', deviceId: 'first' }), /already set up/);
  await blank(); await vault.initializeVault(LOCAL); const posts = server.posts;
  await assert.rejects(setup.createRemote(LOCAL, { operationId: 'other', deviceId: 'other' }), /already has a SecurePass vault/); assert.equal((await storage.readLocalVaultRecordRaw()).version, 2); assert.equal(server.posts, posts);
  await setup.createRemote(LOCAL, { operationId: 'other', deviceId: 'other', acknowledgeOthers: true }); await deliverAll(server); assert.equal((await setup.catalog()).vaults.length, 2);
});
test('a new profile connects with the vault password, enrolls itself and both devices converge', async () => {
  const f = await first(); const one = await dump(); await blank(); const token = await f.setup.inspect(f.vaultId); assert.match(token.securityCode, /^([a-f0-9]{4} ){7}[a-f0-9]{4}$/);
  await assert.rejects(f.setup.join('Wrong fictional master 1!', token, choice('second')), /Could not unlock/); await assert.rejects(f.setup.join(PASS, token, { ...choice('second'), codeConfirmed: false }), /security code/); assert.deepEqual(await dump(), []);
  const result = await f.setup.join(PASS, token, choice('second')); assert.equal(result.count, 1); assert.deepEqual(await all(), { shared: 'Fictional shared secret' });
  assert.deepEqual((await administrationStatus()).devices.map(device => device.id), ['first', 'second']); await vault.storeCredential(entry('from-second')); await deliverAll(f.server); await vault.lockVault(); await vault.unlockVault(PASS);
  await restore(one, PASS); const adoption = createAuthorityAdoption(options(f.server)); await vault.storeCredential(entry('from-first')); await adoption.adopt(PASS, await adoption.review()); await mergeAll(f.server); assert.deepEqual(await names(), ['from-first', 'from-second', 'shared']);
});
test('connecting a profile that already has another vault combines it and keeps a recoverable copy', async () => {
  const f = await first(); await blank(); await vault.initializeVault(LOCAL); await vault.storeCredential(entry('shared', 'a different secret')); await vault.storeCredential(entry('only-local')); const token = await f.setup.inspect(f.vaultId); const before = await dump();
  await assert.rejects(f.setup.join(PASS, token, choice('second')), /already has a vault/); await assert.rejects(f.setup.join(PASS, token, choice('second', { localMode: 'combine', localPassphrase: PASS })), /on this device is incorrect/); assert.deepEqual(await dump(), before);
  const result = await f.setup.join(PASS, token, choice('second', { localMode: 'combine', localPassphrase: LOCAL })); assert.equal(result.added, 2); assert.deepEqual(await names(), ['only-local', 'shared', 'shared']);
  const archived = await storage.readRecoveryRecords(); assert.equal(archived.length, 3); assert.equal((await crypt.decryptRecord(archived[0], PASS)).entries.length, 2); assert.equal((await checkpointStatus()).length, 3);
});
test('failed installation leaves the profile exactly as it was', async () => {
  const f = await first(); await blank(); await vault.initializeVault(LOCAL); const before = await dump(); const token = await f.setup.inspect(f.vaultId); const put = IDBObjectStore.prototype.put; let hit = false;
  IDBObjectStore.prototype.put = function (value, key) { if (key === 'drivePublicationState') { hit = true; throw new Error('Injected failure.'); } return put.call(this, value, key); };
  try { await assert.rejects(f.setup.join(PASS, token, choice('second', { localMode: 'archive', localPassphrase: LOCAL }))); } finally { IDBObjectStore.prototype.put = put; }
  assert.equal(hit, true); assert.deepEqual(await dump(), before); await vault.unlockVault(LOCAL);
});
test('the printed kit recovers the vault on a new profile and removes lost devices', async () => {
  const f = await first(); const kits = createRecoveryActivationService(); const draftId = crypto.randomUUID(); const draft = await kits.begin(OWNER, PASS, { operationId: 'kit', expectedHead: f.head, draftId });
  await kits.test(OWNER, { draftId, code: draft.code }); await kits.activate(OWNER, { draftId, operationId: 'kit', expectedHead: f.head, saved: true }); kits.close(); await deliverAll(f.server); const lost = await dump(); await blank();
  const token = await f.setup.inspect(f.vaultId); assert.equal(token.recoveryAvailable, true); await assert.rejects(f.setup.recover(draft.code.replace(/.$/, value => value === '0' ? '1' : '0'), NEXT, token, choice('new')), /does not open/); assert.deepEqual(await dump(), []);
  const result = await f.setup.recover(draft.code, NEXT, token, choice('new')); assert.equal(result.masterChanged, true); assert.equal(result.recoveryActive, false); await deliverAll(f.server); await vault.lockVault(); await assert.rejects(vault.unlockVault(PASS)); await vault.unlockVault(NEXT); assert.deepEqual(await names(), ['shared']);
  assert.deepEqual((await administrationStatus()).devices.map(device => device.id), ['new']); await restore(lost, PASS); const adoption = createAuthorityAdoption(options(f.server)); await assert.rejects(adoption.adopt(NEXT, await adoption.review()), /was removed/);
});
test('pausing, editing and reconnecting the same account signs and delivers the pending edits', async () => {
  const f = await first(); await vault.storeCredential(entry('queued')); await publicationStore.disable(); await vault.storeCredential(entry('paused-1')); await vault.storeCredential(entry('paused-2'));
  const again = setupFor(f.server, { ...account, generation: 'reconnected' }); assert.equal((await again.resume()).signed, true); assert.equal((await deliverAll(f.server)).idle, true);
  const { revision } = await storage.readLocalVaultRecordRaw(); assert.ok(f.server.files.some(file => file.appProperties.revisionId === revision)); await vault.storeCredential(entry('after')); await deliverAll(f.server); assert.equal((await again.resume()).signed, false);
  await publicationStore.disable(); const before = await dump(); await assert.rejects(setupFor(f.server, { accountId: 'another', generation: 'x' }).resume(), /different Google account/); assert.deepEqual(await dump(), before);
  await joined(f); assert.deepEqual(await names(), ['after', 'paused-1', 'paused-2', 'queued', 'shared']);
});
for (const rotated of [false, true]) test(`two concurrent device changes are resolved with ${rotated ? 'both passwords' : 'one password'} and nothing is lost`, async () => {
  const f = await first(); await joined(f); await deliverAll(f.server); const second = await dump(); const base = (await administrationStatus()).head; const adoption = createAuthorityAdoption(options(f.server));
  if (rotated) await createGlobalRotation({ adoption }).rotate(PASS, NEXT, { operationId: 'rotate', expectedHead: base, review: await adoption.review() });
  else await f.setup.join(PASS, (await blank(), await f.setup.inspect(f.vaultId)), choice('third'));
  await vault.storeCredential(entry('branch-a')); const other = await dump();
  await restore(second, PASS); await revokeDevice(PASS, { operationId: 'revoke', deviceId: 'first', expectedHead: base }); await vault.storeCredential(entry('branch-b')); await deliverAll(f.server); const local = await dump();
  await restore(other, rotated ? NEXT : PASS); await deliverAll(f.server); await restore(local, PASS);
  const forks = createForkResolution({ adoption }); const token = await forks.review(); assert.equal(token.keysDiffer, rotated); const FINAL = 'Fictional resolved master 321!';
  if (rotated) { await assert.rejects(forks.resolve(PASS, FINAL, token, { operationId: 'resolve' }), /different password/); assert.deepEqual(await dump(), local); }
  const result = await forks.resolve(PASS, FINAL, token, { operationId: 'resolve', otherPassphrase: rotated ? NEXT : undefined });
  assert.deepEqual(result.devices.map(device => device.id), rotated ? ['second'] : ['second', 'third']);
  await mergeAll(f.server); assert.deepEqual(await names(), ['branch-a', 'branch-b', 'shared']); await deliverAll(f.server); await vault.lockVault(); await vault.unlockVault(FINAL);
  if (!rotated) { await restore(other, PASS); await adoption.adopt(FINAL, await adoption.review()); await mergeAll(f.server); assert.deepEqual(await names(), ['branch-a', 'branch-b', 'shared']); }
});
test('only versions this device replaced long ago are removed, by exact digest', async () => {
  const f = await first(); for (let index = 0; index < 110; index++) { await vault.updateCredential('shared', { password: `version ${index}` }); if (index % 20 === 19) await deliverAll(f.server); } await deliverAll(f.server);
  const { retired } = await readSignedHistory(f.vaultId); assert.ok(retired.length >= 30); assert.equal(f.server.deletes, 0); const administrative = f.server.files.filter(file => file.appProperties.kind === 'authorization').length;
  const changed = f.server.files.find(file => file.appProperties.revisionId === retired[0].revision); changed.body = changed.body.replace(/"signature":"./, '"signature":"'); const packet = JSON.parse(changed.body); packet.payload.author = 'substituted'; changed.body = JSON.stringify(packet); const count = f.server.files.length;
  for (let index = 0; index < 4; index++) await deliverAll(f.server, { now: () => Date.now() + 40 * 24 * 60 * 60 * 1000 });
  assert.equal(f.server.deletes, retired.length - 1); assert.equal(f.server.files.length, count - f.server.deletes); assert.ok(f.server.files.includes(changed)); assert.equal(f.server.files.filter(file => file.appProperties.kind === 'authorization').length, administrative); assert.equal((await readSignedHistory(f.vaultId)).retired, undefined);
  await joined(f); assert.deepEqual(await all(), { shared: 'version 109' }); assert.equal((await readAdministration(f.vaultId)).administration.operations.length, 1);
});
test('three concurrent device changes are joined two at a time and nothing is lost', async () => {
  const f = await first(); await joined(f); await deliverAll(f.server); const second = await dump(); const base = (await administrationStatus()).head; const adoption = createAuthorityAdoption(options(f.server));
  await blank(); await f.setup.join(PASS, await f.setup.inspect(f.vaultId), choice('third')); await vault.storeCredential(entry('branch-a')); const thirdDevice = await dump();
  await blank(); await f.setup.join(PASS, await f.setup.inspect(f.vaultId), choice('fourth')); await vault.storeCredential(entry('branch-c')); const fourthDevice = await dump();
  await restore(second, PASS); await revokeDevice(PASS, { operationId: 'revoke', deviceId: 'first', expectedHead: base }); await vault.storeCredential(entry('branch-b')); await deliverAll(f.server); const local = await dump();
  for (const device of [thirdDevice, fourthDevice]) { await restore(device, PASS); await deliverAll(f.server); }
  await restore(local, PASS); const forks = createForkResolution({ adoption }); const FINAL = 'Fictional resolved master 321!';
  const first_ = await forks.review(); assert.equal(first_.remaining, 1);
  const one = await forks.resolve(PASS, FINAL, first_, { operationId: 'resolve-1' }); assert.equal(one.remaining, 1); await deliverAll(f.server);
  const second_ = await forks.review(); assert.equal(second_.remaining, 0);
  const two = await forks.resolve(FINAL, 'Fictional final master 654!', second_, { operationId: 'resolve-2', otherPassphrase: PASS }); assert.equal(two.remaining, 0);
  assert.deepEqual(two.devices.map(device => device.id).sort(), ['fourth', 'second', 'third']); await deliverAll(f.server);
  await assert.rejects(forks.review(), /no concurrent/); await mergeAll(f.server); assert.deepEqual(await names(), ['branch-a', 'branch-b', 'branch-c', 'shared']);
});
test('a device away until its common version was removed still merges, with every difference an explicit choice', async () => {
  const f = await first(); const a = await dump(); await joined(f); await deliverAll(f.server); const b = await dump(); const adoption = createAuthorityAdoption(options(f.server));
  await restore(a, PASS); await adoption.adopt(PASS, await adoption.review()); const [seed] = (await storage.readLocalVaultRecordRaw()).parents;
  for (let index = 0; index < 110; index++) { await vault.updateCredential('shared', { password: `version ${index}` }); if (index % 20 === 19) await deliverAll(f.server); } await deliverAll(f.server);
  for (let index = 0; index < 4; index++) await deliverAll(f.server, { now: () => Date.now() + 40 * 24 * 60 * 60 * 1000 });
  assert.ok(f.server.deletes > 0); const mine = await dump(); void seed;
  await restore(b, PASS); await vault.storeCredential(entry('offline-b')); await deliverAll(f.server);
  const review = reviewFor(f.server); const { copies } = await review.inspect(OWNER, crypto.randomUUID()); assert.ok(copies.length, 'the other version stays reachable');
  const token = crypto.randomUUID(); const preview = await review.preview(copies[0].revision, OWNER, token); assert.deepEqual(preview.conflicts.map(item => item.id), ['shared']); assert.equal(preview.noCommonBase, true);
  await review.commit(token, OWNER, { shared: 'remote' }); assert.deepEqual(await names(), ['offline-b', 'shared']); assert.equal((await all()).shared, 'version 109');
  await deliverAll(f.server); await restore(mine, PASS); await mergeAll(f.server); assert.deepEqual(await names(), ['offline-b', 'shared']);
});
test('leaving a linked vault keeps every login, keeps the old vault recoverable and allows a new account', async () => {
  const f = await first(); await vault.storeCredential(entry('second-login')); await deliverAll(f.server); const old = await storage.readLocalVaultRecordRaw(); const remote = f.server.files.length;
  const { createDriveDetach } = await import('../src/sync/driveDetach.js'); const leave = createDriveDetach();
  const before = await dump(); await assert.rejects(leave.detach('Fictional wrong master 1!'), /incorrect/); assert.deepEqual(await dump(), before);
  const result = await leave.detach(PASS); assert.equal(result.count, 2); assert.notEqual(result.vaultId, old.vaultId); assert.equal(f.server.files.length, remote, 'the old account is untouched');
  assert.deepEqual(await names(), ['second-login', 'shared']); assert.equal((await readAdministration(old.vaultId)).authority, null); assert.equal((await publicationStore.summary()).enabled, false);
  const archived = await storage.readRecoveryRecords(); assert.ok(archived.length >= 1); assert.equal((await crypt.decryptRecord(archived[0], PASS)).entries.length, 2); assert.equal((await checkpointStatus()).length, archived.length);
  await vault.lockVault(); await vault.unlockVault(PASS); assert.deepEqual(await names(), ['second-login', 'shared']);
  const other = provider(); const again = setupFor(other, { accountId: 'another-account', generation: 'other' }); areas.local.googleDriveConnection = { state: 'connected', accountId: 'another-account', generation: 'other' };
  await again.createRemote(PASS, { operationId: 'new-setup', deviceId: 'first' }); await deliverAll(other); assert.ok(other.files.length > 0);
});
test('a crowded offline queue keeps saving locally, drains when delivery returns, and resume signs the rest once', async () => {
  const f = await first(); for (let index = 0; index < 70; index++) await vault.storeCredential(entry(`offline-${index}`));
  const crowded = await publicationStore.summary(); assert.equal(crowded.crowded, true); assert.equal((await vault.listCredentials()).length, 71);
  await deliverAll(f.server); assert.equal((await publicationStore.summary()).pending, 0);
  await vault.storeCredential(entry('after-crowd')); assert.equal((await setupFor(f.server).resume()).signed, true); await deliverAll(f.server);
  const summary = await publicationStore.summary(); assert.equal(summary.crowded, false); assert.equal(summary.pending, 0);
  await joined(f); assert.equal((await vault.listCredentials()).length, 72);
});
test('a version that simply continues this one is applied by itself, and anything else waits for review', async () => {
  const { createDriveAutoApply } = await import('../src/sync/driveAutoApply.js');
  const f = await first(); const a = await dump(); await joined(f); await deliverAll(f.server); const b = await dump(); const adoption = createAuthorityAdoption(options(f.server));
  // Enrolling a device gives each side its own version once; one manual combination puts them on the same line.
  await restore(a, PASS); await adoption.adopt(PASS, await adoption.review()); await deliverAll(f.server); const adopted = await dump();
  await restore(b, PASS); await mergeAll(f.server); await deliverAll(f.server); const together = await dump();
  await restore(adopted, PASS); await mergeAll(f.server); await deliverAll(f.server); const first_ = await dump();
  await restore(together, PASS); await vault.updateCredential('shared', { notes: 'edited on the other device' }); await deliverAll(f.server);
  await restore(first_, PASS); const auto = createDriveAutoApply({ review: reviewFor(f.server), writesReviewed: () => true, owner: 'automatic-update' });
  await vault.lockVault(); assert.deepEqual(await auto.run(), { skipped: 'locked' }); await vault.unlockVault(PASS);
  assert.deepEqual(await auto.run(), { applied: true, count: 1 }); assert.equal((await vault.listCredentials())[0].notes, 'edited on the other device'); assert.equal((await publicationStore.summary()).pending, 0);
  assert.deepEqual(await auto.run(), { skipped: 'nothing-new' });
  // This device has its own unsent edit, then the other device continues: a person decides.
  await restore(together, PASS); await vault.updateCredential('shared', { notes: 'second edit elsewhere' }); await deliverAll(f.server);
  await restore(first_, PASS); await publicationStore.disable(); await vault.updateCredential('shared', { notes: 'local edit while paused' });
  assert.deepEqual(await auto.run(), { skipped: 'busy' }); assert.equal((await vault.listCredentials())[0].notes, 'local edit while paused');
});
