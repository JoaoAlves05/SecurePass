# Vault payload

The plaintext inside a format 2 vault record (`src/vault/payload.js`):

```
{ kind: 'securepass-vault-state', version: 1, entries, tombstones, provenance }
```

A format 2 record whose plaintext is the older `{ entries }` object is still read. Reading never writes; the next change stores the payload above.

## Limits

| Limit | Value |
|---|---|
| Entries | 5,000 |
| Serialized payload, history included | 3 MiB (`MAX_VAULT_BYTES`) |
| Each history list | 20,000 items (`MAX_HISTORY_ITEMS`) |

Exceeding a limit aborts before anything is written. Nothing is truncated or discarded to make room. Unknown fields, unsupported versions, repeated identities and invalid dates are rejected.

## Tombstones

Deleting an entry leaves a tombstone `{ id, revision }` naming the revision that deleted it. An ID cannot be both live and deleted, and an ordinary change cannot reuse a deleted ID.

An explicit restore (History or reviewed backup import) may bring the entry back. It removes the tombstone and adds `{ id, deletedIn, restoredIn }` to `provenance`. A later deletion leaves a new tombstone and keeps that record.

`provenance` may also hold `{ id, originalId, revisions }` records of conflict copies made by earlier versions. They are validated and preserved; this version creates none.

## Deletion history across operations

This is the history inside the payload. The account history that the History screen shows is a separate local record, described in [ARCHITECTURE.md](../ARCHITECTURE.md#account-history); it is not part of the payload or of backups.

- Changing the master password keeps the history of the current state and of the copy kept for the last large change.
- Undoing the last large change brings back that copy's deletion history with it.
- Restoring or importing into an existing vault keeps that vault's history.
- Restoring where no vault exists keeps the history of the restored snapshot.
- Encrypted backups hold entries only, so they carry no tombstones.
