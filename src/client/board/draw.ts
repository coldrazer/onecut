import {
  MIN_CUT_LENGTH,
  clipLineToBox,
  clipRing,
  lineDirection,
  regionArea,
  regionCentroid,
  regionsForLines,
  shapeArea,
  type CutLine,
  type HalfPlane,
  type Point,
  type Ring,
  type Shape,
} from '../../shared/geometry';
import { lineForBin, type HeatBin } from '../../shared/heat';
import type { PaperColor } from '../../shared/puzzle';
import type { BoardPalette } from '../lib/prefs';

/**
 * Canvas drawing for the cutting board. Coordinates are board units [0, 1]
 * scaled by `s` (the board's size in CSS pixels); the caller has already
 * applied the device-pixel-ratio transform.
 */

export type PaletteColors = {
  readonly mat: string;
  readonly matEdge: string;
  readonly gridMinor: string;
  readonly gridMajor: string;
  readonly gridAxis: string;
  readonly guide: string;
  readonly ruler: string;
  readonly watermark: string;
  readonly cream: string;
  readonly ink: string;
  readonly accent: string;
  readonly steel: string;
  readonly ghost: string;
  readonly paperBorder: string | null;
  readonly heatMat: (weight: number, alpha: number) => string;
  readonly heatPaper: (weight: number, alpha: number) => string;
};

export const PALETTES: Readonly<Record<BoardPalette, PaletteColors>> = {
  classic: {
    mat: '#1f5a43',
    matEdge: '#174634',
    gridMinor: 'rgba(214, 246, 227, 0.07)',
    gridMajor: 'rgba(214, 246, 227, 0.15)',
    gridAxis: 'rgba(214, 246, 227, 0.24)',
    guide: 'rgba(214, 246, 227, 0.06)',
    ruler: 'rgba(222, 248, 232, 0.62)',
    watermark: 'rgba(222, 248, 232, 0.35)',
    cream: '#fff6e6',
    ink: '#1b1a17',
    accent: '#ff6a3d',
    steel: '#e3e8ea',
    ghost: '#7fd3ff',
    paperBorder: null,
    heatMat: (_w, a) => `rgba(236, 255, 244, ${a * 0.55})`,
    heatPaper: (_w, a) => `rgba(24, 20, 16, ${a * 0.75})`,
  },
  'high-contrast': {
    mat: '#0d1512',
    matEdge: '#050807',
    gridMinor: 'rgba(255, 255, 255, 0.14)',
    gridMajor: 'rgba(255, 255, 255, 0.28)',
    gridAxis: 'rgba(255, 255, 255, 0.48)',
    guide: 'rgba(255, 255, 255, 0.14)',
    ruler: 'rgba(255, 255, 255, 0.88)',
    watermark: 'rgba(255, 255, 255, 0.55)',
    cream: '#ffffff',
    ink: '#050505',
    accent: '#ff8a00',
    steel: '#ffffff',
    ghost: '#00e5ff',
    paperBorder: '#111111',
    heatMat: (_w, a) => `rgba(255, 255, 255, ${Math.min(1, a * 0.9)})`,
    heatPaper: (_w, a) => `rgba(11, 11, 11, ${Math.min(1, a * 0.95)})`,
  },
  colorblind: {
    // Okabe-Ito cut/ghost/perfect accents + slate mat + viridis-like heatmap ramp
    mat: '#1a2b3c',
    matEdge: '#111d29',
    gridMinor: 'rgba(210, 230, 255, 0.08)',
    gridMajor: 'rgba(210, 230, 255, 0.17)',
    gridAxis: 'rgba(210, 230, 255, 0.28)',
    guide: 'rgba(210, 230, 255, 0.08)',
    ruler: 'rgba(225, 238, 255, 0.72)',
    watermark: 'rgba(225, 238, 255, 0.42)',
    cream: '#fff8eb',
    ink: '#12151a',
    accent: '#e69f00',
    steel: '#e8eef5',
    ghost: '#56b4e9',
    paperBorder: null,
    heatMat: (w, a) =>
      w > 0.65 ? `rgba(253, 231, 37, ${Math.min(1, a * 0.85)})` : `rgba(86, 180, 233, ${a * 0.72})`,
    heatPaper: (w, a) =>
      w > 0.65 ? `rgba(115, 16, 78, ${Math.min(1, a * 0.9)})` : `rgba(15, 22, 34, ${Math.min(1, a * 0.82)})`,
  },
};

