import { beforeEach, describe, expect, it } from 'vitest';
import { dayNumberAt, DAY_MS, dayStartMs } from '../../shared/day';
import type { CutLine } from '../../shared/geometry';
import { puzzleForDay, perfectLineFor, scoreCut, type Puzzle } from '../../shared/puzzle';
import { createGame, isFailure, keys, parseRecord, resultsComment, type Player } from './game';
import { createMemoryGlobal, createMemoryRedis, type MemoryRedis } from './memoryRedis';

const START = Date.UTC(2026, 11, 1, 12); // puzzle #9, a Tuesday ("Through the pin")
const SUB = 'OneCutGame';

const player = (n: number, eligible: boolean | null = true): Player => ({
  userId: `t2_user${n}`,
  username: `player${n}`,
  snoovatar: null,
  eligible,
});

/** Valid lines for any day's puzzle: through the pin, two cuts, or one vertical cut. */
const linesFor = (puzzle: Puzzle, offset = 0): CutLine[] => {
  if (puzzle.rule.pin && puzzle.pin) {
    const [px, py] = puzzle.pin;
    const a = Math.PI / 2 + offset * 4;
    return [[px - Math.cos(a) * 0.3, py - Math.sin(a) * 0.3, px + Math.cos(a) * 0.3, py + Math.sin(a) * 0.3]];
  }
  if (puzzle.rule.lines === 2) {
    return [
      [0.5 + offset, 0, 0.5 + offset, 1],
      [0, 0.5, 1, 0.5],
    ];
  }
  return [[0.5 + offset, 0, 0.5 + offset, 1]];
};

let clock = START;
let redis: MemoryRedis;
let events: string[];
let game: ReturnType<typeof createGame>;

beforeEach(() => {
  clock = START;
  redis = createMemoryRedis(() => clock);
  events = [];
  game = createGame({ redis, now: () => clock, log: (e) => events.push(e) });
});

const today = (): number => dayNumberAt(clock);

/** Opens the puzzle like a real client, waits a few seconds, then cuts. */
const cut = async (p: Player, offset = 0, day = today()) => {
  await game.getState({ day, player: p, subredditName: SUB });
  clock += 5000;
  const res = await game.submitCut({ day, player: p, lines: linesFor(puzzleForDay(day), offset), subredditName: SUB });
  if (!res.ok) throw new Error(`${res.code}: ${res.message}`);
  return res;
};

describe('state', () => {
  it('shows no spoilers to someone who has not cut', async () => {
    await cut(player(1));
    const s = await game.getState({ day: today(), player: player(2), subredditName: SUB });
    expect(s.players).toBe(1);
    expect(s.mine).toBeNull();
    expect(s.crowd).toBeNull();
    expect(s.viewer?.username).toBe('player2');
    expect(s.puzzle.ruleId).toBe('pin');
    expect(s.puzzle.pin).not.toBeNull();
    expect(s.config.grades).toHaveLength(5);
  });

  it('works for logged-out viewers', async () => {
    const s = await game.getState({ day: today(), player: null, subredditName: SUB });
    expect(s.viewer).toBeNull();
    expect(s.day).toBe(9);
  });

  it('points older puzzles at today’s post', async () => {
    await game.registerPost(9, 't3_today');
    expect((await game.getState({ day: 8, player: null, subredditName: SUB })).todayPostId).toBe('t3_today');
  });

  it('remembers when a player first opened the puzzle', async () => {
    await game.getState({ day: today(), player: player(1), subredditName: SUB });
    clock += 60_000;
    await game.getState({ day: today(), player: player(1), subredditName: SUB });
    expect(Number(await redis.hGet(keys.seen(today()), 't2_user1'))).toBe(START);
  });
});

