import {
  percentileFor,
  type ArchiveEntry,
  type ArchiveResponse,
  type ChallengeEntry,
  type ChallengeInfo,
  type ClientConfig,
  type Crowd,
  type DayResponse,
  type MyCut,
  type PodiumEntry,
  type PracticeResponse,
  type RivalRecord,
  type StateResponse,
} from '../../shared/api';
import type { AchievementId } from '../../shared/achievements';
import type { GameConfig } from '../../shared/config';
import { dayNumberAt, isPlayableDay } from '../../shared/day';
import type { CutLine } from '../../shared/geometry';
import { heatKey, parseHeatKey, type HeatBin } from '../../shared/heat';
import { checkLines, scoreCut } from '../../shared/puzzle';
import { pointsFor } from '../../shared/rules';
import { shareComment, shareText } from '../../shared/share';
import { medianFor } from './boards';
import { keys, RETENTION_SECONDS } from './keys';
import { firstSeen, flagPlayer, markSeen, suspicion } from './moderation';
import { awardForCut, countPractice, countShare, nextFlair, recordAggregates } from './progress';
import { effectivePuzzle, effectiveSpec, getConfig, ruleIdFor } from './puzzles';
import { claim, isPending, release, settle, type Claim } from './claims';
import {
  TIE_EPSILON,
  fail,
  liveStreak,
  parseLines,
  parseRecord,
  publicStats,
  randomId,
  rankScore,
  readStats,
  type Ctx,
  type Failure,
  type Player,
} from './store';

/** How long a computed crowd (heatmap, podium, median) is reused. */
export const CROWD_CACHE_SECONDS = 15;

export const clientConfig = (c: GameConfig): ClientConfig => ({
  grades: c.grades,
  banner: c.banner,
  communityShapes: c.communityShapes,
  reminders: c.reminders,
  shapeOfWeekDay: c.shapeOfWeekDay,
});

const isCrowd = (v: unknown): v is Crowd =>
  typeof v === 'object' &&
  v !== null &&
  typeof Reflect.get(v, 'players') === 'number' &&
  Array.isArray(Reflect.get(v, 'heat')) &&
  Array.isArray(Reflect.get(v, 'podium'));

const computeCrowd = async (ctx: Ctx, day: number, players: number): Promise<Crowd> => {
  const mid = Math.floor((players - 1) / 2);
  const [heatRaw, top, middle] = await Promise.all([
    ctx.redis.hGetAll(keys.heat(day)),
    ctx.redis.zRange(keys.podium(day), 0, 2, { by: 'rank' }),
    players > 0 ? ctx.redis.zRange(keys.scores(day), mid, mid, { by: 'rank' }) : Promise.resolve([]),
  ]);
  const heat: HeatBin[] = [];
  for (const [key, value] of Object.entries(heatRaw)) {
    const bin = parseHeatKey(key);
    const n = Number(value);
    if (bin && Number.isFinite(n) && n > 0) heat.push({ t: bin.t, r: bin.r, n });
  }
  const ids = top.map((m) => m.member);
  const [records, hidden] = ids.length
    ? await Promise.all([ctx.redis.hMGet(keys.cuts(day), ids), ctx.redis.hMGet(keys.hidden(), ids)])
    : [[], []];
  const podium: PodiumEntry[] = top.map((m, i) => {
    const rec = parseRecord(records[i]);
    const anonymous = Boolean(hidden[i]);
    return {
      rank: i + 1,
      username: anonymous ? '' : (rec?.u ?? 'someone'),
      snoovatar: anonymous ? null : (rec?.a ?? null),
      error: m.score,
      lines: rec?.l ?? [],
      anonymous,
    };
  });
  return { players, heat, podium, median: middle[0]?.score ?? null };
};

/** The crowd for a day, reused for a few seconds so a traffic spike doesn't recompute it per view. */
export const crowdFor = async (ctx: Ctx, day: number, players: number, fresh = false): Promise<Crowd> => {
  if (!fresh) {
    const cached = await ctx.redis.get(keys.crowdCache(day));
    if (cached) {
      try {
        const parsed: unknown = JSON.parse(cached);
        if (isCrowd(parsed)) return parsed;
      } catch {
        // recompute
      }
    }
  }
  const crowd = await computeCrowd(ctx, day, players);
  await ctx.redis.set(keys.crowdCache(day), JSON.stringify(crowd));
  await ctx.redis.expire(keys.crowdCache(day), CROWD_CACHE_SECONDS);
  return crowd;
};

