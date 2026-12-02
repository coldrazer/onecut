/**
 * Simulates a day of players against the real game logic and an in-memory
 * Redis, then prints how hard the puzzle was and checks the bookkeeping.
 * Nothing touches Reddit.
 *
 *   npm run simulate                         # today's puzzle, 300 players
 *   npm run simulate -- --day 12 --players 2000
 *   npm run simulate -- --skill 0.01         # steadier hands (default 0.03)
 *
 * Writes previews/heat-<day>.svg: the crowd heatmap as players would see it.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dayNumberAt, dayStartMs, shortDate } from '../src/shared/day';
import { MIN_CUT_LENGTH, clipLineToBox, type CutLine, type Ring } from '../src/shared/geometry';
import { lineForBin } from '../src/shared/heat';
import { COORD_MAX, COORD_MIN, MAX_SPEC_DAY, puzzleForDay, sampleCut } from '../src/shared/puzzle';
import { gradeFor } from '../src/shared/rules';
import { createGame, keys } from '../src/server/core/game';
import { createMemoryRedis } from '../src/server/core/memoryRedis';

type Options = { day: number; players: number; skill: number; out: string };

const parseArgs = (argv: readonly string[]): Options => {
  const opts: Options = { day: Math.max(1, dayNumberAt(Date.now())), players: 300, skill: 0.03, out: 'previews' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = argv[i + 1];
    switch (arg) {
      case '--day':
        if (!value || value.startsWith('--')) throw new Error('--day requires a value');
        opts.day = Number(value);
        i++;
        break;
      case '--players':
        if (!value || value.startsWith('--')) throw new Error('--players requires a value');
        opts.players = Number(value);
        i++;
        break;
      case '--skill':
        if (!value || value.startsWith('--')) throw new Error('--skill requires a value');
        opts.skill = Number(value);
        i++;
        break;
      case '--out':
        if (!value || value.startsWith('--')) throw new Error('--out requires a directory');
        opts.out = value;
        i++;
        break;
      case '--help':
        console.log('Usage: npm run simulate -- [--day <n>] [--players <n>] [--skill <0.001–0.2>] [--out <dir>]');
        return process.exit(0);
      default:
        throw new Error(`Unknown flag: ${arg}`);
    }
  }
  if (!Number.isInteger(opts.day) || opts.day < 1 || opts.day > MAX_SPEC_DAY) {
    throw new Error(`--day must be a puzzle number 1–${MAX_SPEC_DAY}`);
  }
  if (!Number.isInteger(opts.players) || opts.players < 1 || opts.players > 100_000) {
    throw new Error('--players must be 1–100000');
  }
  if (!(opts.skill > 0 && opts.skill < 1)) throw new Error('--skill must be between 0 and 1');
  return opts;
};

/** Deterministic noise so runs are repeatable. */
let seed = 12345;
const rand = (): number => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const wobble = (): number => (rand() + rand() + rand() - 1.5) / 1.5;

