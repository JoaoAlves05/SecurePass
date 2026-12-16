import { publicationStore } from './publicationStore.js';
import { createPublicationCoordinator } from './publication.js';
import { createDriveTransport, DriveError } from './driveTransport.js';
import { getBoundGoogleToken, assertGoogleBinding } from './googleConnection.js';
import { loadAuthorization } from './authorizationStore.js';
import { verifySignedPublication } from './signedProtocol.js';
import { getStorage } from '../utils/storage.js';
import { loadSettings } from '../settings.js';
import { readAdministration } from './administrationStore.js';
import { createAdministrationRuntime } from './administrationRuntime.js';
import { requireAuthorityState } from './authorizationGraph.js';
import { verifyContentHistory } from './contentHistory2.js';
import { readSignedHistory } from './signedHistoryStore.js';
import { verifySignedRevision2 } from './revisionProtocol2.js';
import { retireRemoteContent } from './remoteRetention.js';
import { sameBinding } from './publicationModel.js';

const CLEANUP_MS = 60 * 60 * 1000;

// This is a source-level release gate, not a preference that a website or a
// stale saved setting can enable. Remove only after the documented review.
export const reviewedForProduction = () => false;
export function createDriveRuntime({ store = publicationStore, getToken = getBoundGoogleToken, assertAccount = assertGoogleBinding, writesReviewed = reviewedForProduction, fetchImpl, now = Date.now } = {}) {
  let running; let nextCleanup = 0;
  const administrative = createAdministrationRuntime({ getContext: () => store.context?.(), getToken, assertAccount, writesReviewed, fetchImpl });
  // Runs at most hourly, and only when everything local has been delivered.
  async function clean() {
    const context = await store.context?.();
    if (!context?.enabled || now() < nextCleanup) return { idle: true };
    nextCleanup = now() + CLEANUP_MS; const { vaultId } = context.binding; const authority = (await loadAuthorization(vaultId))?.hash;
    const assertCurrent = async binding => {
      const live = await store.context();
      if (!writesReviewed() || !live.enabled || !sameBinding(live.binding, binding) || await store.next() || (await loadAuthorization(vaultId))?.hash !== authority || (await loadSettings()).useSync || (await getStorage('local', 'localRestorePending')).localRestorePending) throw new DriveError('binding-changed');
      await assertAccount(binding);
    };
    const transport = createDriveTransport({ getToken, assertBinding: assertCurrent, assertWritable: assertCurrent, fetchImpl, validatePublication: async () => { throw new DriveError('invalid-publication'); } });
    try { const { removed } = await retireRemoteContent({ transport, binding: context.binding, now }); if (removed) nextCleanup = now(); return { idle: true, ...(removed ? { removed } : {}) }; }
    catch { return { idle: true, cleanupPending: true }; }
  }
  async function run() {
    if (!writesReviewed()) return { blockedByReview: true };
    if ((await loadSettings()).useSync || (await getStorage('local', 'localRestorePending')).localRestorePending) return { suspended: true };
    const delivered = await administrative.run();
    if (!delivered.idle) return { ...delivered, administrative: true };
    let operation = await store.next();
    if (!operation) return clean();
    const administrationPending = async () => (await readAdministration(operation.publication.vaultId)).administration?.operations.some(value => value.phase !== 'published');
    if (await administrationPending()) return { administrationPending: true };
    const currentAuthority = await loadAuthorization(operation.publication.vaultId);
    let historical = null;
    if (operation.authorization !== undefined && currentAuthority?.hash !== operation.authorization && currentAuthority?.payload.version === 2) {
      // Content from an earlier authority is delivered only as exact, unchanged
      // ancestry that current content or administration already authenticates.
      try {
        const { packets } = await readSignedHistory(operation.publication.vaultId);
        const found = (await verifyContentHistory(packets, requireAuthorityState(currentAuthority, { live: true }).graph)).verified.get(operation.publication.revisionId);
        const stored = packets.find(packet => packet.publication.revisionId === operation.publication.revisionId);
        if (found && stored.publication.body === operation.publication.body) historical = currentAuthority.hash;
      } catch { historical = null; }
      if (historical) operation = { ...operation, deliveryAuthorization: historical };
    }
    if (!historical && operation.authorization !== undefined && currentAuthority?.hash !== operation.authorization) return { rebaseRequired: true, revisionId: operation.publication.revisionId };
    const assertCurrent = async binding => {
      if (!writesReviewed() || (await loadSettings()).useSync || (await getStorage('local', 'localRestorePending')).localRestorePending) throw new DriveError('binding-changed');
      if (await administrationPending()) throw new DriveError('administration-pending');
      await assertAccount(binding); await store.assertCurrent(operation);
    };
    const transport = createDriveTransport({ getToken, assertBinding: assertCurrent, assertWritable: assertCurrent, fetchImpl,
      validatePublication: async (body, identity) => {
        const state = await loadAuthorization(identity.vaultId);
        if (historical && state?.hash === historical && body === operation.publication.body && identity.revisionId === operation.publication.revisionId) return;
        if (!state || operation.authorization !== state.hash) throw new DriveError('authorization-changed');
        if (state.payload.version === 2) return verifySignedRevision2(body, identity, { graph: requireAuthorityState(state, { live: true }).graph });
        return verifySignedPublication(body, identity, state);
      }
    });
    // Pin the exact chosen operation for this run, including its resume URI.
    return createPublicationCoordinator({ store: { ...store, next: async () => operation }, transport }).run();
  }
  return { run() { if (!running) running = run().finally(() => { running = null; }); return running; } };
}
export const driveRuntime = createDriveRuntime();
