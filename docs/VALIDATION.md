# Validation

What has been checked, how to repeat it, and what has not been verified. All automated scenarios use fictional data and disposable browser profiles. No real vault, master password or export is needed.

## Current results

Run on 2026-12-31 for version 0.3.0 (code at commit `d75102c`):

| Check | Command | Result |
|---|---|---|
| Static check | `npm run check` | 123 JavaScript modules: syntax, import paths, no import cycles, manifest and package version consistent. |
| Node tests | `npm test` | **193 tests passed, 0 failed** (about 42 s on WSL2). 24 test files. |
| Chromium scenarios | each `test:*` script | **12 of 12 passed.** |

## What the automated tests cover

- **Cryptography.** Round trips and rejection of tampered or wrongly keyed vault records and backups.
- **Compatibility.** Frozen version 2 vaults, checkpoints and backups written before the removal of Drive and Chrome Sync are still read. Unversioned and version 3 vaults are refused and left unchanged.
- **Concurrency and storage.** Concurrent accepted writes, stale writers, lock revocation during async work, injected storage failures, and recovery of an interrupted restore at service worker startup.
- **Message boundary.** Each caller context against its allowlist; exact origin matching; malformed envelopes.
- **Autofill and saving.** Origin and document binding, request expiry, no automatic submit, candidate handling.
- **Biometrics.** WebAuthn assertion verification with forged and replayed assertions, against Chromium's virtual authenticator.
- **Backups and recovery.** Preview and commit, conflict policies and the count of duplicated accounts, checkpoints, bounded archive reading, per-version export, local erasure.
- **Interface.** Vault search and its empty states, and the strength meter.
- **Master password rules.** Refusals, the warning on the five screens, and creation with a hung or broken estimator.
- **Privacy of the meter.** A typed marker is absent from storage, consoles, requests and runtime messages.

## Browser scenarios

| Group | Scripts |
|---|---|
| General UI, isolation, autofill, clipboard, virtual PRF | `test:browser`, `test:settings-browser`, `test:package-browser` |
| Account prompts and selector | `test:account-prompts-browser`, `test:anchored-browser` |
| Vault search, strength meter and master password screens | `test:vault-ui-browser` |
| Backups, checkpoints and recovery | `test:backup-dialogs-browser`, `test:backup-lock-browser`, `test:checkpoints-browser`, `test:recovery-ui-browser`, `test:recovery-archive-browser`, `test:recovery-export-browser` |

Screenshots go to the git-ignored `test-results/screenshots/`. Set `UPDATE_SCREENSHOTS=1` only to refresh `docs/screenshots/`.

## Strength estimate measurements

Measured on 2026-12-31 with the shipped files. These describe the model's behavior on the samples used; they are not evidence of resistance to a real attack.

| Sample | Result |
|---|---|
| 20,000 generated passwords, default options, 16 characters | 99.61% Strong, 0.39% Fair |
| Same, 20 characters | 99.97% Excellent |
| 5,000 each of 24 and 64 characters | 100% Excellent |
| 3,000 generated passwords of 16 characters with fewer character types | 95.63% (lowercase), 97.17% (lowercase and digits), 99.10% (no symbols) Strong |
| 43 passwords used earlier in development, 34 of them not phrases | 3 of the 34 rated above Fair |
| 30 made-up passwords written before the final levels were set, 17 of them not phrases | 1 of the 17 rated above Fair |
| Estimate time in headless Chromium, up to 128 characters | first answer 286 ms; medians 3–24 ms; worst 28 ms |

The second set is not fully independent: some Portuguese terms were written after it and overlap with it. Some made-up passwords are known to be rated too high, for example `Marmelada48213#!Girafa` (Strong). The model cannot tell them from random text.

## What is not validated yet

Automated tests exercise the boundaries and regressions they were written for. They are not an independent security certification or a physical-device compatibility claim.

- **Independent review.** The product has had no security audit.
- **Strength estimate.** No comparison with real cracking tools. The Portuguese terms were written from memory, and the word list licences had no legal review. For the leaked-password list the basis is what zxcvbn-ts reports the author to have stated, because the original article could not be read.
- **Physical authenticators.** PRF unlock, cancellation, failed verification, reinstall and key rotation are tested only with the virtual authenticator.
- **Real-world use.** Real sites and single sign-on, screen readers and keyboard-only use, and operating-system clipboard behavior after sleep.
- **Scenarios without a dedicated test.** See [ROADMAP.md](ROADMAP.md#missing-test-scenarios).

## Manual checks before distributing a build

Use disposable credentials.

1. On each supported OS and authenticator: register, cancel, fail user verification, unlock, restart Chrome, change the master password, revoke and register again. Confirm that an authenticator without PRF reports a clear error and stores no fallback secret.
2. Copy with each clipboard timeout and with cleanup off. Copy unrelated text before the timeout and verify it survives. Check sleep and wake.
3. Load the packaged ZIP (`npm run package`) as an unpacked extension, close DevTools and verify auto-lock, worker suspension and browser restart. No unlock state may survive an extension reload or browser restart.
4. Use the keyboard and a screen reader through dialogs and settings. Check the 400 px popup, light, dark and system themes, zoom, and registration and change-password forms on real sites.
5. Before upgrading an installation, take an encrypted backup. Check export and import into a fresh profile, restoring a saved version, and local erasure.

Packaging (`npm run package`, which needs Python 3) builds a runtime-only ZIP. It is not release acceptance.
