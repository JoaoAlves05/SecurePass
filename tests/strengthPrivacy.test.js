import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

// The code that sees a password while it is typed must have no way to keep it or send it anywhere.
test('the strength code never logs, stores or sends anything', async () => {
  const directory = new URL('../src/strength/', import.meta.url);
  const files = [...(await readdir(directory)).map(name => new URL(name, directory)), new URL('../vendor/zxcvbn/core.js', import.meta.url)];
  assert.ok(files.length > 6);
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    assert.doesNotMatch(source, /\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|importScripts|localStorage|sessionStorage|indexedDB|chrome\.(storage|runtime)|eval)\b|new Function|console\.(log|warn|error|debug|trace)/, file.pathname);
  }
});