export const COLORS = PALETTES.classic;
const paletteOf = (palette: BoardPalette = 'classic'): PaletteColors => PALETTES[palette];

export const MONO = '"DM Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

type Ctx = CanvasRenderingContext2D;

const matCache = new Map<string, HTMLCanvasElement>();

/** Forget cached mats, e.g. once web fonts load so the ruler numbers redraw in DM Mono. */
export const resetMatCache = (): void => matCache.clear();

/** The self-healing cutting mat with a grid and rulers. Cached per size + palette. */
export const drawMat = (ctx: Ctx, s: number, dpr: number, palette: BoardPalette = 'classic'): void => {
  const key = `${s}x${dpr}x${palette}`;
  let cached = matCache.get(key);
  if (!cached) {
    cached = document.createElement('canvas');
    cached.width = Math.round(s * dpr);
    cached.height = Math.round(s * dpr);
    const m = cached.getContext('2d');
    if (m) paintMat(m, s, dpr, paletteOf(palette));
    if (matCache.size > 12) matCache.clear();
    matCache.set(key, cached);
  }
  ctx.drawImage(cached, 0, 0, s, s);
};

const paintMat = (m: Ctx, s: number, dpr: number, colors: PaletteColors): void => {
  m.setTransform(dpr, 0, 0, dpr, 0, 0);
  const r = Math.max(10, s * 0.035);
  m.beginPath();
  m.roundRect(0, 0, s, s, r);
  m.fillStyle = colors.mat;
  m.fill();
  m.save();
  m.clip();
  // Subtle vignette so the mat doesn't look flat.
  const g = m.createRadialGradient(s / 2, s / 2, s * 0.2, s / 2, s / 2, s * 0.75);
  g.addColorStop(0, 'rgba(255,255,255,0.04)');
  g.addColorStop(1, 'rgba(0,0,0,0.18)');
  m.fillStyle = g;
  m.fillRect(0, 0, s, s);
  const px = (v: number): number => Math.round(v * s) + 0.5;
  m.lineWidth = 1;
  for (let i = 1; i < 40; i++) {
    const v = px(i / 40);
    m.strokeStyle = i % 4 === 0 ? (i === 20 ? colors.gridAxis : colors.gridMajor) : colors.gridMinor;
    m.beginPath();
    m.moveTo(v, 0);
    m.lineTo(v, s);
    m.moveTo(0, v);
    m.lineTo(s, v);
    m.stroke();
  }
  // 45° guides from the corners, as printed on real mats.
  m.strokeStyle = colors.guide;
  m.beginPath();
  m.moveTo(0, 0);
  m.lineTo(s, s);
  m.moveTo(s, 0);
  m.lineTo(0, s);
  m.stroke();
  // Rulers along the top and left edges.
  m.strokeStyle = colors.ruler;
  m.fillStyle = colors.ruler;
  m.font = `500 ${Math.max(8, Math.round(s * 0.022))}px ${MONO}`;
  m.textBaseline = 'top';
  for (let i = 1; i < 40; i++) {
    const v = px(i / 40);
    const len = i % 4 === 0 ? s * 0.028 : i % 2 === 0 ? s * 0.018 : s * 0.011;
    m.beginPath();
    m.moveTo(v, 0);
    m.lineTo(v, len);
    m.moveTo(0, v);
    m.lineTo(len, v);
    m.stroke();
    if (i % 4 === 0 && s > 220) {
      const label = String(i / 4);
      m.textAlign = 'center';
      m.fillText(label, v, s * 0.034);
      m.textAlign = 'left';
      m.fillText(label, s * 0.034, v - s * 0.011);
    }
  }
  if (s > 260) {
    m.textAlign = 'right';
    m.textBaseline = 'bottom';
    m.font = `500 ${Math.max(7, Math.round(s * 0.017))}px ${MONO}`;
    m.fillStyle = colors.watermark;
    m.fillText('ONE CUT · SELF-HEALING MAT', s - s * 0.03, s - s * 0.022);
  }
  m.restore();
};

const tracePath = (ctx: Ctx, ring: Ring, s: number): void => {
  ring.forEach(([x, y], i) => {
    if (i === 0) ctx.moveTo(x * s, y * s);
    else ctx.lineTo(x * s, y * s);
  });
  ctx.closePath();
};

