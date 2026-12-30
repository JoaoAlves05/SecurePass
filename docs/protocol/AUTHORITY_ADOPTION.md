# Received authority discovery and adoption

Implemented 2026-12-16 for protocol-v2 authority. Internal modules only: no
message route or UI calls them, and the production Drive write gate stays false.

## Discovery (`src/sync/authorityDiscovery.js`)

Read-only and bound to one account, vault and connection generation. It lists the
whole app folder, reads every administrative packet of the vault, verifies each
against an independently supplied root fingerprint, then lists again. Any unread,
altered, untrusted or changed file fails the whole discovery; an incomplete
read is never reported as absence. Limits: 512 packets and 64 MiB in total.

Heads already acknowledged on the same account must still exist remotely. Remote
and local states are joined and verified as one graph:

| Relation | Meaning |
|---|---|
| `absent` | Complete listing, no administration for this vault, none expected |
| `received` | No local authority was supplied; verified only against the given root |
| `current` | Same head |
| `local-ahead` | Local states still await delivery |
| `remote-ahead` | Remote head descends from the local head |
| `fork` | More than one head; none is chosen |

Packet heads are never promoted to trusted checkpoints. Listing cannot prove the
provider returned its latest data, so `current` is not proof of freshness.

## Adoption (`src/sync/authorityAdoption.js`)

`review()` performs all file reads outside the vault lock and returns an opaque,
two-minute token. `adopt(passphrase, token)` accepts only `remote-ahead`. Under
the vault lock it rechecks local authority and binding, authenticates the master,
opens the received admin key and root wrapper, and compares the root with the
active key. A single transaction then writes authority, admin material and,
when this device is still authorized, a same-content signed child under the new
authority, so normal editing can continue.

The previous record goes to the local checkpoints. Signed history and all queued
operations are retained; authenticated older content can still be delivered.
If this device was revoked, only its writer is removed and content publication
is suspended. Local contents stay readable.

Received key rotation and recovery use the separate path in
[GLOBAL_ROTATION.md](../GLOBAL_ROTATION.md).

## Not covered

- Forks are reported, not resolved.
- A new profile can discover authority but cannot yet adopt a vault from it.
- One invalid administrative file blocks discovery until it is reviewed; there is
  no cleanup or quarantine.
- Nothing runs discovery automatically, including before delivery.
- Real Google transport and independent protocol review remain open.
