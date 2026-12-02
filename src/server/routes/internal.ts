import { context } from '@devvit/web/server';
import type { TriggerResponse, UiResponse } from '@devvit/web/shared';
import { Hono } from 'hono';
import { dayNumberAt } from '../../shared/day';
import {
  alertOnRepeat,
  ensurePostForDay,
  errorMessage,
  finalizeDay,
  logError,
  postSeasonResults,
  postUrl,
  postWeeklyRecap,
  sendReminders,
  settingOn,
  sweepFlair,
} from '../reddit';

export const menu = new Hono();

/** Moderator menu: "Post today's One Cut". */
menu.post('/post-today', async (c) => {
  try {
    const { postId, created } = await ensurePostForDay(dayNumberAt(Date.now()));
    if (!postId) {
      return c.json<UiResponse>({ showToast: 'Today’s puzzle is being posted right now. Check back in a minute.' });
    }
    return c.json<UiResponse>({
      showToast: { text: created ? 'Posted today’s One Cut ✂️' : 'Today’s One Cut is already up', appearance: 'success' },
      navigateTo: postUrl(postId),
    });
  } catch (err) {
    logError('menu_post', err);
    // 200, not 500: Reddit only shows our toast on a successful response.
    return c.json<UiResponse>({ showToast: 'Couldn’t create the post. Try again in a moment.' });
  }
});

export const triggers = new Hono();

/** Post a puzzle as soon as a subreddit installs the app. */
triggers.post('/on-app-install', async (c) => {
  try {
    await ensurePostForDay(dayNumberAt(Date.now()));
  } catch (err) {
    logError('install_post', err);
  }
  return c.json<TriggerResponse>({});
});

export const scheduler = new Hono();

/**
 * Runs at 00:00 UTC: post today's puzzle (and send reminders), close out
 * yesterday, then the weekly recap on Mondays and season results on the 1st.
 * Each step is independent, so one failure doesn't stop the rest.
 */
/**
 * The cron can fire a moment before 00:00 UTC. Reading the clock a couple of
 * minutes ahead makes an early tick count as the new day; a normal tick a few
 * seconds after midnight is unaffected.
 */
const SCHEDULER_SKEW_MS = 5_000;

scheduler.post('/daily-puzzle', async (c) => {
  const today = dayNumberAt(Date.now() + SCHEDULER_SKEW_MS);
  const steps: { name: string; run: () => Promise<unknown> }[] = [
    {
      name: 'daily post',
      run: async () => {
        if (!(await settingOn('autoPost'))) return;
        const { postId, created } = await ensurePostForDay(today);
        if (created && postId) {
          try {
            const sent = await sendReminders(today, postId);
            if (sent) console.log(JSON.stringify({ evt: 'reminders_sent', day: today, sent }));
          } catch (err) {
            logError('reminders', err);
          }
        }
      },
    },
    { name: 'results', run: () => finalizeDay(today - 1, today) },
    { name: 'weekly recap', run: () => postWeeklyRecap(today) },
    { name: 'season results', run: () => postSeasonResults(today) },
    { name: 'flair cleanup', run: () => sweepFlair(today) },
  ];
  for (const step of steps) {
    try {
      await step.run();
    } catch (err) {
      logError(`job:${step.name}`, err);
      await alertOnRepeat(step.name, errorMessage(err));
    }
  }
  console.log(JSON.stringify({ evt: 'daily_job_done', day: today, sub: context.subredditName }));
  return c.json({ status: 'ok' });
});