describe('cutting', () => {
  it('records one cut with points, a podium and a heatmap', async () => {
    const res = await cut(player(1), 0.01);
    expect(res.recorded).toBe(true);
    expect(res.state.mine?.rank).toBe(1);
    expect(res.state.mine?.points).toBeGreaterThan(0);
    expect(res.state.crowd?.podium[0]?.lines).toHaveLength(1);
    expect(res.state.crowd?.heat).toHaveLength(1);
    expect(res.achievements).toContain('first_cut');
    expect(res.bins).toHaveLength(1);
  });

  it('enforces the pin', async () => {
    await game.getState({ day: today(), player: player(1), subredditName: SUB });
    const bad = await game.submitCut({ day: today(), player: player(1), lines: [[0.01, 0, 0.01, 1]], subredditName: SUB });
    expect(bad.ok).toBe(false);
    if (isFailure(bad)) expect(bad.message).toContain('pin');
  });

  it('keeps the first cut when a player tries again', async () => {
    const first = await cut(player(1));
    const second = await cut(player(1), 0.2);
    expect(second.recorded).toBe(false);
    expect(second.state.mine?.error).toBe(first.state.mine?.error);
  });

  it('records exactly one cut when the same player submits in parallel', async () => {
    await game.getState({ day: today(), player: player(1), subredditName: SUB });
    clock += 5000;
    const puzzle = puzzleForDay(today());
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        game.submitCut({ day: today(), player: player(1), lines: linesFor(puzzle, i / 100), subredditName: SUB })
      )
    );
    expect(results.filter((r) => r.ok && r.recorded)).toHaveLength(1);
    expect(await redis.zCard(keys.scores(today()))).toBe(1);
    expect((await redis.hGetAll(keys.user('t2_user1'))).plays).toBe('1');
  });

  it('ranks a crowd and keeps percentiles in order', async () => {
    for (let i = 0; i < 30; i++) await cut(player(i), (i - 15) / 200);
    const states = await Promise.all(
      Array.from({ length: 30 }, (_, i) => game.getState({ day: today(), player: player(i), subredditName: SUB }))
    );
    const byRank = states.map((x) => x.mine).sort((a, b) => (a?.rank ?? 0) - (b?.rank ?? 0));
    expect(byRank[0]?.percentile).toBe(100);
    expect(byRank[29]?.percentile).toBe(0);
    const podium = states[0]?.crowd?.podium ?? [];
    expect(podium.map((p) => p.error)).toEqual([...podium.map((p) => p.error)].sort((a, b) => a - b));
  });

  it('retries aborted transactions and falls back without double counting', async () => {
    redis.failNextExecs(2);
    await cut(player(1));
    expect(events.filter((e) => e === 'tx_retry')).toHaveLength(2);
    redis.failNextExecs(3);
    await cut(player(2), 0.1);
    expect(events).toContain('tx_fallback');
    expect(await redis.zCard(keys.scores(today()))).toBe(2);
  });

  it('heals a cut whose score went missing', async () => {
    await cut(player(1));
    await redis.del(keys.scores(today()));
    const s = await game.getState({ day: today(), player: player(1), subredditName: SUB });
    expect(s.mine?.rank).toBe(1);
    expect(events).toContain('score_healed');
  });

  it('reuses the crowd for a few seconds, then refreshes', async () => {
    await cut(player(1));
    await game.getState({ day: today(), player: player(1), subredditName: SUB }); // fills the cache
    await cut(player(2), 0.05); // a cut clears it…
    const fresh = await game.getState({ day: today(), player: player(1), subredditName: SUB });
    expect(fresh.crowd?.players).toBe(2);
    // …but plain views reuse it.
    await redis.zAdd(keys.scores(today()), { member: 'ghost', score: 50 });
    const cached = await game.getState({ day: today(), player: player(1), subredditName: SUB });
    expect(cached.crowd?.players).toBe(2);
    clock += 16_000;
    const later = await game.getState({ day: today(), player: player(1), subredditName: SUB });
    expect(later.crowd?.players).toBe(3);
  });
});

describe('streaks, spare blades and badges', () => {
  it('earns a spare blade every 7 days and spends it on a missed day', async () => {
    const p = player(1);
    for (let i = 0; i < 7; i++) {
      await cut(p);
      if (i < 6) clock = dayStartMs(today() + 1) + 12 * 3_600_000;
    }
    let s = await game.getState({ day: today(), player: p, subredditName: SUB });
    expect(s.stats).toMatchObject({ streak: 7, blades: 1 });
    clock = dayStartMs(today() + 2) + 12 * 3_600_000; // skip a day
    s = await game.getState({ day: today(), player: p, subredditName: SUB });
    expect(s.stats?.streak).toBe(7); // protected by the blade
    const back = await cut(p);
    expect(back.bladesUsed).toBe(1);
    expect(back.state.stats).toMatchObject({ streak: 8, blades: 0 });
    expect((await game.stats(p.userId)).achievements.map((a) => a.id)).toContain('surgeon');
  });

  it('breaks a streak after a gap with no blades, and ignores late plays of older puzzles', async () => {
    const p = player(1);
    await cut(p); // #9
    clock += DAY_MS;
    await cut(p); // #10
    clock += 3 * DAY_MS; // now #13
    expect((await game.getState({ day: today(), player: p, subredditName: SUB })).stats?.streak).toBe(0);
    const yesterday = await cut(p, 0, today() - 1); // #12 played late still counts for #12
    expect(yesterday.state.stats?.streak).toBe(1);
    const back = await cut(p); // #13
    expect(back.state.stats?.streak).toBe(2);
    const old = await cut(p, 0, 11); // older than the last day played: streak untouched
    expect(old.state.stats?.streak).toBe(2);
    expect(old.state.stats?.plays).toBe(5);
  });

  it('gives streak flair on the third day', async () => {
    const p = player(1);
    await cut(p);
    clock += DAY_MS;
    await cut(p);
    clock += DAY_MS;
    const third = await cut(p);
    expect(third.flair).toBe('✂️ Sharp · 🔥3');
  });

  it('lets players choose a badge for their flair, only from badges they own', async () => {
    const p = player(1);
    await cut(p);
    const prefs = await game.setPrefs(p.userId, { badge: 'first_cut' });
    expect(prefs.badge).toBe('first_cut');
    expect((await game.flairNow(p.userId)).text).toBe('✂️ One Cut · 🔥1');
    const nope = await game.setPrefs(p.userId, { badge: 'laser' });
    expect(nope.badge).toBeNull();
  });
});