const percentile = (sorted: readonly number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;

const main = async (): Promise<void> => {
  const opts = parseArgs(process.argv.slice(2));
  const puzzle = puzzleForDay(opts.day);
  // Play "at noon" on the puzzle's own day so it's open.
  const now = dayStartMs(opts.day) + 12 * 3_600_000;
  const redis = createMemoryRedis(() => now);
  const game = createGame({ redis, now: () => now, log: () => undefined });

  const clampCoord = (v: number): number => Math.min(COORD_MAX, Math.max(COORD_MIN, v));
  const shaky = (line: CutLine, amount: number): CutLine => {
    const dx = wobble() * amount;
    const dy = wobble() * amount;
    const next: CutLine = [
      clampCoord(line[0] + dx),
      clampCoord(line[1] + dy),
      clampCoord(line[2] + dx + wobble() * amount),
      clampCoord(line[3] + dy + wobble() * amount),
    ];
    if (Math.hypot(next[2] - next[0], next[3] - next[1]) >= MIN_CUT_LENGTH) return next;
    return [clampCoord(line[0]), clampCoord(line[1]), clampCoord(line[2]), clampCoord(line[3])];
  };

  const started = Date.now();
  for (let i = 0; i < opts.players; i++) {
    const hand = opts.skill * (0.2 + 1.6 * rand() ** 2);
    const angle = rand() * Math.PI;
    const aim = sampleCut(puzzle, angle, rand() < 0.5, wobble() * hand * 3);
    // The pin holds a cut in place (its error is the turn above); other cuts slide with the hand.
    const lines = puzzle.rule.pin ? aim : aim.map((l) => shaky(l, hand));
    // Each simulated player opened the puzzle a minute earlier, like a real one.
    await redis.hSet(keys.seen(opts.day), { [`t2_sim${i}`]: String(now - 60_000) });
    const res = await game.submitCut({
      day: opts.day,
      player: { userId: `t2_sim${i}`, username: `sim${i}`, snoovatar: null },
      lines,
      subredditName: 'Simulation',
    });
    if (!res.ok) throw new Error(`Player ${i} was rejected: ${res.message}`);
  }
  const elapsed = Date.now() - started;

  const scores = await redis.zRange(keys.scores(opts.day), 0, -1, { by: 'rank' });
  const errors = scores.map((s) => s.score);
  const heat = await redis.hGetAll(keys.heat(opts.day));
  const heatTotal = Object.values(heat).reduce((sum, v) => sum + Number(v), 0);
  const state = await game.getState({ day: opts.day, player: null, subredditName: 'Simulation' });

  const grades = new Map<string, number>();
  for (const e of errors) grades.set(gradeFor(e).label, (grades.get(gradeFor(e).label) ?? 0) + 1);

  console.log(`One Cut #${opts.day} · ${shortDate(opts.day)} · ${puzzle.rule.title} · ${puzzle.family}`);
  console.log(`${opts.players} simulated players in ${elapsed} ms (${(elapsed / opts.players).toFixed(2)} ms each)\n`);
  console.log(`Best cut      ${errors[0]?.toFixed(2)} off`);
  console.log(`Median cut    ${percentile(errors, 0.5).toFixed(2)} off`);
  console.log(`90th pct      ${percentile(errors, 0.9).toFixed(2)} off`);
  console.log('\nGrades:');
  for (const [label, n] of [...grades.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${label.padEnd(14)} ${String(n).padStart(6)}  ${'█'.repeat(Math.round((40 * n) / opts.players))}`);
  }

  // Bookkeeping checks: every player counted once, every cut in the heatmap.
  const problems: string[] = [];
  if (scores.length !== opts.players) problems.push(`scores has ${scores.length} players, expected ${opts.players}`);
  if (heatTotal !== opts.players * puzzle.rule.lines) {
    problems.push(`heatmap holds ${heatTotal} cuts, expected ${opts.players * puzzle.rule.lines}`);
  }
  if (state.players !== opts.players) problems.push(`state reports ${state.players} players`);
  console.log(problems.length ? `\nPROBLEMS:\n  ${problems.join('\n  ')}` : '\nChecks passed: counts, ranks and heatmap agree.');

  // Heatmap picture.
  const S = 480;
  const path = (ring: Ring): string =>
    ring.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * S).toFixed(1)} ${(y * S).toFixed(1)}`).join(' ') + 'Z';
  const max = Math.max(1, ...Object.values(heat).map(Number));
  const strokes = Object.entries(heat)
    .map(([key, n]) => {
      const [t, r] = key.split('.').map(Number);
      const seg = clipLineToBox(lineForBin(t ?? 0, r ?? 0), 0, 0, 1, 1);
      if (!seg) return '';
      const w = Number(n) / max;
      return `<path d="M${seg[0] * S} ${seg[1] * S}L${seg[2] * S} ${seg[3] * S}" stroke="#14110d" stroke-opacity="${(0.08 + 0.6 * w ** 0.7).toFixed(3)}" stroke-width="${(0.8 + 2.2 * w).toFixed(2)}"/>`;
    })
    .join('');
  const shapeD = [path(puzzle.shape.outer), ...puzzle.shape.holes.map(path)].join(' ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}">
<rect width="${S}" height="${S}" fill="#1f5a43"/>
<path d="${shapeD}" fill="${puzzle.paper.fill}" fill-rule="evenodd"/>
<clipPath id="paper"><path d="${shapeD}" clip-rule="evenodd"/></clipPath>
<g clip-path="url(#paper)">${strokes}</g></svg>`;
  mkdirSync(opts.out, { recursive: true });
  const file = join(opts.out, `heat-${opts.day}.svg`);
  writeFileSync(file, svg);
  console.log(`\nHeatmap written to ${file}`);
  if (problems.length) process.exit(1);
};

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
