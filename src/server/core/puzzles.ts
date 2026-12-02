import { DEFAULT_CONFIG, sanitizeConfig, type GameConfig } from '../../shared/config';
import type { Point } from '../../shared/geometry';
import {
  customSpec,
  generatedSpec,
  parseSpec,
  puzzleFromSpec,
  type Puzzle,
  type PuzzleSpec,
} from '../../shared/puzzle';
import { RULES, isRuleId, ruleForDay, type RuleId } from '../../shared/rules';
import { keys } from './keys';
import type { Ctx } from './store';

/**
 * Which puzzle a day actually uses in this subreddit, in order:
 *   1. the spec locked in when the day's post was created;
 *   2. a moderator's override (another generated variant, or a community shape);
 *   3. the generated puzzle for the weekday's rule in this subreddit's schedule.
 */

export const getConfig = async (ctx: Ctx): Promise<GameConfig> => {
  const raw = await ctx.redis.get(keys.config());
  if (!raw) return DEFAULT_CONFIG;
  try {
    return sanitizeConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_CONFIG;
  }
};

export const saveConfig = async (ctx: Ctx, raw: unknown): Promise<GameConfig> => {
  const current = await getConfig(ctx);
  const merged = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? { ...current, ...raw } : raw;
  const config = sanitizeConfig(merged);
  await ctx.redis.set(keys.config(), JSON.stringify(config));
  ctx.log('config_saved', {});
  return config;
};

export type Override =
  | { readonly kind: 'variant'; readonly variant: number }
  | { readonly kind: 'shape'; readonly shapeId: string; readonly outline: readonly Point[]; readonly name: string; readonly credit: string };

export const parseOverride = (raw: string | undefined): Override | null => {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const kind: unknown = Reflect.get(v, 'kind');
  if (kind === 'variant') {
    const variant: unknown = Reflect.get(v, 'variant');
    return typeof variant === 'number' && Number.isInteger(variant) && variant >= 1 && variant <= 99
      ? { kind, variant }
      : null;
  }
  if (kind === 'shape') {
    const shapeId: unknown = Reflect.get(v, 'shapeId');
    const outline: unknown = Reflect.get(v, 'outline');
    const name: unknown = Reflect.get(v, 'name');
    const credit: unknown = Reflect.get(v, 'credit');
    if (typeof shapeId !== 'string' || typeof name !== 'string' || typeof credit !== 'string') return null;
    if (!Array.isArray(outline) || outline.length < 3) return null;
    const points: Point[] = [];
    for (const p of outline) {
      if (!Array.isArray(p) || p.length !== 2) return null;
      const [x, y] = p;
      if (typeof x !== 'number' || typeof y !== 'number') return null;
      points.push([x, y]);
    }
    return { kind, shapeId, outline: points, name, credit };
  }
  return null;
};

export const describeOverride = (o: Override | null): string | null =>
  o === null ? null : o.kind === 'variant' ? `variant:${o.variant}` : `shape:${o.shapeId}`;

const specFromOverride = (day: number, ruleId: RuleId, o: Override): PuzzleSpec =>
  o.kind === 'variant'
    ? generatedSpec(day, ruleId, o.variant)
    : customSpec(day, ruleId, o.outline, { title: o.name || null, credit: o.credit || null });

/** The rule a day uses: locked at post creation, otherwise from this subreddit's schedule. */
export const ruleIdFor = async (ctx: Ctx, day: number, config?: GameConfig): Promise<RuleId> => {
  const locked = await ctx.redis.hGet(keys.puzzle(day), 'ruleId');
  if (isRuleId(locked)) return locked;
  return ruleForDay(day, (config ?? (await getConfig(ctx))).week).id;
};

export const effectiveSpec = async (ctx: Ctx, day: number, config?: GameConfig): Promise<PuzzleSpec> => {
  const [locked, lockedRule, overrideRaw] = await Promise.all([
    ctx.redis.hGet(keys.puzzle(day), 'spec'),
    ctx.redis.hGet(keys.puzzle(day), 'ruleId'),
    ctx.redis.get(keys.override(day)),
  ]);
  if (locked) {
    try {
      const spec = parseSpec(JSON.parse(locked));
      if (spec && spec.day === day) return spec;
    } catch {
      // fall through to rebuilding it
    }
    ctx.log('spec_unreadable', { day });
  }
  const ruleId = isRuleId(lockedRule) ? lockedRule : ruleForDay(day, (config ?? (await getConfig(ctx))).week).id;
  const override = parseOverride(overrideRaw);
  return override ? specFromOverride(day, ruleId, override) : generatedSpec(day, ruleId);
};

export const effectivePuzzle = async (ctx: Ctx, day: number, config?: GameConfig): Promise<Puzzle> =>
  puzzleFromSpec(await effectiveSpec(ctx, day, config));

/** Locks a day's puzzle in place (called when its post is created). */
export const lockSpec = async (ctx: Ctx, day: number, spec: PuzzleSpec): Promise<void> => {
  await ctx.redis.hSet(keys.puzzle(day), {
    spec: JSON.stringify(spec),
    ruleId: spec.ruleId,
    title: spec.title ?? '',
  });
};

export const setOverride = async (ctx: Ctx, day: number, override: Override | null): Promise<void> => {
  if (override) await ctx.redis.set(keys.override(day), JSON.stringify(override));
  else await ctx.redis.del(keys.override(day));
};

export const getOverride = async (ctx: Ctx, day: number): Promise<Override | null> =>
  parseOverride(await ctx.redis.get(keys.override(day)));

/** Short label for lists ("Halve it", "Christmas", community shape names). */
export const ruleTitle = (ruleId: RuleId): string => RULES[ruleId].title;
