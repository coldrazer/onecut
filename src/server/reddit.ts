import { context, notifications, realtime, reddit, redis, settings } from '@devvit/web/server';
import { liveChannel, type LiveMessage } from '../shared/api';
import { titleFor } from '../shared/config';
import { dayNumberAt } from '../shared/day';
import { RULES } from '../shared/rules';
import type { PuzzleSpec } from '../shared/puzzle';
import { createGame, keys, resultsComment, type Player } from './core/game';

/** The game wired to this installation's Devvit Redis. */
export const game = createGame({ redis });

/** Matches the cutting-mat green so the post doesn't flash while loading. */
const MAT_RGBA = '#1f5a43ff';

export type SettingName = 'autoPost' | 'streakFlair' | 'resultsComment';

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export const logError = (where: string, err: unknown): void => {
  console.error(JSON.stringify({ evt: 'error', where, message: message(err) }));
  void game.recordError({ kind: 'server', where, message: message(err) }).catch(() => undefined);
};

/** Every switch defaults to on, including before a moderator saves settings. */
export const settingOn = async (name: SettingName): Promise<boolean> => {
  try {
    return (await settings.get<boolean>(name)) !== false;
  } catch (err) {
    console.warn(JSON.stringify({ evt: 'settings_failed', name, message: message(err) }));
    return true;
  }
};

export const isUserId = (id: string): id is `t2_${string}` => /^t2_[a-z0-9]+$/i.test(id);
export const isPostId = (id: string): id is `t3_${string}` => /^t3_[a-z0-9]+$/i.test(id);

export const postUrl = (postId: string): string =>
  `https://www.reddit.com/r/${context.subredditName}/comments/${postId.replace(/^t3_/, '')}/`;

/** Podium eligibility: account age or karma, checked at most once a day per player. */
const eligibilityFor = async (userId: string): Promise<boolean | null> => {
  const cached = await game.cachedEligibility(userId);
  if (cached !== null) return cached;
  if (!isUserId(userId)) return null;
  try {
    const user = await reddit.getUserById(userId);
    if (!user) return null;
    return await game.decideEligibility(userId, { createdAt: user.createdAt, karma: user.linkKarma + user.commentKarma });
  } catch (err) {
    console.warn(JSON.stringify({ evt: 'eligibility_failed', message: message(err) }));
    return null;
  }
};

export const currentPlayer = async (opts: { eligibility?: boolean } = {}): Promise<Player | null> => {
  const { userId } = context;
  if (!userId) return null;
  const username = context.username ?? (await reddit.getCurrentUsername());
  if (!username) return null;
  const base = { userId, username, snoovatar: context.snoovatar ?? null };
  return opts.eligibility ? { ...base, eligible: await eligibilityFor(userId) } : base;
};

/** Moderator of this subreddit (cached for 10 minutes). */
export const isModerator = async (): Promise<boolean> => {
  const { userId } = context;
  if (!userId) return false;
  const cacheKey = keys.modCache(userId);
  const cached = await redis.get(cacheKey);
  if (cached === '1' || cached === '0') return cached === '1';
  try {
    const user = await reddit.getCurrentUser();
    const perms = user ? await user.getModPermissionsForSubreddit(context.subredditName) : [];
    const mod = perms.length > 0;
    await redis.set(cacheKey, mod ? '1' : '0');
    await redis.expire(cacheKey, 600);
    return mod;
  } catch (err) {
    console.warn(JSON.stringify({ evt: 'mod_check_failed', message: message(err) }));
    return false;
  }
};

/** The puzzle number of the current post, from its post data (or our own index). */
export const currentDay = async (): Promise<number | null> => {
  const fromPost = context.postData?.['day'];
  if (typeof fromPost === 'number' && Number.isInteger(fromPost) && fromPost >= 1) return fromPost;
  return context.postId ? game.dayForPost(context.postId) : null;
};

/** Counts a failure and, the third time today, tells the moderators by modmail. */
export const alertOnRepeat = async (kind: string, detail: string): Promise<void> => {
  try {
    if (!(await game.recordFailure(kind))) return;
    await reddit.modMail.createModNotification({
      subject: `One Cut: "${kind}" keeps failing`,
      bodyMarkdown: `The One Cut app hit the same problem three times today.\n\n**${kind}**: ${detail}\n\nThe moderator dashboard (Mod tab in the game) lists recent errors.`,
      subredditId: context.subredditId,
    });
  } catch (err) {
    console.error(JSON.stringify({ evt: 'alert_failed', kind, message: message(err) }));
  }
};

