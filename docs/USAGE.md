# Using SecurePass

Details behind the features listed in the [README](../README.md).

## Master password

- At least 16 characters, with no required character types. Spaces and accents are accepted.
- A password found whole in a list of leaked passwords is refused. So is one made only of the name SecurePass, once or repeated, with nothing but digits, spaces and symbols around and inside it, even with "my" or "the" written directly before the name, or with `$` or `5` for s, `3` for e and `@` or `4` for a.
- A Weak or Fair one gets a warning, and you decide.

There is no server-side recovery. If you lose the master password (and any configured authenticator), the vault cannot be opened. A backup also needs the password that protects it.

## Password strength

The rating follows recommendations of [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html): length and a list of blocked passwords, without composition rules. SecurePass is not certified against that document and does not claim to conform to it.

| Rating | Estimated guesses |
|---|---|
| Weak | below 10^8 |
| Fair | 10^8 to 10^15 |
| Strong | 10^15 to 10^18 |
| Excellent | 10^18 or more |

The tester also shows an estimated time to crack the password. It assumes that a site leaked its database and that the attacker can try one million passwords per second. That is a middle value: a slow hash such as bcrypt or Argon2 allows far fewer, and a fast one allows billions. SecurePass cannot know how a site stores passwords, so the real time can be much longer or much shorter. Use a different password on each site.

The rating and the time come from a model of common patterns, in English and Portuguese, not from real cracking tests. Only the first 32 characters are analysed. It can overrate passwords that a person made up, so a Strong or Excellent rating is not a guarantee. Randomly generated passwords and several unrelated words chosen at random are safer choices. [SECURITY.md](../SECURITY.md) lists the limits.

## History

Open **Settings → Backups & recovery**. History has two groups:

- **Deleted accounts**, each with a **Restore** button.
- **Changed accounts**. Open one to see its current version and the earlier ones, with what changed and until when each was used. **Use this version** brings one back and leaves the other accounts as they are.

Old passwords and notes stay hidden until you press the show or copy button.

- The previous version is kept whenever an account is edited or deleted: from the popup, when saving from a website, by an import that replaces entries, by **Clear vault entries** and by restoring.
- Up to 5 earlier versions of each account, and 8 MiB in total. When full, old versions of existing accounts are dropped first and the last version of a deleted account goes last.
- History keeps old and deleted passwords until they are dropped. **Remove this account from History** deletes one account's versions; **Clear history** deletes all of it. **Delete local SecurePass data** removes everything.
- It stays on this device. Encrypted backups do not include it.

### Last large change

Before importing a backup that changes something, or before **Clear vault entries**, SecurePass keeps an encrypted copy of the vault. **Undo** brings the vault back to how it was. Accounts you created or changed after the operation are kept in History, and the confirmation says how many.

Only one copy is kept: the next large change replaces it. It lasts 30 days. Ordinary edits do not use it. Undo asks for the master password or biometrics if you last confirmed your identity more than five minutes ago.

## Moving to another computer

Export an encrypted backup, copy the file, and import it there. Nothing stays in step afterwards: each installation has its own vault. Backups hold credentials only, not preferences, History or the biometric setup.

If an account in the backup differs from the one in your vault, the import asks what to do:

- **Keep both versions** leaves two entries for that account.
- **Keep current entries** ignores the one in the backup.
- **Replace matching entries** uses the one in the backup and keeps yours in History.

## Upgrading from 0.3.0

Export an encrypted backup first. The vault and backup formats are unchanged, and History starts empty.

- Saved versions can no longer be exported, and recovery files exported by 0.3.0 can no longer be imported. To keep what such a file holds, restore it with 0.3.0 and export an encrypted backup before upgrading.
- Going back to 0.3.0 leaves History unused: changes made there are not recorded, and changing the master password there leaves History unreadable until you clear it.

## Upgrading from 0.2.0

Export an encrypted backup first. This version opens vault format 2 only and no longer has Google Drive or Chrome Sync. Other formats are refused and left untouched. Removing the extension from Chrome deletes its vault, so import the backup and check your entries before removing an old installation.
