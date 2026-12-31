# Compatibility fixtures

Frozen vaults, backups and recovery files written by SecurePass at commit `cb34d3c`, before the removal of Google Drive and Chrome Sync. The v2 vaults, checkpoints and backups must keep being read. The unversioned and v3 vaults, and the recovery file with Sync copies, are kept to prove they are refused without being changed. **Do not regenerate them**: a test that fails here means the new code no longer handles existing data as intended.

All contents are fictional. Passwords used by the tests:

| Use | Password |
|---|---|
| Master password | `Fictional compat master 123!` |
| Previous master password (older checkpoint, archived Sync copy) | `Fictional compat previous 123!` |
| Backup password | `Fictional compat backup 123!` |

`legacy-vault.json` is the unversioned layout. The current code no longer writes it, so it was produced with the `encryptData` layout of commit `078ceae`. `v2-plain-payload.json` is a v2 record whose encrypted payload is the older `{ entries }` object.
