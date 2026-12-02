import type { PuzzleSpec } from '../../shared/puzzle';
import type { AchievementId } from '../../shared/achievements';
import { claim, release, type Claim } from './claims';
import { dayNumberAt } from '../../shared/day';
import { swapShape, modOverview, invalidateOverview, previewDay } from './admin';
import { awardSeasonTrophies, boardsFor, isSeasonStart, isWeekStart, seasonResults, weeklyRecap, type SeasonWinner } from './boards';
import { listPending, listPublicPending, nextShapeDay, reviewShape, submitShape, toggleShapeVote } from './community';
import {
  abortShare,
  archive,
  completeShare,
  createChallenge,
  dayView,
  getChallenge,
  getState,
  practice,
  prepareShare,
  submitCut,
  type StateArgs,
} from './cuts';
import { keys, seasonOf, weekOf } from './keys';
import { clearFlag, confirmFlag, ELIGIBILITY_TTL_MS, listFlags, meetsBar, storeEligibility } from './moderation';
import {
  claimPostCreation,
  claimRecap,
  claimResultsComment,
  claimSeasonPost,
  dayForPost,
  healDue,
  markHealFailure,
  postIdForDay,
  registerPost,
  releaseClaim,
  releasePostClaim,
  settleClaim,
  summarizeDay,
} from './posts';
import { deleteUserData } from './privacy';
import {
  award,
  flairText,
  recordFlair,
  reminderBatch,
  setPrefs,
  setReminder,
  staleFlairs,
  statsView,
  touchFlair,
} from './progress';
import { effectivePuzzle, effectiveSpec, getConfig, saveConfig } from './puzzles';
import type { RedisLike } from './redis';
import { readStats, type Ctx, type Log, type Player } from './store';
import { recordError, recordFailure } from './telemetry';

export { keys } from './keys';
export { RETENTION_SECONDS } from './keys';
export { resultsComment, type DaySummary } from './posts';
export { isFailure, parseRecord, type Failure, type Player } from './store';

export type GameDeps = {
  readonly redis: RedisLike;
  readonly now?: () => number;
  readonly log?: Log;
};

/**
 * All One Cut game state, bound to one subreddit's Redis. It only talks to a
 * RedisLike store, so it runs the same on Reddit, in tests, in the offline
 * scripts and in the local preview. Redis keys are listed in keys.ts.
 */
