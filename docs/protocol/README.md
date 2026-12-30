# Google Drive sync protocol

Design records for a multi-device sync protocol that stores signed, encrypted vault versions in Google Drive's per-app data folder.

> **Status: disabled.** The protocol is implemented and tested against emulated transports, but it is not reachable by users. The production write gate `reviewedForProduction` in `src/sync/driveRuntime.js` returns `false`, and the shipped manifest has no Google sign-in. It stays that way until an independent protocol review and tests with real Google accounts are done. See the [roadmap](../ROADMAP.md) and [what is not validated](../VALIDATION.md#what-is-not-validated-yet).

The documents were written as the work progressed, each with the date of its increment. When two overlap, the later and the code in `src/sync/` win. The vault's optional Chrome Sync is a separate, older mechanism: see [CHROME_SYNC_SETUP.md](../CHROME_SYNC_SETUP.md).

## Suggested reading order

| Document | What it covers |
|---|---|
| [DRIVE_LIFECYCLE.md](../DRIVE_LIFECYCLE.md) | The user-visible lifecycle: migrate a vault, create the first remote copy, connect a new device with a security-code check, resolve forks, retention. Start here. |
| [SIGNED_PROTOCOL.md](../SIGNED_PROTOCOL.md) | The first signed design: administrative authorization chain, signed revisions, trusted checkpoints, key protection, and the review gate. |
| [PROTOCOL_V2_REVIEW.md](PROTOCOL_V2_REVIEW.md) | The engineering contract for the next format: rotation, recovery and concurrent administration decisions. |
| [PROTOCOL_V2_FOUNDATIONS.md](PROTOCOL_V2_FOUNDATIONS.md) | Vault-v3 and protocol-v2 building blocks: per-object HKDF, administrative graph, recursively bound content ancestry. |
| [PROTOCOL_V2_TRANSACTIONS.md](PROTOCOL_V2_TRANSACTIONS.md) | Local atomic transactions for a vault-v3: signing, anchoring and self-revocation. |
| [VAULT_PAYLOAD.md](VAULT_PAYLOAD.md) | The encrypted payload: entries, deletion tombstones and restore provenance. |

## Components

| Document | What it covers |
|---|---|
| [DRIVE_TRANSPORT.md](DRIVE_TRANSPORT.md) | Bounded listing and download, account binding, immutable publication, resumable uploads. |
| [DEVICE_ADMINISTRATION.md](DEVICE_ADMINISTRATION.md) | Master-authenticated bootstrap, device enrollment and revocation. |
| [ADMINISTRATIVE_DELIVERY.md](ADMINISTRATIVE_DELIVERY.md) | Delivering administrative changes before content (v1 wire format). |
| [ADMINISTRATIVE_V2_DELIVERY.md](ADMINISTRATIVE_V2_DELIVERY.md) | The v2 wire format and delivery with verified resume. |
| [AUTHORITY_ADOPTION.md](AUTHORITY_ADOPTION.md) | Discovering and adopting authority received from another device. |
| [RECOVERY_KEY_MATERIAL.md](RECOVERY_KEY_MATERIAL.md) | Recovery-key candidates and protection of historical keys. |
| [RECOVERY_KIT_ACTIVATION.md](RECOVERY_KIT_ACTIVATION.md) | The controller that enrolls a printed recovery kit. |
| [GLOBAL_ROTATION.md](../GLOBAL_ROTATION.md) | Replacing the content epoch and administrative key by master or kit proof. |
