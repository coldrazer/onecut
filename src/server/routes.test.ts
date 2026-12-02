import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ApiError,
  ArchiveResponse,
  BoardsResponse,
  ChallengeCreated,
  ChallengeInfo,
  CutResponse,
  DeleteResponse,
  ModOverviewResponse,
  ModPreviewResponse,
  ModRecoverResponse,
  PendingShapesResponse,
  PrefsResponse,
  ShapeVoteResponse,
  StateResponse,
  StatsResponse,
} from '../shared/api';
import { DAY_MS, dayStartMs } from '../shared/day';
import type { CutLine } from '../shared/geometry';
import { puzzleForDay } from '../shared/puzzle';
import { createGame, keys } from './core/game';
import type { MemoryRedis } from './core/memoryRedis';

/** A stand-in for @devvit/web/server: a mutable request context, in-memory Redis and mocked Reddit APIs. */
const h = vi.hoisted(() => ({
  ctx: {
    subredditName: 'OneCutGame',
    subredditId: 't5_onecut',
    loid: 'loid_1',
    userId: undefined as string | undefined,
    username: undefined as string | undefined,
    snoovatar: undefined as string | undefined,
    postId: undefined as string | undefined,
    postData: undefined as Record<string, unknown> | undefined,
  },
  mods: new Set<string>(),
  setPostData: vi.fn(),
  reddit: {
    submitCustomPost: vi.fn(),
    submitPost: vi.fn(),
    submitComment: vi.fn(),
    setUserFlair: vi.fn(),
    removeUserFlair: vi.fn(),
    getCurrentUsername: vi.fn(),
    getUserById: vi.fn(),
    getCurrentUser: vi.fn(),
    getPostById: vi.fn(),
    modMail: { createModNotification: vi.fn() },
  },
  notifications: { optInCurrentUser: vi.fn(), optOutCurrentUser: vi.fn(), enqueue: vi.fn() },
  realtime: { send: vi.fn() },
  settings: { get: vi.fn() },
  store: {
    redis: undefined as MemoryRedis | undefined,
    global: undefined as { keys(): string[]; del(...keys: string[]): Promise<unknown> } | undefined,
  },
}));

vi.mock('@devvit/web/server', async () => {
  const { createMemoryGlobal, createMemoryRedis } = await import('./core/memoryRedis');
  const global = createMemoryGlobal(() => Date.now());
  const redis = createMemoryRedis(() => Date.now(), global);
  h.store.redis = redis;
  h.store.global = global;
  return {
    context: h.ctx,
    reddit: h.reddit,
    redis,
    settings: h.settings,
    notifications: h.notifications,
    realtime: h.realtime,
    createServer: vi.fn(),
    getServerPort: () => 0,
  };
});

const { app } = await import('./app');

const DAY = 9; // Tuesday: "Through the pin"
const at = (day: number, hour = 12): void => {
  vi.setSystemTime(new Date(dayStartMs(day) + hour * 3_600_000));
};
const onPost = (day: number): void => {
  h.ctx.postId = `t3_post${day}`;
  h.ctx.postData = { day };
};
const as = (name: string | null): void => {
  h.ctx.userId = name ? `t2_${name}` : undefined;
  h.ctx.username = name ?? undefined;
};
const linesFor = (day: number, offset = 0): CutLine[] => {
  const puzzle = puzzleForDay(day);
  if (puzzle.pin) {
    const [px, py] = puzzle.pin;
    const a = Math.PI / 2 + offset * 3;
    return [[px - Math.cos(a) * 0.3, py - Math.sin(a) * 0.3, px + Math.cos(a) * 0.3, py + Math.sin(a) * 0.3]];
  }
  return puzzle.rule.lines === 2
    ? [
        [0.5 + offset, 0, 0.5 + offset, 1],
        [0, 0.5, 1, 0.5],
      ]
    : [[0.5 + offset, 0, 0.5 + offset, 1]];
};

const get = (path: string) => app.request(path);
const post = (path: string, body?: unknown) =>
  app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? '{}' : typeof body === 'string' ? body : JSON.stringify(body),
  });

