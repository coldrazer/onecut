import { shortDate } from './day';
import { DEFAULT_GRADES, DEFAULT_WEEK, isRuleId, type GradeThresholds, type RuleId } from './rules';

/**
 * Game settings a subreddit's moderators can change from the in-app dashboard,
 * stored in Redis, no redeploy needed. (On/off switches for posting, flair and
 * results comments live in Devvit's own subreddit settings.)
 */
export type GameConfig = {
  /** Rule for each weekday, Sunday first. Locked into a day's puzzle when its post is created. */
  readonly week: readonly RuleId[];
  /** Upper error limits for Flawless, Surgical, Sharp, Steady hand and Wobbly. */
  readonly grades: GradeThresholds;
  /** A short message at the top of the game; empty for none. */
  readonly banner: string;
  /** Daily post title. {n} = puzzle number, {rule} = rule name, {date} = date. */
  readonly titleTemplate: string;
  /** Podium and crown: account at least this many days old… */
  readonly minAccountDays: number;
  /** …or at least this much karma. */
  readonly minKarma: number;
  /** A subreddit needs this many players on a day to enter the league. */
  readonly leagueMinPlayers: number;
  /** Weekday (0 = Sunday) approved community shapes are scheduled on. */
  readonly shapeOfWeekDay: number;
  readonly weeklyRecap: boolean;
  readonly seasonPost: boolean;
  readonly reminders: boolean;
  readonly communityShapes: boolean;
};

export const DEFAULT_CONFIG: GameConfig = {
  week: DEFAULT_WEEK,
  grades: DEFAULT_GRADES,
  banner: '',
  titleTemplate: 'One Cut #{n}: {rule} ✂️ ({date})',
  minAccountDays: 7,
  minKarma: 50,
  leagueMinPlayers: 5,
  shapeOfWeekDay: 4,
  weeklyRecap: true,
  seasonPost: true,
  reminders: true,
  communityShapes: true,
};

export const BANNER_MAX = 140;
export const TITLE_MAX = 120;

const num = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : fallback;

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

/** Truncates by Unicode code points so astral emojis are never split in half. */
export const sliceCodePoints = (value: string, max: number): string => Array.from(value).slice(0, max).join('');

const isUnsafeChar = (code: number): boolean =>
  code < 32 ||
  code === 127 ||
  (code >= 0x80 && code <= 0x9f) ||
  (code >= 0x200b && code <= 0x200f) ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069) ||
  code === 0xfeff;

/** Strips control, bidi-override and zero-width characters and trims to a length. */
export const cleanText = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  let out = '';
  for (const ch of v) {
    const code = ch.codePointAt(0) ?? 0;
    if (!isUnsafeChar(code)) out += ch;
  }
  return sliceCodePoints(out.trim(), max);
};

const isDenseArray = (v: unknown, length: number): v is unknown[] => {
  if (!Array.isArray(v) || v.length !== length) return false;
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(v, i)) return false;
  }
  return true;
};

const isGradeThresholds = (v: unknown): v is GradeThresholds => {
  if (!isDenseArray(v, 5)) return false;
  let prev = 0;
  for (const g of v) {
    if (typeof g !== 'number' || !Number.isFinite(g) || g <= prev || g > 100) return false;
    prev = g;
  }
  return true;
};

/** Keeps every valid field and falls back to the default for the rest. */
export const sanitizeConfig = (raw: unknown): GameConfig => {
  const get = (k: string): unknown => (typeof raw === 'object' && raw !== null ? Reflect.get(raw, k) : undefined);
  const weekRaw = get('week');
  const week = isDenseArray(weekRaw, 7) && weekRaw.every(isRuleId) ? [...weekRaw] : DEFAULT_CONFIG.week;
  const gradesRaw = get('grades');
  const grades: GradeThresholds = isGradeThresholds(gradesRaw)
    ? [gradesRaw[0], gradesRaw[1], gradesRaw[2], gradesRaw[3], gradesRaw[4]]
    : DEFAULT_CONFIG.grades;
  const template = cleanText(get('titleTemplate'), TITLE_MAX);
  return {
    week,
    grades,
    banner: cleanText(get('banner'), BANNER_MAX) ?? DEFAULT_CONFIG.banner,
    titleTemplate: template && template.includes('{n}') ? template : DEFAULT_CONFIG.titleTemplate,
    minAccountDays: Math.round(num(get('minAccountDays'), 0, 3650, DEFAULT_CONFIG.minAccountDays)),
    minKarma: Math.round(num(get('minKarma'), 0, 1_000_000, DEFAULT_CONFIG.minKarma)),
    leagueMinPlayers: Math.round(num(get('leagueMinPlayers'), 1, 10_000, DEFAULT_CONFIG.leagueMinPlayers)),
    shapeOfWeekDay: Math.round(num(get('shapeOfWeekDay'), 0, 6, DEFAULT_CONFIG.shapeOfWeekDay)),
    weeklyRecap: bool(get('weeklyRecap'), DEFAULT_CONFIG.weeklyRecap),
    seasonPost: bool(get('seasonPost'), DEFAULT_CONFIG.seasonPost),
    reminders: bool(get('reminders'), DEFAULT_CONFIG.reminders),
    communityShapes: bool(get('communityShapes'), DEFAULT_CONFIG.communityShapes),
  };
};

export const titleFor = (template: string, day: number, ruleTitle: string): string => {
  const tokens: Readonly<Record<string, string>> = {
    '{n}': String(day),
    '{rule}': ruleTitle,
    '{date}': shortDate(day),
  };
  return sliceCodePoints(
    template.replace(/\{(?:n|rule|date)\}/g, (m) => tokens[m] ?? m),
    300
  );
};
