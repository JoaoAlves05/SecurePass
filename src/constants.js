export const VAULT_KEY = 'securepassVault';
// A key of its own in the same object store, so that 0.3.x can still open the database.
export const HISTORY_KEY = 'accountHistory';
export const LAST_CHANGE_KEY = 'lastLargeChange';
export const META_KEY = 'securepassMeta';
export const SECUREPASS_DB_NAME = 'SecurePassDB';
export const BIOMETRIC_SESSION_PASSPHRASE_KEY = 'biometricSessionPassphrase';
export const PRF_EVAL_LABEL = 'securepass-master-key-v1';
export const ALARM_NAME = 'vaultAutoLock';

// Alarm name for the clipboard auto-clear feature.
// Centralised here to avoid magic strings scattered across files.
export const CLIPBOARD_ALARM_NAME = 'clearClipboard';

// IndexedDB schema constants — kept here so storage.js and constants stay in sync.
export const DB_VERSION = 1;
export const DB_STORE_NAME = 'vault';

// Toggle logging from a single place. Set to false to silence logs by default in releases.
export const LOG_ENABLED = false;
