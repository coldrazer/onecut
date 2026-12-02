/**
 * 2D geometry for One Cut. Everything is in "board units": the cutting board is
 * the square [0, 1] × [0, 1] with y pointing down (canvas orientation).
 *
 * A cut is an infinite straight line. Players place it by two points; the line
 * runs through both and on past the edges of the board.
 */

export type Point = readonly [number, number];
export type Ring = readonly Point[];
/** A paper cutout: an outer boundary with optional holes punched through it. */
export type Shape = { readonly outer: Ring; readonly holes: readonly Ring[] };
/** A cut line, given by two points it passes through: [x1, y1, x2, y2]. */
export type CutLine = readonly [number, number, number, number];

/** Keeps the points where `sign * cross(dir, p - origin) >= 0`. */
export type HalfPlane = {
  readonly ox: number;
  readonly oy: number;
  readonly dx: number;
  readonly dy: number;
  readonly sign: 1 | -1;
};

/** Minimum distance between the two points that define a cut. */
export const MIN_CUT_LENGTH = 0.02;

export const ringSignedArea = (ring: Ring): number => {
  let sum = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (!a || !b) continue;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
};

export const ringArea = (ring: Ring): number => Math.abs(ringSignedArea(ring));

export const shapeArea = (shape: Shape): number =>
  ringArea(shape.outer) - shape.holes.reduce((sum, hole) => sum + ringArea(hole), 0);

/** Centroid of a ring along with its unsigned area. */
export const ringCentroid = (ring: Ring): { x: number; y: number; area: number } => {
  let cx = 0;
  let cy = 0;
  let twiceArea = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (!a || !b) continue;
    const cross = a[0] * b[1] - b[0] * a[1];
    twiceArea += cross;
    cx += (a[0] + b[0]) * cross;
    cy += (a[1] + b[1]) * cross;
  }
  if (Math.abs(twiceArea) < 1e-12) {
    // Degenerate: fall back to the mean of the vertices.
    const mean = ring.reduce<[number, number]>((acc, p) => [acc[0] + p[0], acc[1] + p[1]], [0, 0]);
    return { x: n ? mean[0] / n : 0, y: n ? mean[1] / n : 0, area: 0 };
  }
  return { x: cx / (3 * twiceArea), y: cy / (3 * twiceArea), area: Math.abs(twiceArea) / 2 };
};

/** Unit direction of a cut line, or null if its two points are (almost) the same. */
export const lineDirection = (line: CutLine): { dx: number; dy: number } | null => {
  const dx = line[2] - line[0];
  const dy = line[3] - line[1];
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len < 1e-9) return null;
  return { dx: dx / len, dy: dy / len };
};

export const halfPlane = (line: CutLine, sign: 1 | -1): HalfPlane => {
  const dir = lineDirection(line);
  if (!dir) throw new Error('A cut line needs two distinct points');
  return { ox: line[0], oy: line[1], dx: dir.dx, dy: dir.dy, sign };
};

const sideOf = (plane: HalfPlane, p: Point): number =>
  plane.sign * (plane.dx * (p[1] - plane.oy) - plane.dy * (p[0] - plane.ox));

/**
 * Sutherland–Hodgman clip of a ring against one half-plane. Works for concave
 * rings too: separate pieces come back joined by zero-area "bridges" along the
 * cut, so the area of the result is still exact.
 */
export const clipRing = (ring: Ring, plane: HalfPlane): Point[] => {
  const out: Point[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const cur = ring[i];
    const prev = ring[(i + n - 1) % n];
    if (!cur || !prev) continue;
    const sc = sideOf(plane, cur);
    const sp = sideOf(plane, prev);
    const curIn = sc >= 0;
    const prevIn = sp >= 0;
    if (curIn !== prevIn) {
      const t = sp / (sp - sc);
      out.push([prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]);
    }
    if (curIn) out.push(cur);
  }
  return out;
};

const clipRingByAll = (ring: Ring, planes: readonly HalfPlane[]): Ring => {
  let current: Ring = ring;
  for (const plane of planes) {
    if (current.length === 0) break;
    current = clipRing(current, plane);
  }
  return current;
};

/** Area of the part of the shape that lies inside every half-plane. */
export const regionArea = (shape: Shape, planes: readonly HalfPlane[]): number => {
  const outer = ringArea(clipRingByAll(shape.outer, planes));
  const holes = shape.holes.reduce((sum, hole) => sum + ringArea(clipRingByAll(hole, planes)), 0);
  return Math.max(0, outer - holes);
};

/** Area-weighted centre of the part of the shape inside every half-plane. */
export const regionCentroid = (
  shape: Shape,
  planes: readonly HalfPlane[]
): { x: number; y: number; area: number } | null => {
  const outer = ringCentroid(clipRingByAll(shape.outer, planes));
  let ax = outer.x * outer.area;
  let ay = outer.y * outer.area;
  let area = outer.area;
  for (const hole of shape.holes) {
    const c = ringCentroid(clipRingByAll(hole, planes));
    ax -= c.x * c.area;
    ay -= c.y * c.area;
    area -= c.area;
  }
  if (area <= 1e-9) return null;
  return { x: ax / area, y: ay / area, area };
};

/**
 * The regions a set of cuts divides the plane into, one per combination of
 * sides. One line gives 2 regions; two lines give 4 (one may be empty if the
 * lines cross outside the shape or are parallel).
 */
