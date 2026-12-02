import { sliceCodePoints } from './config';
import { DEFAULT_GRADES, gradeFor, tierForStreak, visiblePieces, type GradeThresholds, type Rule } from './rules';

export type ShareInput = {
  readonly day: number;
  readonly rule: Rule;
  readonly pieces: readonly number[];
  readonly error: number;
  readonly streak: number;
  readonly percentile: number | null;
  readonly subredditName: string;
  readonly grades?: GradeThresholds;
};

const meter = (stars: number): string => '🟩'.repeat(stars) + '⬛'.repeat(5 - stars);

export const formatPieces = (pieces: readonly number[]): string =>
  visiblePieces(pieces)
    .map((p) => p.toFixed(2))
    .join(' / ');

export const formatError = (error: number): string => (error < 0.005 ? '0.00' : error.toFixed(2));

/** The lines of a result, without markdown. Shared by comments and the share sheet. */
export const shareLines = (input: ShareInput): string[] => {
  const grade = gradeFor(input.error, input.grades ?? DEFAULT_GRADES);
  const lines = [
    `✂️ One Cut #${input.day} · ${input.rule.title}`,
    `${formatPieces(input.pieces)} — ${formatError(input.error)} off (${grade.label})`,
  ];
  const extras = [meter(grade.stars)];
  if (input.percentile !== null && input.percentile > 0) {
    extras.push(`closer than ${input.percentile}% of r/${input.subredditName}`);
  }
  if (input.streak > 1) extras.push(`🔥 ${input.streak}`);
  lines.push(extras.join(' · '));
  return lines;
};

/** Markdown comment body. Two trailing spaces force line breaks on Reddit. */
export const shareComment = (input: ShareInput): string => shareLines(input).join('  \n');

export const shareText = (input: ShareInput): string => shareLines(input).join('\n');

export type FlairExtras = {
  /** Sharpest cut of the latest finished day. */
  readonly champion: boolean;
  /** Season podium trophy, e.g. 🏆. */
  readonly trophy: string | null;
  /** The badge emoji the player chose to show. */
  readonly badge: string | null;
};

/**
 * User flair, e.g. "🏆👑 🗡️ Surgeon · 🔥12". Null when there's nothing to show
 * (no streak tier and no extras), so we never overwrite flair for nothing.
 */
export const flairFor = (streak: number, extras: FlairExtras): string | null => {
  const prefix = [extras.trophy, extras.champion ? '👑' : null, extras.badge].filter(Boolean).join('');
  const tier = tierForStreak(streak);
  if (!tier && !prefix) return null;
  const flame = streak > 0 ? ` · 🔥${streak}` : '';
  const core = tier ? `${tier.emoji} ${tier.name}${flame}` : `One Cut${flame}`;
  return sliceCodePoints(prefix ? `${prefix} ${core}` : core, 64);
};
