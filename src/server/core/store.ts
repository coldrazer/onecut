import { dayStartMs } from '../../shared/day';
import type { ErrorCode, PlayerStats } from '../../shared/api';
import { isAchievementId, type AchievementId } from '../../shared/achievements';
import type { CutLine } from '../../shared/geometry';
import { isRuleId, type RuleId } from '../../shared/rules';
import { keys } from './keys';
import type { RedisLike } from './redis';

export type Log = (event: string, data: Record<string, unknown>) => void;

/** What every core module gets. */
export type Ctx = {
  readonly redis: RedisLike;
  readonly now: () => number;
  readonly log: Log;
};

export type Player = {
  readonly userId: string;
  readonly username: string;
  readonly snoovatar: string | null;
  /** May appear on the podium and win the crown (account age or karma). Null = unknown. */
  readonly eligible?: boolean | null;
};

export type Failure = {
  readonly ok: false;
  readonly code: ErrorCode;
  readonly message: string;
  readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 503;
};

export const isFailure = (v: object): v is Failure => 'ok' in v && v.ok === false;

export const fail = (code: ErrorCode, message: string, status: Failure['status']): Failure => ({
  ok: false,
  code,
  message,
  status,
});

// ---------- Cut records ----------

/** A stored cut. Short field names keep the per-day hash small. */
export type CutRecord = {
  readonly u: string;
  readonly a: string | null;
  readonly l: readonly CutLine[];
  readonly p: readonly number[];
  readonly e: number;
  readonly t: number;
  /** Points earned. */
  readonly pt: number;
};

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const toLine = (v: unknown): CutLine | null => {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const [a, b, c, d] = v;
  return isNumber(a) && isNumber(b) && isNumber(c) && isNumber(d) ? [a, b, c, d] : null;
};

export const parseLines = (v: unknown): CutLine[] | null => {
  if (!Array.isArray(v)) return null;
  const lines = v.map(toLine);
  return lines.some((x) => x === null) ? null : lines.filter((x): x is CutLine => x !== null);
};

export const parseRecord = (raw: string | null | undefined): CutRecord | null => {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const u: unknown = Reflect.get(v, 'u');
  const a: unknown = Reflect.get(v, 'a');
  const l: unknown = Reflect.get(v, 'l');
  const p: unknown = Reflect.get(v, 'p');
  const e: unknown = Reflect.get(v, 'e');
  const t: unknown = Reflect.get(v, 't');
  const pt: unknown = Reflect.get(v, 'pt');
  if (typeof u !== 'string' || !(a === null || typeof a === 'string')) return null;
  if (!Array.isArray(p) || !isNumber(e) || !isNumber(t)) return null;
  const lines = parseLines(l);
  const pieces = p.filter(isNumber);
  if (!lines || pieces.length !== p.length) return null;
  return {
    u,
    a,
    l: lines,
    p: pieces,
    e,
    t,
    pt: isNumber(pt) ? pt : 0,
  };
};

// ---------- Player stats ----------

export type Stats = {
  readonly streak: number;
  readonly best: number;
  readonly plays: number;
  readonly lastDay: number;
  readonly champDay: number;
  /** Flair text we last set (so we only call Reddit when it changes). */
  readonly flair: string;
  /** Spare blades: each covers one missed day. */
  readonly blades: number;
  /** Consecutive puzzle days within 0.5, and the last such day. */
  readonly goodRun: number;
  readonly lastGoodDay: number;
  readonly rules: readonly RuleId[];
  readonly practice: number;
  readonly shares: number;
  /** Cuts within 0.05 (anti-cheat signal). */
  readonly perfects: number;
  readonly hidden: boolean;
  readonly badge: AchievementId | null;
  readonly remind: boolean;
  /** Eligibility for the podium and crown, and when it was checked (ms). */
  readonly elig: boolean | null;
  readonly eligAt: number;
  /** Season trophy emoji and the last day it shows in flair. */
  readonly trophy: string;
  readonly trophyUntil: number;
  readonly flagged: boolean;
};