/** Creates the day's post once. Safe to call from the scheduler, menu, installer and self-heal at once. */
export const ensurePostForDay = async (day: number): Promise<{ postId: string | null; created: boolean }> => {
  const existing = await game.postIdForDay(day);
  if (existing) return { postId: existing, created: false };
  const claim = await game.claimPostCreation(day);
  if (!claim) return { postId: null, created: false };
  let postId: string;
  let spec: PuzzleSpec;
  try {
    const [config, eff] = await Promise.all([game.config(), game.effectiveSpec(day)]);
    spec = eff;
    const rule = RULES[spec.ruleId];
    const ruleLabel = spec.title ? `${rule.title} · ${spec.title}` : rule.title;
    postId = (
      await reddit.submitCustomPost({
        subredditName: context.subredditName,
        title: titleFor(config.titleTemplate, day, ruleLabel),
        entry: 'default',
        postData: { day, rule: spec.ruleId },
        textFallback: {
          text: `One Cut #${day}: ${rule.title}. ${rule.instruction} Open this post on reddit.com or in the Reddit app to play.`,
        },
        styles: { backgroundColor: MAT_RGBA, backgroundColorDark: MAT_RGBA },
      })
    ).id;
  } catch (err) {
    await game.releasePostClaim(claim);
    throw err;
  }
  try {
    await game.registerPost(day, postId, spec, claim);
  } catch (err) {
    logError('register_post', err);
  }
  return { postId, created: true };
};

/** Updates the stored post data after a moderator swaps today's (unplayed) shape. */
export const refreshPostData = async (postId: string, day: number, ruleId: string): Promise<void> => {
  if (!isPostId(postId)) return;
  const post = await reddit.getPostById(postId);
  await post.setPostData({ day, rule: ruleId });
};

/** Sets the player's flair, or removes the app's flair when `text` is ''. */
export const applyFlair = async (
  player: { userId: string; username: string },
  text: string,
  todayOverride?: number
): Promise<boolean> => {
  if (!player.username || !(await settingOn('streakFlair'))) return false;
  try {
    if (text) await reddit.setUserFlair({ subredditName: context.subredditName, username: player.username, text });
    else await reddit.removeUserFlair(context.subredditName, player.username);
    await game.recordFlair(player.userId, text, todayOverride);
    return true;
  } catch (err) {
    // Flair is a bonus: a subreddit with flair disabled must not break play.
    console.warn(JSON.stringify({ evt: 'flair_failed', message: message(err) }));
    await alertOnRepeat('flair', message(err));
    return false;
  }
};

/** Re-applies flair after something other than a cut changed it (a badge choice, a trophy). */
export const refreshFlair = async (userId: string, username: string, todayOverride?: number): Promise<void> => {
  const { text, current } = await game.flairNow(userId, todayOverride);
  if (text !== current) {
    await applyFlair({ userId, username }, text, todayOverride);
  } else if (text) {
    await game.touchFlair(userId, todayOverride);
  } else {
    // Neither has flair nor wants flair: remove from the stale-flair tracking set.
    await game.recordFlair(userId, '', todayOverride);
  }
};

/** Daily: update or remove flair for players whose streak, crown or trophy ran out while they were away. */
export const sweepFlair = async (todayOverride?: number): Promise<number> => {
  if (!(await settingOn('streakFlair'))) return 0;
  const lock = await game.claimFlairSweep();
  if (!lock) return 0;
  try {
    const stale = await game.staleFlairs(50, todayOverride);
    for (const p of stale) await refreshFlair(p.userId, p.username, todayOverride);
    return stale.length;
  } finally {
    await game.releaseFlairSweep(lock);
  }
};

/** Tells everyone watching the results screen about a new cut. */
export const broadcastCut = async (day: number, msg: LiveMessage): Promise<void> => {
  try {
    await realtime.send(liveChannel(day), { players: msg.players, bins: [...msg.bins] });
  } catch (err) {
    console.warn(JSON.stringify({ evt: 'realtime_failed', message: message(err) }));
  }
};

export type FinalizeStatus = 'posted' | 'already' | 'empty' | 'disabled' | 'no_post' | 'failed';

