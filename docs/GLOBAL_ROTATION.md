# Global key rotation and recovery

Implemented 2026-12-16. Internal services only; the production Drive write gate
remains closed and no public route calls them.

`src/sync/globalRotation.js` offers `rotate(password, newPassword, request)` and
`recover(kitCode, newPassword, request)`. Recovery also works while locked.

One IndexedDB transaction replaces: content root and epoch, master protection,
administrative key, this device's wrapped writer key, every local checkpoint,
encrypted previous-epoch keys, recovery material, signed authority, signed
content and the delivery queue entry. Any failure leaves the old password valid.
After it commits only the new password is valid, even if delivery is still
pending. The same operation ID then returns the committed result.

- A linked vault needs a complete Drive review less than two minutes old, with no
  fork or newer authority. Unread remote content stops the change unless the
  caller explicitly keeps it as a separate branch.
- Rotation keeps an active kit's printed code. Recovery consumes the kit.
- `retainDevices: false` removes every other device. Their local copy stays
  readable with the old password, but cannot adopt the new keys.
- Other enrolled devices adopt a received rotation with only the new password.
  Their unsent edits become a child of their own last signed revision.
- The ordinary password change refuses administered vaults.
- Biometric wrappers are bound to the old epoch and must be set up again.

Old exports and stolen copies remain readable with the old password or kit.
History holds 64 previous epochs; the following rotation is refused.

Queued content from an earlier authority is now delivered when current signed
content or administration names its exact digest. Unauthenticated old content
still waits for review.
