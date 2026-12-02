import { useEffect, useState } from 'react';
import type { BoardEntry, BoardsResponse } from '../../shared/api';
import { api, toFailure } from '../lib/api';
import { useI18n } from '../lib/i18nContext';
import { Pane } from '../ui/bits';

type Tab = 'week' | 'season' | 'league';

const monthName = (key: string, locale: string): string => {
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) return key;
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
};

const Entries = ({ entries }: { entries: readonly BoardEntry[] }) => {
  const i18n = useI18n();
  const { t } = i18n;
  if (entries.length === 0) return <p className="muted">{t('boards.empty')}</p>;
  return (
    <ol className="board-list">
      {entries.map((e, i) => (
        <li key={`${e.rank}-${e.username}-${i}`} className={e.me ? 'is-me' : undefined}>
          <span className="podium-rank">{e.rank}</span>
          <span className="podium-name">
            {e.anonymous ? t('crowd.anon') : e.username}
            {e.me && <span className="chip chip-ghost">{t('boards.you')}</span>}
          </span>
          <span className="muted small">{i18n.plural('boards.plays', e.plays)}</span>
          <strong className="podium-score">{t('boards.pts', { points: i18n.number(e.points) })}</strong>
        </li>
      ))}
    </ol>
  );
};

export const BoardsView = () => {
  const i18n = useI18n();
  const { t } = i18n;
  const [data, setData] = useState<BoardsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>('week');

  useEffect(() => {
    let alive = true;
    api
      .boards()
      .then((b) => {
        if (alive) {
          setData(b);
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

  const tabs = ['week', 'season', 'league'] as const;

  return (
    <div className="view">
      <div className="segmented" role="tablist">
        {tabs.map((k, idx) => (
          <button
            key={k}
            id={`boards-tab-${k}`}
            type="button"
            role="tab"
            aria-selected={tab === k}
            aria-controls={`boards-panel-${k}`}
            tabIndex={tab === k ? 0 : -1}
            className="toggle"
            onClick={() => setTab(k)}
            onKeyDown={(e) => {
              let next = -1;
              if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
              else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
              else if (e.key === 'Home') next = 0;
              else if (e.key === 'End') next = tabs.length - 1;
              if (next < 0) return;
              const target = tabs[next];
              if (!target) return;
              e.preventDefault();
              setTab(target);
              e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            }}
          >
            {t(`boards.${k}`)}
          </button>
        ))}
      </div>
      <Pane
        loading={!data && !error}
        error={error}
        onRetry={() => {
          setError(null);
          setAttempt((n) => n + 1);
        }}
        retryLabel={t('action.retry')}
      >
        {data && (
          <section className="card" role="tabpanel" id={`boards-panel-${tab}`} aria-labelledby={`boards-tab-${tab}`}>
            <span className="tape" aria-hidden="true" />
            {tab === 'week' && (
              <>
                <h2 className="eyebrow">{t('boards.weekRange', { from: data.week.fromDay, to: data.week.toDay })}</h2>
                <Entries entries={data.week.entries} />
              </>
            )}
            {tab === 'season' && (
              <>
                <h2 className="eyebrow">{monthName(data.season.key, i18n.locale)}</h2>
                <Entries entries={data.season.entries} />
              </>
            )}
            {tab === 'league' && (
              <>
                <p className="muted small">{t('boards.leagueHelp', { day: data.league.day, min: data.league.minPlayers })}</p>
                {data.league.entries.length === 0 ? (
                  <p className="muted">{t('boards.leagueEmpty')}</p>
                ) : (
                  <ol className="board-list">
                    {data.league.entries.map((e) => (
                      <li key={e.subredditName} className={e.mine ? 'is-me' : undefined}>
                        <span className="podium-rank">{e.rank}</span>
                        <span className="podium-name">r/{e.subredditName}</span>
                        <span className="muted small">{i18n.plural('boards.plays', e.players)}</span>
                        <strong className="podium-score">{t('boards.median', { error: i18n.error(e.median) })}</strong>
                      </li>
                    ))}
                  </ol>
                )}
                {data.league.mine && !data.league.entries.some((e) => e.mine) && (
                  <p className="small">
                    {t('boards.yours')}: #{data.league.mine.rank} · {t('boards.median', { error: i18n.error(data.league.mine.median) })}
                  </p>
                )}
              </>
            )}
          </section>
        )}
      </Pane>
    </div>
  );
};
