import {
  boundsOf,
  distanceToRing,
  isSimpleRing,
  pointInRing,
  ringArea,
  ringCentroid,
  type Point,
  type Ring,
  type Shape,
} from './geometry';
import type { Rng } from './rng';

/**
 * Seeded paper-shape generator. Every family produces a simple (non
 * self-intersecting) outer ring, then the shape is rotated, scaled to fit the
 * board with a margin, centred, and rounded to 4 decimals so every platform
 * builds exactly the same polygon.
 */

export type ShapeFamily = 'blob' | 'star' | 'polygon' | 'blocks';

const TAU = Math.PI * 2;
/** Shapes fit inside a centred box this wide, leaving room at the edges. */
const FIT = 0.74;

const polarRing = (samples: number, radiusAt: (theta: number) => number): Point[] => {
  const ring: Point[] = [];
  for (let i = 0; i < samples; i++) {
    const theta = (i / samples) * TAU;
    const r = radiusAt(theta);
    ring.push([r * Math.cos(theta), r * Math.sin(theta)]);
  }
  return ring;
};

/** Smooth organic outline: a circle wobbled by a few harmonics. */
const blob = (rng: Rng): Point[] => {
  const terms = [1, 2, 3, 4, 5].map((k) => ({
    k,
    amp: rng.range(0.04, k === 1 ? 0.16 : 0.34 / k ** 0.6),
    phase: rng.range(0, TAU),
  }));
  const wobble = (theta: number): number =>
    terms.reduce((sum, t) => sum + t.amp * Math.cos(t.k * theta + t.phase), 0);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < 256; i++) {
    const w = wobble((i / 256) * TAU);
    min = Math.min(min, w);
    max = Math.max(max, w);
  }
  // Keep the outline well clear of the centre but clearly not a circle.
  let scale = 1;
  if (1 + min < 0.42) scale = (1 - 0.42) / -min;
  else if (max - min < 0.45) scale = Math.min(0.45 / (max - min), (1 - 0.42) / Math.max(1e-6, -min));
  return polarRing(144, (theta) => 1 + scale * wobble(theta));
};

/** Spiky star with uneven arms. */
const star = (rng: Rng): Point[] => {
  const arms = rng.int(5, 9);
  const inner = rng.range(0.44, 0.66);
  const ring: Point[] = [];
  const step = Math.PI / arms;
  for (let i = 0; i < arms * 2; i++) {
    const theta = i * step + rng.range(-0.18, 0.18) * step;
    const r = i % 2 === 0 ? rng.range(0.82, 1) : inner * rng.range(0.85, 1.12);
    ring.push([r * Math.cos(theta), r * Math.sin(theta)]);
  }
  return ring;
};

/** Irregular straight-edged polygon (star-shaped around its centre). */
const polygon = (rng: Rng): Point[] => {
  for (let attempt = 0; attempt < 50; attempt++) {
    const n = rng.int(6, 11);
    const angles = Array.from({ length: n }, () => rng.range(0, TAU)).sort((a, b) => a - b);
    const gaps = angles.map((a, i) => ((angles[(i + 1) % n] ?? 0) - a + TAU) % TAU);
    if (Math.min(...gaps) < 0.22 || Math.max(...gaps) > 1.9) continue;
    return angles.map((theta) => {
      const r = rng.range(0.48, 1);
      return [r * Math.cos(theta), r * Math.sin(theta)];
    });
  }
  return polarRing(7, () => 1);
};

