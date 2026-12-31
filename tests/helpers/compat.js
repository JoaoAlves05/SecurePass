import { readFile } from 'node:fs/promises';
export const MASTER = 'Fictional compat master 123!';
export const PREVIOUS = 'Fictional compat previous 123!';
export const BACKUP = 'Fictional compat backup 123!';
export const NEXT = 'Fictional compat rotated 456!';
export const fixture = async name => JSON.parse(await readFile(new URL(`../fixtures/compat/${name}`, import.meta.url), 'utf8'));
