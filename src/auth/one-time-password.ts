import { randomInt } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** 12 characters shown as XXXX-XXXX-XXXX; no 0/O/1/I/L so it can be read aloud. */
export function oneTimePassword(): string {
  const chars = Array.from(
    { length: 12 },
    () => ALPHABET[randomInt(ALPHABET.length)],
  );
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8)]
    .map((g) => g.join(''))
    .join('-');
}

/** The form a one-time password is stored and compared in: no dashes or spaces, upper case. */
export function normaliseOneTimePassword(input: string): string {
  return input.replace(/[\s-]/g, '').toUpperCase();
}
