# Validation

What has been checked, how to repeat it, and what has not been verified. All automated scenarios use fictional data and disposable browser profiles. No real vault, master password or export is needed.

## Current results

Run on 2026-12-30 at commit `ff974e1`:

| Check | Command | Result |
|---|---|---|
| Static check | `npm run check` | 220 JavaScript modules: syntax, import paths, no import cycles, manifest and package version consistent. |
| Node tests | `npm test` | **413 tests passed, 0 failed** (about 217 s on WSL2). 50 test files. |

The 27 Chromium scenarios were **not re-run for this documentation change**. They passed when the corresponding features landed, and the last full pass is recorded in the project history. Re-run the ones that cover the area you change.

## What the automated tests cover

- **Cryptography.** Round trips and rejection of tampered, truncated or wrongly keyed data for vault records, backups and signed packets. Version and format checks, including refusing a vault from a newer version.
- **Concurrency and storage.** Concurrent accepted writes, stale writers, lock revocation during async work, and injected storage failures (rollback, retry, interrupted restore).
- **Message boundary.** Each caller context (management, authentication, selector, content) against its allowlist; exact origin matching (scheme, port, subdomain); malformed envelopes; every Drive route being management-only.
- **Autofill and saving.** Origin and document binding, request expiry, no automatic submit, candidate handling.
- **Biometrics.** WebAuthn assertion verification with forged and replayed assertions, against Chromium's virtual authenticator.
- **Backups and recovery.** Preview and commit, conflict policies, checkpoints, bounded archive reading, per-version export, local erasure.
- **Chrome Sync.** Setup, capacity checks, divergent and incomplete copies, restore and merge, using an emulated transport.
- **Drive protocol (disabled).** Signed authorization chains, device enrollment and revocation, recovery kits, rotation, three-way merge, tombstones, forks, migration and retention, against emulated providers.

## Browser scenarios

Each scenario is a standalone script in `tests/` that loads the repository as an unpacked extension in headless Chromium. `npm run` lists the exact names; they fall into these groups:

| Group | Scripts |
|---|---|
| General UI, isolation, autofill, clipboard, virtual PRF | `test:browser`, `test:settings-browser`, `test:package-browser` |
| Account prompts and selector | `test:account-prompts-browser`, `test:anchored-browser` |
| Backups, checkpoints and recovery | `test:backup-dialogs-browser`, `test:backup-lock-browser`, `test:checkpoints-browser`, `test:recovery-ui-browser`, `test:recovery-archive-browser`, `test:recovery-export-browser` |
| Chrome Sync | `test:sync-browser`, `test:sync-setup-browser` |
| Drive protocol (emulated) | `test:signed-protocol-browser`, `test:protocol-v2-browser`, `test:administration-*-browser`, `test:authority-adoption-browser`, `test:recovery-activation-browser`, `test:three-way-browser`, `test:merge-commit-browser`, `test:drive-commit-browser`, `test:drive-review-browser`, `test:drive-vault-browser`, `test:google-config-browser` |

Screenshots go to the git-ignored `test-results/screenshots/`. Set `UPDATE_SCREENSHOTS=1` only to refresh `docs/screenshots/`.

**Known environment flake.** `npm run test:drive-vault-browser` fails about once in ten runs on WSL2 with "Recovery draft expired or was cancelled" or a Drive review that never closes. Sampling `Date.now()` for 90 s on the same machine showed 15 backward steps of up to 15.7 s. Recovery drafts and Drive reviews are discarded on purpose when the clock goes backwards, so this is the environment and not a product defect. A rerun passes.

## What is not validated yet

Automated tests exercise the boundaries and regressions they were written for. They are not an independent security certification or a physical-device compatibility claim.

- **Independent review.** The Drive protocol has had no external protocol or security review, and the product as a whole has had no audit.
- **Real Google.** Authorization, quotas and error codes (401, 403, 404, 429, revoked access) have never been tested with real accounts. Two real Google-signed-in Chrome profiles have never exchanged a Chrome Sync copy.
- **Physical authenticators.** PRF unlock, cancellation, failed verification, reinstall and key rotation are tested only with the virtual authenticator.
- **Real-world use.** Real sites and single sign-on, iframes and shadow-root forms (unsupported), screen readers and keyboard-only use, and operating-system clipboard behavior after sleep.
- **Scenarios without a dedicated test.** A tampered vault on the join path. A failure injected into every phase of key rotation. A worker restart at every persistence boundary. All size and capacity limits exercised together. An interrupted migration followed by a late write from an old device. A lost Google session, remotely deleted data or a full disk. Lock or auto-lock during every password, merge, export or biometric operation. Counters and toggles after restore, clear and import. Clipboard behavior during lock or wipe.
- **Overlapping actions.** Not verified: whether every control is disabled while another operation runs (double-click, two management tabs open at once).

## Manual checks before distributing a build

These cannot be replaced by the virtual authenticator or the emulated transport. Use disposable credentials.

1. On each supported OS and authenticator: register, cancel, fail user verification, unlock, restart Chrome, change the master password, revoke and register again. Confirm that an authenticator without PRF reports a clear error and stores no fallback secret.
2. On two Google-signed-in Chrome profiles: enable Chrome Sync, receive a vault, disconnect both, edit independently, reconnect and merge explicitly. Check quotas and delayed delivery.
3. Copy with each clipboard timeout and with cleanup off. Copy unrelated text before the timeout and verify it survives. Check sleep and wake.
4. Load the packaged ZIP (`npm run package`) as an unpacked extension, close DevTools and verify auto-lock, worker suspension and browser restart. No unlock state may survive an extension reload or browser restart.
5. Use the keyboard and a screen reader through dialogs and settings. Check the 400 px popup, light, dark and system themes, zoom and registration and change-password forms on real sites.
6. Take an encrypted backup before upgrading an old installation. Verify migration, export and import into a fresh profile, restoring a saved version, and local erasure.

Packaging (`npm run package`, which needs Python 3) builds a runtime-only ZIP. It is not release acceptance.
