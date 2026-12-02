import type { ModShape, PublicShape } from '../../shared/api';
import { cleanText } from '../../shared/config';
import { dayNumberAt, weekdayOf } from '../../shared/day';
import type { Point } from '../../shared/geometry';
import { checkDrawnShape, MAX_DRAWN_POINTS, parseSpec } from '../../shared/puzzle';
import { keys } from './keys';
import { getConfig, getOverride, lockSpec, parseOverride, setOverride } from './puzzles';
import { fail, randomId, type Ctx, type Failure, type Player } from './store';

/**
 * Community shapes: players draw an outline, moderators approve or reject it,
 * and approved shapes are scheduled as "Shape of the week" on a future day.
 * Nothing a player draws reaches anyone else without a moderator's approval.
 */

export const SHAPES_PER_DAY = 3;
export const MAX_PENDING = 200;

type Submission = {
  readonly id: string;
  readonly userId: string;
  readonly username: string;
  readonly name: string;
  readonly outline: readonly Point[];
  readonly createdAt: number;
  readonly status: 'pending' | 'approved' | 'rejected';
  readonly day: number | null;
};

const parseStoredOutline = (v: unknown): Point[] | null => {
  if (!Array.isArray(v) || v.length < 3 || v.length > MAX_DRAWN_POINTS) return null;
  const out: Point[] = [];
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== 2) return null;
    const [x, y] = p;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    out.push([x, y]);
  }
  return out;
};

const parseSubmission = (raw: string | null | undefined): Submission | null => {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return null;
    const get = (k: string): unknown => Reflect.get(v, k);
    const id = get('id');
    const userId = get('userId');
    const username = get('username');
    const name = get('name');
    const createdAt = get('createdAt');
    const status = get('status');
    const day = get('day');
    const outline = parseStoredOutline(get('outline'));
    if (typeof id !== 'string' || typeof userId !== 'string' || typeof username !== 'string') return null;
    if (typeof name !== 'string' || typeof createdAt !== 'number' || !outline) return null;
    if (status !== 'pending' && status !== 'approved' && status !== 'rejected') return null;
    return {
      id,
      userId,
      username,
      name,
      outline,
      createdAt,
      status,
      day: typeof day === 'number' ? day : null,
    };
  } catch {
    return null;
  }
};

const toModShape = (s: Submission, votes: number): ModShape => ({
  id: s.id,
  username: s.username,
  name: s.name,
  outline: s.outline,
  createdAt: s.createdAt,
  status: s.status,
  day: s.day,
  votes,
});

const voteCountMap = async (ctx: Ctx, ids: readonly string[]): Promise<Map<string, number>> => {
  if (!ids.length) return new Map();
  const raws = await ctx.redis.hMGet(keys.shapeVoteCount(), [...ids]);
  const out = new Map<string, number>();
  ids.forEach((id, i) => {
    const n = Number(raws[i] ?? 0);
    out.set(id, Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);
  });
  return out;
};

export const submitShape = async (
  ctx: Ctx,
  player: Player,
  rawPoints: unknown,
  rawName: unknown
): Promise<{ ok: true; id: string } | Failure> => {
  const config = await getConfig(ctx);
  if (!config.communityShapes) return fail('UNAVAILABLE', 'This community isn’t taking shapes right now.', 403);
  const check = checkDrawnShape(rawPoints);
  if (!check.ok) return fail('BAD_REQUEST', `That shape won’t work: ${check.reason}.`, 400);
  const today = dayNumberAt(ctx.now());
  if ((await ctx.redis.zCard(keys.shapesPending())) >= MAX_PENDING) {
    return fail('UNAVAILABLE', 'The shape queue is full. Try again after the moderators catch up.', 503);
  }
  const counter = keys.shapesToday(player.userId, today);
  const n = await ctx.redis.incrBy(counter, 1);
  await ctx.redis.expire(counter, 2 * 86_400);
  if (n > SHAPES_PER_DAY) return fail('RATE_LIMITED', `You can send ${SHAPES_PER_DAY} shapes a day.`, 429);
  const submission: Submission = {
    id: randomId(),
    userId: player.userId,
    username: player.username,
    name: cleanText(rawName, 40) || 'Untitled',
    outline: check.outline,
    createdAt: ctx.now(),
    status: 'pending',
    day: null,
  };
  await ctx.redis.hSet(keys.shapes(), { [submission.id]: JSON.stringify(submission) });
  await ctx.redis.zAdd(keys.shapesPending(), { member: submission.id, score: submission.createdAt });
  ctx.log('shape_submitted', { points: submission.outline.length });
  return { ok: true, id: submission.id };
};

