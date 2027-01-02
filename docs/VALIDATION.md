# Validation

What has been checked, how to repeat it, and what has not been verified. All automated scenarios use fictional data and disposable browser profiles. No real vault, master password or export is needed.

## Current results

Run on 2027-01-02 for version 0.5.1, on Linux with Chromium 159. This version changes what the password tester shows, and the documentation.

| Check | Command | Result |
|---|---|---|
| Static check | `npm run check` | Passed. |
| Node tests | `npm test` | **246 tests passed, 0 failed.** |
| Chromium scenarios | each `test:*` script | **10 of 10 passed**, two of them only with a visible window (see below). |

The `anchored` and `package` scenarios fail in headless Chromium 159: after the account list grows, its lower part gets no mouse events. Version 0.5.0 fails in the same way, and both pass with a visible window (after changing `headless` in the scripts), so the cause is the headless browser and not the extension. The project pins Playwright 1.56.1, which installs an older Chromium.

The Node tests and the static check also run on GitHub for every push to `main` and every pull request.

For version 0.5.0, the full set ran on WSL2 on 2027-01-01, with 243 Node tests and 10 of 10 scenarios passed.

The wall clock of that WSL2 machine steps back about 2 s now and then, which made the identity-check scenario fail twice, for two reasons. It expired the authentication exactly on the five-minute limit, so a step back made it recent again. And a step back right after unlocking puts the authentication in the future, so Undo asks for identity again; that is the extension's behaviour, on the safe side. The scenario now keeps a margin, and the exact limit is covered by Node tests with a controlled clock. Other scenarios that press Undo right after unlocking can still fail this way.

## What the automated tests cover

- **Cryptography.** Round trips and rejection of tampered or wrongly keyed vault records and backups.
- **Compatibility.** Frozen version 2 vaults and backups written before the removal of Drive and Chrome Sync are still read. A frozen vault with checkpoints opens unchanged and only then loses them; a vault that does not open keeps them. Unversioned and version 3 vaults are refused and left unchanged.
- **Concurrency and storage.** Concurrent accepted writes, stale writers, lock revocation during async work, injected storage failures, and recovery of an interrupted restore at service worker startup.
- **Message boundary.** Each caller context against its allowlist; exact origin matching; malformed envelopes.
- **Autofill and saving.** Origin and document binding, request expiry, no automatic submit, candidate handling.
- **Biometrics.** WebAuthn assertion verification with forged and replayed assertions, against Chromium's virtual authenticator.
- **Backups and recovery.** Preview and commit, conflict policies and the count of duplicated accounts, local erasure.
- **Last large change.** What makes and replaces the point, undo after a clear and after an import, refusal without room, the five-minute identity check, expiry, password rotation and deletion.
- **Account history.** Every path that changes accounts keeps the previous version; a deleted account survives fifty later edits and is restored from the screen with its four fields; full storage, an unreadable record, password rotation with failures injected, Clear history, and refusal of the History routes outside the management page.
- **Interface.** Vault search and its empty states, and the strength meter.
- **Master password rules.** Refusals, the warning on the five screens, and creation with a hung or broken estimator.
- **Privacy of the meter.** A typed marker is absent from storage, consoles, requests and runtime messages.

## Browser scenarios

| Group | Scripts |
|---|---|
| General UI, isolation, autofill, clipboard, virtual PRF | `test:browser`, `test:settings-browser`, `test:package-browser` |
| Account prompts and selector | `test:account-prompts-browser`, `test:anchored-browser` |
| Vault search, strength meter and master password screens | `test:vault-ui-browser` |
| Backups, Undo and identity checks | `test:backup-dialogs-browser`, `test:backup-lock-browser`, `test:recovery-ui-browser` |
| History, restoring one account and Undo | `test:history-browser` |

Screenshots go to the git-ignored `test-results/screenshots/`.

## History and Last large change measurements

Measured on 2027-01-01 in headless Chromium on WSL2 (4 cores), with fictional accounts and without the interface drawn. Median milliseconds, version 0.4.0 → 0.5.0, both sides with the same accounts and History. 0.4.0 has its three checkpoints; 0.5.0 has one Last large change. "Typical" is 2 earlier versions for a tenth of the accounts; "full" is 5 for every account, up to the 8 MiB limit.

