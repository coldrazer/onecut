import { dayNumberAt } from '../../shared/day';
import { heatKey } from '../../shared/heat';
import { invalidateOverview } from './admin';
import { forgetShapesBy } from './community';
import { keys, RETENTION_SECONDS, seasonOf, weekOf } from './keys';
import { parseRecord, readStats, type Ctx } from './store';

/**
 * "Delete my data": removes a player's cuts (and their marks in the heatmap,
 * scores and podiums), history, points, badges, preferences, challenges and
 * shape submissions. Keeps minimal anti-abuse markers (no PII) so deleted
 * accounts can't re-roll today's cut or wipe confirmed cheat flags.
 */
export const deleteUserData = async (ctx: Ctx, userId: string): Promise<{ removedDays: number; flair: string }> => {
  const { redis } = ctx;
  const today = dayNumberAt(ctx.now());
  const stats = await readStats(ctx, userId);
  const days = (await redis.zRange(keys.hist(userId), 0, -1, { by: 'rank' }))
    .map((m) => Number(m.member))
    .filter(Number.isInteger);
  const weeks = new Set<number>();
  const seasons = new Set<string>();
  for (const day of days) {
    const record = parseRecord(await redis.hGet(keys.cuts(day), userId));
    if (record) {
      for (const line of record.l) {
        const bin = heatKey(line);
        if (bin) await redis.hIncrBy(keys.heat(day), bin, -1);
      }
    }
    if (day === today) {
      await redis.hSet(keys.deletedToday(today), { [userId]: '1' });
      await redis.expire(keys.deletedToday(today), 2 * 86_400);
    } else if (day < today) {
      await redis.hSet(keys.practiced(day), { [userId]: '1' });
      await redis.expire(keys.practiced(day), RETENTION_SECONDS);
    }
    await redis.hDel(keys.cuts(day), [userId]);
    await redis.zRem(keys.scores(day), [userId]);
    await redis.zRem(keys.podium(day), [userId]);
    await redis.hDel(keys.shared(day), [userId]);
    await redis.hDel(keys.seen(day), [userId]);
    await redis.del(keys.crowdCache(day));
    const challenge = await redis.hGet(keys.myChallenge(day), userId);
    if (challenge) {
      await redis.del(keys.challenge(challenge), keys.challengeEntries(challenge));
      await redis.hDel(keys.myChallenge(day), [userId]);
    }
    weeks.add(weekOf(day));
    seasons.add(seasonOf(day));
  }
  const [joinedChallenges, rivalOpponents] = await Promise.all([
    redis.hKeys(keys.joinedChallenges(userId)),
    redis.hKeys(keys.rivals(userId)),
  ]);
  for (const chId of joinedChallenges) {
    await redis.hDel(keys.challengeEntries(chId), [userId]);
  }
  for (const oppId of rivalOpponents) {
    await redis.hDel(keys.rivals(oppId), [userId]);
  }
  // Also scrub seen markers on recent days the player opened without cutting.
  const played = new Set(days);
  for (let d = today; d >= Math.max(1, today - 30); d--) {
    if (!played.has(d)) await redis.hDel(keys.seen(d), [userId]);
  }
  for (const w of weeks) {
    await redis.zRem(keys.week(w), [userId]);
    await redis.hDel(keys.weekPlays(w), [userId]);
  }
  for (const s of seasons) {
    await redis.zRem(keys.season(s), [userId]);
    await redis.hDel(keys.seasonPlays(s), [userId]);
  }
  await redis.zRem(keys.streaks(), [userId]);
  await redis.zRem(keys.flaired(), [userId]);
  await redis.zRem(keys.reminders(), [userId]);
  await redis.hDel(keys.names(), [userId]);
  await redis.hDel(keys.hidden(), [userId]);
  await redis.hDel(keys.flags(), [userId]);
  await redis.del(
    keys.user(userId),
    keys.hist(userId),
    keys.ach(userId),
    keys.modCache(userId),
    keys.shapesToday(userId, today),
    keys.joinedChallenges(userId),
    keys.rivals(userId)
  );
  await forgetShapesBy(ctx, userId);
  await invalidateOverview(ctx);
  ctx.log('user_deleted', { days: days.length });
  return { removedDays: days.length, flair: stats.flair };
};
