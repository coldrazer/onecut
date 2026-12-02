import { showLoginPrompt, showToast } from '@devvit/web/client';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { PublicShape } from '../../shared/api';
import type { Point } from '../../shared/geometry';
import { MAX_DRAWN_POINTS, checkDrawnShape } from '../../shared/puzzle';
import { api, toFailure } from '../lib/api';
import { useI18n } from '../lib/i18nContext';
import { Spinner } from '../ui/bits';

type Props = { readonly loggedIn: boolean; readonly enabled: boolean; readonly shapeDay: number };

/** An outline as an SVG path in a 0–1 box. */
export const OutlinePath = ({ points, closed = true }: { points: readonly Point[]; closed?: boolean }) =>
  points.length ? (
    <path d={`M${points.map((p) => `${p[0].toFixed(4)} ${p[1].toFixed(4)}`).join('L')}${closed ? 'Z' : ''}`} />
  ) : null;

/** Tap-to-draw editor for community puzzle shapes. */
export const ShapesView = ({ loggedIn, enabled, shapeDay }: Props) => {
  const i18n = useI18n();
  const { t } = i18n;
  const [points, setPoints] = useState<Point[]>([]);
  const [name, setName] = useState('');
  const [sending, setSending] = useState(false);
  const [queue, setQueue] = useState<PublicShape[] | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [queueAttempt, setQueueAttempt] = useState(0);
  const [votingId, setVotingId] = useState<string | null>(null);
  const aliveRef = useRef(true);
  const reqSeqRef = useRef(0);
  const check = points.length >= 3 ? checkDrawnShape(points) : null;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const seq = ++reqSeqRef.current;
    api
      .pendingShapes()
      .then((res) => {
        if (!alive || seq !== reqSeqRef.current) return;
        setQueue([...res.shapes]);
        setQueueError(null);
      })
      .catch((err: unknown) => {
        if (!alive || seq !== reqSeqRef.current) return;
        setQueueError(toFailure(err).message);
      });
    return () => {
      alive = false;
    };
  }, [enabled, queueAttempt]);

  if (!enabled) {
    return (
      <div className="view">
        <p className="pane-state">{t('shapes.off')}</p>
      </div>
    );
  }

  const add = (e: PointerEvent<SVGSVGElement>): void => {
    if (sending || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (points.length >= MAX_DRAWN_POINTS) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const p: Point = [
      Math.round(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * 1000) / 1000,
      Math.round(Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)) * 1000) / 1000,
    ];
    setPoints((ps) => [...ps, p]);
  };

  const send = async (): Promise<void> => {
    if (!loggedIn) {
      showLoginPrompt();
      return;
    }
    setSending(true);
    try {
      await api.submitShape(points, name.trim() || 'Untitled');
      if (!aliveRef.current) return;
      showToast({ text: t('shapes.sent'), appearance: 'success' });
      setPoints([]);
      setName('');
      setQueueAttempt((n) => n + 1);
    } catch (err) {
      if (aliveRef.current) showToast(toFailure(err).message);
    } finally {
      if (aliveRef.current) setSending(false);
    }
  };

  const toggleVote = async (id: string): Promise<void> => {
    if (!loggedIn) {
      showLoginPrompt();
      return;
    }
    if (votingId) return;
    setVotingId(id);
    try {
      const res = await api.voteShape(id);
      if (!aliveRef.current) return;
      setQueue((prev) =>
        (prev ?? [])
          .map((s) => (s.id === res.id ? { ...s, votes: res.votes, voted: res.voted } : s))
          .sort((a, b) => b.votes - a.votes)
      );
    } catch (err) {
      if (aliveRef.current) showToast(toFailure(err).message);
    } finally {
      if (aliveRef.current) setVotingId(null);
    }
  };

  return (
    <div className="view">
      <section className="card shapes">
        <span className="tape" aria-hidden="true" />
        <h2 className="eyebrow">{t('shapes.title')}</h2>
        <p className="muted small">{t('shapes.help', { weekday: i18n.weekday(shapeDay) })}</p>
        <svg
          className="shape-editor"
          viewBox="0 0 1 1"
          role="img"
          tabIndex={0}
          aria-label={`${t('shapes.title')}: ${points.length} / ${MAX_DRAWN_POINTS}`}
          onPointerDown={add}
          onKeyDown={(e) => {
            if (sending) return;
            if (e.key === 'Backspace' || e.key === 'Delete' || e.key === 'z' || e.key === 'Z') {
              e.preventDefault();
              setPoints((ps) => ps.slice(0, -1));
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setPoints([]);
            }
          }}
        >
          <rect width="1" height="1" className="shape-mat" />
          <g className={check && !check.ok ? 'shape-outline is-bad' : 'shape-outline'}>
            <OutlinePath points={points} closed={points.length >= 3} />
          </g>
          {points.map((p, i) => (
            <circle key={i} cx={p[0]} cy={p[1]} r={i === 0 ? 0.016 : 0.011} className={i === 0 ? 'shape-dot is-first' : 'shape-dot'} />
          ))}
        </svg>
        <p className="muted small" aria-live="polite">
          {points.length} / {MAX_DRAWN_POINTS}
          {points.length < 3 ? ` · ${t('shapes.need')}` : check && !check.ok ? ` · ${check.reason}` : ''}
        </p>
        <label className="field">
          <span>{t('shapes.name')}</span>
          <input type="text" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="controls-row">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={!points.length || sending}
            onClick={() => setPoints((ps) => ps.slice(0, -1))}
          >
            {t('shapes.undo')}
          </button>
          <button type="button" className="btn btn-ghost" disabled={!points.length || sending} onClick={() => setPoints([])}>
            {t('action.clear')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!check?.ok || sending} onClick={() => void send()}>
            {sending && <Spinner />}
            {t('shapes.send')}
          </button>
        </div>
      </section>

      <section className="card">
        <h2 className="eyebrow">{t('shapes.queueTitle')}</h2>
        <p className="muted small">{t('shapes.queueHelp')}</p>
        {queueError && (
          <div className="controls-row" role="alert">
            <span className="muted">{queueError}</span>
            <button
              type="button"
              className="btn btn-small btn-ghost"
              onClick={() => {
                setQueueError(null);
                setQueueAttempt((n) => n + 1);
              }}
            >
              {t('action.retry')}
            </button>
          </div>
        )}
        {queue === null && !queueError ? (
          <p className="muted">
            <Spinner />
          </p>
        ) : queue && queue.length === 0 ? (
          <p className="muted">{t('shapes.queueEmpty')}</p>
        ) : queue && queue.length > 0 ? (
          <ul className="vote-list">
            {queue.map((s) => (
              <li key={s.id}>
                <svg viewBox="0 0 1 1" className="shape-thumb" aria-hidden="true">
                  <OutlinePath points={s.outline} />
                </svg>
                <span className="archive-main">
                  <strong>{s.name}</strong>
                  <span className="muted small">
                    {s.username ? `u/${s.username}` : t('crowd.anon')} · {i18n.plural('shapes.votes', s.votes)}
                  </span>
                </span>
                <button
                  type="button"
                  className={s.voted ? 'toggle vote-btn is-voted' : 'toggle vote-btn'}
                  aria-pressed={s.voted}
                  aria-label={`${s.name}: ${i18n.plural('shapes.votes', s.votes)}`}
                  disabled={votingId !== null}
                  onClick={() => void toggleVote(s.id)}
                >
                  {votingId === s.id ? <Spinner /> : `▲ ${s.votes}`}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
};
