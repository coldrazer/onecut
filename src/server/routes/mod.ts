import { context } from '@devvit/web/server';
import { Hono } from 'hono';
import { z } from 'zod';
import type { ModOverviewResponse, ModPreviewResponse, ModRecoverResponse, OkResponse } from '../../shared/api';
import type { GameConfig } from '../../shared/config';
import { ensurePostForDay, finalizeDay, game, isModerator, logError, refreshPostData, sweepFlair, today } from '../reddit';
import { readBody, sendError, sendFailure } from './api';

/** Moderator-only endpoints behind the in-game dashboard. Every request re-checks moderator status. */
export const mod = new Hono();

mod.use('*', async (c, next) => {
  if (!(await isModerator())) return sendError(c, 'FORBIDDEN', 'Only moderators can do that.', 403);
  const who = context.userId ?? 'mod';
  if (!(await game.allow('mod', who, 60))) {
    return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
  }
  await next();
  return undefined;
});

const ConfigBody = z.object({ config: z.unknown() });
const ReviewBody = z.object({
  id: z.string().max(40),
  action: z.enum(['approve', 'reject']),
  day: z.number().int().min(1).optional(),
});
const SwapBody = z.object({ day: z.number().int().min(1), choice: z.enum(['next', 'reset']) });
const FlagBody = z.object({ userId: z.string().max(40), action: z.enum(['clear', 'confirm']) });
const RecoverBody = z.object({ action: z.enum(['post-today', 'finalize-yesterday', 'sweep-flair']) });

mod.get('/overview', async (c) => {
  try {
    const fresh = c.req.query('fresh') === '1';
    if (fresh && !(await game.allow('mod_fresh', context.userId ?? 'mod', 15))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    return c.json<ModOverviewResponse>(await game.modOverview(fresh));
  } catch (err) {
    logError('mod_overview', err);
    return sendError(c, 'SERVER', 'Couldn’t load the dashboard.', 500);
  }
});

mod.post('/config', async (c) => {
  try {
    const body = await readBody(c, ConfigBody);
    if (body instanceof Response) return body;
    const saved: GameConfig = await game.saveConfig(body.config);
    return c.json<{ type: 'config'; config: GameConfig }>({ type: 'config', config: saved });
  } catch (err) {
    logError('mod_config', err);
    return sendError(c, 'SERVER', 'Couldn’t save the settings.', 500);
  }
});

mod.post('/shapes', async (c) => {
  try {
    const body = await readBody(c, ReviewBody);
    if (body instanceof Response) return body;
    const res = await game.reviewShape(body.id, body.action, body.day);
    if (!res.ok) return sendFailure(c, res);
    await game.invalidateOverview();
    return c.json<OkResponse>({ type: 'ok' });
  } catch (err) {
    logError('mod_shapes', err);
    return sendError(c, 'SERVER', 'Couldn’t review that shape.', 500);
  }
});

mod.post('/swap', async (c) => {
  try {
    const body = await readBody(c, SwapBody);
    if (body instanceof Response) return body;
    const res = await game.swapShape(body.day, body.choice);
    if (!res.ok) return sendFailure(c, res);
    if (res.postId) await refreshPostData(res.postId, body.day, res.spec.ruleId);
    return c.json<ModPreviewResponse>({ type: 'mod-preview', puzzle: res.spec });
  } catch (err) {
    logError('mod_swap', err);
    return sendError(c, 'SERVER', 'Couldn’t swap the shape.', 500);
  }
});

mod.get('/preview/:day', async (c) => {
  try {
    const res = await game.previewDay(Number(c.req.param('day')));
    return res.ok ? c.json<ModPreviewResponse>({ type: 'mod-preview', puzzle: res.spec }) : sendFailure(c, res);
  } catch (err) {
    logError('mod_preview', err);
    return sendError(c, 'SERVER', 'Couldn’t load that day.', 500);
  }
});

mod.post('/flags', async (c) => {
  try {
    const body = await readBody(c, FlagBody);
    if (body instanceof Response) return body;
    const ok = body.action === 'clear' ? await game.clearFlag(body.userId) : await game.confirmFlag(body.userId);
    return ok ? c.json<OkResponse>({ type: 'ok' }) : sendError(c, 'NOT_FOUND', 'That flag is gone.', 404);
  } catch (err) {
    logError('mod_flags', err);
    return sendError(c, 'SERVER', 'Couldn’t update that flag.', 500);
  }
});

mod.post('/recover', async (c) => {
  try {
    if (!(await game.allow('mod_recover', context.userId ?? 'mod', 5))) {
      return sendError(c, 'RATE_LIMITED', 'Slow down a little and try again.', 429);
    }
    const body = await readBody(c, RecoverBody);
    if (body instanceof Response) return body;
    const d = today();
    let message = 'Done.';
    if (body.action === 'post-today') {
      const res = await ensurePostForDay(d);
      if (!res.postId) return sendError(c, 'UNAVAILABLE', 'Today’s puzzle is already being posted. Try again in a moment.', 409);
      message = res.created ? `Posted puzzle #${d}.` : `Puzzle #${d} was already posted.`;
    } else if (body.action === 'finalize-yesterday') {
      if (d <= 1) return sendError(c, 'BAD_REQUEST', 'No yesterday puzzle to finalize yet.', 400);
      const status = await finalizeDay(d - 1, d);
      if (status === 'failed') {
        return sendError(c, 'SERVER', 'Reddit refused the results comment. Try again in a moment.', 503);
      }
      if (status === 'empty') message = `Puzzle #${d - 1} has no cuts yet.`;
      else if (status === 'no_post') message = `Puzzle #${d - 1} has no Reddit post to comment on.`;
      else if (status === 'already') message = `Puzzle #${d - 1} was already finalized.`;
      else if (status === 'disabled') message = `Results comments are turned off in subreddit settings.`;
      else message = `Finalized puzzle #${d - 1}.`;
    } else {
      const updated = await sweepFlair(d);
      message = updated === 0 ? 'All flair is up to date.' : `Refreshed ${updated} player flair(s).`;
    }
    await game.invalidateOverview();
    return c.json<ModRecoverResponse>({ type: 'mod-recover', message });
  } catch (err) {
    logError('mod_recover', err);
    return sendError(c, 'SERVER', 'Couldn’t run that recovery action.', 500);
  }
});
