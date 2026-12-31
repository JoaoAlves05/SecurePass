import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
const history = await import('../src/vault/accountHistory.js');

const entry = (id, extra = {}) => ({ id, site: `https://${id}.example`, username: id, password: `Fictional ${id}`, notes: '', ...extra });
const at = n => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
const record = (items, before, after, n, options) => history.appendVersions(items, history.replacedVersions(before, after, at(n)), after, options);

test('only deleted and really changed accounts leave a version, holding the previous contents', () => {
  const before = [entry('a'), entry('b'), entry('c')];
  const after = [entry('a', { password: 'new' }), entry('b', { updatedAt: at(5) }), entry('d')];
  const versions = history.replacedVersions(before, after, at(1));
  assert.deepEqual(versions.map(v => [v.entry.id, v.entry.password, v.at]), [['a', 'Fictional a', at(1)], ['c', 'Fictional c', at(1)]]);
  assert.equal(new Set(versions.map(v => v.id)).size, 2);
});

test('an account keeps at most ten versions', () => {
  let items = []; let live = [entry('a', { password: 'p0' })];
  for (let n = 1; n <= 14; n++) {
    const next = [entry('a', { password: `p${n}` })];
    items = record(items, live, next, n); live = next;
  }
  assert.equal(items.length, history.VERSIONS_PER_ACCOUNT);
  assert.equal(history.VERSIONS_PER_ACCOUNT, 10);
  assert.deepEqual(items.map(v => v.entry.password), Array.from({ length: 10 }, (_, i) => `p${i + 4}`));
});

test('when full, old versions leave before the last version of a deleted account', () => {
  const size = items => history.storedBytes(items);
  let items = record([], [entry('gone'), entry('kept', { password: 'k0' })], [entry('kept', { password: 'k0' })], 1);
  items = record(items, [entry('kept', { password: 'k0' })], [entry('kept', { password: 'k1' })], 2);
  const maxBytes = size(items) + 10;
  items = record(items, [entry('kept', { password: 'k1' })], [entry('kept', { password: 'k2' })], 3, { maxBytes });
  assert.deepEqual(items.map(v => v.entry.password), ['Fictional gone', 'k1'], 'the deletion is older but survives');
  assert.ok(size(items) <= maxBytes);
  items = record(items, [entry('kept', { password: 'k2' })], [], 4, { maxBytes });
  assert.deepEqual(items.map(v => v.entry.password), ['Fictional gone', 'k2'], 'then only the latest of each deletion');
  items = record(items, [entry('later')], [], 5, { maxBytes });
  assert.deepEqual(items.map(v => v.entry.id), ['kept', 'later'], 'and finally the oldest deletion');
});

test('clearing a vault close to its size limit keeps every cleared account', () => {
  const full = Array.from({ length: 5000 }, (_, i) => entry(`n${i}`, { notes: 'x'.repeat(470) }));
  assert.ok(new TextEncoder().encode(JSON.stringify({ entries: full })).length > 2.7 * 1024 * 1024);
  let older = [];
  for (let n = 0; n < 4; n++) older = record(older, full.map(e => ({ ...e, password: `old${n}` })), full, n);
  const items = record(older, full, [], 9);
  const cleared = new Set(items.filter(v => v.at === at(9)).map(v => v.entry.id));
  assert.equal(cleared.size, 5000);
  assert.ok(history.storedBytes(items) <= history.HISTORY_LIMIT_BYTES);
  assert.equal(history.HISTORY_LIMIT_BYTES, 8 * 1024 * 1024);
});

test('the list has one row per account, taken from the vault as it is now, without secrets', () => {
  let live = [entry('a', { password: 'a1', notes: 'Private note' }), entry('b'), entry('c')];
  let items = [];
  const step = (next, n) => { items = record(items, live, next, n); live = next; };
  step([entry('a', { password: 'a2', notes: 'Private note' }), entry('b'), entry('c')], 1);
  step([entry('a', { password: 'a2', notes: 'Other note' }), entry('b', { username: 'bee' }), entry('c')], 2);
  step([live[0], live[1]], 3);
  const rows = history.summarize(items, live);
  assert.deepEqual(rows.map(r => [r.accountId, r.deleted, r.at, r.fields, r.versions]), [
    ['c', true, at(3), [], 1], ['a', false, at(2), ['notes'], 2], ['b', false, at(2), ['username'], 1]
  ]);
  assert.doesNotMatch(JSON.stringify(rows), /Fictional|Private|Other note|"a1"|"a2"/);
  assert.deepEqual(history.versionsOf(items, live, 'a').map(v => [v.at, v.fields]), [[at(2), ['notes']], [at(1), ['password']]]);
  assert.doesNotMatch(JSON.stringify(history.versionsOf(items, live, 'a')), /Fictional|Private|Other note|"a1"|"a2"/);
});

test('a version equal to the current account is hidden, and a restored deletion stops being listed', () => {
  const items = record([], [entry('a')], [], 1);
  assert.deepEqual(history.summarize(items, [entry('a')]), []);
  assert.deepEqual(history.versionsOf(items, [entry('a')], 'a'), []);
});

test('a deleted account that was created again is flagged as a duplicate', () => {
  const items = record([], [entry('a')], [], 1);
  assert.equal(history.summarize(items, [{ ...entry('a'), id: 'again' }])[0].duplicate, true);
  assert.equal(history.summarize(items, [])[0].duplicate, false);
});