export const regionsForLines = (lines: readonly CutLine[]): HalfPlane[][] => {
  let regions: HalfPlane[][] = [[]];
  for (const line of lines) {
    const next: HalfPlane[][] = [];
    for (const region of regions) {
      next.push([...region, halfPlane(line, 1)]);
      next.push([...region, halfPlane(line, -1)]);
    }
    regions = next;
  }
  return regions;
};

/** Area of each region the cuts produce, as fractions of the whole shape. */
export const pieceFractions = (shape: Shape, lines: readonly CutLine[]): number[] => {
  const total = shapeArea(shape);
  if (!(total > 0)) throw new Error('Shape has no area');
  return regionsForLines(lines).map((planes) => regionArea(shape, planes) / total);
};

/**
 * Clips an infinite line to an axis-aligned box (Liang–Barsky). Returns the
 * visible segment or null when the line misses (or only grazes a corner of) the box.
 */
export const clipLineToBox = (
  line: CutLine,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): CutLine | null => {
  const dir = lineDirection(line);
  if (!dir) return null;
  let t0 = -1e6;
  let t1 = 1e6;
  const checks: [number, number][] = [
    [-dir.dx, line[0] - minX],
    [dir.dx, maxX - line[0]],
    [-dir.dy, line[1] - minY],
    [dir.dy, maxY - line[1]],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
  }
  if (t0 >= t1 - 1e-9) return null;
  return [
    line[0] + t0 * dir.dx,
    line[1] + t0 * dir.dy,
    line[0] + t1 * dir.dx,
    line[1] + t1 * dir.dy,
  ];
};

/**
 * Finds the line with the given direction whose positive side holds exactly
 * `fraction` of the shape's area (binary search; area is monotonic in offset).
 */
export const lineForFraction = (
  shape: Shape,
  dir: { dx: number; dy: number },
  fraction: number
): CutLine => {
  // Normal pointing to the positive side of a line with this direction.
  const nx = -dir.dy;
  const ny = dir.dx;
  const total = shapeArea(shape);
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of shape.outer) {
    const c = nx * p[0] + ny * p[1];
    lo = Math.min(lo, c);
    hi = Math.max(hi, c);
  }
  const lineAt = (c: number): CutLine => {
    // Anchor the two control points around the spot nearest the board centre,
    // so they stay on (or just off) the board whatever the angle.
    const t = (0.5 - nx * c) * dir.dx + (0.5 - ny * c) * dir.dy;
    const ox = nx * c + t * dir.dx;
    const oy = ny * c + t * dir.dy;
    return [ox - dir.dx * 0.4, oy - dir.dy * 0.4, ox + dir.dx * 0.4, oy + dir.dy * 0.4];
  };
  // fractionAt(c) decreases from 1 (c = lo) to 0 (c = hi).
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const f = regionArea(shape, [halfPlane(lineAt(mid), 1)]) / total;
    if (f > fraction) lo = mid;
    else hi = mid;
  }
  return lineAt((lo + hi) / 2);
};

export const pointInRing = (p: Point, ring: Ring): boolean => {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (!a || !b) continue;
    if (a[1] > p[1] !== b[1] > p[1]) {
      const x = ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0];
      if (p[0] < x) inside = !inside;
    }
  }
  return inside;
};

export const distanceToSegment = (p: Point, a: Point, b: Point): number => {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const len2 = vx * vx + vy * vy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / len2));
  return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
};

export const distanceToRing = (p: Point, ring: Ring): number => {
  let best = Infinity;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (!a || !b) continue;
    best = Math.min(best, distanceToSegment(p, a, b));
  }
  return best;
};

const EDGE_EPS = 1e-9;

const segmentsCrossOrTouch = (a: Point, b: Point, c: Point, d: Point): boolean => {
  if (
    Math.max(a[0], b[0]) + EDGE_EPS < Math.min(c[0], d[0]) ||
    Math.max(c[0], d[0]) + EDGE_EPS < Math.min(a[0], b[0]) ||
    Math.max(a[1], b[1]) + EDGE_EPS < Math.min(c[1], d[1]) ||
    Math.max(c[1], d[1]) + EDGE_EPS < Math.min(a[1], b[1])
  ) {
    return false;
  }
  const orient = (p: Point, q: Point, r: Point): number =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 * o2 < 0 && o3 * o4 < 0) return true;
  return (
    distanceToSegment(a, c, d) <= EDGE_EPS ||
    distanceToSegment(b, c, d) <= EDGE_EPS ||
    distanceToSegment(c, a, b) <= EDGE_EPS ||
    distanceToSegment(d, a, b) <= EDGE_EPS
  );
};

/** True when all vertices are distinct/finite, adjacent edges don't fold back, and no non-adjacent edges touch or cross. */
export const isSimpleRing = (ring: Ring): boolean => {
  const n = ring.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const prev = ring[(i + n - 1) % n];
    const cur = ring[i];
    const next = ring[(i + 1) % n];
    if (!prev || !cur || !next) return false;
    if (!Number.isFinite(cur[0]) || !Number.isFinite(cur[1])) return false;
    if (Math.hypot(next[0] - cur[0], next[1] - cur[1]) <= EDGE_EPS) return false;
    // Reject 180-degree backtracking / collinear fold-backs between adjacent edges.
    if (distanceToSegment(prev, cur, next) <= EDGE_EPS || distanceToSegment(next, prev, cur) <= EDGE_EPS) return false;
  }
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    if (!a || !b) return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = ring[j];
      const d = ring[(j + 1) % n];
      if (!c || !d) return false;
      if (segmentsCrossOrTouch(a, b, c, d)) return false;
    }
  }
  return true;
};

export const boundsOf = (ring: Ring): { minX: number; minY: number; maxX: number; maxY: number } => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
};
