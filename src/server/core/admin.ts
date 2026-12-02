import type { ModDay, ModOverviewResponse, ModUpcoming } from '../../shared/api';
import { dayNumberAt } from '../../shared/day';
import { RULES, RULE_IDS, isRuleId, ruleForDay, type RuleId } from '../../shared/rules';
import { generatedSpec, type PuzzleSpec } from '../../shared/puzzle';
import { medianFor } from './boards';
import { listPending } from './community';
import { keys } from './keys';
import { listFlags } from './moderation';
import { describeOverride, effectiveSpec, getConfig, getOverride, parseOverride, ruleIdFor, type Override } from './puzzles';
import { fail, parseRecord, type Ctx, type Failure } from './store';
import { failuresToday, recentErrors } from './telemetry';

/** The moderator dashboard's numbers and actions. */

const OVERVIEW_CACHE_SECONDS = 60;

const overlap = (a: readonly string[], b: ReadonlySet<string>): number => a.filter((x) => b.has(x)).length;

/** Our own cache entry, written below from a ModOverviewResponse. */
const isOverview = (v: unknown): v is ModOverviewResponse =>
  typeof v === 'object' &&
  v !== null &&
  Reflect.get(v, 'type') === 'mod-overview' &&
  Array.isArray(Reflect.get(v, 'days')) &&
  typeof Reflect.get(v, 'funnel') === 'object' &&
  Array.isArray(Reflect.get(v, 'ruleDifficulty'));

export const modOverview = async (ctx: Ctx, fresh = false): Promise<ModOverviewResponse> => {
  if (!fresh) {
    const cached = await ctx.redis.get(keys.overviewCache());
    if (cached) {
      try {
        const parsed: unknown = JSON.parse(cached);
        if (isOverview(parsed)) return parsed;
      } catch {
        // recompute
      }
    }
  }
  const today = dayNumberAt(ctx.now());
  const config = await getConfig(ctx);
  const span: number[] = [];
  for (let d = today; d >= Math.max(1, today - 13); d--) span.push(d);
  const playersOf = new Map<number, string[]>();
  const playersFor = async (d: number): Promise<string[]> => {
    const hit = playersOf.get(d);
    if (hit) return hit;
    const ids = await ctx.redis.hKeys(keys.cuts(d));
    playersOf.set(d, ids);
    return ids;
  };
  const days: ModDay[] = [];
  for (const day of span) {
    const [players, viewers, shares, median, ruleId] = await Promise.all([
      ctx.redis.zCard(keys.scores(day)),
      ctx.redis.hLen(keys.seen(day)),
      ctx.redis.hLen(keys.shared(day)),
      medianFor(ctx, day),
      ruleIdFor(ctx, day, config),
    ]);
    let d1: number | null = null;
    let d7: number | null = null;
    if (players > 0) {
      const ids = await playersFor(day);
      if (ids.length > 0) {
        if (day + 1 <= today) d1 = overlap(ids, new Set(await playersFor(day + 1))) / ids.length;
        if (day + 7 <= today) d7 = overlap(ids, new Set(await playersFor(day + 7))) / ids.length;
      }
    }
    days.push({ day, ruleId, players, viewers, shares, median, d1, d7 });
  }
  const upcoming: ModUpcoming[] = [];
  for (let d = today; d <= today + 7; d++) {
    const [override, postId, ruleId] = await Promise.all([
      getOverride(ctx, d),
      ctx.redis.hGet(keys.puzzle(d), 'postId'),
      ruleIdFor(ctx, d, config),
    ]);
    upcoming.push({ day: d, ruleId, override: describeOverride(override), locked: postId !== undefined });
  }
  const [pending, flags, errors, failures] = await Promise.all([
    listPending(ctx),
    listFlags(ctx),
    recentErrors(ctx),
    failuresToday(ctx),
  ]);
  const totalViewers = days.reduce((sum, d) => sum + d.viewers, 0);
  const totalPlayers = days.reduce((sum, d) => sum + d.players, 0);
  const totalShares = days.reduce((sum, d) => sum + d.shares, 0);
  const funnel = {
    viewers: totalViewers,
    players: totalPlayers,
    shares: totalShares,
    cutRate: totalViewers > 0 ? Math.min(1, totalPlayers / totalViewers) : null,
    shareRate: totalPlayers > 0 ? Math.min(1, totalShares / totalPlayers) : null,
  };
  const byRule = new Map<RuleId, { days: number; medianSum: number; medianCount: number; totalPlayers: number }>();
  for (const d of days) {
    const cur = byRule.get(d.ruleId) ?? { days: 0, medianSum: 0, medianCount: 0, totalPlayers: 0 };
    cur.days += 1;
    cur.totalPlayers += d.players;
    if (d.median !== null) {
      cur.medianSum += d.median;
      cur.medianCount += 1;
    }
    byRule.set(d.ruleId, cur);
  }
  const ruleDifficulty = RULE_IDS.flatMap((ruleId) => {
    const agg = byRule.get(ruleId);
    if (!agg) return [];
    return [
      {
        ruleId,
        days: agg.days,
        avgMedian: agg.medianCount > 0 ? agg.medianSum / agg.medianCount : null,
        totalPlayers: agg.totalPlayers,
      },
    ];
  });
  const overview: ModOverviewResponse = {
    type: 'mod-overview',
    today,
    days,
    upcoming,
    pending,
    flags,
    errors,
    failures,
    funnel,
    ruleDifficulty,
    config,
  };
  await ctx.redis.set(keys.overviewCache(), JSON.stringify(overview));
  await ctx.redis.expire(keys.overviewCache(), OVERVIEW_CACHE_SECONDS);
  return overview;
};

