# Password strength data

Generated files. Do not edit them: change `scripts/vendor/build.mjs` and run, from `scripts/vendor/`,
`npm ci --ignore-scripts && npm run build`. `SHA256SUMS` records the expected result.

- `core.js`: the zxcvbn-ts matcher (MIT).
- `wordlists.js`: keyboard layouts and word lists, each under the licence of its source.
- `long-common-passwords.js`: the entries a new master password is compared against.

Versions, sources and licences are in `THIRD_PARTY_NOTICES.md` at the repository root.