const pendingSortedMeta = async (ctx: Ctx, limit: number): Promise<{ id: string; votes: number; createdAt: number }[]> => {
  const entries = await ctx.redis.zRange(keys.shapesPending(), 0, MAX_PENDING - 1, { by: 'rank' });
  if (!entries.length) return [];
  const votes = await voteCountMap(
    ctx,
    entries.map((e) => e.member)
  );
  return entries
    .map((e) => ({ id: e.member, votes: votes.get(e.member) ?? 0, createdAt: e.score }))
    .sort((a, b) => b.votes - a.votes || a.createdAt - b.createdAt)
    .slice(0, limit + 10);
};

export const listPending = async (ctx: Ctx, limit = 50): Promise<ModShape[]> => {
  const meta = await pendingSortedMeta(ctx, limit);
  if (!meta.length) return [];
  const raws = await ctx.redis.hMGet(
    keys.shapes(),
    meta.map((m) => m.id)
  );
  const voteMap = new Map(meta.map((m) => [m.id, m.votes]));
  return raws
    .map(parseSubmission)
    .filter((s): s is Submission => s !== null && s.status === 'pending')
    .map((s) => toModShape(s, voteMap.get(s.id) ?? 0))
    .sort((a, b) => b.votes - a.votes || a.createdAt - b.createdAt)
    .slice(0, limit);
};

export const listPublicPending = async (ctx: Ctx, userId: string | null, limit = 30): Promise<PublicShape[]> => {
  const config = await getConfig(ctx);
  if (!config.communityShapes) return [];
  const meta = await pendingSortedMeta(ctx, limit);
  if (!meta.length) return [];
  const raws = await ctx.redis.hMGet(
    keys.shapes(),
    meta.map((m) => m.id)
  );
  const voteMap = new Map(meta.map((m) => [m.id, m.votes]));
  const subs = raws
    .map(parseSubmission)
    .filter((s): s is Submission => s !== null && s.status === 'pending')
    .map((s) => ({ sub: s, votes: voteMap.get(s.id) ?? 0 }))
    .sort((a, b) => b.votes - a.votes || b.sub.createdAt - a.sub.createdAt)
    .slice(0, limit);
  if (!subs.length) return [];
  const [hiddenFlags, votedFlags] = await Promise.all([
    ctx.redis.hMGet(
      keys.hidden(),
      subs.map((x) => x.sub.userId)
    ),
    userId ? Promise.all(subs.map((x) => ctx.redis.hGet(keys.shapeVotes(x.sub.id), userId))) : Promise.resolve([]),
  ]);
  return subs.map(({ sub, votes: v }, i) => ({
    id: sub.id,
    name: sub.name,
    username: hiddenFlags[i] ? '' : sub.username,
    outline: sub.outline,
    votes: v,
    voted: Boolean(votedFlags[i]),
    mine: sub.userId === userId,
  }));
};