export const invalidateOverview = async (ctx: Ctx): Promise<void> => {
  await ctx.redis.del(keys.overviewCache());
};

/**
 * Swaps a day's shape for the next generated variant, or resets it. Allowed for
 * future days, and for today only while nobody has cut it yet (changing the
 * paper under people's cuts would change their scores).
 */
export const swapShape = async (
  ctx: Ctx,
  day: number,
  choice: 'next' | 'reset'
): Promise<{ ok: true; spec: PuzzleSpec; postId: string | null } | Failure> => {
  const today = dayNumberAt(ctx.now());
  if (!Number.isInteger(day) || day < today || day > today + 60) return fail('BAD_REQUEST', 'Pick today or a future day.', 400);
  const config = await getConfig(ctx);
  const tx = await ctx.redis.watch(keys.cuts(day), keys.scores(day), keys.puzzle(day), keys.override(day));
  let players: number;
  let cutCount: number;
  let postId: string | undefined;
  let lockedRule: string | undefined;
  let overrideRaw: string | undefined;
  try {
    [players, cutCount, postId, lockedRule, overrideRaw] = await Promise.all([
      ctx.redis.zCard(keys.scores(day)),
      ctx.redis.hLen(keys.cuts(day)),
      ctx.redis.hGet(keys.puzzle(day), 'postId'),
      ctx.redis.hGet(keys.puzzle(day), 'ruleId'),
      ctx.redis.get(keys.override(day)),
    ]);
  } catch (err) {
    await tx.unwatch().catch(() => undefined);
    throw err;
  }
  if (players > 0 || cutCount > 0) {
    await tx.unwatch();
    return fail('BAD_REQUEST', 'People have already cut this puzzle, so its shape is locked.', 409);
  }
  const current = parseOverride(overrideRaw);
  let next: Override | null = null;
  if (choice === 'next') next = { kind: 'variant', variant: current?.kind === 'variant' ? Math.min(99, current.variant + 1) : 1 };
  const ruleId = isRuleId(lockedRule) ? lockedRule : ruleForDay(day, config.week).id;
  const spec = generatedSpec(day, ruleId, next?.variant ?? 0);
  await tx.multi();
  if (next) await tx.set(keys.override(day), JSON.stringify(next));
  else await tx.del(keys.override(day));
  if (postId) {
    await tx.hSet(keys.puzzle(day), {
      spec: JSON.stringify(spec),
      ruleId: spec.ruleId,
      title: spec.title ?? '',
    });
  }
  const res = await tx.exec().catch(() => null);
  if (!Array.isArray(res) || res.length === 0) {
    return fail('BAD_REQUEST', 'People just started playing this puzzle, so its shape is locked.', 409);
  }
  await invalidateOverview(ctx);
  return { ok: true, spec, postId: postId ?? null };
};

/** A future day's puzzle, for the dashboard's spoiler-gated preview. */
export const previewDay = async (ctx: Ctx, day: number): Promise<{ ok: true; spec: PuzzleSpec } | Failure> => {
  const today = dayNumberAt(ctx.now());
  if (!Number.isInteger(day) || day < 1 || day > today + 60) return fail('BAD_REQUEST', 'Pick a day within the next 60.', 400);
  return { ok: true, spec: await effectiveSpec(ctx, day) };
};

/** Readable rule name for messages. */
export const ruleName = (spec: PuzzleSpec): string => RULES[spec.ruleId].title;

/** For tests and the dashboard: a player's stored cut on a day. */
export const cutOf = async (ctx: Ctx, day: number, userId: string) => parseRecord(await ctx.redis.hGet(keys.cuts(day), userId));