export type Standing = { readonly rank: number; readonly players: number; readonly percentile: number | null };

/** How far either side of a player to look for others shown with the same score. */
const TIE_WINDOW = 200;

const displayBucket = (score: number): string => {
  const err = Math.round(score * 1e4) / 1e4;
  return err < TIE_EPSILON ? '0.00' : err.toFixed(2);
};

/**
 * A player's place. Cuts that display identically at two decimals share a rank,
 * and the percentile counts only players who were strictly worse, so a tie never
 * reads as "everyone else was closer".
 */
export const standingOf = async (ctx: Ctx, day: number, userId: string): Promise<Standing | null> => {
  const [rank0, players] = await Promise.all([ctx.redis.zRank(keys.scores(day), userId), ctx.redis.zCard(keys.scores(day))]);
  if (rank0 === undefined) return null;
  const from = Math.max(0, rank0 - TIE_WINDOW);
  const around = await ctx.redis.zRange(keys.scores(day), from, rank0 + TIE_WINDOW, { by: 'rank' });
  const idx = around.findIndex((m) => m.member === userId);
  if (idx < 0) {
    return { rank: rank0 + 1, players, percentile: percentileFor(rank0 + 1, players) };
  }
  const actualRank0 = from + idx;
  const me = around[idx]?.score;
  let tiedAbove = 0;
  let tiedBelow = 0;
  if (me !== undefined) {
    const myBucket = displayBucket(me);
    around.forEach((m, i) => {
      if (displayBucket(m.score) !== myBucket) return;
      if (i < idx) tiedAbove++;
      else if (i > idx) tiedBelow++;
    });
  }
  const worse = players - 1 - actualRank0 - tiedBelow;
  return {
    rank: actualRank0 - tiedAbove + 1,
    players,
    percentile: players > 1 ? Math.round((100 * Math.max(0, worse)) / (players - 1)) : null,
  };
};

/** True once a day's results comment has been worked out: the podium is final from then on. */
const isClosed = async (ctx: Ctx, day: number): Promise<boolean> =>
  (await ctx.redis.hGet(keys.final(day), 'players')) !== undefined;

export type StateArgs = {
  readonly day: number;
  readonly player: Player | null;
  readonly subredditName: string;
  readonly isMod?: boolean;
  readonly fresh?: boolean;
};

export const getState = async (ctx: Ctx, args: StateArgs): Promise<StateResponse> => {
  const { day, player, subredditName } = args;
  const config = await getConfig(ctx);
  const today = dayNumberAt(ctx.now());
  const [players, todayPostId, spec] = await Promise.all([
    ctx.redis.zCard(keys.scores(day)),
    day < today ? ctx.redis.hGet(keys.puzzle(today), 'postId') : Promise.resolve(undefined),
    effectiveSpec(ctx, day, config),
  ]);
  const base = {
    type: 'state' as const,
    day,
    today,
    todayPostId: todayPostId ?? null,
    subredditName,
    puzzle: spec,
    config: clientConfig(config),
  };
  if (!player) {
    const par = players >= 3 ? await medianFor(ctx, day) : null;
    return { ...base, viewer: null, stats: null, players, par, mine: null, crowd: null };
  }

  const [stats, rawCut, sharedMark] = await Promise.all([
    readStats(ctx, player.userId),
    ctx.redis.hGet(keys.cuts(day), player.userId),
    ctx.redis.hGet(keys.shared(day), player.userId),
  ]);
  const record = parseRecord(rawCut);
  if (!record) await markSeen(ctx, day, player.userId);
  let mine: MyCut | null = null;
  let crowd: Crowd | null = null;
  let count = players;
  if (record) {
    let standing = await standingOf(ctx, day, player.userId);
    if (!standing) {
      // The cut was claimed but its score never landed: put it back.
      ctx.log('score_healed', { day });
      await ctx.redis.zAdd(keys.scores(day), { member: player.userId, score: rankScore(record.e, record.t, day) });
      await ctx.redis.expire(keys.scores(day), RETENTION_SECONDS);
      standing = await standingOf(ctx, day, player.userId);
    }
    count = standing?.players ?? count;
    mine = {
      lines: record.l,
      pieces: record.p,
      error: record.e,
      rank: standing?.rank ?? 1,
      percentile: standing ? standing.percentile : percentileFor(1, count),
      shared: sharedMark !== undefined && !isPending(sharedMark),
      points: record.pt,
    };
    crowd = await crowdFor(ctx, day, count, args.fresh === true);
  }
  const par = count >= 3 ? (crowd ? crowd.median : await medianFor(ctx, day)) : null;
  return {
    ...base,
    viewer: {
      username: player.username,
      snoovatar: player.snoovatar,
      isMod: args.isMod === true,
      hidden: stats.hidden,
      reminders: stats.remind,
    },
    stats: publicStats(stats, today),
    players: count,
    par,
    mine,
    crowd,
  };
};

