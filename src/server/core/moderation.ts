import type { ModFlag } from '../../shared/api';
import { keys, RETENTION_SECONDS } from './keys';
import { type Ctx, parseRecord, rankScore, readStats, type Stats } from './store';

/**
 * Anti-cheat: the scoring maths ships in the client, so a determined player
 * can compute a perfect cut. We can't stop that, but we can keep it off the
 * podium: suspicious cuts flag the player for a moderator to review, and only
 * eligible (old enough or enough karma), unflagged players can be crowned.
 * Flagged players keep playing; their cuts still count in the crowd stats.
 */

/** A near-perfect cut this soon after first opening the puzzle is suspicious. */
export const FAST_CUT_MS = 4000;
export const FAST_CUT_MAX_ERROR = 0.25;

/** First time a logged-in player opened a puzzle (kept, never overwritten). */
export const markSeen = async (ctx: Ctx, day: number, userId: string): Promise<void> => {
  if ((await ctx.redis.hSetNX(keys.seen(day), userId, String(ctx.now()))) === 1) {
    await ctx.redis.expire(keys.seen(day), RETENTION_SECONDS);
  }
};

export const firstSeen = async (ctx: Ctx, day: number, userId: string): Promise<number | null> => {
  const raw = await ctx.redis.hGet(keys.seen(day), userId);
  const n = Number(raw);
  return raw !== undefined && Number.isFinite(n) ? n : null;
};

/** Why a cut looks automated, or null. */
export const suspicion = (
  stats: Stats,
  error: number,
  seenAt: number | null,
  now: number
): string | null => {
  if (error <= FAST_CUT_MAX_ERROR) {
    if (seenAt === null) return 'Near-perfect cut sent without opening the puzzle';
    if (now - seenAt < FAST_CUT_MS) return `Near-perfect cut ${((now - seenAt) / 1000).toFixed(1)} s after opening the puzzle`;
  }
  if (stats.perfects >= 3 && stats.perfects / Math.max(1, stats.plays) >= 0.5) {
    return `${stats.perfects} cuts within 0.05 out of ${stats.plays}`;
  }
  return null;
};

export type StoredFlag = { username: string; reason: string; day: number; at: number; confirmed: boolean };

const parseFlag = (raw: string | null | undefined): StoredFlag | null => {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return null;
    const username: unknown = Reflect.get(v, 'username');
    const reason: unknown = Reflect.get(v, 'reason');
    const day: unknown = Reflect.get(v, 'day');
    const at: unknown = Reflect.get(v, 'at');
    const confirmed: unknown = Reflect.get(v, 'confirmed');
    if (typeof username !== 'string' || typeof reason !== 'string' || typeof day !== 'number' || typeof at !== 'number') {
      return null;
    }
    return { username, reason, day, at, confirmed: confirmed === true };
  } catch {
    return null;
  }
};

/** Every day a player has a cut on (from their history). */
const playedDays = async (ctx: Ctx, userId: string): Promise<number[]> =>
  (await ctx.redis.zRange(keys.hist(userId), 0, -1, { by: 'rank' })).map((m) => Number(m.member)).filter(Number.isInteger);

export const flagPlayer = async (ctx: Ctx, userId: string, username: string, day: number, reason: string): Promise<void> => {
  const flag: StoredFlag = { username, reason, day, at: ctx.now(), confirmed: false };
  await ctx.redis.hSet(keys.flags(), { [userId]: JSON.stringify(flag) });
  await ctx.redis.hSet(keys.user(userId), { flagged: '1' });
  for (const d of await playedDays(ctx, userId)) {
    await ctx.redis.zRem(keys.podium(d), [userId]);
    await ctx.redis.del(keys.crowdCache(d));
  }
  ctx.log('player_flagged', { day, reason });
};

/** A moderator agrees: keep them off the podium, and stop listing the flag for review. */
export const confirmFlag = async (ctx: Ctx, userId: string): Promise<boolean> => {
  const flag = parseFlag(await ctx.redis.hGet(keys.flags(), userId));
  if (!flag) return false;
  await ctx.redis.hSet(keys.flags(), { [userId]: JSON.stringify({ ...flag, confirmed: true }) });
  await ctx.redis.hSet(keys.confirmedFlags(), { [userId]: '1' });
  return true;
};

/** A moderator clears the flag: their eligible cuts on open days go back on the podium. */
export const clearFlag = async (ctx: Ctx, userId: string): Promise<boolean> => {
  const existed = (await ctx.redis.hDel(keys.flags(), [userId])) > 0;
  const wasConfirmed = (await ctx.redis.hDel(keys.confirmedFlags(), [userId])) > 0;
  if (!existed && !wasConfirmed) return false;
  await ctx.redis.hSet(keys.user(userId), { flagged: '0', perfects: '0' });
  const stats = await readStats(ctx, userId);
  if (stats.elig !== false) {
    for (const d of await playedDays(ctx, userId)) {
      const [rawCut, closedAt] = await Promise.all([
        ctx.redis.hGet(keys.cuts(d), userId),
        ctx.redis.hGet(keys.final(d), 'players'),
      ]);
      const record = parseRecord(rawCut);
      if (record && closedAt === undefined) {
        await ctx.redis.zAdd(keys.podium(d), { member: userId, score: rankScore(record.e, record.t, d) });
        await ctx.redis.del(keys.crowdCache(d));
      }
    }
  }
  return true;
};

/** Flags still waiting for a moderator, newest first. */
export const listFlags = async (ctx: Ctx, limit = 50): Promise<ModFlag[]> => {
  const all = await ctx.redis.hGetAll(keys.flags());
  return Object.entries(all)
    .map(([userId, raw]) => {
      const f = parseFlag(raw);
      return f && !f.confirmed ? { userId, username: f.username, reason: f.reason, day: f.day, at: f.at } : null;
    })
    .filter((f): f is ModFlag => f !== null)
    .sort((a, b) => b.at - a.at)
    .slice(0, limit);
};

export const isFlagged = async (ctx: Ctx, userId: string): Promise<boolean> =>
  (await ctx.redis.hGet(keys.flags(), userId)) !== undefined;

/** How long an account-age/karma check stays fresh. */
export const ELIGIBILITY_TTL_MS = 24 * 3_600_000;

export const storeEligibility = async (ctx: Ctx, userId: string, eligible: boolean): Promise<void> => {
  await ctx.redis.hSet(keys.user(userId), { elig: eligible ? '1' : '0', eligAt: String(ctx.now()) });
};

/** Account old enough, or enough karma. */
export const meetsBar = (
  account: { createdAt: Date; karma: number },
  bar: { minAccountDays: number; minKarma: number },
  now: number
): boolean => (now - account.createdAt.getTime()) / 86_400_000 >= bar.minAccountDays || account.karma >= bar.minKarma;
