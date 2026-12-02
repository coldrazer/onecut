import type { GlobalRedisLike, RedisLike, TxLike, ZMember, ZRangeOpts } from './redis';

/**
 * In-memory Redis with the same semantics the game relies on: strings,
 * hashes, sorted sets, TTLs, WATCH/MULTI/EXEC and a separate "global" scope.
 * Used by unit tests, the browser preview and the offline scripts. Not used
 * on Reddit.
 */

type Entry =
  | { kind: 'string'; value: string; expiresAt: number | null }
  | { kind: 'hash'; value: Map<string, string>; expiresAt: number | null }
  | { kind: 'zset'; value: Map<string, number>; expiresAt: number | null };

type Store = ReturnType<typeof createStore>;

const createStore = (now: () => number) => {
  const data = new Map<string, Entry>();
  const versions = new Map<string, number>();

  const bump = (key: string): void => {
    versions.set(key, (versions.get(key) ?? 0) + 1);
  };

  const live = (key: string): Entry | undefined => {
    const entry = data.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= now()) {
      data.delete(key);
      bump(key);
      return undefined;
    }
    return entry;
  };

  const hash = (key: string, create: boolean): Map<string, string> | undefined => {
    const entry = live(key);
    if (entry) {
      if (entry.kind !== 'hash') throw new Error(`WRONGTYPE ${key} is a ${entry.kind}`);
      return entry.value;
    }
    if (!create) return undefined;
    const value = new Map<string, string>();
    data.set(key, { kind: 'hash', value, expiresAt: null });
    return value;
  };

  const zset = (key: string, create: boolean): Map<string, number> | undefined => {
    const entry = live(key);
    if (entry) {
      if (entry.kind !== 'zset') throw new Error(`WRONGTYPE ${key} is a ${entry.kind}`);
      return entry.value;
    }
    if (!create) return undefined;
    const value = new Map<string, number>();
    data.set(key, { kind: 'zset', value, expiresAt: null });
    return value;
  };

  const sorted = (key: string): ZMember[] => {
    const z = zset(key, false);
    if (!z) return [];
    return [...z.entries()]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score || (a.member < b.member ? -1 : a.member > b.member ? 1 : 0));
  };

  const dropIfEmpty = (key: string): void => {
    const entry = data.get(key);
    if (entry && entry.kind !== 'string' && entry.value.size === 0) data.delete(key);
  };

  const ops = {
    async get(key: string) {
      const entry = live(key);
      if (!entry) return undefined;
      if (entry.kind !== 'string') throw new Error(`WRONGTYPE ${key}`);
      return entry.value;
    },
    async set(key: string, value: string) {
      data.set(key, { kind: 'string', value, expiresAt: null });
      bump(key);
      return 'OK';
    },
    async del(...keys: string[]) {
      for (const key of keys) {
        data.delete(key);
        bump(key);
      }
    },
    async incrBy(key: string, value: number) {
      const entry = live(key);
      if (entry && entry.kind !== 'string') throw new Error(`WRONGTYPE ${key} is a ${entry.kind}`);
      const current = entry ? Number(entry.value) : 0;
      if (!Number.isFinite(current)) throw new Error('ERR value is not an integer or out of range');
      const next = current + value;
      data.set(key, { kind: 'string', value: String(next), expiresAt: entry?.expiresAt ?? null });
      bump(key);
      return next;
    },
    async expire(key: string, seconds: number) {
      const entry = live(key);
      if (entry) {
        entry.expiresAt = now() + seconds * 1000;
        bump(key);
      }
    },
    async hGet(key: string, field: string) {
      return hash(key, false)?.get(field);
    },
    async hMGet(key: string, fields: string[]) {
      const h = hash(key, false);
      return fields.map((f) => h?.get(f) ?? null);
    },
    async hGetAll(key: string) {
      return Object.fromEntries(hash(key, false) ?? []);
    },
    async hKeys(key: string) {
      return [...(hash(key, false)?.keys() ?? [])];
    },
    async hLen(key: string) {
      return hash(key, false)?.size ?? 0;
    },
    async hSet(key: string, fieldValues: { [field: string]: string }) {
      const h = hash(key, true);
      let added = 0;
      for (const [field, value] of Object.entries(fieldValues)) {
        if (!h?.has(field)) added++;
        h?.set(field, value);
      }
      bump(key);
      return added;
    },
    async hSetNX(key: string, field: string, value: string) {
      const h = hash(key, true);
      if (!h || h.has(field)) return 0;
      h.set(field, value);
      bump(key);
      return 1;
    },
    async hDel(key: string, fields: string[]) {
      const h = hash(key, false);
      let removed = 0;
      for (const f of fields) if (h?.delete(f)) removed++;
      dropIfEmpty(key);
      bump(key);
      return removed;
    },
    async hIncrBy(key: string, field: string, value: number) {
      const h = hash(key, true);
      const next = Number(h?.get(field) ?? 0) + value;
      h?.set(field, String(next));
      bump(key);
      return next;
    },
    async zAdd(key: string, ...members: ZMember[]) {
      const z = zset(key, true);
      let added = 0;
      for (const m of members) {
        if (!z?.has(m.member)) added++;
        z?.set(m.member, m.score);
      }
      bump(key);
      return added;
    },
    async zIncrBy(key: string, member: string, value: number) {
      const z = zset(key, true);
      const next = (z?.get(member) ?? 0) + value;
      z?.set(member, next);
      bump(key);
      return next;
    },
    async zRem(key: string, members: string[]) {
      const z = zset(key, false);
      let removed = 0;
      for (const m of members) if (z?.delete(m)) removed++;
      dropIfEmpty(key);
      bump(key);
      return removed;
    },
    async zRemRangeByRank(key: string, start: number, stop: number) {
      const all = sorted(key);
      const from = start < 0 ? Math.max(0, all.length + start) : start;
      const to = Math.min(all.length - 1, stop < 0 ? all.length + stop : stop);
      if (to < from || to < 0) return 0;
      const doomed = all.slice(from, to + 1).map((m) => m.member);
      const z = zset(key, false);
      for (const m of doomed) z?.delete(m);
      dropIfEmpty(key);
      bump(key);
      return doomed.length;
    },
    async zCard(key: string) {
      return zset(key, false)?.size ?? 0;
    },
    async zRank(key: string, member: string) {
      const index = sorted(key).findIndex((m) => m.member === member);
      return index < 0 ? undefined : index;
    },
    async zScore(key: string, member: string) {
      return zset(key, false)?.get(member);
    },
    async zRange(key: string, start: number, stop: number, options?: ZRangeOpts) {
      const all = sorted(key);
      if (options?.reverse) all.reverse();
      const from = start < 0 ? Math.max(0, all.length + start) : start;
      const to = Math.min(all.length - 1, stop < 0 ? all.length + stop : stop);
      if (to < from || to < 0) return [];
      return all.slice(from, to + 1);
    },
  };

  return { ops, data, versions, live };
};