export const shapePath = (ctx: Ctx, shape: Shape, s: number): void => {
  ctx.beginPath();
  tracePath(ctx, shape.outer, s);
  for (const hole of shape.holes) tracePath(ctx, hole, s);
};

/** The part of the shape inside every half-plane, as rings ready to fill. */
const regionRings = (shape: Shape, planes: readonly HalfPlane[]): Ring[] => {
  const clip = (ring: Ring): Ring => planes.reduce<Ring>((acc, p) => (acc.length ? clipRing(acc, p) : acc), ring);
  return [clip(shape.outer), ...shape.holes.map(clip)].filter((r) => r.length >= 3);
};

let grain: CanvasPattern | null | undefined;
let hatch: CanvasPattern | null | undefined;

/** Paper fibres: a tiny tile of seeded noise. */
const grainPattern = (ctx: Ctx): CanvasPattern | null => {
  if (grain !== undefined) return grain;
  const tile = document.createElement('canvas');
  tile.width = 96;
  tile.height = 96;
  const t = tile.getContext('2d');
  if (!t) return (grain = null);
  let seed = 7;
  const rand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 900; i++) {
    t.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.06)';
    t.fillRect(rand() * 96, rand() * 96, 1 + rand() * 1.5, 1);
  }
  grain = ctx.createPattern(tile, 'repeat');
  return grain;
};

/** Diagonal hatching that marks one side of a cut without relying on colour. */
const hatchPattern = (ctx: Ctx): CanvasPattern | null => {
  if (hatch !== undefined) return hatch;
  const tile = document.createElement('canvas');
  tile.width = 10;
  tile.height = 10;
  const t = tile.getContext('2d');
  if (!t) return (hatch = null);
  t.strokeStyle = 'rgba(27, 26, 23, 0.32)';
  t.lineWidth = 2;
  t.beginPath();
  t.moveTo(-2, 12);
  t.lineTo(12, -2);
  t.moveTo(-2, 2);
  t.lineTo(2, -2);
  t.moveTo(8, 12);
  t.lineTo(12, 8);
  t.stroke();
  hatch = ctx.createPattern(tile, 'repeat');
  return hatch;
};

/** The whole sheet of paper, uncut. */
export const drawPaper = (ctx: Ctx, shape: Shape, paper: PaperColor, s: number, lift = 1, palette: BoardPalette = 'classic'): void => {
  const colors = paletteOf(palette);
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.38)';
  ctx.shadowBlur = Math.max(4, s * 0.03) * lift;
  ctx.shadowOffsetY = Math.max(2, s * 0.012) * lift;
  shapePath(ctx, shape, s);
  ctx.fillStyle = paper.fill;
  ctx.fill('evenodd');
  ctx.restore();
  ctx.save();
  shapePath(ctx, shape, s);
  ctx.clip('evenodd');
  const g = grainPattern(ctx);
  if (g) {
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }
  ctx.restore();
  ctx.save();
  shapePath(ctx, shape, s);
  ctx.strokeStyle = colors.paperBorder ?? paper.edge;
  ctx.lineWidth = Math.max(1, s * (colors.paperBorder ? 0.007 : 0.004));
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
};

/** One cut piece, drawn on its own so it can slide apart from the others. */
const drawPiece = (
  ctx: Ctx,
  shape: Shape,
  planes: readonly HalfPlane[],
  paper: PaperColor,
  s: number,
  offset: Point,
  colors: PaletteColors
): void => {
  const rings = regionRings(shape, planes);
  if (!rings.length) return;
  const path = (): void => {
    ctx.beginPath();
    for (const ring of rings) tracePath(ctx, ring, s);
  };
  ctx.save();
  ctx.translate(offset[0] * s, offset[1] * s);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
  ctx.shadowBlur = Math.max(5, s * 0.035);
  ctx.shadowOffsetY = Math.max(3, s * 0.016);
  path();
  ctx.fillStyle = paper.fill;
  ctx.fill('evenodd');
  ctx.shadowColor = 'transparent';
  path();
  ctx.clip('evenodd');
  const g = grainPattern(ctx);
  if (g) {
    ctx.fillStyle = g;
    ctx.fillRect(-s, -s, 3 * s, 3 * s);
  }
  // Re-draw the original outline (not the clipped one) so cut edges stay clean.
  shapePath(ctx, shape, s);
  ctx.strokeStyle = colors.paperBorder ?? paper.edge;
  ctx.lineWidth = Math.max(1, s * (colors.paperBorder ? 0.007 : 0.004));
  ctx.stroke();
  ctx.restore();
};

