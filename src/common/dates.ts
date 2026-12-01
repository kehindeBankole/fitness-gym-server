export type IsoDate = string;
export type DurationUnit = 'day' | 'week' | 'month';

const DAY_MS = 86_400_000;

function parse(date: IsoDate): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function format(date: Date): IsoDate {
  return date.toISOString().slice(0, 10);
}

export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && format(parse(value)) === value;
}

export function today(timeZone: string, now: Date = new Date()): IsoDate {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return format(new Date(parse(date).getTime() + days * DAY_MS));
}

export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((parse(to).getTime() - parse(from).getTime()) / DAY_MS);
}

// 31 Jan + 1 month starts the next period on 1 Mar, so the member keeps all of February.
function nextPeriodStart(
  start: IsoDate,
  value: number,
  unit: DurationUnit,
): IsoDate {
  if (unit === 'day') return addDays(start, value);
  if (unit === 'week') return addDays(start, value * 7);
  const s = parse(start);
  const targetMonth = s.getUTCMonth() + value;
  const daysInTarget = new Date(
    Date.UTC(s.getUTCFullYear(), targetMonth + 1, 0),
  ).getUTCDate();
  if (s.getUTCDate() > daysInTarget) {
    return format(new Date(Date.UTC(s.getUTCFullYear(), targetMonth + 1, 1)));
  }
  return format(
    new Date(Date.UTC(s.getUTCFullYear(), targetMonth, s.getUTCDate())),
  );
}

export function periodEnd(
  start: IsoDate,
  value: number,
  unit: DurationUnit,
): IsoDate {
  return addDays(nextPeriodStart(start, value, unit), -1);
}
