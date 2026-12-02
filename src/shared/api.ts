import type { AchievementId } from './achievements';
import type { GameConfig } from './config';
import type { CutLine, Point } from './geometry';
import type { HeatBin } from './heat';
import type { PuzzleSpec } from './puzzle';
import type { GradeThresholds, RuleId } from './rules';

/** The logged-in player looking at the post. */
export type Viewer = {
  readonly username: string;
  readonly snoovatar: string | null;
  readonly isMod: boolean;
  /** Hidden from the podium and recaps. */
  readonly hidden: boolean;
  readonly reminders: boolean;
};

export type PlayerStats = {
  /** Consecutive puzzle days played (kept alive by spare blades). */
  readonly streak: number;
  readonly best: number;
  readonly plays: number;
  /** Spare blades: each covers one missed day. */
  readonly blades: number;
  /** Plays remaining until the next spare blade (0 when full). */
  readonly nextBladeIn: number;
  /** Blades needed right now to bridge missed day(s) when returning. */
  readonly bladesNeeded: number;
  /** True when the player has a live streak and hasn't played today yet. */
  readonly atRisk: boolean;
};

export type PodiumEntry = {
  readonly rank: number;
  readonly username: string;
  readonly snoovatar: string | null;
  readonly error: number;
  /** Their cut, so others can replay it on their own board. */
  readonly lines: readonly CutLine[];
  /** The player chose to hide their name. */
  readonly anonymous: boolean;
};

/** The viewer's own locked-in cut for this puzzle. */
export type MyCut = {
  readonly lines: readonly CutLine[];
  readonly pieces: readonly number[];
  readonly error: number;
  /** 1 = sharpest cut in this subreddit today. */
  readonly rank: number;
  /** "Closer than X% of players"; null when nobody else has played yet. */
  readonly percentile: number | null;
  readonly shared: boolean;
  /** Points this cut earned on the weekly and season boards. */
  readonly points: number;
};

/** What everyone else did. Only sent after the viewer has cut, so no spoilers. */
export type Crowd = {
  readonly players: number;
  readonly heat: readonly HeatBin[];
  readonly podium: readonly PodiumEntry[];
  /** The middle cut's error: the puzzle's "par". */
  readonly median: number | null;
};

export type ClientConfig = {
  readonly grades: GradeThresholds;
  readonly banner: string;
  readonly communityShapes: boolean;
  readonly reminders: boolean;
  /** Weekday (0 = Sunday) community shapes are played on. */
  readonly shapeOfWeekDay: number;
};

export type StateResponse = {
  readonly type: 'state';
  /** The puzzle number of this post. */
  readonly day: number;
  /** Today's puzzle number. */
  readonly today: number;
  /** Today's post, when this post is an older puzzle and today's exists. */
  readonly todayPostId: string | null;
  readonly subredditName: string;
  readonly viewer: Viewer | null;
  readonly stats: PlayerStats | null;
  readonly players: number;
  /** Current median error ("par") when at least 3 players have cut; null otherwise. */
  readonly par: number | null;
  readonly mine: MyCut | null;
  readonly crowd: Crowd | null;
  /** The puzzle actually in play (may differ from the generated one). */
  readonly puzzle: PuzzleSpec;
  readonly config: ClientConfig;
};

export type CutRequest = {
  readonly lines: readonly (readonly number[])[];
};

export type CutResponse = {
  readonly type: 'cut';
  /** False when the viewer had already cut this puzzle (the old cut stands). */
  readonly recorded: boolean;
  readonly state: StateResponse;
  /** Badges earned by this cut. */
  readonly achievements: readonly AchievementId[];
  /** Spare blades used to keep the streak alive. */
  readonly bladesUsed: number;
};

export type ShareResponse = { readonly type: 'share'; readonly commentId: string };

export type ChallengeCreated = { readonly type: 'challenge'; readonly id: string };

export type ChallengeEntry = {
  readonly rank: number;
  readonly username: string;
  readonly anonymous: boolean;
  readonly error: number;
  readonly lines: readonly CutLine[];
  readonly me: boolean;
};

export type RivalRecord = {
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
};

export type ChallengeInfo = {
  readonly type: 'challenge-info';
  readonly day: number;
  readonly username: string;
  readonly anonymous: boolean;
  readonly error: number;
  readonly rival: RivalRecord | null;
  readonly entries: readonly ChallengeEntry[];
};

export type HistoryEntry = {
  readonly day: number;
  readonly ruleId: RuleId;
  readonly error: number;
  /** That day's median, when known. */
  readonly par: number | null;
};

export type BoardPlace = {
  readonly rank: number;
  readonly points: number;
  readonly plays: number;
  readonly players: number;
};

export type StatsResponse = {
  readonly type: 'stats';
  readonly stats: PlayerStats;
  /** Most recent first, up to 60 days. */
  readonly history: readonly HistoryEntry[];
  readonly byRule: readonly { readonly ruleId: RuleId; readonly plays: number; readonly average: number }[];
  readonly best: HistoryEntry | null;
  readonly achievements: readonly { readonly id: AchievementId; readonly day: number }[];
  readonly badge: AchievementId | null;
  readonly week: BoardPlace | null;
  readonly season: BoardPlace | null;
  readonly practice: number;
  readonly shares: number;
  readonly hidden: boolean;
  readonly reminders: boolean;
};

export type BoardEntry = {
  readonly rank: number;
  readonly username: string;
  readonly anonymous: boolean;
  readonly points: number;
  readonly plays: number;
  readonly me: boolean;
};

