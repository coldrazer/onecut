import { describe, expect, it } from 'vitest';
import { percentileFor } from './api';
import { dayNumberAt, isPlayableDay, isoDate, msUntilNextDay, shortDate, weekdayOf } from './day';
import {
  boundsOf,
  distanceToRing,
  isSimpleRing,
  lineForFraction,
  pieceFractions,
  pointInRing,
  ringArea,
  shapeArea,
  type Ring,
} from './geometry';
import { heatKey, lineForBin, parseHeatKey } from './heat';
import { earnedByCut } from './achievements';
import { DEFAULT_CONFIG, sanitizeConfig, titleFor } from './config';
import { holidayFor } from './holidays';
import {
  MAX_SPEC_DAY,
  checkDrawnShape,
  checkLines,
  customSpec,
  distanceToLine,
  generatedSpec,
  parseSpec,
  perfectLineFor,
  puzzleForDay,
  puzzleFromSpec,
  scoreCut,
} from './puzzle';
import { createRng, hashString } from './rng';
import { RULES, gradeFor, pointsFor, ruleForDay, scorePieces, visiblePieces } from './rules';
import { flairFor, shareComment, shareText } from './share';
import { placeHoles } from './shapes';

describe('day numbering', () => {
  it('starts at puzzle #1 on Monday 23 Nov 2026 UTC', () => {
    expect(dayNumberAt(Date.UTC(2026, 10, 23))).toBe(1);
    expect(dayNumberAt(Date.UTC(2026, 10, 23, 23, 59, 59, 999))).toBe(1);
    expect(dayNumberAt(Date.UTC(2026, 10, 24))).toBe(2);
    expect(dayNumberAt(Date.UTC(2026, 11, 8, 18))).toBe(16);
    expect(isoDate(16)).toBe('2026-12-08');
    expect(shortDate(16)).toBe('Tue, Dec 8');
    expect(weekdayOf(1)).toBe(1);
  });

  it('counts down to the next 00:00 UTC', () => {
    expect(msUntilNextDay(Date.UTC(2026, 11, 1, 23, 0))).toBe(3_600_000);
  });

  it('only lets people play puzzles up to today', () => {
    const now = Date.UTC(2026, 11, 1, 12);
    expect(isPlayableDay(9, now)).toBe(true);
    expect(isPlayableDay(10, now)).toBe(false);
    expect(isPlayableDay(0, now)).toBe(false);
    expect(isPlayableDay(2.5, now)).toBe(false);
  });
});

describe('weekly rules', () => {
  it('follows the weekly rhythm', () => {
    expect(ruleForDay(1).id).toBe('halve'); // Mon
    expect(ruleForDay(2).id).toBe('pin'); // Tue
    expect(ruleForDay(3).id).toBe('third'); // Wed
    expect(ruleForDay(4).id).toBe('ratio'); // Thu
    expect(ruleForDay(5).id).toBe('holes'); // Fri
    expect(ruleForDay(6).id).toBe('quarters'); // Sat
    expect(ruleForDay(7).id).toBe('slices'); // Sun
  });

  it('accepts a custom week', () => {
    const week = ['halve', 'halve', 'halve', 'halve', 'halve', 'halve', 'quarters'] as const;
    expect(ruleForDay(6, week).id).toBe('quarters');
    expect(ruleForDay(7, week).id).toBe('halve');
  });
});

