import { withVaultOperation } from './queue.js';
import { readLocalVaultRecordRaw, writeLocalVaultRecordRaw } from '../utils/storage.js';
import * as session from './session.js';
import { authenticatedMergeContext } from './authenticatedMerge.js';
import { resolveThreeWayPayload, discardThreeWayMerge, assertThreeWayMergeCurrent } from './threeWayMerge.js';
import { encryptMergedPayload } from './crypto.js';
import { commitRecord } from './repository.js';
import { loadAuthorization } from '../sync/authorizationStore.js';
import { publicationStore } from '../sync/publicationStore.js';
import { sameBinding } from '../sync/publicationModel.js';

// Applies a signed Drive review through the protected management workflow.
export function applyAuthenticatedMerge(plan, decisions) {
  const choices = structuredClone(decisions);
  return withVaultOperation(async epoch => {
    const context = authenticatedMergeContext(plan);
    const current = await readLocalVaultRecordRaw();
    const active = await session.current(current);
    try {
      const drive = await publicationStore.context();
      if (!context.binding || !drive.enabled || !drive.writer || !sameBinding(drive.binding, context.binding)) throw new Error('Drive merge binding changed or writer is unavailable.');
      const authorization = await loadAuthorization(current.vaultId);
      if (!authorization || authorization.hash !== context.authorization) throw new Error('Merge authorization changed. Review again.');
      const identity = { ...plan.identity, local: current.revision, vaultId: current.vaultId, keyEpoch: current.keyEpoch };
      if (context.forward) {
        const payload = await resolveThreeWayPayload(plan, choices, identity, context.forward.record.revision);
        const same = value => JSON.stringify([...value.entries].sort((a, b) => a.id < b.id ? -1 : 1).map(entry => [entry.id, entry.site, entry.username, entry.password, entry.notes]));
        if (same(payload) !== same(context.forward.payload)) throw new Error('Descendant contents changed. Review again.');
        session.assertGeneration(epoch);
        await writeLocalVaultRecordRaw(context.forward.record, current.revision, {
          requireDrive: context, signedPackets: context.packets,
          validateCommit: () => { session.assertGeneration(epoch); if (active.deadline <= Date.now()) throw new Error('Vault is locked'); assertThreeWayMergeCurrent(plan); }
        });
        discardThreeWayMerge(plan); await session.activate(context.forward.record, context.forward.payload.entries, active.bytes, epoch);
        return { revision: context.forward.record.revision, count: context.forward.payload.entries.length, forwarded: true };
      }
      const revision = crypto.randomUUID();
      const payload = await resolveThreeWayPayload(plan, choices, identity, revision);
      session.assertGeneration(epoch);
      const record = await encryptMergedPayload(current, payload, active.bytes, [plan.identity.local, plan.identity.remote], revision);
      session.assertGeneration(epoch);
      // commitRecord prepares the normal signed mutation; its transaction
      // rechecks writer binding, authorization, session and expected revision.
      await commitRecord(record, current.revision, { requireDriveContext: context, signedPackets: context.packets, validateCommit: () => assertThreeWayMergeCurrent(plan) });
      discardThreeWayMerge(plan);
      await session.activate(record, payload.entries, active.bytes, epoch);
      return { revision: record.revision, count: payload.entries.length };
    } finally {
      active.bytes.fill(0);
    }
  });
}
