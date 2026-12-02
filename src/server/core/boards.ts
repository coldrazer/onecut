import type { BoardEntry, BoardPlace, BoardsResponse, LeagueEntry } from '../../shared/api';
import { dayNumberAt, dayStartMs, shortDate } from '../../shared/day';
import { RULES } from '../../shared/rules';
import { formatError } from '../../shared/share';
import { keys, seasonOf, weekDays, weekOf } from './keys';
import { getConfig, ruleIdFor } from './puzzles';
import { liveStreak, readStats, type Ctx } from './store';

/**
 * Weekly and monthly ("season") boards, the cross-subreddit league, and the
 * text of the weekly recap and season posts.
 */

export const ANONYMOUS = 'Anonymous cutter';
const LEAGUE_TTL = 60 * 86_400;

const entriesFor = async (
  ctx: Ctx,
  pointsKey: string,
  playsKey: string,
  limit: number,
  meId: string | null
): Promise<BoardEntry[]> => {
  const top = await ctx.redis.zRange(pointsKey, 0, limit + 49, { by: 'rank', reverse: true });
  if (!top.length) return [];
  const ids = top.map((t) => t.member);
  const [names, hidden, plays, flags, confirmed] = await Promise.all([
    ctx.redis.hMGet(keys.names(), ids),
    ctx.redis.hMGet(keys.hidden(), ids),
    ctx.redis.hMGet(playsKey, ids),
    ctx.redis.hMGet(keys.flags(), ids),
    ctx.redis.hMGet(keys.confirmedFlags(), ids),
  ]);
  const out: BoardEntry[] = [];
  top.forEach((t, i) => {
    if (flags[i] || confirmed[i] || out.length >= limit) return;
    const anonymous = Boolean(hidden[i]);
    const prev = out[out.length - 1];
    const rank = prev && prev.points === t.score ? prev.rank : out.length + 1;
    out.push({
      rank,
      username: anonymous ? '' : (names[i] ?? 'someone'),
      anonymous,
      points: t.score,
      plays: Number(plays[i] ?? 0),
      me: t.member === meId,
    });
  });
  return out;
};

const placeOn = async (ctx: Ctx, pointsKey: string, playsKey: string, userId: string | null): Promise<BoardPlace | null> => {
  if (!userId) return null;
  const [points, rankAsc, players, plays, flag, confirmed] = await Promise.all([
    ctx.redis.zScore(pointsKey, userId),
    ctx.redis.zRank(pointsKey, userId),
    ctx.redis.zCard(pointsKey),
    ctx.redis.hGet(playsKey, userId),
    ctx.redis.hGet(keys.flags(), userId),
    ctx.redis.hGet(keys.confirmedFlags(), userId),
  ]);
  if (points === undefined || rankAsc === undefined || flag !== undefined || confirmed !== undefined) return null;
  return { rank: players - rankAsc, points, plays: Number(plays ?? 0), players };
};

export const weekPlace = (ctx: Ctx, week: number, userId: string): Promise<BoardPlace | null> =>
  placeOn(ctx, keys.week(week), keys.weekPlays(week), userId);

export const seasonPlace = (ctx: Ctx, season: string, userId: string): Promise<BoardPlace | null> =>
  placeOn(ctx, keys.season(season), keys.seasonPlays(season), userId);

/** Writes a finished day's result for this subreddit into the global league. */
export const recordLeague = async (
  ctx: Ctx,
  day: number,
  subredditName: string,
  median: number,
  players: number,
  minPlayers: number
): Promise<boolean> => {
  if (players < minPlayers) return false;
  try {
    const g = ctx.redis.global;
    await g.zAdd(keys.league(day), { member: subredditName, score: median });
    await g.hSet(keys.leaguePlayers(day), { [subredditName]: String(players) });
    await g.expire(keys.league(day), LEAGUE_TTL);
    await g.expire(keys.leaguePlayers(day), LEAGUE_TTL);
    return true;
  } catch (err) {
    ctx.log('league_failed', { op: 'record', day, message: err instanceof Error ? err.message : String(err) });
    return false;
  }
};

export const leagueFor = async (
  ctx: Ctx,
  day: number,
  subredditName: string
): Promise<{ entries: LeagueEntry[]; mine: LeagueEntry | null }> => {
  if (day < 1) return { entries: [], mine: null };
  try {
    const g = ctx.redis.global;
    const top = await g.zRange(keys.league(day), 0, 9, { by: 'rank' });
    const players = top.length ? await g.hMGet(keys.leaguePlayers(day), top.map((t) => t.member)) : [];
    const entries: LeagueEntry[] = top.map((t, i) => ({
      rank: i + 1,
      subredditName: t.member,
      median: t.score,
      players: Number(players[i] ?? 0),
      mine: t.member === subredditName,
    }));
    let mine = entries.find((e) => e.mine) ?? null;
    if (!mine) {
      const [rank, median] = await Promise.all([g.zRank(keys.league(day), subredditName), g.zScore(keys.league(day), subredditName)]);
      if (rank !== undefined && median !== undefined) {
        const [n] = await g.hMGet(keys.leaguePlayers(day), [subredditName]);
        mine = { rank: rank + 1, subredditName, median, players: Number(n ?? 0), mine: true };
      }
    }
    return { entries, mine };
  } catch (err) {
    ctx.log('league_failed', { op: 'read', day, message: err instanceof Error ? err.message : String(err) });
    return { entries: [], mine: null };
  }
};