describe('scoring', () => {
  it('scores a near-perfect halve', () => {
    const s = scorePieces([0.4982, 0.5018], RULES.halve);
    expect(s.pieces).toEqual([49.82, 50.18]);
    expect(s.error).toBeCloseTo(0.18, 10);
  });

  it('scores a third against 33.33 / 66.67', () => {
    expect(scorePieces([0.67, 0.33], RULES.third).error).toBeCloseTo(0.3333, 4);
  });

  it('scores quarters by total deviation', () => {
    expect(scorePieces([0.25, 0.25, 0.25, 0.25], RULES.quarters).error).toBe(0);
    expect(scorePieces([0.3, 0.2, 0.25, 0.25], RULES.quarters).error).toBeCloseTo(5, 10);
    expect(scorePieces([0, 1 / 3, 1 / 3, 1 / 3], RULES.quarters).error).toBeCloseTo(25, 4);
  });

  it('scores 2 : 3 and three slices', () => {
    expect(scorePieces([0.39, 0.61], RULES.ratio).error).toBeCloseTo(1, 6);
    expect(scorePieces([0, 1 / 3, 1 / 3, 1 / 3], RULES.slices).error).toBeCloseTo(0, 3);
    // Crossing the cuts on the paper makes four pieces: the smallest is wasted.
    expect(scorePieces([0.1, 0.3, 0.3, 0.3], RULES.slices).error).toBeCloseTo(10, 3);
    expect(visiblePieces([0, 33.33, 33.33, 33.34])).toEqual([33.33, 33.33, 33.34]);
  });

  it('gives fewer points for bigger misses, but never zero', () => {
    expect(pointsFor(0)).toBe(100);
    expect(pointsFor(0.5)).toBeGreaterThan(pointsFor(1));
    expect(pointsFor(1000)).toBe(1);
  });

  it('refuses the wrong number of pieces', () => {
    expect(() => scorePieces([0.5, 0.5], RULES.quarters)).toThrow();
  });

  it('grades by error', () => {
    expect(gradeFor(0).id).toBe('flawless');
    expect(gradeFor(0.1).id).toBe('flawless');
    expect(gradeFor(0.1001).id).toBe('surgical');
    expect(gradeFor(1.5).id).toBe('sharp');
    expect(gradeFor(3).id).toBe('steady');
    expect(gradeFor(6.9).id).toBe('wobbly');
    expect(gradeFor(40).id).toBe('ragged');
    expect(gradeFor(0.3, [0.5, 1, 2, 4, 8]).id).toBe('flawless');
  });
});

describe('checkLines', () => {
  const rule = RULES.halve;
  it('accepts one valid line', () => {
    expect(checkLines([[0.1, 0.2, 0.8, 0.9]], rule)).toEqual({ ok: true, lines: [[0.1, 0.2, 0.8, 0.9]] });
  });
  it('rejects the wrong count, junk values and points off the board', () => {
    expect(checkLines([], rule).ok).toBe(false);
    expect(checkLines('nope', rule).ok).toBe(false);
    expect(checkLines([[0, 0, 1]], rule).ok).toBe(false);
    expect(checkLines([[0, 0, Number.NaN, 1]], rule).ok).toBe(false);
    expect(checkLines([[0, 0, '1', 1]], rule).ok).toBe(false);
    expect(checkLines([[0, 0, 9, 1]], rule).ok).toBe(false);
    expect(checkLines([[0.5, 0.5, 0.501, 0.5]], rule).ok).toBe(false);
    expect(checkLines([[0, 0, 1, 1]], RULES.quarters).ok).toBe(false);
  });
  it('makes "Through the pin" cuts pass through the pin', () => {
    const pin = [0.4, 0.6] as const;
    expect(checkLines([[0.4, 0.2, 0.4, 0.9]], RULES.pin, pin).ok).toBe(true);
    expect(checkLines([[0.45, 0.2, 0.45, 0.9]], RULES.pin, pin).ok).toBe(false);
    expect(checkLines([[0.4, 0.2, 0.4, 0.9]], RULES.pin, null).ok).toBe(false);
  });
});