describe('boards and the league', () => {
  it('adds points to the week and the season', async () => {
    await cut(player(1), 0);
    await cut(player(2), 0.15);
    const boards = await game.boards({ userId: 't2_user2', subredditName: SUB });
    expect(boards.week.entries).toHaveLength(2);
    expect(boards.week.entries[0]?.points).toBeGreaterThanOrEqual(boards.week.entries[1]?.points ?? 0);
    expect(boards.week.me?.plays).toBe(1);
    expect(boards.season.key).toBe('2026-12');
    expect(boards.season.me?.points).toBeGreaterThan(0);
  });

  it('hides players who asked to be hidden', async () => {
    await cut(player(1));
    await game.setPrefs('t2_user1', { hidden: true });
    const boards = await game.boards({ userId: null, subredditName: SUB });
    expect(boards.week.entries[0]).toMatchObject({ anonymous: true, username: '' });
    const s = await game.getState({ day: today(), player: player(2), subredditName: SUB });
    expect(s.viewer?.hidden).toBe(false);
  });

  it('enters finished days into a league shared by every subreddit', async () => {
    const global = createMemoryGlobal(() => clock);
    const other = createGame({ redis: createMemoryRedis(() => clock, global), now: () => clock, log: () => undefined });
    const mine = createGame({ redis: createMemoryRedis(() => clock, global), now: () => clock, log: () => undefined });
    const play = async (g: typeof mine, n: number, offset: number) => {
      await g.getState({ day: 9, player: player(n), subredditName: 'x' });
      clock += 5000;
      await g.submitCut({ day: 9, player: player(n), lines: linesFor(puzzleForDay(9), offset), subredditName: 'x' });
    };
    for (let i = 0; i < 5; i++) await play(mine, i, 0.001 * i);
    for (let i = 0; i < 5; i++) await play(other, i, 0.05 + 0.01 * i);
    clock = dayStartMs(10) + 3_600_000;
    expect((await mine.summarizeDay(9, 'mine'))?.league).toBe(true);
    expect((await other.summarizeDay(9, 'other'))?.league).toBe(true);
    const boards = await mine.boards({ userId: null, subredditName: 'mine' });
    expect(boards.league.day).toBe(9);
    expect(boards.league.entries.map((e) => e.subredditName)).toContain('other');
    expect(boards.league.mine?.subredditName).toBe('mine');
  });

  it('writes a weekly recap and season results with trophies', async () => {
    clock = dayStartMs(12) + 12 * 3_600_000; // Friday of week 2
    for (let d = 0; d < 3; d++) {
      for (let i = 1; i <= 3; i++) await cut(player(i), 0.02 * i);
      clock += DAY_MS;
    }
    // Now Monday #15: the recap covers #8–#14.
    expect(game.isWeekStart(today())).toBe(true);
    const recap = await game.weeklyRecap(game.weekOf(14));
    expect(recap?.title).toContain('weekly recap');
    expect(recap?.text).toContain('**player1**');
    expect(recap?.text).toContain('🔥 3');
    const season = await game.seasonResults('2026-12');
    expect(season?.winners.map((w) => w.trophy)).toEqual(['🏆', '🥈', '🥉']);
    expect((await game.flairNow(season?.winners[0]?.userId ?? '')).text).not.toContain('🏆');
    if (season) await game.awardSeasonTrophies(season.winners, today());
    expect((await game.flairNow(season?.winners[0]?.userId ?? '')).text).toContain('🏆');
    const recapClaim = await game.claimRecap(2);
    expect(recapClaim).not.toBeNull();
    expect(await game.claimRecap(2)).toBeNull();
  });
});

describe('fairness', () => {
  it('only moves streaks for today’s or yesterday’s puzzle, so old posts can’t be farmed', async () => {
    clock = dayStartMs(30) + 12 * 3_600_000;
    const p = player(1);
    for (let d = 1; d <= 30; d++) await cut(p, 0, d);
    const s = await game.getState({ day: 30, player: p, subredditName: SUB });
    expect(s.stats?.plays).toBe(30);
    expect(s.stats?.streak).toBeLessThanOrEqual(2);
  });

  it('gives tied cuts the same rank, earlier cut first on the podium', async () => {
    await cut(player(1), 0.03);
    clock += 60_000;
    await cut(player(2), 0.03); // the same line, a minute later
    await cut(player(3), 0.2);
    const [a, b] = await Promise.all([
      game.getState({ day: 9, player: player(1), subredditName: SUB, fresh: true }),
      game.getState({ day: 9, player: player(2), subredditName: SUB }),
    ]);
    expect(a.mine?.rank).toBe(1);
    expect(b.mine?.rank).toBe(1);
    expect(a.mine?.percentile).toBe(b.mine?.percentile);
    expect(a.crowd?.podium.map((e) => e.username).slice(0, 2)).toEqual(['player1', 'player2']);
    expect(a.crowd?.podium[0]?.error).toBeCloseTo(a.mine?.error ?? 0, 5);
  });

  it('keeps the podium as announced once a day’s results are out', async () => {
    await cut(player(1), 0.1);
    clock = dayStartMs(10) + 60_000;
    await game.summarizeDay(9, SUB);
    const late = await cut(player(2), 0, 9);
    expect(late.state.mine?.rank).toBe(1); // still ranked…
    const s = await game.getState({ day: 9, player: player(2), subredditName: SUB, fresh: true });
    expect(s.crowd?.podium.map((e) => e.username)).toEqual(['player1']); // …but not on the podium
  });

  it('never overwrites flair, a crown or preferences when recording a cut', async () => {
    const p = player(1);
    await cut(p);
    await game.recordFlair(p.userId, '👑 One Cut · 🔥1');
    await game.setPrefs(p.userId, { badge: 'first_cut', hidden: true });
    await redis.hSet(keys.user(p.userId), { champDay: '9' });
    clock += DAY_MS;
    await cut(p);
    const raw = await redis.hGetAll(keys.user(p.userId));
    expect(raw).toMatchObject({ flair: '👑 One Cut · 🔥1', badge: 'first_cut', hidden: '1', champDay: '9', streak: '2' });
  });
});

describe('flair upkeep', () => {
  it('removes flair once the crown runs out, and finds players who stopped playing', async () => {
    const p = player(1);
    await cut(p);
    await redis.hSet(keys.user(p.userId), { champDay: '9' });
    await game.recordFlair(p.userId, '👑 One Cut · 🔥1');
    expect((await game.flairNow(p.userId)).text).toBe('👑 One Cut · 🔥1');
    expect(await game.staleFlairs()).toEqual([]);
    clock += 3 * DAY_MS;
    expect(await game.staleFlairs()).toEqual([{ userId: p.userId, username: 'player1' }]);
    expect((await game.flairNow(p.userId)).text).toBe(''); // crown and streak both gone
    await game.recordFlair(p.userId, '');
    expect(await game.staleFlairs()).toEqual([]);
  });
});

