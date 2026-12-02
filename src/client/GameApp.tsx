import { useCallback, useEffect, useMemo, useState } from 'react';
import type { StateResponse } from '../shared/api';
import { puzzleForDay } from '../shared/puzzle';
import { isRuleId } from '../shared/rules';
import { ApiFailure, api, toFailure } from './lib/api';
import { isMuted, setMuted } from './lib/feedback';
import type { MessageKey } from './lib/i18n';
import { postDay, postRule } from './lib/platform';
import { syncDomPalette, useDisplayPrefs } from './lib/prefs';
import { useI18n } from './lib/i18nContext';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { TutorialModal } from './ui/TutorialModal';
import { MuteIcon, Wordmark } from './ui/bits';
import { ArchiveView } from './views/ArchiveView';
import { BoardsView } from './views/BoardsView';
import { ModView } from './views/ModView';
import { ShapesView } from './views/ShapesView';
import { StatsView } from './views/StatsView';
import { TodayView } from './views/TodayView';

type Tab = 'today' | 'stats' | 'boards' | 'archive' | 'shapes' | 'mod';

const TAB_LABELS: Readonly<Record<Tab, MessageKey>> = {
  today: 'tab.today',
  stats: 'tab.stats',
  boards: 'tab.boards',
  archive: 'tab.archive',
  shapes: 'tab.shapes',
  mod: 'tab.mod',
};

const TAB_ICONS: Readonly<Record<Tab, string>> = {
  today: '✂️',
  stats: '🔥',
  boards: '🏆',
  archive: '🧪',
  shapes: '🎨',
  mod: '🛠️',
};

export const GameApp = () => {
  const { t } = useI18n();
  const [state, setState] = useState<StateResponse | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>('today');
  const [muted, setMutedState] = useState(isMuted);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [prefs] = useDisplayPrefs();

  useEffect(() => {
    syncDomPalette(prefs.palette);
  }, [prefs.palette]);

  useEffect(() => {
    let alive = true;
    api
      .state()
      .then((next) => {
        if (!alive) return;
        setState(next);
        setFailure(null);
      })
      .catch((err: unknown) => {
        if (alive) setFailure(toFailure(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setLoading(true);
    setFailure(null);
    setAttempt((n) => n + 1);
  }, []);

  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      setState(await api.state());
      return true;
    } catch {
      // Keep showing what we have; the next refresh will try again.
      return false;
    }
  }, []);

  const toggleMute = useCallback(() => {
    setMutedState((prev) => {
      const next = !prev;
      setMuted(next);
      return next;
    });
  }, []);

  // Before the state arrives, draw the generated puzzle from the post's data so the board appears at once.
  const fallbackPuzzle = useMemo(() => {
    const day = postDay();
    if (!day) return null;
    const rule = postRule();
    return puzzleForDay(day, rule && isRuleId(rule) ? rule : undefined);
  }, []);

  const tabs: Tab[] = ['today', 'stats', 'boards', 'archive'];
  if (state?.config.communityShapes) tabs.push('shapes');
  if (state?.viewer?.isMod) tabs.push('mod');
  const activeTab: Tab = tab === 'mod' && !state?.viewer?.isMod ? 'today' : tab;
  const day = state?.day ?? fallbackPuzzle?.day ?? null;

  return (
    <main className={`app tab-${activeTab}`} data-palette={prefs.palette}>
      <header className="topbar">
        <div className="brand">
          <Wordmark />
          {day !== null && <span className="puzzle-no">#{day}</span>}
          {state?.stats && state.stats.streak > 0 && (
            <span className="streak" title={t('stats.streak')}>
              🔥 {state.stats.streak}
              {state.stats.blades > 0 && <span className="blades"> 🗡️{state.stats.blades}</span>}
            </span>
          )}
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="icon-btn icon-btn-chalk"
            aria-label={t('tutorial.open')}
            title={t('tutorial.open')}
            onClick={() => setTutorialOpen(true)}
          >
            ?
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-chalk"
            aria-label={t('settings.sound')}
            aria-pressed={!muted}
            onClick={toggleMute}
          >
            <MuteIcon muted={muted} />
          </button>
        </div>
      </header>

      {state?.config.banner && (
        <p className="banner banner-mod" role="note">
          📌 {state.config.banner}
        </p>
      )}

      <nav className="tabs" aria-label="One Cut">
        {tabs.map((k) => (
          <button key={k} type="button" className="tab" aria-current={activeTab === k ? 'page' : undefined} onClick={() => setTab(k)}>
            <span aria-hidden="true">{TAB_ICONS[k]}</span>
            <span className="tab-label">{t(TAB_LABELS[k])}</span>
          </button>
        ))}
      </nav>

      <ErrorBoundary key={activeTab} where={`tab:${activeTab}`} message={t('error.boundary')} reloadLabel={t('error.reload')}>
        {activeTab === 'today' && (
          <TodayView
            state={state}
            loading={loading}
            failure={failure}
            fallbackPuzzle={fallbackPuzzle}
            onState={setState}
            onRetry={retry}
            refresh={refresh}
            onOpenTutorial={() => setTutorialOpen(true)}
          />
        )}
        {activeTab === 'stats' && <StatsView state={state} muted={muted} onToggleMute={toggleMute} onChanged={() => void refresh()} />}
        {activeTab === 'boards' && <BoardsView />}
        {activeTab === 'archive' && <ArchiveView loggedIn={state?.viewer != null} grades={state?.config.grades} />}
        {activeTab === 'shapes' && (
          <ShapesView
            loggedIn={state?.viewer != null}
            enabled={state?.config.communityShapes ?? false}
            shapeDay={state?.config.shapeOfWeekDay ?? 4}
          />
        )}
        {activeTab === 'mod' && state?.viewer?.isMod && <ModView onChanged={() => void refresh()} />}
      </ErrorBoundary>
      {tutorialOpen && <TutorialModal open onClose={() => setTutorialOpen(false)} />}
    </main>
  );
};
