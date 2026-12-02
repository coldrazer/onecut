import { weekdayOf } from './day';

export type RuleId = 'halve' | 'third' | 'holes' | 'quarters' | 'ratio' | 'pin' | 'slices';

export type Rule = {
  readonly id: RuleId;
  /** Short name shown on the post and the board (English; the client translates by id). */
  readonly title: string;
  /** One-line instruction (English; the client translates by id). */
  readonly instruction: string;
  /** Number of straight cuts the player makes. */
  readonly lines: 1 | 2;
  /** Target size of each region the cuts make, in percent, sorted smallest first. */
  readonly targets: readonly number[];
  /** The paper has holes punched in it. */
  readonly holes: boolean;
  /** The cut must pass through a marked pin. */
  readonly pin: boolean;
};

export const RULES: Readonly<Record<RuleId, Rule>> = {
  halve: {
    id: 'halve',
    title: 'Halve it',
    instruction: 'One straight cut. Two pieces of exactly the same size.',
    lines: 1,
    targets: [50, 50],
    holes: false,
    pin: false,
  },
  pin: {
    id: 'pin',
    title: 'Through the pin',
    instruction: 'Your cut must pass through the pin. Find the angle that halves the paper.',
    lines: 1,
    targets: [50, 50],
    holes: false,
    pin: true,
  },
  third: {
    id: 'third',
    title: 'Cut a third',
    instruction: 'One straight cut. Make one piece exactly a third of the paper.',
    lines: 1,
    targets: [100 / 3, 200 / 3],
    holes: false,
    pin: false,
  },
  ratio: {
    id: 'ratio',
    title: 'Cut 2 : 3',
    instruction: 'One straight cut. Make the pieces 2 to 3: exactly 40% and 60%.',
    lines: 1,
    targets: [40, 60],
    holes: false,
    pin: false,
  },
  holes: {
    id: 'holes',
    title: 'Mind the holes',
    instruction: 'One straight cut. Two equal pieces. Holes don’t count as paper.',
    lines: 1,
    targets: [50, 50],
    holes: true,
    pin: false,
  },
  quarters: {
    id: 'quarters',
    title: 'Double cut',
    instruction: 'Two straight cuts. Four pieces of exactly the same size.',
    lines: 2,
    targets: [25, 25, 25, 25],
    holes: false,
    pin: false,
  },
  slices: {
    id: 'slices',
    title: 'Three slices',
    instruction: 'Two straight cuts that don’t cross on the paper. Three pieces of exactly the same size.',
    lines: 2,
    // Two lines make four regions; one of them should be empty.
    targets: [0, 100 / 3, 100 / 3, 100 / 3],
    holes: false,
    pin: false,
  },
};

export const RULE_IDS: readonly RuleId[] = ['halve', 'pin', 'third', 'ratio', 'holes', 'quarters', 'slices'];

export const isRuleId = (v: unknown): v is RuleId => typeof v === 'string' && Object.hasOwn(RULES, v);

/** One rule per weekday, Sunday first. */
export type WeekSchedule = readonly RuleId[];

/** Mon halve · Tue pin · Wed third · Thu 2:3 · Fri holes · Sat double cut · Sun three slices. */
export const DEFAULT_WEEK: WeekSchedule = ['slices', 'halve', 'pin', 'third', 'ratio', 'holes', 'quarters'];

export const ruleForDay = (day: number, week: WeekSchedule = DEFAULT_WEEK): Rule =>
  RULES[week[weekdayOf(day)] ?? 'halve'];

export type GradeId = 'flawless' | 'surgical' | 'sharp' | 'steady' | 'wobbly' | 'ragged';

export type Grade = {
  readonly id: GradeId;
  readonly label: string;
  /** 0–5, used for the share meter. */
  readonly stars: number;
};

/** Upper error limits for Flawless, Surgical, Sharp, Steady hand and Wobbly. */
export type GradeThresholds = readonly [number, number, number, number, number];

export const DEFAULT_GRADES: GradeThresholds = [0.1, 0.5, 1.5, 3.5, 7];

const GRADES: readonly Grade[] = [
  { id: 'flawless', label: 'Flawless', stars: 5 },
  { id: 'surgical', label: 'Surgical', stars: 4 },
  { id: 'sharp', label: 'Sharp', stars: 3 },
  { id: 'steady', label: 'Steady hand', stars: 2 },
  { id: 'wobbly', label: 'Wobbly', stars: 1 },
];
const RAGGED: Grade = { id: 'ragged', label: 'Hacked at it', stars: 0 };

/** Grade for an error in percentage points. */
export const gradeFor = (error: number, thresholds: GradeThresholds = DEFAULT_GRADES): Grade => {
  for (let i = 0; i < GRADES.length; i++) {
    const grade = GRADES[i];
    if (grade && error <= (thresholds[i] ?? DEFAULT_GRADES[i] ?? 0)) return grade;
  }
  return RAGGED;
};

const round = (value: number, places: number): number => {
  const f = 10 ** places;
  return Math.round(value * f) / f;
};

export type Score = {
  /** Size of each region in percent, smallest first, rounded to 2 decimals. */
  readonly pieces: readonly number[];
  /** Distance from a perfect cut in percentage points, rounded to 4 decimals. */
  readonly error: number;
};

/**
 * Scores region fractions against a rule. The error is the total-variation
 * distance between the sorted region sizes and the sorted targets, in
 * percentage points: the share of paper that ended up in the wrong piece.
 * For "Halve it" that is simply |piece − 50|.
 */
export const scorePieces = (fractions: readonly number[], rule: Rule): Score => {
  const sorted = fractions.map((f) => f * 100).sort((a, b) => a - b);
  if (sorted.length !== rule.targets.length) {
    throw new Error(`Expected ${rule.targets.length} pieces, got ${sorted.length}`);
  }
  let deviation = 0;
  sorted.forEach((value, i) => {
    deviation += Math.abs(value - (rule.targets[i] ?? 0));
  });
  return {
    pieces: sorted.map((v) => round(v, 2)),
    error: round(deviation / 2, 4),
  };
};

/** The pieces a player sees: regions with (almost) no paper in them are left out. */
export const visiblePieces = (pieces: readonly number[]): number[] => pieces.filter((p) => p >= 0.005);

export type StreakTier = { readonly min: number; readonly emoji: string; readonly name: string };

export const STREAK_TIERS: readonly StreakTier[] = [
  { min: 30, emoji: '⚔️', name: 'Laser' },
  { min: 7, emoji: '🗡️', name: 'Surgeon' },
  { min: 3, emoji: '✂️', name: 'Sharp' },
];

export const tierForStreak = (streak: number): StreakTier | null =>
  STREAK_TIERS.find((tier) => streak >= tier.min) ?? null;

/**
 * Points for one cut on the weekly and season boards: 100 for a perfect cut,
 * sliding smoothly down, never zero (showing up counts).
 */
export const pointsFor = (error: number): number => Math.max(1, Math.round(100 / (1 + error / 1.5)));
