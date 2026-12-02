import { showLoginPrompt, showToast } from '@devvit/web/client';
import { useCallback, useEffect, useState } from 'react';
import type { HistoryEntry, StateResponse, StatsResponse } from '../../shared/api';
import { ACHIEVEMENTS, type AchievementId } from '../../shared/achievements';
import { RULES } from '../../shared/rules';
import { api, toFailure } from '../lib/api';
import { LOCALES, LOCALE_NAMES, type Locale } from '../lib/i18n';
import { useI18n } from '../lib/i18nContext';
import { useDisplayPrefs, type BoardPalette } from '../lib/prefs';
import { ConfirmSheet, Pane, Stat, Switch } from '../ui/bits';

type Props = {
  readonly state: StateResponse | null;
  readonly muted: boolean;
  readonly onToggleMute: () => void;
  readonly onChanged: () => void;
};

/** Errors over time as a small bar chart, with each day's par as a tick. Lower is better. */
const History = ({ history }: { history: readonly HistoryEntry[] }) => {
  const { t, error, date } = useI18n();
  const days = [...history].slice(0, 30).reverse();
  if (days.length === 0) return null;
  const max = Math.max(2, ...days.map((d) => Math.max(d.error, d.par ?? 0)));
  const w = 300;
  const h = 90;
  const bw = w / Math.max(days.length, 10);
  return (
    <figure className="history">
      <figcaption className="eyebrow">{t('stats.history')}</figcaption>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={t('stats.historyHelp')} preserveAspectRatio="none">
        {days.map((d, i) => {
          const bh = Math.max(2, (Math.min(d.error, max) / max) * (h - 4));
          const x = i * bw + bw * 0.15;
          const under = d.par !== null && d.error <= d.par;
          return (
            <g key={d.day}>
              <rect x={x} y={h - bh} width={bw * 0.7} height={bh} rx={1.5} className={under ? 'bar bar-good' : 'bar'}>
                <title>
                  #{d.day} · {date(d.day)} · {error(d.error)}
                  {d.par !== null ? ` (par ${error(d.par)})` : ''}
                </title>
              </rect>
              {d.par !== null && (
                <rect x={x - 1} y={h - (Math.min(d.par, max) / max) * (h - 4) - 1} width={bw * 0.7 + 2} height={2} className="par-tick" />
              )}
            </g>
          );
        })}
      </svg>
      <p className="muted small">{t('stats.historyHelp')}</p>
    </figure>
  );
};

