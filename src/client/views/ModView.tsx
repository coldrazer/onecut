import { showToast } from '@devvit/web/client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ModOverviewResponse } from '../../shared/api';
import { DEFAULT_CONFIG, sanitizeConfig, type GameConfig } from '../../shared/config';
import { puzzleFromSpec, type PuzzleSpec } from '../../shared/puzzle';
import { RULES, RULE_IDS, isRuleId } from '../../shared/rules';
import { Board } from '../board/Board';
import { api, toFailure } from '../lib/api';
import { useI18n } from '../lib/i18nContext';
import { Pane, Spinner, Switch } from '../ui/bits';
import { OutlinePath } from './ShapesView';

const pct = (v: number | null): string => (v === null ? '–' : `${Math.round(v * 100)}%`);

const csvCell = (raw: string | number | null): string => {
  if (raw === null) return '';
  const s = String(raw);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[,"\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** Moderator dashboard: numbers, the schedule, shapes, flags, errors and settings, without redeploying. */
export const ModView = ({ onChanged }: { readonly onChanged?: (() => void) | undefined }) => {
  const i18n = useI18n();
  const { t } = i18n;
  const [data, setData] = useState<ModOverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<PuzzleSpec | null>(null);

  useEffect(() => {
    let alive = true;
    api.mod
      .overview(attempt > 0)
      .then((o) => {
        if (alive) {
          setData(o);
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

  const reload = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  const run = useCallback(
    async (key: string, action: () => Promise<unknown>, done?: string, mutates = true) => {
      setBusy(key);
      try {
        await action();
        if (done) showToast({ text: done, appearance: 'success' });
        if (mutates) {
          onChanged?.();
          reload();
        }
      } catch (err) {
        showToast(toFailure(err).message);
      } finally {
        setBusy(null);
      }
    },
    [onChanged, reload]
  );

  const previewPuzzle = useMemo(() => (preview ? puzzleFromSpec(preview) : null), [preview]);

  return (
    <div className="view mod">
      <Pane loading={!data && !error} error={error} onRetry={reload} retryLabel={t('action.retry')}>
        {data && (
          <>
            <section className="card">
              <span className="tape" aria-hidden="true" />
              <h2 className="eyebrow">{t('mod.days')}</h2>
              <div className="table-wrap">
                <table className="mod-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('mod.col.day')}</th>
                      <th scope="col">{t('mod.col.players')}</th>
                      <th scope="col">{t('mod.col.viewers')}</th>
                      <th scope="col">{t('mod.col.shares')}</th>
                      <th scope="col">{t('mod.col.par')}</th>
                      <th scope="col">{t('mod.col.d1')}</th>
                      <th scope="col">{t('mod.col.d7')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.days.map((d) => (
                      <tr key={d.day}>
                        <th scope="row">
                          #{d.day} <span className="muted">{i18n.ruleTitle(d.ruleId, RULES[d.ruleId].title)}</span>
                        </th>
                        <td>{d.players}</td>
                        <td>{d.viewers}</td>
                        <td>{d.shares}</td>
                        <td>{d.median === null ? '–' : i18n.error(d.median)}</td>
                        <td>{pct(d.d1)}</td>
                        <td>{pct(d.d7)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card">
              <div className="result-head">
                <h2 className="eyebrow">{t('mod.funnel')}</h2>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  onClick={() => {
                    const header = ['day', 'rule', 'players', 'viewers', 'shares', 'median', 'd1', 'd7'];
                    const rows = data.days.map((d) =>
                      [
                        d.day,
                        d.ruleId,
                        d.players,
                        d.viewers,
                        d.shares,
                        d.median ?? '',
                        d.d1 ?? '',
                        d.d7 ?? '',
                      ]
                        .map(csvCell)
                        .join(',')
                    );
                    const blob = new Blob([[header.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `onecut-stats-day-${data.today}.csv`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  {t('mod.exportCsv')}
                </button>
              </div>
              <div className="funnel-bars">
                <div className="funnel-row">
                  <span>{t('mod.col.viewers')}</span>
                  <strong>{data.funnel.viewers}</strong>
                </div>
                <div className="funnel-row">
                  <span>{t('mod.cutRate')}</span>
                  <strong>
                    {data.funnel.players} ({pct(data.funnel.cutRate)})
                  </strong>
                </div>
                <div className="funnel-row">
                  <span>{t('mod.shareRate')}</span>
                  <strong>
                    {data.funnel.shares} ({pct(data.funnel.shareRate)})
                  </strong>
                </div>
              </div>
              {data.ruleDifficulty.length > 0 && (
                <>
                  <h3 className="eyebrow">{t('mod.difficulty')}</h3>
                  <ul className="by-rule">
                    {data.ruleDifficulty.map((r) => (
                      <li key={r.ruleId}>
                        <span>{i18n.ruleTitle(r.ruleId, RULES[r.ruleId].title)}</span>
                        <span className="muted">{i18n.plural('crowd.cuts', r.totalPlayers)}</span>
                        <strong>{r.avgMedian === null ? '–' : i18n.error(r.avgMedian)}</strong>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <h3 className="eyebrow">{t('mod.recovery')}</h3>
              <div className="recovery-row">
                <button
                  type="button"
                  className="btn btn-paper btn-small"
                  disabled={busy !== null}
                  onClick={() =>
                    void run('rec-post', async () => {
                      const r = await api.mod.recover('post-today');
                      showToast({ text: r.message, appearance: 'success' });
                    })
                  }
                >
                  {busy === 'rec-post' ? <Spinner /> : t('mod.recoverPost')}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  disabled={busy !== null}
                  onClick={() =>
                    void run('rec-fin', async () => {
                      const r = await api.mod.recover('finalize-yesterday');
                      showToast({ text: r.message, appearance: 'success' });
                    })
                  }
                >
                  {busy === 'rec-fin' ? <Spinner /> : t('mod.recoverFinalize')}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  disabled={busy !== null}
                  onClick={() =>
                    void run('rec-flair', async () => {
                      const r = await api.mod.recover('sweep-flair');
                      showToast({ text: r.message, appearance: 'success' });
                    })
                  }
                >
                  {busy === 'rec-flair' ? <Spinner /> : t('mod.recoverFlair')}
                </button>
              </div>
            </section>

            <section className="card">
              <h2 className="eyebrow">{t('mod.upcoming')}</h2>
              <ul className="mod-list">
                {data.upcoming.map((u) => (
                  <li key={u.day}>
                    <span>
                      <strong>#{u.day}</strong> {i18n.date(u.day)} · {i18n.ruleTitle(u.ruleId, RULES[u.ruleId].title)}
                      {u.override && <span className="chip chip-ghost">{u.override}</span>}
                      {u.locked && <span className="chip chip-ghost">{t('mod.locked')}</span>}
                    </span>
                    <span className="row-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        disabled={busy !== null}
                        onClick={() =>
                          void run(`p${u.day}`, async () => setPreview((await api.mod.preview(u.day)).puzzle), undefined, false)
                        }
                      >
                        {t('mod.preview')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-paper btn-small"
                        disabled={busy !== null}
                        onClick={() =>
                          void run(`s${u.day}`, async () => setPreview((await api.mod.swap(u.day, 'next')).puzzle), t('mod.done'))
                        }
                      >
                        {busy === `s${u.day}` ? <Spinner /> : t('mod.swap')}
                      </button>
                      {u.override && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          disabled={busy !== null}
                          onClick={() =>
                            void run(`r${u.day}`, async () => setPreview((await api.mod.swap(u.day, 'reset')).puzzle), t('mod.done'))
                          }
                        >
                          {t('mod.reset')}
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {previewPuzzle && (
                <div className="mod-preview">
                  <Board puzzle={previewPuzzle} lines={[]} mode="preview" label={`Preview of puzzle ${previewPuzzle.day}`} />
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => setPreview(null)}>
                    {t('action.close')}
                  </button>
                </div>
              )}
            </section>

            <section className="card">
              <h2 className="eyebrow">
                {t('mod.pending')} · {data.pending.length}
              </h2>
              {data.pending.length === 0 ? (
                <p className="muted">{t('mod.noPending')}</p>
              ) : (
                <ul className="shape-review">
                  {data.pending.map((s) => (
                    <li key={s.id}>
                      <svg viewBox="0 0 1 1" className="shape-thumb" aria-hidden="true">
                        <OutlinePath points={s.outline} />
                      </svg>
                      <span className="archive-main">
                        <strong>{s.name}</strong>
                        <span className="muted small">
                          u/{s.username} · ▲ {i18n.plural('shapes.votes', s.votes)}
                        </span>
                      </span>
                      <span className="row-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-small"
                          disabled={busy !== null}
                          onClick={() => void run(`a${s.id}`, () => api.mod.review(s.id, 'approve'), t('mod.done'))}
                        >
                          {t('mod.approve')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          disabled={busy !== null}
                          onClick={() => void run(`x${s.id}`, () => api.mod.review(s.id, 'reject'))}
                        >
                          {t('mod.reject')}
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card">
              <h2 className="eyebrow">
                {t('mod.flags')} · {data.flags.length}
              </h2>
              <p className="muted small">{t('mod.flagsHelp')}</p>
              {data.flags.length === 0 ? (
                <p className="muted">{t('mod.noFlags')}</p>
              ) : (
                <ul className="mod-list">
                  {data.flags.map((f) => (
                    <li key={f.userId}>
                      <span>
                        <strong>u/{f.username}</strong> · #{f.day} · <span className="muted">{f.reason}</span>
                      </span>
                      <span className="row-actions">
                        <button
                          type="button"
                          className="btn btn-paper btn-small"
                          disabled={busy !== null}
                          onClick={() => void run(`c${f.userId}`, () => api.mod.flag(f.userId, 'clear'))}
                        >
                          {t('mod.clearFlag')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          disabled={busy !== null}
                          onClick={() => void run(`k${f.userId}`, () => api.mod.flag(f.userId, 'confirm'))}
                        >
                          {t('mod.confirmFlag')}
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <ConfigForm
              key={JSON.stringify(data.config)}
              config={data.config}
              saving={busy === 'config'}
              onSave={async (c) => {
                let saved: GameConfig | undefined;
                await run(
                  'config',
                  async () => {
                    saved = (await api.mod.saveConfig(c)).config;
                  },
                  t('mod.saved')
                );
                return saved;
              }}
            />

            <section className="card">
              <h2 className="eyebrow">{t('mod.errors')}</h2>
              {Object.entries(data.failures).length > 0 && (
                <p className="small">
                  {Object.entries(data.failures)
                    .map(([k, n]) => `${k}: ${n}`)
                    .join(' · ')}
                </p>
              )}
              {data.errors.length === 0 ? (
                <p className="muted">{t('mod.noErrors')}</p>
              ) : (
                <ul className="error-list">
                  {data.errors.slice(0, 25).map((e, i) => (
                    <li key={`${e.at}-${i}`}>
                      <span className="muted small">
                        {Number.isFinite(e.at) ? new Date(e.at).toISOString().slice(5, 16).replace('T', ' ') : '–'} · {e.kind} · {e.where}
                      </span>
                      <code>{e.message}</code>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </Pane>
    </div>
  );
};

type NumKey = 'minAccountDays' | 'minKarma' | 'leagueMinPlayers';

const numStringsFrom = (c: GameConfig): Record<NumKey, string> => ({
  minAccountDays: String(c.minAccountDays),
  minKarma: String(c.minKarma),
  leagueMinPlayers: String(c.leagueMinPlayers),
});

type FormProps = {
  readonly config: GameConfig;
  readonly saving: boolean;
  readonly onSave: (c: GameConfig) => Promise<GameConfig | undefined>;
};

const ConfigForm = ({ config, saving, onSave }: FormProps) => {
  const i18n = useI18n();
  const { t } = i18n;
  const [draft, setDraft] = useState<GameConfig>(config);
  const [numText, setNumText] = useState<Record<NumKey, string>>(() => numStringsFrom(config));
  const [gradeText, setGradeText] = useState<string[]>(() => config.grades.map(String));

  const applyConfig = (next: GameConfig): void => {
    setDraft(next);
    setNumText(numStringsFrom(next));
    setGradeText(next.grades.map(String));
  };

  const set = <K extends keyof GameConfig>(k: K, v: GameConfig[K]): void => setDraft((d) => ({ ...d, [k]: v }));
  const numberField = (k: NumKey, label: string) => (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        min={k === 'leagueMinPlayers' ? 1 : 0}
        value={numText[k]}
        onChange={(e) => {
          const raw = e.target.value;
          setNumText((prev) => ({ ...prev, [k]: raw }));
          if (raw.trim() === '') return;
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) set(k, parsed);
        }}
      />
    </label>
  );
  return (
    <section className="card">
      <h2 className="eyebrow">{t('mod.settings')}</h2>
      <form
        className="config-form"
        onSubmit={(e) => {
          e.preventDefault();
          const sanitized = sanitizeConfig(draft);
          void onSave(sanitized).then((saved) => applyConfig(saved ?? sanitized));
        }}
      >
        <label className="field">
          <span>{t('mod.banner')}</span>
          <input type="text" maxLength={140} value={draft.banner} onChange={(e) => set('banner', e.target.value)} />
        </label>
        <label className="field">
          <span>{t('mod.titleTemplate')}</span>
          <input type="text" maxLength={120} value={draft.titleTemplate} onChange={(e) => set('titleTemplate', e.target.value)} />
          <small className="muted">{'{n} {rule} {date}'}</small>
        </label>
        <fieldset className="field">
          <legend>{t('mod.week')}</legend>
          <div className="week-grid">
            {draft.week.map((rule, i) => (
              <label key={i}>
                <span>{i18n.weekday(i).slice(0, 3)}</span>
                <select
                  value={rule}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!isRuleId(v)) return;
                    const week = [...draft.week];
                    week[i] = v;
                    set('week', week);
                  }}
                >
                  {RULE_IDS.map((id) => (
                    <option key={id} value={id}>
                      {i18n.ruleTitle(id, RULES[id].title)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="field">
          <legend>{t('mod.grades')}</legend>
          <div className="grade-grid">
            {draft.grades.map((g, i) => (
              <label key={i}>
                <span>{i18n.grade((['flawless', 'surgical', 'sharp', 'steady', 'wobbly'] as const)[i] ?? 'wobbly')}</span>
                <input
                  type="number"
                  step="0.05"
                  min="0.01"
                  value={gradeText[i] ?? String(g)}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setGradeText((prev) => prev.map((v, idx) => (idx === i ? raw : v)));
                    if (raw.trim() === '') return;
                    const parsed = Number(raw);
                    if (!Number.isFinite(parsed)) return;
                    const grades = [...draft.grades] as [number, number, number, number, number];
                    grades[i] = parsed;
                    set('grades', grades);
                  }}
                />
              </label>
            ))}
          </div>
        </fieldset>
        <div className="field-row">
          {numberField('minAccountDays', t('mod.minAge'))}
          {numberField('minKarma', t('mod.minKarma'))}
          {numberField('leagueMinPlayers', t('mod.leagueMin'))}
        </div>
        <label className="field">
          <span>{t('mod.shapeDay')}</span>
          <select value={draft.shapeOfWeekDay} onChange={(e) => set('shapeOfWeekDay', Number(e.target.value))}>
            {Array.from({ length: 7 }, (_, i) => (
              <option key={i} value={i}>
                {i18n.weekday(i)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="field">
          <legend>{t('mod.toggles')}</legend>
          <Switch checked={draft.weeklyRecap} label={t('mod.recap')} onChange={(v) => set('weeklyRecap', v)} />
          <Switch checked={draft.seasonPost} label={t('mod.seasonPost')} onChange={(v) => set('seasonPost', v)} />
          <Switch checked={draft.reminders} label={t('mod.reminders')} onChange={(v) => set('reminders', v)} />
          <Switch checked={draft.communityShapes} label={t('mod.communityShapes')} onChange={(v) => set('communityShapes', v)} />
        </fieldset>
        <div className="controls-row">
          <button type="button" className="btn btn-ghost" onClick={() => applyConfig(DEFAULT_CONFIG)}>
            {t('mod.reset')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving && <Spinner />}
            {t('action.save')}
          </button>
        </div>
      </form>
    </section>
  );
};