export const toggleShapeVote = async (
  ctx: Ctx,
  id: string,
  userId: string
): Promise<{ ok: true; id: string; votes: number; voted: boolean } | Failure> => {
  const config = await getConfig(ctx);
  if (!config.communityShapes) return fail('UNAVAILABLE', 'This community isn’t taking shapes right now.', 403);
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await ctx.redis.watch(keys.shapes(), keys.shapeVotes(id));
    let rawSub: string | undefined;
    let existing: string | undefined;
    let count: number;
    try {
      [rawSub, existing, count] = await Promise.all([
        ctx.redis.hGet(keys.shapes(), id),
        ctx.redis.hGet(keys.shapeVotes(id), userId),
        ctx.redis.hLen(keys.shapeVotes(id)),
      ]);
    } catch (err) {
      await tx.unwatch().catch(() => undefined);
      throw err;
    }
    const sub = parseSubmission(rawSub);
    if (!sub || sub.status !== 'pending') {
      await tx.unwatch();
      return fail('NOT_FOUND', 'That shape isn’t in the queue any more.', 404);
    }
    const voted = existing === undefined;
    const nextVotes = voted ? count + 1 : Math.max(0, count - 1);
    await tx.multi();
    if (voted) await tx.hSet(keys.shapeVotes(id), { [userId]: '1' });
    else await tx.hDel(keys.shapeVotes(id), [userId]);
    await tx.hSet(keys.shapeVoteCount(), { [id]: String(nextVotes) });
    const execRes = await tx.exec().catch(() => null);
    if (Array.isArray(execRes) && execRes.length > 0) return { ok: true, id, votes: nextVotes, voted };
  }
  return fail('BAD_REQUEST', 'Votes are busy right now. Try again in a moment.', 409);
};

/** Next free day for a community shape: the configured weekday, not yet posted or overridden. */
export const nextShapeDay = async (ctx: Ctx): Promise<number | null> => {
  const config = await getConfig(ctx);
  const today = dayNumberAt(ctx.now());
  for (let d = today + 1; d <= today + 70; d++) {
    if (weekdayOf(d) !== config.shapeOfWeekDay) continue;
    const [override, post] = await Promise.all([getOverride(ctx, d), ctx.redis.hGet(keys.puzzle(d), 'postId')]);
    if (!override && !post) return d;
  }
  return null;
};

export const reviewShape = async (
  ctx: Ctx,
  id: string,
  action: 'approve' | 'reject',
  requestedDay?: number
): Promise<{ ok: true; day: number | null; authorId: string } | Failure> => {
  if (action === 'reject') {
    const tx = await ctx.redis.watch(keys.shapes());
    let submission: Submission | null;
    try {
      submission = parseSubmission(await ctx.redis.hGet(keys.shapes(), id));
    } catch (err) {
      await tx.unwatch().catch(() => undefined);
      throw err;
    }
    if (!submission) {
      await tx.unwatch();
      return fail('NOT_FOUND', 'That shape doesn’t exist any more.', 404);
    }
    if (submission.status !== 'pending') {
      await tx.unwatch();
      return fail('BAD_REQUEST', 'That shape was already reviewed.', 409);
    }
    await tx.multi();
    await tx.hSet(keys.shapes(), { [id]: JSON.stringify({ ...submission, status: 'rejected' }) });
    const res = await tx.exec().catch(() => null);
    if (!Array.isArray(res) || res.length === 0) {
      return fail('BAD_REQUEST', 'That shape was just updated. Refresh and try again.', 409);
    }
    await ctx.redis.zRem(keys.shapesPending(), [id]);
    await Promise.all([ctx.redis.del(keys.shapeVotes(id)), ctx.redis.hDel(keys.shapeVoteCount(), [id])]);
    return { ok: true, day: null, authorId: submission.userId };
  }

  const today = dayNumberAt(ctx.now());
  const day = requestedDay ?? (await nextShapeDay(ctx));
  if (day === null || !Number.isInteger(day) || day <= today || day > today + 90) {
    return fail('BAD_REQUEST', 'Pick a future day within the next 90 days.', 400);
  }

  const tx = await ctx.redis.watch(keys.shapes(), keys.override(day), keys.puzzle(day));
  let submission: Submission | null;
  let postId: string | undefined;
  let existingOverrideRaw: string | undefined;
  let hiddenMark: string | undefined;
  try {
    const [rawSub, pId, ovRaw] = await Promise.all([
      ctx.redis.hGet(keys.shapes(), id),
      ctx.redis.hGet(keys.puzzle(day), 'postId'),
      ctx.redis.get(keys.override(day)),
    ]);
    submission = parseSubmission(rawSub);
    postId = pId;
    existingOverrideRaw = ovRaw;
    hiddenMark = submission ? await ctx.redis.hGet(keys.hidden(), submission.userId) : undefined;
  } catch (err) {
    await tx.unwatch().catch(() => undefined);
    throw err;
  }
  if (!submission) {
    await tx.unwatch();
    return fail('NOT_FOUND', 'That shape doesn’t exist any more.', 404);
  }
  if (submission.status !== 'pending') {
    await tx.unwatch();
    return fail('BAD_REQUEST', 'That shape was already reviewed.', 409);
  }
  if (postId) {
    await tx.unwatch();
    return fail('BAD_REQUEST', 'That day is already posted.', 409);
  }
  if (parseOverride(existingOverrideRaw)) {
    await tx.unwatch();
    return fail('BAD_REQUEST', 'That day already has a custom shape or swap.', 409);
  }

  const credit = hiddenMark !== undefined ? '' : submission.username;
  await tx.multi();
  await tx.hSet(keys.shapes(), { [id]: JSON.stringify({ ...submission, status: 'approved', day }) });
  await tx.set(
    keys.override(day),
    JSON.stringify({
      kind: 'shape',
      shapeId: submission.id,
      outline: submission.outline,
      name: submission.name,
      credit,
    })
  );
  const res = await tx.exec().catch(() => null);
  if (!Array.isArray(res) || res.length === 0) {
    return fail('BAD_REQUEST', 'That shape or day was just updated by someone else.', 409);
  }
  await ctx.redis.zRem(keys.shapesPending(), [id]);
  await Promise.all([ctx.redis.del(keys.shapeVotes(id)), ctx.redis.hDel(keys.shapeVoteCount(), [id])]);
  await ctx.redis.hSetNX(keys.ach(submission.userId), 'shape_maker', String(today));
  ctx.log('shape_approved', { day });
  return { ok: true, day, authorId: submission.userId };
};