/** A random polyomino (connected unit squares) traced into one outline. */
const blocks = (rng: Rng): Point[] => {
  const size = 5;
  for (let attempt = 0; attempt < 200; attempt++) {
    const filled = new Set<string>();
    const key = (c: number, r: number): string => `${c},${r}`;
    const target = rng.int(5, 8);
    filled.add(key(2, 2));
    const cells: [number, number][] = [[2, 2]];
    let guard = 0;
    while (cells.length < target && guard++ < 500) {
      const [c, r] = rng.pick(cells);
      const [dc, dr] = rng.pick([
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const);
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= size || nr >= size || filled.has(key(nc, nr))) continue;
      filled.add(key(nc, nr));
      cells.push([nc, nr]);
    }
    const has = (c: number, r: number): boolean => filled.has(key(c, r));
    // Reject cells that touch only at a corner (the outline would pinch).
    let pinched = false;
    for (let c = -1; c < size; c++) {
      for (let r = -1; r < size; r++) {
        const a = has(c, r);
        const b = has(c + 1, r);
        const d = has(c, r + 1);
        const e = has(c + 1, r + 1);
        if ((a && e && !b && !d) || (b && d && !a && !e)) pinched = true;
      }
    }
    if (pinched) continue;
    // Reject enclosed holes: flood the outside and make sure every empty cell is reached.
    const outside = new Set<string>();
    const stack: [number, number][] = [[-1, -1]];
    while (stack.length) {
      const next = stack.pop();
      if (!next) break;
      const [c, r] = next;
      if (c < -1 || r < -1 || c > size || r > size) continue;
      const k = key(c, r);
      if (outside.has(k) || has(c, r)) continue;
      outside.add(k);
      stack.push([c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]);
    }
    if (outside.size + filled.size !== (size + 2) * (size + 2)) continue;
    // Trace the boundary: each boundary edge keeps the filled cell on the same side.
    const nextOf = new Map<string, Point>();
    for (const [c, r] of cells) {
      if (!has(c, r - 1)) nextOf.set(key(c, r), [c + 1, r]);
      if (!has(c + 1, r)) nextOf.set(key(c + 1, r), [c + 1, r + 1]);
      if (!has(c, r + 1)) nextOf.set(key(c + 1, r + 1), [c, r + 1]);
      if (!has(c - 1, r)) nextOf.set(key(c, r + 1), [c, r]);
    }
    const first = cells[0];
    if (!first) continue;
    const start: Point = [first[0], first[1]];
    const ring: Point[] = [start];
    let cur = nextOf.get(key(start[0], start[1]));
    let steps = 0;
    while (cur && !(cur[0] === start[0] && cur[1] === start[1]) && steps++ < 400) {
      ring.push(cur);
      cur = nextOf.get(key(cur[0], cur[1]));
    }
    if (!cur || ring.length !== nextOf.size) continue;
    // Drop vertices in the middle of straight runs.
    const corners = ring.filter((p, i) => {
      const prev = ring[(i + ring.length - 1) % ring.length];
      const next = ring[(i + 1) % ring.length];
      if (!prev || !next) return true;
      const cross = (p[0] - prev[0]) * (next[1] - p[1]) - (p[1] - prev[1]) * (next[0] - p[0]);
      return cross !== 0;
    });
    // Stretch the cells a little so not every day is a grid of perfect squares.
    const sx = rng.range(0.85, 1.2);
    return corners.map(([x, y]) => [x * sx, y]);
  }
  return [
    [0, 0],
    [3, 0],
    [3, 1],
    [1, 1],
    [1, 3],
    [0, 3],
  ];
};

export const rotate = (ring: readonly Point[], angle: number): Point[] => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return ring.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]);
};

/** Maps a ring's bounding box onto the centre of the board; reuse it for holes. */
export const fitTransform = (ring: readonly Point[], fit = FIT): ((p: Point) => Point) => {
  const b = boundsOf(ring);
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY);
  if (!(span > 1e-9)) return () => [0.5, 0.5];
  const scale = fit / span;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  return ([x, y]) => [0.5 + (x - cx) * scale, 0.5 + (y - cy) * scale];
};

export const fitToBoard = (ring: readonly Point[], fit = FIT): Point[] => ring.map(fitTransform(ring, fit));

export const quantize = (ring: readonly Point[]): Point[] =>
  ring.map(([x, y]) => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]);

/** Holes are small convex cut-outs: circles, ellipses, hexagons, triangles. */
const holeRing = (rng: Rng, cx: number, cy: number, radius: number): Point[] => {
  const kind = rng.pick(['circle', 'ellipse', 'hexagon', 'triangle', 'square'] as const);
  const sides = kind === 'hexagon' ? 6 : kind === 'triangle' ? 3 : kind === 'square' ? 4 : 32;
  const squash = kind === 'ellipse' ? rng.range(0.55, 0.75) : 1;
  const spin = rng.range(0, TAU);
  const ring: Point[] = [];
  for (let i = 0; i < sides; i++) {
    const t = (i / sides) * TAU;
    const x = Math.cos(t) * radius;
    const y = Math.sin(t) * radius * squash;
    ring.push([cx + x * Math.cos(spin) - y * Math.sin(spin), cy + x * Math.sin(spin) + y * Math.cos(spin)]);
  }
  return ring;
};

