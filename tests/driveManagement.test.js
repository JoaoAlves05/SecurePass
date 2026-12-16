import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installChrome } from './helpers/chrome.js';
installChrome(); chrome.runtime.getPlatformInfo = async () => ({ os: 'linux' });
const { createDriveManagement } = await import('../src/sync/driveManagement.js');
const OWNER = 'document-1'; const OTHER = 'document-2';
const refusal = /not available in this version yet\. Nothing was changed\./;
function stubs(overrides = {}) {
  const calls = []; const spy = name => async (...args) => { calls.push(name); return { expiresAt: Date.now() + 60000, ok: true, name }; };
  const setup = { catalog: spy('catalog'), createRemote: spy('create'), inspect: spy('inspect'), join: spy('join'), recover: spy('recover'), resume: spy('resume') };
  return { calls, options: { setup, detach: { detach: spy('detach') }, adoption: { adopt: spy('adopt'), review: async () => ({ relation: 'current', expiresAt: Date.now() + 60000 }) }, rotation: { rotate: spy('rotate') }, forks: { review: spy('fork'), resolve: spy('resolve') }, kits: {}, runtime: { run: async () => ({ published: false }) }, ...overrides } };
}
test('with the release gate closed, every state-changing action refuses before touching anything', async () => {
  const { calls, options } = stubs(); const management = createDriveManagement({ ...options, available: () => false });
  const id = crypto.randomUUID();
  for (const task of [() => management.find(), () => management.create('p', { operationId: id }), () => management.inspect(OWNER, 'vault'), () => management.resume(), () => management.leave('p'), () => management.check(OWNER),
    () => management.changePassword('p', 'q', { operationId: id }), () => management.removeDevice('p', { operationId: id, deviceId: 'x' })]) await assert.rejects(task(), refusal);
  assert.deepEqual(calls, []);
});
test('a review identifier works only for the document that obtained it, and only once expired reviews are refused', async () => {
  let clock = 1000; const { calls, options } = stubs({ setup: { inspect: async () => ({ expiresAt: 5000, securityCode: 'x' }), join: async () => ({ count: 1 }) } });
  const management = createDriveManagement({ ...options, available: () => true, now: () => clock }); const id = crypto.randomUUID();
  const { token } = await management.inspect(OWNER, 'vault'); const values = { operationId: id, codeConfirmed: true };
  await assert.rejects(management.connect(OTHER, 'Fictional master 123!', token, values), /expired/);
  await assert.rejects(management.adopt(OWNER, 'Fictional master 123!', token), /expired/, 'a review of another kind cannot be reused');
  clock = 6000; await assert.rejects(management.connect(OWNER, 'Fictional master 123!', token, values), /expired/); void calls;
});
test('repeated wrong passwords while connecting pause further attempts for thirty seconds', async () => {
  let clock = 1000; const wrong = async () => { throw new Error('Could not unlock this vault. Check the password.'); }; let attempts = 0;
  const { options } = stubs({ setup: { inspect: async () => ({ expiresAt: 1e9 }), join: async () => { attempts++; return wrong(); } } });
  const management = createDriveManagement({ ...options, available: () => true, now: () => clock }); const values = { operationId: crypto.randomUUID(), codeConfirmed: true };
  for (let index = 0; index < 5; index++) { const { token } = await management.inspect(OWNER, 'vault'); await assert.rejects(management.connect(OWNER, 'Fictional master 123!', token, values), /Could not unlock/); }
  const { token } = await management.inspect(OWNER, 'vault'); await assert.rejects(management.connect(OWNER, 'Fictional master 123!', token, values), /Wait 30 seconds/); assert.equal(attempts, 5);
  clock += 31000; await assert.rejects(management.connect(OWNER, 'Fictional master 123!', (await management.inspect(OWNER, 'vault')).token, values), /Could not unlock/); assert.equal(attempts, 6);
});