/** Opens the post (like the real client does) a few seconds before cutting. */
const play = async (day: number, offset = 0): Promise<Response> => {
  await get('/api/state');
  vi.setSystemTime(new Date(Date.now() + 5000));
  return post('/api/cut', { lines: linesFor(day, offset) });
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(DAY);
  const redis = h.store.redis;
  if (redis) {
    const keys = redis.keys();
    if (keys.length) await redis.del(...keys);
  }
  const global = h.store.global;
  if (global) {
    const gKeys = global.keys();
    if (gKeys.length) await global.del(...gKeys);
  }
  vi.clearAllMocks();
  h.mods.clear();
  h.settings.get.mockResolvedValue(undefined);
  h.reddit.submitCustomPost.mockImplementation(async () => ({ id: `t3_new${Math.floor(Math.random() * 1e6)}` }));
  h.reddit.submitPost.mockResolvedValue({ id: 't3_text' });
  h.reddit.submitComment.mockResolvedValue({ id: 't1_comment' });
  h.reddit.setUserFlair.mockResolvedValue(undefined);
  h.reddit.removeUserFlair.mockResolvedValue(undefined);
  h.reddit.getUserById.mockImplementation(async () => ({
    createdAt: new Date(Date.now() - 400 * DAY_MS),
    linkKarma: 100,
    commentKarma: 100,
  }));
  h.reddit.getCurrentUser.mockImplementation(async () => ({
    getModPermissionsForSubreddit: async () => (h.ctx.username && h.mods.has(h.ctx.username) ? ['all'] : []),
  }));
  h.reddit.getPostById.mockImplementation(async () => ({ setPostData: h.setPostData }));
  h.reddit.modMail.createModNotification.mockResolvedValue('conv');
  h.notifications.optInCurrentUser.mockResolvedValue({ success: true });
  h.notifications.optOutCurrentUser.mockResolvedValue({ success: true });
  h.notifications.enqueue.mockResolvedValue({ successCount: 1, failureCount: 0, errors: [] });
  h.realtime.send.mockResolvedValue(undefined);
  onPost(DAY);
  as('alice');
});

afterAll(() => {
  vi.useRealTimers();
});

