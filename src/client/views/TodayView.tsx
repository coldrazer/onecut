import {
  canRunAsUser,
  connectRealtime,
  disconnectRealtime,
  getShareData,
  showLoginPrompt,
  showShareSheet,
  showToast,
} from '@devvit/web/client';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  liveChannel,
  type ChallengeInfo,
  type CutResponse,
  type LiveMessage,
  type StateResponse,
} from '../../shared/api';
import { achievement } from '../../shared/achievements';
import type { CutLine } from '../../shared/geometry';
import type { HeatBin } from '../../shared/heat';
import { perfectLineFor, puzzleFromSpec, scoreCut, type Puzzle } from '../../shared/puzzle';
import { gradeFor, tierForStreak } from '../../shared/rules';
import { shareText } from '../../shared/share';
import { Board } from '../board/Board';
import { ApiFailure, api, reportError, toFailure } from '../lib/api';
import { feedback } from '../lib/feedback';
import { msUntilNextDay } from '../../shared/day';
import { duration, prefersReducedMotion, useCountUp, useNow } from '../lib/format';
import { openPost } from '../lib/platform';
import { markTutorialDone, useDisplayPrefs, useTutorialDone, type BoardPalette } from '../lib/prefs';
import { exportShareCard } from '../lib/shareCard';
import { useI18n } from '../lib/i18nContext';
import { NudgePad } from '../ui/NudgePad';
import { Avatar, Chip, CommentIcon, ConfirmSheet, CopyIcon, Meter, PlayIcon, RefreshIcon, ScissorsIcon, Spinner } from '../ui/bits';

type Stage = 'cutting' | 'confirm' | 'snipping' | 'revealed';
type GhostReplay = { readonly key: string; readonly lines: readonly CutLine[]; readonly name: string };

type Props = {
  readonly state: StateResponse | null;
  readonly loading: boolean;
  readonly failure: ApiFailure | null;
  readonly fallbackPuzzle: Puzzle | null;
  readonly onState: (s: StateResponse) => void;
  readonly onRetry: () => void;
  readonly refresh: () => Promise<boolean>;
  readonly onOpenTutorial: () => void;
};

const CHALLENGE_PREFIX = 'ch:';

/** Adds live cuts (from other players) into the heat bins without refetching. */
const addBins = (heat: readonly HeatBin[], bins: readonly string[]): HeatBin[] => {
  const next = heat.map((b) => ({ ...b }));
  for (const key of bins) {
    const [t, r] = key.split('.').map(Number);
    if (t === undefined || r === undefined || !Number.isFinite(t) || !Number.isFinite(r)) continue;
    const hit = next.find((b) => b.t === t && b.r === r);
    if (hit) hit.n += 1;
    else next.push({ t, r, n: 1 });
  }
  return next;
};

const isLiveMessage = (v: unknown): v is LiveMessage =>
  typeof v === 'object' && v !== null && typeof (v as LiveMessage).players === 'number' && Array.isArray((v as LiveMessage).bins);

