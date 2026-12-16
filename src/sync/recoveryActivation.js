import { withVaultOperation } from '../vault/queue.js';
import * as session from '../vault/session.js';
import { readLocalVaultRecordRaw } from '../utils/storage.js';
import { authenticateAdministration } from './administrationContext.js';
import { readAdministration, commitAdministration } from './administrationStore.js';
import { verifyAdministration2, prepareRecoveryChange2 } from './administration2.js';
import { createRecoveryKit, openRecoveryKit } from './recoveryKit.js';

const identity = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
const uuid = value => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
const ownerValue = value => { if (typeof value !== 'string' || !value || value.length > 1024) throw new Error('A trusted management document owner is required.'); return value; };
function request(value) {
  if (!identity(value?.operationId) || typeof value.expectedHead !== 'string' || !/^[a-f0-9]{64}$/.test(value.expectedHead)) throw new Error('A stable operation and reviewed administrative head are required.');
  return { operationId: value.operationId, expectedHead: value.expectedHead };
}
const summary = (state, operation, replayed = false) => ({ vaultId: state.payload.vaultId, head: state.hash, operationId: operation.id, operationHead: operation.head, phase: operation.phase, active: state.payload.recovery !== null, replayed });
function replay(previous, state, kind, input) {
  const found = previous.administration.operations.find(operation => operation.id === input.operationId);
  if (!found) return null;
  if (found.kind !== kind || JSON.stringify(found.request) !== JSON.stringify(input)) throw new Error('Administrative operation ID was reused with different inputs.');
  return summary(state, found, true);
}
const publicationContext = value => JSON.stringify(value ? { binding: value.binding, enabled: Boolean(value.enabled), administrationEnabled: Boolean(value.administrationEnabled ?? value.enabled), writer: value.writer || null } : null);
const administrativeContext = value => JSON.stringify({ envelope: value.envelope, localWriter: value.localWriter || null, keyHistory: value.keyHistory || null, recoveryMaterial: value.recoveryMaterial || null });