describe('GET /api/state', () => {
  it('returns the puzzle for this post, with the pin', async () => {
    const res = await get('/api/state');
    expect(res.status).toBe(200);
    const body: StateResponse = await res.json();
    expect(body.day).toBe(DAY);
    expect(body.puzzle.ruleId).toBe('pin');
    expect(body.viewer).toMatchObject({ username: 'alice', isMod: false });
  });

  it('refuses posts that are not puzzles, and puzzles from the future', async () => {
    h.ctx.postData = undefined;
    h.ctx.postId = 't3_unknown';
    const res = await get('/api/state');
    expect(res.status).toBe(404);
    const body: ApiError = await res.json();
    expect(body.code).toBe('NOT_A_PUZZLE');
    onPost(DAY + 1);
    expect((await get('/api/state')).status).toBe(404);
  });

  it('creates today’s post if the scheduler missed it', async () => {
    onPost(DAY - 1);
    h.reddit.submitCustomPost.mockResolvedValue({ id: 't3_healed' });
    const body: StateResponse = await (await get('/api/state')).json();
    expect(h.reddit.submitCustomPost).toHaveBeenCalledTimes(1);
    expect(body.todayPostId).toBe('t3_healed');
    await get('/api/state');
    expect(h.reddit.submitCustomPost).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/cut', () => {
  it('records a cut once, returns badges and tells live viewers', async () => {
    const first = await play(DAY);
    expect(first.status).toBe(200);
    const body: CutResponse = await first.json();
    expect(body.recorded).toBe(true);
    expect(body.achievements).toContain('first_cut');
    expect(body.state.crowd?.podium[0]?.username).toBe('alice');
    expect(h.realtime.send).toHaveBeenCalledWith('onecut_9', expect.objectContaining({ players: 1 }));
    const again: CutResponse = await (await post('/api/cut', { lines: linesFor(DAY, 0.2) })).json();
    expect(again.recorded).toBe(false);
  });

  it('keeps new accounts off the podium', async () => {
    h.reddit.getUserById.mockResolvedValue({ createdAt: new Date(Date.now() - DAY_MS), linkKarma: 1, commentKarma: 0 });
    const body: CutResponse = await (await play(DAY)).json();
    expect(body.state.crowd?.podium).toHaveLength(0);
    expect(body.state.mine?.rank).toBe(1);
  });

  it('needs a logged-in player and a well-formed cut', async () => {
    as(null);
    expect((await post('/api/cut', { lines: linesFor(DAY) })).status).toBe(401);
    as('alice');
    expect((await post('/api/cut', 'not json')).status).toBe(400);
    expect((await post('/api/cut', { lines: [[0, 0, 1]] })).status).toBe(400);
    expect((await post('/api/cut', { lines: [[0.01, 0, 0.01, 1]] })).status).toBe(400); // misses the pin
  });

  it('rate limits bursts', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await post('/api/cut', { lines: [[0, 0, 0, 0]] })).status);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it('gives streak flair on the third day, unless a moderator turned it off', async () => {
    for (const day of [7, 8, 9]) {
      at(day);
      onPost(day);
      expect((await play(day)).status).toBe(200);
    }
    expect(h.reddit.setUserFlair).toHaveBeenCalledWith({ subredditName: 'OneCutGame', username: 'alice', text: '✂️ Sharp · 🔥3' });
    as('bob');
    h.settings.get.mockResolvedValue(false);
    for (const day of [7, 8, 9]) {
      at(day);
      onPost(day);
      await play(day);
    }
    expect(h.reddit.setUserFlair).toHaveBeenCalledTimes(1);
  });

  it('keeps working when flair fails, and alerts moderators the third time', async () => {
    h.reddit.setUserFlair.mockRejectedValue(new Error('flair disabled'));
    for (const name of ['a1', 'a2', 'a3']) {
      as(name);
      for (const day of [7, 8, 9]) {
        at(day);
        onPost(day);
        expect((await play(day)).status).toBe(200);
      }
    }
    expect(h.reddit.modMail.createModNotification).toHaveBeenCalledTimes(1);
  });
});

describe('sharing and challenges', () => {
  it('comments as the player once', async () => {
    expect((await post('/api/share')).status).toBe(409);
    await play(DAY);
    expect((await post('/api/share')).status).toBe(200);
    const call = h.reddit.submitComment.mock.calls[0]?.[0];
    expect(call.runAs).toBe('USER');
    expect(call.text).toContain('One Cut #9');
    expect((await post('/api/share')).status).toBe(409);
  });

  it('falls back when Reddit refuses the comment', async () => {
    await play(DAY);
    h.reddit.submitComment.mockRejectedValueOnce(new Error('no consent'));
    const res = await post('/api/share');
    expect(res.status).toBe(403);
    expect(((await res.json()) as ApiError).code).toBe('CANNOT_COMMENT');
    expect((await post('/api/share')).status).toBe(200);
  });

  it('creates a challenge others can open', async () => {
    await play(DAY);
    const made: ChallengeCreated = await (await post('/api/challenge')).json();
    as('bob');
    const info: ChallengeInfo = await (await get(`/api/challenge/${made.id}`)).json();
    expect(info).toMatchObject({ day: DAY, username: 'alice' });
    expect((await get('/api/challenge/zzz')).status).toBe(404);
  });
});

describe('player pages', () => {
  it('serves stats, boards, the archive and practice', async () => {
    await play(DAY);
    const stats: StatsResponse = await (await get('/api/stats')).json();
    expect(stats.history[0]).toMatchObject({ day: DAY, ruleId: 'pin' });
    const boards: BoardsResponse = await (await get('/api/boards')).json();
    expect(boards.week.me?.plays).toBe(1);
    const archive: ArchiveResponse = await (await get('/api/archive')).json();
    expect(archive.entries[0]?.day).toBe(DAY - 1);
    expect((await get(`/api/day/${DAY - 1}`)).status).toBe(200);
    const practice = await post('/api/practice', { day: DAY - 1, lines: linesFor(DAY - 1) });
    expect(practice.status).toBe(200);
  });

  it('saves privacy and badge preferences and toggles reminders', async () => {
    await play(DAY);
    const prefs: PrefsResponse = await (await post('/api/prefs', { hidden: true, badge: 'first_cut' })).json();
    expect(prefs).toMatchObject({ hidden: true, badge: 'first_cut' });
    const on: PrefsResponse = await (await post('/api/reminders', { on: true })).json();
    expect(on.reminders).toBe(true);
    expect(h.notifications.optInCurrentUser).toHaveBeenCalled();
    h.notifications.optInCurrentUser.mockRejectedValueOnce(new Error('not allowed'));
    expect((await post('/api/reminders', { on: true })).status).toBe(503);
  });

  it('deletes a player’s data and their flair', async () => {
    for (const day of [7, 8, 9]) {
      at(day);
      onPost(day);
      await play(day);
    }
    const res: DeleteResponse = await (await post('/api/delete-me')).json();
    expect(res.removedDays).toBe(3);
    expect(h.reddit.removeUserFlair).toHaveBeenCalledWith('OneCutGame', 'alice');
    const state: StateResponse = await (await get('/api/state')).json();
    expect(state.mine).toBeNull();
    expect(state.players).toBe(0);
  });

  it('accepts shapes and client error reports', async () => {
    const shape = await post('/api/shapes', { points: [[0.1, 0.1], [0.9, 0.2], [0.5, 0.9]], name: 'Tri' });
    expect(shape.status).toBe(200);
    expect((await post('/api/telemetry', { kind: 'render', where: 'Board', message: 'oops' })).status).toBe(200);
  });
});

describe('moderator endpoints', () => {
  it('turns non-moderators away', async () => {
    expect((await get('/api/mod/overview')).status).toBe(403);
    expect((await post('/api/mod/config', { config: {} })).status).toBe(403);
  });

  it('lets moderators read the dashboard, change settings, review shapes and swap shapes', async () => {
    h.mods.add('alice');
    const state: StateResponse = await (await get('/api/state')).json();
    expect(state.viewer?.isMod).toBe(true);
    as('bob');
    await post('/api/shapes', { points: [[0.1, 0.1], [0.9, 0.2], [0.5, 0.9]], name: 'Tri' });
    as('alice');
    const overview: ModOverviewResponse = await (await get('/api/mod/overview?fresh=1')).json();
    expect(overview.pending[0]?.name).toBe('Tri');
    const id = overview.pending[0]?.id ?? '';
    expect((await post('/api/mod/shapes', { id, action: 'approve' })).status).toBe(200);
    expect((await post('/api/mod/config', { config: { banner: 'Welcome!' } })).status).toBe(200);
    const after: StateResponse = await (await get('/api/state')).json();
    expect(after.config.banner).toBe('Welcome!');
    // Swap today's (unplayed) shape: the post's data is refreshed.
    await post('/internal/scheduler/daily-puzzle');
    const swap: ModPreviewResponse = await (await post('/api/mod/swap', { day: DAY, choice: 'next' })).json();
    expect(swap.puzzle.day).toBe(DAY);
    expect(h.setPostData).toHaveBeenCalledWith({ day: DAY, rule: 'pin' });
    expect((await get(`/api/mod/preview/${DAY + 1}`)).status).toBe(200);
  });
});

describe('daily scheduler, menu and install', () => {
  it('posts today’s puzzle once, closes out yesterday and sends reminders', async () => {
    at(DAY - 1);
    onPost(DAY - 1);
    h.reddit.submitCustomPost.mockResolvedValueOnce({ id: 't3_post8' });
    await post('/internal/scheduler/daily-puzzle');
    for (const name of ['alice', 'bob']) {
      as(name);
      await play(DAY - 1, name === 'alice' ? 0.02 : 0.2);
    }
    as('alice');
    await post('/api/reminders', { on: true });

    at(DAY, 0);
    vi.clearAllMocks();
    h.reddit.submitCustomPost.mockResolvedValue({ id: 't3_post9' });
    h.reddit.submitComment.mockResolvedValue({ id: 't1_results' });
    h.notifications.enqueue.mockResolvedValue({ successCount: 1, failureCount: 0, errors: [] });
    expect((await post('/internal/scheduler/daily-puzzle')).status).toBe(200);
    const created = h.reddit.submitCustomPost.mock.calls[0]?.[0];
    expect(created.postData).toEqual({ day: DAY, rule: 'pin' });
    expect(created.title).toContain(`One Cut #${DAY}: Through the pin`);
    const results = h.reddit.submitComment.mock.calls[0]?.[0];
    expect(results.id).toBe('t3_post8');
    expect(results.text).toContain('**2** players');
    expect(h.notifications.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ recipients: [expect.objectContaining({ userId: 't2_alice', link: 't3_post9' })] })
    );
    await post('/internal/scheduler/daily-puzzle');
    expect(h.reddit.submitCustomPost).toHaveBeenCalledTimes(1);
    expect(h.reddit.submitComment).toHaveBeenCalledTimes(1);
  });

  it('counts a tick a moment before midnight as the new day', async () => {
    vi.setSystemTime(new Date(dayStartMs(DAY + 1) - 50));
    h.reddit.submitCustomPost.mockResolvedValue({ id: 't3_early' });
    await post('/internal/scheduler/daily-puzzle');
    expect(h.reddit.submitCustomPost.mock.calls[0]?.[0].postData).toEqual({ day: DAY + 1, rule: 'third' });
  });

  it('retries the results comment after Reddit refuses it', async () => {
    at(DAY - 1);
    onPost(DAY - 1);
    h.reddit.submitCustomPost.mockResolvedValueOnce({ id: 't3_post8' });
    await post('/internal/scheduler/daily-puzzle');
    await play(DAY - 1);
    at(DAY, 0);
    h.reddit.submitComment.mockRejectedValueOnce(new Error('rate limited'));
    await post('/internal/scheduler/daily-puzzle');
    h.reddit.submitComment.mockResolvedValue({ id: 't1_results' });
    vi.setSystemTime(new Date(dayStartMs(DAY) + 3_600_000));
    await post('/internal/scheduler/daily-puzzle');
    const texts = h.reddit.submitComment.mock.calls.map((c) => c[0].text as string);
    expect(texts.filter((t) => t.includes('final results'))).toHaveLength(2);
    await post('/internal/scheduler/daily-puzzle');
    expect(h.reddit.submitComment).toHaveBeenCalledTimes(2);
  });

  it('removes a champion’s flair once the crown runs out', async () => {
    // Mid-December, away from the season post on the 1st (which hands out trophies).
    at(20);
    onPost(20);
    await play(20);
    at(21, 0);
    await post('/internal/scheduler/daily-puzzle');
    expect(h.reddit.setUserFlair).toHaveBeenCalledWith(expect.objectContaining({ username: 'alice', text: '👑 One Cut · 🔥1' }));
    at(23, 0);
    await post('/internal/scheduler/daily-puzzle');
    expect(h.reddit.removeUserFlair).toHaveBeenCalledWith('OneCutGame', 'alice');
  });

  it('posts the weekly recap on Mondays and season results on the 1st', async () => {
    at(14);
    onPost(14);
    await play(14);
    at(15, 0); // Monday
    await post('/internal/scheduler/daily-puzzle');
    expect(h.reddit.submitPost).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining('weekly recap') }));
    vi.clearAllMocks();
    h.reddit.submitPost.mockResolvedValue({ id: 't3_season' });
    at(39); // Thu 31 Dec 2026
    onPost(39);
    await play(39);
    at(40, 0); // 1 Jan 2027
    await post('/internal/scheduler/daily-puzzle');
    expect(h.reddit.submitPost).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining('December 2026 season') }));
  });

  it('lets moderators post today’s puzzle from the menu, and posts on install', async () => {
    h.reddit.submitCustomPost.mockResolvedValue({ id: 't3_abc123' });
    const body = await (await post('/internal/menu/post-today')).json();
    expect(body.navigateTo).toBe('https://www.reddit.com/r/OneCutGame/comments/abc123/');
    const again = await (await post('/internal/menu/post-today')).json();
    expect(again.showToast.text).toContain('already up');
    expect(h.reddit.submitCustomPost).toHaveBeenCalledTimes(1);
  });

  it('survives Reddit failing to create the post', async () => {
    h.reddit.submitCustomPost.mockRejectedValueOnce(new Error('reddit down'));
    const failed = await post('/internal/menu/post-today');
    expect(failed.status).toBe(200); // Reddit only shows the toast on a 200
    expect((await failed.json()).showToast).toContain('Couldn’t create');
    h.reddit.submitCustomPost.mockResolvedValue({ id: 't3_retry' });
    const ok = await (await post('/internal/menu/post-today')).json();
    expect(ok.navigateTo).toContain('retry');
  });
});