describe('claims', () => {
  it('lets a stale claim be taken over, but never a fresh one', async () => {
    const first = await game.claimPostCreation(20);
    expect(first).not.toBeNull();
    expect(await game.claimPostCreation(20)).toBeNull();
    clock += 3 * 60_000; // the holder crashed
    const second = await game.claimPostCreation(20);
    expect(second).not.toBeNull();
    // The crashed holder waking up can't release the new holder's claim.
    if (first) await game.releasePostClaim(first);
    expect(await game.claimPostCreation(20)).toBeNull();
  });

  it('a failed share gives back only its own claim', async () => {
    await cut(player(1));
    const a = await game.prepareShare({ day: 9, player: player(1), subredditName: SUB });
    if (!a.ok) throw new Error('expected a share');
    expect((await game.prepareShare({ day: 9, player: player(1), subredditName: SUB })).ok).toBe(false);
    clock += 61_000; // a retry after the first request hung
    const b = await game.prepareShare({ day: 9, player: player(1), subredditName: SUB });
    if (!b.ok) throw new Error('expected a retry');
    await game.completeShare(b.claim, 't2_user1', 't1_done');
    await game.abortShare(a.claim); // the slow first request finally fails
    const s = await game.getState({ day: 9, player: player(1), subredditName: SUB });
    expect(s.mine?.shared).toBe(true);
  });
});

describe('end of day', () => {
  it('crowns the sharpest eligible player and enters the league', async () => {
    await cut(player(1, false), 0); // too new to be crowned
    await cut(player(2), 0.05);
    await cut(player(3), 0.1);
    clock += DAY_MS;
    const summary = await game.summarizeDay(9, SUB);
    expect(summary?.players).toBe(3);
    expect(summary?.champion?.username).not.toBe('player1');
    if (summary) expect(resultsComment(summary)).toContain('Sharpest cut');
    const champ = summary?.champion?.userId ?? '';
    expect((await game.stats(champ)).achievements.map((a) => a.id)).toContain('champion');
    const first = await game.claimResultsComment(9);
    if (!first) throw new Error('expected the claim');
    expect(await game.claimResultsComment(9)).toBeNull();
    // A failed comment gives the claim back so the next run can retry…
    await game.releaseClaim(first);
    const retry = await game.claimResultsComment(9);
    if (!retry) throw new Error('expected a retry');
    // …and once it's posted, it's done for good.
    await game.settleClaim(retry, 't1_results');
    clock += DAY_MS;
    expect(await game.claimResultsComment(9)).toBeNull();
  });
});

describe('challenges, practice and the archive', () => {
  it('creates one challenge per cut and resolves it', async () => {
    await cut(player(1));
    const made = await game.createChallenge(today(), player(1));
    if (!made.ok) throw new Error('expected a challenge');
    const again = await game.createChallenge(today(), player(1));
    expect(again.ok && again.id).toBe(made.id);
    const info = await game.getChallenge(made.id);
    expect(isFailure(info)).toBe(false);
    if (!isFailure(info)) expect(info).toMatchObject({ day: 9, username: 'player1' });
    expect(isFailure(await game.getChallenge('nope'))).toBe(true);
    expect(isFailure(await game.createChallenge(today(), player(2)))).toBe(true);
  });

  it('scores unranked practice on past puzzles only', async () => {
    const past = await game.practice({ day: 8, player: player(1), lines: linesFor(puzzleForDay(8)) });
    expect(isFailure(past)).toBe(false);
    if (!isFailure(past)) expect(past.practice).toBe(1);
    expect(isFailure(await game.practice({ day: 9, player: player(1), lines: linesFor(puzzleForDay(9)) }))).toBe(true);
    expect(isFailure(await game.practice({ day: 10, player: player(1), lines: linesFor(puzzleForDay(10)) }))).toBe(true);
    expect(await redis.zCard(keys.scores(8))).toBe(0); // unranked
  });

  it('lists past puzzles and shows a finished day’s crowd', async () => {
    clock -= DAY_MS;
    await cut(player(1));
    clock += DAY_MS;
    const list = await game.archive('t2_user1');
    expect(list.entries[0]).toMatchObject({ day: 8, players: 1 });
    expect(list.entries[0]?.myError).not.toBeNull();
    const view = await game.dayView(8, null);
    expect(!isFailure(view) && view.crowd?.players).toBe(1);
    const todayView = await game.dayView(9, 't2_user5');
    expect(!isFailure(todayView) && todayView.crowd).toBeNull(); // no spoilers before cutting
  });
});