export const TodayView = ({ state, loading, failure, fallbackPuzzle, onState, onRetry, refresh, onOpenTutorial }: Props) => {
  const i18n = useI18n();
  const { t } = i18n;
  const [prefs] = useDisplayPrefs();
  const [lines, setLines] = useState<CutLine[]>(() => (state?.mine ? [...state.mine.lines] : []));
  const [selected, setSelected] = useState(0);
  const [stage, setStage] = useState<Stage>(state?.mine ? 'revealed' : 'cutting');
  const [freshReveal, setFreshReveal] = useState(false);
  const [showHeat, setShowHeat] = useState(true);
  const [showPerfect, setShowPerfect] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [challenging, setChallenging] = useState(false);
  const [ghost, setGhost] = useState<GhostReplay | null>(null);
  const [sandbox, setSandbox] = useState(false);
  const [sandboxLines, setSandboxLines] = useState<CutLine[]>([]);
  const [sandboxSel, setSandboxSel] = useState(0);
  const tutorialDone = useTutorialDone();
  const [challenge, setChallenge] = useState<ChallengeInfo | null>(null);
  const [challengeId] = useState<string | null>(() => {
    try {
      const data = getShareData();
      return data?.startsWith(CHALLENGE_PREFIX) ? data.slice(CHALLENGE_PREFIX.length) : null;
    } catch {
      return null;
    }
  });
  const [live, setLive] = useState<{ players: number; bins: string[] } | null>(null);
  const [reducedMotion] = useState(() => prefersReducedMotion());
  const prevBladesRef = useRef<number | null>(null);
  const pending = useRef<{ result: CutResponse | null; failure: ApiFailure | null; animDone: boolean }>({
    result: null,
    failure: null,
    animDone: false,
  });
  const aliveRef = useRef(true);
  const badgeTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      badgeTimers.current.forEach(clearTimeout);
      badgeTimers.current = [];
    };
  }, []);

  const puzzle = useMemo(() => (state ? puzzleFromSpec(state.puzzle) : fallbackPuzzle), [state, fallbackPuzzle]);
  // Memoised so the board doesn't repaint for a new-but-equal line on every render.
  const perfectLine = useMemo(
    () => (stage === 'revealed' && puzzle ? perfectLineFor(puzzle, lines) : null),
    [stage, puzzle, lines]
  );

  // A cut already locked in (on another device, or before a reload) shows the reveal.
  const day = state?.day ?? null;
  const mineLines = state?.mine?.lines;
  const [syncedDay, setSyncedDay] = useState<number | null>(null);
  if (day !== null && day !== syncedDay) {
    setSyncedDay(day);
    setSandbox(false);
    setGhost(null);
    if (mineLines) {
      setLines([...mineLines]);
      setStage('revealed');
    }
  }
  // A refresh can find no cut (logged out elsewhere, or data deleted): go back to cutting.
  if (state && !mineLines && stage === 'revealed') {
    setStage('cutting');
    setSandbox(false);
    setGhost(null);
    setLines([]);
  }

  // Someone shared a challenge link into this post (re-fetch once revealed so rival tally + group entries update).
  const hasMine = Boolean(state?.mine);
  useEffect(() => {
    if (!challengeId) return;
    let alive = true;
    api
      .challenge(challengeId)
      .then((info) => {
        if (alive) setChallenge(info);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [challengeId, hasMine, stage]);

  // Live crowd: subscribe only once revealed so heat bins never stream before the player cuts.
  const knownPlayers = useRef(0);
  useEffect(() => {
    knownPlayers.current = state?.players ?? 0;
  }, [state]);
  useEffect(() => {
    if (day === null || stage !== 'revealed') return;
    const channel = liveChannel(day);
    try {
      connectRealtime({
        channel,
        onMessage: (msg) => {
          if (!isLiveMessage(msg) || msg.players <= knownPlayers.current) return;
          setLive((prev) => ({
            players: Math.max(prev?.players ?? 0, msg.players),
            bins: [...(prev?.bins ?? []), ...msg.bins].slice(-2000),
          }));
        },
      });
    } catch (err) {
      reportError('realtime', 'connect', err);
      return;
    }
    return () => {
      try {
        disconnectRealtime(channel);
      } catch {
        // Already gone.
      }
    };
  }, [day, stage]);

  const crowdHeat = useMemo(() => addBins(state?.crowd?.heat ?? [], live?.bins ?? []), [state, live]);
  const players = Math.max(state?.players ?? 0, live?.players ?? 0);

  // One refresh at a time, and focus-triggered ones at most every 15 seconds.
  const refreshing$ = useRef(false);
  const lastRefresh = useRef(0);
  const doRefresh = useCallback(
    async (fromFocus = false) => {
      const now = Date.now();
      if (refreshing$.current || (fromFocus && now - lastRefresh.current < 15_000)) return;
      refreshing$.current = true;
      lastRefresh.current = now;
      setRefreshing(true);
      try {
        const ok = await refresh();
        if (ok) setLive(null);
        else if (!fromFocus) showToast(t('load.fail'));
      } finally {
        refreshing$.current = false;
        setRefreshing(false);
      }
    },
    [refresh, t]
  );

  // Pick up new cuts when the player comes back to the post.
  useEffect(() => {
    if (stage !== 'revealed') return;
    const onFocus = (): void => {
      void doRefresh(true);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [stage, doRefresh]);

  const finishCut = useCallback(() => {
    if (!aliveRef.current) return;
    const p = pending.current;
    if (!p.animDone || (!p.result && !p.failure)) return;
    if (p.result) {
      const { state: next, recorded, achievements, bladesUsed } = p.result;
      onState(next);
      setLive(null);
      if (next.mine) setLines([...next.mine.lines]);
      setFreshReveal(recorded);
      setStage('revealed');
      if (!recorded) {
        showToast(t('cut.already'));
        return;
      }
      if (next.mine) feedback.result(gradeFor(next.mine.error, next.config.grades).stars);
      if (bladesUsed > 0) showToast(t('streak.bladeUsed'));
      else if (next.stats && prevBladesRef.current !== null && next.stats.blades > prevBladesRef.current) {
        showToast({ text: t('streak.bladeEarned'), appearance: 'success' });
      }
      achievements.forEach((id, i) => {
        const a = achievement(id);
        const [name] = i18n.badge(id, [a.title, a.description]);
        const timer = setTimeout(() => {
          if (!aliveRef.current) return;
          feedback.badge();
          showToast({ text: t('badge.new', { emoji: a.emoji, name }), appearance: 'success' });
        }, 900 + i * 1400);
        badgeTimers.current.push(timer);
      });
      return;
    }
    if (p.failure) {
      setStage('cutting');
      if (p.failure.code === 'LOGIN_REQUIRED') showLoginPrompt();
      else showToast(p.failure.message);
    }
  }, [onState, t, i18n]);

  const locking = useRef(false);
  const lockIn = useCallback(() => {
    // A double click or held Enter must not send the cut twice.
    if (locking.current) return;
    locking.current = true;
    prevBladesRef.current = state?.stats?.blades ?? null;
    pending.current = { result: null, failure: null, animDone: false };
    setStage('snipping');
    feedback.snip();
    api
      .cut(lines)
      .then((result) => {
        onState(result.state);
        pending.current.result = result;
      })
      .catch((err: unknown) => {
        pending.current.failure = toFailure(err);
      })
      .finally(() => {
        locking.current = false;
        finishCut();
      });
  }, [lines, onState, finishCut, state]);

  const onSnipDone = useCallback(() => {
    pending.current.animDone = true;
    finishCut();
  }, [finishCut]);

  const ready = puzzle !== null && lines.length === puzzle.rule.lines;

  const askToLockIn = useCallback(() => {
    if (!ready) return;
    if (state && !state.viewer) {
      showLoginPrompt();
      return;
    }
    setStage('confirm');
  }, [ready, state]);

  const onLinesChange = useCallback((next: CutLine[], nextSelected: number) => {
    setLines(next);
    setSelected(nextSelected);
  }, []);

  const resultText = useCallback((): string | null => {
    if (!state?.mine || !puzzle) return null;
    return shareText({
      day: state.day,
      rule: puzzle.rule,
      pieces: state.mine.pieces,
      error: state.mine.error,
      streak: state.stats?.streak ?? 0,
      percentile: state.mine.percentile,
      subredditName: state.subredditName,
      grades: state.config.grades,
    });
  }, [state, puzzle]);

  const share = useCallback(
    async (e: MouseEvent<HTMLButtonElement>) => {
      const text = resultText();
      if (!text || !state) return;
      const fallback = async (): Promise<void> => {
        try {
          await showShareSheet({ title: `One Cut #${state.day}`, text });
        } catch {
          showToast(t('share.cantOpen'));
        }
      };
      setSharing(true);
      try {
        let allowed = false;
        try {
          allowed = await canRunAsUser(e.nativeEvent);
        } catch {
          allowed = false;
        }
        if (!allowed) {
          await fallback();
          return;
        }
        await api.share();
        showToast({ text: t('share.posted'), appearance: 'success' });
        await refresh();
      } catch (err) {
        const f = toFailure(err);
        if (f.code === 'CANNOT_COMMENT') await fallback();
        else showToast(f.message);
      } finally {
        setSharing(false);
      }
    },
    [resultText, state, refresh, t]
  );

  const challengeFriend = useCallback(async () => {
    if (!state?.mine || challenging) return;
    setChallenging(true);
    try {
      const { id } = await api.createChallenge();
      await showShareSheet({
        title: `One Cut #${state.day}`,
        text: t('challenge.text', { day: state.day, error: i18n.error(state.mine.error) }),
        data: `${CHALLENGE_PREFIX}${id}`,
      });
    } catch (err) {
      showToast(toFailure(err).message);
    } finally {
      setChallenging(false);
    }
  }, [state, challenging, t, i18n]);

  const copy = useCallback(async () => {
    const text = resultText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('share.copied'));
    } catch {
      showToast(t('share.cantCopy'));
    }
  }, [resultText, t]);

  const sandboxScore = useMemo(() => {
    if (!sandbox || !puzzle || !state || sandboxLines.length !== puzzle.rule.lines) return null;
    return scoreCut(puzzle, sandboxLines, state.config.grades);
  }, [sandbox, puzzle, state, sandboxLines]);

  if (!puzzle) {
    return failure ? (
      <div className="pane-state" role="alert">
        <h2>{t('load.failTitle')}</h2>
        <p>{failure.code === 'NETWORK' ? t('load.network') : failure.message}</p>
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          {t('action.retry')}
        </button>
      </div>
    ) : (
      <div className="pane-state" aria-busy="true">
        <Spinner /> {t('load.paper')}
      </div>
    );
  }

  const perfect = perfectLine;
  const boardMode = sandbox ? 'cutting' : stage === 'revealed' ? 'revealed' : stage === 'snipping' ? 'snipping' : 'cutting';
  // While the confirm sheet is open the board shows the cut but can't be changed.
  const canCut = state !== null && !loading && stage === 'cutting';
  const ruleTitle = i18n.ruleTitle(puzzle.rule.id, puzzle.rule.title);
  const pin = puzzle.rule.pin ? puzzle.pin : null;
  const toggleGhost = (next: GhostReplay): void => {
    setSandbox(false);
    setGhost((prev) => (prev?.key === next.key ? null : next));
  };
  const enterSandbox = (): void => {
    setSandboxLines([...(state?.mine?.lines ?? lines)]);
    setSandboxSel(0);
    setGhost(null);
    setSandbox(true);
  };

  return (
    <div className={`today stage-${stage}`}>
      <p className="rule-line">
        <Chip tone="accent">{ruleTitle}</Chip>
        <span>{i18n.ruleInstruction(puzzle.rule.id, puzzle.rule.instruction)}</span>
      </p>
      {puzzle.credit && <p className="muted small credit">{t('shapes.credit', { name: puzzle.credit })}</p>}

      {state !== null && !tutorialDone && stage === 'cutting' && (!state.stats || state.stats.plays === 0) && (
        <div className="banner banner-tutorial" role="note">
          <span>{t('tutorial.banner')}</span>
          <span className="row-actions">
            <button type="button" className="btn btn-small btn-paper" onClick={onOpenTutorial}>
              {t('tutorial.try')}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('action.close')}
              onClick={() => markTutorialDone()}
            >
              ✕
            </button>
          </span>
        </div>
      )}

      {stage === 'cutting' && state !== null && state.day === state.today && state.stats?.atRisk && (
        <div className="banner banner-streak" role="status">
          <span>
            🔥{' '}
            {state.stats.bladesNeeded > 0 && state.stats.blades >= state.stats.bladesNeeded
              ? i18n.plural('streak.bladeSave', state.stats.bladesNeeded, { streak: state.stats.streak })
              : t('streak.atRisk', { streak: state.stats.streak })}
          </span>
        </div>
      )}

      {state && state.day < state.today && (
        <div className="banner">
          <span>{t('old.banner', { day: state.day, date: i18n.date(state.day), today: state.today })}</span>
          {state.todayPostId && (
            <button
              type="button"
              className="btn btn-small btn-paper"
              onClick={() => {
                if (state.todayPostId) openPost(state.subredditName, state.todayPostId);
              }}
            >
              {t('old.play')}
            </button>
          )}
        </div>
      )}

      {challenge && state && challenge.day === state.day && (
        <ChallengeBanner challenge={challenge} myError={state.mine?.error ?? null} />
      )}

      <section className="play">
        <div className="board-area">
          <Board
            puzzle={puzzle}
            lines={sandbox ? sandboxLines : lines}
            mode={boardMode}
            selected={sandbox ? sandboxSel : selected}
            heat={crowdHeat}
            perfect={perfect}
            showHeat={!sandbox && showHeat}
            showPerfect={!sandbox && showPerfect}
            ghost={sandbox ? null : ghost?.lines ?? null}
            palette={prefs.palette}
            reducedMotion={reducedMotion}
            label={
              canCut || sandbox
                ? `Cutting board for One Cut number ${puzzle.day}. ${pin ? 'Drag to swing the cut around the pin.' : 'Drag across the paper to place a cut.'} Keyboard: Enter adds a cut, arrow keys move it, square brackets rotate it, Shift for bigger steps, Enter again locks it in.`
                : `Your cut of One Cut number ${puzzle.day}`
            }
            onLinesChange={
              sandbox
                ? (next, sel) => {
                    setSandboxLines(next);
                    setSandboxSel(sel);
                  }
                : canCut
                  ? onLinesChange
                  : undefined
            }
            onSnipDone={sandbox ? undefined : onSnipDone}
            onSubmitKey={sandbox ? undefined : canCut ? askToLockIn : undefined}
          />
          {loading && !state && (
            <div className="board-overlay">
              <Spinner /> {t('load.cuts')}
            </div>
          )}
          {failure && !state && (
            <div className="board-overlay board-overlay-error" role="alert">
              <p>{failure.code === 'NETWORK' ? t('load.network') : failure.message}</p>
              <button type="button" className="btn btn-paper" onClick={onRetry}>
                {t('action.retry')}
              </button>
            </div>
          )}
          {!sandbox && ghost && stage === 'revealed' && (
            <button type="button" className="ghost-tag" onClick={() => setGhost(null)}>
              {t('crowd.replayOf', { name: ghost.name })} ✕
            </button>
          )}
        </div>

        {stage === 'revealed' && state?.mine ? (
          <aside className="results">
            {sandbox && (
              <section className="card sandbox-bar" aria-label={t('sandbox.label')}>
                <div className="result-head">
                  <h2 className="eyebrow">🧪 {t('sandbox.label')}</h2>
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => setSandbox(false)}>
                    {t('sandbox.exit')}
                  </button>
                </div>
                {sandboxScore ? (
                  <>
                    <p className="grade">
                      <strong>{t('result.off', { error: i18n.error(sandboxScore.error) })}</strong> ·{' '}
                      {i18n.grade(gradeFor(sandboxScore.error, state.config.grades).id)}
                    </p>
                    <p className="muted small">
                      {sandboxScore.pieces
                        .filter((p) => p >= 0.005)
                        .map((p) => `${i18n.number(p, 1)}%`)
                        .join(' / ')}{' '}
                      ·{' '}
                      {Math.abs(sandboxScore.error - state.mine.error) < 0.005
                        ? t('sandbox.same')
                        : sandboxScore.error < state.mine.error
                          ? t('sandbox.better', { diff: i18n.error(state.mine.error - sandboxScore.error) })
                          : t('sandbox.worse', { diff: i18n.error(sandboxScore.error - state.mine.error) })}
                    </p>
                  </>
                ) : (
                  <p className="muted small">{t('cut.hint1')}</p>
                )}
                <NudgePad
                  lines={sandboxLines}
                  selected={sandboxSel}
                  needed={puzzle.rule.lines}
                  pin={pin}
                  disabled={false}
                  onChange={(next, sel) => {
                    setSandboxLines(next);
                    setSandboxSel(sel);
                  }}
                />
                <div className="controls-row">
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => {
                      setSandboxLines([...(state.mine?.lines ?? [])]);
                      setSandboxSel(0);
                    }}
                  >
                    {t('sandbox.reset')}
                  </button>
                  <button type="button" className="btn btn-paper btn-small" onClick={() => setSandbox(false)}>
                    {t('sandbox.exit')}
                  </button>
                </div>
              </section>
            )}
            <ResultCard
              state={state}
              puzzle={puzzle}
              palette={prefs.palette}
              players={players}
              fresh={freshReveal}
              sharing={sharing}
              challenging={challenging}
              onShare={share}
              onCopy={copy}
              onChallenge={() => void challengeFriend()}
            />
            {challenge && challenge.day === state.day && challenge.entries.length > 0 && (
              <ChallengeGroupCard
                challenge={challenge}
                ghostKey={ghost?.key ?? null}
                onReplay={toggleGhost}
              />
            )}
            {state.crowd && (
              <CrowdCard
                state={state}
                players={players}
                live={live !== null}
                ghostKey={ghost?.key ?? null}
                sandbox={sandbox}
                onReplay={toggleGhost}
                onToggleSandbox={() => (sandbox ? setSandbox(false) : enterSandbox())}
                showHeat={showHeat}
                showPerfect={showPerfect}
                hasPerfect={perfect !== null}
                onToggleHeat={() => setShowHeat((v) => !v)}
                onTogglePerfect={() => setShowPerfect((v) => !v)}
                refreshing={refreshing}
                onRefresh={() => void doRefresh()}
              />
            )}
            <NextPuzzle older={state.day < state.today} />
          </aside>
        ) : (
          <div className="controls">
            <p className="hint" aria-live="polite">
              {stage === 'snipping'
                ? t('cut.measuring')
                : lines.length >= puzzle.rule.lines
                  ? t('cut.hintTune')
                  : lines.length > 0
                    ? t('cut.hintNext', { placed: lines.length, needed: puzzle.rule.lines })
                    : pin
                      ? t('cut.hintPin')
                      : puzzle.rule.lines === 2
                        ? t('cut.hint2')
                        : t('cut.hint1')}
            </p>
            <NudgePad
              lines={lines}
              selected={selected}
              needed={puzzle.rule.lines}
              pin={pin}
              disabled={!canCut}
              onChange={onLinesChange}
            />
            <div className="controls-row">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setLines([]);
                  setSelected(0);
                }}
                disabled={lines.length === 0 || !canCut}
              >
                {t('action.clear')}
              </button>
              {state !== null && state.viewer === null ? (
                <button type="button" className="btn btn-primary" onClick={() => showLoginPrompt()}>
                  {t('cut.login')}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={askToLockIn}
                  disabled={!ready || !canCut || !state}
                >
                  {stage === 'snipping' ? <Spinner /> : <ScissorsIcon />}
                  {puzzle.rule.lines === 2 ? t('cut.lockInBoth') : t('cut.lockIn')}
                </button>
              )}
            </div>
            {state && (
              <p className="muted small">
                {players === 0 ? t('cut.nobody') : i18n.plural('cut.count', players)}
                {live && <span className="live-dot"> · {t('cut.live')}</span>}
              </p>
            )}
          </div>
        )}
      </section>

      <ConfirmSheet
        open={stage === 'confirm'}
        title={t('confirm.title')}
        body={puzzle.rule.lines === 2 ? t('confirm.two') : t('confirm.one')}
        confirmLabel={t('confirm.go')}
        cancelLabel={t('confirm.keep')}
        onConfirm={lockIn}
        onCancel={() => setStage('cutting')}
      />
    </div>
  );
};