/** Normal pointing to the positive side of a line. */
const normalOf = (line: CutLine): Point => {
  const dir = lineDirection(line);
  return dir ? [-dir.dy, dir.dx] : [0, 0];
};

export type Piece = {
  readonly planes: HalfPlane[];
  /** Unit-ish direction this piece slides when the cut opens up. */
  readonly push: Point;
  /** Percent of the paper in this piece. */
  readonly percent: number;
  readonly centroid: Point | null;
};

/** Every piece the cuts make, with its share of the paper and where to label it. */
export const piecesFor = (shape: Shape, lines: readonly CutLine[]): Piece[] => {
  const total = shapeArea(shape);
  if (!(total > 0)) return [];
  const valid = lines.filter((l) => lineDirection(l) !== null);
  const normals = valid.map(normalOf);
  return regionsForLines(valid).map((planes) => {
    const push: [number, number] = [0, 0];
    planes.forEach((plane, i) => {
      const n = normals[i] ?? [0, 0];
      push[0] += plane.sign * n[0];
      push[1] += plane.sign * n[1];
    });
    const c = regionCentroid(shape, planes);
    return {
      planes,
      push,
      percent: (regionArea(shape, planes) / total) * 100,
      centroid: c ? [c.x, c.y] : null,
    };
  });
};

export const drawPieces = (
  ctx: Ctx,
  shape: Shape,
  pieces: readonly Piece[],
  paper: PaperColor,
  s: number,
  gap: number,
  palette: BoardPalette = 'classic'
): void => {
  const colors = paletteOf(palette);
  for (const piece of pieces) {
    if (piece.percent <= 0) continue;
    drawPiece(ctx, shape, piece.planes, paper, s, [piece.push[0] * gap, piece.push[1] * gap], colors);
  }
};

/** Hatch alternate pieces while cutting so you can see which side is which. */
export const drawSideHints = (ctx: Ctx, shape: Shape, lines: readonly CutLine[], s: number): void => {
  const pattern = hatchPattern(ctx);
  const valid = lines.filter((l) => lineDirection(l) !== null);
  if (!pattern || !valid.length) return;
  regionsForLines(valid).forEach((planes, i) => {
    // Checkerboard: with two lines, regions 0 and 3 are opposite corners.
    const hatched = valid.length === 1 ? i === 0 : i === 0 || i === 3;
    if (!hatched) return;
    const rings = regionRings(shape, planes);
    if (!rings.length) return;
    ctx.save();
    ctx.beginPath();
    for (const ring of rings) tracePath(ctx, ring, s);
    ctx.fillStyle = pattern;
    ctx.fill('evenodd');
    ctx.restore();
  });
};

const strokeSegment = (ctx: Ctx, seg: CutLine, s: number): void => {
  ctx.beginPath();
  ctx.moveTo(seg[0] * s, seg[1] * s);
  ctx.lineTo(seg[2] * s, seg[3] * s);
  ctx.stroke();
};

/** A cut guide across the whole board: dashed while placing, solid once cut. */
export const drawCutLine = (
  ctx: Ctx,
  line: CutLine,
  s: number,
  opts: { dashed: boolean; color: string; progress?: number }
): void => {
  const seg = clipLineToBox(line, 0, 0, 1, 1);
  if (!seg) return;
  const progress = opts.progress ?? 1;
  const end: CutLine = [
    seg[0],
    seg[1],
    seg[0] + (seg[2] - seg[0]) * progress,
    seg[1] + (seg[3] - seg[1]) * progress,
  ];
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(10, 20, 15, 0.55)';
  ctx.lineWidth = 5;
  if (opts.dashed) ctx.setLineDash([9, 7]);
  strokeSegment(ctx, opts.dashed ? seg : end, s);
  ctx.strokeStyle = opts.color;
  ctx.lineWidth = 2.25;
  strokeSegment(ctx, opts.dashed ? seg : end, s);
  ctx.restore();
};