export type CutResult = {
  readonly ok: true;
  readonly recorded: boolean;
  readonly state: StateResponse;
  readonly flair: string | null;
  readonly achievements: readonly AchievementId[];
  readonly bladesUsed: number;
  /** Heat bins the new cut fell into, for live updates. */
  readonly bins: readonly string[];
};

export const submitCut = async (
  ctx: Ctx,
  args: { day: number; player: Player; lines: unknown; subredditName: string; isMod?: boolean }
): Promise<CutResult | Failure> => {
  const { day, player, subredditName } = args;
  const at = ctx.now();
  if (!isPlayableDay(day, at)) return fail('NOT_A_PUZZLE', 'This puzzle isn’t open.', 404);
  const today = dayNumberAt(at);
  const [deletedMark, practicedMark] = await Promise.all([
    day === today ? ctx.redis.hGet(keys.deletedToday(today), player.userId) : Promise.resolve(undefined),
    day < today ? ctx.redis.hGet(keys.practiced(day), player.userId) : Promise.resolve(undefined),
  ]);
  if (deletedMark !== undefined) {
    return fail('FORBIDDEN', 'You already reset today’s puzzle. Come back tomorrow!', 409);
  }
  if (practicedMark !== undefined) {
    return fail('FORBIDDEN', 'You already viewed or practiced this puzzle, so it can’t be ranked.', 409);
  }
  const config = await getConfig(ctx);
  const puzzle = await effectivePuzzle(ctx, day, config);
  const check = checkLines(args.lines, puzzle.rule, puzzle.pin);
  if (!check.ok) return fail('BAD_CUT', check.reason, 400);
  const score = scoreCut(puzzle, check.lines, config.grades);
  const points = pointsFor(score.error);
  const record = {
    u: player.username,
    a: player.snoovatar,
    l: check.lines,
    p: score.pieces,
    e: score.error,
    t: at,
    pt: points,
  };
  const claimed = await ctx.redis.hSetNX(keys.cuts(day), player.userId, JSON.stringify(record));
  const stateArgs = { day, player, subredditName, fresh: true, isMod: args.isMod === true };
  if (claimed === 0) {
    ctx.log('cut_duplicate', { day });
    return { ok: true, recorded: false, state: await getState(ctx, stateArgs), flair: null, achievements: [], bladesUsed: 0, bins: [] };
  }

  const [before, seenAt, confirmedFlag] = await Promise.all([
    readStats(ctx, player.userId),
    firstSeen(ctx, day, player.userId),
    ctx.redis.hGet(keys.confirmedFlags(), player.userId),
  ]);
  const reason = suspicion(
    { ...before, plays: before.plays + 1, perfects: before.perfects + (score.error <= 0.05 ? 1 : 0) },
    score.error,
    seenAt,
    at
  );
  const flagged = before.flagged || confirmedFlag !== undefined || reason !== null;
  const eligible = player.eligible !== false;
  // After the results comment, late cuts still score but the podium stays as announced.
  const closed = await isClosed(ctx, day);
  const { stats, bladesUsed } = await recordAggregates(ctx, {
    day,
    userId: player.userId,
    username: player.username,
    ruleId: puzzle.rule.id,
    error: score.error,
    points,
    lines: check.lines,
    at,
    podium: eligible && !flagged && !closed,
  });
  const postReason = reason ?? (!before.flagged ? suspicion(stats, score.error, seenAt, at) : null);
  if (postReason && !before.flagged) await flagPlayer(ctx, player.userId, player.username, day, postReason);
  await ctx.redis.del(keys.crowdCache(day));

  const standing = await standingOf(ctx, day, player.userId);
  const players = standing?.players ?? 1;
  const earned = await awardForCut(
    ctx,
    player.userId,
    {
      ruleId: puzzle.rule.id,
      error: score.error,
      streak: stats.streak,
      goodRun: stats.goodRun,
      rulesPlayed: stats.rules,
      percentile: standing?.percentile ?? null,
      players,
    },
    today
  );
  ctx.log('cut_submitted', { day, rule: puzzle.rule.id, error: score.error, streak: stats.streak, flagged: flagged || postReason !== null });
  return {
    ok: true,
    recorded: true,
    state: await getState(ctx, stateArgs),
    flair: nextFlair(stats, today),
    achievements: earned,
    bladesUsed,
    bins: check.lines.map(heatKey).filter((b): b is string => b !== null),
  };
};