// Owners must be derived by the trusted management router (for example via
// masterAuthorizationOwner), never accepted from content/page message payloads.
// No public route invokes this internal controller yet.
export function createRecoveryActivationService({ now = Date.now, lifetimeMs = 120000 } = {}) {
  const drafts = new Map(); let closed = false;
  function discard(id, owner) {
    const item = drafts.get(id);
    if (!item || owner !== undefined && item.owner !== owner) return false;
    drafts.delete(id); clearTimeout(item.timer); item.tested = false; item.prepared = null;
    return true;
  }
  function clear(owner) { for (const [id, item] of drafts) if (owner === undefined || owner === item.owner) discard(id, owner); }
  const unsubscribe = session.subscribeLock(() => clear());
  function prune() { const time = now(); for (const [id, item] of drafts) if (!Number.isFinite(time) || time < item.createdAt || time >= item.expiresAt) discard(id); }
  function guard(item) {
    prune();
    if (closed || drafts.get(item.id) !== item) throw new Error('Recovery draft expired or was cancelled.');
    if (item.epoch !== undefined) session.assertGeneration(item.epoch);
    if (item.deadline !== undefined && item.deadline <= Date.now()) { discard(item.id); throw new Error('Vault is locked'); }
  }
  function get(owner, id) {
    ownerValue(owner); prune(); const item = drafts.get(id);
    if (!uuid(id) || !item || item.owner !== owner) throw new Error('Recovery draft expired or belongs to another management document.');
    guard(item); return item;
  }
  function register(owner, id, input) {
    ownerValue(owner); if (!uuid(id) || closed) throw new Error('Invalid recovery draft request.');
    prune();
    if (drafts.has(id) && drafts.get(id).owner !== owner) throw new Error('Recovery draft belongs to another management document.');
    clear(owner);
    if (drafts.size >= 8) throw new Error('Too many recovery drafts. Close another request first.');
    const createdAt = now(); const item = { id, owner, input, createdAt, expiresAt: createdAt + lifetimeMs, tested: false };
    item.timer = setTimeout(() => { if (drafts.get(id) === item) discard(id, owner); }, lifetimeMs); item.timer.unref?.();
    drafts.set(id, item); return item;
  }
  async function current(item) {
    guard(item); const record = await readLocalVaultRecordRaw(); const active = await session.current(record);
    try {
      const previous = await readAdministration(record.vaultId); const state = await verifyAdministration2(previous, record);
      if (JSON.stringify(record) !== item.sourceRecord || state.hash !== item.input.expectedHead || previous.authority.rootFingerprint !== item.rootFingerprint || publicationContext(previous.publication) !== item.publication || administrativeContext(previous.administration) !== item.administration) throw new Error('Recovery draft context changed. Review and create a new draft.');
      guard(item);
      const assertCurrent = () => { guard(item); session.assertGeneration(active.epoch); if (active.deadline <= Date.now()) throw new Error('Vault is locked'); };
      return { record, active, previous, state, assertCurrent };
    } catch (error) { active.bytes.fill(0); throw error; }
  }
  async function completed(input) {
    const record = await readLocalVaultRecordRaw(); const active = await session.current(record);
    try {
      const previous = await readAdministration(record.vaultId); const state = await verifyAdministration2(previous, record);
      const result = replay(previous, state, 'recovery-set', input);
      if (!result) throw new Error('Recovery draft expired. Confirm the master password and prepare it again.');
      session.assertGeneration(active.epoch); return result;
    } finally { active.bytes.fill(0); }
  }
  return {
    begin(owner, passphrase, values) {
      const input = request(values); const item = register(owner, values.draftId, input);
      return withVaultOperation(async () => {
        guard(item); const context = await authenticateAdministration(passphrase);
        const { record, active, assertCurrent } = context;
        try {
          if (record.version !== 3) throw new Error('Explicit protocol-v2 setup is required before creating a recovery kit.');
          guard(item); const previous = await readAdministration(record.vaultId); const state = await verifyAdministration2(previous, record);
          const repeated = replay(previous, state, 'recovery-set', input);
          if (repeated) { discard(item.id, owner); return { completed: true, ...repeated }; }
          if (state.hash !== input.expectedHead) throw new Error('Administrative head changed. Review again.');
          Object.assign(item, { epoch: active.epoch, deadline: active.deadline, sourceRecord: JSON.stringify(record), rootFingerprint: previous.authority.rootFingerprint, publication: publicationContext(previous.publication), administration: administrativeContext(previous.administration) });
          const kit = await createRecoveryKit(record, active.bytes, state); guard(item); assertCurrent();
          const prepared = await prepareRecoveryChange2('recovery-set', passphrase, input, record, active, previous, state, kit.material);
          guard(item); assertCurrent(); item.prepared = prepared;
          return { draftId: item.id, expiresAt: item.expiresAt, code: kit.code, tested: false, candidateActive: false };
        } catch (error) { if (drafts.get(item.id) === item) discard(item.id, owner); throw error;
        } finally { active.bytes.fill(0); }
      }).catch(error => { if (drafts.get(item.id) === item) discard(item.id, owner); throw error; });
    },
    test(owner, values) {
      const item = get(owner, values?.draftId);
      if (!item.prepared || typeof values.code !== 'string' || values.code.length > 256) throw new Error('A prepared draft and bounded recovery code are required.');
      const code = values.code; item.tested = false;
      return withVaultOperation(async () => {
        const context = await current(item); let opened;
        try {
          context.assertCurrent(); const candidate = item.prepared;
          const target = candidate.nextRecord || context.record;
          opened = await openRecoveryKit(code, candidate.operation.material.recovery, target, candidate.state);
          if (opened.bytes.some((byte, index) => byte !== context.active.bytes[index])) throw new Error('Temporary recovery did not recover the current root.');
          context.assertCurrent(); item.tested = true;
          return { draftId: item.id, tested: true, candidateActive: false, expiresAt: item.expiresAt };
        } finally { opened?.bytes.fill(0); context.active.bytes.fill(0); }
      });
    },
    activate(owner, values) {
      ownerValue(owner); const input = request(values);
      if (values.saved !== true || !uuid(values.draftId)) throw new Error('Explicit save acknowledgement is required before recovery activation.');
      const draftId = values.draftId;
      return withVaultOperation(async () => {
        prune();
        if (!drafts.has(draftId)) return completed(input);
        const item = get(owner, draftId);
        if (JSON.stringify(item.input) !== JSON.stringify(input) || !item.prepared || !item.tested) throw new Error('Test this exact recovery draft before activating it.');
        const context = await current(item);
        try {
          context.assertCurrent();
          const operations = context.previous.administration.operations;
          if (operations.length >= 256 || operations.filter(value => value.phase !== 'published').length >= 32) throw new Error('Administrative queue is full. Preserve pending operations first.');
          // Delivery receipts may advance while the draft is open. Keep the fresh
          // journal instead of overwriting it with the preparation-time snapshot.
          const prepared = { ...item.prepared, administration: { ...item.prepared.administration, operations: [...operations, item.prepared.operation] } };
          context.assertCurrent();
          await commitAdministration({ record: context.record, previous: context.previous, ...prepared, validateCommit: context.assertCurrent });
          if (prepared.nextRecord) await session.activate(prepared.nextRecord, context.active.entries, context.active.bytes, context.active.epoch);
          discard(item.id, owner); return summary(prepared.state, prepared.operation);
        } finally { context.active.bytes.fill(0); }
      });
    },
    disable(passphrase, values) {
      const input = request(values);
      return withVaultOperation(async () => {
        if (closed) throw new Error('Recovery controller was closed.');
        const { record, active, assertCurrent } = await authenticateAdministration(passphrase);
        try {
          const assertOpen = () => { if (closed) throw new Error('Recovery controller was closed.'); assertCurrent(); };
          if (record.version !== 3) throw new Error('Protocol-v2 administration is required.');
          const previous = await readAdministration(record.vaultId); const state = await verifyAdministration2(previous, record);
          const repeated = replay(previous, state, 'recovery-clear', input); if (repeated) return repeated;
          if (state.hash !== input.expectedHead) throw new Error('Administrative head changed. Review again.');
          const prepared = await prepareRecoveryChange2('recovery-clear', passphrase, input, record, active, previous, state);
          await commitAdministration({ record, previous, ...prepared, validateCommit: assertOpen });
          if (prepared.nextRecord) await session.activate(prepared.nextRecord, active.entries, active.bytes, active.epoch);
          clear(); return summary(prepared.state, prepared.operation);
        } finally { active.bytes.fill(0); }
      });
    },
    describe(owner, id) { const item = get(owner, id); return { draftId: id, expiresAt: item.expiresAt, tested: item.tested, prepared: Boolean(item.prepared) }; },
    cancel(owner, id) { ownerValue(owner); if (!uuid(id)) throw new Error('Invalid recovery draft.'); return discard(id, owner); },
    clearOwner(owner) { clear(ownerValue(owner)); },
    close() { closed = true; clear(); unsubscribe(); }
  };
}
// Saving or printing the code takes longer than comparing two versions.
export const recoveryActivation = createRecoveryActivationService({ lifetimeMs: 10 * 60 * 1000 });
