# Security model

SecurePass encrypts stored credentials with the native Web Crypto API. It does not protect an unlocked browser against a compromised extension process, a compromised operating system or a malicious extension update. No independent audit has been done.

## Design

- **Vault encryption.** A random 256-bit data key encrypts the credentials with AES-256-GCM. A key derived from the master password with PBKDF2-SHA-256 (600,000 iterations, random salt) wraps the data key. Vault identity, key epoch and revision are bound as authenticated data.
- **Master password.** It is never stored and is entered only on `chrome-extension://` pages, never in a website or in the inline tools.
- **Session.** While unlocked, the data key and deadline sit in restricted `storage.session`. Locking increments a generation counter first, which revokes in-flight operations. JavaScript cannot guarantee physical erasure of memory, so this is revocation, not secure erasure.
- **Message boundary.** The background worker authorizes every message by caller context (management, authentication, selector, content). Content scripts cannot list the vault, unlock it, mutate it or complete biometric ceremonies.
- **Autofill.** It is an explicit disclosure to the exact origin (protocol, host and port) chosen by the user. Requests are bound to tab, document and field, expire after two minutes and are consumed once. The form is never submitted. A malicious destination site can still read what is filled into it.
- **Save suggestions.** They are transient, expire after five minutes and are not evidence that the site accepted the login.
- **WebAuthn/PRF.** Registration requires the master password. The background verifies the assertion (signature, challenge, origin, RP ID hash, user verification, counter) and the PRF output wraps the data key. Rotating the master password removes the wrapper.
- **Have I Been Pwned.** It is optional. Only five hash characters leave the extension.
- **Clipboard.** Cleanup erases only content that still matches the last copy made by SecurePass. Timing depends on the browser and OS and is best effort.

## Backups and recovery

Make an encrypted backup before upgrading. Backups are encrypted with their own password (at least 12 characters), and restoring an old backup needs the password it was made with. The extension keeps the last three local content states (checkpoints). Changing the master password re-encrypts the vault and the retained checkpoints in one transaction. Exported files keep their original password.

Logical deletion cannot guarantee physical erasure from browser or OS backups. Never send real exports or passwords in bug reports.

## Known limits

- There is no sync: the vault exists only on this device. Keep encrypted backups elsewhere.
- Tests use fictional data and a virtual PRF authenticator. They don't cover physical authenticators (Windows Hello, Touch ID, security keys) or OS clipboard behavior after sleep.
