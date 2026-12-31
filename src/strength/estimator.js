// Estimates how many guesses an attacker needs. It is a model of common patterns, not a measurement,
// and it can overrate passwords a person made up.
import { zxcvbn, zxcvbnOptions } from '../../vendor/zxcvbn/core.js';
import { adjacencyGraphs, dictionary } from '../../vendor/zxcvbn/wordlists.js';
import { terms } from './terms.js';

// Longer input makes the matcher slow. A weak start with a strong ending is therefore underrated.
export const ANALYSED_LENGTH = 32;
// Lower limits, in log10 guesses, of Fair, Strong and Excellent.
const LEVELS = [8, 15, 18];
const RUN = /(.)\1{2,}/gu;

const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
// Folding accents keeps the first, best ranked, copy of each word.
const prepare = list => [...new Set(list.map(word => fold(String(word).toLowerCase())))];
zxcvbnOptions.setOptions({
  l33tMaxSubstitutions: 5,
  graphs: adjacencyGraphs,
  dictionary: Object.fromEntries(Object.entries({ ...dictionary, ptTerms: terms }).map(([name, list]) => [name, prepare(list)]))
});

const MESSAGES = {
  passwords: 'It contains a password that appears in leaked lists.',
  words: 'It contains common words. Several unrelated words chosen at random are much harder to guess.',
  names: 'It contains a name.',
  terms: 'It contains a place, club or expression that is guessed early.',
  l33t: 'Swapping letters for look-alikes, such as @ for a, adds very little.',
  reversed: 'Writing a word backwards adds very little.',
  spatial: 'It follows keys that are next to each other on the keyboard.',
  sequence: 'It contains a sequence such as abc or 123.',
  repeat: 'It repeats the same characters or words.',
  date: 'Dates and years are guessed early.'
};

function suggest(password, sequence, runs, verdict) {
  if (verdict === 'Excellent') return [];
  const found = new Set(runs ? ['repeat'] : []);
  for (const match of sequence) {
    if (match.pattern === 'dictionary') {
      const name = match.dictionaryName;
      found.add(name === 'passwords' ? 'passwords' : name === 'ptTerms' ? 'terms' : /Names/.test(name) ? 'names' : 'words');
      if (match.l33t) found.add('l33t');
      if (match.reversed) found.add('reversed');
    } else if (match.pattern === 'regex') found.add('date');
    else if (MESSAGES[match.pattern]) found.add(match.pattern);
  }
  const result = [...found].map(key => MESSAGES[key]).slice(0, 2);
  if (Array.from(password).length < 20) result.push('Make it longer: add unrelated words.');
  return result;
}

// The result never carries any part of the password.
export function estimate(password) {
  if (!password) return { guessesLog10: 0, verdict: 'Weak', suggestions: [], truncated: false };
  const characters = Array.from(password);
  const text = fold(characters.slice(0, ANALYSED_LENGTH).join(''));
  const full = zxcvbn(text);
  let log = full.guessesLog10;
  let { sequence } = full;
  // Each separate run counts as a new unknown pattern, so many short runs would look strong.
  const runs = (text.match(RUN) || []).length;
  if (runs) {
    const collapsed = zxcvbn(text.replace(RUN, '$1'));
    const other = collapsed.guessesLog10 + runs * Math.log10(3);
    if (other < log) { log = other; sequence = collapsed.sequence; }
  }
  const verdict = log < LEVELS[0] ? 'Weak' : log < LEVELS[1] ? 'Fair' : log < LEVELS[2] ? 'Strong' : 'Excellent';
  return { guessesLog10: log, verdict, suggestions: suggest(password, sequence, runs, verdict), truncated: characters.length > ANALYSED_LENGTH };
}
