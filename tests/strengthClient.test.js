import test from 'node:test';
import assert from 'node:assert/strict';
import { createStrengthClient, createLatestAssessment } from '../src/strength/client.js';
import { createWeakGate } from '../src/strength/gate.js';

function fakeWorker(reply) {
  const worker = { posted: [], terminated: false, postMessage(message) { this.posted.push(message); reply?.(this, message); }, terminate() { this.terminated = true; } };
  return worker;
}
const answer = (verdict, delay = 0) => (worker, { id }) => setTimeout(() => worker.onmessage({ data: { id, result: { verdict } } }), delay);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('one worker answers each request by id', async () => {
  const workers = [];
  const client = createStrengthClient({ spawn: () => { const w = fakeWorker((worker, { id, password }) => setTimeout(() => worker.onmessage({ data: { id, result: { verdict: password } } }), password === 'first' ? 20 : 0)); workers.push(w); return w; } });
  const results = await Promise.all([client.assess('first'), client.assess('second')]);
  assert.deepEqual(results.map(r => r.verdict), ['first', 'second']);
  assert.equal(workers.length, 1);
});

test('a slow worker is terminated, gives no result and is replaced on the next request', async () => {
  const workers = [];
  const client = createStrengthClient({ timeoutMs: 20, spawn: () => { const w = fakeWorker(workers.length ? answer('Strong') : null); workers.push(w); return w; } });
  assert.equal(await client.assess('hang'), null);
  assert.equal(workers[0].terminated, true);
  assert.equal(workers[0].posted.length, 1, 'no automatic retry');
  assert.equal((await client.assess('again')).verdict, 'Strong');
});

test('a worker that fails to start, errors or reports a failure gives no result', async () => {
  assert.equal(await createStrengthClient({ spawn: () => { throw new Error('blocked'); } }).assess('x'), null);
  const crashing = createStrengthClient({ spawn: () => fakeWorker(worker => setTimeout(() => worker.onerror({ preventDefault() {} }))) });
  assert.equal(await crashing.assess('x'), null);
  const failing = createStrengthClient({ spawn: () => fakeWorker((worker, { id }) => setTimeout(() => worker.onmessage({ data: { id, failed: true } }))) });
  assert.equal(await failing.assess('x'), null);
});

test('typing is debounced and only the latest answer is rendered', async () => {
  const asked = [], rendered = [];
  const latest = createLatestAssessment(async value => { asked.push(value); await wait(value === 'abc' ? 40 : 1); return { verdict: value }; }, { delayMs: 10 });
  const render = result => rendered.push(result?.verdict);
  for (const value of ['a', 'ab', 'abc']) latest.update(value, render);
  await wait(20);
  latest.update('abcd', render);
  await wait(80);
  assert.deepEqual(asked, ['abc', 'abcd']);
  assert.deepEqual(rendered, ['abcd']);
});

test('a weak or fair new password is warned about once and then allowed', async () => {
  for (const verdict of ['Weak', 'Fair']) {
    const gate = createWeakGate(async () => ({ verdict }));
    assert.match(await gate.check('girafamarmelada plus'), new RegExp(`rated ${verdict}`));
    assert.equal(await gate.check('girafamarmelada plus'), null);
    gate.reset();
    assert.match(await gate.check('girafamarmelada plus'), /rated/);
  }
});

test('strong, unavailable, too short and blocked values pass the gate without a warning', async () => {
  for (const result of [{ verdict: 'Strong' }, { verdict: 'Excellent' }, null]) assert.equal(await createWeakGate(async () => result).check('a long enough password'), null);
  const gate = createWeakGate(async () => ({ verdict: 'Weak' }));
  assert.equal(await gate.check('short'), null, 'the length rule reports this');
  assert.equal(await gate.check('securepasssecurepass'), null, 'the vault refuses this');
});

test('an edit while the value is being checked does not count as accepting it', async () => {
  let release;
  const gate = createWeakGate(() => new Promise(resolve => { release = resolve; }));
  const pending = gate.check('first long password here');
  gate.reset();
  release({ verdict: 'Weak' });
  assert.match(await pending, /changed/);
  const next = gate.check('first long password here'); release({ verdict: 'Weak' });
  assert.match(await next, /rated Weak/);
});