describe('community shapes and moderator tools', () => {
  const kite = [
    [0.2, 0.2],
    [0.8, 0.3],
    [0.6, 0.85],
    [0.25, 0.6],
  ];

  it('takes a shape, lets a moderator schedule it, and plays it with credit', async () => {
    const sent = await game.submitShape(player(1), kite, 'Kite');
    if (!sent.ok) throw new Error('expected a submission');
    expect((await game.listPending())[0]?.name).toBe('Kite');
    const reviewed = await game.reviewShape(sent.id, 'approve');
    if (!reviewed.ok) throw new Error('expected approval');
    const day = reviewed.day ?? 0;
    expect(new Date(dayStartMs(day)).getUTCDay()).toBe(4); // Thursdays by default
    const spec = await game.effectiveSpec(day);
    expect(spec.family).toBe('community');
    expect(spec.credit).toBe('player1');
    expect((await game.stats('t2_user1')).achievements.map((a) => a.id)).toContain('shape_maker');
    expect(await game.listPending()).toHaveLength(0);
  });

  it('rejects bad shapes and limits submissions per day', async () => {
    expect((await game.submitShape(player(1), [[0, 0], [1, 1]], 'x')).ok).toBe(false);
    for (let i = 0; i < 3; i++) expect((await game.submitShape(player(1), kite, `k${i}`)).ok).toBe(true);
    const fourth = await game.submitShape(player(1), kite, 'k4');
    expect(isFailure(fourth) && fourth.code).toBe('RATE_LIMITED');
  });

  it('swaps an unplayed shape but locks one people have cut', async () => {
    const before = await game.effectiveSpec(10);
    const swapped = await game.swapShape(10, 'next');
    if (!swapped.ok) throw new Error('expected a swap');
    expect(JSON.stringify(swapped.spec.shape)).not.toBe(JSON.stringify(before.shape));
    const reset = await game.swapShape(10, 'reset');
    expect(reset.ok && JSON.stringify(reset.spec.shape)).toBe(JSON.stringify(before.shape));
    await cut(player(1));
    const locked = await game.swapShape(9, 'next');
    expect(isFailure(locked) && locked.code).toBe('BAD_REQUEST');
  });

  it('locks a day’s puzzle when its post is created', async () => {
    await game.registerPost(10, 't3_ten');
    await game.saveConfig({ week: ['halve', 'halve', 'halve', 'halve', 'halve', 'halve', 'halve'] });
    expect((await game.effectiveSpec(10)).ruleId).toBe('third'); // locked (Wednesday)
    expect((await game.effectiveSpec(11)).ruleId).toBe('halve'); // follows the new schedule
  });

  it('shows the dashboard numbers', async () => {
    await cut(player(1));
    await cut(player(2), 0.1);
    const o = await game.modOverview(true);
    expect(o.days[0]).toMatchObject({ day: 9, players: 2, viewers: 2 });
    expect(o.upcoming).toHaveLength(8);
    expect(o.config.week).toHaveLength(7);
  });
});

describe('anti-cheat', () => {
  it('flags a near-perfect cut sent seconds after opening, and keeps it off the podium', async () => {
    const puzzle = puzzleForDay(9);
    const best = scoreCut(puzzle, linesFor(puzzle)).error; // we need a perfect line: use the pin search
    expect(best).toBeGreaterThanOrEqual(0);
    const perfect = (await import('../../shared/puzzle')).perfectLineFor(puzzle, linesFor(puzzle));
    if (!perfect) throw new Error('expected a perfect line');
    await game.getState({ day: 9, player: player(1), subredditName: SUB });
    clock += 1000; // too fast
    const res = await game.submitCut({ day: 9, player: player(1), lines: [perfect], subredditName: SUB });
    if (!res.ok) throw new Error('expected a cut');
    expect(res.state.crowd?.podium).toHaveLength(0);
    const flags = await game.listFlags();
    expect(flags[0]?.reason).toContain('after opening');
    expect(await game.clearFlag('t2_user1')).toBe(true);
    const cleared = await game.getState({ day: 9, player: player(2), subredditName: SUB });
    await cut(player(2), 0.2);
    const after = await game.getState({ day: 9, player: player(2), subredditName: SUB, fresh: true });
    expect(after.crowd?.podium.map((p) => p.username)).toContain('player1');
    expect(cleared.players).toBe(1);
  });

  it('caches account-age checks', async () => {
    expect(await game.cachedEligibility('t2_x')).toBeNull();
    expect(await game.decideEligibility('t2_x', { createdAt: new Date(START - 2 * DAY_MS), karma: 3 })).toBe(false);
    expect(await game.cachedEligibility('t2_x')).toBe(false);
    expect(await game.decideEligibility('t2_y', { createdAt: new Date(START - 2 * DAY_MS), karma: 500 })).toBe(true);
    clock += 25 * 3_600_000;
    expect(await game.cachedEligibility('t2_x')).toBeNull();
  });
});

describe('privacy', () => {
  it('deletes a player’s data and their marks on the crowd', async () => {
    await cut(player(1));
    await cut(player(2), 0.1);
    await game.createChallenge(today(), player(1));
    await game.submitShape(player(1), [[0.1, 0.1], [0.9, 0.1], [0.5, 0.9]], 'tri');
    const res = await game.deleteUserData('t2_user1');
    expect(res.removedDays).toBe(1);
    expect(await redis.zCard(keys.scores(today()))).toBe(1);
    const heat = await redis.hGetAll(keys.heat(today()));
    expect(Object.values(heat).reduce((s, v) => s + Number(v), 0)).toBe(1);
    expect(await redis.hGetAll(keys.user('t2_user1'))).toEqual({});
    expect(await game.listPending()).toHaveLength(0);
    expect(parseRecord(await redis.hGet(keys.cuts(today()), 't2_user1'))).toBeNull();
  });
});

