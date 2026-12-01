import {
  normaliseOneTimePassword,
  oneTimePassword,
} from './one-time-password.js';

describe('one-time password', () => {
  it('is 12 readable characters in groups of four', () => {
    for (let i = 0; i < 200; i++) {
      expect(oneTimePassword()).toMatch(
        /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/,
      );
    }
  });

  it('normalises dashes, spaces and case', () => {
    expect(normaliseOneTimePassword('tq7m-4kr9 w2xp')).toBe('TQ7M4KR9W2XP');
  });
});
