import { describe, expect, it } from 'vitest';
import { MIN_CUT_LENGTH, type CutLine, type Point } from '../../shared/geometry';
import { distanceToLine } from '../../shared/puzzle';
import { aimThroughPin, degrees, lineThroughPin, nudgeLine, rotateLine, starterLine } from './lineMath';

const pin: Point = [0.41, 0.57];

describe('cut line math', () => {
  it('keeps every pin-rule line through the pin', () => {
    let line = lineThroughPin(pin, 0.3);
    for (const n of ['ccw', 'cw', 'left', 'right', 'up', 'down'] as const) {
      line = nudgeLine(line, n, n === 'left', pin);
      expect(distanceToLine(pin, line)).toBeLessThan(1e-9);
    }
    const aimed = aimThroughPin(pin, [0.9, 0.1], undefined);
    expect(aimed && distanceToLine(pin, aimed)).toBeLessThan(1e-9);
    expect(aimThroughPin(pin, [0.411, 0.571], line)).toBe(line); // too close to the pin to aim
  });

  it('keeps handles inside the board', () => {
    for (let a = 0; a < Math.PI; a += 0.2) {
      for (const v of lineThroughPin(pin, a)) {
        expect(v).toBeGreaterThanOrEqual(0.07 - 1e-9);
        expect(v).toBeLessThanOrEqual(0.93 + 1e-9);
      }
    }
  });

  it('never nudges a cut off the board', () => {
    let line: CutLine = [0.5, 0.1, 0.5, 0.9];
    for (let i = 0; i < 400; i++) line = nudgeLine(line, i % 3 === 0 ? 'cw' : 'right', false, null);
    for (const v of line) {
      expect(v).toBeGreaterThanOrEqual(0.07 - 1e-9);
      expect(v).toBeLessThanOrEqual(0.93 + 1e-9);
    }

    // Diagonal cut pushed deep into a corner stays >= MIN_CUT_LENGTH (pin & non-pin)
    let diag: CutLine = [0.1, 0.2, 0.2, 0.1];
    for (let i = 0; i < 100; i++) diag = nudgeLine(diag, i % 2 === 0 ? 'left' : 'up', false, null);
    expect(Math.hypot(diag[2] - diag[0], diag[3] - diag[1])).toBeGreaterThanOrEqual(MIN_CUT_LENGTH);

    const cornerPin: Point = [0.08, 0.085];
    let pinDiag = lineThroughPin(cornerPin, -Math.PI / 4);
    for (let i = 0; i < 50; i++) pinDiag = nudgeLine(pinDiag, 'cw', true, cornerPin);
    expect(Math.hypot(pinDiag[2] - pinDiag[0], pinDiag[3] - pinDiag[1])).toBeGreaterThanOrEqual(MIN_CUT_LENGTH);
  });

  it('nudges by exact steps', () => {
    const line: CutLine = [0.5, 0.1, 0.5, 0.9];
    expect(nudgeLine(line, 'right', true, null)[0]).toBeCloseTo(0.504);
    expect(nudgeLine(line, 'up', false, null)[1]).toBeCloseTo(0.07); // clipped to the handle box
    expect(degrees(nudgeLine(line, 'cw', false, null))).toBe(88);
    expect(degrees(rotateLine(line, Math.PI / 2))).toBe(0);
    expect(starterLine(1, null)).toEqual([0.07, 0.5, 0.93, 0.5]);
  });
});