const ChallengeBanner = ({ challenge, myError }: { challenge: ChallengeInfo; myError: number | null }) => {
  const { t, error } = useI18n();
  const name = challenge.anonymous ? t('crowd.anon') : challenge.username;
  let text = challenge.anonymous
    ? t('challenge.bannerAnon', { error: error(challenge.error) })
    : t('challenge.banner', { name: challenge.username, error: error(challenge.error) });
  if (myError !== null) {
    const diffNum = myError - challenge.error;
    const diff = error(Math.abs(diffNum));
    text =
      Math.abs(diffNum) < 0.005
        ? t('challenge.tied')
        : diffNum < 0
          ? t('challenge.won', { diff })
          : t('challenge.lost', { diff });
  }
  const rival = challenge.rival;
  const rivalLabel =
    rival && rival.wins + rival.losses + rival.ties > 0
      ? t('challenge.rival', {
          wins: rival.wins,
          losses: rival.losses,
          ties: rival.ties > 0 ? ` (${rival.ties})` : '',
        })
      : null;
  return (
    <div className="banner banner-challenge" role="status">
      <span>
        ⚔️ {text}
        {rivalLabel && ` · ${rivalLabel} (${name})`}
      </span>
    </div>
  );
};

const ChallengeGroupCard = ({
  challenge,
  ghostKey,
  onReplay,
}: {
  challenge: ChallengeInfo;
  ghostKey: string | null;
  onReplay: (g: GhostReplay) => void;
}) => {
  const i18n = useI18n();
  const { t } = i18n;
  return (
    <section className="card challenge-group" aria-labelledby="challenge-group-title">
      <h2 id="challenge-group-title" className="eyebrow">
        ⚔️ {t('challenge.group')}
      </h2>
      <ol className="podium">
        {challenge.entries.map((entry, idx) => {
          const name = entry.anonymous ? t('crowd.anon') : entry.username;
          const key = `ch-${idx}`;
          const replaying = ghostKey === key;
          return (
            <li key={key} className={replaying ? 'is-replaying' : entry.me ? 'is-me' : undefined}>
              <span className="podium-rank">{entry.rank}</span>
              <span className="podium-name">
                {name}
                {entry.me && <span className="chip chip-ghost">{t('boards.you')}</span>}
              </span>
              <span className="podium-score">{i18n.error(entry.error)}</span>
              {entry.lines.length > 0 && !entry.me && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-pressed={replaying}
                  aria-label={`${t('challenge.replay')}: ${name}`}
                  onClick={() => onReplay({ key, lines: entry.lines, name })}
                >
                  <PlayIcon />
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
};

type ResultProps = {
  readonly state: StateResponse;
  readonly puzzle: Puzzle;
  readonly palette: BoardPalette;
  readonly players: number;
  readonly fresh: boolean;
  readonly sharing: boolean;
  readonly challenging: boolean;
  readonly onShare: (e: MouseEvent<HTMLButtonElement>) => void;
  readonly onCopy: () => void;
  readonly onChallenge: () => void;
};

const ResultCard = ({ state, puzzle, palette, players, fresh, sharing, challenging, onShare, onCopy, onChallenge }: ResultProps) => {
  const i18n = useI18n();
  const { t } = i18n;
  const mine = state.mine;
  const value = useCountUp(mine?.error ?? 0, 700, fresh);
  const [spoilerFree, setSpoilerFree] = useState(true);
  const [savingCard, setSavingCard] = useState(false);
  if (!mine) return null;
  const grade = gradeFor(mine.error, state.config.grades);
  const tier = tierForStreak(state.stats?.streak ?? 0);
  const par = state.crowd?.median ?? null;
  const parDiff = par !== null && players > 1 ? mine.error - par : null;

  const saveCard = async (): Promise<void> => {
    if (savingCard) return;
    setSavingCard(true);
    try {
      const outcome = await exportShareCard({
        day: state.day,
        dateLabel: i18n.date(state.day),
        ruleTitle: i18n.ruleTitle(puzzle.rule.id, puzzle.rule.title),
        gradeLabel: i18n.grade(grade.id),
        stars: grade.stars,
        errorText: t('result.off', { error: i18n.error(mine.error) }),
        percentileText:
          mine.percentile !== null && mine.percentile > 0
            ? t('splash.topPct', { pct: Math.max(1, 100 - mine.percentile) })
            : null,
        streak: state.stats?.streak ?? 0,
        subredditName: state.subredditName,
        puzzle,
        lines: mine.lines,
        spoilerFree,
        palette,
      });
      if (outcome === 'copied') showToast({ text: t('shareCard.copied'), appearance: 'success' });
      else if (outcome === 'downloaded') showToast({ text: t('shareCard.downloaded'), appearance: 'success' });
      else showToast(t('shareCard.failed'));
    } catch {
      showToast(t('shareCard.failed'));
    } finally {
      setSavingCard(false);
    }
  };
  return (
    <section className="card result" aria-labelledby="result-title">
      <span className="tape" aria-hidden="true" />
      <div className="result-head">
        <h2 id="result-title" className="eyebrow">
          {t('result.title')}
        </h2>
        <span className="rank">{t('result.rank', { rank: i18n.number(mine.rank), players: i18n.number(players) })}</span>
      </div>
      {mine.pieces.filter((p) => p >= 0.005).length > 2 ? (
        <ul className="pieces-grid" aria-label="Piece sizes">
          {mine.pieces
            .filter((p) => p >= 0.005)
            .map((p, i) => (
              <li key={i}>{i18n.number(p, 1)}%</li>
            ))}
        </ul>
      ) : (
        <p className="pieces">
          {mine.pieces
            .filter((p) => p >= 0.005)
            .map((p, i) => (
              <span key={i}>
                {i > 0 && <span className="pieces-sep">/</span>}
                {i18n.number(p, 2)}
              </span>
            ))}
        </p>
      )}
      <div className="grade-row">
        <span className="grade">
          <strong>{t('result.off', { error: i18n.error(value) })}</strong> · {i18n.grade(grade.id)}
        </span>
        <Meter stars={grade.stars} />
      </div>
      <p className="percentile">
        {mine.percentile === null
          ? players > 1
            ? t('result.rank', { rank: i18n.number(mine.rank), players: i18n.number(players) })
            : t('result.first')
          : mine.percentile === 0
            ? t('result.last', { sub: state.subredditName })
            : t('result.closer', { pct: mine.percentile, sub: state.subredditName })}
      </p>
      <p className="result-meta">
        {parDiff !== null && par !== null && (
          <span className={parDiff <= 0 ? 'par par-under' : 'par par-over'}>
            {t('result.par', { par: i18n.error(par) })} ·{' '}
            {parDiff <= 0 ? t('result.underPar', { diff: i18n.error(-parDiff) }) : t('result.overPar', { diff: i18n.error(parDiff) })}
          </span>
        )}
        <span className="points">{t('result.points', { points: mine.points })}</span>
      </p>
      {state.stats && state.stats.streak > 0 && (
        <p className="muted small">
          {t('result.streak', { streak: state.stats.streak })}
          {tier ? ` · ${tier.emoji} ${tier.name}` : ''} · {t('result.best', { best: state.stats.best })}
          {state.stats.blades > 0 && ` · 🗡️ ${i18n.plural('result.blades', state.stats.blades)}`}
        </p>
      )}
      <div className="result-actions">
        <button type="button" className="btn btn-primary" onClick={onShare} disabled={mine.shared || sharing}>
          {sharing ? <Spinner /> : <CommentIcon />}
          {mine.shared ? t('result.shared') : t('result.share')}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCopy}>
          <CopyIcon />
          {t('action.copy')}
        </button>
      </div>
      <div className="share-card-row">
        <button type="button" className="btn btn-paper btn-small" disabled={savingCard} onClick={() => void saveCard()}>
          {savingCard ? <Spinner /> : '🖼️'} {t('shareCard.save')}
        </button>
        <button
          type="button"
          className="toggle"
          aria-pressed={spoilerFree}
          onClick={() => setSpoilerFree((v) => !v)}
        >
          {t('shareCard.spoilerFree')}
        </button>
      </div>
      <button type="button" className="btn btn-ghost btn-wide btn-challenge" disabled={challenging} onClick={onChallenge}>
        {challenging ? <Spinner /> : '⚔️'} {t('result.challenge')}
      </button>
    </section>
  );
};

type CrowdProps = {
  readonly state: StateResponse;
  readonly players: number;
  readonly live: boolean;
  readonly ghostKey: string | null;
  readonly sandbox: boolean;
  readonly onReplay: (g: GhostReplay) => void;
  readonly onToggleSandbox: () => void;
  readonly showHeat: boolean;
  readonly showPerfect: boolean;
  readonly hasPerfect: boolean;
  readonly refreshing: boolean;
  readonly onToggleHeat: () => void;
  readonly onTogglePerfect: () => void;
  readonly onRefresh: () => void;
};

const CrowdCard = (p: CrowdProps) => {
  const i18n = useI18n();
  const { t } = i18n;
  const crowd = p.state.crowd;
  if (!crowd) return null;
  return (
    <section className="card crowd" aria-labelledby="crowd-title">
      <div className="result-head">
        <h2 id="crowd-title" className="eyebrow">
          {t('crowd.title', { sub: p.state.subredditName })}
        </h2>
        <span className="rank">
          {i18n.plural('crowd.cuts', p.players)}
          {p.live && <span className="live-dot" aria-label={t('cut.live')} />}
        </span>
        <button type="button" className="icon-btn" onClick={p.onRefresh} aria-label={t('action.refresh')} disabled={p.refreshing}>
          {p.refreshing ? <Spinner /> : <RefreshIcon />}
        </button>
      </div>
      {crowd.podium.length === 0 ? (
        <p className="muted small">{t('crowd.noPodium')}</p>
      ) : (
        <ol className="podium">
          {crowd.podium.map((entry, idx) => {
            const name = entry.anonymous ? t('crowd.anon') : entry.username;
            const key = `podium-${entry.rank}-${entry.username}-${idx}`;
            const replaying = p.ghostKey === key;
            return (
              <li key={key} className={replaying ? 'is-replaying' : undefined}>
                <span className="podium-rank">{entry.rank}</span>
                <Avatar src={entry.anonymous ? null : entry.snoovatar} name={name} />
                <span className="podium-name">{name}</span>
                <span className="podium-score">{i18n.error(entry.error)}</span>
                {entry.lines.length > 0 && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-pressed={replaying}
                    aria-label={`${t('crowd.replay')}: ${name}`}
                    onClick={() => p.onReplay({ key, lines: entry.lines, name })}
                  >
                    <PlayIcon />
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <div className="toggles" role="group">
        <button type="button" className="toggle" aria-pressed={p.showHeat} onClick={p.onToggleHeat}>
          <span className="swatch swatch-heat" aria-hidden="true" />
          {t('crowd.everyone')}
        </button>
        {p.hasPerfect && (
          <button type="button" className="toggle" aria-pressed={p.showPerfect} onClick={p.onTogglePerfect}>
            <span className="swatch swatch-perfect" aria-hidden="true" />
            {t('crowd.perfect')}
          </button>
        )}
        <button type="button" className="toggle" aria-pressed={p.sandbox} onClick={p.onToggleSandbox}>
          🧪 {t('sandbox.enter')}
        </button>
      </div>
    </section>
  );
};

const NextPuzzle = ({ older }: { older: boolean }) => {
  const { t } = useI18n();
  // Every second in the last two minutes (when seconds are shown), otherwise every 15 s.
  const [fast, setFast] = useState(() => msUntilNextDay(Date.now()) < 120_000);
  const now = useNow(fast ? 1000 : 15_000);
  const left = msUntilNextDay(now);
  if (fast !== left < 120_000) setFast(left < 120_000);
  const time = duration(left);
  return <p className="next">{older ? t('next.drops', { time }) : t('next.puzzle', { time })}</p>;
};
