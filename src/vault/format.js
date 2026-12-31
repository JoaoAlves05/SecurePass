// Only vault format 2 is opened or written. Anything else is left exactly as it is stored.
export const NEWER_FORMAT = 'This vault was saved by a newer version of SecurePass. Update the extension to open it. Nothing was changed.';
export const UNSUPPORTED_FORMAT = 'This data is not in a format SecurePass opens. Nothing was changed.';

export function formatProblem(record) {
  if (record?.kind === 'securepass-vault' && record.version === 2) return null;
  return record?.kind === 'securepass-vault' && Number.isInteger(record.version) && record.version > 3 ? NEWER_FORMAT : UNSUPPORTED_FORMAT;
}

// A readable vault of another format, as opposed to damaged data.
export const isOtherFormat = record => Boolean(record) && typeof record === 'object' &&
  (record.kind === 'securepass-vault' && Number.isInteger(record.version) && record.version !== 2 || record.version === undefined && typeof record.ciphertext === 'string');