/** A share that crashed mid-way can be retried after this long. */
const SHARE_STALE_MS = 60_000;

export const prepareShare = async (
  ctx: Ctx,
  args: { day: number; player: Player; subredditName: string }
): Promise<{ ok: true; comment: string; text: string; claim: Claim } | Failure> => {
  const { day, player, subredditName } = args;
  const record = parseRecord(await ctx.redis.hGet(keys.cuts(day), player.userId));
  if (!record) return fail('NOT_PLAYED', 'Make your cut first.', 409);
  const at = ctx.now();
  const held = await claim(ctx, keys.shared(day), player.userId, SHARE_STALE_MS);
  if (!held) return fail('ALREADY_SHARED', 'You already shared this cut.', 409);
  await ctx.redis.expire(keys.shared(day), RETENTION_SECONDS);
  const config = await getConfig(ctx);
  const [standing, stats, puzzle] = await Promise.all([
    standingOf(ctx, day, player.userId),
    readStats(ctx, player.userId),
    effectivePuzzle(ctx, day, config),
  ]);
  const input = {
    day,
    rule: puzzle.rule,
    pieces: record.p,
    error: record.e,
    streak: liveStreak(stats, dayNumberAt(at)),
    percentile: standing?.percentile ?? null,
    subredditName,
    grades: config.grades,
  };
  return { ok: true, comment: shareComment(input), text: shareText(input), claim: held };
};

export const completeShare = async (ctx: Ctx, c: Claim, userId: string, commentId: string): Promise<AchievementId[]> => {
  const settled = await settle(ctx, c, commentId);
  if (!settled) return [];
  ctx.log('share_posted', {});
  return countShare(ctx, userId, dayNumberAt(ctx.now()));
};

/** Gives the share back after Reddit refused it, without touching a share another request finished. */
export const abortShare = (ctx: Ctx, c: Claim): Promise<void> => release(ctx, c);

const CHALLENGE_TTL = 30 * 86_400;
const CHALLENGE_ID = /^[a-f0-9]{12}$/;
const MAX_CHALLENGE_ENTRIES = 25;

type StoredChallengeEntry = { readonly u: string; readonly e: number; readonly l: readonly CutLine[] };

const parseChallengeEntry = (raw: string | undefined): StoredChallengeEntry | null => {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return null;
    const u = Reflect.get(v, 'u');
    const e = Reflect.get(v, 'e');
    const lines = parseLines(Reflect.get(v, 'l'));
    if (typeof u !== 'string' || typeof e !== 'number' || !Number.isFinite(e) || !lines) return null;
    return { u, e, l: lines };
  } catch {
    return null;
  }
};

