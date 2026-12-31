import { masterRefusal } from './blocklist.js';
import { assessStrength } from './client.js';

// For dialog handlers: a warning is shown as an error that leaves the typed values in place.
export async function requireAccepted(gate, password) {
  const warning = await gate.check(password);
  if (warning) throw Object.assign(new Error(warning), { keepInputs: true });
}

// Warns once before a Weak or Fair master password is used. It remembers only that it warned,
// never the password, so the owner of the field calls reset() whenever the value is edited.
export function createWeakGate(assess = assessStrength) {
  let warned = false;
  let version = 0;
  return {
    reset() { warned = false; version++; },
    // Resolves to the warning to show, or null to carry on.
    async check(password) {
      if (warned || [...password].length < 16 || masterRefusal(password)) return null;
      const checked = version;
      const result = await assess(password);
      if (checked !== version) return 'The password changed while it was being checked. Submit it again.';
      if (!result || !['Weak', 'Fair'].includes(result.verdict)) return null;
      warned = true;
      return `This master password is rated ${result.verdict}, so it may be guessed. Choose a longer one, or submit again to use it anyway.`;
    }
  };
}
