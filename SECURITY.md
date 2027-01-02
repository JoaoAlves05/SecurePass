# Security model

SecurePass is a personal project. It has automated tests but **no independent security audit**, and it has not been tested on physical authenticators or on a matrix of operating systems. Do not rely on it for credentials you cannot afford to lose or expose.

This document says what the extension protects, how, and where it stops. The design itself is described in [ARCHITECTURE.md](ARCHITECTURE.md).

## What SecurePass protects

Stored credentials are encrypted at rest with the Web Crypto API (AES-256-GCM under a random data key that is wrapped by a key derived from the master password with PBKDF2-SHA-256, 600,000 iterations). The master password is never stored.

It does **not** protect an already unlocked browser from a compromised operating system, a malicious browser extension or extension update, or a person who is allowed to use your unlocked extension pages.

## Guarantees and how they are enforced

**Master password and vault**
- The master password is requested only on `chrome-extension://` pages, never in a web page. New master passwords must have at least 16 characters, with no composition rules; older shorter ones still unlock. A new one is refused when the whole password is in the list of leaked passwords, or when it is made only of the name SecurePass. That rule ignores letter case; accepts the name once or repeated, with "my" or "the" written directly before it (`mysecurepass`, not `my-securepass`), with `$` or `5` for s, `3` for e and `@` or `4` for a; and allows only digits, spaces and symbols around the name and between "secure" and "pass". Any other letter, as in `SecurePassword2026`, means the rule does not apply. Unlocking and backup passwords are never checked against these rules.
- The vault record binds its identity, key epoch, revision and parents as authenticated data, so tampering or moving a ciphertext is detected. Only vault format 2 is opened. A record in any other format, including one written by a newer version, is not opened, repaired or overwritten.
- Five wrong unlock attempts pause unlocking for 30 seconds.
- While unlocked, the data key is held in restricted `chrome.storage.session`, which is cleared when the browser restarts. The vault locks on the auto-lock deadline (15 minutes by default), when the operating system locks, when the last browser window closes, or on request. Locking revokes the session before any asynchronous work finishes.
- Changing the master password generates a new data key and re-encrypts History and the copy kept for the last large change in one transaction. If either cannot be read, or there is no room, the password does not change. It also deletes the local biometric setup.

**Network**
- The vault leaves the device only in files you export. The extension's code makes one kind of request, the breach lookup described below.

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

**History**
- The previous version of every edited or deleted account is kept in one record, encrypted with AES-256-GCM under the vault's data key and bound to the vault ID and key epoch. It holds old and deleted passwords and notes, up to 5 versions of an account and 8 MiB in total.
- It is written in the same transaction as the change. A change is never refused because of it: if the previous version cannot be kept, the change is saved and you are told. In the extreme case of a full disk, History and the copy kept for the last large change are deleted to make room, and you are told that too.
- The list of History holds websites, usernames, names of changed fields and dates, never passwords or notes. Only the popup and management page can read it or restore from it; content scripts, the confirmation window and the account selector cannot.
- **Clear history** asks for the master password and deletes History and the copy kept for the last large change, including ones that cannot be read. One account can be removed from History on its own, after a confirmation. History is not part of backups.
- An old password or note is sent to the page only when you press show or copy for it. It is hidden again after 15 seconds, when the window loses focus, when you leave the screen and when the vault locks.

**Last large change**
- Before an import or **Clear vault entries**, the whole previous vault is kept, encrypted like the vault, for up to 30 days. It is deleted the first time the vault is opened after that, so a vault that is not opened keeps it longer.
- **Remove this account from History** does not delete the account from this copy. The confirmation says so, and says that Clear history does.
- Undo requires the master password or biometrics within the last five minutes. It is refused, changing nothing, if the later changes cannot be kept in History.

**Backups and recovery**
- Encrypted backups use their own password (at least 12 characters). Import is previewed first; the preview is bound to the file, the destination revision and the session, expires after five minutes, and contains no passwords or notes.
- There is no server-side recovery. If you lose the master password (and any configured authenticator), the vault cannot be opened. A backup needs its own password.

## Known limitations

