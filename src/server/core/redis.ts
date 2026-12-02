/**
 * The slice of the Devvit Redis client the game uses. Devvit's `redis` export
 * satisfies this type (the compiler checks it in src/server/reddit.ts), and so
 * does the in-memory version used by tests, the local preview and the offline
 * scripts.
 */

export type ZMember = { member: string; score: number };

export type ZRangeOpts = { by: 'rank'; reverse?: boolean };

export type TxLike = {
  multi(): Promise<void>;
  /** Null, undefined or a throw means the transaction was aborted. */
  exec(): Promise<unknown[] | null | undefined>;
  discard(): Promise<void>;
  unwatch(): Promise<unknown>;
  set(key: string, value: string): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  zAdd(key: string, ...members: ZMember[]): Promise<unknown>;
  zIncrBy(key: string, member: string, value: number): Promise<unknown>;
  hSet(key: string, fieldValues: { [field: string]: string }): Promise<unknown>;
  hIncrBy(key: string, field: string, value: number): Promise<unknown>;
  hDel(key: string, fields: string[]): Promise<unknown>;
  expire(key: string, seconds: number): Promise<unknown>;
};

/** Commands used on Devvit's cross-subreddit (global) Redis scope. */
export type GlobalRedisLike = {
  zAdd(key: string, ...members: ZMember[]): Promise<number>;
  zRange(key: string, start: number, stop: number, options: ZRangeOpts): Promise<{ member: string; score: number }[]>;
  zRank(key: string, member: string): Promise<number | undefined>;
  zScore(key: string, member: string): Promise<number | undefined>;
  zCard(key: string): Promise<number>;
  hSet(key: string, fieldValues: { [field: string]: string }): Promise<number>;
  hMGet(key: string, fields: string[]): Promise<(string | null)[]>;
  expire(key: string, seconds: number): Promise<unknown>;
};

export type RedisLike = {
  readonly global: GlobalRedisLike;
  watch(...keys: string[]): Promise<TxLike>;
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  incrBy(key: string, value: number): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hMGet(key: string, fields: string[]): Promise<(string | null)[]>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hKeys(key: string): Promise<string[]>;
  hLen(key: string): Promise<number>;
  hSet(key: string, fieldValues: { [field: string]: string }): Promise<number>;
  hSetNX(key: string, field: string, value: string): Promise<number>;
  hDel(key: string, fields: string[]): Promise<number>;
  hIncrBy(key: string, field: string, value: number): Promise<number>;
  zAdd(key: string, ...members: ZMember[]): Promise<number>;
  zIncrBy(key: string, member: string, value: number): Promise<number>;
  zRem(key: string, members: string[]): Promise<number>;
  zRemRangeByRank(key: string, start: number, stop: number): Promise<number>;
  zCard(key: string): Promise<number>;
  zRank(key: string, member: string): Promise<number | undefined>;
  zScore(key: string, member: string): Promise<number | undefined>;
  zRange(key: string, start: number, stop: number, options: ZRangeOpts): Promise<{ member: string; score: number }[]>;
};
