import { isoDate } from '../../shared/day';

/**
 * Every Redis key the game uses (all scoped to one subreddit by Devvit, except
 * the league keys, which live in the global scope). See ARCHITECTURE.md.
 */
export const keys = {
  // Puzzles and posts
  puzzle: (day: number) => `puzzle:${day}`, // hash: postId, createdAt, spec, ruleId, title
  postDay: (postId: string) => `post:${postId}`, // string: day
  postLock: (day: number) => `lock:post:${day}`, // hash: owner → claim token
  heal: (day: number) => `heal:${day}`, // string: last failed self-heal attempt (ms)
  override: (day: number) => `override:${day}`, // string: JSON override
  config: () => 'config', // string: JSON GameConfig

  // One day's play
  cuts: (day: number) => `cuts:${day}`, // hash: userId → CutRecord JSON
  scores: (day: number) => `scores:${day}`, // zset: userId → error
  podium: (day: number) => `podium:${day}`, // zset: eligible, unflagged userId → error
  heat: (day: number) => `heat:${day}`, // hash: "theta.rho" → count
  seen: (day: number) => `seen:${day}`, // hash: userId → first view (ms)
  shared: (day: number) => `shared:${day}`, // hash: userId → commentId | "pending:<ms>"
  final: (day: number) => `final:${day}`, // hash: commentId (or claim token), median, players
  crowdCache: (day: number) => `crowdcache:${day}`, // string: Crowd JSON, 15 s
  deletedToday: (day: number) => `deleted:${day}`, // hash: userId → "1" (blocks same-day retry after delete-me), 2d
  practiced: (day: number) => `practiced:${day}`, // hash: userId → "1" (viewed/practiced day before cutting), 2d

  // Players
  user: (userId: string) => `user:${userId}`, // hash: Stats
  hist: (userId: string) => `hist:${userId}`, // zset: day → error
  ach: (userId: string) => `ach:${userId}`, // hash: achievementId → day
  names: () => 'names', // hash: userId → username
  hidden: () => 'hidden', // hash: userId → "1" for players hidden from boards
  streaks: () => 'streaks', // zset: userId → streak at last play
  reminders: () => 'reminders', // zset: userId → opted-in at (ms)
  flags: () => 'flags', // hash: userId → Flag JSON
  confirmedFlags: () => 'flags:confirmed', // hash: userId → "1" (persists confirmed anti-cheat flag across delete-me)
  flaired: () => 'flaired', // zset: userId → day their One Cut flair was last checked

  // Boards
  week: (w: number) => `week:${w}`, // zset: userId → points
  weekPlays: (w: number) => `weekplays:${w}`, // hash: userId → cuts
  season: (key: string) => `season:${key}`, // zset: userId → points
  seasonPlays: (key: string) => `seasonplays:${key}`, // hash: userId → cuts
  recap: (w: number) => `recap:${w}`, // hash: post → claim token, then post id
  seasonPost: (key: string) => `seasonpost:${key}`, // hash: post → claim token, then post id

  // Sharing and challenges
  challenge: (id: string) => `challenge:${id}`, // hash: u, n, d, e
  challengeEntries: (id: string) => `challenge:entries:${id}`, // hash: userId → { u, e, l } JSON
  myChallenge: (day: number) => `mychallenge:${day}`, // hash: userId → challenge id
  joinedChallenges: (userId: string) => `chjoined:${userId}`, // hash: challengeId → "1", 30d
  rivals: (userId: string) => `rivals:${userId}`, // hash: opponentId → { w, l, t } JSON
  rivalRecorded: (day: number) => `rival:d:${day}`, // hash: "a:b" → "1", 400d

  // Community shapes
  shapes: () => 'shapes', // hash: id → Submission JSON
  shapesPending: () => 'shapes:pending', // zset: id → submitted at (ms)
  shapesToday: (userId: string, day: number) => `shapes:n:${userId}:${day}`,
  shapeVotes: (id: string) => `shapes:votes:${id}`, // hash: userId → "1"
  shapeVoteCount: () => 'shapes:votecount', // hash: shapeId → vote count

  // Ops
  rate: (action: string, userId: string, bucket: number) => `rate:${action}:${userId}:${bucket}`,
  errors: () => 'errors', // zset: JSON → time (latest 100 server errors)
  clientErrors: () => 'errors:client', // zset: JSON → time (latest 100 client errors)
  errorCount: (day: number) => `errcount:${day}`, // hash: kind → count
  failures: (day: number) => `fail:${day}`, // hash: kind → count
  alerts: (day: number) => `alerts:${day}`, // hash: kind → "1" once modmail is sent
  modCache: (userId: string) => `mod:${userId}`, // string: "1" | "0", 10 min
  overviewCache: () => 'modoverview', // string: JSON, 60 s
  flairSweepLock: () => 'lock:flairsweep', // hash: owner → claim token

  // Global scope (all subreddits)
  league: (day: number) => `league:${day}`, // zset: subreddit → median
  leaguePlayers: (day: number) => `leaguen:${day}`, // hash: subreddit → players
};

/** Week 1 is puzzles #1–#7 (Mon 23 – Sun 29 Nov 2026). */
export const weekOf = (day: number): number => Math.floor((day - 1) / 7) + 1;
export const weekDays = (w: number): { from: number; to: number } => ({ from: (w - 1) * 7 + 1, to: w * 7 });

/** Seasons are calendar months (UTC), e.g. "2026-12". */
export const seasonOf = (day: number): string => isoDate(day).slice(0, 7);

export const RETENTION_SECONDS = 400 * 24 * 60 * 60;
