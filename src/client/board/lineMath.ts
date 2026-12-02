import { MIN_CUT_LENGTH, clipLineToBox, lineDirection, type CutLine, type Point } from '../../shared/geometry';
import { spreadHandles } from './draw';

/** Rotates a line about a point (its midpoint by default). */
export const rotateLine = (line: CutLine, radians: number, about?: Point): CutLine => {
  const cx = about ? about[0] : (line[0] + line[2]) / 2;
  const cy = about ? about[1] : (line[1] + line[3]) / 2;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const rot = (x: number, y: number): Point => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos];
  const a = rot(line[0], line[1]);
  const b = rot(line[2], line[3]);
  return [a[0], a[1], b[0], b[1]];
};

export const moveLine = (line: CutLine, dx: number, dy: number): CutLine => [line[0] + dx, line[1] + dy, line[2] + dx, line[3] + dy];

/** A line through the pin at an angle, trimmed to the board with handles inside it. */
export const lineThroughPin = (pin: Point, angle: number): CutLine => {
  const dx = Math.cos(angle) * 2;
  const dy = Math.sin(angle) * 2;
  return spreadHandles([pin[0] - dx, pin[1] - dy, pin[0] + dx, pin[1] + dy]);
};

/** The line through the pin pointing at `p` (keeps the old line if `p` is on the pin). */
export const aimThroughPin = (pin: Point, p: Point, fallback: CutLine | undefined): CutLine | null => {
  const dx = p[0] - pin[0];
  const dy = p[1] - pin[1];
  if (Math.hypot(dx, dy) < 0.015) return fallback ?? null;
  return lineThroughPin(pin, Math.atan2(dy, dx));
};

/** Angle in degrees, 0–179, counter-clockwise from the right as people read it on screen. */
export const degrees = (line: CutLine): number => {
  const dir = lineDirection(line);
  if (!dir) return 0;
  let deg = (Math.atan2(-dir.dy, dir.dx) * 180) / Math.PI;
  if (deg < 0) deg += 180;
  if (deg >= 180) deg -= 180;
  return Math.round(deg) % 180;
};

export type Nudge = 'left' | 'right' | 'up' | 'down' | 'ccw' | 'cw';

/**
 * One step of fine adjustment. Moves are 0.4% of the board (2% coarse);
 * turns are 0.25° (2° coarse). With a pin, every nudge turns about it, since
 * the cut can't leave the pin.
 */
export const nudgeLine = (line: CutLine, nudge: Nudge, fine: boolean, pin: Point | null): CutLine => {
  const step = fine ? 0.004 : 0.02;
  const turn = ((fine ? 0.25 : 2) * Math.PI) / 180;
  if (pin) {
    const dir = nudge === 'ccw' || nudge === 'left' || nudge === 'up' ? -1 : 1;
    const rotated = spreadHandles(rotateLine(line, dir * turn, pin));
    return Math.hypot(rotated[2] - rotated[0], rotated[3] - rotated[1]) >= MIN_CUT_LENGTH ? rotated : line;
  }
  const moved = ((): CutLine => {
    switch (nudge) {
      case 'left':
        return moveLine(line, -step, 0);
      case 'right':
        return moveLine(line, step, 0);
      case 'up':
        return moveLine(line, 0, -step);
      case 'down':
        return moveLine(line, 0, step);
      case 'ccw':
        return rotateLine(line, -turn);
      case 'cw':
        return rotateLine(line, turn);
    }
  })();
  // Keep the handles on the board and never collapse into a sub-minimum corner chord.
  const clipped = clipLineToBox(moved, HANDLE_MIN, HANDLE_MIN, HANDLE_MAX, HANDLE_MAX);
  if (!clipped || Math.hypot(clipped[2] - clipped[0], clipped[3] - clipped[1]) < MIN_CUT_LENGTH) return line;
  return clipped;
};

const HANDLE_MIN = 0.07;
const HANDLE_MAX = 0.93;

/** A sensible first line for keyboard and nudge-pad players. */
export const starterLine = (index: number, pin: Point | null): CutLine => {
  if (pin) return lineThroughPin(pin, Math.PI / 2);
  return index === 0 ? [0.5, 0.07, 0.5, 0.93] : [0.07, 0.5, 0.93, 0.5];
};
