import {
  MIN_CUT_LENGTH,
  clipLineToBox,
  isSimpleRing,
  lineDirection,
  lineForFraction,
  pieceFractions,
  ringArea,
  shapeArea,
  type CutLine,
  type Point,
  type Ring,
  type Shape,
} from './geometry';
import { holidayFor } from './holidays';
import { createRng, hashString } from './rng';
import {
  DEFAULT_GRADES,
  RULES,
  gradeFor,
  isRuleId,
  ruleForDay,
  scorePieces,
  type Grade,
  type GradeThresholds,
  type Rule,
  type RuleId,
} from './rules';
import { fitToBoard, generateShape, placeHoles, placePin, quantize, type ShapeFamily } from './shapes';

export type PaperColor = {
  readonly name: string;
  /** Paper face. */
  readonly fill: string;
  /** Slightly darker edge. */
  readonly edge: string;
};

/** Paper stock that reads well on the green cutting mat. */
export const PAPERS: readonly PaperColor[] = [
  { name: 'Tomato', fill: '#ec5b3f', edge: '#b73f28' },
  { name: 'Marigold', fill: '#f6b72d', edge: '#c38712' },
  { name: 'Cobalt', fill: '#3561d6', edge: '#22409a' },
  { name: 'Bubblegum', fill: '#f2709c', edge: '#c24873' },
  { name: 'Ivory', fill: '#f6efe1', edge: '#c9bea6' },
  { name: 'Lilac', fill: '#a68cf0', edge: '#7458c2' },
  { name: 'Kraft', fill: '#cfa679', edge: '#9d7448' },
  { name: 'Sky', fill: '#56b8ee', edge: '#2a86bd' },
];

export type PuzzleFamily = ShapeFamily | 'holiday' | 'community';

/**
 * Everything that defines one day's puzzle, as plain data. Generated puzzles
 * can be rebuilt from (day, rule, variant); overrides (a community shape, a
 * moderator's swap) are stored as specs and sent to the client as-is.
 */
export type PuzzleSpec = {
  readonly day: number;
  readonly ruleId: RuleId;
  readonly shape: Shape;
  readonly family: PuzzleFamily;
  readonly paperIndex: number;
  /** For "Through the pin": the point every cut must pass through. */
  readonly pin: Point | null;
  /** Shown on the board: a holiday's or a community shape's name. */
  readonly title: string | null;
  /** Username of the player who drew a community shape. */
  readonly credit: string | null;
};

export type Puzzle = {
  readonly day: number;
  readonly rule: Rule;
  readonly shape: Shape;
  readonly family: PuzzleFamily;
  readonly paper: PaperColor;
  readonly pin: Point | null;
  readonly title: string | null;
  readonly credit: string | null;
  readonly spec: PuzzleSpec;
};

const FALLBACK_PAPER: PaperColor = { name: 'Tomato', fill: '#ec5b3f', edge: '#b73f28' };

export const puzzleFromSpec = (spec: PuzzleSpec): Puzzle => {
  const n = PAPERS.length;
  return {
    day: spec.day,
    rule: RULES[spec.ruleId],
    shape: spec.shape,
    family: spec.family,
    paper: PAPERS[((spec.paperIndex % n) + n) % n] ?? FALLBACK_PAPER,
    pin: spec.pin,
    title: spec.title,
    credit: spec.credit,
    spec,
  };
};

const seedFor = (day: number, variant: number): string =>
  variant === 0 ? `one-cut/v1/${day}` : `one-cut/v1/${day}/alt${variant}`;

/**
 * The generated puzzle for a day and rule. Pure and deterministic: the same
 * inputs give the same polygon on every device. Variant 0 is the normal
 * puzzle; moderators can swap a bad shape for variant 1, 2, …
 */
export const generatedSpec = (day: number, ruleId: RuleId, variant = 0): PuzzleSpec => {
  const rule = RULES[ruleId];
  const rng = createRng(hashString(seedFor(day, variant)));
  const holiday = variant === 0 ? holidayFor(day) : null;
  let shape: Shape;
  let family: PuzzleFamily;
  let paperIndex = day % PAPERS.length;
  let title: string | null = null;
  if (holiday) {
    shape = holiday.shape;
    family = 'holiday';
    paperIndex = holiday.paperIndex;
    title = holiday.name;
    if (rule.holes && shape.holes.length === 0) shape = { outer: shape.outer, holes: placeHoles(rng, shape.outer) };
  } else {
    const generated = generateShape(rng, { withHoles: rule.holes });
    shape = generated.shape;
    family = generated.family;
  }
  const pin = rule.pin ? placePin(rng, shape) : null;
  return { day, ruleId, shape, family, paperIndex, pin, title, credit: null };
};

