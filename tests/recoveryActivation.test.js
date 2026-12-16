import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { IDBObjectStore } from 'fake-indexeddb';
import { installChrome, resetStorage, areas } from './helpers/chrome.js';
installChrome();
const vault = await import('../src/cryptoVault.js'); const crypt = await import('../src/vault/crypto.js'); const session = await import('../src/vault/session.js'); const storage = await import('../src/utils/storage.js');
const admin = await import('../src/sync/administration.js'); const { readAdministration } = await import('../src/sync/administrationStore.js');
const { createRecoveryActivationService } = await import('../src/sync/recoveryActivation.js'); const { publicationStore } = await import('../src/sync/publicationStore.js');
const { createAdministrationDeliveryStore } = await import('../src/sync/administrationDeliveryStore.js');
const { readSignedHistory } = await import('../src/sync/signedHistoryStore.js');
const { loadAuthorization } = await import('../src/sync/authorizationStore.js');
const { openRecoveryKit } = await import('../src/sync/recoveryKit.js');
let service; let clock; const PASS = 'Fictional activation master 123!'; const OWNER = 'fictional-management-document';
beforeEach(async () => { await vault.lockVault(); resetStorage(); clock = Date.now(); service = createRecoveryActivationService({ now: () => clock }); });
afterEach(() => { service.close(); vault.onVaultLock(() => {}); });
async function setup() {
  const created = await crypt.createRecord([], PASS, { version: 3 }); await storage.writeLocalVaultRecordRaw(created.record, null);
  await session.activate(created.record, [], created.bytes, session.generation(), { authenticated: true }); created.bytes.fill(0);
  const binding = { vaultId: created.record.vaultId, accountId: 'fictional-account', generation: 'generation' }; await publicationStore.configure(binding, true);
  const initial = await admin.bootstrapAdministration(PASS, { operationId: 'bootstrap', deviceId: 'local' });
  return { record: created.record, binding, initial, input: { draftId: crypto.randomUUID(), operationId: 'activate-kit', expectedHead: initial.head } };
}
async function prepared(f) { const draft = await service.begin(OWNER, PASS, f.input); await service.test(OWNER, { draftId: draft.draftId, code: draft.code }); return draft; }
const activate = (f, owner = OWNER, saved = true) => service.activate(owner, { ...f.input, saved });
test('activation requires a real temporary recovery test and explicit save acknowledgement; no draft secret is stored', async () => {
  const f = await setup(); const before = await readAdministration(f.record.vaultId); const chromeBefore = structuredClone(areas);
  const draft = await service.begin(OWNER, PASS, f.input);
  assert.equal(draft.candidateActive, false); assert.deepEqual(await readAdministration(f.record.vaultId), before); assert.deepEqual(areas, chromeBefore);
  assert.equal(JSON.stringify(service.describe(OWNER, draft.draftId)).includes(draft.code), false);
  await assert.rejects(activate(f), /Test this exact/); assert.throws(() => activate(f, OWNER, false), /save acknowledgement/);
  await assert.rejects(service.test(OWNER, { draftId: draft.draftId, code: draft.code + 'x' }));
  assert.equal(service.describe(OWNER, draft.draftId).tested, false);
  assert.equal((await service.test(OWNER, { draftId: draft.draftId, code: draft.code })).tested, true);
  const activated = await activate(f); assert.equal(activated.active, true); assert.equal(activated.phase, 'pending-publication');
  const snapshot = await readAdministration(f.record.vaultId); const current = await storage.readLocalVaultRecordRaw(); const state = await loadAuthorization(f.record.vaultId);
  assert.equal(JSON.stringify({ snapshot, areas }).includes(draft.code), false); assert.equal(JSON.stringify(snapshot).includes(PASS), false);
  assert.notEqual(current.revision, f.record.revision); assert.equal(state.hash, activated.head);
  const opened = await openRecoveryKit(draft.code, snapshot.administration.recoveryMaterial, current, state);
  try { assert.deepEqual(await crypt.decryptWithKey(current, opened.bytes), []); } finally { opened.bytes.fill(0); }
  const replay = await activate(f); assert.equal(replay.replayed, true); assert.equal(replay.operationHead, activated.head);
  assert.equal((await service.begin(OWNER, PASS, f.input)).completed, true);
});
test('draft ownership and source revision/binding changes reject activation without modifying authority', async () => {
  const f = await setup(); const draft = await prepared(f); const before = await readAdministration(f.record.vaultId);
  assert.throws(() => service.test('another-document', { draftId: draft.draftId, code: draft.code }), /another management/);
  await assert.rejects(activate(f, 'another-document'), /another management/);
  await publicationStore.configure({ ...f.binding, generation: 'changed-generation' }, true);
  await assert.rejects(activate(f), /context changed/); assert.deepEqual((await readAdministration(f.record.vaultId)).authority, before.authority);
  assert.equal(service.cancel('another-document', draft.draftId), false); assert.equal(service.cancel(OWNER, draft.draftId), true);
});
test('ordinary local edit during a tested draft cannot be overwritten by the prepared descendant', async () => {
  const f = await setup(); await prepared(f);
  await vault.storeCredential({ id: 'kept', site: 'https://example.com', password: 'Fictional kept secret' }); const current = await storage.readLocalVaultRecordRaw(); const before = await readAdministration(f.record.vaultId);
  await assert.rejects(activate(f), /context changed/); assert.deepEqual(await storage.readLocalVaultRecordRaw(), current); assert.deepEqual(await readAdministration(f.record.vaultId), before);
});
test('expiry, clock rollback, cancel and worker loss make an uncommitted draft unusable', async () => {
  const f = await setup(); let draft = await service.begin(OWNER, PASS, f.input); clock += 120001;
  assert.throws(() => service.describe(OWNER, draft.draftId), /expired/);
  clock = Date.now(); draft = await service.begin(OWNER, PASS, f.input); clock -= 1;
  assert.throws(() => service.describe(OWNER, draft.draftId), /expired/);
  clock = Date.now(); draft = await service.begin(OWNER, PASS, f.input); service.clearOwner(OWNER);
  assert.throws(() => service.describe(OWNER, draft.draftId), /expired/);
  draft = await service.begin(OWNER, PASS, f.input); service.close(); service = createRecoveryActivationService({ now: () => clock });
  await assert.rejects(activate(f), /draft expired/); assert.equal((await admin.administrationStatus()).pending.length, 1);
});
test('cancel during key generation and lock during temporary recovery reject late crypto results', async () => {
  const f = await setup(); const originalGenerate = crypto.subtle.generateKey.bind(crypto.subtle); let cancelled = false;
  crypto.subtle.generateKey = async (...args) => { const result = await originalGenerate(...args); if (!cancelled && args[0].name === 'RSA-OAEP') { cancelled = true; service.cancel(OWNER, f.input.draftId); } return result; };
  try { await assert.rejects(service.begin(OWNER, PASS, f.input), /cancelled|expired/); } finally { crypto.subtle.generateKey = originalGenerate; }
  const draft = await service.begin(OWNER, PASS, f.input); const before = await readAdministration(f.record.vaultId); const decrypt = crypto.subtle.decrypt.bind(crypto.subtle); let locked = false;
  crypto.subtle.decrypt = async (...args) => { const result = await decrypt(...args); if (!locked && args[0].name === 'RSA-OAEP') { locked = true; await vault.lockVault(); } return result; };
  try { await assert.rejects(service.test(OWNER, { draftId: draft.draftId, code: draft.code }), /cancelled|expired|locked/); } finally { crypto.subtle.decrypt = decrypt; }
  assert.throws(() => service.describe(OWNER, draft.draftId), /expired/); assert.deepEqual(await readAdministration(f.record.vaultId), before);
});
test('activation abort rolls back authority/material/content/cache/outbox and retry preserves the signed candidate', async () => {
  const f = await setup(); await prepared(f); const before = await readAdministration(f.record.vaultId); const history = await readSignedHistory(f.record.vaultId); const original = IDBObjectStore.prototype.put; let signed;
  IDBObjectStore.prototype.put = function(value, key) { const result = original.call(this, value, key); if (String(key).startsWith('driveAdministration:')) { signed = structuredClone(value.operations.at(-1).signed); this.transaction.abort(); } return result; };
  try { await assert.rejects(activate(f), /aborted|inactive/i); } finally { IDBObjectStore.prototype.put = original; }
  assert.deepEqual(await readAdministration(f.record.vaultId), before); assert.deepEqual(await readSignedHistory(f.record.vaultId), history); assert.deepEqual(await storage.readLocalVaultRecordRaw(), f.record);
  const result = await activate(f); assert.equal(result.active, true); assert.deepEqual((await readAdministration(f.record.vaultId)).administration.operations.at(-1).signed, signed);
});
test('delivery receipts advancing during preparation are preserved when activation appends its intent', async () => {
  const f = await setup(); await prepared(f); const queue = createAdministrationDeliveryStore(f.binding); const operation = await queue.next();
  await queue.acknowledge(operation, { verified: true, revisionId: operation.publication.revisionId, digest: operation.expectedDigest, fileIds: ['modeled-file'] });
  await activate(f); const snapshot = await readAdministration(f.record.vaultId);
  assert.equal(snapshot.administration.operations[0].phase, 'published'); assert.equal(snapshot.administration.operations[0].receipt.fileIds[0], 'modeled-file');
  assert.equal(snapshot.administration.operations[1].kind, 'recovery-set'); assert.equal(snapshot.administration.operations[1].phase, 'pending-publication');
});
test('fresh master proof clears the current kit without pretending old encrypted copies are erased', async () => {
  const f = await setup(); const draft = await prepared(f); const active = await activate(f); const snapshot = await readAdministration(f.record.vaultId); const oldRecord = await storage.readLocalVaultRecordRaw(); const oldState = await loadAuthorization(f.record.vaultId);
  await assert.rejects(service.disable('Wrong fictional master', { operationId: 'clear-kit', expectedHead: active.head }));
  const cleared = await service.disable(PASS, { operationId: 'clear-kit', expectedHead: active.head }); assert.equal(cleared.active, false);
  assert.equal((await readAdministration(f.record.vaultId)).administration.recoveryMaterial, undefined);
  await assert.rejects(openRecoveryKit(draft.code, snapshot.administration.recoveryMaterial, oldRecord, await loadAuthorization(f.record.vaultId)), /not bound/);
  const old = await openRecoveryKit(draft.code, snapshot.administration.recoveryMaterial, oldRecord, oldState); old.bytes.fill(0);
  assert.equal((await service.disable(PASS, { operationId: 'clear-kit', expectedHead: active.head })).replayed, true);
});
test('draft count is bounded before queued cryptographic work starts', async () => {
  const f = await setup(); const pending = []; const ids = [];
  for (let i = 0; i < 8; i++) { const id = crypto.randomUUID(); ids.push(id); pending.push(service.begin(`owner-${i}`, PASS, { ...f.input, draftId: id })); }
  assert.throws(() => service.begin('owner-ninth', PASS, { ...f.input, draftId: crypto.randomUUID() }), /Too many/);
  for (let i = 0; i < ids.length; i++) service.cancel(`owner-${i}`, ids[i]);
  assert.ok((await Promise.allSettled(pending)).every(result => result.status === 'rejected'));
});
test('all lock cleanups run and durable session revocation finishes even if an older observer throws', async () => {
  const f = await setup(); const draft = await service.begin(OWNER, PASS, f.input); let second = false;
  vault.onVaultLock(() => { throw new Error('Fictional observer failure'); }); const unsubscribe = session.subscribeLock(() => { second = true; });
  try { await assert.rejects(vault.lockVault(), /observer failure/); } finally { vault.onVaultLock(() => {}); unsubscribe(); }
  assert.equal(second, true); assert.equal(areas.session.vaultSessionV2, undefined); assert.ok(areas.session.vaultRevocation);
  assert.throws(() => service.describe(OWNER, draft.draftId), /expired/);
});
