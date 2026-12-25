import { readLocalVaultRecordRaw } from '../utils/storage.js';
import * as session from '../vault/session.js';
import { administrationStatus, revokeDevice } from './administration.js';
import { readAdministration } from './administrationStore.js';
import { publicationStore } from './publicationStore.js';
import { googleConnectionStatus } from './googleConnection.js';
import { driveSetup } from './driveSetup.js';
import { driveDetach } from './driveDetach.js';
import { authorityAdoption } from './authorityAdoption.js';
import { globalRotation } from './globalRotation.js';
import { forkResolution } from './forkResolution.js';
import { recoveryActivation } from './recoveryActivation.js';
import { driveRuntime, reviewedForProduction } from './driveRuntime.js';

const uuid = value => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
const code = fingerprint => fingerprint.slice(0, 32).match(/.{4}/g).join(' ');

// Turns in-memory reviews into identifiers owned by one management document.
// Everything that converts, links or signs a vault stays behind the same release
// gate as Drive writes: a queue that can never be sent would strand the user.
export function createDriveManagement({ detach = driveDetach, setup = driveSetup, adoption = authorityAdoption, rotation = globalRotation, forks = forkResolution, kits = recoveryActivation, runtime = driveRuntime, available = reviewedForProduction, now = Date.now } = {}) {
  const held = new Map(); let failures = 0; let blockedUntil = 0;
  const requireAvailable = () => { if (!available()) throw new Error('Google Drive synchronization is not available in this version yet. Nothing was changed.'); };
  function hold(owner, kind, token) {
    for (const [key, item] of held) if (item.token.expiresAt <= now() || item.owner === owner && item.kind === kind) held.delete(key);
    if (held.size >= 16) throw new Error('Too many open reviews. Close another SecurePass window and try again.');
    const id = crypto.randomUUID(); held.set(id, { owner, kind, token }); return id;
  }
  function take(owner, kind, id) {
    const item = held.get(id);
    if (!item || item.owner !== owner || item.kind !== kind || item.token.expiresAt <= now()) throw new Error('This check expired. Check Google Drive again.');
    return item.token;
  }
  // Local pacing only. It does not protect encrypted files someone already has.
  async function paced(task) {
    if (blockedUntil > now()) throw new Error('Too many attempts. Wait 30 seconds.');
    try { const result = await task(); failures = 0; return result; }
    catch (error) { if (/unlock this vault|does not open|is incorrect/.test(error.message) && ++failures >= 5) { failures = 0; blockedUntil = now() + 30000; } throw error; }
  }
  function flush() {
    (async () => { for (let index = 0; index < 160; index++) if (!(await runtime.run()).published) break; })().catch(() => {});
  }
  const changed = async task => { requireAvailable(); const result = await task(); flush(); return result; };
  async function newDeviceId() {
    const { os } = await chrome.runtime.getPlatformInfo(); return `${/^[a-z]{2,16}$/.test(os) ? os : 'device'}-${crypto.randomUUID()}`;
  }
  const operation = value => { if (!uuid(value)) throw new Error('A stable operation is required.'); return value; };

  async function status() {
    const record = await readLocalVaultRecordRaw(); const { connected } = await googleConnectionStatus();
    const result = { available: available(), connected, hasVault: Boolean(record), unlocked: record ? await session.sessionStatus(record) : false, linked: false };
    if (record?.version !== 3) return result;
    const [queue, administration, stored] = [await publicationStore.summary(), await administrationStatus(), await readAdministration(record.vaultId)];
    if (!administration.initialized || queue.binding?.vaultId !== record.vaultId) return result;
    const own = stored.administration.localWriter?.author; const first = administration.pending[0];
    return { ...result, linked: true, paused: !queue.enabled && !queue.crowded, crowded: queue.crowded, pending: queue.pending + administration.pending.length, blocked: Boolean(first?.blocked || queue.blocked), errorCode: first?.code || queue.code,
      head: administration.head, securityCode: code(stored.authority.rootFingerprint), removed: !administration.devices.some(device => device.id === own), recoveryActive: Boolean(stored.administration.recoveryMaterial), devices: administration.devices.map(device => ({ id: device.id, current: device.id === own })) };
  }
  async function review(owner) {
    const token = await adoption.review();
    if (token.relation !== 'fork') return { relation: token.relation, token: hold(owner, 'adoption', token) };
    const fork = await forks.review(); return { relation: 'fork', remaining: fork.remaining, keysDiffer: fork.keysDiffer, token: hold(owner, 'fork', fork) };
  }
  return {
    status,
    async find() { requireAvailable(); return setup.catalog(); },
    create: (passphrase, values) => changed(async () => setup.createRemote(passphrase, { operationId: operation(values.operationId), deviceId: values.deviceId ?? await newDeviceId(), acknowledgeOthers: values.acknowledgeOthers === true })),
    async inspect(owner, vaultId) { requireAvailable(); const token = await setup.inspect(vaultId); return { ...token, token: hold(owner, 'setup', token) }; },
    connect: (owner, passphrase, id, values) => paced(() => changed(async () => setup.join(passphrase, take(owner, 'setup', id), { ...values, operationId: operation(values.operationId), deviceId: await newDeviceId() }))),
    recover: (owner, kit, newPassphrase, id, values) => paced(() => changed(async () => setup.recover(kit, newPassphrase, take(owner, 'setup', id), { ...values, operationId: operation(values.operationId), deviceId: await newDeviceId() }))),
    resume: () => changed(() => setup.resume()),
    pause: () => publicationStore.disable(),
    leave: passphrase => changed(() => detach.detach(passphrase)),
    async check(owner) { requireAvailable(); return review(owner); },
    adopt: (owner, passphrase, id) => changed(() => adoption.adopt(passphrase, take(owner, 'adoption', id))),
    resolve: (owner, values) => changed(() => forks.resolve(values.passphrase, values.newPassphrase, take(owner, 'fork', values.token), { operationId: operation(values.operationId), otherPassphrase: values.otherPassphrase || undefined })),
    removeDevice: (passphrase, values) => changed(() => revokeDevice(passphrase, { operationId: operation(values.operationId), deviceId: values.deviceId, expectedHead: values.expectedHead })),
    changePassword: (passphrase, newPassphrase, values) => changed(async () => rotation.rotate(passphrase, newPassphrase, { operationId: operation(values.operationId), expectedHead: values.expectedHead, retainDevices: values.removeOthers !== true, acknowledgeUnreviewed: values.acknowledgeUnreviewed === true, review: await adoption.review() })),
    recoverPassword: (kit, newPassphrase, values) => paced(() => changed(async () => rotation.recover(kit, newPassphrase, { operationId: operation(values.operationId), expectedHead: values.expectedHead, retainDevices: values.removeOthers !== true, acknowledgeUnreviewed: values.acknowledgeUnreviewed === true, review: await adoption.review() }))),
    beginKit: (owner, passphrase, values) => { requireAvailable(); return kits.begin(owner, passphrase, { draftId: values.draftId, operationId: operation(values.operationId), expectedHead: values.expectedHead }); },
    async activateKit(owner, values) { requireAvailable(); await kits.test(owner, { draftId: values.draftId, code: values.code }); return changed(() => kits.activate(owner, { draftId: values.draftId, operationId: operation(values.operationId), expectedHead: values.expectedHead, saved: values.saved === true })); },
    cancelKit: (owner, draftId) => { kits.cancel(owner, draftId); },
    disableKit: (passphrase, values) => changed(() => kits.disable(passphrase, { operationId: operation(values.operationId), expectedHead: values.expectedHead })),
    release(owner) { for (const [id, item] of held) if (item.owner === owner) held.delete(id); }
  };
}
export const driveManagement = createDriveManagement();