**Runtime and memory**
- JavaScript cannot guarantee that strings or other runtime copies are physically erased. Locking revokes the session, zeroes the key bytes it holds and drops references, but that is not a secure-memory-erasure guarantee.
- A compromised browser process, operating system or extension update can read the data key while the vault is unlocked.
- The unlock attempt limit is stored in session storage, so restarting the browser resets it. An attacker holding a copy of the vault file is limited only by the cost of PBKDF2, not by this counter.

**Web pages**
- Login forms inside iframes or inside shadow roots of the page are not detected: the content script runs only in the top frame and does not look inside shadow roots.
- The password strength rating and the time to crack shown with it are estimates, not measurements. The time assumes one million guesses per second; a site that stores passwords badly allows far more. The rating can overrate passwords that a person made up: names, dates and words joined in ways the model does not know may be rated Strong or Excellent.
- Only the first 32 characters are analysed, so a weak beginning with a strong ending is underrated.
- The word lists cover English and Portuguese. Words from other languages are treated as random characters and overrated.
- The list of leaked passwords used to refuse a master password has only 22 entries of 16 characters or more. It stops very obvious choices and is not a breach check.
- The Weak and Fair warning is advice. If the estimator fails or takes too long, a master password is created without it; the refusals above still apply.
- The meter and the master password rules follow recommendations of NIST SP 800-63B-4. SecurePass is not certified and does not claim to conform to it.
- A master password is used as typed, without Unicode normalization (NIST recommends NFC), so that existing vaults keep opening. A password with accented characters typed on a system that composes them differently may not unlock the vault.

**Authenticators and platforms**
- Biometric unlock is tested only with Chromium's virtual authenticator. No Windows Hello, Touch ID or physical security key has been tested.
- Real websites and single sign-on flows, screen readers, keyboard-only use and operating-system clipboard behavior after sleep have not been tested.

**No synchronization**
- There is no sync. Two computers hold two separate vaults, and a change on one reaches the other only through an export and an import.
- Importing an old backup or undoing a large change can bring back accounts you deleted afterwards. On import, a deleted account with no current entry for the same site and username is added back under every policy, and the preview counts it as new.

**Copies that outlive a password change**
- Exported backups, and recovery files exported by earlier versions, keep the password they were made with. Changing the master password cannot re-encrypt or revoke them.
- A History or last-large-change record that cannot be read blocks a master password change until Clear history removes it.

**Files and clipboard**
- Import also accepts unencrypted backup files, which anyone who obtains them can read.
- A copied password is on the system clipboard. Clipboard history or cloud clipboard features of the operating system may keep or send a copy that SecurePass cannot clear.

**Deleting data**
- Device erasure and Clear Vault act on this installation. They do not delete exported files. Clear Vault removes the current entries, but History and the copy kept for the last large change keep them until you use Clear history or delete local data.
- Logical deletion cannot guarantee physical erasure from browser or operating-system backups or storage media.
- Deleting one account does not delete it from History; Remove this account from History does, but not from the last large change.
- Someone who can use your unlocked extension pages can see, copy and restore old versions without the master password.
- An interrupted setup from a backup is finished the next time the extension starts. An interrupted erasure stays pending until you repeat it.

## Upgrading

Make an encrypted backup before upgrading. Version 0.5.0 deletes the checkpoints of earlier versions the first time the vault opens, without copying them into History. Going back to 0.4.0 afterwards, it ignores the copy kept for the last large change; a master password change made there leaves that copy unreadable, and History has to be cleared on 0.5.0 before the password can change again. Version 0.4.0 no longer exports saved versions or imports recovery files. 0.3.0 ignores History, and a master password change made there leaves it unreadable until it is cleared. Versions before 0.3.0 could also open unversioned and version 3 vaults; 0.3.0 refuses them and leaves them as stored. It neither reads nor deletes encrypted copies that an earlier version put in Chrome Sync.

## Reporting issues

**Bugs.** Open a normal GitHub issue.

**Vulnerabilities.** Do not open a public issue. Use **Report a vulnerability** in the repository's Security tab on GitHub, which creates a private report.

In either case, never include real vault exports, master passwords or backup passwords.
