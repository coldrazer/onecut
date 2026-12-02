import type { HistoryEntry, PrefsResponse, StatsResponse } from '../../shared/api';
import { achievement, earnedByCut, isAchievementId, type AchievementId, type CutFacts } from '../../shared/achievements';
import { dayNumberAt } from '../../shared/day';
import type { CutLine } from '../../shared/geometry';
import { heatKey } from '../../shared/heat';
import { RULE_IDS, type RuleId } from '../../shared/rules';
import { flairFor } from '../../shared/share';
import { medianFor, seasonPlace, weekPlace } from './boards';
import { keys, RETENTION_SECONDS, seasonOf, weekOf } from './keys';
import { ruleIdFor, getConfig } from './puzzles';
import {
  advanceStats,
  liveStreak,
  publicStats,
  rankScore,
  readStats,
  serializeStats,
  type Ctx,
  type Stats,
} from './store';

/**
 * Everything that changes a player's long-term progress: streaks (with spare
 * blades), history, weekly and season points, badges, flair and preferences.
 */

export type CutAggregates = {
  readonly day: number;
  readonly userId: string;
  readonly username: string;
  readonly ruleId: RuleId;
  readonly error: number;
  readonly points: number;
  readonly lines: readonly CutLine[];
  /** When the cut was made (ms), for breaking ties. */
  readonly at: number;
  /** Goes on the podium (eligible, not flagged, day not yet closed). */
  readonly podium: boolean;
};

/**
 * Only the stats fields a cut changes. Writing these (not the whole record)
 * means a concurrent flair, champion or preference update is never overwritten,
 * even on the non-transactional fallback.
 */
const cutFields = (s: Stats): Record<string, string> => {
  const all = serializeStats(s);
  const pick = ['streak', 'best', 'plays', 'lastDay', 'blades', 'goodRun', 'lastGoodDay', 'rules', 'perfects'] as const;
  return Object.fromEntries(pick.map((k) => [k, all[k] ?? '']));
};

/**
 * Writes a newly claimed cut's score, heat, streak, history and points in one
 * WATCH/MULTI/EXEC transaction on the player's stats, retried on conflict.
 * The cut is already claimed (HSETNX), so the non-transactional fallback
 * can't double count; it only loses atomicity.
 */
export const recordAggregates = async (
  ctx: Ctx,
  a: CutAggregates
): Promise<{ stats: Stats; bladesUsed: number }> => {
  const { redis } = ctx;
  const week = weekOf(a.day);
  const season = seasonOf(a.day);
  const bins = a.lines.map(heatKey).filter((b): b is string => b !== null);
  const expiring = [
    keys.cuts(a.day),
    keys.scores(a.day),
    keys.podium(a.day),
    keys.heat(a.day),
    keys.hist(a.userId),
    keys.week(week),
    keys.weekPlays(week),
    keys.season(season),
    keys.seasonPlays(season),
  ];
  const today = dayNumberAt(ctx.now());
  const score = rankScore(a.error, a.at, a.day);

  for (let attempt = 0; attempt < 3; attempt++) {
    // WATCH first, then read: a write to the stats between the two would otherwise go unnoticed.
    const tx = await redis.watch(keys.user(a.userId));
    const { next, bladesUsed } = advanceStats(await readStats(ctx, a.userId), a.day, a.error, a.ruleId, today);
    await tx.multi();
    await tx.zAdd(keys.scores(a.day), { member: a.userId, score });
    if (a.podium) await tx.zAdd(keys.podium(a.day), { member: a.userId, score });
    for (const bin of bins) await tx.hIncrBy(keys.heat(a.day), bin, 1);
    await tx.hSet(keys.user(a.userId), cutFields(next));
    await tx.zAdd(keys.hist(a.userId), { member: String(a.day), score: a.error });
    await tx.zIncrBy(keys.week(week), a.userId, a.points);
    await tx.hIncrBy(keys.weekPlays(week), a.userId, 1);
    await tx.zIncrBy(keys.season(season), a.userId, a.points);
    await tx.hIncrBy(keys.seasonPlays(season), a.userId, 1);
    await tx.zAdd(keys.streaks(), { member: a.userId, score: next.streak });
    await tx.hSet(keys.names(), { [a.userId]: a.username });
    for (const key of expiring) await tx.expire(key, RETENTION_SECONDS);
    let result: unknown[] | null | undefined = null;
    try {
      result = await tx.exec();
    } catch (err) {
      ctx.log('tx_error', { day: a.day, attempt, message: err instanceof Error ? err.message : String(err) });
    }
    if (Array.isArray(result) && result.length > 0) return { stats: next, bladesUsed };
    ctx.log('tx_retry', { day: a.day, attempt });
  }
  ctx.log('tx_fallback', { day: a.day });
  const { next, bladesUsed } = advanceStats(await readStats(ctx, a.userId), a.day, a.error, a.ruleId, today);
  await redis.zAdd(keys.scores(a.day), { member: a.userId, score });
  if (a.podium) await redis.zAdd(keys.podium(a.day), { member: a.userId, score });
  for (const bin of bins) await redis.hIncrBy(keys.heat(a.day), bin, 1);
  await redis.hSet(keys.user(a.userId), cutFields(next));
  await redis.zAdd(keys.hist(a.userId), { member: String(a.day), score: a.error });
  await redis.zIncrBy(keys.week(week), a.userId, a.points);
  await redis.hIncrBy(keys.weekPlays(week), a.userId, 1);
  await redis.zIncrBy(keys.season(season), a.userId, a.points);
  await redis.hIncrBy(keys.seasonPlays(season), a.userId, 1);
  await redis.zAdd(keys.streaks(), { member: a.userId, score: next.streak });
  await redis.hSet(keys.names(), { [a.userId]: a.username });
  for (const key of expiring) await redis.expire(key, RETENTION_SECONDS);
  return { stats: next, bladesUsed };
};

