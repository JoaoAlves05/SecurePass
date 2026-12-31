const COMMON = /password|passw[0o]rd|12345|qwerty|letmein|welcome|admin|summer|winter|spring|autumn|football|iloveyou/i;
const LOOKALIKES = { '@': 'a', '$': 's', 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' };
// Only between letters, so years, separators and leading symbols keep their meaning.
const undoSubstitutions = text => text.replace(/(?<=\p{L})[@$013457]+(?=\p{L})/gu, run => Array.from(run, char => LOOKALIKES[char]).join(''));
// A word is at least four letters written the way people write one: lower, Capitalised or UPPER.
const WORDS = /\p{Lu}\p{Ll}{3,}|\p{Ll}{4,}|\p{Lu}{4,}/gu;
const WORD_SHAPE = /^[^\p{L}]*(?:(?:\p{Lu}\p{Ll}{3,}|\p{Ll}{4,}|\p{Lu}{4,})[^\p{L}]*){1,3}$/u;

function predictableShape(password, plain) {
  const words = (plain.match(WORDS) || []).map(word => word.toLowerCase());
  if (new Set(words).size < words.length || /^(\p{L}{4,}?)\1+$/iu.test(plain)) return true;
  if (words.some(word => word.length >= 5) && /(?:19|20)\d{2}/.test(password)) return true;
  // Words followed or separated by digits and symbols. The length limit bounds the matching work.
  if (password.length > 64) return false;
  // Lowercase and digits alone count only as words ending in a number; digits scattered among letters look random.
  if (!/[\p{Lu}\p{P}\p{S}]/u.test(password)) return /^(?:\p{Ll}{4,}){1,3}\d+$/u.test(password);
  const shaped = /[\p{Lu}@$]/u.test(password) ? plain : password;
  return /[^\p{L}]/u.test(password) && WORD_SHAPE.test(shaped);
}

export function evaluatePassword(password) {
  let charset = 0;
  if (/[a-z]/.test(password)) charset += 26;
  if (/[A-Z]/.test(password)) charset += 26;
  if (/\d/.test(password)) charset += 10;
  if (/[^a-zA-Z0-9]/u.test(password)) charset += 32;
  const entropy = password.length ? Math.round([...password].length * Math.log2(Math.max(charset, 1))) : 0;
  const runs = Array.from(password.matchAll(/(.{1,4})\1{2,}/gu), match => match[0].length);
  // Long random text often holds three equal characters by chance. There it takes a long run, or runs covering a quarter of it.
  const covered = runs.reduce((total, length) => total + length, 0);
  const repeated = runs.length > 0 && (password.length < 23 || runs.some(length => length >= 5) || covered > password.length / 4);
  const sequential = /abcd|1234|4321|qwer|asdf/i.test(password);
  const plain = undoSubstitutions(password);
  const common = COMMON.test(password) || COMMON.test(plain) || repeated || sequential;
  const predictable = predictableShape(password, plain);
  const unique = new Set([...password]).size;
  let score = Math.min(0.95, password.length / 28) * Math.min(1, unique / 10);
  if (common) score = Math.min(score, 0.2);
  if (predictable) score = Math.min(score, 0.55);
  if (password.length < 12) score = Math.min(score, 0.35);
  const suggestions = [];
  if (password.length < 14) suggestions.push('Use a longer password or several randomly chosen words.');
  if (common || predictable) suggestions.push('Avoid common words, sequences and repeated patterns.');
  if (predictable) suggestions.push('Years, repeated words and word-number-symbol shapes are easy to guess.');
  if (unique < 6 && password.length) suggestions.push('Use more variation or generate a random password.');
  suggestions.push('Use a unique password for every account. This rating is only a heuristic.');
  return { score, verdict: score >= 0.8 ? 'Excellent' : score >= 0.6 ? 'Strong' : score >= 0.4 ? 'Fair' : 'Weak', entropy, suggestions, crackTime: 'Not estimated for human passwords' };
}