export const placeHoles = (rng: Rng, outer: Ring): Point[][] => {
  const count = rng.int(1, 3);
  const b = boundsOf(outer);
  const outerArea = ringArea(outer);
  for (let attempt = 0; attempt < 60; attempt++) {
    const holes: { ring: Point[]; x: number; y: number; r: number }[] = [];
    const shrink = 1 - attempt / 90;
    for (let tries = 0; tries < 400 && holes.length < count; tries++) {
      const r = rng.range(0.055, 0.12) * shrink;
      const x = rng.range(b.minX, b.maxX);
      const y = rng.range(b.minY, b.maxY);
      if (!pointInRing([x, y], outer)) continue;
      if (distanceToRing([x, y], outer) < r + 0.03) continue;
      if (holes.some((h) => Math.hypot(h.x - x, h.y - y) < h.r + r + 0.035)) continue;
      holes.push({ ring: holeRing(rng, x, y, r), x, y, r });
    }
    const holeArea = holes.reduce((sum, h) => sum + ringArea(h.ring), 0);
    if (holes.length >= 1 && holeArea >= outerArea * 0.06) return holes.map((h) => quantize(h.ring));
  }
  // Fallback: one hole at the most interior sample point.
  let best: Point = [0.5, 0.5];
  let bestDist = -1;
  for (let i = 0; i <= 40; i++) {
    for (let j = 0; j <= 40; j++) {
      const p: Point = [b.minX + ((b.maxX - b.minX) * i) / 40, b.minY + ((b.maxY - b.minY) * j) / 40];
      if (!pointInRing(p, outer)) continue;
      const d = distanceToRing(p, outer);
      if (d > bestDist) {
        bestDist = d;
        best = p;
      }
    }
  }
  if (bestDist < 0.01) return [];
  // Never larger than the room available, keeping a clear quantization margin away from the outer edge.
  const r = Math.min(bestDist - 0.002, Math.max(0.03, bestDist * 0.6));
  if (r < 0.006) return [];
  const hole = quantize(holeRing(rng, best[0], best[1], r));
  return isSimpleRing(hole) && ringArea(hole) > 0 && hole.every((p) => distanceToRing(p, outer) > 1e-4) ? [hole] : [];
};

/**
 * A pin for "Through the pin": inside the paper, clear of the edges and holes,
 * and a little off-centre so the right angle isn't obvious. Any interior point
 * has a halving line through it, so the puzzle is always solvable.
 */
export const placePin = (rng: Rng, shape: Shape): Point => {
  const b = boundsOf(shape.outer);
  const centroid = ringCentroid(shape.outer);
  const ok = (p: Point, minEdge: number): boolean =>
    pointInRing(p, shape.outer) &&
    distanceToRing(p, shape.outer) >= minEdge &&
    shape.holes.every((h) => !pointInRing(p, h) && distanceToRing(p, h) >= 0.04);
  for (let tries = 0; tries < 600; tries++) {
    const p: Point = [rng.range(b.minX, b.maxX), rng.range(b.minY, b.maxY)];
    const fromCentre = Math.hypot(p[0] - centroid.x, p[1] - centroid.y);
    if (fromCentre < 0.04 || fromCentre > 0.22) continue;
    if (ok(p, 0.06)) return [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
  }
  // Fallback: the most interior sample point.
  let best: Point = [centroid.x, centroid.y];
  let bestDist = -1;
  for (let i = 0; i <= 30; i++) {
    for (let j = 0; j <= 30; j++) {
      const p: Point = [b.minX + ((b.maxX - b.minX) * i) / 30, b.minY + ((b.maxY - b.minY) * j) / 30];
      if (!ok(p, 0)) continue;
      const d = distanceToRing(p, shape.outer);
      if (d > bestDist) {
        bestDist = d;
        best = p;
      }
    }
  }
  return [Math.round(best[0] * 1e4) / 1e4, Math.round(best[1] * 1e4) / 1e4];
};

export type GeneratedShape = { shape: Shape; family: ShapeFamily };

export const generateShape = (rng: Rng, opts: { withHoles: boolean }): GeneratedShape => {
  const families: readonly (readonly [ShapeFamily, number])[] = opts.withHoles
    ? [
        ['blob', 4],
        ['polygon', 3],
        ['blocks', 3],
      ]
    : [
        ['blob', 3],
        ['star', 2],
        ['polygon', 3],
        ['blocks', 3],
      ];
  for (let attempt = 0; attempt < 20; attempt++) {
    const family = rng.weighted(families);
    const raw =
      family === 'blob' ? blob(rng) : family === 'star' ? star(rng) : family === 'polygon' ? polygon(rng) : blocks(rng);
    const angle =
      family === 'blocks' && rng.next() < 0.5 ? rng.pick([0, Math.PI / 2]) : rng.range(0, TAU);
    const outer = quantize(fitToBoard(rotate(raw, angle)));
    if (!isSimpleRing(outer) || ringArea(outer) < 0.12) continue;
    const holes = opts.withHoles ? placeHoles(rng, outer) : [];
    return { shape: { outer, holes }, family };
  }
  const outer = quantize(fitToBoard(polarRing(64, () => 1)));
  return { shape: { outer, holes: opts.withHoles ? placeHoles(rng, outer) : [] }, family: 'blob' };
};
