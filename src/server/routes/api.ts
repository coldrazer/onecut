import { context, notifications, reddit } from '@devvit/web/server';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type {
  ApiError,
  ArchiveResponse,
  BoardsResponse,
  ChallengeCreated,
  ChallengeInfo,
  CutResponse,
  DayResponse,
  DeleteResponse,
  ErrorCode,
  OkResponse,
  PendingShapesResponse,
  PracticeResponse,
  PrefsResponse,
  ShapeSubmitResponse,
  ShapeVoteResponse,
  ShareResponse,
  StateResponse,
  StatsResponse,
} from '../../shared/api';
import { isAchievementId } from '../../shared/achievements';
import { isPlayableDay } from '../../shared/day';
import { isFailure, type Failure } from '../core/game';
import {
  alertOnRepeat,
  applyFlair,
  broadcastCut,
  currentDay,
  currentPlayer,
  ensurePostForDay,
  errorMessage,
  game,
  isModerator,
  logError,
  refreshFlair,
  settingOn,
} from '../reddit';

export const api = new Hono();

type Status = Failure['status'];

export const sendError = (c: Context, code: ErrorCode, message: string, status: Status) =>
  c.json<ApiError>({ type: 'error', code, message }, status);

export const sendFailure = (c: Context, f: Failure) => sendError(c, f.code, f.message, f.status);

const playableDay = async (): Promise<number | null> => {
  const day = await currentDay();
  return day !== null && isPlayableDay(day, Date.now()) ? day : null;
};

/** Parses a JSON body against a schema, or answers 400. */
export const readBody = async <T>(c: Context, schema: z.ZodType<T>): Promise<T | Response> => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return sendError(c, 'BAD_REQUEST', 'Expected a JSON body.', 400);
  }
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : sendError(c, 'BAD_REQUEST', 'That request doesn’t look right.', 400);
};

const LineList = z.array(z.array(z.number()).length(4)).min(1).max(2);
const CutBody = z.object({ lines: LineList });
const PracticeBody = z.object({ day: z.number().int().min(1), lines: LineList });
const PrefsBody = z.object({ hidden: z.boolean().optional(), badge: z.string().max(40).nullable().optional() });
const RemindersBody = z.object({ on: z.boolean() });
const ShapeBody = z.object({
  points: z.array(z.array(z.number()).length(2)).min(3).max(60),
  name: z.string().max(80).optional(),
});
const TelemetryBody = z.object({
  kind: z.string().max(40),
  where: z.string().max(120),
  message: z.string().max(1000),
});

/**
 * If today's post is missing a few minutes after midnight (the scheduler
 * failed), the first visitor's request creates it. Backs off after a failure.
 */
const selfHeal = async (): Promise<void> => {
  const day = await game.healDue();
  if (day === null || !(await settingOn('autoPost'))) return;
  try {
    const { created } = await ensurePostForDay(day);
    if (created) console.log(JSON.stringify({ evt: 'post_self_healed', day }));
  } catch (err) {
    await game.markHealFailure(day);
    logError('self_heal', err);
    await alertOnRepeat('daily post', errorMessage(err));
  }
};

api.get('/state', async (c) => {
  try {
    const day = await playableDay();
    if (day === null) return sendError(c, 'NOT_A_PUZZLE', 'This post isn’t a One Cut puzzle.', 404);
    await selfHeal();
    const player = await currentPlayer();
    const isMod = player ? await isModerator() : false;
    return c.json<StateResponse>(await game.getState({ day, player, subredditName: context.subredditName, isMod }));
  } catch (err) {
    logError('state', err);
    return sendError(c, 'SERVER', 'Something went wrong loading the puzzle.', 500);
  }
});

api.post('/cut', async (c) => {
  try {
    const player = await currentPlayer({ eligibility: true });
    if (!player) return sendError(c, 'LOGIN_REQUIRED', 'Log in to make your cut.', 401);
    const day = await playableDay();
    if (day === null) return sendError(c, 'NOT_A_PUZZLE', 'This post isn’t a One Cut puzzle.', 404);
    if (!(await game.allow('cut', player.userId, 10))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return sendError(c, 'BAD_CUT', 'Expected a JSON body.', 400);
    }
    const parsed = CutBody.safeParse(body);
    if (!parsed.success) return sendError(c, 'BAD_CUT', 'That cut doesn’t look right.', 400);
    const isMod = await isModerator();
    const result = await game.submitCut({ day, player, lines: parsed.data.lines, subredditName: context.subredditName, isMod });
    if (!result.ok) return sendFailure(c, result);
    if (result.flair !== null) await applyFlair(player, result.flair);
    if (result.recorded) await broadcastCut(day, { players: result.state.players, bins: result.bins });
    return c.json<CutResponse>({
      type: 'cut',
      recorded: result.recorded,
      state: result.state,
      achievements: result.achievements,
      bladesUsed: result.bladesUsed,
    });
  } catch (err) {
    logError('cut', err);
    return sendError(c, 'SERVER', 'Something went wrong saving your cut.', 500);
  }
});

