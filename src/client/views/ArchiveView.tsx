import { showLoginPrompt, showToast } from '@devvit/web/client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ArchiveResponse, DayResponse, PracticeResponse } from '../../shared/api';
import type { CutLine } from '../../shared/geometry';
import { perfectLineFor, generatedSpec, puzzleFromSpec, scoreCut } from '../../shared/puzzle';
import { RULES, RULE_IDS, gradeFor, type GradeThresholds, type RuleId } from '../../shared/rules';
import { Board } from '../board/Board';
import { api, toFailure } from '../lib/api';
import { feedback } from '../lib/feedback';
import { prefersReducedMotion } from '../lib/format';
import { useI18n } from '../lib/i18nContext';
import { NudgePad } from '../ui/NudgePad';
import { Chip, Meter, Pane, ScissorsIcon, Spinner } from '../ui/bits';

type Props = { readonly loggedIn: boolean; readonly grades?: GradeThresholds | undefined };

/** Past puzzles, replayable as unranked practice. */
export const ArchiveView = ({ loggedIn, grades }: Props) => {
  const i18n = useI18n();
  const { t } = i18n;
  const [list, setList] = useState<ArchiveResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [mode, setMode] = useState<'archive' | 'free'>('archive');

  useEffect(() => {
    let alive = true;
    api
      .archive()
      .then((a) => {
        if (alive) {
          setList(a);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (alive) setError(toFailure(err).message);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  if (open !== null) return <PracticeBoard day={open} loggedIn={loggedIn} grades={grades} onBack={() => setOpen(null)} />;

  const tabs = ['archive', 'free'] as const;

  return (
    <div className="view">
      <div className="segmented" role="tablist">
        {tabs.map((k, idx) => (
          <button
            key={k}
            id={`practice-tab-${k}`}
            type="button"
            role="tab"
            aria-selected={mode === k}
            aria-controls={`practice-panel-${k}`}
            tabIndex={mode === k ? 0 : -1}
            className="toggle"
            onClick={() => setMode(k)}
            onKeyDown={(e) => {
              let next = -1;
              if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') next = idx === 0 ? 1 : 0;
              if (next < 0) return;
              const target = tabs[next];
              if (!target) return;
              e.preventDefault();
              setMode(target);
              e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            }}
          >
            {k === 'archive' ? t('practice.tabArchive') : t('practice.tabFree')}
          </button>
        ))}
      </div>
      {mode === 'free' ? (
        <div role="tabpanel" id="practice-panel-free" aria-labelledby="practice-tab-free">
          <FreePractice grades={grades} />
        </div>
      ) : (
        <div role="tabpanel" id="practice-panel-archive" aria-labelledby="practice-tab-archive">
          <Pane
            loading={!list && !error}
            error={error}
            onRetry={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
            retryLabel={t('action.retry')}
          >
            {list && (
              <section className="card">
                <span className="tape" aria-hidden="true" />
                <h2 className="eyebrow">{t('archive.title')}</h2>
                <p className="muted small">{t('archive.help')}</p>
                {list.entries.length === 0 ? (
                  <p className="muted">{t('archive.empty')}</p>
                ) : (
                  <ul className="archive-list">
                    {list.entries.map((e) => (
                      <li key={e.day}>
                        <span className="puzzle-no">#{e.day}</span>
                        <span className="archive-main">
                          <strong>{e.title ?? i18n.ruleTitle(e.ruleId, RULES[e.ruleId].title)}</strong>
                          <span className="muted small">
                            {i18n.date(e.day)} · {i18n.plural('crowd.cuts', e.players)} ·{' '}
                            {e.myError === null ? t('archive.unplayed') : t('archive.yours', { error: i18n.error(e.myError) })}
                          </span>
                        </span>
                        <button type="button" className="btn btn-paper btn-small" onClick={() => setOpen(e.day)}>
                          {t('archive.practice')}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </Pane>
        </div>
      )}
    </div>
  );
};

const randomSeed = (): number => 10_000 + Math.floor(Math.random() * 900_000);

const FreePractice = ({ grades }: { readonly grades?: GradeThresholds | undefined }) => {
  const i18n = useI18n();
  const { t } = i18n;
  const [reducedMotion] = useState(() => prefersReducedMotion());
  const [rule, setRule] = useState<RuleId | 'any'>('any');
  const [seed, setSeed] = useState<number>(randomSeed);
  const [lines, setLines] = useState<CutLine[]>([]);
  const [selected, setSelected] = useState(0);
  const [boardMode, setBoardMode] = useState<'cutting' | 'snipping' | 'revealed'>('cutting');
  const [session, setSession] = useState<{ cuts: number; sum: number; best: number | null }>({
    cuts: 0,
    sum: 0,
    best: null,
  });

  const puzzle = useMemo(
    () => puzzleFromSpec(generatedSpec(seed, rule === 'any' ? (RULE_IDS[seed % RULE_IDS.length] ?? 'halve') : rule)),
    [seed, rule]
  );
  const result = useMemo(
    () => (boardMode === 'revealed' && lines.length === puzzle.rule.lines ? scoreCut(puzzle, lines, grades) : null),
    [boardMode, puzzle, lines, grades]
  );
  const perfect = useMemo(
    () => (boardMode === 'revealed' ? perfectLineFor(puzzle, lines) : null),
    [boardMode, puzzle, lines]
  );

  const revealScore = useCallback(() => {
    const sc = scoreCut(puzzle, lines, grades);
    setBoardMode('revealed');
    feedback.result(gradeFor(sc.error, grades).stars);
    setSession((prev) => ({
      cuts: prev.cuts + 1,
      sum: prev.sum + sc.error,
      best: prev.best === null ? sc.error : Math.min(prev.best, sc.error),
    }));
  }, [puzzle, lines, grades]);

  const cut = useCallback(() => {
    if (lines.length !== puzzle.rule.lines || boardMode !== 'cutting') return;
    feedback.snip();
    if (reducedMotion) revealScore();
    else setBoardMode('snipping');
  }, [lines.length, puzzle.rule.lines, boardMode, reducedMotion, revealScore]);

  const nextShape = (nextRule: RuleId | 'any' = rule): void => {
    setRule(nextRule);
    setSeed((prev) => {
      const candidate = randomSeed();
      return candidate === prev ? candidate + 1 : candidate;
    });
    setLines([]);
    setSelected(0);
    setBoardMode('cutting');
  };

  return (
    <div className="today">
      <p className="muted small">{t('practice.freeHelp')}</p>
      <div className="rule-chips" role="group" aria-label={t('practice.tabFree')}>
        <button
          type="button"
          className="toggle"
          aria-pressed={rule === 'any'}
          onClick={() => nextShape('any')}
        >
          {t('practice.anyRule')}
        </button>
        {RULE_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className="toggle"
            aria-pressed={rule === id}
            onClick={() => nextShape(id)}
          >
            {i18n.ruleTitle(id, RULES[id].title)}
          </button>
        ))}
      </div>
      {session.cuts > 0 && (
        <p className="session-bar muted small">
          {t('practice.session', {
            cuts: session.cuts,
            avg: i18n.error(session.sum / session.cuts),
            best: i18n.error(session.best ?? 0),
          })}
        </p>
      )}
      <p className="rule-line">
        <Chip tone="accent">{i18n.ruleTitle(puzzle.rule.id, puzzle.rule.title)}</Chip>
        <span>{i18n.ruleInstruction(puzzle.rule.id, puzzle.rule.instruction)}</span>
      </p>
      <section className="play">
        <div className="board-area">
          <Board
            puzzle={puzzle}
            lines={lines}
            mode={boardMode}
            selected={selected}
            perfect={perfect}
            showPerfect
            reducedMotion={reducedMotion}
            label={`Free practice board (${i18n.ruleTitle(puzzle.rule.id, puzzle.rule.title)})`}
            onLinesChange={
              boardMode === 'cutting'
                ? (next, sel) => {
                    setLines(next);
                    setSelected(sel);
                  }
                : undefined
            }
            onSnipDone={revealScore}
            onSubmitKey={cut}
          />
        </div>
        <div className="controls">
          {boardMode === 'revealed' && result ? (
            <div className="card result">
              <p className="grade">
                <strong>{t('archive.result', { error: i18n.error(result.error) })}</strong> ·{' '}
                {i18n.grade(gradeFor(result.error, grades).id)}
              </p>
              <Meter stars={gradeFor(result.error, grades).stars} />
              <div className="controls-row">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setLines([]);
                    setSelected(0);
                    setBoardMode('cutting');
                  }}
                >
                  {t('archive.again')}
                </button>
                <button type="button" className="btn btn-primary" onClick={() => nextShape(rule)}>
                  {t('practice.nextShape')}
                </button>
              </div>
            </div>
          ) : (
            <>
              <NudgePad
                lines={lines}
                selected={selected}
                needed={puzzle.rule.lines}
                pin={puzzle.rule.pin ? puzzle.pin : null}
                disabled={boardMode !== 'cutting'}
                onChange={(next, sel) => {
                  setLines(next);
                  setSelected(sel);
                }}
              />
              <div className="controls-row">
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={!lines.length || boardMode !== 'cutting'}
                  onClick={() => {
                    setLines([]);
                    setSelected(0);
                  }}
                >
                  {t('action.clear')}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={lines.length !== puzzle.rule.lines || boardMode !== 'cutting'}
                  onClick={cut}
                >
                  {boardMode === 'snipping' ? <Spinner /> : <ScissorsIcon />}
                  {puzzle.rule.lines === 2 ? t('cut.lockInBoth') : t('cut.lockIn')}
                </button>
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
};

const PracticeBoard = ({
  day,
  loggedIn,
  grades,
  onBack,
}: {
  day: number;
  loggedIn: boolean;
  grades?: GradeThresholds | undefined;
  onBack: () => void;
}) => {
  const i18n = useI18n();
  const { t } = i18n;
  const [reducedMotion] = useState(() => prefersReducedMotion());
  const [data, setData] = useState<DayResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [lines, setLines] = useState<CutLine[]>([]);
  const [selected, setSelected] = useState(0);
  const [result, setResult] = useState<PracticeResponse | null>(null);
  const [mode, setMode] = useState<'cutting' | 'snipping' | 'revealed'>('cutting');

  const aliveRef = useRef(true);
  const cuttingRef = useRef(false);
  const pendingRes = useRef<PracticeResponse | null>(null);
  const snipAnimDone = useRef(false);
  const badgeTimers = useRef<number[]>([]);

  useEffect(() => {
    aliveRef.current = true;
    const timers = badgeTimers.current;
    return () => {
      aliveRef.current = false;
      timers.forEach((id) => window.clearTimeout(id));
      timers.length = 0;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    api
      .day(day)
      .then((d) => {
        if (alive) {
          setData(d);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (alive) setError(toFailure(err).message);
      });
    return () => {
      alive = false;
    };
  }, [day, attempt]);

  const puzzle = useMemo(() => (data ? puzzleFromSpec(data.puzzle) : null), [data]);
  const perfect = useMemo(() => (mode === 'revealed' && puzzle ? perfectLineFor(puzzle, lines) : null), [mode, puzzle, lines]);
  const heat = useMemo(() => data?.crowd?.heat ?? [], [data?.crowd?.heat]);

  const finishSnip = useCallback(() => {
    const res = pendingRes.current;
    if (!aliveRef.current || !res || !snipAnimDone.current) return;
    pendingRes.current = null;
    snipAnimDone.current = false;
    cuttingRef.current = false;
    setResult(res);
    setMode('revealed');
    feedback.result(gradeFor(res.error, grades).stars);
    res.achievements.forEach((_, i) => {
      const id = window.setTimeout(() => {
        if (aliveRef.current) feedback.badge();
      }, 260 + i * 160);
      badgeTimers.current.push(id);
    });
  }, [grades]);

  const onSnipDone = useCallback(() => {
    snipAnimDone.current = true;
    finishSnip();
  }, [finishSnip]);

  const handleLinesChange = useCallback((next: CutLine[], sel: number) => {
    setLines(next);
    setSelected(sel);
  }, []);

  const cut = useCallback(async () => {
    if (!loggedIn) {
      showLoginPrompt();
      return;
    }
    if (!puzzle || cuttingRef.current || lines.length !== puzzle.rule.lines) return;
    cuttingRef.current = true;
    pendingRes.current = null;
    snipAnimDone.current = reducedMotion;
    setMode('snipping');
    feedback.snip();
    try {
      const res = await api.practice(day, lines);
      if (!aliveRef.current) return;
      pendingRes.current = res;
      finishSnip();
    } catch (err) {
      if (!aliveRef.current) return;
      cuttingRef.current = false;
      pendingRes.current = null;
      snipAnimDone.current = false;
      setMode('cutting');
      showToast(toFailure(err).message);
    }
  }, [day, finishSnip, lines, loggedIn, puzzle, reducedMotion]);

  const again = (): void => {
    cuttingRef.current = false;
    pendingRes.current = null;
    snipAnimDone.current = false;
    setLines([]);
    setSelected(0);
    setResult(null);
    setMode('cutting');
  };

  return (
    <div className="view today">
      <button type="button" className="btn btn-ghost btn-small back" onClick={onBack}>
        ← {t('archive.back')}
      </button>
      <Pane
        loading={!data && !error}
        error={error}
        onRetry={() => {
          setError(null);
          setAttempt((n) => n + 1);
        }}
        retryLabel={t('action.retry')}
      >
        {puzzle && (
          <>
            <p className="rule-line">
              <Chip tone="accent">
                #{day} · {i18n.ruleTitle(puzzle.rule.id, puzzle.rule.title)}
              </Chip>
              <span>{i18n.ruleInstruction(puzzle.rule.id, puzzle.rule.instruction)}</span>
            </p>
            <section className="play">
              <div className="board-area">
                <Board
                  puzzle={puzzle}
                  lines={lines}
                  mode={mode}
                  selected={selected}
                  heat={heat}
                  showHeat={mode === 'revealed'}
                  perfect={perfect}
                  showPerfect
                  reducedMotion={reducedMotion}
                  label={`Practice board for One Cut number ${day}`}
                  onLinesChange={mode === 'cutting' ? handleLinesChange : undefined}
                  onSnipDone={onSnipDone}
                  onSubmitKey={() => void cut()}
                />
              </div>
              <div className="controls">
                {mode === 'revealed' && result ? (
                  <div className="card result">
                    <p className="grade">
                      <strong>{t('archive.result', { error: i18n.error(result.error) })}</strong> ·{' '}
                      {i18n.grade(gradeFor(result.error, grades).id)}
                    </p>
                    <Meter stars={gradeFor(result.error, grades).stars} />
                    {data?.crowd?.median != null && (
                      <p className="muted small">{t('result.par', { par: i18n.error(data.crowd.median) })}</p>
                    )}
                    <button type="button" className="btn btn-primary" onClick={again}>
                      {t('archive.again')}
                    </button>
                  </div>
                ) : (
                  <>
                    <NudgePad
                      lines={lines}
                      selected={selected}
                      needed={puzzle.rule.lines}
                      pin={puzzle.rule.pin ? puzzle.pin : null}
                      disabled={mode !== 'cutting'}
                      onChange={(next, sel) => {
                        setLines(next);
                        setSelected(sel);
                      }}
                    />
                    <div className="controls-row">
                      <button type="button" className="btn btn-ghost" onClick={again} disabled={!lines.length || mode !== 'cutting'}>
                        {t('action.clear')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={lines.length !== puzzle.rule.lines || mode !== 'cutting'}
                        onClick={() => void cut()}
                      >
                        {mode === 'snipping' ? <Spinner /> : <ScissorsIcon />}
                        {puzzle.rule.lines === 2 ? t('cut.lockInBoth') : t('cut.lockIn')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </section>
          </>
        )}
      </Pane>
    </div>
  );
};