describe('daily puzzles', () => {
  it('is deterministic', () => {
    expect(JSON.stringify(puzzleForDay(12))).toBe(JSON.stringify(puzzleForDay(12)));
    expect(createRng(hashString('x')).next()).toBe(createRng(hashString('x')).next());
  });

  it('never changes a published puzzle', () => {
    // If this fails, the generator changed and past puzzles would change with
    // it. Bump the seed version in puzzle.ts instead of editing old output.
    const fingerprint = Array.from({ length: 40 }, (_, i) => puzzleForDay(i + 1))
      .map((p) => `${p.family}:${p.shape.outer.length}:${p.shape.holes.length}:${shapeArea(p.shape).toFixed(6)}`)
      .join('|');
    expect(hashString(fingerprint)).toMatchInlineSnapshot(`2208792768`);
  });

  it('builds valid shapes for a whole year', () => {
    for (let day = 1; day <= 400; day++) {
      const { shape, rule, pin, family } = puzzleForDay(day);
      if (rule.pin) {
        expect(pin, `day ${day} pin`).not.toBeNull();
        if (pin) {
          expect(pointInRing(pin, shape.outer), `day ${day} pin on paper`).toBe(true);
          for (const hole of shape.holes) expect(pointInRing(pin, hole)).toBe(false);
        }
      } else {
        expect(pin).toBeNull();
      }
      expect(isSimpleRing(shape.outer), `day ${day} outer ring`).toBe(true);
      const area = shapeArea(shape);
      expect(area, `day ${day} area`).toBeGreaterThan(0.1);
      expect(area, `day ${day} area`).toBeLessThan(0.6);
      const b = boundsOf(shape.outer);
      expect(b.minX).toBeGreaterThanOrEqual(0.1);
      expect(b.minY).toBeGreaterThanOrEqual(0.1);
      expect(b.maxX).toBeLessThanOrEqual(0.9);
      expect(b.maxY).toBeLessThanOrEqual(0.9);
      if (rule.id === 'holes') {
        expect(shape.holes.length, `day ${day} holes`).toBeGreaterThanOrEqual(1);
        for (const hole of shape.holes) {
          for (const p of hole) {
            expect(pointInRing(p, shape.outer), `day ${day} hole inside`).toBe(true);
            expect(distanceToRing(p, shape.outer)).toBeGreaterThan(0.005);
          }
        }
        const holeArea = shape.holes.reduce((s, h) => s + ringArea(h), 0);
        expect(holeArea / ringArea(shape.outer)).toBeGreaterThan(0.02);
      } else if (family !== 'holiday') {
        expect(shape.holes).toHaveLength(0);
      }
    }
  });

  it('puts holiday shapes on their dates', () => {
    expect(holidayFor(33)?.name).toBe('Christmas'); // 25 Dec 2026
    expect(holidayFor(40)?.name).toBe('New Year’s Day');
    expect(holidayFor(84)?.name).toBe('Valentine’s Day'); // 14 Feb 2027
    expect(holidayFor(343)?.name).toBe('Halloween'); // 31 Oct 2027
    expect(holidayFor(34)).toBeNull();
    const xmas = puzzleForDay(33);
    expect(xmas.family).toBe('holiday');
    expect(xmas.title).toBe('Christmas');
    expect(isSimpleRing(xmas.shape.outer)).toBe(true);
    const halloween = puzzleForDay(343);
    expect(halloween.shape.holes.length).toBeGreaterThanOrEqual(3); // carved face
    // A swapped (variant) shape is never the holiday one.
    expect(puzzleForDay(33, undefined, 1).family).not.toBe('holiday');
  });

  it('builds ideal cuts the server accepts, at every angle', () => {
    for (let day = 1; day <= 60; day++) {
      const puzzle = puzzleForDay(day);
      for (let i = 0; i < 12; i++) {
        const angle = (i / 12) * Math.PI;
        const line = lineForFraction(puzzle.shape, { dx: Math.cos(angle), dy: Math.sin(angle) }, 0.5);
        for (const v of line) {
          expect(v).toBeGreaterThanOrEqual(-0.3);
          expect(v).toBeLessThanOrEqual(1.3);
        }
        const lines = puzzle.rule.lines === 2 ? [line, [0, 0.5, 1, 0.5]] : [line];
        if (puzzle.rule.pin) continue; // pin cuts must go through the pin; covered below
        expect(checkLines(lines, puzzle.rule, puzzle.pin).ok, `day ${day} angle ${i}`).toBe(true);
      }
    }
  });

  it('scores a cut and finds the perfect cut at the same angle', () => {
    const puzzle = puzzleForDay(1);
    const lines = [[0.2, 0.3, 0.8, 0.6]] as const;
    const score = scoreCut(puzzle, lines);
    expect(score.pieces.reduce((s, p) => s + p, 0)).toBeCloseTo(100, 1);
    const perfect = perfectLineFor(puzzle, lines);
    expect(perfect).not.toBeNull();
    if (perfect) {
      const pieces = pieceFractions(puzzle.shape, [perfect]);
      expect(Math.abs((pieces[0] ?? 0) - 0.5)).toBeLessThan(1e-6);
    }
  });

  it('finds the halving cut through the pin', () => {
    const puzzle = puzzleForDay(2);
    expect(puzzle.rule.id).toBe('pin');
    const pin = puzzle.pin;
    if (!pin) throw new Error('expected a pin');
    for (const angle of [0, 0.8, 1.6, 2.4]) {
      const mine = [[pin[0] - Math.cos(angle) * 0.3, pin[1] - Math.sin(angle) * 0.3, pin[0] + Math.cos(angle) * 0.3, pin[1] + Math.sin(angle) * 0.3]] as const;
      expect(checkLines(mine, puzzle.rule, pin).ok).toBe(true);
      const perfect = perfectLineFor(puzzle, mine);
      if (!perfect) throw new Error('expected a perfect line');
      expect(distanceToLine(pin, perfect)).toBeLessThan(1e-9);
      expect(pieceFractions(puzzle.shape, [perfect])[0]).toBeCloseTo(0.5, 6);
      expect(checkLines([perfect], puzzle.rule, pin).ok).toBe(true);
    }
  });

  it('keeps the smaller piece on the same side for a perfect third', () => {
    const puzzle = puzzleForDay(3);
    expect(puzzle.rule.id).toBe('third');
    const lines = [[0.1, 0.35, 0.9, 0.4]] as const;
    const mine = pieceFractions(puzzle.shape, lines);
    const perfect = perfectLineFor(puzzle, lines);
    if (!perfect) throw new Error('expected a perfect line');
    const ideal = pieceFractions(puzzle.shape, [perfect]);
    expect((mine[0] ?? 0) < 0.5).toBe((ideal[0] ?? 0) < 0.5);
    expect(Math.min(ideal[0] ?? 0, ideal[1] ?? 0)).toBeCloseTo(1 / 3, 6);
  });
});

