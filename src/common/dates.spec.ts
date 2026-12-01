import { addDays, daysBetween, isIsoDate, periodEnd, today } from './dates.js';

describe('periodEnd', () => {
  it.each([
    ['2026-12-01', 1, 'month', '2026-12-31'],
    ['2026-01-31', 1, 'month', '2026-02-28'],
    ['2028-01-31', 1, 'month', '2028-02-29'],
    ['2026-01-30', 1, 'month', '2026-02-28'],
    ['2026-01-15', 1, 'month', '2026-02-14'],
    ['2026-11-15', 3, 'month', '2027-02-14'],
    ['2026-12-01', 12, 'month', '2027-11-30'],
    ['2026-12-01', 1, 'week', '2026-12-07'],
    ['2026-12-01', 30, 'day', '2026-12-30'],
    ['2026-03-28', 1, 'day', '2026-03-28'],
  ] as const)('%s + %i %s ends %s', (start, value, unit, expected) => {
    expect(periodEnd(start, value, unit)).toBe(expected);
  });
});

describe('date helpers', () => {
  it('counts days across a year boundary', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(addDays('2027-01-02', -3)).toBe('2026-12-30');
  });

  it('reads today in the gym timezone', () => {
    expect(today('Africa/Lagos', new Date('2026-12-01T23:30:00Z'))).toBe(
      '2026-12-02',
    );
    expect(today('UTC', new Date('2026-12-01T23:30:00Z'))).toBe('2026-12-01');
  });

  it('validates ISO dates', () => {
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('2026-2-3')).toBe(false);
  });
});