export type LeagueEntry = {
  readonly rank: number;
  readonly subredditName: string;
  readonly median: number;
  readonly players: number;
  readonly mine: boolean;
};

export type BoardsResponse = {
  readonly type: 'boards';
  readonly week: {
    readonly index: number;
    readonly fromDay: number;
    readonly toDay: number;
    readonly entries: readonly BoardEntry[];
    readonly me: BoardPlace | null;
  };
  readonly season: {
    readonly key: string;
    readonly entries: readonly BoardEntry[];
    readonly me: BoardPlace | null;
  };
  readonly league: {
    readonly day: number;
    readonly entries: readonly LeagueEntry[];
    readonly mine: LeagueEntry | null;
    readonly minPlayers: number;
  };
};

export type ArchiveEntry = {
  readonly day: number;
  readonly ruleId: RuleId;
  readonly title: string | null;
  readonly players: number;
  readonly myError: number | null;
};

export type ArchiveResponse = {
  readonly type: 'archive';
  readonly today: number;
  readonly entries: readonly ArchiveEntry[];
};

export type DayResponse = {
  readonly type: 'day';
  readonly puzzle: PuzzleSpec;
  /** The crowd, once the day is over or the viewer has cut it. */
  readonly crowd: Crowd | null;
  readonly myError: number | null;
};

export type PracticeResponse = {
  readonly type: 'practice';
  readonly pieces: readonly number[];
  readonly error: number;
  readonly achievements: readonly AchievementId[];
  readonly practice: number;
};

export type ShapeSubmitResponse = { readonly type: 'shape'; readonly id: string };

export type PublicShape = {
  readonly id: string;
  readonly name: string;
  readonly username: string;
  readonly outline: readonly Point[];
  readonly votes: number;
  readonly voted: boolean;
  readonly mine: boolean;
};

export type PendingShapesResponse = { readonly type: 'pending-shapes'; readonly shapes: readonly PublicShape[] };

export type ShapeVoteResponse = {
  readonly type: 'shape-vote';
  readonly id: string;
  readonly votes: number;
  readonly voted: boolean;
};

export type PrefsResponse = {
  readonly type: 'prefs';
  readonly hidden: boolean;
  readonly badge: AchievementId | null;
  readonly reminders: boolean;
};

export type DeleteResponse = { readonly type: 'deleted'; readonly removedDays: number };

export type OkResponse = { readonly type: 'ok' };

export type ModDay = {
  readonly day: number;
  readonly ruleId: RuleId;
  readonly players: number;
  readonly viewers: number;
  readonly shares: number;
  readonly median: number | null;
  /** Share of this day's players who played the next day / a week later. */
  readonly d1: number | null;
  readonly d7: number | null;
};

export type ModShape = {
  readonly id: string;
  readonly username: string;
  readonly name: string;
  readonly outline: readonly Point[];
  readonly createdAt: number;
  readonly status: 'pending' | 'approved' | 'rejected';
  readonly day: number | null;
  readonly votes: number;
};

export type ModFlag = {
  readonly userId: string;
  readonly username: string;
  readonly reason: string;
  readonly day: number;
  readonly at: number;
};

export type ModError = {
  readonly at: number;
  readonly kind: string;
  readonly where: string;
  readonly message: string;
};

export type ModUpcoming = {
  readonly day: number;
  readonly ruleId: RuleId;
  /** 'variant:2', 'shape:<id>', or null for the normal puzzle. */
  readonly override: string | null;
  readonly locked: boolean;
};

export type ModOverviewResponse = {
  readonly type: 'mod-overview';
  readonly today: number;
  readonly days: readonly ModDay[];
  readonly upcoming: readonly ModUpcoming[];
  readonly pending: readonly ModShape[];
  readonly flags: readonly ModFlag[];
  readonly errors: readonly ModError[];
  readonly failures: Readonly<Record<string, number>>;
  readonly funnel: {
    readonly viewers: number;
    readonly players: number;
    readonly shares: number;
    readonly cutRate: number | null;
    readonly shareRate: number | null;
  };
  readonly ruleDifficulty: readonly {
    readonly ruleId: RuleId;
    readonly days: number;
    readonly avgMedian: number | null;
    readonly totalPlayers: number;
  }[];
  readonly config: GameConfig;
};

export type ModPreviewResponse = { readonly type: 'mod-preview'; readonly puzzle: PuzzleSpec };

export type ModRecoverResponse = { readonly type: 'mod-recover'; readonly message: string };

/** Sent over the live channel after every recorded cut. */
export type LiveMessage = {
  readonly players: number;
  /** Heat bins the new cut fell into ("theta.rho"). */
  readonly bins: readonly string[];
};

export type ErrorCode =
  | 'NOT_A_PUZZLE'
  | 'LOGIN_REQUIRED'
  | 'BAD_CUT'
  | 'BAD_REQUEST'
  | 'NOT_PLAYED'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ALREADY_SHARED'
  | 'CANNOT_COMMENT'
  | 'UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'SERVER';

export type ApiError = {
  readonly type: 'error';
  readonly code: ErrorCode;
  readonly message: string;
};

/** "Closer than X%": share of other players with a worse cut. */
export const percentileFor = (rank: number, players: number): number | null =>
  players > 1 ? Math.min(100, Math.max(0, Math.round((100 * (players - rank)) / (players - 1)))) : null;

/** Live-update channel name for a puzzle (letters, numbers and underscores only). */
export const liveChannel = (day: number): string => `onecut_${day}`;