export const StatsView = ({ state, muted, onToggleMute, onChanged }: Props) => {
  const i18n = useI18n();
  const { t } = i18n;
  const [prefs, setPrefs] = useDisplayPrefs();
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const loggedIn = state?.viewer != null;
  const [prevLoggedIn, setPrevLoggedIn] = useState(loggedIn);

  if (prevLoggedIn !== loggedIn) {
    setPrevLoggedIn(loggedIn);
    if (!loggedIn) {
      setStats(null);
      setError(null);
    }
  }

  useEffect(() => {
    if (!loggedIn) return;
    let alive = true;
    api
      .stats()
      .then((s) => {
        if (alive) {
          setStats(s);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (alive) setError(toFailure(err).message);
      });
    return () => {
      alive = false;
    };
  }, [loggedIn, attempt]);

  const savePrefs = useCallback(
    async (p: { hidden?: boolean; badge?: AchievementId | null }) => {
      setBusy(true);
      try {
        const res = await api.prefs(p);
        setStats((s) => (s ? { ...s, hidden: res.hidden, badge: res.badge } : s));
        showToast(t('settings.saved'));
        onChanged();
      } catch (err) {
        showToast(toFailure(err).message);
      } finally {
        setBusy(false);
      }
    },
    [t, onChanged]
  );

  const toggleReminders = useCallback(
    async (on: boolean) => {
      setBusy(true);
      try {
        const res = await api.reminders(on);
        setStats((s) => (s ? { ...s, reminders: res.reminders } : s));
        showToast(t('settings.saved'));
      } catch (err) {
        showToast(toFailure(err).message);
      } finally {
        setBusy(false);
      }
    },
    [t]
  );

  const deleteAll = useCallback(async () => {
    setConfirmDelete(false);
    setBusy(true);
    try {
      await api.deleteMe();
      showToast(t('settings.deleted'));
      setAttempt((n) => n + 1);
      onChanged();
    } catch (err) {
      showToast(toFailure(err).message);
    } finally {
      setBusy(false);
    }
  }, [t, onChanged]);

  const settings = (
    <section className="card settings" aria-labelledby="settings-title">
      <h2 id="settings-title" className="eyebrow">
        {t('settings.title')}
      </h2>
      <Switch
        checked={!muted}
        label={t('settings.sound')}
        onChange={() => onToggleMute()}
      />
      <label className="field">
        <span>{t('settings.language')}</span>
        <select
          value={i18n.choice ?? ''}
          onChange={(e) => {
            const v = e.target.value;
            i18n.setLocale((LOCALES as readonly string[]).includes(v) ? (v as Locale) : null);
          }}
        >
          <option value="">Auto ({LOCALE_NAMES[i18n.locale]})</option>
          {LOCALES.map((l) => (
            <option key={l} value={l}>
              {LOCALE_NAMES[l]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>{t('settings.palette')}</span>
        <select
          value={prefs.palette}
          onChange={(e) => setPrefs({ palette: e.target.value as BoardPalette })}
        >
          <option value="classic">{t('settings.paletteClassic')}</option>
          <option value="high-contrast">{t('settings.paletteContrast')}</option>
          <option value="colorblind">{t('settings.paletteColorblind')}</option>
        </select>
      </label>
      <Switch
        checked={prefs.precisionHud}
        label={t('settings.precisionHud')}
        onChange={(v) => setPrefs({ precisionHud: v })}
      />
      {stats && (
        <>
          <Switch checked={stats.hidden} disabled={busy} label={t('settings.hidden')} onChange={(v) => void savePrefs({ hidden: v })} />
          <Switch
            checked={stats.reminders}
            disabled={busy || (!state?.config.reminders && !stats.reminders)}
            label={t('settings.reminders')}
            onChange={(v) => void toggleReminders(v)}
          />
          {!state?.config.reminders && <p className="muted small">{t('settings.remindersOff')}</p>}
          <button type="button" className="btn btn-danger btn-small" disabled={busy} onClick={() => setConfirmDelete(true)}>
            {t('settings.delete')}
          </button>
        </>
      )}
    </section>
  );

  if (!loggedIn) {
    return (
      <div className="view">
        <div className="pane-state">
          <p>{t('stats.login')}</p>
          <button type="button" className="btn btn-primary" onClick={() => showLoginPrompt()}>
            {t('cut.login')}
          </button>
        </div>
        {settings}
      </div>
    );
  }

  const owned = new Map(stats?.achievements.map((a) => [a.id, a.day]) ?? []);

  return (
    <div className="view">
      <Pane
        loading={!stats && !error}
        error={error}
        onRetry={() => {
          setError(null);
          setAttempt((n) => n + 1);
        }}
        retryLabel={t('action.retry')}
      >
        {stats && (
          <>
            <section className="card" aria-labelledby="stats-title">
              <span className="tape" aria-hidden="true" />
              <h2 id="stats-title" className="eyebrow">
                {t('stats.title')}
              </h2>
              <div className="stat-row">
                <Stat value={`🔥 ${stats.stats.streak}`} label={t('stats.streak')} />
                <Stat value={stats.stats.best} label={t('stats.best')} />
                <Stat value={stats.stats.plays} label={t('stats.plays')} />
                <Stat value={`🗡️ ${stats.stats.blades}`} label={t('stats.blades')} />
              </div>
              <p className="muted small">{t('stats.bladesHelp')}</p>
              <div className="blade-progress" aria-label={t('stats.blades')}>
                <span className="blade-pips" aria-hidden="true">
                  {Array.from({ length: 7 }, (_, i) => {
                    const filledCount = stats.stats.blades >= 2 ? 7 : Math.max(0, Math.min(7, 7 - stats.stats.nextBladeIn));
                    const filled = i < filledCount;
                    return <span key={i} className={filled ? 'blade-pip is-on' : 'blade-pip'} />;
                  })}
                </span>
                <span className="muted small">
                  {stats.stats.blades >= 2
                    ? t('streak.bladesFull')
                    : i18n.plural('streak.nextBlade', stats.stats.nextBladeIn)}
                </span>
              </div>
              {stats.week && (
                <p className="small">
                  {t('stats.week', { rank: stats.week.rank, players: stats.week.players, points: stats.week.points })}
                </p>
              )}
              {stats.season && (
                <p className="small">
                  {t('stats.season', { rank: stats.season.rank, players: stats.season.players, points: stats.season.points })}
                </p>
              )}
              {stats.history.length === 0 ? <p className="muted">{t('stats.empty')}</p> : <History history={stats.history} />}
            </section>

            {stats.byRule.length > 0 && (
              <section className="card" aria-labelledby="byrule-title">
                <h2 id="byrule-title" className="eyebrow">
                  {t('stats.byRule')}
                </h2>
                <ul className="by-rule">
                  {stats.byRule.map((r) => (
                    <li key={r.ruleId}>
                      <span>{i18n.ruleTitle(r.ruleId, RULES[r.ruleId].title)}</span>
                      <span className="muted">{i18n.plural('boards.plays', r.plays)}</span>
                      <strong>{t('stats.avg', { error: i18n.error(r.average) })}</strong>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="card" aria-labelledby="badges-title">
              <h2 id="badges-title" className="eyebrow">
                {t('stats.badges')} · {owned.size}/{ACHIEVEMENTS.length}
              </h2>
              <ul className="badges">
                {ACHIEVEMENTS.map((a) => {
                  const day = owned.get(a.id);
                  const [name, description] = i18n.badge(a.id, [a.title, a.description]);
                  const inFlair = stats.badge === a.id;
                  return (
                    <li key={a.id} className={day === undefined ? 'badge is-locked' : 'badge'}>
                      <span className="badge-emoji" aria-hidden="true">
                        {a.emoji}
                      </span>
                      <span className="badge-text">
                        <strong>{name}</strong>
                        <span>{day === undefined ? `${t('stats.locked')} · ${description}` : description}</span>
                      </span>
                      {day !== undefined && (
                        <button
                          type="button"
                          className="toggle"
                          aria-pressed={inFlair}
                          disabled={busy}
                          onClick={() => void savePrefs({ badge: inFlair ? null : a.id })}
                        >
                          {inFlair ? t('stats.inFlair') : t('stats.useFlair')}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}
      </Pane>
      {settings}
      <ConfirmSheet
        open={confirmDelete}
        focusCancel
        title={t('settings.delete')}
        body={t('settings.deleteBody')}
        confirmLabel={t('settings.deleteGo')}
        cancelLabel={t('action.cancel')}
        onConfirm={() => void deleteAll()}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
};
