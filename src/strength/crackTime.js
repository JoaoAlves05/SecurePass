// Turns an estimated number of guesses into a rough time to crack the password.
// The real speed depends on how a site stores passwords, which the extension cannot know. This assumes
// one million guesses per second, between a slow password hash (about 10^4) and a fast one (about 10^10).
const LOG_SPEED = 6;

const MINUTE = 60; const HOUR = 60 * MINUTE; const DAY = 24 * HOUR; const YEAR = 365 * DAY;
// Ranges, because the estimate is not precise enough for an exact figure.
const RANGES = [[1, 'less than a second'], [MINUTE, 'seconds'], [HOUR, 'minutes'], [DAY, 'hours'], [30 * DAY, 'days'], [YEAR, 'months'], [100 * YEAR, 'years'], [1000 * YEAR, 'centuries']];

export function crackTime(guessesLog10) {
  return (RANGES.find(([limit]) => guessesLog10 - LOG_SPEED < Math.log10(limit)) || [0, 'over 1,000 years'])[1];
}