describe('regression guards', () => {
  it('rate-limits /api/prefs and /api/reminders', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await post('/api/prefs', { hidden: i % 2 === 0 })).status).toBe(200);
      expect((await post('/api/reminders', { on: i % 2 === 0 })).status).toBe(200);
    }
    expect((await post('/api/prefs', { hidden: false })).status).toBe(429);
    expect((await post('/api/reminders', { on: true })).status).toBe(429);
  });

  it('isolates client telemetry errors from server errors and whitelists kind', async () => {
    h.mods.add('alice');
    await h.store.redis?.zAdd('errors', {
      member: JSON.stringify({ at: Date.now(), kind: 'reddit', where: 'post', message: 'server err' }),
      score: Date.now(),
    });
    for (let i = 0; i < 10; i++) {
      as(`u${i}`);
      expect((await post('/api/telemetry', { kind: 'custom_weird_kind', where: 'Board', message: `boom ${i}` })).status).toBe(200);
    }
    as('alice');
    const overview = (await (await get('/api/mod/overview?fresh=1')).json()) as ModOverviewResponse;
    expect(overview.errors.some((e) => e.message === 'server err')).toBe(true);
    expect(overview.errors.some((e) => e.message.startsWith('boom ') && e.kind === 'client:other')).toBe(true);
  });

  it('blocks re-cutting after delete-me and blocks ranked cuts after practicing an unplayed past day', async () => {
    await play(DAY);
    expect((await post('/api/delete-me')).status).toBe(200);
    const recut = await play(DAY);
    expect(recut.status).toBe(409);

    // Practice an unplayed past day (day 8 while today is DAY=9)
    onPost(8);
    as('bob');
    expect((await get('/api/day/8')).status).toBe(200);
    expect((await post('/api/practice', { day: 8, lines: linesFor(8) })).status).toBe(200);
    const rankedAfterPractice = await play(8);
    expect(rankedAfterPractice.status).toBe(409);
  });

  it('preserves locked puzzle rule across swap reset and only awards season trophies after post succeeds', async () => {
    h.mods.add('alice');
    at(39); // Thu 31 Dec 2026
    onPost(39);
    await play(39);
    at(40, 0); // 1 Jan 2027 — season post failure should not award trophies
    h.reddit.submitPost.mockRejectedValueOnce(new Error('submitPost down'));
    await post('/internal/scheduler/daily-puzzle');
    expect(await h.store.redis?.hGet(keys.user('t2_alice'), 'trophy')).toBeUndefined();

    // Retrying succeeds and awards the trophy
    h.reddit.submitPost.mockResolvedValue({ id: 't3_season' });
    vi.setSystemTime(new Date(dayStartMs(40) + 3_600_000));
    await post('/internal/scheduler/daily-puzzle');
    expect(await h.store.redis?.hGet(keys.user('t2_alice'), 'trophy')).toBe('🏆');

    // Locked ruleId survives when swapping a played day back/forth is rejected or override resets
    await post('/api/mod/config', { week: ['halve', 'halve', 'halve', 'halve', 'halve', 'halve', 'halve'] });
    const previewLocked = (await (await get('/api/mod/preview/39')).json()) as ModPreviewResponse;
    expect(previewLocked.puzzle.ruleId).toBe(puzzleForDay(39).rule.id);
  });
});