/** Crowns yesterday's champion and posts the results on yesterday's post. */
export const finalizeDay = async (day: number, nowToday?: number): Promise<FinalizeStatus> => {
  if (day < 1) return 'empty';
  const summary = await game.summarizeDay(day, context.subredditName, nowToday);
  if (!summary) return 'empty';
  if (summary.champion && summary.champion.username && summary.championFlair !== null) {
    await applyFlair(
      { userId: summary.champion.userId, username: summary.champion.username },
      summary.championFlair,
      nowToday
    );
  }
  if (!(await settingOn('resultsComment'))) return 'disabled';
  const postId = await game.postIdForDay(day);
  if (!postId || !isPostId(postId)) return 'no_post';
  const claim = await game.claimResultsComment(day);
  if (!claim) return 'already';
  const hidden = summary.champion ? (await redis.hGet(keys.hidden(), summary.champion.userId)) !== undefined : false;
  let commentId: string;
  try {
    commentId = (await reddit.submitComment({ id: postId, text: resultsComment(summary, hidden), runAs: 'APP' })).id;
  } catch (err) {
    // Give the claim back so the next run (or the next scheduler tick) can retry.
    await game.releaseClaim(claim);
    logError('results_comment', err);
    await alertOnRepeat('results comment', message(err));
    return 'failed';
  }
  // The comment exists now; a failure to record that must not lead to a second one.
  await game.settleClaim(claim, commentId).catch((err: unknown) => logError('results_comment_settle', err));
  return 'posted';
};

/** Posts a claimed text post, releasing the claim if Reddit refuses so a later run can retry. */
const postOnce = async (
  claim: Awaited<ReturnType<typeof game.claimRecap>>,
  build: () => Promise<{ title: string; text: string } | null>
): Promise<boolean> => {
  if (!claim) return false;
  let postId: string;
  try {
    const content = await build();
    if (!content) {
      await game.releaseClaim(claim);
      return false;
    }
    postId = (await reddit.submitPost({ subredditName: context.subredditName, title: content.title, text: content.text })).id;
  } catch (err) {
    await game.releaseClaim(claim);
    throw err;
  }
  await game.settleClaim(claim, postId).catch((err: unknown) => logError('post_settle', err));
  return true;
};

/** Monday 00:00 UTC (Sunday afternoon in the Americas): post last week's recap. */
export const postWeeklyRecap = async (today: number): Promise<void> => {
  if (!game.isWeekStart(today)) return;
  const config = await game.config();
  if (!config.weeklyRecap) return;
  const week = game.weekOf(today - 1);
  await postOnce(await game.claimRecap(week), () => game.weeklyRecap(week));
};

/** The 1st of the month: post last season's results and hand out trophies. */
export const postSeasonResults = async (today: number): Promise<void> => {
  if (!game.isSeasonStart(today)) return;
  const config = await game.config();
  if (!config.seasonPost) return;
  const season = game.seasonOf(today - 1);
  let winners: readonly { userId: string; username: string | null; trophy: string }[] = [];
  const posted = await postOnce(await game.claimSeasonPost(season), async () => {
    const results = await game.seasonResults(season);
    winners = results?.winners ?? [];
    return results;
  });
  if (posted) {
    await game.awardSeasonTrophies(winners, today);
    for (const w of winners) {
      if (w.username) await refreshFlair(w.userId, w.username, today);
    }
  }
};

/**
 * Daily reminder for players who opted in here. Reddit's notifications plugin
 * is experimental; if it isn't enabled for the app, this logs and moves on.
 */
export const sendReminders = async (day: number, postId: string): Promise<number> => {
  const config = await game.config();
  if (!config.reminders || !isPostId(postId)) return 0;
  const spec = await game.effectiveSpec(day);
  const rule = RULES[spec.ruleId];
  let sent = 0;
  for (let offset = 0; ; offset += 1000) {
    const rawIds = await game.reminderBatch(offset, 1000);
    const ids = rawIds.filter(isUserId);
    if (ids.length) {
      const res = await notifications.enqueue({
        title: `One Cut #${day} is out ✂️`,
        body: `Today: ${rule.title}. ${rule.instruction}`,
        recipients: ids.map((userId) => ({ userId, link: postId, data: {} })),
      });
      sent += res.successCount;
    }
    if (rawIds.length < 1000) break;
  }
  return sent;
};

export const today = (): number => dayNumberAt(Date.now());

export const errorMessage = message;