const parseRival = (raw: string | undefined): RivalRecord => {
  if (!raw) return { wins: 0, losses: 0, ties: 0 };
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return { wins: 0, losses: 0, ties: 0 };
    const w = Number(Reflect.get(v, 'w') ?? 0);
    const l = Number(Reflect.get(v, 'l') ?? 0);
    const t = Number(Reflect.get(v, 't') ?? 0);
    return {
      wins: Number.isFinite(w) && w >= 0 ? Math.trunc(w) : 0,
      losses: Number.isFinite(l) && l >= 0 ? Math.trunc(l) : 0,
      ties: Number.isFinite(t) && t >= 0 ? Math.trunc(t) : 0,
    };
  } catch {
    return { wins: 0, losses: 0, ties: 0 };
  }
};

const encodeRival = (r: RivalRecord): string => JSON.stringify({ w: r.wins, l: r.losses, t: r.ties });

/** A challenge link for the player's cut: friends who open it see the score to beat. */
export const createChallenge = async (
  ctx: Ctx,
  day: number,
  player: Player
): Promise<{ ok: true; id: string } | Failure> => {
  const record = parseRecord(await ctx.redis.hGet(keys.cuts(day), player.userId));
  if (!record) return fail('NOT_PLAYED', 'Make your cut first.', 409);
  const candidate = randomId();
  await ctx.redis.hSet(keys.challenge(candidate), {
    u: player.userId,
    n: player.username,
    d: String(day),
    e: String(record.e),
  });
  await ctx.redis.hSetNX(
    keys.challengeEntries(candidate),
    player.userId,
    JSON.stringify({ u: player.username, e: record.e, l: record.l })
  );
  await Promise.all([
    ctx.redis.expire(keys.challenge(candidate), CHALLENGE_TTL),
    ctx.redis.expire(keys.challengeEntries(candidate), CHALLENGE_TTL),
  ]);

  const won = (await ctx.redis.hSetNX(keys.myChallenge(day), player.userId, candidate)) === 1;
  let id = candidate;
  if (!won) {
    const existing = await ctx.redis.hGet(keys.myChallenge(day), player.userId);
    if (existing && (await ctx.redis.hGet(keys.challenge(existing), 'u'))) {
      id = existing;
      await ctx.redis.del(keys.challenge(candidate), keys.challengeEntries(candidate));
      await ctx.redis.hSetNX(
        keys.challengeEntries(existing),
        player.userId,
        JSON.stringify({ u: player.username, e: record.e, l: record.l })
      );
      await ctx.redis.expire(keys.challengeEntries(existing), CHALLENGE_TTL);
    } else {
      await ctx.redis.hSet(keys.myChallenge(day), { [player.userId]: candidate });
    }
  }
  await ctx.redis.expire(keys.myChallenge(day), CHALLENGE_TTL);
  return { ok: true, id };
};

