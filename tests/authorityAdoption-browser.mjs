import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const PASS = 'Fictional adoption browser 123!';
const opened = [];
// Two isolated Chromium profiles share only this emulated provider.
const files = [];
async function device() {
  const profile = await mkdtemp(`${tmpdir()}/securepass-authority-adoption-`); const held = { profile }; opened.push(held);
  held.context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--no-sandbox'] });
  let [worker] = held.context.serviceWorkers(); if (!worker) worker = await held.context.waitForEvent('serviceworker');
  const page = await held.context.newPage();
  await page.exposeFunction('providerList', () => files.map(({ body, ...file }) => file));
  await page.exposeFunction('providerRead', id => files.find(file => file.id === id).body);
  await page.exposeFunction('providerWrite', (appProperties, body) => { const id = `file-${files.length + 1}`; files.push({ id, appProperties, body }); return id; });
  await page.addInitScript(() => {
    globalThis.fictionalDrive = { getToken: async () => 'fictional-token', assertAccount: async () => {}, fetchImpl: async (url, options) => {
      if (options.method === 'POST') {
        const boundary = options.headers['Content-Type'].split('boundary=')[1]; const parts = options.body.split(`--${boundary}`);
        return Response.json({ id: await globalThis.providerWrite(JSON.parse(parts[1].split('\r\n\r\n')[1].trim()).appProperties, parts[2].split('\r\n\r\n')[1].slice(0, -2)) });
      }
      if (url.includes('alt=media')) return new Response(await globalThis.providerRead(new URL(url).pathname.split('/').pop()));
      return Response.json({ files: await globalThis.providerList() });
    } };
  });
  await page.goto(`chrome-extension://${worker.url().split('/')[2]}/popup/popup.html`);
  return page;
}
const deliver = page => page.evaluate(async () => (await import('../src/sync/administrationRuntime.js')).createAdministrationRuntime({ ...globalThis.fictionalDrive, writesReviewed: () => true }).run());
const enroll = (page, deviceId, passphrase = PASS) => page.evaluate(async ({ PASS, deviceId }) => {
  const admin = await import('../src/sync/administration.js'); const { generateSigningKey } = await import('../src/sync/signedProtocol.js');
  const { head } = await admin.administrationStatus();
  return admin.enrollDevice(PASS, { operationId: `enroll-${deviceId}`, deviceId, publicKey: (await generateSigningKey()).publicKey, expectedHead: head });
}, { PASS: passphrase, deviceId });
try {
  const ahead = await device();
  const copy = await ahead.evaluate(async PASS => {
    const vault = await import('../src/cryptoVault.js'); const crypt = await import('../src/vault/crypto.js'); const session = await import('../src/vault/session.js'); const storage = await import('../src/utils/storage.js');
    const admin = await import('../src/sync/administration.js'); const { publicationStore } = await import('../src/sync/publicationStore.js'); const { DB_STORE_NAME } = await import('../src/constants.js');
    const created = await crypt.createRecord([], PASS, { version: 3 });
    await storage.writeLocalVaultRecordRaw(created.record, null); await session.activate(created.record, [], created.bytes, session.generation(), { authenticated: true }); created.bytes.fill(0);
    await publicationStore.configure({ vaultId: created.record.vaultId, accountId: 'fictional-account', generation: 'generation' }, true);
    await admin.bootstrapAdministration(PASS, { operationId: 'bootstrap', deviceId: 'first' });
    await (await import('../src/sync/administrationRuntime.js')).createAdministrationRuntime({ ...globalThis.fictionalDrive, writesReviewed: () => true }).run();
    await vault.storeCredential({ id: 'preserved', site: 'https://example.com', password: 'Fictional preserved secret' });
    const db = await storage.getDB();
    return new Promise((resolve, reject) => { const tx = db.transaction(DB_STORE_NAME, 'readonly'); const keys = tx.objectStore(DB_STORE_NAME).getAllKeys(); const values = tx.objectStore(DB_STORE_NAME).getAll(); tx.oncomplete = () => { db.close(); resolve(keys.result.map((key, index) => [key, values.result[index]])); }; tx.onabort = reject; });
  }, PASS);
  const behind = await device();
  await behind.evaluate(async ({ copy, PASS }) => {
    const storage = await import('../src/utils/storage.js'); const { DB_STORE_NAME } = await import('../src/constants.js'); const db = await storage.getDB();
    await new Promise((resolve, reject) => { const tx = db.transaction(DB_STORE_NAME, 'readwrite'); for (const [key, value] of copy) tx.objectStore(DB_STORE_NAME).put(value, key); tx.oncomplete = resolve; tx.onabort = reject; }); db.close();
    await (await import('../src/cryptoVault.js')).unlockVault(PASS);
  }, { copy, PASS });
  const second = await enroll(ahead, 'second'); assert.equal((await deliver(ahead)).published, true);
  const adopted = await behind.evaluate(async PASS => {
    const { createAuthorityAdoption } = await import('../src/sync/authorityAdoption.js'); const vault = await import('../src/cryptoVault.js');
    const service = createAuthorityAdoption(globalThis.fictionalDrive); const review = await service.review();
    const result = await service.adopt(PASS, review);
    await vault.storeCredential({ id: 'later', site: 'https://example.org', password: 'Fictional later secret' });
    return { relation: review.relation, result };
  }, PASS);
  assert.equal(adopted.relation, 'remote-ahead'); assert.equal(adopted.result.head, second.head);
  await behind.reload();
  const reopened = await behind.evaluate(async () => {
    const { createAuthorityAdoption } = await import('../src/sync/authorityAdoption.js'); const vault = await import('../src/cryptoVault.js'); const { administrationStatus } = await import('../src/sync/administration.js');
    return { relation: (await createAuthorityAdoption(globalThis.fictionalDrive).review()).relation, head: (await administrationStatus()).head, entries: (await vault.listCredentials()).map(entry => entry.id).sort() };
  });
  assert.deepEqual(reopened, { relation: 'current', head: second.head, entries: ['later', 'preserved'] });
  const NEXT = 'Fictional rotated browser master 456!';
  const rotated = await ahead.evaluate(async ({ PASS, NEXT }) => {
    const { createAuthorityAdoption } = await import('../src/sync/authorityAdoption.js'); const { createGlobalRotation } = await import('../src/sync/globalRotation.js'); const { administrationStatus } = await import('../src/sync/administration.js');
    const adoption = createAuthorityAdoption(globalThis.fictionalDrive);
    return createGlobalRotation({ adoption }).rotate(PASS, NEXT, { operationId: 'rotation', expectedHead: (await administrationStatus()).head, review: await adoption.review() });
  }, { PASS, NEXT });
  assert.equal((await deliver(ahead)).published, true);
  const followed = await behind.evaluate(async ({ PASS, NEXT }) => {
    const { createAuthorityAdoption } = await import('../src/sync/authorityAdoption.js'); const vault = await import('../src/cryptoVault.js'); await vault.lockVault();
    const service = createAuthorityAdoption(globalThis.fictionalDrive); const result = await service.adopt(NEXT, await service.review()); await vault.lockVault();
    let oldRejected = false; try { await vault.unlockVault(PASS); } catch { oldRejected = true; }
    await vault.unlockVault(NEXT); return { head: result.head, oldRejected, entries: (await vault.listCredentials()).map(entry => entry.id).sort() };
  }, { PASS, NEXT });
  assert.deepEqual(followed, { head: rotated.head, oldRejected: true, entries: ['later', 'preserved'] });
  await enroll(ahead, 'third', NEXT); assert.equal((await deliver(ahead)).published, true); const rival = await enroll(behind, 'rival', NEXT);
  const fork = await behind.evaluate(async PASS => {
    const { createAuthorityAdoption } = await import('../src/sync/authorityAdoption.js'); const { administrationStatus } = await import('../src/sync/administration.js');
    const service = createAuthorityAdoption(globalThis.fictionalDrive); const review = await service.review(); let refused = '';
    try { await service.adopt('Fictional rotated browser master 456!', review); } catch (error) { refused = error.message; }
    return { relation: review.relation, refused, head: (await administrationStatus()).head };
  }, PASS);
  assert.equal(fork.relation, 'fork'); assert.match(fork.refused, /fork/i); assert.equal(fork.head, rival.head);
  console.log('Authority adoption Chromium passed: two isolated profiles, real WebCrypto/IndexedDB, emulated provider, received authority adoption, continued editing after reload, received key rotation with only the new password and preserved fork. No real Google acceptance.');
} finally { for (const { context, profile } of opened) { await context?.close(); await rm(profile, { recursive: true, force: true }); } }
