# Security model

SecurePass is a personal project. It has automated tests but **no independent security audit**, and it has not been tested on physical authenticators, on a matrix of operating systems, or against real Google-authenticated sync. Do not rely on it for credentials you cannot afford to lose or expose.

This document says what the extension protects, how, and where it stops. The design itself is described in [ARCHITECTURE.md](ARCHITECTURE.md).

## What SecurePass protects

Stored credentials are encrypted at rest with the Web Crypto API (AES-256-GCM under a random data key that is wrapped by a key derived from the master password with PBKDF2-SHA-256, 600,000 iterations). The master password is never stored.

It does **not** protect an already unlocked browser from a compromised operating system, a malicious browser extension or extension update, or a person who is allowed to use your unlocked extension pages.

## Guarantees and how they are enforced

**Master password and vault**
- The master password is requested only on `chrome-extension://` pages, never in a web page. New master passwords must have at least 16 characters; older shorter ones still unlock.
- The vault record binds its identity, key epoch, revision and parents as authenticated data, so tampering or moving a ciphertext is detected. A vault written by a newer SecurePass version is never opened, repaired or overwritten.
- Five wrong unlock attempts pause unlocking for 30 seconds.
- While unlocked, the data key is held in restricted `chrome.storage.session`, which is cleared when the browser restarts. The vault locks on the auto-lock deadline (15 minutes by default), when the operating system locks, when the last browser window closes, or on request. Locking revokes the session before any asynchronous work finishes.
- Changing the master password generates a new data key and re-encrypts the retained local checkpoints in one transaction. It also deletes the local biometric setup.

**Web pages and content scripts**
- Content scripts never receive the master password, the data key or a vault cache. The service worker authorizes every message by sender context, with an explicit allowlist for each context.
- Autofill is an explicit disclosure to the selected origin. The user picks the account, even when only one matches; only that credential is sent, to the original document, after a request bound to the tab, document, exact origin and a random field target, which expires after two minutes. The form is never submitted automatically. A page can read the fields that were filled, and SecurePass cannot make a malicious site safe.
- The account selector is the only extension page that web pages may embed. It can only fetch selection details, complete or cancel a selection, and report layout. It cannot unlock or manage the vault. Unlocking happens in a separate extension-owned window that is not web accessible.
- Save suggestions are captured from a submitted login, belong to the original tab and document, are kept only in session storage, and expire after five minutes. They do not prove the site accepted the login. Saving needs a separate confirmation in the extension window, an explicit same-origin target and the vault revision the user reviewed.

**Biometrics (optional)**
- Unlock uses WebAuthn with user verification and the PRF extension; a key derived from the PRF output with HKDF-SHA-256 encrypts the data key. The service worker verifies challenge, origin, signature and a counter replay check itself. The PRF output is never sent to a web page or stored.
- WebAuthn may satisfy user verification with a PIN or security key rather than a biometric sensor. SecurePass requires verification, not a particular method.
- Disabling biometrics or changing the master password deletes the wrapper. Authenticators without PRF support cannot be used, and the master password still works.

**Breach check and clipboard**
- The Have I Been Pwned lookup runs only when requested. It sends the first five characters of the SHA-1 hash and asks for padded responses. A password absent from the results is not thereby strong or safe.
- Copied passwords are cleared after a timeout (30 seconds by default) only if the clipboard still holds the copied value. This is best effort and the timing is not exact.

**Backups, checkpoints and recovery**
- The last three local states are kept as checkpoints, encrypted like the vault, and shown only while unlocked. Older ones are pruned the next time the history is read or written, so export any older point you need before upgrading.
- Encrypted backups use their own password (at least 12 characters). Import is previewed first; the preview is bound to the file, the destination revision and the session, expires after five minutes, and contains no passwords or notes.
- A local restore turns synchronization off so the restored state is not published automatically. The replaced state is kept as a checkpoint.
- There is no server-side recovery. If you lose the master password (and any configured authenticator), the vault cannot be opened. A backup needs its own password.

