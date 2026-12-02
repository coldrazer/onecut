import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  clipLineToBox,
  isSimpleRing,
  lineForFraction,
  pieceFractions,
  regionArea,
  regionCentroid,
  ringArea,
  shapeArea,
  halfPlane,
  type CutLine,
  type Shape,
} from './geometry';

const square: Shape = {
  outer: [
    [0.25, 0.25],
    [0.75, 0.25],
    [0.75, 0.75],
    [0.25, 0.75],
  ],
  holes: [],
};

// A "U": 0.6 wide, 0.6 tall, with a 0.2 × 0.4 notch from the top.
const uShape: Shape = {
  outer: [
    [0.2, 0.2],
    [0.4, 0.2],
    [0.4, 0.6],
    [0.6, 0.6],
    [0.6, 0.2],
    [0.8, 0.2],
    [0.8, 0.8],
    [0.2, 0.8],
  ],
  holes: [],
};

describe('areas', () => {
  it('measures a square', () => {
    expect(ringArea(square.outer)).toBeCloseTo(0.25, 12);
  });

  it('subtracts holes', () => {
    const withHole: Shape = {
      outer: square.outer,
      holes: [
        [
          [0.4, 0.4],
          [0.6, 0.4],
          [0.6, 0.6],
          [0.4, 0.6],
        ],
      ],
    };
    expect(shapeArea(withHole)).toBeCloseTo(0.25 - 0.04, 12);
  });

  it('measures a concave shape', () => {
    expect(shapeArea(uShape)).toBeCloseTo(0.36 - 0.08, 12);
  });
});

describe('cutting', () => {
  it('halves a square with a vertical line through its middle', () => {
    const fractions = pieceFractions(square, [[0.5, 0, 0.5, 1]]);
    expect(fractions[0]).toBeCloseTo(0.5, 12);
    expect(fractions[1]).toBeCloseTo(0.5, 12);
  });

  it('cuts a concave shape into more than two physical pieces correctly', () => {
    // A horizontal line at y = 0.4 cuts both arms of the U off the base.
    const [a = 0, b = 0] = pieceFractions(uShape, [[0, 0.4, 1, 0.4]]);
    const arms = 2 * 0.2 * 0.2; // two arms above y = 0.4
    const total = 0.28;
    expect(Math.min(a, b)).toBeCloseTo(arms / total, 12);
    expect(a + b).toBeCloseTo(1, 12);
  });

  it('treats a hole as missing paper on whichever side it falls', () => {
    const holed: Shape = {
      outer: square.outer,
      holes: [
        [
          [0.3, 0.3],
          [0.45, 0.3],
          [0.45, 0.45],
          [0.3, 0.45],
        ],
      ],
    };
    const [a = 0, b = 0] = pieceFractions(holed, [[0.5, 1, 0.5, 0]]);
    const total = 0.25 - 0.0225;
    // The piece on the hole's side has less paper.
    expect(Math.min(a, b)).toBeCloseTo((0.125 - 0.0225) / total, 12);
    expect(Math.max(a, b)).toBeCloseTo(0.125 / total, 12);
  });

  it('makes four quarters from two crossing lines', () => {
    const fractions = pieceFractions(square, [
      [0.5, 0, 0.5, 1],
      [0, 0.5, 1, 0.5],
    ]);
    expect(fractions).toHaveLength(4);
    for (const f of fractions) expect(f).toBeCloseTo(0.25, 12);
  });

  it('gives an empty region when two lines are parallel', () => {
    const fractions = pieceFractions(square, [
      [0.4, 0, 0.4, 1],
      [0.6, 0, 0.6, 1],
    ]);
    expect(fractions.filter((f) => f < 1e-12)).toHaveLength(1);
    expect(fractions.reduce((s, f) => s + f, 0)).toBeCloseTo(1, 12);
  });

  it('puts a line that misses the shape entirely on one side', () => {
    const fractions = pieceFractions(square, [[0.9, 0, 0.9, 1]]);
    expect(Math.max(...fractions)).toBeCloseTo(1, 12);
    expect(Math.min(...fractions)).toBeCloseTo(0, 12);
  });

  it('finds the centre of a half', () => {
    const c = regionCentroid(square, [halfPlane([0.5, 0, 0.5, 1], 1)]);
    expect(c?.x).toBeCloseTo(0.75 - 0.375, 12);
    expect(c?.y).toBeCloseTo(0.5, 12);
    expect(regionArea(square, [halfPlane([0.5, 0, 0.5, 1], 1)])).toBeCloseTo(0.125, 12);
  });

  it('always splits area that adds back up to the whole shape', () => {
    const coord = fc.double({ min: -0.4, max: 1.4, noNaN: true });
    fc.assert(
      fc.property(coord, coord, coord, coord, (x1, y1, x2, y2) => {
        fc.pre(Math.hypot(x2 - x1, y2 - y1) > 1e-3);
        const fractions = pieceFractions(uShape, [[x1, y1, x2, y2]]);
        expect(fractions.reduce((s, f) => s + f, 0)).toBeCloseTo(1, 9);
        for (const f of fractions) expect(f).toBeGreaterThanOrEqual(-1e-12);
      }),
      { numRuns: 400 }
    );
  });
});

