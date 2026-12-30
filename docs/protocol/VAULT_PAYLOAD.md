# Versioned vault payload

Implemented 2026-11-08. The existing v2 envelope, PBKDF2, AES-GCM and AAD are unchanged. The new plaintext is
`{kind:'securepass-vault-state',version:1,entries,tombstones,provenance}`
(`src/vault/payload.js`).

Old `{entries}` records stay readable, and reading never writes. Any create or
mutation writes the new payload. The importer used by earlier clients rejects the
new kind, which prevents a silent rewrite that would drop the new metadata. Do not
use an earlier client to edit a vault that has already migrated.

## Tombstones

Each tombstone is `{id,revision}` and names the revision that deleted the entry.
Live and deleted IDs cannot coexist. Repeated IDs, unknown fields, unsupported
versions and incomplete dates or identities are rejected. Entries keep their
previous limits. The serialized UTF-8 total, metadata included, is limited to
3 MiB (`MAX_VAULT_BYTES`), and each history list to 20,000 items. Exceeding either
limit aborts before the commit; nothing is truncated or garbage-collected
implicitly.

`encryptEntries` decrypts and authenticates the previous state and compares IDs.
Deleting leaves a tombstone, and edits preserve existing ones. Re-introducing a
deleted ID in a normal mutation is rejected. Local recovery, checkpoint restore,
restore-copy selection and a reviewed import can restore an entry explicitly: they
remove the active tombstone and append `{id,deletedIn,restoredIn}`. A later
deletion leaves a new tombstone and keeps the earlier provenance. The legacy merge
is not allowed to resurrect deleted IDs.

## Conflict copies and provenance

Conflict copies use `{id,originalId,revisions:[local,remote]}` with two distinct,
ordered revisions. Provenance is kept apart from the notes and is preserved across
mutations and key rotation.

## Rotation, checkpoints and import

Master-password rotation preserves the history of the active state and of every
checkpoint inside the existing transaction. Unlocking an older checkpoint also
keeps its metadata when it re-protects it with the current key. A restore without
a destination keeps the history of the encrypted snapshot, and importing into an
existing vault keeps the destination's history. Portable entry backups are not
causality checkpoints.

## Merge

Tombstones and provenance never appear in clear-text envelope or queue fields. The
signed wrapper covers the complete ciphertext. The three-way planner requires an
explicit decision when a concurrent edit meets a tombstone and the base does not
show an observed restore. The internal commit service combines the history of the
three snapshots, keeps tombstones known in the base even if the heads omit them,
preserves copies and records restores. Tombstoned IDs stay reserved against
collisions with generated copies. No new handlers, permissions or production Drive
writes are added.

## Evidence

Seven regressions in `tests/tombstones.test.js` cover rollback on capacity,
migration, context tampering, a delete/restore/delete cycle and history rotation.
The Chromium scenarios check the tombstone inside the signed delete packet, the
IndexedDB commit and rollback, and checkpoint review and restore. See
[VALIDATION.md](../VALIDATION.md).

## Limits

Local persistence does not by itself provide convergence, retention based on
acknowledgements, distributed checkpoints, a full lifecycle or an independent
security review.