**Chrome Sync (optional, off by default)**
- When enabled, SecurePass writes already encrypted vault copies to Chrome's extension sync storage as immutable, checksummed chunks. Google can see that the data exists, its size and when it changes, but not its contents.
- Remote copies are never applied automatically. The user restores or merges a chosen copy, and unexpected, incomplete or divergent remote history stops publishing instead of being resolved silently.

**Google Drive sync (disabled)**
- The Drive protocol is implemented but unreachable: its write gate in `src/sync/driveRuntime.js` is `false`, and the shipped manifest has no Google sign-in. It needs an independent protocol review before it can be enabled. See [docs/ROADMAP.md](docs/ROADMAP.md).

## Known limitations

**Runtime and memory**
- JavaScript cannot guarantee that strings or other runtime copies are physically erased. Locking revokes the session, zeroes the key bytes it holds and drops references, but that is not a secure-memory-erasure guarantee.
- A compromised browser process, operating system or extension update can read the data key while the vault is unlocked.
- The unlock attempt limit is stored in session storage, so restarting the browser resets it. An attacker holding a copy of the vault file is limited only by the cost of PBKDF2, not by this counter.

**Web pages**
- Login forms inside iframes or inside shadow roots of the page are not detected: the content script runs only in the top frame and does not look inside shadow roots.
- The password strength meter is a local heuristic and cannot judge human-chosen passwords reliably.

**Authenticators and platforms**
- Biometric unlock is tested only with Chromium's virtual authenticator. No Windows Hello, Touch ID or physical security key has been tested.
- Real websites and single sign-on flows, screen readers, keyboard-only use and operating-system clipboard behavior after sleep have not been tested.

**Copies that outlive a password change**
- Exported backups, archived Sync copies and remote versions keep the password they were made with. Changing the master password cannot re-encrypt them or revoke them.
- Checkpoints that cannot be decrypted with the current key must be unlocked with their old password, or deleted, before the master password can change.

**Deleting data**
- Device erasure and Clear Vault act on this device. Erasure does not delete copies in Chrome Sync, in exported files, or on other devices, and an all-device deletion is not implemented. Clear Vault removes the current entries, but checkpoints keep older contents until they expire or are removed explicitly.
- Logical deletion cannot guarantee physical erasure from browser or operating-system backups or storage media.

**Chrome Sync**
- Chrome Sync is a transport with small quotas set by Chrome, not a general backup service. A new version may fit alone but not next to the previous one, and compaction cannot guarantee room. A quota error leaves local data intact and the publication pending.
- Chunks left behind by an interrupted upload are not reclaimed automatically.
- Checksums detect damage but do not make delivery atomic or prove that another device received a version. An incomplete or divergent remote history can block further publishing until it is inspected.
- There is no distributed transaction across IndexedDB, `chrome.storage` and other devices. An interrupted local restore is finished the next time the extension reconciles it, with Sync kept off. An interrupted local erasure stays suspended until the user repeats it.
- Multi-device behavior has been tested only with an emulated transport, never with two real Google-signed-in profiles.

**Drive protocol (when it is enabled)**
- Not independently reviewed. Real Google authorization, quotas and error codes (401, 403, 404, 429, revoked access) have not been tested with real accounts, and several recovery and migration scenarios still lack a dedicated test. See [docs/VALIDATION.md](docs/VALIDATION.md).

## Upgrading

Make an encrypted backup before upgrading an existing installation. Unversioned vaults are migrated when you unlock them, and the original record is kept as a checkpoint.

## Reporting issues

**Bugs.** Open a normal GitHub issue.

**Vulnerabilities.** Do not open a public issue. Use **Report a vulnerability** in the repository's Security tab on GitHub, which creates a private report.

In either case, never include real vault exports, master passwords or backup passwords.