| Accounts | Operation | Empty | Typical | Full |
|---|---|---|---|---|
| 300 | Save | 184 → 187 | 195 → 175 | 268 → 249 |
| 300 | Change master password | 448 → 361 | 522 → 363 | 507 → 411 |
| 300 | Import | 216 → 184 | 218 → 210 | 349 → 299 |
| 300 | Clear entries | 432 → 427 | 498 → 438 | 664 → 589 |
| 300 | Open History | 27 → 38 | 24 → 59 | 58 → 77 |
| 1,000 | Save | 399 → 457 | 456 → 420 | 609 → 610 |
| 1,000 | Change master password | 872 → 590 | 1022 → 721 | 1150 → 783 |
| 1,000 | Import | 478 → 486 | 686 → 682 | 1001 → 831 |
| 1,000 | Clear entries | 727 → 691 | 1070 → 890 | 1523 → 1441 |
| 1,000 | Open History | 37 → 47 | 42 → 61 | 88 → 140 |
| 4,990 | Save | 1432 → 1484 | 1509 → 1473 | 1985 → 2051 |
| 4,990 | Change master password | 3973 → 2181 | 3890 → 2042 | 4793 → 2722 |
| 4,990 | Import | 1440 → 1718 | 1491 → 1752 | 1760 → 1881 |
| 4,990 | Clear entries | 1504 → 1572 | 1440 → 1544 | 2289 → 2176 |
| 4,990 | Open History | 59 → 144 | 88 → 151 | 400 → 431 |
| 700, notes of 4,000 characters | Save | 2869 → 2617 | 2899 → 2697 | 3718 → 3536 |
| 700, notes of 4,000 characters | Change master password | 6293 → 3270 | 6562 → 3206 | 7301 → 4098 |
| 700, notes of 4,000 characters | Import | 2381 → 2429 | 2238 → 2357 | 2271 → 2437 |
| 700, notes of 4,000 characters | Clear entries | 2005 → 1772 | 1976 → 1950 | 2717 → 2526 |
| 700, notes of 4,000 characters | Open History | 75 → 172 | 99 → 192 | 303 → 395 |
| 450, history with long notes | Save | 249 → 233 | 233 → 207 | 1004 → 946 |
| 450, history with long notes | Change master password | 618 → 463 | 624 → 503 | 1079 → 964 |
| 450, history with long notes | Import | 220 → 256 | 324 → 421 | 544 → 392 |
| 450, history with long notes | Clear entries | 522 → 485 | 671 → 655 | 1396 → 1484 |
| 450, history with long notes | Open History | 24 → 48 | 22 → 32 | 205 → 214 |

Saving and changing the master password are not slower than in 0.4.0. The 1,000-account empty save (399 → 457) was repeated twice and gave 302 → 267 and 294 → 322: noise. Importing is slower in some cases (up to about 0.3 s at 4,990 accounts, and 324 → 421 ms with the long-note History), and opening History is slower by up to about 0.1 s, sometimes more than twice the 0.4.0 time (59 → 144 ms), because the copy for Undo is made and opened.

Save medians come from 15 samples (7 at 4,990 accounts), password changes from 5 per state (3 at 4,990), import and clear from 5 (3 at 700 and 4,990). Differences of about 10–20% between runs are within the noise of this machine.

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
- **Account history and Last large change.** Running out of disk space is tested only with injected failures. The History screen was not timed with the interface drawn, and was not used with a screen reader. Deleting the old checkpoints was tested with the frozen vault, not on an installation upgraded in place.
- **Physical authenticators.** PRF unlock, cancellation, failed verification, reinstall and key rotation are tested only with the virtual authenticator.
- **Real-world use.** Real sites and single sign-on, screen readers and keyboard-only use, and operating-system clipboard behavior after sleep.
- **Scenarios without a dedicated test.** See [ROADMAP.md](ROADMAP.md#missing-test-scenarios).

## Manual checks before distributing a build

Use disposable credentials.

1. On each supported OS and authenticator: register, cancel, fail user verification, unlock, restart Chrome, change the master password, revoke and register again. Confirm that an authenticator without PRF reports a clear error and stores no fallback secret.
2. Copy with each clipboard timeout and with cleanup off. Copy unrelated text before the timeout and verify it survives. Check sleep and wake.
3. Load the packaged ZIP (`npm run package`) as an unpacked extension, close DevTools and verify auto-lock, worker suspension and browser restart. No unlock state may survive an extension reload or browser restart.
4. Use the keyboard and a screen reader through dialogs and settings. Check the 400 px popup, light, dark and system themes, zoom, and registration and change-password forms on real sites.
5. Before upgrading an installation, take an encrypted backup. Check export and import into a fresh profile, restoring from History, undoing an import, and local erasure.

Packaging (`npm run package`, which needs Python 3) builds a runtime-only ZIP. It is not release acceptance.