describe('ops', () => {
  it('keeps recent errors and alerts once per kind per day', async () => {
    await game.recordError({ kind: 'client', where: 'Board', message: 'boom' });
    const o = await game.modOverview(true);
    expect(o.errors[0]?.message).toBe('boom');
    expect(await game.recordFailure('flair')).toBe(false);
    expect(await game.recordFailure('flair')).toBe(false);
    expect(await game.recordFailure('flair')).toBe(true);
    expect(await game.recordFailure('flair')).toBe(false);
  });

  it('decides when a visit should create a missing daily post', async () => {
    clock = dayStartMs(9) + 60_000;
    expect(await game.healDue()).toBeNull(); // give the scheduler a few minutes
    clock = dayStartMs(9) + 10 * 60_000;
    expect(await game.healDue()).toBe(9);
    await game.markHealFailure(9);
    expect(await game.healDue()).toBeNull();
    clock += 3 * 60_000;
    expect(await game.healDue()).toBe(9);
    await game.registerPost(9, 't3_nine');
    expect(await game.healDue()).toBeNull();
  });

  it('rate limits', async () => {
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await game.allow('cut', 't2_x', 3));
    expect(results).toEqual([true, true, true, false, false]);
  });
});

describe('audit regressions', () => {
  it('handles memoryRedis negative zRange/zRemRangeByRank bounds, discard, and unwatch', async () => {
    await redis.zAdd('z', { member: 'a', score: 1 }, { member: 'b', score: 2 }, { member: 'c', score: 3 });
    expect((await redis.zRange('z', 1, -1, { by: 'rank' })).map((e) => e.member)).toEqual(['b', 'c']);
    await redis.zRemRangeByRank('z', 1, -1);
    expect((await redis.zRange('z', 0, -1, { by: 'rank' })).map((e) => e.member)).toEqual(['a']);

    const tx = await redis.watch('z');
    await expect(tx.discard()).rejects.toThrow(/DISCARD without MULTI/);
    await tx.unwatch();
  });

  it('computes tied ranks in entriesFor and excludes confirmed flags across standing/boards/flag clearing', async () => {
    const day = today();
    await cut(player(1), 0, day);
    await cut(player(2), 0, day);

    const state2 = await game.getState({ day, player: player(2), subredditName: SUB });
    expect(state2.mine?.rank).toBe(1); // exact tie shares rank 1

    const b = await game.boards({ userId: player(1).userId, subredditName: SUB });
    expect(b.week.entries.filter((e) => e.rank === 1)).toHaveLength(2);

    // Suspicious perfect fast cut flags player 3; confirmFlag excludes them, and clearing after close does not resurrect onto podium
    const puzzle = puzzleForDay(day);
    const perfect = perfectLineFor(puzzle, linesFor(puzzle));
    if (!perfect) throw new Error('expected a perfect line');
    await game.getState({ day, player: player(3), subredditName: SUB });
    clock += 1000;
    const p3 = await game.submitCut({ day, player: player(3), lines: [perfect], subredditName: SUB });
    expect(p3.ok).toBe(true);
    expect(await game.confirmFlag(player(3).userId)).toBe(true);

    const bAfterFlag = await game.boards({ userId: player(2).userId, subredditName: SUB });
    expect(bAfterFlag.week.entries.some((e) => e.username === 'player3')).toBe(false);

    clock += DAY_MS;
    await game.summarizeDay(day, SUB);
    await game.clearFlag(player(3).userId);
    const dayState = await game.getState({ day, player: player(2), subredditName: SUB });
    expect(dayState.crowd?.podium.some((p) => p.username === 'player3')).toBe(false);
  });

  it('scrubs community credit on deleteUserData and enforces reviewShape bounds/override/quota', async () => {
    const tri = [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.5, 0.9],
    ] as const;
    const sub = await game.submitShape(player(1), tri, 'Tri');
    expect(sub.ok).toBe(true);
    if (!sub.ok) return;

    const tooFar = await game.reviewShape(sub.id, 'approve', today() + 91);
    expect(tooFar.ok).toBe(false);

    const approved = await game.reviewShape(sub.id, 'approve', today() + 5);
    expect(approved.ok).toBe(true);
    if (!approved.ok || approved.day === null) return;

    await game.registerPost(approved.day, 't3_locked');
    await game.deleteUserData(player(1).userId);
    const lockedState = await game.getState({ day: approved.day, player: null, subredditName: SUB });
    expect(lockedState.puzzle.credit).toBeNull();

    // Filling pending queue should not burn shapesToday quota when rejected at cap
    for (let i = 0; i < 200; i++) {
      const r = await game.submitShape(player(200 + i), tri, `S${i}`);
      expect(r.ok).toBe(true);
    }
    const capped = await game.submitShape(player(999), tri, 'Over');
    expect(capped.ok).toBe(false);
    expect(await redis.get(keys.shapesToday(player(999).userId, today()))).toBeUndefined();
  });

  it('merges partial config updates in saveConfig without clobbering existing fields', async () => {
    await game.saveConfig({ minKarma: 42, weeklyRecap: false });
    const updated = await game.saveConfig({ minAccountDays: 14 });
    expect(updated.minKarma).toBe(42);
    expect(updated.weeklyRecap).toBe(false);
    expect(updated.minAccountDays).toBe(14);
  });

  it('settles share claims cleanly under concurrent completeShare calls', async () => {
    await cut(player(1));
    const a = await game.prepareShare({ day: 9, player: player(1), subredditName: SUB });
    if (!a.ok) throw new Error('expected a share claim');
    const [r1, r2] = await Promise.all([
      game.completeShare(a.claim, 't2_user1', 't1_done1'),
      game.completeShare(a.claim, 't2_user1', 't1_done2'),
    ]);
    expect(Array.isArray(r1) && Array.isArray(r2)).toBe(true);
    expect(Number(await redis.hGet(keys.user('t2_user1'), 'shares'))).toBe(1);
    expect(await redis.hGet(keys.shared(9), 't2_user1')).toBe('t1_done1');
  });
});

