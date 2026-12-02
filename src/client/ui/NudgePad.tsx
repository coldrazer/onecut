import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CutLine, Point } from '../../shared/geometry';
import { nudgeLine, starterLine, type Nudge } from '../board/lineMath';
import { feedback } from '../lib/feedback';
import { useI18n } from '../lib/i18nContext';
import { useDisplayPrefs } from '../lib/prefs';
import { ArrowIcon, RotateIcon } from './bits';

type Props = {
  readonly lines: readonly CutLine[];
  readonly selected: number;
  readonly needed: number;
  readonly pin: Point | null;
  readonly disabled: boolean;
  readonly onChange: (lines: CutLine[], selected: number) => void;
};

/**
 * Buttons for exact adjustments, for players whose fingers cover the paper.
 * Holding a button repeats it. With a pin, only the rotate buttons show.
 */
export const NudgePad = ({ lines, selected, needed, pin, disabled, onChange }: Props) => {
  const i18n = useI18n();
  const { t } = i18n;
  const [prefs] = useDisplayPrefs();
  const [fine, setFine] = useState(true);
  const repeat = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerHandled = useRef(false);
  const latest = useRef({ lines, selected });
  useEffect(() => {
    latest.current = { lines, selected };
  }, [lines, selected]);

  const stop = (): void => {
    if (repeat.current) clearTimeout(repeat.current);
    repeat.current = null;
  };
  useEffect(() => stop, []);
  useEffect(() => {
    if (disabled) stop();
  }, [disabled]);

  const apply = (n: Nudge): void => {
    if (disabled) return;
    const { lines: ls, selected: sel } = latest.current;
    const current = ls[sel];
    if (!current) {
      const all = [...ls, starterLine(ls.length, pin)];
      const nextSel = all.length - 1;
      latest.current = { lines: all, selected: nextSel };
      onChange(all, nextSel);
      return;
    }
    const all = [...ls];
    all[sel] = nudgeLine(current, n, fine, pin);
    latest.current = { lines: all, selected: sel };
    onChange(all, sel);
  };

  const start = (n: Nudge): void => {
    stop();
    apply(n);
    feedback.tick();
    let delay = 320;
    const loop = (): void => {
      apply(n);
      delay = Math.max(40, delay * 0.8);
      repeat.current = setTimeout(loop, delay);
    };
    repeat.current = setTimeout(loop, delay);
  };

  const button = (n: Nudge, label: string, icon: ReactNode) => (
    <button
      type="button"
      className={`nudge nudge-${n}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        pointerHandled.current = true;
        start(n);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onClick={() => {
        if (pointerHandled.current) {
          pointerHandled.current = false;
          return;
        }
        apply(n);
        feedback.tick();
      }}
    >
      {icon}
    </button>
  );

  const activeLine = lines[selected];
  const hud =
    prefs.precisionHud && activeLine
      ? (() => {
          const raw =
            (((Math.atan2(-(activeLine[3] - activeLine[1]), activeLine[2] - activeLine[0]) * 180) / Math.PI + 180) % 180);
          const rounded = Math.round(raw * 10) / 10;
          const deg = rounded >= 180 ? 0 : rounded;
          const angleLabel = t('hud.angle', { deg: i18n.number(deg, 1) });
          if (pin) return angleLabel;
          const mx = Math.round(((activeLine[0] + activeLine[2]) / 2) * 100);
          const my = Math.round(((activeLine[1] + activeLine[3]) / 2) * 100);
          return `${angleLabel} · ${mx}, ${my}`;
        })()
      : null;

  return (
    <div className="nudgepad" role="group" aria-label={t('nudge.title')}>
      {hud && (
        <div className="precision-hud-row">
          <p className="precision-hud" aria-live="off">
            {hud}
          </p>
        </div>
      )}
      {needed > 1 && (
        <div className="nudge-lines" role="radiogroup" aria-label={t('nudge.title')}>
          {Array.from({ length: needed }, (_, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={selected === i}
              className="toggle"
              disabled={disabled || i > lines.length}
              onClick={() => onChange([...lines], Math.min(i, lines.length))}
            >
              {t('nudge.line', { n: i + 1 })}
            </button>
          ))}
        </div>
      )}
      <div className={`nudge-grid${pin ? ' is-pin' : ''}`}>
        {button('ccw', t('nudge.ccw'), <RotateIcon dir="ccw" />)}
        {!pin && button('up', t('nudge.up'), <ArrowIcon dir="up" />)}
        {button('cw', t('nudge.cw'), <RotateIcon dir="cw" />)}
        {!pin && button('left', t('nudge.left'), <ArrowIcon dir="left" />)}
        {!pin && button('down', t('nudge.down'), <ArrowIcon dir="down" />)}
        {!pin && button('right', t('nudge.right'), <ArrowIcon dir="right" />)}
      </div>
      <button
        type="button"
        className="toggle nudge-fine"
        aria-pressed={fine}
        disabled={disabled}
        onClick={() => setFine((v) => !v)}
      >
        {t('nudge.fine')}
      </button>
    </div>
  );
};
