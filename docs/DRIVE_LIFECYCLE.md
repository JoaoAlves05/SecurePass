# Drive vault lifecycle

Implemented 2026-12-16. The production Drive write gate remains closed.

| Service | Purpose |
|---|---|
| `src/sync/vaultMigration.js` | Converts a local vault-v2 to vault-v3 with its checkpoints in one transaction. Chrome Sync must be off; its data is not read or removed. |
| `src/sync/driveSetup.js` | Lists vaults, creates the first remote copy, connects a new profile by password or recovery kit, and resumes a paused link. |
| `src/sync/forkResolution.js` | Resolves two concurrent device or password changes with proof of both passwords, under a new password. |
| `src/vault/driveMerge2.js` | Reads, compares and merges signed versions, including versions from earlier keys. |
| `src/sync/remoteRetention.js` | Removes old Drive versions by exact authenticated digest. |

## Connecting a new profile

The root key offered by Drive is only a candidate. The caller must confirm its
security code (first 128 bits of the fingerprint) against another device. The
password then has to open the same authority. Without that comparison, a provider
could present a different, internally valid history; the password alone does not
rule this out.

An existing local vault is never replaced silently. Its password is required,
and it is kept as a checkpoint protected by the received vault's password.
Combining skips exact duplicates and keeps every other login separately.

## Forks

Neither branch wins by date. Devices removed by either branch stay removed. A kit
survives only if both branches have the same one. Other devices adopt the result
with the new password. Content from both branches remains available for merging.

## Retention

Each device keeps 64 to 96 signed versions locally, fewer for very large vaults.
Older ones leave Drive after 30 days, or earlier when Drive holds more than 160
versions or 40 MiB. Current versions, other branches, unknown or altered files
and administrative history are never removed.

## Limits

- A device absent so long that the shared starting point was removed from Google Drive has no
  common base. Every difference then becomes an explicit choice, and the review says why.
- More than two concurrent administrative changes are joined two at a time: each review resolves this device with one other branch (in a fixed order, with both passwords), leaves the rest untouched at the provider, and "Check for changes" is repeated until none remain.
- A profile cannot connect while a fork is unresolved.
- A vault saved by a newer SecurePass is never opened, repaired, replaced or imported over; unlock explains why.
- A linked vault cannot be transferred to another Google account. "Move to another Google account" starts a new,
  unlinked vault from this device's logins and keeps the old vault as a recoverable copy; the old account is
  never touched, and every device must do the same before joining the vault set up in the new account.
- Reading stops at 256 unread versions or 64 MiB.
- Evidence uses an emulated provider.

## Automatic updates

On the one-minute alarm, after delivery, `src/sync/driveAutoApply.js` applies another device's version without a
click, and only when nothing can be lost: the vault is open, nothing here is waiting to be sent, exactly one
other version exists, it already contains this device's current version (a fast-forward) and has no conflicts.
Anything else, such as concurrent edits, several versions, a locked vault or unsent changes, stays a review in
**Review Drive copies**. Enrolling a device gives each side one version of its own, so the first combination
after joining is still a review. A saved edit also starts delivery immediately instead of waiting for the alarm.

## Management interface (Settings > Advanced > Google Drive)

`popup/modules/driveVault.js` drives `src/sync/driveManagement.js` through the
`DRIVE_*` management routes. Reviews are opaque identifiers owned by one
management document; no key, signature or device public key reaches the page.

- Every route that converts, links or signs a vault refuses while
  `reviewedForProduction()` in `src/sync/driveRuntime.js` is `false`. That gate
  is unchanged. The browser scenario opens it only in a disposable copy.
- Offline, the outbox keeps accepting edits until 64 queued versions or 24 MiB.
  After that new edits stay local and unsigned; "Resume syncing" signs them as
  one later version.
- A recovery code stays valid for 10 minutes while it is saved and tested.
- Recovery with a kit works while locked; the dialog keeps its fields.
- Ordinary "Change master password" points to "Change master password
  everywhere" for a linked vault.

Evidence: `npm run test:drive-vault-browser` (two Chromium profiles, local
emulated Drive). It covers the closed gate, setup, kit, joining, adoption,
merge, offline error, password change, locked recovery, device removal,
pause/resume, document ownership, 320 and 1200 px in light and dark, and that
the provider holds no plaintext, password, kit code or token.
