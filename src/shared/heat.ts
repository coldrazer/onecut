import { lineDirection, type CutLine } from './geometry';

/**
 * The crowd heatmap stores every cut as a bin in line space (a Hough
 * transform): angle × signed distance from the board centre. That keeps the
 * per-day data bounded no matter how many people play.
 */

export const THETA_BINS = 72;
export const RHO_BINS = 64;
export const RHO_MAX = 0.75;

export type HeatBin = { readonly t: number; readonly r: number; readonly n: number };

/** "t.r" key for a cut line. */
export const heatKey = (line: CutLine): string | null => {
  const dir = lineDirection(line);
  if (!dir) return null;
  let theta = Math.atan2(dir.dy, dir.dx);
  if (theta < 0) theta += Math.PI;
  if (theta >= Math.PI) theta -= Math.PI;
  // Normal of the line; rho is the signed distance from the centre.
  const nx = -Math.sin(theta);
  const ny = Math.cos(theta);
  const rho = nx * (line[0] - 0.5) + ny * (line[1] - 0.5);
  const t = Math.min(THETA_BINS - 1, Math.max(0, Math.floor((theta / Math.PI) * THETA_BINS)));
  const r = Math.min(RHO_BINS - 1, Math.max(0, Math.floor(((rho + RHO_MAX) / (2 * RHO_MAX)) * RHO_BINS)));
  return `${t}.${r}`;
};

export const parseHeatKey = (key: string): { t: number; r: number } | null => {
  const match = /^(\d+)\.(\d+)$/.exec(key);
  if (!match) return null;
  const t = Number(match[1]);
  const r = Number(match[2]);
  if (t >= THETA_BINS || r >= RHO_BINS) return null;
  return { t, r };
};

/** The representative line through the centre of a bin. */
export const lineForBin = (t: number, r: number): CutLine => {
  const theta = ((t + 0.5) / THETA_BINS) * Math.PI;
  const rho = -RHO_MAX + ((r + 0.5) / RHO_BINS) * 2 * RHO_MAX;
  const nx = -Math.sin(theta);
  const ny = Math.cos(theta);
  const ox = 0.5 + nx * rho;
  const oy = 0.5 + ny * rho;
  const dx = Math.cos(theta);
  const dy = Math.sin(theta);
  return [ox - dx * 0.5, oy - dy * 0.5, ox + dx * 0.5, oy + dy * 0.5];
};