export const getChallenge = async (
  ctx: Ctx,
  id: string,
  viewerId: string | null = null
): Promise<ChallengeInfo | Failure> => {
  if (!CHALLENGE_ID.test(id)) return fail('NOT_FOUND', 'That challenge link isn’t valid.', 404);
  const c = await ctx.redis.hGetAll(keys.challenge(id));
  const day = Number(c.d);
  const error = Number(c.e);
  if (!c.u || !c.n || !Number.isInteger(day) || !Number.isFinite(error)) {
    return fail('NOT_FOUND', 'That challenge has expired.', 404);
  }
  const today = dayNumberAt(ctx.now());
  const viewerCut = viewerId ? parseRecord(await ctx.redis.hGet(keys.cuts(day), viewerId)) : null;

  if (viewerId && viewerCut) {
    const existing = await ctx.redis.hGet(keys.challengeEntries(id), viewerId);
    if (!existing && (await ctx.redis.hLen(keys.challengeEntries(id))) < MAX_CHALLENGE_ENTRIES) {
      await ctx.redis.hSetNX(
        keys.challengeEntries(id),
        viewerId,
        JSON.stringify({ u: viewerCut.u, e: viewerCut.e, l: viewerCut.l })
      );
      await ctx.redis.expire(keys.challengeEntries(id), CHALLENGE_TTL);
    }
    await ctx.redis.hSet(keys.joinedChallenges(viewerId), { [id]: '1' });
    await ctx.redis.expire(keys.joinedChallenges(viewerId), CHALLENGE_TTL);

    if (viewerId !== c.u) {
      const pair = [viewerId, c.u].sort().join(':');
      if ((await ctx.redis.hSetNX(keys.rivalRecorded(day), pair, '1')) === 1) {
        await ctx.redis.expire(keys.rivalRecorded(day), RETENTION_SECONDS);
        const diff = viewerCut.e - error;
        const tied = Math.abs(diff) < TIE_EPSILON;
        const viewerWon = !tied && diff < 0;
        for (let attempt = 0; attempt < 5; attempt++) {
          const tx = await ctx.redis.watch(keys.rivals(viewerId), keys.rivals(c.u));
          let mineRaw: string | undefined;
          let oppRaw: string | undefined;
          try {
            [mineRaw, oppRaw] = await Promise.all([
              ctx.redis.hGet(keys.rivals(viewerId), c.u),
              ctx.redis.hGet(keys.rivals(c.u), viewerId),
            ]);
          } catch (err) {
            await tx.unwatch().catch(() => undefined);
            throw err;
          }
          const mine = parseRival(mineRaw);
          const opp = parseRival(oppRaw);
          const nextMine: RivalRecord = tied
            ? { ...mine, ties: mine.ties + 1 }
            : viewerWon
              ? { ...mine, wins: mine.wins + 1 }
              : { ...mine, losses: mine.losses + 1 };
          const nextOpp: RivalRecord = tied
            ? { ...opp, ties: opp.ties + 1 }
            : viewerWon
              ? { ...opp, losses: opp.losses + 1 }
              : { ...opp, wins: opp.wins + 1 };
          await tx.multi();
          await tx.hSet(keys.rivals(viewerId), { [c.u]: encodeRival(nextMine) });
          await tx.hSet(keys.rivals(c.u), { [viewerId]: encodeRival(nextOpp) });
          await tx.expire(keys.rivals(viewerId), RETENTION_SECONDS);
          await tx.expire(keys.rivals(c.u), RETENTION_SECONDS);
          const execRes = await tx.exec().catch(() => null);
          if (Array.isArray(execRes) && execRes.length > 0) break;
        }
      }
    }
  }

  const [hiddenCreator, creatorName, rivalRaw] = await Promise.all([
    ctx.redis.hGet(keys.hidden(), c.u),
    ctx.redis.hGet(keys.names(), c.u),
    viewerId && viewerId !== c.u ? ctx.redis.hGet(keys.rivals(viewerId), c.u) : Promise.resolve(undefined),
  ]);
  const anonymous = hiddenCreator !== undefined || !creatorName;
  const rival = rivalRaw ? parseRival(rivalRaw) : null;

  let entries: ChallengeEntry[] = [];
  if (viewerCut !== null || day < today) {
    if (viewerId && viewerCut === null && day < today) {
      await markPracticed(ctx, day, viewerId);
    }
    // Ensure creator entry exists even for older challenges created before group entries existed.
    if ((await ctx.redis.hGet(keys.challengeEntries(id), c.u)) === undefined) {
      const creatorCut = parseRecord(await ctx.redis.hGet(keys.cuts(day), c.u));
      await ctx.redis.hSetNX(
        keys.challengeEntries(id),
        c.u,
        JSON.stringify({ u: c.n, e: creatorCut?.e ?? error, l: creatorCut?.l ?? [] })
      );
      await ctx.redis.expire(keys.challengeEntries(id), CHALLENGE_TTL);
    }
    const rawEntries = await ctx.redis.hGetAll(keys.challengeEntries(id));
    const parsed = Object.entries(rawEntries)
      .map(([userId, raw]) => {
        const entry = parseChallengeEntry(raw);
        return entry ? { userId, ...entry } : null;
      })
      .filter((x): x is { userId: string } & StoredChallengeEntry => x !== null)
      .sort((a, b) => a.e - b.e);
    if (parsed.length > 0) {
      const userIds = parsed.map((p) => p.userId);
      const [hiddenFlags, liveNames] = await Promise.all([
        ctx.redis.hMGet(keys.hidden(), userIds),
        ctx.redis.hMGet(keys.names(), userIds),
      ]);
      entries = [];
      parsed.forEach((p, idx) => {
        const prev = entries[entries.length - 1];
        const prevRaw = idx > 0 ? parsed[idx - 1] : undefined;
        const tied = prev && prevRaw && displayBucket(p.e) === displayBucket(prevRaw.e);
        const liveName = liveNames[idx];
        const anon = Boolean(hiddenFlags[idx]) || !liveName;
        entries.push({
          rank: tied ? prev.rank : entries.length + 1,
          username: anon ? '' : liveName,
          anonymous: anon,
          error: p.e,
          lines: p.l,
          me: p.userId === viewerId,
        });
      });
    }
  }

  return { type: 'challenge-info', day, username: anonymous ? '' : creatorName, anonymous, error, rival, entries };
};

