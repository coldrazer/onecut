import { RULE_IDS, type RuleId } from './rules';

export type AchievementId =
  | 'first_cut'
  | 'flawless'
  | 'hat_trick'
  | 'perfect_third'
  | 'golden_cut'
  | 'pin_drop'
  | 'four_way'
  | 'baguette'
  | 'full_set'
  | 'surgeon'
  | 'laser'
  | 'champion'
  | 'top_ten'
  | 'town_crier'
  | 'practice'
  | 'shape_maker';

export type Achievement = {
  readonly id: AchievementId;
  readonly emoji: string;
  /** English name; the client translates by id. */
  readonly title: string;
  /** English description; the client translates by id. */
  readonly description: string;
};

export const ACHIEVEMENTS: readonly Achievement[] = [
  { id: 'first_cut', emoji: '✂️', title: 'First cut', description: 'Make your first cut.' },
  { id: 'flawless', emoji: '💎', title: 'Flawless', description: 'Cut within 0.1 of perfect.' },
  { id: 'hat_trick', emoji: '🎩', title: 'Hat trick', description: 'Cut within 0.5 three days in a row.' },
  { id: 'perfect_third', emoji: '🍰', title: 'Perfect third', description: 'Cut a third within 0.25.' },
  { id: 'golden_cut', emoji: '📐', title: 'Golden cut', description: 'Cut 2 : 3 within 0.25.' },
  { id: 'pin_drop', emoji: '📍', title: 'Pin drop', description: 'Halve it through the pin within 0.25.' },
  { id: 'four_way', emoji: '🍕', title: 'Four-way split', description: 'Make a double cut within 1.0.' },
  { id: 'baguette', emoji: '🥖', title: 'Baguette', description: 'Make three slices within 1.0.' },
  { id: 'full_set', emoji: '🗂️', title: 'Full set', description: 'Play all seven kinds of puzzle.' },
  { id: 'surgeon', emoji: '🗡️', title: 'Surgeon', description: 'Keep a 7-day streak.' },
  { id: 'laser', emoji: '⚔️', title: 'Laser', description: 'Keep a 30-day streak.' },
  { id: 'champion', emoji: '👑', title: 'Champion', description: 'Make the sharpest cut of the day in your community.' },
  { id: 'top_ten', emoji: '🏅', title: 'Top 10%', description: 'Beat 90% of at least ten players.' },
  { id: 'town_crier', emoji: '📣', title: 'Town crier', description: 'Share five results.' },
  { id: 'practice', emoji: '🧪', title: 'Practice makes perfect', description: 'Make ten practice cuts.' },
  { id: 'shape_maker', emoji: '🎨', title: 'Shape maker', description: 'Have a shape you drew picked for a puzzle.' },
];

export const isAchievementId = (v: unknown): v is AchievementId => ACHIEVEMENTS.some((a) => a.id === v);

export const achievement = (id: AchievementId): Achievement => {
  const found = ACHIEVEMENTS.find((a) => a.id === id);
  if (!found) throw new Error(`Unknown achievement ${id}`);
  return found;
};

/** What we know right after a ranked cut is recorded. */
export type CutFacts = {
  readonly ruleId: RuleId;
  readonly error: number;
  readonly streak: number;
  /** Consecutive puzzle days cut within 0.5. */
  readonly goodRun: number;
  readonly rulesPlayed: readonly RuleId[];
  /** Closer than this share of other players, at the moment of the cut. */
  readonly percentile: number | null;
  readonly players: number;
};

/** Achievements this cut earns that the player doesn't have yet. */
export const earnedByCut = (facts: CutFacts, have: ReadonlySet<AchievementId>): AchievementId[] => {
  const earned: AchievementId[] = [];
  const add = (id: AchievementId, condition: boolean): void => {
    if (condition && !have.has(id)) earned.push(id);
  };
  add('first_cut', true);
  add('flawless', facts.error <= 0.1);
  add('hat_trick', facts.goodRun >= 3);
  add('perfect_third', facts.ruleId === 'third' && facts.error <= 0.25);
  add('golden_cut', facts.ruleId === 'ratio' && facts.error <= 0.25);
  add('pin_drop', facts.ruleId === 'pin' && facts.error <= 0.25);
  add('four_way', facts.ruleId === 'quarters' && facts.error <= 1);
  add('baguette', facts.ruleId === 'slices' && facts.error <= 1);
  add('full_set', RULE_IDS.every((id) => facts.rulesPlayed.includes(id)));
  add('surgeon', facts.streak >= 7);
  add('laser', facts.streak >= 30);
  add('top_ten', facts.players >= 10 && (facts.percentile ?? 0) >= 90);
  return earned;
};