/** Removes a player's pending shapes, votes, and credit on approved ones (for data deletion). */
export const forgetShapesBy = async (ctx: Ctx, userId: string): Promise<void> => {
  const pendingIds = (await ctx.redis.zRange(keys.shapesPending(), 0, -1, { by: 'rank' })).map((m) => m.member);
  for (const id of pendingIds) {
    if ((await ctx.redis.hDel(keys.shapeVotes(id), [userId])) > 0) {
      const remaining = await ctx.redis.hLen(keys.shapeVotes(id));
      await ctx.redis.hSet(keys.shapeVoteCount(), { [id]: String(remaining) });
    }
  }
  const all = await ctx.redis.hGetAll(keys.shapes());
  for (const [id, raw] of Object.entries(all)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null || Reflect.get(parsed, 'userId') !== userId) continue;
    const status = Reflect.get(parsed, 'status');
    const day = Reflect.get(parsed, 'day');
    if (status === 'approved' && typeof day === 'number' && Number.isInteger(day) && day >= 1) {
      const override = await getOverride(ctx, day);
      if (override?.kind === 'shape' && override.shapeId === id) {
        await setOverride(ctx, day, { ...override, credit: '' });
      }
      const lockedRaw = await ctx.redis.hGet(keys.puzzle(day), 'spec');
      if (lockedRaw) {
        try {
          const spec = parseSpec(JSON.parse(lockedRaw));
          if (spec && spec.family === 'community' && spec.credit) {
            await lockSpec(ctx, day, { ...spec, credit: null });
          }
        } catch {
          // ignore corrupt spec
        }
      }
    }
    await ctx.redis.hDel(keys.shapes(), [id]);
    await ctx.redis.zRem(keys.shapesPending(), [id]);
    await Promise.all([ctx.redis.del(keys.shapeVotes(id)), ctx.redis.hDel(keys.shapeVoteCount(), [id])]);
  }
};