const markPracticed = async (ctx: Ctx, day: number, userId: string): Promise<void> => {
  if ((await ctx.redis.hSetNX(keys.practiced(day), userId, '1')) === 1) {
    await ctx.redis.expire(keys.practiced(day), RETENTION_SECONDS);
  }
};

/** An unranked cut on a past puzzle (or today's, after the ranked cut). */
export const practice = async (
  ctx: Ctx,
  args: { day: number; player: Player; lines: unknown }
): Promise<PracticeResponse | Failure> => {
  const { day, player } = args;
  const today = dayNumberAt(ctx.now());
  if (!isPlayableDay(day, ctx.now())) return fail('NOT_A_PUZZLE', 'That puzzle doesn’t exist.', 404);
  const existingCut = await ctx.redis.hGet(keys.cuts(day), player.userId);
  if (day === today && !existingCut) {
    return fail('NOT_PLAYED', 'Make today’s ranked cut first.', 409);
  }
  const config = await getConfig(ctx);
  const puzzle = await effectivePuzzle(ctx, day, config);
  const check = checkLines(args.lines, puzzle.rule, puzzle.pin);
  if (!check.ok) return fail('BAD_CUT', check.reason, 400);
  if (day < today && !existingCut) await markPracticed(ctx, day, player.userId);
  const score = scoreCut(puzzle, check.lines, config.grades);
  const { practice: count, earned } = await countPractice(ctx, player.userId, today);
  return { type: 'practice', pieces: score.pieces, error: score.error, achievements: earned, practice: count };
};

/** The last 30 puzzles, with how many played and the viewer's score. */
export const archive = async (ctx: Ctx, userId: string | null): Promise<ArchiveResponse> => {
  const today = dayNumberAt(ctx.now());
  const config = await getConfig(ctx);
  const hist = userId ? await ctx.redis.zRange(keys.hist(userId), 0, -1, { by: 'rank' }) : [];
  const mine = new Map(hist.map((h) => [Number(h.member), h.score]));
  const days: number[] = [];
  for (let d = today - 1; d >= Math.max(1, today - 30); d--) days.push(d);
  const entries: ArchiveEntry[] = await Promise.all(
    days.map(async (day) => {
      const [players, ruleId, title] = await Promise.all([
        ctx.redis.zCard(keys.scores(day)),
        ruleIdFor(ctx, day, config),
        ctx.redis.hGet(keys.puzzle(day), 'title'),
      ]);
      return { day, ruleId, title: title || null, players, myError: mine.get(day) ?? null };
    })
  );
  return { type: 'archive', today, entries };
};

/** One past puzzle for practice: its shape, and the crowd once the day is over or played. */
export const dayView = async (ctx: Ctx, day: number, userId: string | null): Promise<DayResponse | Failure> => {
  if (!isPlayableDay(day, ctx.now())) return fail('NOT_A_PUZZLE', 'That puzzle doesn’t exist.', 404);
  const today = dayNumberAt(ctx.now());
  const [spec, rawCut, players] = await Promise.all([
    effectiveSpec(ctx, day),
    userId ? ctx.redis.hGet(keys.cuts(day), userId) : Promise.resolve(undefined),
    ctx.redis.zCard(keys.scores(day)),
  ]);
  const record = parseRecord(rawCut);
  if (userId && day < today && !record) await markPracticed(ctx, day, userId);
  const crowd = day < today || record ? await crowdFor(ctx, day, players) : null;
  return { type: 'day', puzzle: spec, crowd, myError: record?.e ?? null };
};
