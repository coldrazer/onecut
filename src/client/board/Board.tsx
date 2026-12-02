import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { MIN_CUT_LENGTH, lineDirection, type CutLine, type Point } from '../../shared/geometry';
import type { HeatBin } from '../../shared/heat';
import type { Puzzle } from '../../shared/puzzle';
import { feedback } from '../lib/feedback';
import { useI18n } from '../lib/i18nContext';
import { useDisplayPrefs, type BoardPalette } from '../lib/prefs';
import {
  PALETTES,
  alongLine,
  drawCutLine,
  drawGhostCut,
  drawHandle,
  drawHeat,
  drawMat,
  drawPaper,
  drawPieceLabels,
  drawPieces,
  drawPin,
  drawScissors,
  drawSideHints,
  drawTag,
  handlesOf,
  lineLabelPoint,
  piecesFor,
  resetMatCache,
  spreadHandles,
} from './draw';
import { aimThroughPin, degrees, nudgeLine, starterLine, type Nudge } from './lineMath';

export type BoardMode = 'cutting' | 'snipping' | 'revealed' | 'preview';

export type BoardProps = {
  readonly puzzle: Puzzle;
  readonly lines: readonly CutLine[];
  readonly mode: BoardMode;
  /** Index of the line that new drags and the keyboard act on. */
  readonly selected?: number;
  readonly heat?: readonly HeatBin[];
  readonly perfect?: CutLine | null;
  readonly showHeat?: boolean;
  readonly showPerfect?: boolean;
  /** Another player's cut to replay on top of the reveal. */
  readonly ghost?: readonly CutLine[] | null;
  readonly palette?: BoardPalette;
  readonly livePercent?: boolean;
  readonly reducedMotion?: boolean;
  readonly label: string;
  readonly onLinesChange?: ((lines: CutLine[], selected: number) => void) | undefined;
  readonly onSnipDone?: (() => void) | undefined;
  /** Enter pressed with every cut placed. */
  readonly onSubmitKey?: (() => void) | undefined;
};

/** How far apart (board units) the pieces slide once cut. */
const GAP = 0.011;
const SNIP_MS = 1150;
const REVEAL_MS = 650;
const GHOST_MS = 900;
const HANDLE_HIT_PX = 26;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const easeOutBack = (t: number): number => {
  const c = 1.7;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
};
const clampPoint = (p: Point): Point => [Math.min(0.93, Math.max(0.07, p[0])), Math.min(0.93, Math.max(0.07, p[1]))];

const distanceToLinePx = (p: Point, line: CutLine, size: number): number => {
  const dir = lineDirection(line);
  if (!dir) return Infinity;
  return Math.abs(dir.dx * (p[1] - line[1]) - dir.dy * (p[0] - line[0])) * size;
};

/**
 * One drag at a time, tied to the pointer that started it (a second finger is
 * ignored). `latest` holds the lines as of the last move, because a fast flick
 * can lift before React has re-rendered with the moved line.
 */
type Drag = { pointerId: number; latest: readonly CutLine[] } & (
  | { kind: 'handle'; line: number; end: 0 | 1 }
  | { kind: 'aim'; line: number }
  | { kind: 'draw'; line: number; start: Point; before: readonly CutLine[]; moved: boolean }
);

