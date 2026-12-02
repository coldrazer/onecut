import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CutLine } from '../../shared/geometry';
import { puzzleFromSpec, scoreCut } from '../../shared/puzzle';
import { gradeFor } from '../../shared/rules';
import { Board } from '../board/Board';
import { feedback } from '../lib/feedback';
import { prefersReducedMotion } from '../lib/format';
import { useI18n } from '../lib/i18nContext';
import { markTutorialDone } from '../lib/prefs';
import { NudgePad } from './NudgePad';
import { Meter } from './bits';

const PRACTICE_PUZZLE = puzzleFromSpec({
  day: 1,
  ruleId: 'halve',
  family: 'blocks',
  title: null,
  credit: null,
  paperIndex: 0,
  pin: null,
  shape: {
    outer: [
      [0.18, 0.18],
      [0.82, 0.18],
      [0.82, 0.82],
      [0.18, 0.82],
    ],
    holes: [],
  },
});

type Props = {
  readonly open: boolean;
  readonly onClose: () => void;
};

/** 10-second interactive warm-up on a throwaway square so first-time players learn before risking today's cut. */
export const TutorialModal = ({ open, onClose }: Props) => {
  const i18n = useI18n();
  const { t } = i18n;
  const [reducedMotion] = useState(() => prefersReducedMotion());
  const [lines, setLines] = useState<CutLine[]>([[0.18, 0.44, 0.82, 0.56]]);
  const [selected, setSelected] = useState(0);
  const [mode, setMode] = useState<'cutting' | 'snipping' | 'revealed'>('cutting');
  const closeRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const finish = useCallback(() => {
    markTutorialDone();
    onCloseRef.current();
  }, []);

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        finish();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusable = [...(sheetRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const inside = sheetRef.current?.contains(document.activeElement) ?? false;
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (before?.isConnected) before.focus();
    };
  }, [open, finish]);

  const previewScore = useMemo(() => (lines.length === 1 ? scoreCut(PRACTICE_PUZZLE, lines) : null), [lines]);

  if (!open) return null;

  const grade = previewScore ? gradeFor(previewScore.error) : null;

  const tryCut = (): void => {
    if (lines.length !== 1) return;
    feedback.snip();
    if (reducedMotion) {
      setMode('revealed');
      if (grade) feedback.result(grade.stars);
    } else {
      setMode('snipping');
    }
  };

  const reset = (): void => {
    setLines([[0.18, 0.44, 0.82, 0.56]]);
    setSelected(0);
    setMode('cutting');
  };

  return (
    <div className="sheet-backdrop" onClick={finish}>
      <div
        ref={sheetRef}
        className="sheet tutorial-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tutorial-title"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="tape" aria-hidden="true" />
        <div className="result-head">
          <h2 id="tutorial-title">{t('tutorial.title')}</h2>
          <button ref={closeRef} type="button" className="icon-btn" aria-label={t('action.close')} onClick={finish}>
            ✕
          </button>
        </div>
        <p className="muted small">{t('tutorial.body')}</p>
        <div className="tutorial-board">
          <Board
            puzzle={PRACTICE_PUZZLE}
            lines={lines}
            mode={mode}
            selected={selected}
            livePercent={mode === 'cutting'}
            reducedMotion={reducedMotion}
            label={t('tutorial.title')}
            onLinesChange={
              mode === 'cutting'
                ? (next, sel) => {
                    setLines(next);
                    setSelected(sel);
                  }
                : undefined
            }
            onSnipDone={() => {
              setMode('revealed');
              if (grade) feedback.result(grade.stars);
            }}
            onSubmitKey={tryCut}
          />
        </div>
        {previewScore && grade && (
          <div className="tutorial-score">
            <span>
              <strong>{t('result.off', { error: i18n.error(previewScore.error) })}</strong> · {i18n.grade(grade.id)}
            </span>
            <Meter stars={grade.stars} />
          </div>
        )}
        {mode === 'revealed' ? (
          <>
            <p className="small">{t('tutorial.done')}</p>
            <div className="sheet-actions">
              <button type="button" className="btn btn-ghost" onClick={reset}>
                {t('archive.again')}
              </button>
              <button type="button" className="btn btn-primary" onClick={finish}>
                {t('tutorial.startReal')}
              </button>
            </div>
          </>
        ) : (
          <>
            <NudgePad
              lines={lines}
              selected={selected}
              needed={1}
              pin={null}
              disabled={mode !== 'cutting'}
              onChange={(next, sel) => {
                setLines(next);
                setSelected(sel);
              }}
            />
            <div className="sheet-actions">
              <button type="button" className="btn btn-ghost" onClick={finish}>
                {t('tutorial.startReal')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={lines.length !== 1 || mode !== 'cutting'}
                onClick={tryCut}
              >
                {t('tutorial.tryCut')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