export const boardsFor = async (
  ctx: Ctx,
  args: { userId: string | null; subredditName: string }
): Promise<BoardsResponse> => {
  const today = dayNumberAt(ctx.now());
  const week = weekOf(today);
  const season = seasonOf(today);
  const leagueDay = today > 1 ? today - 1 : 0;
  const config = await getConfig(ctx);
  const [weekEntries, weekMe, seasonEntries, seasonMe, league] = await Promise.all([
    entriesFor(ctx, keys.week(week), keys.weekPlays(week), 10, args.userId),
    placeOn(ctx, keys.week(week), keys.weekPlays(week), args.userId),
    entriesFor(ctx, keys.season(season), keys.seasonPlays(season), 10, args.userId),
    placeOn(ctx, keys.season(season), keys.seasonPlays(season), args.userId),
    leagueFor(ctx, leagueDay, args.subredditName),
  ]);
  const { from, to } = weekDays(week);
  return {
    type: 'boards',
    week: { index: week, fromDay: from, toDay: to, entries: weekEntries, me: weekMe },
    season: { key: season, entries: seasonEntries, me: seasonMe },
    league: { day: leagueDay, entries: league.entries, mine: league.mine, minPlayers: config.leagueMinPlayers },
  };
};

/** The finished day's median, from the end-of-day summary or worked out live. */
export const medianFor = async (ctx: Ctx, day: number): Promise<number | null> => {
  const stored = await ctx.redis.hGet(keys.final(day), 'median');
  if (stored !== undefined && Number.isFinite(Number(stored))) return Number(stored);
  const n = await ctx.redis.zCard(keys.scores(day));
  if (n === 0) return null;
  const mid = Math.floor((n - 1) / 2);
  const [m] = await ctx.redis.zRange(keys.scores(day), mid, mid, { by: 'rank' });
  return m?.score ?? null;
};

const displayName = (name: string | undefined, hidden: boolean): string =>
  hidden ? ANONYMOUS : `**${name ?? 'someone'}**`;