export const Board = (props: BoardProps) => {
  const {
    puzzle,
    lines,
    mode,
    selected = 0,
    onLinesChange,
    heat,
    perfect,
    showHeat,
    showPerfect,
    ghost,
    livePercent,
    reducedMotion,
    onSnipDone,
    onSubmitKey,
  } = props;
  const { t } = useI18n();
  const [displayPrefs] = useDisplayPrefs();
  const palette = props.palette ?? displayPrefs.palette;
  const colors = PALETTES[palette];
  const pin = puzzle.rule.pin ? puzzle.pin : null;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(0);
  const drag = useRef<Drag | null>(null);
  const snipStart = useRef<number | null>(null);
  const revealStart = useRef<number | null>(null);
  const ghostStart = useRef<number | null>(null);
  const snipDone = useRef(false);
  const [announcement, setAnnouncement] = useState('');
  const [fontsReady, setFontsReady] = useState(false);
  const interactive = mode === 'cutting' && Boolean(onLinesChange);

  // Keep the board square and as large as its container allows.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = (): void => {
      const rect = el.getBoundingClientRect();
      setSize(Math.max(120, Math.floor(Math.min(rect.width, rect.height))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pieces = useMemo(
    () =>
      mode === 'snipping' || mode === 'revealed' || (mode === 'cutting' && Boolean(livePercent) && lines.length === puzzle.rule.lines)
        ? piecesFor(puzzle.shape, lines)
        : [],
    [mode, livePercent, puzzle, lines]
  );

  // Restart animations when their mode (or the replayed cut) changes; clear any active drag if interactivity ends.
  useEffect(() => {
    if (!interactive) drag.current = null;
  }, [interactive]);
  useEffect(() => {
    if (mode === 'snipping') {
      snipStart.current = null;
      snipDone.current = false;
    }
    if (mode === 'revealed') revealStart.current = null;
  }, [mode]);
  useEffect(() => {
    ghostStart.current = null;
  }, [ghost]);

  const paint = useCallback(
    (now: number): boolean => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx || size === 0) return false;
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      const px = Math.round(size * dpr);
      if (canvas.width !== px) {
        canvas.width = px;
        canvas.height = px;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      drawMat(ctx, size, dpr, palette);
      const { shape, paper } = puzzle;
      const s = size;
      const title = puzzle.title;

      if (mode === 'cutting' || mode === 'preview') {
        drawPaper(ctx, shape, paper, s, 1, palette);
        if (mode === 'cutting' && lines.length) drawSideHints(ctx, shape, lines, s);
        lines.forEach((line, i) => {
          const active = lines.length > 1 && i === selected && mode === 'cutting';
          drawCutLine(ctx, line, s, { dashed: mode === 'cutting', color: active ? colors.accent : colors.cream });
        });
        if (mode === 'cutting' && livePercent && lines.length === puzzle.rule.lines) {
          drawPieceLabels(ctx, pieces, s, 0, palette);
        }
        if (pin) drawPin(ctx, pin, s, palette);
        if (interactive) {
          lines.forEach((line, i) => {
            for (const h of handlesOf(line)) drawHandle(ctx, h, s, lines.length > 1 && i === selected, palette);
          });
        }
        if (title) drawTag(ctx, s / 2, 18, title, { palette });
        return false;
      }

      // Snipping and revealed: the paper is cut into pieces that slide apart.
      let snipT = 1;
      if (mode === 'snipping') {
        if (snipStart.current === null) snipStart.current = now;
        snipT = reducedMotion ? 1 : clamp01((now - snipStart.current) / SNIP_MS);
      }
      const cutT = clamp01(snipT / 0.62);
      const openT = reducedMotion ? 1 : easeOutBack(clamp01((snipT - 0.6) / 0.4));
      const gap = GAP * (mode === 'revealed' ? 1 : openT);
      if (gap <= 0.0001) drawPaper(ctx, shape, paper, s, 1, palette);
      else drawPieces(ctx, shape, pieces, paper, s, gap, palette);

      let revealT = 0;
      if (mode === 'revealed') {
        if (revealStart.current === null) revealStart.current = now;
        revealT = reducedMotion ? 1 : clamp01((now - revealStart.current) / REVEAL_MS);
        if (showHeat && heat?.length) {
          ctx.globalAlpha = revealT;
          drawHeat(ctx, shape, heat, s, gap > 0.0001 ? pieces : undefined, gap, palette);
          ctx.globalAlpha = 1;
        }
      }
      // Once the pieces are apart, the gap shows the cut; keep the line as a faint guide.
      ctx.globalAlpha = mode === 'revealed' ? 0.45 : 1 - 0.55 * openT;
      for (const line of lines) {
        drawCutLine(ctx, line, s, { dashed: false, color: colors.cream, progress: mode === 'revealed' ? 1 : cutT });
      }
      ctx.globalAlpha = 1;
      if (pin) drawPin(ctx, pin, s, palette);
      if (mode === 'revealed' && showPerfect && perfect) {
        ctx.globalAlpha = revealT;
        drawCutLine(ctx, perfect, s, { dashed: true, color: colors.accent });
        const at = lineLabelPoint(perfect);
        if (at) drawTag(ctx, at[0] * s, at[1] * s, t('crowd.perfect'), { emphasis: true, palette });
        ctx.globalAlpha = 1;
      }
      let ghostT = 1;
      if (mode === 'revealed' && ghost?.length) {
        if (ghostStart.current === null) ghostStart.current = now;
        ghostT = reducedMotion ? 1 : clamp01((now - ghostStart.current) / GHOST_MS);
        for (const line of ghost) drawGhostCut(ctx, line, s, ghostT, palette);
      }
      if (mode === 'snipping' && cutT < 1) {
        for (const line of lines) {
          const pos = alongLine(line, cutT);
          if (pos)
            drawScissors(ctx, pos.x * s, pos.y * s, pos.angle, 0.5 + 0.5 * Math.sin(now / 45), Math.max(18, s * 0.06), palette);
        }
      }
      if (mode === 'revealed') {
        ctx.globalAlpha = revealT;
        drawPieceLabels(ctx, pieces, s, gap, palette);
        ctx.globalAlpha = 1;
      }
      if (mode === 'snipping' && snipT >= 1 && !snipDone.current) {
        snipDone.current = true;
        onSnipDone?.();
      }
      return (mode === 'snipping' && snipT < 1) || (mode === 'revealed' && (revealT < 1 || ghostT < 1));
    },
    [
      size,
      puzzle,
      pin,
      mode,
      lines,
      selected,
      interactive,
      pieces,
      heat,
      perfect,
      showHeat,
      showPerfect,
      ghost,
      palette,
      colors,
      livePercent,
      reducedMotion,
      onSnipDone,
      t,
    ]
  );

  // Draw on every change; keep animating while an animation is running.
  useEffect(() => {
    let frame = 0;
    const tick = (now: number): void => {
      if (paint(now)) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [paint]);

  // Fonts load after the first paint: explicitly load DM Mono 500, drop the fallback mat cache, and repaint once.
  useEffect(() => {
    let alive = true;
    const ready = Promise.all([
      document.fonts?.load('500 12px "DM Mono"').catch(() => undefined),
      document.fonts?.ready,
    ]);
    void ready.then(() => {
      if (!alive) return;
      resetMatCache();
      setFontsReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  const paintRef = useRef(paint);
  useEffect(() => {
    paintRef.current = paint;
  }, [paint]);
  // Only when the fonts arrive, not on every change (the effect above already paints those).
  useEffect(() => {
    if (!fontsReady) return;
    const frame = requestAnimationFrame((t) => paintRef.current(t));
    return () => cancelAnimationFrame(frame);
  }, [fontsReady]);

  const announce = useCallback(
    (next: readonly CutLine[]) => {
      if (!next.length) {
        setAnnouncement(t('action.clear'));
        return;
      }
      setAnnouncement(next.map((l, i) => `${t('nudge.line', { n: i + 1 })}: ${degrees(l)}°`).join(' '));
    },
    [t]
  );

  const change = useCallback(
    (next: CutLine[], nextSelected: number) => {
      onLinesChange?.(next, nextSelected);
    },
    [onLinesChange]
  );

  const toBoard = (e: PointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height];
  };

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>): void => {
    if (!interactive || size === 0 || drag.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = toBoard(e);
    const pointerId = e.pointerId;
    e.currentTarget.setPointerCapture(pointerId);
    e.preventDefault();
    if (pin) {
      // Through the pin: any drag swings the one cut around the pin.
      const next = aimThroughPin(pin, clampPoint(p), lines[0]);
      drag.current = { kind: 'aim', line: 0, pointerId, latest: next ? [next] : lines };
      if (next) change([next], 0);
      feedback.tick();
      return;
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const [a, b] = handlesOf(line);
      const da = Math.hypot(a[0] - p[0], a[1] - p[1]) * size;
      const db = Math.hypot(b[0] - p[0], b[1] - p[1]) * size;
      if (Math.min(da, db) <= HANDLE_HIT_PX) {
        drag.current = { kind: 'handle', line: i, end: da <= db ? 0 : 1, pointerId, latest: lines };
        if (i !== selected) change([...lines], i);
        feedback.tick();
        return;
      }
    }
    const index = lines.length < puzzle.rule.lines ? lines.length : selected;
    drag.current = { kind: 'draw', line: index, start: clampPoint(p), before: lines, moved: false, pointerId, latest: lines };
  };

  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>): void => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const p = clampPoint(toBoard(e));
    if (d.kind === 'aim') {
      if (!pin) return;
      const next = aimThroughPin(pin, p, d.latest[0]);
      if (!next) return;
      d.latest = [next];
      change([next], 0);
      return;
    }
    if (d.kind === 'handle') {
      const line = d.latest[d.line];
      if (!line) return;
      const next: CutLine = d.end === 0 ? [p[0], p[1], line[2], line[3]] : [line[0], line[1], p[0], p[1]];
      if (Math.hypot(next[2] - next[0], next[3] - next[1]) < MIN_CUT_LENGTH * 2) return;
      const all = [...d.latest];
      all[d.line] = next;
      d.latest = all;
      change(all, d.line);
      return;
    }
    const dist = Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) * size;
    if (!d.moved && dist < 10) return;
    d.moved = true;
    const all = [...d.before];
    all[d.line] = [d.start[0], d.start[1], p[0], p[1]];
    d.latest = all;
    change(all, d.line);
  };

  const onPointerUp = (e: PointerEvent<HTMLCanvasElement>): void => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.kind === 'handle' || d.kind === 'aim') {
      announce(d.latest);
      return;
    }
    // Where the finger lifted counts too: a fast flick can lift before any move was rendered.
    if (d.moved || Math.hypot(toBoard(e)[0] - d.start[0], toBoard(e)[1] - d.start[1]) * size >= 10) {
      const end = clampPoint(toBoard(e));
      const all = [...d.before];
      all[d.line] = [d.start[0], d.start[1], end[0], end[1]];
      d.latest = all;
      d.moved = true;
    }
    const lines = d.latest;
    const line = lines[d.line];
    const tooShort = !line || Math.hypot(line[2] - line[0], line[3] - line[1]) < 0.06;
    if (!d.moved || tooShort) {
      // A tap: select the nearest line if there is one under the finger.
      const p = toBoard(e);
      let nearest = -1;
      let best = 18;
      d.before.forEach((l, i) => {
        const dist = distanceToLinePx(p, l, size);
        if (dist < best) {
          best = dist;
          nearest = i;
        }
      });
      change([...d.before], nearest >= 0 ? nearest : Math.min(selected, Math.max(0, d.before.length - 1)));
      return;
    }
    const all = [...lines];
    all[d.line] = spreadHandles(line);
    change(all, d.line);
    announce(all);
  };

  const onPointerCancel = (e: PointerEvent<HTMLCanvasElement>): void => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.kind === 'draw' && d.moved) {
      change([...d.before], Math.min(selected, Math.max(0, d.before.length - 1)));
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (!interactive || e.ctrlKey || e.metaKey || e.altKey) return;
    const current = lines[selected];
    const fine = !e.shiftKey;
    const update = (line: CutLine): void => {
      const all = [...lines];
      all[selected] = line;
      change(all, selected);
      announce(all);
    };
    const addLine = (): void => {
      if (lines.length >= puzzle.rule.lines) return;
      const all = [...lines, starterLine(lines.length, pin)];
      change(all, all.length - 1);
      announce(all);
    };
    const keyNudge: Partial<Record<string, Nudge>> = {
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ArrowUp: 'up',
      ArrowDown: 'down',
      '[': 'ccw',
      ',': 'ccw',
      ']': 'cw',
      '.': 'cw',
    };
    const nudge = keyNudge[e.key];
    let handled = true;
    if (nudge) {
      if (current) update(nudgeLine(current, nudge, fine, pin));
      else addLine();
    } else {
      switch (e.key) {
        case '1':
        case '2': {
          const i = Number(e.key) - 1;
          if (i < lines.length) change([...lines], i);
          break;
        }
        case ' ':
        case 'n':
          addLine();
          break;
        case 'Enter':
          if (lines.length < puzzle.rule.lines) addLine();
          else onSubmitKey?.();
          break;
        case 'Escape':
          if (lines.length > 0) {
            change([], 0);
            announce([]);
            e.stopPropagation();
          } else {
            handled = false;
          }
          break;
        default:
          handled = false;
      }
    }
    if (handled) e.preventDefault();
  };

  return (
    <div
      ref={wrapRef}
      className="board"
      tabIndex={interactive ? 0 : -1}
      role={interactive ? 'application' : 'img'}
      aria-label={props.label}
      aria-roledescription={interactive ? 'cutting board' : undefined}
      onKeyDown={onKeyDown}
    >
      <canvas
        ref={canvasRef}
        className={interactive ? 'board-canvas is-live' : 'board-canvas'}
        style={{ width: size, height: size }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}
        aria-hidden="true"
      />
      {interactive && (
        <div className="sr-only" aria-live="polite">
          {announcement}
        </div>
      )}
    </div>
  );
};