describe('mvp add-on routes', () => {
  it('lists pending community shapes and toggles votes over HTTP', async () => {
    const tri = [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.5, 0.9],
    ];
    const submitted = await (await post('/api/shapes', { points: tri, name: 'Arrow' })).json();
    const id = submitted.id as string;

    as(null);
    expect((await post(`/api/shapes/${id}/vote`)).status).toBe(401);

    as('bob');
    const up = (await (await post(`/api/shapes/${id}/vote`)).json()) as ShapeVoteResponse;
    expect(up).toMatchObject({ type: 'shape-vote', id, votes: 1, voted: true });

    const list = (await (await get('/api/shapes/pending')).json()) as PendingShapesResponse;
    expect(list.shapes[0]).toMatchObject({ id, name: 'Arrow', votes: 1, voted: true });

    const down = (await (await post(`/api/shapes/${id}/vote`)).json()) as ShapeVoteResponse;
    expect(down).toMatchObject({ type: 'shape-vote', id, votes: 0, voted: false });
  });

  it('keeps challenge group entries hidden before cutting and reveals + records rival afterwards', async () => {
    await play(DAY, 0.08);
    const ch = (await (await post('/api/challenge')).json()) as ChallengeCreated;

    as('bob');
    const pre = (await (await get(`/api/challenge/${ch.id}`)).json()) as ChallengeInfo;
    expect(pre.entries).toEqual([]);
    expect(pre.rival).toBeNull();

    await play(DAY, 0);
    const postInfo = (await (await get(`/api/challenge/${ch.id}`)).json()) as ChallengeInfo;
    expect(postInfo.entries).toHaveLength(2);
    expect(postInfo.rival).toEqual({ wins: 1, losses: 0, ties: 0 });
  });

  it('guards /api/mod/recover to moderators and runs all three recovery actions', async () => {
    as('bob');
    expect((await post('/api/mod/recover', { action: 'post-today' })).status).toBe(403);

    h.mods.add('alice');
    as('alice');
    await play(DAY - 1);
    const r1 = (await (await post('/api/mod/recover', { action: 'post-today' })).json()) as ModRecoverResponse;
    expect(r1.type).toBe('mod-recover');
    const r2 = (await (await post('/api/mod/recover', { action: 'finalize-yesterday' })).json()) as ModRecoverResponse;
    expect(r2.type).toBe('mod-recover');
    const r3 = (await (await post('/api/mod/recover', { action: 'sweep-flair' })).json()) as ModRecoverResponse;
    expect(r3.type).toBe('mod-recover');
  });

  it('returns 503 when finalizeDay fails to post comment and 409 on post-today lock contention', async () => {
    h.mods.add('alice');
    as('alice');
    at(DAY - 1);
    onPost(DAY - 1);
    await play(DAY - 1);
    at(DAY);
    onPost(DAY);

    h.reddit.submitComment.mockRejectedValueOnce(new Error('comment failed'));
    const failFinalize = await post('/api/mod/recover', { action: 'finalize-yesterday' });
    expect(failFinalize.status).toBe(503);

    const redis = h.store.redis;
    if (!redis) throw new Error('expected redis');
    await createGame({ redis, now: () => Date.now() }).claimPostCreation(DAY);
    const locked = await post('/api/mod/recover', { action: 'post-today' });
    expect(locked.status).toBe(409);
  });

  it('rate-limits /api/shapes/pending after 30 requests per minute', async () => {
    as('alice');
    for (let i = 0; i < 30; i++) {
      expect((await get('/api/shapes/pending')).status).toBe(200);
    }
    expect((await get('/api/shapes/pending')).status).toBe(429);
  });
});