export const drawHandle = (ctx: Ctx, p: Point, s: number, active: boolean, palette: BoardPalette = 'classic'): void => {
  const colors = paletteOf(palette);
  ctx.save();
  ctx.beginPath();
  ctx.arc(p[0] * s, p[1] * s, 10, 0, Math.PI * 2);
  ctx.fillStyle = active ? colors.accent : colors.cream;
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2;
  ctx.strokeStyle = colors.ink;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(p[0] * s, p[1] * s, 2.5, 0, Math.PI * 2);
  ctx.fillStyle = colors.ink;
  ctx.fill();
  ctx.restore();
};

/** A small pair of scissors, pointing along `angle`, blades `open` (0–1). */
export const drawScissors = (
  ctx: Ctx,
  x: number,
  y: number,
  angle: number,
  open: number,
  size = 22,
  palette: BoardPalette = 'classic'
): void => {
  const colors = paletteOf(palette);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.lineJoin = 'round';
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.rotate(side * (0.08 + open * 0.32));
    ctx.beginPath();
    ctx.moveTo(-size * 0.12, -side * size * 0.16);
    ctx.quadraticCurveTo(size * 0.55, -side * size * 0.1, size, 0);
    ctx.lineTo(-size * 0.12, side * size * 0.06);
    ctx.closePath();
    ctx.fillStyle = colors.steel;
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(-size * 0.42, side * size * 0.2, size * 0.2, size * 0.14, side * 0.5, 0, Math.PI * 2);
    ctx.lineWidth = size * 0.11;
    ctx.strokeStyle = colors.accent;
    ctx.stroke();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.07, 0, Math.PI * 2);
  ctx.fillStyle = colors.ink;
  ctx.fill();
  ctx.restore();
};

/** Point `t` (0–1) along the visible part of a line, and the line's angle. */
export const alongLine = (line: CutLine, t: number): { x: number; y: number; angle: number } | null => {
  const seg = clipLineToBox(line, 0, 0, 1, 1);
  if (!seg) return null;
  return {
    x: seg[0] + (seg[2] - seg[0]) * t,
    y: seg[1] + (seg[3] - seg[1]) * t,
    angle: Math.atan2(seg[3] - seg[1], seg[2] - seg[0]),
  };
};

