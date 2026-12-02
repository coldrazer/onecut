import { dayStartMs } from './day';
import type { Point, Shape } from './geometry';
import { fitTransform, quantize } from './shapes';

/**
 * Hand-made shapes for fixed dates (UTC). They replace the generated shape for
 * that day; the rule stays whatever the weekday's rule is. Coordinates are in
 * any scale with y pointing down, then fitted to the board.
 */

export type Holiday = {
  readonly name: string;
  readonly shape: Shape;
  /** Index into PAPERS. */
  readonly paperIndex: number;
};

const TAU = Math.PI * 2;

const polar = (samples: number, r: (theta: number) => number): Point[] =>
  Array.from({ length: samples }, (_, i) => {
    const t = (i / samples) * TAU;
    const radius = r(t);
    return [radius * Math.cos(t), radius * Math.sin(t)];
  });

const firework = (): Point[] =>
  Array.from({ length: 24 }, (_, i) => {
    const t = (i / 24) * TAU - Math.PI / 2;
    const r = i % 2 === 0 ? 1 : 0.42;
    return [r * Math.cos(t), r * Math.sin(t)];
  });

const heart = (): Point[] =>
  Array.from({ length: 96 }, (_, i) => {
    const t = (i / 96) * TAU;
    const x = 16 * Math.sin(t) ** 3;
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    return [x, y];
  });

const circle = (): Point[] => polar(72, () => 1);

/** Three round leaves (up, lower left, lower right) and a short stem going down. */
const shamrock = (): Point[] =>
  polar(180, (t) => {
    const leaves = 0.38 + 0.62 * Math.abs(Math.cos(1.5 * (t + Math.PI / 2))) ** 0.75;
    const stemAngle = Math.PI / 2;
    const d = Math.abs(Math.atan2(Math.sin(t - stemAngle), Math.cos(t - stemAngle)));
    return d < 0.07 ? Math.max(leaves, 1.12) : leaves;
  });

/** A ribbed pumpkin with a stem and a carved face (three holes). */
const pumpkin = (): { outer: Point[]; holes: Point[][] } => {
  const outer = polar(200, (t) => {
    const ribs = 1 + 0.045 * Math.cos(10 * t);
    const top = -Math.PI / 2;
    const d = Math.abs(Math.atan2(Math.sin(t - top), Math.cos(t - top)));
    return d < 0.08 ? Math.max(ribs, 1.25) : ribs;
  }).map(([x, y]): Point => [x * 1.25, y]);
  const eye = (cx: number): Point[] => [
    [cx - 0.16, -0.08],
    [cx, -0.34],
    [cx + 0.16, -0.08],
  ];
  const mouth: Point[] = [
    [-0.55, 0.2],
    [-0.36, 0.3],
    [-0.18, 0.22],
    [0, 0.34],
    [0.18, 0.22],
    [0.36, 0.3],
    [0.55, 0.2],
    [0.38, 0.5],
    [0, 0.6],
    [-0.38, 0.5],
  ];
  return { outer, holes: [eye(-0.4), eye(0.4), mouth] };
};

/** Three tiers and a trunk. */
const tree = (): Point[] => {
  const right: Point[] = [
    [0.38, -0.45],
    [0.2, -0.45],
    [0.6, 0.05],
    [0.32, 0.05],
    [0.82, 0.55],
    [0.14, 0.55],
    [0.14, 0.85],
  ];
  const left = right.map(([x, y]): Point => [-x, y]).reverse();
  return [[0, -1], ...right, ...left];
};

const fit = (outer: Point[], holes: Point[][] = []): Shape => {
  const toBoard = fitTransform(outer);
  return {
    outer: quantize(outer.map(toBoard)),
    holes: holes.map((h) => quantize(h.map(toBoard))),
  };
};

const HOLIDAYS: Readonly<Record<string, () => Holiday>> = {
  '01-01': () => ({ name: 'New Year’s Day', shape: fit(firework()), paperIndex: 1 }),
  '02-14': () => ({ name: 'Valentine’s Day', shape: fit(heart()), paperIndex: 3 }),
  '03-14': () => ({ name: 'Pi Day', shape: fit(circle()), paperIndex: 2 }),
  '03-17': () => ({ name: 'St. Patrick’s Day', shape: fit(shamrock()), paperIndex: 4 }),
  '10-31': () => {
    const p = pumpkin();
    return { name: 'Halloween', shape: fit(p.outer, p.holes), paperIndex: 0 };
  },
  '12-25': () => ({ name: 'Christmas', shape: fit(tree()), paperIndex: 4 }),
};

/** The holiday on a puzzle's date, if any. */
export const holidayFor = (day: number): Holiday | null => {
  const d = new Date(dayStartMs(day));
  const key = `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const make = HOLIDAYS[key];
  return make ? make() : null;
};

/** Every holiday date, for tests and previews. */
export const HOLIDAY_DATES: readonly string[] = Object.keys(HOLIDAYS);