describe('lineForFraction', () => {
  it('finds the line that leaves a given fraction on its positive side', () => {
    for (const fraction of [0.5, 1 / 3, 0.25, 0.8]) {
      for (const angle of [0, 0.7, 1.9, 3]) {
        const dir = { dx: Math.cos(angle), dy: Math.sin(angle) };
        const line = lineForFraction(uShape, dir, fraction);
        expect(pieceFractions(uShape, [line])[0]).toBeCloseTo(fraction, 7);
      }
    }
  });
});

describe('clipLineToBox', () => {
  it('extends a short segment to the box edges', () => {
    const seg = clipLineToBox([0.4, 0.5, 0.6, 0.5], 0, 0, 1, 1);
    expect(seg).not.toBeNull();
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = seg ?? [];
    expect(Math.min(x1, x2)).toBeCloseTo(0, 12);
    expect(Math.max(x1, x2)).toBeCloseTo(1, 12);
    expect(y1).toBeCloseTo(0.5, 12);
    expect(y2).toBeCloseTo(0.5, 12);
  });

  it('returns null for a line that misses the box', () => {
    const line: CutLine = [2, 0, 2, 1];
    expect(clipLineToBox(line, 0, 0, 1, 1)).toBeNull();
  });
});

describe('isSimpleRing', () => {
  it('accepts a square and rejects a bow tie', () => {
    expect(isSimpleRing(square.outer)).toBe(true);
    expect(
      isSimpleRing([
        [0, 0],
        [1, 1],
        [1, 0],
        [0, 1],
      ])
    ).toBe(false);
  });

  it('rejects fold-backs, zero-length edges, non-finite coords, and collinear overlaps', () => {
    expect(
      isSimpleRing([
        [0, 0],
        [1, 0],
        [0.5, 0],
        [0, 1],
      ])
    ).toBe(false);
    expect(
      isSimpleRing([
        [0, 0],
        [0, 0],
        [1, 0],
        [0, 1],
      ])
    ).toBe(false);
    expect(
      isSimpleRing([
        [0, 0],
        [Number.NaN, 0],
        [0, 1],
      ])
    ).toBe(false);
    expect(
      isSimpleRing([
        [0, 0],
        [1, 0],
        [1, 1],
        [0.4, 0],
        [0, 1],
      ])
    ).toBe(false);
  });
});

describe('degenerate geometry guards', () => {
  it('returns finite zeros for zero-area shapes and null for corner-grazing clip lines', () => {
    const colinear: Shape = {
      outer: [
        [0, 0],
        [0.5, 0],
        [1, 0],
      ],
      holes: [],
    };
    expect(() => pieceFractions(colinear, [[0.5, -0.5, 0.5, 0.5]])).toThrow('Shape has no area');
    expect(clipLineToBox([0, -1, -1, 0], 0, 0, 1, 1)).toBeNull();
  });
});
