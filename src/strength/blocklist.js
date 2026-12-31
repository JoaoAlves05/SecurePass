import { longCommonPasswords } from '../../vendor/zxcvbn/long-common-passwords.js';

const COMMON = new Set(longCommonPasswords);
// The service name, possibly disguised or repeated, with nothing but digits and symbols around it.
const SERVICE = /^[^\p{L}]*(?:(?:my|the)?[s$5][e3]cur[e3][^\p{L}]*p[a@4][s$5]{2}[^\p{L}]*)+$/u;

// The whole value is compared, never a part of it, so a phrase that mentions the service passes.
export function masterRefusal(password) {
  const value = password.toLowerCase();
  if (COMMON.has(value)) return 'This master password appears in lists of leaked passwords. Choose a different one.';
  if (SERVICE.test(value)) return 'This master password is built from the name SecurePass. Choose a different one.';
  return null;
}
