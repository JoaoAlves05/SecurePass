# Roadmap

What is left to do. SecurePass is a local extension; moving a vault between computers stays an explicit export and import.

## Before trusting it with data that matters

1. An independent security review.
2. Tests on physical authenticators (PRF): Windows Hello, Touch ID and a security key.
3. Checks on real sites and single sign-on, with a screen reader and keyboard only, and of the clipboard after sleep.

## Missing test scenarios

- A failure injected into every phase of a master password change.
- A worker restart at every persistence boundary.
- All size limits exercised together, and a full disk.
- Lock or auto-lock during every password, export and biometric operation.
- Two management tabs running operations at once.

## Known product gaps

- Login forms in iframes and shadow roots are not detected.
- The strength estimate can overrate made-up passwords, analyses only the first 32 characters and knows only English and Portuguese words.
- An import preview does not say that an account was deleted before and would return.