const monthName = (key: string): string => {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** The weekly recap post, or null if nobody played that week. */
export const weeklyRecap = async (ctx: Ctx, week: number): Promise<{ title: string; text: string } | null> => {
  const { from, to } = weekDays(week);
  const config = await getConfig(ctx);
  const days: { day: number; players: number; median: number | null; rule: string }[] = [];
  for (let d = from; d <= to; d++) {
    const [players, median, ruleId] = await Promise.all([
      ctx.redis.zCard(keys.scores(d)),
      medianFor(ctx, d),
      ruleIdFor(ctx, d, config),
    ]);
    days.push({ day: d, players, median, rule: RULES[ruleId].title });
  }
  const cuts = days.reduce((s, d) => s + d.players, 0);
  if (cuts === 0) return null;
  const people = await ctx.redis.zCard(keys.week(week));
  const sharpest = await entriesFor(ctx, keys.week(week), keys.weekPlays(week), 5, null);

  // Streaks still going into the new week (prune expired streaks so inactive players don't crowd out active ones).
  const candidates = await ctx.redis.zRange(keys.streaks(), 0, 199, { by: 'rank', reverse: true });
  const candidateIds = candidates.map((c) => c.member);
  const [candNames, candConfirmed] = candidateIds.length
    ? await Promise.all([ctx.redis.hMGet(keys.names(), candidateIds), ctx.redis.hMGet(keys.confirmedFlags(), candidateIds)])
    : [[], []];
  const streaks: { name: string; hidden: boolean; streak: number }[] = [];
  const expired: string[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (!c) continue;
    const stats = await readStats(ctx, c.member);
    const live = liveStreak(stats, to + 1);
    if (live === 0) {
      expired.push(c.member);
      continue;
    }
    if (streaks.length < 5 && live >= 2 && !stats.flagged && !candConfirmed[i]) {
      streaks.push({ name: candNames[i] ?? 'someone', hidden: stats.hidden, streak: live });
    }
  }
  if (expired.length) await ctx.redis.zRem(keys.streaks(), expired);

  const played = days.filter((d) => d.median !== null && d.players > 0);
  const hardest = played.reduce<(typeof played)[number] | null>((a, d) => (!a || (d.median ?? 0) > (a.median ?? 0) ? d : a), null);
  const kindest = played.reduce<(typeof played)[number] | null>((a, d) => (!a || (d.median ?? 0) < (a.median ?? 0) ? d : a), null);

  const lines = [
    `**The week in cuts** ✂️ One Cut #${from}–#${to}`,
    '',
    `${people.toLocaleString('en-US')} ${people === 1 ? 'person' : 'people'} made ${cuts.toLocaleString('en-US')} ${cuts === 1 ? 'cut' : 'cuts'} this week.`,
    '',
    '**Sharpest cutters** (points)',
    '',
    ...sharpest.map((e) => `${e.rank}. ${e.anonymous ? ANONYMOUS : `**${e.username}**`}: ${e.points} pts from ${e.plays} ${e.plays === 1 ? 'cut' : 'cuts'}`),
  ];
  if (streaks.length) {
    lines.push('', '**Longest streaks still going**', '', ...streaks.map((s) => `- ${displayName(s.name, s.hidden)} 🔥 ${s.streak}`));
  }
  if (hardest && kindest && played.length > 1) {
    lines.push(
      '',
      `**Toughest paper:** #${hardest.day} ${hardest.rule} (${shortDate(hardest.day)}), the middle cut was ${formatError(hardest.median ?? 0)} off.  `,
      `**Kindest paper:** #${kindest.day} ${kindest.rule} (${shortDate(kindest.day)}), the middle cut was ${formatError(kindest.median ?? 0)} off.`
    );
  }
  lines.push('', 'New week, new paper. See you at the cutting mat.');
  return { title: `One Cut weekly recap: ${shortDate(from)} – ${shortDate(to)}`, text: lines.join('\n') };
};

export const TROPHIES = ['🏆', '🥈', '🥉'] as const;

export type SeasonWinner = { readonly userId: string; readonly username: string | null; readonly trophy: string };

/**
 * The season (month) results post. Computes winners and post text without
 * mutating player trophies until the post is actually published. Null if nobody played.
 */
export const seasonResults = async (
  ctx: Ctx,
  season: string
): Promise<{ title: string; text: string; winners: SeasonWinner[] } | null> => {
  const players = await ctx.redis.zCard(keys.season(season));
  if (players === 0) return null;
  const top = await ctx.redis.zRange(keys.season(season), 0, 59, { by: 'rank', reverse: true });
  if (!top.length) return null;
  const ids = top.map((t) => t.member);
  const [names, hidden, plays, flags, confirmed] = await Promise.all([
    ctx.redis.hMGet(keys.names(), ids),
    ctx.redis.hMGet(keys.hidden(), ids),
    ctx.redis.hMGet(keys.seasonPlays(season), ids),
    ctx.redis.hMGet(keys.flags(), ids),
    ctx.redis.hMGet(keys.confirmedFlags(), ids),
  ]);
  const ranked = top
    .map((t, i) => ({
      userId: t.member,
      points: t.score,
      name: names[i] ?? null,
      hidden: Boolean(hidden[i]),
      plays: Number(plays[i] ?? 0),
      flagged: Boolean(flags[i] || confirmed[i]),
    }))
    .filter((r) => !r.flagged)
    .slice(0, 10);
  if (!ranked.length) return null;
  const winners: SeasonWinner[] = ranked.slice(0, 3).map((r, i) => ({
    userId: r.userId,
    username: r.name,
    trophy: TROPHIES[i] ?? '🏆',
  }));
  const month = monthName(season);
  const lines = [
    `**${month} season results** ✂️`,
    '',
    `${players.toLocaleString('en-US')} ${players === 1 ? 'player' : 'players'} cut paper this season. Here are the sharpest:`,
    '',
    ...ranked.map(
      (r, i) =>
        `${i < 3 ? `${TROPHIES[i]} ` : `${i + 1}. `}${displayName(r.name ?? undefined, r.hidden)}: ${r.points} pts from ${r.plays} ${r.plays === 1 ? 'cut' : 'cuts'}`
    ),
    '',
    'The top three wear their trophy in their flair this month. A new season starts today, and everyone is back to zero.',
  ];
  return { title: `One Cut: ${month} season results`, text: lines.join('\n'), winners };
};

/** Stores season trophies in Redis (called once the season results post succeeds). */
export const awardSeasonTrophies = async (ctx: Ctx, winners: readonly SeasonWinner[], today: number): Promise<void> => {
  for (const w of winners) {
    await ctx.redis.hSet(keys.user(w.userId), { trophy: w.trophy, trophyUntil: String(today + 31) });
  }
};

/** True on the day a new week starts (Monday, UTC). */
export const isWeekStart = (day: number): boolean => new Date(dayStartMs(day)).getUTCDay() === 1;
/** True on the first day of a month (UTC). */
export const isSeasonStart = (day: number): boolean => new Date(dayStartMs(day)).getUTCDate() === 1;
