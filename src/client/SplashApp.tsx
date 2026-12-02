import { requestExpandedMode } from '@devvit/web/client';
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import type { StateResponse } from '../shared/api';
import { msUntilNextDay } from '../shared/day';
import type { CutLine } from '../shared/geometry';
import { puzzleForDay, puzzleFromSpec } from '../shared/puzzle';
import { gradeFor, isRuleId } from '../shared/rules';
import { api } from './lib/api';
import { duration, useNow } from './lib/format';
import { syncDomPalette, useDisplayPrefs } from './lib/prefs';
import { postDay, postRule } from './lib/platform';
import { useI18n } from './lib/i18nContext';
import { Board } from './board/Board';
import { Chip, ScissorsIcon, Spinner, Wordmark } from './ui/bits';

const EMPTY_LINES: readonly CutLine[] = [];

const SplashTimeLeft = () => {
  const { t } = useI18n();
  const now = useNow(30_000);
  return <>{t('splash.left', { time: duration(msUntilNextDay(now)) })}</>;
};

/** The inline post in the feed: today's paper, the rule and a button into the game. */
export const SplashApp = () => {
  const i18n = useI18n();
  const { t } = i18n;
  const [prefs] = useDisplayPrefs();
  const [state, setState] = useState<StateResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    syncDomPalette(prefs.palette);
  }, [prefs.palette]);

  useEffect(() => {
    let alive = true;
    api
      .state()
      .then((s) => {
        if (alive) setState(s);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const puzzle = useMemo(() => {
    if (state) return puzzleFromSpec(state.puzzle);
    const day = postDay();
    if (!day) return null;
    const rule = postRule();
    return puzzleForDay(day, rule && isRuleId(rule) ? rule : undefined);
  }, [state]);

  const open = (e: MouseEvent<HTMLButtonElement>): void => {
    requestExpandedMode(e.nativeEvent, 'game');
  };

  if (!puzzle) {
    return (
      <main className="splash splash-center" data-palette={prefs.palette}>
        <Wordmark />
        {failed ? <p className="muted">{t('load.fail')}</p> : <Spinner />}
      </main>
    );
  }

  const mine = state?.mine ?? null;
  const isToday = state !== null && state.day === state.today;
  const grade = mine ? gradeFor(mine.error, state?.config.grades) : null;
  const players = state?.players ?? 0;
  const par = state?.par ?? null;
  const topPct = mine && mine.percentile !== null && mine.percentile > 0 ? Math.max(1, 100 - mine.percentile) : null;
  return (
    <main className="splash" data-palette={prefs.palette}>
      <header className="splash-head">
        <Wordmark size="sm" />
        <span className="puzzle-no">#{puzzle.day}</span>
        <span className="muted small">{i18n.date(puzzle.day)}</span>
      </header>
      <div className="splash-board">
        <Board
          puzzle={puzzle}
          lines={mine?.lines ?? EMPTY_LINES}
          mode="preview"
          palette={prefs.palette}
          label={`${puzzle.title ?? ''} ${puzzle.paper.name} ${puzzle.family}`.trim()}
        />
      </div>
      <section className="splash-info">
        <Chip tone="accent">{i18n.ruleTitle(puzzle.rule.id, puzzle.rule.title)}</Chip>
        <p className="splash-instruction">{i18n.ruleInstruction(puzzle.rule.id, puzzle.rule.instruction)}</p>
        {mine && grade ? (
          <p className="splash-mine">
            <strong>{t('result.off', { error: i18n.error(mine.error) })}</strong> · {i18n.grade(grade.id)} ·{' '}
            {t('result.rank', { rank: i18n.number(mine.rank), players: i18n.number(players) })}
            {topPct !== null && ` · ${t('splash.topPct', { pct: topPct })}`}
          </p>
        ) : isToday && state.stats?.atRisk ? (
          <p className="splash-urgent">{t('splash.keepStreak', { streak: state.stats.streak })}</p>
        ) : null}
        <button type="button" className="btn btn-primary btn-wide" onClick={open}>
          <ScissorsIcon />
          {mine ? t('crowd.title', { sub: state?.subredditName ?? '' }) : puzzle.rule.lines === 2 ? t('cut.lockInBoth') : t('cut.lockIn')}
        </button>
        <p className="muted small">
          {state === null ? (
            ' '
          ) : (
            <>
              {[
                players === 0 ? t('cut.nobody') : i18n.plural('cut.count', players),
                par !== null ? t('splash.par', { par: i18n.error(par) }) : null,
                !mine && isToday && state.stats && state.stats.streak > 0 && !state.stats.atRisk
                  ? t('result.streak', { streak: state.stats.streak })
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              {isToday && (
                <>
                  {' · '}
                  <SplashTimeLeft />
                </>
              )}
            </>
          )}
        </p>
      </section>
    </main>
  );
};
