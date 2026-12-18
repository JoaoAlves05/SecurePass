import { driveReview } from '../vault/driveReview.js';
import { publicationStore } from './publicationStore.js';
import { reviewedForProduction } from './driveRuntime.js';
import { vaultStatus } from '../cryptoVault.js';

// Applies a version from another device without a click, only when that is certain to lose nothing:
// the vault is open, nothing here is waiting to be sent, exactly one other version exists, and it
// already contains this device's current version with no conflicts. Anything else stays a review.
export function createDriveAutoApply({ review = driveReview, store = publicationStore, writesReviewed = reviewedForProduction, status = vaultStatus, owner = 'automatic-update', announce = () => {} } = {}) {
  let running;
  async function run() {
    if (!writesReviewed()) return { skipped: 'not-released' };
    const context = await store.context?.(); if (!context?.enabled || (await store.next())) return { skipped: 'busy' };
    if (!(await status()).unlocked) return { skipped: 'locked' };
    if (review.busy?.(owner)) return { skipped: 'review-open' };
    const first = crypto.randomUUID(); const second = crypto.randomUUID();
    try {
      const { copies } = await review.inspect(owner, first); review.cancel(first, owner);
      if (copies.length !== 1) return { skipped: copies.length ? 'several-versions' : 'nothing-new' };
      const preview = await review.preview(copies[0].revision, owner, second);
      if (!preview.fastForward || preview.conflicts.length) { review.cancel(second, owner); return { skipped: 'needs-review' }; }
      const result = await review.commit(second, owner, {}); announce(); return { applied: true, count: result.count };
    } catch (error) { review.cancel(first, owner); review.cancel(second, owner); return { skipped: 'unavailable' }; }
  }
  return { run() { if (!running) running = run().finally(() => { running = null; }); return running; } };
}
export const driveAutoApply = createDriveAutoApply({ announce: () => { chrome.runtime.sendMessage({ type: 'VAULT_ENTRIES_CHANGED' }).catch(() => {}); } });