export const achievementsOf = async (ctx: Ctx, userId: string): Promise<{ id: AchievementId; day: number }[]> => {
  const raw = await ctx.redis.hGetAll(keys.ach(userId));
  return Object.entries(raw)
    .filter((e): e is [AchievementId, string] => isAchievementId(e[0]))
    .map(([id, day]) => ({ id, day: Number(day) || 0 }))
    .sort((a, b) => b.day - a.day);
};

/** Stores badges, returning only the ones that are new. */
export const award = async (ctx: Ctx, userId: string, ids: readonly AchievementId[], day: number): Promise<AchievementId[]> => {
  const fresh: AchievementId[] = [];
  for (const id of ids) {
    if ((await ctx.redis.hSetNX(keys.ach(userId), id, String(day))) === 1) fresh.push(id);
  }
  if (fresh.length) ctx.log('achievements', { ids: fresh });
  return fresh;
};

/** Badges earned by a ranked cut, given the facts right after it was recorded. */
export const awardForCut = async (ctx: Ctx, userId: string, facts: CutFacts, day: number): Promise<AchievementId[]> => {
  const have = new Set((await achievementsOf(ctx, userId)).map((a) => a.id));
  return award(ctx, userId, earnedByCut(facts, have), day);
};

/** Flair text for a player today. */
export const flairText = (s: Stats, today: number): string | null =>
  flairFor(liveStreak(s, today), {
    champion: s.champDay > 0 && s.champDay >= today - 1,
    trophy: s.trophy && s.trophyUntil >= today ? s.trophy : null,
    badge: s.badge ? achievement(s.badge).emoji : null,
  });

/**
 * The flair change to make: new text, '' to remove flair the app gave earlier
 * (an expired crown or trophy, a broken streak), or null for no change.
 */
export const nextFlair = (s: Stats, today: number): string | null => {
  const text = flairText(s, today) ?? '';
  return text !== s.flair ? text : null;
};

/** Remembers the flair the app set ('' once removed), and when it was last checked. */
export const recordFlair = async (ctx: Ctx, userId: string, text: string, todayOverride?: number): Promise<void> => {
  await ctx.redis.hSet(keys.user(userId), { flair: text });
  if (text) await ctx.redis.zAdd(keys.flaired(), { member: userId, score: todayOverride ?? dayNumberAt(ctx.now()) });
  else await ctx.redis.zRem(keys.flaired(), [userId]);
};

/** Marks a player's flair as checked today without changing it. */
export const touchFlair = async (ctx: Ctx, userId: string, todayOverride?: number): Promise<void> => {
  await ctx.redis.zAdd(keys.flaired(), { member: userId, score: todayOverride ?? dayNumberAt(ctx.now()) });
};

/**
 * Players whose flair hasn't been checked since before yesterday: their streak,
 * crown or trophy may have run out without them playing. Oldest first, a batch
 * at a time so the daily job stays short.
 */
export const staleFlairs = async (
  ctx: Ctx,
  limit = 50,
  todayOverride?: number
): Promise<{ userId: string; username: string }[]> => {
  const today = todayOverride ?? dayNumberAt(ctx.now());
  const oldest = await ctx.redis.zRange(keys.flaired(), 0, limit - 1, { by: 'rank' });
  const ids = oldest.filter((m) => m.score < today).map((m) => m.member);
  if (!ids.length) return [];
  const names = await ctx.redis.hMGet(keys.names(), ids);
  const missing: string[] = [];
  const out: { userId: string; username: string }[] = [];
  ids.forEach((userId, i) => {
    const username = names[i];
    if (username) out.push({ userId, username });
    else missing.push(userId);
  });
  if (missing.length) await ctx.redis.zRem(keys.flaired(), missing);
  return out;
};