api.post('/share', async (c) => {
  try {
    const player = await currentPlayer();
    if (!player) return sendError(c, 'LOGIN_REQUIRED', 'Log in to share.', 401);
    const day = await playableDay();
    const { postId } = context;
    if (day === null || !postId) return sendError(c, 'NOT_A_PUZZLE', 'This post isn’t a One Cut puzzle.', 404);
    if (!(await game.allow('share', player.userId, 5))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    const prepared = await game.prepareShare({ day, player, subredditName: context.subredditName });
    if (!prepared.ok) return sendFailure(c, prepared);
    let commentId: string;
    try {
      commentId = (await reddit.submitComment({ id: postId, text: prepared.comment, runAs: 'USER' })).id;
    } catch (err) {
      await game.abortShare(prepared.claim);
      logError('share_comment', err);
      return sendError(c, 'CANNOT_COMMENT', 'Reddit didn’t let the app comment for you.', 403);
    }
    // The comment is live. If recording it fails, still report success so the
    // player isn't offered the share sheet and doesn't post twice.
    try {
      await game.completeShare(prepared.claim, player.userId, commentId);
    } catch (err) {
      logError('share_record', err);
    }
    return c.json<ShareResponse>({ type: 'share', commentId });
  } catch (err) {
    logError('share', err);
    return sendError(c, 'SERVER', 'Something went wrong sharing your cut.', 500);
  }
});

api.post('/challenge', async (c) => {
  try {
    const player = await currentPlayer();
    if (!player) return sendError(c, 'LOGIN_REQUIRED', 'Log in to challenge a friend.', 401);
    const day = await playableDay();
    if (day === null) return sendError(c, 'NOT_A_PUZZLE', 'This post isn’t a One Cut puzzle.', 404);
    if (!(await game.allow('challenge', player.userId, 10))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    const res = await game.createChallenge(day, player);
    return res.ok ? c.json<ChallengeCreated>({ type: 'challenge', id: res.id }) : sendFailure(c, res);
  } catch (err) {
    logError('challenge', err);
    return sendError(c, 'SERVER', 'Couldn’t create the challenge.', 500);
  }
});

api.get('/challenge/:id', async (c) => {
  try {
    const res = await game.getChallenge(c.req.param('id'), context.userId ?? null);
    return isFailure(res) ? sendFailure(c, res) : c.json<ChallengeInfo>(res);
  } catch (err) {
    logError('challenge_info', err);
    return sendError(c, 'SERVER', 'Couldn’t load the challenge.', 500);
  }
});

api.get('/stats', async (c) => {
  try {
    const player = await currentPlayer();
    if (!player) return sendError(c, 'LOGIN_REQUIRED', 'Log in to see your stats.', 401);
    return c.json<StatsResponse>(await game.stats(player.userId));
  } catch (err) {
    logError('stats', err);
    return sendError(c, 'SERVER', 'Couldn’t load your stats.', 500);
  }
});

api.post('/prefs', async (c) => {
  try {
    const player = await currentPlayer();
    if (!player) return sendError(c, 'LOGIN_REQUIRED', 'Log in to change settings.', 401);
    if (!(await game.allow('prefs', player.userId, 10))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    const body = await readBody(c, PrefsBody);
    if (body instanceof Response) return body;
    const badge = body.badge === undefined ? undefined : isAchievementId(body.badge) ? body.badge : null;
    const prefs = await game.setPrefs(player.userId, {
      ...(body.hidden === undefined ? {} : { hidden: body.hidden }),
      ...(badge === undefined ? {} : { badge }),
    });
    if (badge !== undefined) await refreshFlair(player.userId, player.username);
    return c.json<PrefsResponse>(prefs);
  } catch (err) {
    logError('prefs', err);
    return sendError(c, 'SERVER', 'Couldn’t save that setting.', 500);
  }
});

api.post('/reminders', async (c) => {
  try {
    const player = await currentPlayer();
    if (!player) return sendError(c, 'LOGIN_REQUIRED', 'Log in to get reminders.', 401);
    if (!(await game.allow('reminders', player.userId, 10))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    const body = await readBody(c, RemindersBody);
    if (body instanceof Response) return body;
    const config = await game.config();
    if (body.on && !config.reminders) return sendError(c, 'UNAVAILABLE', 'This community has reminders turned off.', 403);
    try {
      if (body.on) await notifications.optInCurrentUser();
      else await notifications.optOutCurrentUser();
    } catch (err) {
      logError('reminders', err);
      if (body.on) return sendError(c, 'UNAVAILABLE', 'Reminders aren’t available for this app yet.', 503);
    }
    await game.setReminder(player.userId, body.on);
    const s = await game.setPrefs(player.userId, {});
    return c.json<PrefsResponse>(s);
  } catch (err) {
    logError('reminders', err);
    return sendError(c, 'SERVER', 'Couldn’t change reminders.', 500);
  }
});

api.post('/delete-me', async (c) => {
  try {
    const player = await currentPlayer();
    if (!player) return sendError(c, 'LOGIN_REQUIRED', 'Log in first.', 401);
    if (!(await game.allow('delete', player.userId, 3))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    const { removedDays, flair } = await game.deleteUserData(player.userId);
    if (flair) {
      try {
        await reddit.removeUserFlair(context.subredditName, player.username);
      } catch (err) {
        logError('delete_flair', err);
      }
    }
    try {
      await notifications.optOutCurrentUser();
    } catch {
      // Not opted in, or notifications unavailable.
    }
    return c.json<DeleteResponse>({ type: 'deleted', removedDays });
  } catch (err) {
    logError('delete', err);
    return sendError(c, 'SERVER', 'Couldn’t delete your data. Try again.', 500);
  }
});

api.get('/boards', async (c) => {
  try {
    const player = await currentPlayer();
    return c.json<BoardsResponse>(await game.boards({ userId: player?.userId ?? null, subredditName: context.subredditName }));
  } catch (err) {
    logError('boards', err);
    return sendError(c, 'SERVER', 'Couldn’t load the boards.', 500);
  }
});

api.get('/archive', async (c) => {
  try {
    const player = await currentPlayer();
    return c.json<ArchiveResponse>(await game.archive(player?.userId ?? null));
  } catch (err) {
    logError('archive', err);
    return sendError(c, 'SERVER', 'Couldn’t load past puzzles.', 500);
  }
});

api.get('/day/:day', async (c) => {
  try {
    const day = Number(c.req.param('day'));
    const player = await currentPlayer();
    const res = await game.dayView(day, player?.userId ?? null);
    return isFailure(res) ? sendFailure(c, res) : c.json<DayResponse>(res);
  } catch (err) {
    logError('day', err);
    return sendError(c, 'SERVER', 'Couldn’t load that puzzle.', 500);
  }
});

api.post('/practice', async (c) => {
  try {
    const player = await currentPlayer();
    if (!player) return sendError(c, 'LOGIN_REQUIRED', 'Log in to practise.', 401);
    if (!(await game.allow('practice', player.userId, 30))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    const body = await readBody(c, PracticeBody);
    if (body instanceof Response) return body;
    const res = await game.practice({ day: body.day, player, lines: body.lines });
    return isFailure(res) ? sendFailure(c, res) : c.json<PracticeResponse>(res);
  } catch (err) {
    logError('practice', err);
    return sendError(c, 'SERVER', 'Couldn’t score that practice cut.', 500);
  }
});

api.get('/shapes/pending', async (c) => {
  try {
    const who = context.userId ?? context.loid ?? 'anonymous';
    if (!(await game.allow('shapes_list', who, 30))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    const shapes = await game.listPublicPending(context.userId ?? null);
    return c.json<PendingShapesResponse>({ type: 'pending-shapes', shapes });
  } catch (err) {
    logError('shapes_pending', err);
    return sendError(c, 'SERVER', 'Couldn’t load community shapes.', 500);
  }
});

api.post('/shapes/:id/vote', async (c) => {
  try {
    const player = await currentPlayer();
    if (!player) return sendError(c, 'LOGIN_REQUIRED', 'Log in to vote on shapes.', 401);
    if (!(await game.allow('shape_vote', player.userId, 30))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    const id = c.req.param('id');
    if (!/^[a-f0-9]{12}$/.test(id)) return sendError(c, 'NOT_FOUND', 'That shape isn’t in the queue any more.', 404);
    const res = await game.toggleShapeVote(id, player.userId);
    return res.ok ? c.json<ShapeVoteResponse>({ type: 'shape-vote', id: res.id, votes: res.votes, voted: res.voted }) : sendFailure(c, res);
  } catch (err) {
    logError('shapes_vote', err);
    return sendError(c, 'SERVER', 'Couldn’t update your vote.', 500);
  }
});

api.post('/shapes', async (c) => {
  try {
    const player = await currentPlayer();
    if (!player) return sendError(c, 'LOGIN_REQUIRED', 'Log in to send a shape.', 401);
    if (!(await game.allow('shapes', player.userId, 5))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    const body = await readBody(c, ShapeBody);
    if (body instanceof Response) return body;
    const res = await game.submitShape(player, body.points, body.name);
    return res.ok ? c.json<ShapeSubmitResponse>({ type: 'shape', id: res.id }) : sendFailure(c, res);
  } catch (err) {
    logError('shapes', err);
    return sendError(c, 'SERVER', 'Couldn’t send your shape.', 500);
  }
});

/** Client-side errors, so moderators can see what breaks. */
api.post('/telemetry', async (c) => {
  try {
    const who = context.userId ?? context.loid ?? 'anonymous';
    if (!(await game.allow('telemetry', who, 10))) return c.json<OkResponse>({ type: 'ok' });
    const body = await readBody(c, TelemetryBody);
    if (body instanceof Response) return body;
    await game.recordError({ kind: `client:${body.kind}`, where: body.where, message: body.message });
    return c.json<OkResponse>({ type: 'ok' });
  } catch (err) {
    console.error(JSON.stringify({ evt: 'telemetry_failed', message: errorMessage(err) }));
    return c.json<OkResponse>({ type: 'ok' });
  }
});
