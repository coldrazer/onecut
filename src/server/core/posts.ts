import { dayNumberAt, dayStartMs } from '../../shared/day';
import type { PuzzleSpec } from '../../shared/puzzle';
import { formatError } from '../../shared/share';
import { medianFor, recordLeague } from './boards';
import { keys } from './keys';
import { claim, release, settle, type Claim } from './claims';
import { award, nextFlair } from './progress';
import { effectiveSpec, getConfig, lockSpec } from './puzzles';
import { parseRecord, readStats, type Ctx } from './store';

/** Daily posts, end-of-day summaries and once-only claims for scheduled posts. */

export const postIdForDay = async (ctx: Ctx, day: number): Promise<string | null> =>
  (await ctx.redis.hGet(keys.puzzle(day), 'postId')) ?? null;

/** How long a crashed holder blocks others: long enough for a slow Reddit call. */
const POST_CLAIM_STALE_MS = 2 * 60_000;
const COMMENT_CLAIM_STALE_MS = 10 * 60_000;

/** One caller per day gets to create the post, so we never double-post. Null if someone else is on it. */
export const claimPostCreation = async (ctx: Ctx, day: number): Promise<Claim | null> => {
  const c = await claim(ctx, keys.postLock(day), 'owner', POST_CLAIM_STALE_MS);
  if (c) await ctx.redis.expire(keys.postLock(day), 2 * 86_400);
  return c;
};

export const releasePostClaim = (ctx: Ctx, c: Claim): Promise<void> => release(ctx, c);

/** Records the day's post and locks its puzzle so later schedule changes can't alter it. */
export const registerPost = async (
  ctx: Ctx,
  day: number,
  postId: string,
  spec?: PuzzleSpec,
  postClaim?: Claim
): Promise<void> => {
  await lockSpec(ctx, day, spec ?? (await effectiveSpec(ctx, day)));
  await ctx.redis.hSet(keys.puzzle(day), { postId, createdAt: String(ctx.now()) });
  await ctx.redis.set(keys.postDay(postId), String(day));
  if (postClaim) await settle(ctx, postClaim, postId);
  ctx.log('puzzle_created', { day, postId });
};

export const dayForPost = async (ctx: Ctx, postId: string): Promise<number | null> => {
  const raw = await ctx.redis.get(keys.postDay(postId));
  const day = Number(raw);
  return raw !== undefined && Number.isInteger(day) && day >= 1 ? day : null;
};

/** Grace period after midnight before a visit may create the day's missing post. */
export const HEAL_AFTER_MS = 5 * 60_000;
export const HEAL_RETRY_MS = 2 * 60_000;

/** True when today's post is missing, the scheduler had its chance, and we haven't just failed. */
export const healDue = async (ctx: Ctx): Promise<number | null> => {
  const now = ctx.now();
  const today = dayNumberAt(now);
  if (now - dayStartMs(today) < HEAL_AFTER_MS) return null;
  if (await postIdForDay(ctx, today)) return null;
  const lastFail = Number(await ctx.redis.get(keys.heal(today)));
  if (Number.isFinite(lastFail) && lastFail > 0 && now - lastFail < HEAL_RETRY_MS) return null;
  return today;
};

export const markHealFailure = async (ctx: Ctx, day: number): Promise<void> => {
  await ctx.redis.set(keys.heal(day), String(ctx.now()));
  await ctx.redis.expire(keys.heal(day), 86_400);
};

export type DaySummary = {
  readonly day: number;
  readonly players: number;
  readonly median: number;
  /** Sharpest eligible, unflagged player, if any. */
  readonly champion: { readonly userId: string; readonly username: string; readonly error: number } | null;
  /** Flair change for the champion ('' removes it), or null if unchanged. */
  readonly championFlair: string | null;
  readonly league: boolean;
};

/** End-of-day numbers for a finished puzzle; crowns the champion and enters the league. */
export const summarizeDay = async (
  ctx: Ctx,
  day: number,
  subredditName: string,
  nowToday?: number
): Promise<DaySummary | null> => {
  const existingFinal = await ctx.redis.hGetAll(keys.final(day));
  const storedPlayers = Number(existingFinal.players);
  const storedMedian = Number(existingFinal.median);
  const hasSnapshot =
    existingFinal.players !== undefined &&
    existingFinal.median !== undefined &&
    Number.isFinite(storedPlayers) &&
    Number.isFinite(storedMedian);

  const players = hasSnapshot ? storedPlayers : await ctx.redis.zCard(keys.scores(day));
  if (players === 0) return null;
  const config = await getConfig(ctx);
  const [median, [first]] = await Promise.all([
    hasSnapshot ? Promise.resolve(storedMedian) : medianFor(ctx, day),
    ctx.redis.zRange(keys.podium(day), 0, 0, { by: 'rank' }),
  ]);
  const mid = median ?? 0;
  if (!hasSnapshot) {
    await ctx.redis.hSet(keys.final(day), { median: String(mid), players: String(players) });
  }
  const league = subredditName ? await recordLeague(ctx, day, subredditName, mid, players, config.leagueMinPlayers) : false;
  if (!first) return { day, players, median: mid, champion: null, championFlair: null, league };
  const record = parseRecord(await ctx.redis.hGet(keys.cuts(day), first.member));
  const stats = await readStats(ctx, first.member);
  const crowned = day > stats.champDay ? { ...stats, champDay: day } : stats;
  if (crowned !== stats) await ctx.redis.hSet(keys.user(first.member), { champDay: String(day) });
  await award(ctx, first.member, ['champion'], day);
  return {
    day,
    players,
    median: mid,
    champion: { userId: first.member, username: record?.u ?? '', error: first.score },
    championFlair: nextFlair(crowned, nowToday ?? dayNumberAt(ctx.now())),
    league,
  };
};

export const resultsComment = (s: DaySummary, championHidden = false): string =>
  [
    `**One Cut #${s.day}: final results** ✂️`,
    '',
    `- **${s.players.toLocaleString('en-US')}** ${s.players === 1 ? 'player' : 'players'} made their cut`,
    `- Median cut: **${formatError(s.median)}** off perfect`,
    ...(s.champion
      ? [
          `- 👑 Sharpest cut: ${championHidden || !s.champion.username ? 'an anonymous cutter' : `**${s.champion.username}**`}, ${formatError(s.champion.error)} off`,
        ]
      : []),
    '',
    'You can still cut this one, but the podium is final. Today’s puzzle is up: keep your streak going!',
  ].join('\n');

/** The one caller allowed to post a day's results comment, or null. Settle or release it. */
export const claimResultsComment = (ctx: Ctx, day: number): Promise<Claim | null> =>
  claim(ctx, keys.final(day), 'commentId', COMMENT_CLAIM_STALE_MS);

export const claimRecap = (ctx: Ctx, week: number): Promise<Claim | null> =>
  claim(ctx, keys.recap(week), 'post', COMMENT_CLAIM_STALE_MS);

export const claimSeasonPost = (ctx: Ctx, season: string): Promise<Claim | null> =>
  claim(ctx, keys.seasonPost(season), 'post', COMMENT_CLAIM_STALE_MS);

/** Records what a claim produced (a comment or post id). */
export const settleClaim = (ctx: Ctx, c: Claim, id: string): Promise<boolean> => settle(ctx, c, id);

/** Gives a claim back after a failure so the next run can retry. */
export const releaseClaim = (ctx: Ctx, c: Claim): Promise<void> => release(ctx, c);