describe('mvp add-ons', () => {
  it('computes blade progress, at-risk streak, and spare blade need cleanly', async () => {
    const fresh = await game.getState({ day: 9, player: player(1), subredditName: SUB });
    expect(fresh.stats).toMatchObject({ streak: 0, blades: 0, nextBladeIn: 7, bladesNeeded: 0, atRisk: false });

    for (let d = 9; d <= 15; d++) {
      clock = dayStartMs(d) + 12 * 3_600_000;
      await cut(player(1), 0, d);
    }
    const day15 = await game.getState({ day: 15, player: player(1), subredditName: SUB });
    expect(day15.stats).toMatchObject({ streak: 7, blades: 1, nextBladeIn: 7, bladesNeeded: 0, atRisk: false });

    // Next day before playing: atRisk true, 0 blades needed
    clock = dayStartMs(16) + 12 * 3_600_000;
    const day16 = await game.getState({ day: 16, player: player(1), subredditName: SUB });
    expect(day16.stats).toMatchObject({ streak: 7, blades: 1, bladesNeeded: 0, atRisk: true });

    // Miss day 16, return on day 17: atRisk true, 1 blade needed to save streak
    clock = dayStartMs(17) + 12 * 3_600_000;
    const day17 = await game.getState({ day: 17, player: player(1), subredditName: SUB });
    expect(day17.stats).toMatchObject({ streak: 7, blades: 1, bladesNeeded: 1, atRisk: true });
  });

  it('exposes live par once >= 3 players have cut without spoilers', async () => {
    await cut(player(1), 0, 9);
    await cut(player(2), 0.05, 9);
    const twoPlayers = await game.getState({ day: 9, player: player(4), subredditName: SUB });
    expect(twoPlayers.par).toBeNull();
    await cut(player(3), 0.1, 9);
    const threePlayers = await game.getState({ day: 9, player: player(4), subredditName: SUB });
    expect(threePlayers.par).not.toBeNull();
    expect(threePlayers.crowd).toBeNull();
  });

  it('tracks group challenge entries (spoiler-gated) and idempotent H2H rival tallies', async () => {
    await cut(player(1), 0.08, 9); // worse cut
    const ch = await game.createChallenge(9, player(1));
    if (!ch.ok) throw new Error('expected challenge');

    // Before player 2 cuts today, entries must stay empty to prevent spoilers
    const pre = await game.getChallenge(ch.id, player(2).userId);
    if (isFailure(pre)) throw new Error('expected challenge info');
    expect(pre.entries).toEqual([]);
    expect(pre.rival).toBeNull();

    // Player 2 cuts better (0 offset -> perfect pin / smaller error)
    await cut(player(2), 0, 9);
    const post1 = await game.getChallenge(ch.id, player(2).userId);
    const post2 = await game.getChallenge(ch.id, player(2).userId);
    if (isFailure(post1) || isFailure(post2)) throw new Error('expected challenge info');
    expect(post1.entries).toHaveLength(2);
    expect(post1.entries[0]?.lines.length).toBeGreaterThan(0);
    expect(post1.rival).toEqual({ wins: 1, losses: 0, ties: 0 });
    expect(post2.rival).toEqual({ wins: 1, losses: 0, ties: 0 });
  });

  it('supports community shape voting, priority sorting, and cleanup on review', async () => {
    const tri = [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.5, 0.9],
    ] as const;
    const s1 = await game.submitShape(player(1), tri, 'First');
    const s2 = await game.submitShape(player(2), tri, 'Second');
    if (!s1.ok || !s2.ok) throw new Error('expected submissions');

    const v1 = await game.toggleShapeVote(s2.id, player(3).userId);
    const v2 = await game.toggleShapeVote(s2.id, player(4).userId);
    if (!v1.ok || !v2.ok) throw new Error('expected votes');
    expect(v2.votes).toBe(2);
    expect(v2.voted).toBe(true);

    const modList = await game.listPending();
    expect(modList[0]?.id).toBe(s2.id);
    expect(modList[0]?.votes).toBe(2);

    const pubList = await game.listPublicPending(player(3).userId);
    expect(pubList[0]).toMatchObject({ id: s2.id, votes: 2, voted: true });

    const off = await game.toggleShapeVote(s2.id, player(3).userId);
    if (!off.ok) throw new Error('expected toggle off');
    expect(off.votes).toBe(1);
    expect(off.voted).toBe(false);

    await game.reviewShape(s2.id, 'reject');
    expect(await redis.hGet('shapes:votecount', s2.id)).toBeUndefined();
  });

  it('aggregates funnel and rule difficulty metrics in modOverview', async () => {
    await cut(player(1), 0, 9);
    await cut(player(2), 0.1, 9);
    const share = await game.prepareShare({ day: 9, player: player(1), subredditName: SUB });
    if (!share.ok) throw new Error('expected share claim');
    await game.completeShare(share.claim, player(1).userId, 't1_abc');

    const ov = await game.modOverview(true);
    expect(ov.funnel.viewers).toBe(2);
    expect(ov.funnel.players).toBe(2);
    expect(ov.funnel.shares).toBe(1);
    expect(ov.funnel.cutRate).toBe(1);
    expect(ov.funnel.shareRate).toBe(0.5);
    const pinDiff = ov.ruleDifficulty.find((r) => r.ruleId === 'pin');
    expect(pinDiff?.days).toBeGreaterThanOrEqual(1);
    expect(pinDiff?.totalPlayers).toBe(2);
    expect(pinDiff?.avgMedian).not.toBeNull();
  });

  it('scrubs challenge entries, rival tallies, shape votes, and keeps past practiced days on deleteUserData', async () => {
    const tri = [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.5, 0.9],
    ] as const;
    await cut(player(1), 0.08, 9);
    await cut(player(2), 0, 9);
    const ch1 = await game.createChallenge(9, player(1));
    const ch2 = await game.createChallenge(9, player(2));
    if (!ch1.ok || !ch2.ok) throw new Error('expected challenges');

    const joined = await game.getChallenge(ch1.id, player(2).userId);
    if (isFailure(joined)) throw new Error('expected challenge info');
    expect(joined.entries).toHaveLength(2);

    const s3 = await game.submitShape(player(3), tri, 'Community Tri');
    if (!s3.ok) throw new Error('expected shape');
    await game.toggleShapeVote(s3.id, player(2).userId);

    // Advance to day 10 so day 9 becomes a past day
    clock = dayStartMs(10) + 12 * 3_600_000;
    await game.deleteUserData(player(2).userId);

    // Past day marked practiced so deleted player stays spoiler-locked
    expect(await redis.hGet(keys.practiced(9), player(2).userId)).toBe('1');

    // Own challenge deleted & friend's challenge scrubbed of deleted player
    expect(await redis.hGetAll(keys.challenge(ch2.id))).toEqual({});
    expect(await redis.hGet(keys.challengeEntries(ch2.id), player(2).userId)).toBeUndefined();
    expect(await redis.hGet(keys.challengeEntries(ch1.id), player(2).userId)).toBeUndefined();

    // Opponent-side rival tally scrubbed
    expect(await redis.hGet(keys.rivals(player(1).userId), player(2).userId)).toBeUndefined();

    // Pending shape vote decremented and voter entry removed
    expect(await redis.hGet('shapes:votecount', s3.id)).toBe('0');
    expect(await redis.hGet(keys.shapeVotes(s3.id), player(2).userId)).toBeUndefined();
  });

  it('keeps deleted or hidden authors anonymous in challenge entries and accepted shapes', async () => {
    const tri = [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.5, 0.9],
    ] as const;
    await game.setPrefs(player(1).userId, { hidden: true });
    await cut(player(1), 0.05, 9);
    await cut(player(2), 0, 9);
    const ch = await game.createChallenge(9, player(1));
    if (!ch.ok) throw new Error('expected challenge');

    const info = await game.getChallenge(ch.id, player(2).userId);
    if (isFailure(info)) throw new Error('expected challenge info');
    const p1Entry = info.entries.find((e) => !e.me);
    expect(p1Entry?.anonymous).toBe(true);
    expect(p1Entry?.username).toBe('');

    const shape = await game.submitShape(player(1), tri, 'Hidden Poly');
    if (!shape.ok) throw new Error('expected shape');
    await game.reviewShape(shape.id, 'approve', 12);
    const spec = await game.effectiveSpec(12);
    expect(spec.credit).toBeNull();
  });

  it('marks unplayed past day practiced when viewing challenge entries', async () => {
    await cut(player(1), 0, 9);
    const ch = await game.createChallenge(9, player(1));
    if (!ch.ok) throw new Error('expected challenge');

    clock = dayStartMs(10) + 12 * 3_600_000;
    const info = await game.getChallenge(ch.id, player(2).userId);
    if (isFailure(info)) throw new Error('expected challenge info');
    expect(info.entries).toHaveLength(1);
    expect(await redis.hGet(keys.practiced(9), player(2).userId)).toBe('1');
  });

  it('excludes confirmed-flagged users from weeklyRecap even after deleteUserData', async () => {
    await cut(player(1), 0, 9);
    clock = dayStartMs(10) + 12 * 3_600_000;
    await cut(player(1), 0, 10);
    await cut(player(2), 0.04, 10);

    // Flag and confirm player 1
    await redis.hSet(keys.confirmedFlags(), { [player(1).userId]: '1' });
    await game.deleteUserData(player(1).userId);

    // Even if player 1 returns on day 11-12 to rebuild a streak, confirmedFlags still excludes them
    clock = dayStartMs(11) + 12 * 3_600_000;
    await cut(player(1), 0, 11);
    clock = dayStartMs(12) + 12 * 3_600_000;
    await cut(player(1), 0, 12);

    const recap = await game.weeklyRecap(game.weekOf(9));
    expect(recap).not.toBeNull();
    expect(recap?.text).not.toContain('player1');
  });

  it('sweeps stale flairs for score < today (including yesterday) and retries claim settle on contention', async () => {
    await cut(player(1), 0, 9);
    await game.touchFlair(player(1).userId, 8);
    expect((await game.staleFlairs(10, 9)).map((m) => m.userId)).toContain(player(1).userId);

    const share = await game.prepareShare({ day: 9, player: player(1), subredditName: SUB });
    if (!share.ok) throw new Error('expected share claim');

    // Simulate concurrent modification to shared:9 on the first WATCH transaction
    const origWatch = redis.watch.bind(redis);
    let raced = false;
    redis.watch = async (...watchKeys: string[]) => {
      const tx = await origWatch(...watchKeys);
      if (!raced && watchKeys.includes(keys.shared(9))) {
        raced = true;
        const origExec = tx.exec.bind(tx);
        tx.exec = async () => {
          await redis.hSet(keys.shared(9), { t2_user2: 't1_concurrent' });
          return origExec();
        };
      }
      return tx;
    };

    try {
      await game.completeShare(share.claim, player(1).userId, 't1_mine');
    } finally {
      redis.watch = origWatch;
    }

    const stored = await redis.hGetAll(keys.shared(9));
    expect(stored).toMatchObject({ t2_user2: 't1_concurrent', [player(1).userId]: 't1_mine' });
  });
});