const traceOffsetPath = (ctx: Ctx, ring: Ring, s: number, ox: number, oy: number): void => {
  ring.forEach(([x, y], i) => {
    const px = (x + ox) * s;
    const py = (y + oy) * s;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
};

/**
 * Everyone's cuts as faint pencil lines: light on the mat, dark on the paper.
 * Heavier where more people cut. When pieces are slid apart, clips to the slid pieces.
 */
export const drawHeat = (
  ctx: Ctx,
  shape: Shape,
  bins: readonly HeatBin[],
  s: number,
  pieces?: readonly Piece[],
  gap = 0,
  palette: BoardPalette = 'classic'
): void => {
  if (!bins.length) return;
  const colors = paletteOf(palette);
  const max = bins.reduce((m, b) => Math.max(m, b.n), 1);
  const segments = bins
    .map((b) => ({ seg: clipLineToBox(lineForBin(b.t, b.r), 0, 0, 1, 1), w: b.n / max }))
    .filter((x): x is { seg: CutLine; w: number } => x.seg !== null)
    .sort((a, b) => a.w - b.w);
  const tracePaper = (): void => {
    if (pieces?.length && gap > 0) {
      for (const piece of pieces) {
        if (piece.percent <= 0) continue;
        const ox = piece.push[0] * gap;
        const oy = piece.push[1] * gap;
        for (const ring of regionRings(shape, piece.planes)) traceOffsetPath(ctx, ring, s, ox, oy);
      }
      return;
    }
    tracePath(ctx, shape.outer, s);
    for (const hole of shape.holes) tracePath(ctx, hole, s);
  };
  const pass = (color: (weight: number, alpha: number) => string, clip: () => void): void => {
    ctx.save();
    clip();
    ctx.lineCap = 'round';
    for (const { seg, w } of segments) {
      ctx.strokeStyle = color(w, 0.1 + 0.6 * w ** 0.7);
      ctx.lineWidth = 0.8 + 2.2 * w;
      strokeSegment(ctx, seg, s);
    }
    ctx.restore();
  };
  // On the mat (everywhere except the paper, including cut gaps and holes).
  pass(colors.heatMat, () => {
    ctx.beginPath();
    ctx.rect(0, 0, s, s);
    tracePaper();
    ctx.clip('evenodd');
  });
  // On the paper.
  pass(colors.heatPaper, () => {
    ctx.beginPath();
    tracePaper();
    ctx.clip('evenodd');
  });
};

/** A paper tag with a number, e.g. a piece's percentage. */
export const drawTag = (
  ctx: Ctx,
  x: number,
  y: number,
  text: string,
  opts: { emphasis?: boolean; palette?: BoardPalette } = {}
): void => {
  const colors = paletteOf(opts.palette);
  ctx.save();
  ctx.font = `500 ${opts.emphasis ? 13 : 12}px ${MONO}`;
  const w = ctx.measureText(text).width + 12;
  const h = opts.emphasis ? 22 : 20;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, 6);
  ctx.fillStyle = opts.emphasis ? colors.accent : colors.cream;
  ctx.shadowColor = 'rgba(0,0,0,0.3)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(27,26,23,0.65)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = colors.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
};

/** Labels each piece with its share of the paper. */
export const drawPieceLabels = (
  ctx: Ctx,
  pieces: readonly Piece[],
  s: number,
  gap: number,
  palette: BoardPalette = 'classic'
): void => {
  for (const piece of pieces) {
    if (!piece.centroid || piece.percent < 0.4) continue;
    const x = (piece.centroid[0] + piece.push[0] * gap) * s;
    const y = (piece.centroid[1] + piece.push[1] * gap) * s;
    drawTag(ctx, Math.min(s - 30, Math.max(30, x)), Math.min(s - 16, Math.max(16, y)), `${piece.percent.toFixed(1)}%`, {
      palette,
    });
  }
};

/** Where to put a label for a line: near where it leaves the board. */
export const lineLabelPoint = (line: CutLine): Point | null => {
  const seg = clipLineToBox(line, 0.08, 0.08, 0.92, 0.92);
  if (!seg) return null;
  return seg[1] > seg[3] ? [seg[0], seg[1]] : [seg[2], seg[3]];
};

/** The two control points of a line, used as drag handles. */
export const handlesOf = (line: CutLine): [Point, Point] => [
  [line[0], line[1]],
  [line[2], line[3]],
];

/** Spreads a line's control points out near the board edges for finer control. */
export const spreadHandles = (line: CutLine): CutLine => {
  const clipped = clipLineToBox(line, 0.07, 0.07, 0.93, 0.93);
  if (!clipped || Math.hypot(clipped[2] - clipped[0], clipped[3] - clipped[1]) < MIN_CUT_LENGTH) return line;
  return clipped;
};

/** A pushpin seen from above: the point every cut must pass through. */
export const drawPin = (ctx: Ctx, p: Point, s: number, palette: BoardPalette = 'classic'): void => {
  const colors = paletteOf(palette);
  const x = p[0] * s;
  const y = p[1] * s;
  const r = Math.max(6, s * 0.018);
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(x + r * 0.5, y + r * 0.7, r * 1.05, r * 0.7, 0.4, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.fill();
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, '#fff3d6');
  g.addColorStop(0.35, palette === 'classic' ? '#f4c430' : colors.accent);
  g.addColorStop(1, palette === 'classic' ? '#a87b00' : colors.ink);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = palette === 'high-contrast' ? 2 : 1.25;
  ctx.strokeStyle = palette === 'high-contrast' ? '#ffffff' : colors.ink;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, 1.6, 0, Math.PI * 2);
  ctx.fillStyle = colors.ink;
  ctx.fill();
  ctx.restore();
};

/** Someone else's cut, replayed: a steel line that draws itself in. */
export const drawGhostCut = (
  ctx: Ctx,
  line: CutLine,
  s: number,
  progress: number,
  palette: BoardPalette = 'classic'
): void => {
  const colors = paletteOf(palette);
  drawCutLine(ctx, line, s, { dashed: false, color: colors.ghost, progress });
  if (progress < 1) {
    const pos = alongLine(line, progress);
    if (pos)
      drawScissors(ctx, pos.x * s, pos.y * s, pos.angle, 0.5 + 0.5 * Math.sin(progress * 40), Math.max(16, s * 0.05), palette);
  }
};