export const statsView = async (ctx: Ctx, userId: string): Promise<StatsResponse> => {
  const today = dayNumberAt(ctx.now());
  const config = await getConfig(ctx);
  const [stats, histRaw, achievements, week, season] = await Promise.all([
    readStats(ctx, userId),
    ctx.redis.zRange(keys.hist(userId), 0, -1, { by: 'rank' }),
    achievementsOf(ctx, userId),
    weekPlace(ctx, weekOf(today), userId),
    seasonPlace(ctx, seasonOf(today), userId),
  ]);
  const all = histRaw
    .map((m) => ({ day: Number(m.member), error: m.score }))
    .filter((h) => Number.isInteger(h.day))
    .sort((a, b) => b.day - a.day);
  const recent = all.slice(0, 60);
  const history: HistoryEntry[] = await Promise.all(
    recent.map(async (h) => {
      const [ruleId, par] = await Promise.all([ruleIdFor(ctx, h.day, config), medianFor(ctx, h.day)]);
      return { day: h.day, ruleId, error: h.error, par };
    })
  );
  const byRule = RULE_IDS.map((ruleId) => {
    const rows = history.filter((h) => h.ruleId === ruleId);
    return {
      ruleId,
      plays: rows.length,
      average: rows.length ? Math.round((rows.reduce((s, r) => s + r.error, 0) / rows.length) * 100) / 100 : 0,
    };
  }).filter((r) => r.plays > 0);
  const bestRaw = all.reduce<{ day: number; error: number } | null>((b, h) => (!b || h.error < b.error ? h : b), null);
  let best: HistoryEntry | null = bestRaw ? (history.find((h) => h.day === bestRaw.day) ?? null) : null;
  if (bestRaw && !best) {
    const [ruleId, par] = await Promise.all([ruleIdFor(ctx, bestRaw.day, config), medianFor(ctx, bestRaw.day)]);
    best = { day: bestRaw.day, ruleId, error: bestRaw.error, par };
  }
  return {
    type: 'stats',
    stats: publicStats(stats, today),
    history,
    byRule,
    best,
    achievements,
    badge: stats.badge,
    week,
    season,
    practice: stats.practice,
    shares: stats.shares,
    hidden: stats.hidden,
    reminders: stats.remind,
  };
};

export const setPrefs = async (
  ctx: Ctx,
  userId: string,
  prefs: { hidden?: boolean; badge?: AchievementId | null }
): Promise<PrefsResponse> => {
  if (prefs.hidden !== undefined) {
    await ctx.redis.hSet(keys.user(userId), { hidden: prefs.hidden ? '1' : '0' });
    if (prefs.hidden) await ctx.redis.hSet(keys.hidden(), { [userId]: '1' });
    else await ctx.redis.hDel(keys.hidden(), [userId]);
    // Cached podiums may show the old name for up to 15 s.
  }
  if (prefs.badge !== undefined) {
    const owned = new Set((await achievementsOf(ctx, userId)).map((a) => a.id));
    const badge = prefs.badge && owned.has(prefs.badge) ? prefs.badge : null;
    await ctx.redis.hSet(keys.user(userId), { badge: badge ?? '' });
  }
  const s = await readStats(ctx, userId);
  return { type: 'prefs', hidden: s.hidden, badge: s.badge, reminders: s.remind };
};

export const setReminder = async (ctx: Ctx, userId: string, on: boolean): Promise<void> => {
  await ctx.redis.hSet(keys.user(userId), { remind: on ? '1' : '0' });
  if (on) await ctx.redis.zAdd(keys.reminders(), { member: userId, score: ctx.now() });
  else await ctx.redis.zRem(keys.reminders(), [userId]);
};

export const reminderBatch = async (ctx: Ctx, offset: number, count: number): Promise<string[]> =>
  (await ctx.redis.zRange(keys.reminders(), offset, offset + count - 1, { by: 'rank' })).map((m) => m.member);

/** Counts a finished share and awards "Town crier" at five. */
export const countShare = async (ctx: Ctx, userId: string, day: number): Promise<AchievementId[]> => {
  const n = await ctx.redis.hIncrBy(keys.user(userId), 'shares', 1);
  return n >= 5 ? award(ctx, userId, ['town_crier'], day) : [];
};

/** Counts a practice cut and awards "Practice makes perfect" at ten. */
export const countPractice = async (ctx: Ctx, userId: string, day: number): Promise<{ practice: number; earned: AchievementId[] }> => {
  const n = await ctx.redis.hIncrBy(keys.user(userId), 'practice', 1);
  return { practice: n, earned: n >= 10 ? await award(ctx, userId, ['practice'], day) : [] };
};