describe('heat bins', () => {
  it('maps a line to a bin whose line is close to it', () => {
    for (const line of [
      [0.1, 0.2, 0.9, 0.7],
      [0.5, 0, 0.5, 1],
      [0, 0.3, 1, 0.3],
      [0.9, 0.1, 0.2, 0.95],
    ] as const) {
      const key = heatKey(line);
      expect(key).not.toBeNull();
      const parsed = parseHeatKey(key ?? '');
      expect(parsed).not.toBeNull();
      if (!parsed) continue;
      const back = lineForBin(parsed.t, parsed.r);
      expect(heatKey(back)).toBe(key);
    }
  });

  it('rejects malformed keys', () => {
    expect(parseHeatKey('x.1')).toBeNull();
    expect(parseHeatKey('999.1')).toBeNull();
  });
});

describe('sharing', () => {
  const input = {
    day: 9,
    rule: RULES.halve,
    pieces: [49.82, 50.18],
    error: 0.18,
    streak: 6,
    percentile: 87,
    subredditName: 'OneCutGame',
  };

  it('formats a result for comments and the share sheet', () => {
    expect(shareText(input)).toBe(
      '✂️ One Cut #9 · Halve it\n49.82 / 50.18 — 0.18 off (Surgical)\n🟩🟩🟩🟩⬛ · closer than 87% of r/OneCutGame · 🔥 6'
    );
    expect(shareComment(input)).toContain('  \n');
  });

  it('leaves out the percentile and a one-day streak', () => {
    expect(shareText({ ...input, percentile: null, streak: 1 })).not.toContain('closer than');
    expect(shareText({ ...input, percentile: 0 })).not.toContain('closer than');
    expect(shareText({ ...input, percentile: null, streak: 1 })).not.toContain('🔥');
  });

  it('builds streak flair', () => {
    const none = { champion: false, trophy: null, badge: null };
    expect(flairFor(2, none)).toBeNull();
    expect(flairFor(3, none)).toBe('✂️ Sharp · 🔥3');
    expect(flairFor(12, none)).toBe('🗡️ Surgeon · 🔥12');
    expect(flairFor(30, { ...none, champion: true })).toBe('👑 ⚔️ Laser · 🔥30');
    expect(flairFor(1, { ...none, champion: true })).toBe('👑 One Cut · 🔥1');
    expect(flairFor(0, { ...none, trophy: '🏆' })).toBe('🏆 One Cut');
    expect(flairFor(8, { champion: true, trophy: '🏆', badge: '💎' })).toBe('🏆👑💎 🗡️ Surgeon · 🔥8');
  });
});

