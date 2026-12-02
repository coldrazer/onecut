import { randomId, type Ctx } from './store';

/**
 * Once-only work (creating the daily post, posting a comment or recap) is
 * guarded by a claim: a hash field set with HSETNX to a timestamped "pending"
 * token. The holder settles it with the result or releases it on failure, so a
 * transient error never blocks a retry. If the holder dies without doing
 * either, the claim goes stale and the next caller takes it over with a
 * WATCH/MULTI/EXEC compare-and-set, so two callers can't both win.
 */

const PENDING = 'pending:';

export type Claim = { readonly key: string; readonly field: string; readonly token: string };

export const isPending = (value: string | undefined): boolean => value !== undefined && value.startsWith(PENDING);

const pendingSince = (value: string): number => Number(value.slice(PENDING.length).split(':')[0]);

/** Takes the claim, or returns null if someone holds a fresh one or the work is already done. */
export const claim = async (ctx: Ctx, key: string, field: string, staleMs: number): Promise<Claim | null> => {
  const token = `${PENDING}${ctx.now()}:${randomId()}`;
  if ((await ctx.redis.hSetNX(key, field, token)) === 1) return { key, field, token };
  const tx = await ctx.redis.watch(key);
  let current: string | undefined;
  try {
    current = await ctx.redis.hGet(key, field);
  } catch (err) {
    await tx.unwatch().catch(() => undefined);
    throw err;
  }
  const takeOver =
    current === undefined || (isPending(current) && !(ctx.now() - pendingSince(current) <= staleMs));
  if (!takeOver) {
    await tx.unwatch();
    return null;
  }
  await tx.multi();
  await tx.hSet(key, { [field]: token });
  let result: unknown[] | null | undefined;
  try {
    result = await tx.exec();
  } catch {
    result = null;
  }
  if (!Array.isArray(result) || result.length === 0) return null;
  ctx.log('claim_taken_over', { key, field });
  return { key, field, token };
};

/** Marks the work done (the value is usually the id of what was created), only if we still hold the claim. */
export const settle = async (ctx: Ctx, c: Claim, value: string): Promise<boolean> => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await ctx.redis.watch(c.key);
    let current: string | undefined;
    try {
      current = await ctx.redis.hGet(c.key, c.field);
    } catch (err) {
      await tx.unwatch().catch(() => undefined);
      throw err;
    }
    if (current !== c.token) {
      await tx.unwatch();
      return false;
    }
    await tx.multi();
    await tx.hSet(c.key, { [c.field]: value });
    let result: unknown[] | null | undefined;
    try {
      result = await tx.exec();
    } catch {
      result = null;
    }
    if (Array.isArray(result) && result.length > 0) return true;
  }
  return false;
};

/** Gives the claim back after a failure, unless someone else has since taken it over. */
export const release = async (ctx: Ctx, c: Claim): Promise<void> => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const tx = await ctx.redis.watch(c.key);
    let current: string | undefined;
    try {
      current = await ctx.redis.hGet(c.key, c.field);
    } catch (err) {
      await tx.unwatch().catch(() => undefined);
      throw err;
    }
    if (current !== c.token) {
      await tx.unwatch();
      return;
    }
    await tx.multi();
    await tx.hDel(c.key, [c.field]);
    let result: unknown[] | null | undefined;
    try {
      result = await tx.exec();
    } catch {
      result = null;
    }
    if (Array.isArray(result) && result.length > 0) return;
  }
};
