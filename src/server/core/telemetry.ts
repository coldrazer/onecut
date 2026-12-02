import type { ModError } from '../../shared/api';
import { cleanText } from '../../shared/config';
import { dayNumberAt } from '../../shared/day';
import { keys } from './keys';
import { randomId, type Ctx } from './store';

/**
 * Error reporting: the client and server both record errors here (latest 200
 * kept), moderators see them in the dashboard, and repeated failures of the
 * same kind in one day trigger a single modmail alert.
 */

export const ERRORS_KEPT = 100;
/** Failures of one kind in a day before moderators get a modmail. */
export const ALERT_AFTER = 3;

const CLIENT_KINDS = new Set(['boundary', 'window', 'rejection', 'realtime', 'api', 'render']);

const normalizeKind = (raw: string): { kind: string; isClient: boolean } => {
  const cleaned = cleanText(raw, 40) || 'unknown';
  if (cleaned === 'client') return { kind: 'client', isClient: true };
  if (cleaned.startsWith('client:')) {
    const sub = cleaned.slice(7);
    return { kind: CLIENT_KINDS.has(sub) ? cleaned : 'client:other', isClient: true };
  }
  return { kind: cleaned, isClient: false };
};

export const recordError = async (
  ctx: Ctx,
  report: { kind: string; where: string; message: string }
): Promise<void> => {
  const at = ctx.now();
  const { kind, isClient } = normalizeKind(report.kind);
  const entry: ModError & { id: string } = {
    id: randomId(),
    at,
    kind,
    where: cleanText(report.where, 80) || 'unknown',
    message: cleanText(report.message, 300) || '(no message)',
  };
  const key = isClient ? keys.clientErrors() : keys.errors();
  await ctx.redis.zAdd(key, { member: JSON.stringify(entry), score: at });
  await ctx.redis.zRemRangeByRank(key, 0, -(ERRORS_KEPT + 1));
  const day = dayNumberAt(at);
  await ctx.redis.hIncrBy(keys.errorCount(day), entry.kind, 1);
  await ctx.redis.expire(keys.errorCount(day), 30 * 86_400);
};

const parseErrors = (rows: { member: string; score: number }[]): ModError[] => {
  const out: ModError[] = [];
  for (const row of rows) {
    try {
      const v: unknown = JSON.parse(row.member);
      if (typeof v !== 'object' || v === null) continue;
      const at: unknown = Reflect.get(v, 'at');
      const kind: unknown = Reflect.get(v, 'kind');
      const where: unknown = Reflect.get(v, 'where');
      const message: unknown = Reflect.get(v, 'message');
      if (typeof at === 'number' && typeof kind === 'string' && typeof where === 'string' && typeof message === 'string') {
        out.push({ at, kind, where, message });
      }
    } catch {
      // skip unreadable rows
    }
  }
  return out;
};

export const recentErrors = async (ctx: Ctx, limit = 30): Promise<ModError[]> => {
  const [serverRows, clientRows] = await Promise.all([
    ctx.redis.zRange(keys.errors(), 0, limit - 1, { by: 'rank', reverse: true }),
    ctx.redis.zRange(keys.clientErrors(), 0, limit - 1, { by: 'rank', reverse: true }),
  ]);
  return [...parseErrors(serverRows), ...parseErrors(clientRows)].sort((a, b) => b.at - a.at).slice(0, limit);
};

/**
 * Counts a failure of a background job. Returns true exactly once per kind
 * per day, when the count reaches ALERT_AFTER: that caller sends the modmail.
 */
export const recordFailure = async (ctx: Ctx, kind: string): Promise<boolean> => {
  const day = dayNumberAt(ctx.now());
  const n = await ctx.redis.hIncrBy(keys.failures(day), kind, 1);
  await ctx.redis.expire(keys.failures(day), 14 * 86_400);
  if (n < ALERT_AFTER) return false;
  const claimed = (await ctx.redis.hSetNX(keys.alerts(day), kind, '1')) === 1;
  if (claimed) await ctx.redis.expire(keys.alerts(day), 14 * 86_400);
  return claimed;
};

export const failuresToday = async (ctx: Ctx): Promise<Record<string, number>> => {
  const raw = await ctx.redis.hGetAll(keys.failures(dayNumberAt(ctx.now())));
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Number(v) || 0]));
};