export type MemoryRedis = RedisLike & {
  /** Every live key, for debugging and tests. */
  keys(): string[];
  /** Makes the next `n` EXEC calls abort, to test retry paths. */
  failNextExecs(n: number): void;
};

/** A global scope that several in-memory "subreddits" can share. */
export const createMemoryGlobal = (now: () => number = () => Date.now()): GlobalRedisLike & { keys(): string[]; del(...keys: string[]): Promise<unknown> } => {
  const s = createStore(now);
  return {
    ...s.ops,
    keys: () => [...s.data.keys()].filter((k) => s.live(k) !== undefined),
  };
};

export const createMemoryRedis = (now: () => number = () => Date.now(), global?: GlobalRedisLike): MemoryRedis => {
  const store: Store = createStore(now);
  const { ops, data, versions, live } = store;
  let execFailures = 0;

  const watch = async (...keys: string[]): Promise<TxLike> => {
    for (const k of keys) live(k);
    const seen = new Map(keys.map((k) => [k, versions.get(k) ?? 0]));
    const queue: (() => Promise<unknown>)[] = [];
    let queuing = false;
    const enqueue = (fn: () => Promise<unknown>): Promise<unknown> => {
      if (!queuing) return fn();
      queue.push(fn);
      return Promise.resolve(undefined);
    };
    return {
      async multi() {
        queuing = true;
      },
      async discard() {
        if (!queuing) throw new Error('ERR DISCARD without MULTI');
        queue.length = 0;
        queuing = false;
        seen.clear();
      },
      async unwatch() {
        queue.length = 0;
        queuing = false;
        seen.clear();
      },
      async exec() {
        queuing = false;
        if (execFailures > 0) {
          execFailures--;
          queue.length = 0;
          return null;
        }
        for (const [key, version] of seen) {
          live(key);
          if ((versions.get(key) ?? 0) !== version) {
            queue.length = 0;
            return null;
          }
        }
        const results: unknown[] = [];
        for (const fn of queue.splice(0)) results.push(await fn());
        return results;
      },
      set: (key, value) => enqueue(() => ops.set(key, value)),
      del: (...ks) => enqueue(() => ops.del(...ks)),
      zAdd: (key, ...members) => enqueue(() => ops.zAdd(key, ...members)),
      zIncrBy: (key, member, value) => enqueue(() => ops.zIncrBy(key, member, value)),
      hSet: (key, fieldValues) => enqueue(() => ops.hSet(key, fieldValues)),
      hIncrBy: (key, field, value) => enqueue(() => ops.hIncrBy(key, field, value)),
      hDel: (key, fields) => enqueue(() => ops.hDel(key, fields)),
      expire: (key, seconds) => enqueue(() => ops.expire(key, seconds)),
    };
  };

  return {
    ...ops,
    global: global ?? createMemoryGlobal(now),
    watch,
    keys: () => [...data.keys()].filter((k) => live(k) !== undefined),
    failNextExecs: (n: number) => {
      execFailures = n;
    },
  };
};