export const createGame = (deps: GameDeps) => {
  const ctx: Ctx = {
    redis: deps.redis,
    now: deps.now ?? (() => Date.now()),
    log:
      deps.log ??
      ((event: string, data: Record<string, unknown>): void => {
        console.log(JSON.stringify({ evt: event, ...data }));
      }),
  };

  /** Rate limit: at most `limit` calls per minute per user and action. */
  const allow = async (action: string, userId: string, limit: number): Promise<boolean> => {
    const key = keys.rate(action, userId, Math.floor(ctx.now() / 60_000));
    const n = await ctx.redis.incrBy(key, 1);
    // Set every time, so a failure right after the first increment can't leave a counter without one.
    await ctx.redis.expire(key, 120);
    return n <= limit;
  };

  /** The cached eligibility verdict, if it's still fresh. */
  const cachedEligibility = async (userId: string): Promise<boolean | null> => {
    const s = await readStats(ctx, userId);
    return s.elig !== null && ctx.now() - s.eligAt < ELIGIBILITY_TTL_MS ? s.elig : null;
  };

  /** Decides podium eligibility from account age and karma, and remembers it for a day. */
  const decideEligibility = async (userId: string, account: { createdAt: Date; karma: number }): Promise<boolean> => {
    const config = await getConfig(ctx);
    const eligible = meetsBar(account, config, ctx.now());
    await storeEligibility(ctx, userId, eligible);
    return eligible;
  };

  return {
    ctx,
    allow,

    // Play
    getState: (args: StateArgs) => getState(ctx, args),
    submitCut: (args: { day: number; player: Player; lines: unknown; subredditName: string; isMod?: boolean }) =>
      submitCut(ctx, args),
    prepareShare: (args: { day: number; player: Player; subredditName: string }) => prepareShare(ctx, args),
    completeShare: (c: Claim, userId: string, commentId: string): Promise<AchievementId[]> =>
      completeShare(ctx, c, userId, commentId),
    abortShare: (c: Claim) => abortShare(ctx, c),
    createChallenge: (day: number, player: Player) => createChallenge(ctx, day, player),
    getChallenge: (id: string, viewerId: string | null = null) => getChallenge(ctx, id, viewerId),
    practice: (args: { day: number; player: Player; lines: unknown }) => practice(ctx, args),
    archive: (userId: string | null) => archive(ctx, userId),
    dayView: (day: number, userId: string | null) => dayView(ctx, day, userId),
    effectivePuzzle: (day: number) => effectivePuzzle(ctx, day),
    effectiveSpec: (day: number) => effectiveSpec(ctx, day),

    // Progress
    stats: (userId: string) => statsView(ctx, userId),
    setPrefs: (userId: string, prefs: { hidden?: boolean; badge?: AchievementId | null }) => setPrefs(ctx, userId, prefs),
    setReminder: (userId: string, on: boolean) => setReminder(ctx, userId, on),
    reminderBatch: (offset: number, count: number) => reminderBatch(ctx, offset, count),
    recordFlair: (userId: string, text: string, todayOverride?: number) => recordFlair(ctx, userId, text, todayOverride),
    /** Flair text a player should have right now (for badge/trophy changes). */
    /** The flair a player should have now ('' for none) and what the app last set. */
    flairNow: async (userId: string, todayOverride?: number): Promise<{ text: string; current: string }> => {
      const s = await readStats(ctx, userId);
      return { text: flairText(s, todayOverride ?? dayNumberAt(ctx.now())) ?? '', current: s.flair };
    },
    touchFlair: (userId: string, todayOverride?: number) => touchFlair(ctx, userId, todayOverride),
    staleFlairs: (limit?: number, todayOverride?: number) => staleFlairs(ctx, limit, todayOverride),
    award: (userId: string, ids: readonly AchievementId[], day: number) => award(ctx, userId, ids, day),
    deleteUserData: (userId: string) => deleteUserData(ctx, userId),
    cachedEligibility,
    decideEligibility,

    // Boards
    boards: (args: { userId: string | null; subredditName: string }) => boardsFor(ctx, args),
    weeklyRecap: (week: number) => weeklyRecap(ctx, week),
    seasonResults: (season: string) => seasonResults(ctx, season),
    awardSeasonTrophies: (winners: readonly SeasonWinner[], today: number) => awardSeasonTrophies(ctx, winners, today),
    claimRecap: (week: number) => claimRecap(ctx, week),
    claimSeasonPost: (season: string) => claimSeasonPost(ctx, season),
    isWeekStart,
    isSeasonStart,
    weekOf,
    seasonOf,

    // Posts and the daily job
    postIdForDay: (day: number) => postIdForDay(ctx, day),
    claimPostCreation: (day: number) => claimPostCreation(ctx, day),
    releasePostClaim: (c: Claim) => releasePostClaim(ctx, c),
    registerPost: (day: number, postId: string, spec?: PuzzleSpec, postClaim?: Claim) =>
      registerPost(ctx, day, postId, spec, postClaim),
    dayForPost: (postId: string) => dayForPost(ctx, postId),
    summarizeDay: (day: number, subredditName = '', nowToday?: number) => summarizeDay(ctx, day, subredditName, nowToday),
    claimResultsComment: (day: number) => claimResultsComment(ctx, day),
    /** Records the id a claimed comment or post produced. */
    settleClaim: (c: Claim, id: string) => settleClaim(ctx, c, id),
    /** Gives a claim back after a failure so the next run can retry. */
    releaseClaim: (c: Claim) => releaseClaim(ctx, c),
    healDue: () => healDue(ctx),
    markHealFailure: (day: number) => markHealFailure(ctx, day),
    claimFlairSweep: () => claim(ctx, keys.flairSweepLock(), 'owner', 2 * 60_000),
    releaseFlairSweep: (c: Claim) => release(ctx, c),

    // Community shapes
    submitShape: (player: Player, points: unknown, name: unknown) => submitShape(ctx, player, points, name),
    listPending: () => listPending(ctx),
    listPublicPending: (userId: string | null) => listPublicPending(ctx, userId),
    toggleShapeVote: async (id: string, userId: string) => {
      const res = await toggleShapeVote(ctx, id, userId);
      if (res.ok) await invalidateOverview(ctx);
      return res;
    },
    reviewShape: (id: string, action: 'approve' | 'reject', day?: number) => reviewShape(ctx, id, action, day),
    nextShapeDay: () => nextShapeDay(ctx),

    // Moderators
    config: () => getConfig(ctx),
    saveConfig: async (raw: unknown) => {
      const saved = await saveConfig(ctx, raw);
      await invalidateOverview(ctx);
      return saved;
    },
    modOverview: (fresh = false) => modOverview(ctx, fresh),
    invalidateOverview: () => invalidateOverview(ctx),
    swapShape: (day: number, choice: 'next' | 'reset') => swapShape(ctx, day, choice),
    previewDay: (day: number) => previewDay(ctx, day),
    listFlags: () => listFlags(ctx),
    confirmFlag: async (userId: string) => {
      const ok = await confirmFlag(ctx, userId);
      await invalidateOverview(ctx);
      return ok;
    },
    clearFlag: async (userId: string) => {
      const ok = await clearFlag(ctx, userId);
      await invalidateOverview(ctx);
      return ok;
    },

    // Ops
    recordError: (report: { kind: string; where: string; message: string }) => recordError(ctx, report),
    recordFailure: (kind: string) => recordFailure(ctx, kind),
  };
};

export type Game = ReturnType<typeof createGame>;