/** A spec for a hand-drawn outline (a community shape), with holes or a pin added if the rule needs them. */
export const customSpec = (
  day: number,
  ruleId: RuleId,
  outline: readonly Point[],
  meta: { readonly title: string | null; readonly credit: string | null }
): PuzzleSpec => {
  const rule = RULES[ruleId];
  const rng = createRng(hashString(`one-cut/v1/${day}/custom`));
  const outer = quantize(fitToBoard(outline));
  const shape: Shape = { outer, holes: rule.holes ? placeHoles(rng, outer) : [] };
  const pin = rule.pin ? placePin(rng, shape) : null;
  return {
    day,
    ruleId,
    shape,
    family: 'community',
    paperIndex: (day + 3) % PAPERS.length,
    pin,
    title: meta.title,
    credit: meta.credit,
  };
};

const cache = new Map<string, Puzzle>();

/** The default puzzle for a day (generated, standard weekly rule unless given). */
export const puzzleForDay = (day: number, ruleId: RuleId = ruleForDay(day).id, variant = 0): Puzzle => {
  const key = `${day}:${ruleId}:${variant}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const puzzle = puzzleFromSpec(generatedSpec(day, ruleId, variant));
  if (cache.size > 32) cache.clear();
  cache.set(key, puzzle);
  return puzzle;
};

// ---------- Parsing untrusted specs (from Redis or the network) ----------

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const toPoint = (v: unknown, lo: number, hi: number): Point | null => {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [x, y] = v;
  return isNum(x) && isNum(y) && x >= lo && x <= hi && y >= lo && y <= hi ? [x, y] : null;
};

const toRing = (v: unknown, maxPoints: number): Ring | null => {
  if (!Array.isArray(v) || v.length < 3 || v.length > maxPoints) return null;
  const ring: Point[] = [];
  for (const p of v) {
    const point = toPoint(p, -0.2, 1.2);
    if (!point) return null;
    ring.push(point);
  }
  return ring;
};

const FAMILIES: readonly PuzzleFamily[] = ['blob', 'star', 'polygon', 'blocks', 'holiday', 'community'];

const shortText = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.length <= max ? v : null;

export const MAX_SPEC_DAY = 1_000_000;

export const parseSpec = (raw: unknown): PuzzleSpec | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const get = (k: string): unknown => Reflect.get(raw, k);
  const day = get('day');
  const ruleId = get('ruleId');
  const shapeRaw = get('shape');
  const family = get('family');
  const paperIndex = get('paperIndex');
  if (!isNum(day) || !Number.isInteger(day) || day < 1 || day > MAX_SPEC_DAY || !isRuleId(ruleId)) return null;
  if (typeof shapeRaw !== 'object' || shapeRaw === null) return null;
  const outer = toRing(Reflect.get(shapeRaw, 'outer'), 400);
  const holesRaw: unknown = Reflect.get(shapeRaw, 'holes');
  if (!outer || !isSimpleRing(outer) || !Array.isArray(holesRaw) || holesRaw.length > 8) return null;
  const holes = holesRaw.map((h) => toRing(h, 120));
  if (holes.some((h) => h === null || !isSimpleRing(h))) return null;
  const validHoles = holes.filter((h): h is Ring => h !== null);
  const shape: Shape = { outer, holes: validHoles };
  if (!(shapeArea(shape) > 0)) return null;
  const family_ = FAMILIES.find((f) => f === family);
  if (!family_ || !isNum(paperIndex) || !Number.isInteger(paperIndex)) return null;
  const pinRaw = get('pin');
  const pin = pinRaw === null ? null : toPoint(pinRaw, 0, 1);
  if (pinRaw !== null && !pin) return null;
  if (RULES[ruleId].pin && pin === null) return null;
  const titleRaw = get('title');
  const creditRaw = get('credit');
  const title = titleRaw === null ? null : shortText(titleRaw, 80);
  const credit = creditRaw === null ? null : shortText(creditRaw, 40);
  if ((titleRaw !== null && title === null) || (creditRaw !== null && credit === null)) return null;
  return {
    day,
    ruleId,
    shape,
    family: family_,
    paperIndex,
    pin,
    title,
    credit,
  };
};

export const MAX_DRAWN_POINTS = 60;

/** Checks an outline drawn in the shape editor (board coordinates). */
export const checkDrawnShape = (
  raw: unknown
): { ok: true; outline: Point[] } | { ok: false; reason: string } => {
  if (!Array.isArray(raw)) return { ok: false, reason: 'points must be a list' };
  if (raw.length < 3) return { ok: false, reason: 'a shape needs at least 3 corners' };
  if (raw.length > MAX_DRAWN_POINTS) return { ok: false, reason: `a shape can have at most ${MAX_DRAWN_POINTS} corners` };
  const outline: Point[] = [];
  for (const p of raw) {
    const point = toPoint(p, 0, 1);
    if (!point) return { ok: false, reason: 'every corner must be on the board' };
    outline.push([Math.round(point[0] * 1e4) / 1e4, Math.round(point[1] * 1e4) / 1e4]);
  }
  if (!isSimpleRing(outline)) return { ok: false, reason: 'the outline crosses itself' };
  const fitted = quantize(fitToBoard(outline));
  if (!isSimpleRing(fitted)) return { ok: false, reason: 'the outline crosses itself' };
  if (!(ringArea(fitted) >= 0.1)) return { ok: false, reason: 'the shape is too thin' };
  return { ok: true, outline };
};

// ---------- Cuts ----------

/** Board coordinates a cut point may use (a margin past the board edges). */
export const COORD_MIN = -0.5;
export const COORD_MAX = 1.5;
/** How close a "Through the pin" cut must pass to the pin, in board units. */
export const PIN_TOLERANCE = 0.006;

/** Distance from a point to the infinite line through a cut's two points. */
export const distanceToLine = (p: Point, line: CutLine): number => {
  const dir = lineDirection(line);
  if (!dir) return Infinity;
  return Math.abs(dir.dx * (p[1] - line[1]) - dir.dy * (p[0] - line[0]));
};

export type LinesCheck = { ok: true; lines: CutLine[] } | { ok: false; reason: string };

/** Validates raw input (from a request body or the UI) as cut lines for a rule. */
export const checkLines = (raw: unknown, rule: Rule, pin: Point | null = null): LinesCheck => {
  if (!Array.isArray(raw)) return { ok: false, reason: 'lines must be an array' };
  if (raw.length !== rule.lines) {
    return { ok: false, reason: `${rule.title} needs exactly ${rule.lines} cut${rule.lines > 1 ? 's' : ''}` };
  }
  const lines: CutLine[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length !== 4) return { ok: false, reason: 'each cut needs 4 numbers' };
    const nums: number[] = [];
    for (const v of item) {
      if (typeof v !== 'number' || !Number.isFinite(v)) return { ok: false, reason: 'cut coordinates must be numbers' };
      if (v < COORD_MIN || v > COORD_MAX) return { ok: false, reason: 'cut is off the board' };
      nums.push(Math.round(v * 1e5) / 1e5);
    }
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = nums;
    if (Math.hypot(x2 - x1, y2 - y1) < MIN_CUT_LENGTH) return { ok: false, reason: 'cut is too short' };
    const line: CutLine = [x1, y1, x2, y2];
    if (rule.pin) {
      if (!pin) return { ok: false, reason: 'this puzzle has no pin' };
      if (distanceToLine(pin, line) > PIN_TOLERANCE) return { ok: false, reason: 'the cut must pass through the pin' };
    }
    lines.push(line);
  }
  return { ok: true, lines };
};

export type CutScore = {
  readonly lines: readonly CutLine[];
  /** Region sizes in percent, smallest first (empty regions included). */
  readonly pieces: readonly number[];
  /** Percentage points away from a perfect cut. */
  readonly error: number;
  readonly grade: Grade;
};

export const scoreCut = (
  puzzle: Puzzle,
  lines: readonly CutLine[],
  grades: GradeThresholds = DEFAULT_GRADES
): CutScore => {
  const fractions = pieceFractions(puzzle.shape, lines);
  const { pieces, error } = scorePieces(fractions, puzzle.rule);
  return { lines, pieces, error, grade: gradeFor(error, grades) };
};

/** A line through the pin at an angle (radians). */
const lineThroughPin = (pin: Point, theta: number): CutLine => {
  const dx = Math.cos(theta) * 0.4;
  const dy = Math.sin(theta) * 0.4;
  return [pin[0] - dx, pin[1] - dy, pin[0] + dx, pin[1] + dy];
};

/**
 * The ideal single cut to show in the reveal: at the same angle as the
 * player's cut, or (for "Through the pin") the halving line through the pin
 * nearest the player's angle. Null for two-cut rules.
 */
export const perfectLineFor = (puzzle: Puzzle, lines: readonly CutLine[]): CutLine | null => {
  const first = lines[0];
  if (!first || puzzle.rule.lines !== 1) return null;
  const dir = lineDirection(first);
  if (!dir) return null;
  if (puzzle.rule.pin && puzzle.pin) {
    const pin = puzzle.pin;
    const target = (puzzle.rule.targets[0] ?? 50) / 100;
    const f = (theta: number): number => (pieceFractions(puzzle.shape, [lineThroughPin(pin, theta)])[0] ?? 0) - target;
    const theta0 = Math.atan2(dir.dy, dir.dx);
    // Rotating a line through a point by 180° swaps its sides, so f changes
    // sign somewhere within ±90° of the player's angle.
    let a = theta0 - Math.PI / 2;
    let b = theta0 + Math.PI / 2;
    let fa = f(a);
    for (let i = 0; i < 50; i++) {
      const m = (a + b) / 2;
      const fm = f(m);
      if (fm === 0) return lineThroughPin(pin, m);
      if (Math.sign(fm) === Math.sign(fa)) {
        a = m;
        fa = fm;
      } else {
        b = m;
      }
    }
    return lineThroughPin(pin, (a + b) / 2);
  }
  const fractions = pieceFractions(puzzle.shape, [first]);
  const positive = fractions[0] ?? 0.5;
  const smallTarget = (puzzle.rule.targets[0] ?? 50) / 100;
  // Keep the player's smaller piece on the same side as in the perfect cut.
  const target = positive <= 0.5 ? smallTarget : 1 - smallTarget;
  return lineForFraction(puzzle.shape, dir, target);
};

/** A line through `p` at `angle`, trimmed to the board. */
const throughPoint = (p: Point, angle: number): CutLine => {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  return clipLineToBox([p[0] - dx * 2, p[1] - dy * 2, p[0] + dx * 2, p[1] + dy * 2], 0, 0, 1, 1) ?? [p[0], 0, p[0], 1];
};

/**
 * What a player who understood the rule would aim for at a given angle, before
 * any shaky hand. Used by the simulator and the preview's sample players, so
 * they follow every rule (the pin, three slices) the server checks.
 * `wobble` turns the cut slightly (radians); only pin cuts use it, since the
 * pin holds the line in place.
 */
export const sampleCut = (puzzle: Puzzle, angle: number, pickSmall: boolean, wobble = 0): CutLine[] => {
  const dir = { dx: Math.cos(angle), dy: Math.sin(angle) };
  if (puzzle.rule.pin && puzzle.pin) {
    const best = perfectLineFor(puzzle, [throughPoint(puzzle.pin, angle)]);
    const a = best ? Math.atan2(best[3] - best[1], best[2] - best[0]) : angle;
    return [throughPoint(puzzle.pin, a + wobble)];
  }
  if (puzzle.rule.id === 'slices') {
    return [lineForFraction(puzzle.shape, dir, 1 / 3), lineForFraction(puzzle.shape, dir, 2 / 3)];
  }
  if (puzzle.rule.lines === 2) {
    const cross = { dx: -dir.dy, dy: dir.dx };
    return [lineForFraction(puzzle.shape, dir, 0.5), lineForFraction(puzzle.shape, cross, 0.5)];
  }
  const small = (puzzle.rule.targets[0] ?? 50) / 100;
  return [lineForFraction(puzzle.shape, dir, pickSmall ? small : 1 - small)];
};
