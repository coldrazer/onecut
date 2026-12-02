import type { CutLine } from '../../shared/geometry';
import type { Puzzle } from '../../shared/puzzle';
import { PALETTES, drawCutLine, drawMat, drawPaper, drawPieceLabels, drawPieces, drawPin, piecesFor } from '../board/draw';
import type { BoardPalette } from './prefs';

export type ShareCardInput = {
  readonly day: number;
  readonly dateLabel: string;
  readonly ruleTitle: string;
  readonly gradeLabel: string;
  readonly stars: number;
  readonly errorText: string;
  readonly percentileText: string | null;
  readonly streak: number;
  readonly subredditName: string;
  readonly puzzle: Puzzle;
  readonly lines: readonly CutLine[];
  readonly spoilerFree: boolean;
  readonly palette: BoardPalette;
};

const W = 960;
const H = 1160;
const BOARD_S = 680;
const BOARD_LOGICAL = BOARD_S / 2;
const BOARD_X = (W - BOARD_S) / 2;
const BOARD_Y = 205;
const UI_FONT = '"Bricolage Grotesque", system-ui, sans-serif';
const MONO_FONT = '"DM Mono", ui-monospace, monospace';

export const renderShareCard = (input: ShareCardInput): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const colors = PALETTES[input.palette];
  ctx.fillStyle = colors.matEdge;
  ctx.fillRect(0, 0, W, H);

  // Cream index card frame
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(40, 40, W - 80, H - 80, 32);
  ctx.fillStyle = '#f5f0e1';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 30;
  ctx.fill();
  ctx.restore();

  // Header
  ctx.fillStyle = '#1b1a17';
  ctx.font = `800 44px ${UI_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('ONE CUT', 88, 86);

  ctx.fillStyle = '#5a554c';
  ctx.font = `600 26px ${MONO_FONT}`;
  ctx.fillText(`#${input.day} · ${input.dateLabel}`, 88, 144, W - 176);

  // Rule pill on the right
  ctx.font = `700 24px ${UI_FONT}`;
  const pillW = Math.min(340, ctx.measureText(input.ruleTitle).width + 44);
  ctx.beginPath();
  ctx.roundRect(W - 88 - pillW, 92, pillW, 52, 26);
  ctx.fillStyle = colors.accent;
  ctx.fill();
  ctx.fillStyle = '#1b1a17';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(input.ruleTitle, W - 88 - pillW / 2, 118, pillW - 24);

  // Board rendered at 2x logical resolution so labels, cuts, and pins match in-game proportions
  ctx.save();
  ctx.translate(BOARD_X, BOARD_Y);
  ctx.scale(2, 2);
  drawMat(ctx, BOARD_LOGICAL, 2, input.palette);
  if (input.spoilerFree) {
    drawPaper(ctx, input.puzzle.shape, input.puzzle.paper, BOARD_LOGICAL, 1, input.palette);
    if (input.puzzle.rule.pin && input.puzzle.pin) drawPin(ctx, input.puzzle.pin, BOARD_LOGICAL, input.palette);
  } else {
    const pieces = piecesFor(input.puzzle.shape, input.lines);
    drawPieces(ctx, input.puzzle.shape, pieces, input.puzzle.paper, BOARD_LOGICAL, 0.011, input.palette);
    for (const line of input.lines) {
      drawCutLine(ctx, line, BOARD_LOGICAL, { dashed: false, color: colors.cream, progress: 1 });
    }
    if (input.puzzle.rule.pin && input.puzzle.pin) drawPin(ctx, input.puzzle.pin, BOARD_LOGICAL, input.palette);
    drawPieceLabels(ctx, pieces, BOARD_LOGICAL, 0.011, input.palette);
  }
  ctx.restore();

  // Score & grade meter
  const statsY = BOARD_Y + BOARD_S + 42;
  const pipSize = 36;
  const pipGap = 10;
  const meterX = W - 88 - (5 * pipSize + 4 * pipGap);
  const textMaxW = meterX - 88 - 20;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#1b1a17';
  ctx.font = `800 50px ${UI_FONT}`;
  ctx.fillText(input.errorText, 88, statsY, textMaxW);

  ctx.fillStyle = '#5a554c';
  ctx.font = `700 32px ${UI_FONT}`;
  ctx.fillText(input.gradeLabel, 88, statsY + 62, textMaxW);

  // 5-block star meter on the right
  const onColor = input.palette === 'classic' ? '#2e8b57' : colors.accent;
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.roundRect(meterX + i * (pipSize + pipGap), statsY + 12, pipSize, pipSize, 8);
    ctx.fillStyle = i < input.stars ? onColor : '#d8d0be';
    ctx.fill();
  }

  // Footer
  const meta: string[] = [];
  if (input.percentileText) meta.push(input.percentileText);
  if (input.streak > 0) meta.push(`🔥 ${input.streak}`);
  meta.push(`r/${input.subredditName}`);
  ctx.fillStyle = '#5a554c';
  ctx.font = `600 24px ${MONO_FONT}`;
  ctx.fillText(meta.join(' · '), 88, H - 110, W - 176);

  return canvas;
};

export const exportShareCard = async (input: ShareCardInput): Promise<'copied' | 'downloaded' | 'failed'> => {
  try {
    await document.fonts?.ready.catch(() => undefined);
    const canvas = renderShareCard(input);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return 'failed';

    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard && 'write' in navigator.clipboard) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        return 'copied';
      } catch {
        // Fall back to file download when clipboard image write is blocked.
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `one-cut-${input.day}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return 'downloaded';
  } catch {
    return 'failed';
  }
};
