/**
 * Puzzle numbering. Puzzle #1 is Monday 23 Nov 2026 (UTC). A new puzzle starts
 * at 00:00 UTC every day, for every subreddit.
 */

export const DAY_MS = 86_400_000;
export const EPOCH_UTC_MS = Date.UTC(2026, 10, 23);

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAYS_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** Puzzle number for a moment in time (1 = 23 Nov 2026). */
export const dayNumberAt = (ms: number): number => Math.floor((ms - EPOCH_UTC_MS) / DAY_MS) + 1;

/** 00:00 UTC on the puzzle's date, in ms since the Unix epoch. */
export const dayStartMs = (day: number): number => EPOCH_UTC_MS + (day - 1) * DAY_MS;

/** 0 = Sunday … 6 = Saturday, in UTC. */
export const weekdayOf = (day: number): number => new Date(dayStartMs(day)).getUTCDay();

export const weekdayName = (day: number): string => WEEKDAYS_LONG[weekdayOf(day)] ?? '';

/** e.g. "2026-12-01" */
export const isoDate = (day: number): string => {
  const d = new Date(dayStartMs(day));
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dt = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${dt}`;
};

/** e.g. "Tue, Dec 1" — locale-independent so client and server agree. */
export const shortDate = (day: number): string => {
  const d = new Date(dayStartMs(day));
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};

/** Milliseconds until the next puzzle starts. */
export const msUntilNextDay = (ms: number): number => dayStartMs(dayNumberAt(ms) + 1) - ms;

/** Valid puzzle numbers are whole numbers from 1 up to today. */
export const isPlayableDay = (day: number, nowMs: number): boolean =>
  Number.isInteger(day) && day >= 1 && day <= dayNumberAt(nowMs);
