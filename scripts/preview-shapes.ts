/**
 * Renders upcoming One Cut puzzles to SVG so you can eyeball them offline.
 *
 *   npm run shapes                      # 14 days starting today
 *   npm run shapes -- --from 20 --days 30
 *   npm run shapes -- --perfect         # also draw the ideal cut at a few angles
 *   npm run shapes -- --holidays        # every holiday shape in the next 400 days
 *
 * Writes previews/day-<n>.svg and previews/index.html (a contact sheet).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dayNumberAt, shortDate } from '../src/shared/day';
import { clipLineToBox, shapeArea, type Ring } from '../src/shared/geometry';
import { MAX_SPEC_DAY, perfectLineFor, puzzleForDay, sampleCut, type Puzzle } from '../src/shared/puzzle';

type Options = { from: number; days: number; perfect: boolean; holidays: boolean; out: string };

const parseArgs = (argv: readonly string[]): Options => {
  const opts: Options = {
    from: Math.max(1, dayNumberAt(Date.now())),
    days: 14,
    perfect: false,
    holidays: false,
    out: 'previews',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (arg === '--from') {
      if (!value || value.startsWith('--')) throw new Error('--from requires a value');
      opts.from = Number(argv[++i]);
    } else if (arg === '--days') {
      if (!value || value.startsWith('--')) throw new Error('--days requires a value');
      opts.days = Number(argv[++i]);
    } else if (arg === '--out') {
      if (!value || value.startsWith('--')) throw new Error('--out requires a directory');
      opts.out = value;
      i++;
    } else if (arg === '--perfect') opts.perfect = true;
    else if (arg === '--holidays') opts.holidays = true;
    else if (arg === '--help') {
      console.log('Usage: npm run shapes -- [--from <day>] [--days <n>] [--perfect] [--holidays] [--out <dir>]');
      process.exit(0);
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }
  if (!Number.isInteger(opts.from) || opts.from < 1 || opts.from > MAX_SPEC_DAY) {
    throw new Error(`--from must be a puzzle number 1–${MAX_SPEC_DAY}`);
  }
  if (!Number.isInteger(opts.days) || opts.days < 1 || opts.days > 400) throw new Error('--days must be 1–400');
  return opts;
};

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const S = 400;
const ringPath = (ring: Ring): string =>
  ring.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * S).toFixed(1)} ${(y * S).toFixed(1)}`).join(' ') + ' Z';

const svgFor = (puzzle: Puzzle, perfect: boolean): string => {
  const d = [ringPath(puzzle.shape.outer), ...puzzle.shape.holes.map(ringPath)].join(' ');
  const grid = Array.from({ length: 9 }, (_, i) => (i + 1) * (S / 10))
    .map((v) => `<path d="M${v} 0V${S}M0 ${v}H${S}" stroke="#3d7b5f" stroke-width="1"/>`)
    .join('');
  let guides = '';
  if (perfect) {
    for (const angle of [0.3, 1.2, 2.2]) {
      const line = perfectLineFor(puzzle, sampleCut(puzzle, angle, false, 0));
      const seg = line ? clipLineToBox(line, 0, 0, 1, 1) : null;
      if (seg) {
        guides += `<path d="M${seg[0] * S} ${seg[1] * S}L${seg[2] * S} ${seg[3] * S}" stroke="#fff" stroke-dasharray="6 5" stroke-width="2"/>`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${S}" height="${S}">
<rect width="${S}" height="${S}" fill="#1f5a43"/>${grid}
<path d="${d}" fill="${escapeHtml(puzzle.paper.fill)}" stroke="${escapeHtml(puzzle.paper.edge)}" stroke-width="2" fill-rule="evenodd"/>${guides}
${puzzle.pin ? `<circle cx="${puzzle.pin[0] * S}" cy="${puzzle.pin[1] * S}" r="7" fill="#ff6a3d" stroke="#1b1a17" stroke-width="2"/>` : ''}
</svg>`;
};

const main = (): void => {
  const opts = parseArgs(process.argv.slice(2));
  mkdirSync(opts.out, { recursive: true });
  const cards: string[] = [];
  const days = opts.holidays
    ? Array.from({ length: 400 }, (_, i) => opts.from + i).filter((d) => puzzleForDay(d).family === 'holiday')
    : Array.from({ length: opts.days }, (_, i) => opts.from + i);
  for (const day of days) {
    const puzzle = puzzleForDay(day);
    const svg = svgFor(puzzle, opts.perfect);
    writeFileSync(join(opts.out, `day-${day}.svg`), svg);
    const area = (shapeArea(puzzle.shape) * 100).toFixed(1);
    console.log(
      `#${String(day).padEnd(4)} ${shortDate(day).padEnd(12)} ${puzzle.rule.title.padEnd(16)} ${(puzzle.title ?? puzzle.family).padEnd(18)} ${puzzle.paper.name.padEnd(10)} ${area}% of board`
    );
    cards.push(
      `<figure>${svg}<figcaption><b>#${day}</b> ${escapeHtml(shortDate(day))} · ${escapeHtml(puzzle.rule.title)} · ${escapeHtml(puzzle.title ?? puzzle.family)}</figcaption></figure>`
    );
  }
  writeFileSync(
    join(opts.out, 'index.html'),
    `<!doctype html><meta charset="utf-8"><title>One Cut previews</title>
<style>body{font:14px system-ui;background:#10231b;color:#e8efe9;margin:24px}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}figure{margin:0}svg{width:100%;height:auto;border-radius:8px}figcaption{margin-top:6px}</style>
<h1>One Cut previews</h1><main>${cards.join('')}</main>`
  );
  console.log(`\nWrote ${days.length} previews to ${opts.out}/ (open ${opts.out}/index.html)`);
};

main();