describe('puzzle specs', () => {
  it('round-trips through JSON and rejects junk', () => {
    const spec = generatedSpec(12, 'pin');
    const back = parseSpec(JSON.parse(JSON.stringify(spec)));
    expect(back).toEqual(spec);
    expect(parseSpec(null)).toBeNull();
    expect(parseSpec({ ...spec, ruleId: 'nope' })).toBeNull();
    expect(parseSpec({ ...spec, shape: { outer: [[0, 0]], holes: [] } })).toBeNull();
    expect(parseSpec({ ...spec, pin: [5, 5] })).toBeNull();
    expect(parseSpec({ ...spec, title: 'x'.repeat(500) })).toBeNull();
    expect(parseSpec({ ...spec, day: MAX_SPEC_DAY + 1 })).toBeNull();
    expect(parseSpec({ ...spec, ruleId: 'pin', pin: null })).toBeNull();
    expect(
      parseSpec({
        ...spec,
        shape: {
          outer: [
            [0.2, 0.2],
            [0.8, 0.8],
            [0.8, 0.2],
            [0.2, 0.8],
          ],
          holes: [],
        },
      })
    ).toBeNull();
    expect(
      parseSpec({
        ...spec,
        shape: {
          outer: [
            [0.3, 0.3],
            [0.7, 0.3],
            [0.7, 0.7],
            [0.3, 0.7],
          ],
          holes: [
            [
              [0.2, 0.2],
              [0.8, 0.2],
              [0.8, 0.8],
              [0.2, 0.8],
            ],
          ],
        },
      })
    ).toBeNull();
  });

  it('builds custom shapes with the holes or pin the rule needs', () => {
    const outline = [
      [0.2, 0.2],
      [0.8, 0.25],
      [0.7, 0.8],
      [0.3, 0.7],
    ] as const;
    const holes = puzzleFromSpec(customSpec(5, 'holes', outline, { title: 'Kite', credit: 'drawer' }));
    expect(holes.shape.holes.length).toBeGreaterThanOrEqual(1);
    expect(holes.credit).toBe('drawer');
    expect(holes.family).toBe('community');
    const pin = puzzleFromSpec(customSpec(2, 'pin', outline, { title: null, credit: null }));
    expect(pin.pin).not.toBeNull();
  });

  it('checks drawn shapes', () => {
    expect(checkDrawnShape([[0.1, 0.1], [0.9, 0.1], [0.5, 0.9]]).ok).toBe(true);
    expect(checkDrawnShape([[0.1, 0.1], [0.9, 0.1]]).ok).toBe(false);
    expect(checkDrawnShape([[0, 0], [1, 1], [1, 0], [0, 1]]).ok).toBe(false); // bow tie
    expect(checkDrawnShape([[0.1, 0.1], [0.9, 0.1], [0.5, 1.4]]).ok).toBe(false);
    expect(checkDrawnShape([[0.1, 0.5], [0.9, 0.5], [0.5, 0.505]]).ok).toBe(false); // sliver
    // Quantizes into a fold-back after scaling/rounding to 1000ths
    expect(
      checkDrawnShape([
        [0.1, 0.1],
        [0.9, 0.1],
        [0.9, 0.9],
        [0.5, 0.10001],
        [0.1, 0.9],
      ]).ok
    ).toBe(false);
  });
});

