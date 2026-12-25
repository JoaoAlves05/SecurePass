import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdtemp, rm, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runtimeFiles } from '../scripts/runtimeFiles.mjs';
const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const sandbox = await mkdtemp(`${tmpdir()}/securepass-recovery-activation-`);
const root = `${sandbox}/extension`; const profile = `${sandbox}/profile`; let context;
async function launch() {
  context = await chromium.launchPersistentContext(profile, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--no-sandbox'] });
  let [worker] = context.serviceWorkers(); if (!worker) worker = await context.waitForEvent('serviceworker');
  const deadline = Date.now() + 15000;
  while (!await worker.evaluate(() => Boolean(globalThis.securepassRecoveryActivationFixture))) {
    if (Date.now() >= deadline) throw new Error('Disposable worker fixture did not initialize.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return worker;
}
try {
  await mkdir(root);
  for (const path of runtimeFiles) await cp(`${sourceRoot}${path}`, `${root}/${path}`, { recursive: true });
  await mkdir(`${root}/tests/fixtures`, { recursive: true });
  await cp(`${sourceRoot}tests/fixtures/recoveryActivationSetup.js`, `${root}/tests/fixtures/recoveryActivationSetup.js`);
  const workerPath = `${root}/background/serviceWorker.js`;
  await writeFile(workerPath, await readFile(workerPath, 'utf8') + "\nimport '../tests/fixtures/recoveryActivationSetup.js';\n");
  let worker = await launch();
  const fixture = await worker.evaluate(async () => {
    const { crypt, session, storage, admin, publicationStore, readAdministration, createRecoveryActivationService } = globalThis.securepassRecoveryActivationFixture;
    const ensure = (condition, message) => { if (!condition) throw new Error(message); };
    const pass = 'Fictional recovery activation browser 123!'; const created = await crypt.createRecord([], pass, { version: 3 });
    await storage.writeLocalVaultRecordRaw(created.record, null); await session.activate(created.record, [], created.bytes, session.generation(), { authenticated: true }); created.bytes.fill(0);
    await publicationStore.configure({ vaultId: created.record.vaultId, accountId: 'fictional-account', generation: 'generation' }, true);
    const boot = await admin.bootstrapAdministration(pass, { operationId: 'bootstrap', deviceId: 'local' });
    const service = createRecoveryActivationService(); const input = { draftId: crypto.randomUUID(), operationId: 'activate-kit', expectedHead: boot.head }; const owner = 'fictional-trusted-document';
    const before = JSON.stringify(await readAdministration(created.record.vaultId)); const draft = await service.begin(owner, pass, input);
    ensure(JSON.stringify(await readAdministration(created.record.vaultId)) === before, 'Preparing a candidate must not change durable authority');
    let untested = false; try { await service.activate(owner, { ...input, saved: true }); } catch { untested = true; }
    let wrong = false; try { await service.test(owner, { draftId: draft.draftId, code: draft.code + 'x' }); } catch { wrong = true; }
    await service.test(owner, { draftId: draft.draftId, code: draft.code });
    let unsaved = false; try { await service.activate(owner, { ...input, saved: false }); } catch { unsaved = true; }
    const activated = await service.activate(owner, { ...input, saved: true });
    const snapshot = await readAdministration(created.record.vaultId); const chromeState = { local: await chrome.storage.local.get(null), session: await chrome.storage.session.get(null) };
    ensure(!JSON.stringify({ snapshot, chromeState }).includes(draft.code), 'Printed code must never be persisted');
    service.close(); return { code: draft.code, input, owner, head: activated.head, untested, wrong, unsaved, active: activated.active };
  });
  assert.equal(fixture.untested, true); assert.equal(fixture.wrong, true); assert.equal(fixture.unsaved, true); assert.equal(fixture.active, true);
  // A real browser/service-worker restart discards every volatile draft. Only
  // fictional client-held recovery code is passed back after master unlock.
  await context.close(); context = null; worker = await launch();
  const resumed = await worker.evaluate(async fixture => {
    const { vault, storage, createRecoveryActivationService, readAdministration, loadAuthorization, openRecoveryKit, crypt } = globalThis.securepassRecoveryActivationFixture;
    const pass = 'Fictional recovery activation browser 123!'; await vault.unlockVault(pass);
    const service = createRecoveryActivationService(); const record = await storage.readLocalVaultRecordRaw(); const snapshot = await readAdministration(record.vaultId); const state = await loadAuthorization(record.vaultId);
    const replay = await service.activate(fixture.owner, { ...fixture.input, saved: true });
    const opened = await openRecoveryKit(fixture.code, snapshot.administration.recoveryMaterial, record, state);
    let roundTrip; try { roundTrip = (await crypt.decryptWithKey(record, opened.bytes)).length === 0; } finally { opened.bytes.fill(0); }
    const replacing = { draftId: crypto.randomUUID(), operationId: 'replacement', expectedHead: state.hash };
    const draft = await service.begin(fixture.owner, pass, replacing); await vault.lockVault(); let discarded = false;
    try { service.describe(fixture.owner, draft.draftId); } catch { discarded = true; }
    const unchanged = (await readAdministration(record.vaultId)).authority.head === state.hash;
    await vault.unlockVault(pass); const cleared = await service.disable(pass, { operationId: 'clear-kit', expectedHead: state.hash });
    const after = await readAdministration(record.vaultId); const codeStored = JSON.stringify({ after, local: await chrome.storage.local.get(null), session: await chrome.storage.session.get(null) }).includes(fixture.code);
    service.close(); return { replayed: replay.replayed, head: replay.operationHead, roundTrip, discarded, unchanged, active: cleared.active, removed: after.administration.recoveryMaterial === undefined, codeStored };
  }, fixture);
  fixture.code = '';
  assert.equal(resumed.replayed, true); assert.equal(resumed.head, fixture.head); assert.equal(resumed.roundTrip, true); assert.equal(resumed.discarded, true); assert.equal(resumed.unchanged, true);
  assert.equal(resumed.active, false); assert.equal(resumed.removed, true); assert.equal(resumed.codeStored, false);
  console.log('Recovery activation Chromium passed in the extension worker: candidate isolation, actual temporary proof, explicit save gate, atomic activation, real browser/worker restart and replay, persisted-kit opening, lock cancellation and master-authenticated clearing. No public UI or Google/hardware acceptance.');
} finally { if (context) await context.close(); await rm(sandbox, { recursive: true, force: true }); }
