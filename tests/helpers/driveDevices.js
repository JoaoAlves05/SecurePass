// Emulated provider and whole-device IndexedDB snapshots. Import after installChrome().
import * as crypt from '../../src/vault/crypto.js';
import * as session from '../../src/vault/session.js';
import * as storage from '../../src/utils/storage.js';
import { DB_STORE_NAME } from '../../src/constants.js';
import { createAdministrationRuntime } from '../../src/sync/administrationRuntime.js';
import { createDriveRuntime } from '../../src/sync/driveRuntime.js';

export function provider() {
  const files = []; const server = { files, posts: 0, deletes: 0, next: 1, onList: null, async fetchImpl(url, options) {
    if (options.method === 'POST') {
      server.posts++; const boundary = options.headers['Content-Type'].split('boundary=')[1]; const parts = options.body.split(`--${boundary}`);
      const metadata = JSON.parse(parts[1].split('\r\n\r\n')[1].trim()); const body = parts[2].split('\r\n\r\n')[1].slice(0, -2);
      const file = { id: `file-${server.next++}`, body, appProperties: metadata.appProperties }; files.push(file); return Response.json({ id: file.id });
    }
    if (options.method === 'DELETE') {
      const index = files.findIndex(file => file.id === new URL(url).pathname.split('/').pop()); if (index < 0) return new Response('{}', { status: 404 });
      files.splice(index, 1); server.deletes++; return new Response(null, { status: 204 });
    }
    if (url.includes('alt=media')) return new Response(files.find(file => file.id === new URL(url).pathname.split('/').pop()).body);
    const listing = files.map(({ body, ...file }) => file); await server.onList?.();
    return Response.json({ files: listing });
  } };
  return server;
}
export const options = server => ({ assertAccount: async () => {}, getToken: async () => 'fictional-token', fetchImpl: server.fetchImpl });
export const deliver = server => createAdministrationRuntime({ ...options(server), writesReviewed: () => true }).run();
export async function deliverAll(server, extra = {}) {
  const runtime = createDriveRuntime({ ...options(server), ...extra, writesReviewed: () => true });
  for (let index = 0; index < 200; index++) { const result = await runtime.run(); if (!result.published) return result; }
  throw new Error('Delivery did not settle.');
}
export async function dump() {
  const db = await storage.getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readonly'); const keys = tx.objectStore(DB_STORE_NAME).getAllKeys(); const values = tx.objectStore(DB_STORE_NAME).getAll();
    tx.oncomplete = () => { db.close(); resolve(keys.result.map((key, index) => [key, values.result[index]])); }; tx.onabort = tx.onerror = reject;
  });
}
export async function load(device) {
  const db = await storage.getDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE_NAME, 'readwrite'); const store = tx.objectStore(DB_STORE_NAME); store.clear(); for (const [key, value] of device) store.put(value, key);
    tx.oncomplete = resolve; tx.onabort = tx.onerror = reject;
  }); db.close();
}
export async function restore(device, passphrase) {
  await load(device);
  const record = await storage.readLocalVaultRecordRaw(); const opened = await crypt.decryptRecord(record, passphrase);
  await session.activate(record, opened.entries, opened.bytes, session.generation(), { authenticated: true }); opened.bytes.fill(0);
}
// Copies this device's storage as another enrolled device with its own writer key.
export async function asDevice(id, envelope) {
  return (await dump()).map(([key, value]) => {
    const copy = structuredClone(value); const writer = { author: id, envelope };
    if (key === 'drivePublicationState') copy.writer = writer;
    if (key.startsWith('driveAdministration:')) copy.localWriter = writer;
    return [key, copy];
  });
}