const readInt = (record: Record<string, string>, field: string): number => {
  const n = Number(record[field] ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};

export const parseStats = (r: Record<string, string>): Stats => ({
  streak: readInt(r, 'streak'),
  best: readInt(r, 'best'),
  plays: readInt(r, 'plays'),
  lastDay: readInt(r, 'lastDay'),
  champDay: readInt(r, 'champDay'),
  flair: r.flair ?? '',
  blades: readInt(r, 'blades'),
  goodRun: readInt(r, 'goodRun'),
  lastGoodDay: readInt(r, 'lastGoodDay'),
  rules: (r.rules ?? '').split(',').filter(isRuleId),
  practice: readInt(r, 'practice'),
  shares: readInt(r, 'shares'),
  perfects: readInt(r, 'perfects'),
  hidden: r.hidden === '1',
  badge: isAchievementId(r.badge) ? r.badge : null,
  remind: r.remind === '1',
  elig: r.elig === '1' ? true : r.elig === '0' ? false : null,
  eligAt: readInt(r, 'eligAt'),
  trophy: r.trophy ?? '',
  trophyUntil: readInt(r, 'trophyUntil'),
  flagged: r.flagged === '1',
});

export const serializeStats = (s: Stats): Record<string, string> => ({
  streak: String(s.streak),
  best: String(s.best),
  plays: String(s.plays),
  lastDay: String(s.lastDay),
  champDay: String(s.champDay),
  flair: s.flair,
  blades: String(s.blades),
  goodRun: String(s.goodRun),
  lastGoodDay: String(s.lastGoodDay),
  rules: s.rules.join(','),
  practice: String(s.practice),
  shares: String(s.shares),
  perfects: String(s.perfects),
  hidden: s.hidden ? '1' : '0',
  badge: s.badge ?? '',
  remind: s.remind ? '1' : '0',
  elig: s.elig === null ? '' : s.elig ? '1' : '0',
  eligAt: String(s.eligAt),
  trophy: s.trophy,
  trophyUntil: String(s.trophyUntil),
  flagged: s.flagged ? '1' : '0',
});

export const readStats = async (ctx: Ctx, userId: string): Promise<Stats> =>
  parseStats(await ctx.redis.hGetAll(keys.user(userId)));

export const MAX_BLADES = 2;

/** Errors closer than this are shown as equal (two decimals), so they share a rank. */
export const TIE_EPSILON = 0.005;

/**
 * The sorted-set score for a cut: its error plus under a millionth that grows
 * with submission time, so earlier cuts win exact ties (rather than Redis
 * ordering ties by user id). Invisible at the two decimals players see.
 */
export const rankScore = (error: number, at: number, day: number): number =>
  error + Math.min(1, Math.max(0, (at - dayStartMs(day)) / (400 * 86_400_000))) * 1e-6;

/**
 * Streak after playing `day`. A gap of missed days is bridged by spending
 * spare blades (one per missed day); every 7th day in a row earns a blade.
 * Late plays of old puzzles don't touch the streak.
 */
export const advanceStats = (
  s: Stats,
  day: number,
  error: number,
  ruleId: RuleId,
  today: number
): { next: Stats; bladesUsed: number } => {
  let { streak, lastDay, blades } = s;
  let bladesUsed = 0;
  // Only today's puzzle (or yesterday's, for people playing around midnight)
  // moves a streak. Otherwise playing old posts in order would build a 30-day
  // streak in minutes.
  const counts = day > s.lastDay && day >= today - 1;
  if (counts) {
    const missed = s.lastDay === 0 ? Infinity : day - s.lastDay - 1;
    if (missed === 0) streak = s.streak + 1;
    else if (missed <= s.blades) {
      streak = s.streak + 1;
      blades -= missed;
      bladesUsed = missed;
    } else streak = 1;
    lastDay = day;
    if (streak % 7 === 0 && blades < MAX_BLADES) blades += 1;
  }
  let { goodRun, lastGoodDay } = s;
  if (counts) {
    if (error <= 0.5) {
      goodRun = day === s.lastGoodDay + 1 ? s.goodRun + 1 : 1;
      lastGoodDay = day;
    } else {
      goodRun = 0;
    }
  }
  return {
    next: {
      ...s,
      streak,
      lastDay,
      blades,
      goodRun,
      lastGoodDay,
      plays: s.plays + 1,
      best: Math.max(s.best, streak),
      rules: s.rules.includes(ruleId) ? s.rules : [...s.rules, ruleId],
      perfects: s.perfects + (error <= 0.05 ? 1 : 0),
    },
    bladesUsed,
  };
};

/** A streak counts while its last day is today or yesterday, or the gap is covered by spare blades. */
export const liveStreak = (s: Stats, today: number): number => {
  if (s.streak <= 0 || s.lastDay <= 0) return 0;
  const missed = today - 1 - s.lastDay;
  if (missed <= 0) return s.streak;
  return missed <= s.blades ? s.streak : 0;
};

export const publicStats = (s: Stats, today: number): PlayerStats => {
  const streak = liveStreak(s, today);
  const atRisk = streak > 0 && s.lastDay < today;
  const bladesNeeded = atRisk ? Math.max(0, today - 1 - s.lastDay) : 0;
  const nextBladeIn = s.blades >= MAX_BLADES ? 0 : streak > 0 ? 7 - (streak % 7) : 7;
  return {
    streak,
    best: s.best,
    plays: s.plays,
    blades: s.blades,
    nextBladeIn,
    bladesNeeded,
    atRisk,
  };
};

/** Random id for challenges and shape submissions. */
export const randomId = (): string => globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 12);