describe('game config', () => {
  it('keeps valid fields and replaces bad ones', () => {
    const c = sanitizeConfig({
      week: ['halve', 'halve', 'halve', 'halve', 'halve', 'halve', 'halve'],
      grades: [0.2, 0.1, 1, 2, 3], // not increasing
      banner: 'Hello\u0007\u200B\u202E r/test  ',
      titleTemplate: 'no number',
      minKarma: -5,
      weeklyRecap: false,
    });
    expect(c.week[6]).toBe('halve');
    expect(c.grades).toEqual(DEFAULT_CONFIG.grades);
    expect(c.banner).toBe('Hello r/test');
    expect(c.titleTemplate).toBe(DEFAULT_CONFIG.titleTemplate);
    expect(c.minKarma).toBe(DEFAULT_CONFIG.minKarma);
    expect(c.weeklyRecap).toBe(false);
    expect(sanitizeConfig('garbage')).toEqual(DEFAULT_CONFIG);

    // Sparse week arrays must be rejected rather than producing undefined entries
    const sparse = ['halve', 'halve', 'halve', 'halve', 'halve', 'halve'];
    sparse.length = 7;
    expect(sanitizeConfig({ week: sparse }).week).toEqual(DEFAULT_CONFIG.week);
  });

  it('fills in post titles without splitting surrogate pairs', () => {
    expect(titleFor('One Cut #{n}: {rule} ({date})', 16, 'Through the pin')).toBe('One Cut #16: Through the pin (Tue, Dec 8)');
    const title = titleFor('{n} ' + '🎉'.repeat(200), 1, 'Halve');
    expect([...title].length).toBeLessThanOrEqual(300);
    expect(() => encodeURIComponent(title)).not.toThrow();
    const flair = flairFor(5, { champion: false, trophy: null, badge: '🎉'.repeat(40) as never });
    expect(flair).not.toBeNull();
    if (flair) expect(() => encodeURIComponent(flair)).not.toThrow();
  });
});

describe('achievements', () => {
  const base = {
    ruleId: 'halve' as const,
    error: 2,
    streak: 1,
    goodRun: 0,
    rulesPlayed: ['halve' as const],
    percentile: null,
    players: 1,
  };
  it('awards each badge once', () => {
    expect(earnedByCut(base, new Set())).toEqual(['first_cut']);
    expect(earnedByCut(base, new Set(['first_cut']))).toEqual([]);
    expect(earnedByCut({ ...base, error: 0.05 }, new Set(['first_cut']))).toEqual(['flawless']);
    expect(earnedByCut({ ...base, ruleId: 'third', error: 0.2 }, new Set(['first_cut']))).toContain('perfect_third');
    expect(earnedByCut({ ...base, goodRun: 3, error: 0.4 }, new Set(['first_cut']))).toContain('hat_trick');
    expect(earnedByCut({ ...base, streak: 30 }, new Set(['first_cut']))).toEqual(['surgeon', 'laser']);
    expect(earnedByCut({ ...base, players: 9, percentile: 100 }, new Set(['first_cut']))).toEqual([]);
    expect(earnedByCut({ ...base, players: 12, percentile: 91 }, new Set(['first_cut']))).toEqual(['top_ten']);
    const all = ['halve', 'pin', 'third', 'ratio', 'holes', 'quarters', 'slices'] as const;
    expect(earnedByCut({ ...base, rulesPlayed: all }, new Set(['first_cut']))).toEqual(['full_set']);
  });
});

describe('regressions (holes fallback, titleFor tokens, percentile clamp)', () => {
  it('placeHoles fallback produces valid specs on thin polygons and omits impossible slivers', () => {
    const thinStrip: Ring = [
      [0.08, 0.48],
      [0.92, 0.48],
      [0.92, 0.52],
      [0.08, 0.52],
    ];
    const holes = placeHoles(createRng(42), thinStrip);
    expect(holes.length).toBeGreaterThan(0);
    const spec = customSpec(5, 'holes', thinStrip, { title: null, credit: null });
    expect(parseSpec(spec)).not.toBeNull();

    const sliver: Ring = [
      [0.1, 0.495],
      [0.9, 0.495],
      [0.9, 0.505],
      [0.1, 0.505],
    ];
    expect(placeHoles(createRng(42), sliver)).toEqual([]);
  });

  it('titleFor does not re-expand placeholders embedded in substituted values', () => {
    expect(titleFor('One Cut #{n}: {rule} ({date})', 16, '{date} Special')).toBe(
      'One Cut #16: {date} Special (Tue, Dec 8)'
    );
  });

  it('percentileFor clamps outputs to [0, 100]', () => {
    expect(percentileFor(0, 10)).toBe(100);
    expect(percentileFor(-5, 10)).toBe(100);
    expect(percentileFor(15, 10)).toBe(0);
    expect(percentileFor(1, 0)).toBeNull();
  });
});
