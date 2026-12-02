import '../client/index.css';
import './preview.css';

import { StrictMode, useEffect, useReducer, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { dayNumberAt, shortDate } from '../shared/day';
import type { CutLine } from '../shared/geometry';
import { puzzleForDay, sampleCut } from '../shared/puzzle';
import { createGame, keys } from '../server/core/game';
import { createMemoryRedis } from '../server/core/memoryRedis';
import { app } from '../server/app';
import { GameApp } from '../client/GameApp';
import { SplashApp } from '../client/SplashApp';
import { I18nProvider } from '../client/lib/I18nProvider';
import { world } from './world';

// Route the game's API calls to the real server code, running right here.
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw, window.location.href);
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/internal/')) {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        window.clearTimeout(timer);
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      };
      const timer = window.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, 150 + Math.random() * 200);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    // Always hand the router an http URL: opened from disk, the page's own URL is file://.
    const targetUrl = new URL(url.pathname + url.search, 'http://preview.local');
    const baseReq = input instanceof Request ? new Request(targetUrl, input) : new Request(targetUrl, init);
    const req = input instanceof Request && init ? new Request(baseReq, init) : baseReq;
    return app.fetch(req);
  }
  return realFetch(input, init);
};

const SAMPLE_NAMES = [
  'origami_otter',
  'papercut_pete',
  'scissor_sis',
  'glue_stick_gus',
  'crafty_kat',
  'snip_snap',
  'ruler_rae',
  'xacto_alex',
  'confetti_cal',
  'fold_line_flo',
];
let sampleCount = 0;

/** Gaussian-ish noise in [-1, 1]. */
const noise = (): number => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

/** Makes believable sample cuts: good cuts at random angles, nudged by a shaky hand. */
const addSampleCuts = async (n: number, day = world.context.postData?.day ?? 1, redis = world.redis, sub = world.context.subredditName): Promise<void> => {
  const puzzle = puzzleForDay(day);
  const game = createGame({ redis, log: () => undefined });
  const shaky = (line: CutLine, amount: number): CutLine => {
    if (puzzle.rule.pin) return line; // the pin holds the line; the angle already wobbles
    const dx = noise() * amount;
    const dy = noise() * amount;
    return [line[0] + dx, line[1] + dy, line[2] + dx + noise() * amount, line[3] + dy + noise() * amount];
  };
  for (let i = 0; i < n; i++) {
    const skill = 0.004 + Math.random() ** 2 * 0.06;
    const lines = sampleCut(puzzle, Math.random() * Math.PI, Math.random() < 0.5, noise() * skill * 3).map((l) => shaky(l, skill));
    sampleCount++;
    const userId = `t2_sample${sampleCount}`;
    const name = `${SAMPLE_NAMES[sampleCount % SAMPLE_NAMES.length] ?? 'sample'}_${sampleCount}`;
    // They "opened" the puzzle a minute ago, like a real player.
    await redis.hSet(keys.seen(day), { [userId]: String(Date.now() - 60_000) });
    await game.submitCut({ day, player: { userId, username: name, snoovatar: null, eligible: true }, lines, subredditName: sub });
  }
  if (redis === world.redis) world.log('sample', `Added ${n} sample cuts to #${day}`);
};

/** Yesterday's league: a few made-up communities, plus ours if it had enough players. */
const seedLeague = async (): Promise<void> => {
  const yesterday = TODAY - 1;
  if (yesterday < 1) return;
  for (const sub of ['papercraft', 'geometry', 'origami', 'puzzles', 'teachers']) {
    const redis = createMemoryRedis(() => Date.now(), world.redis.global);
    await addSampleCuts(6 + Math.floor(Math.random() * 20), yesterday, redis, sub);
    await createGame({ redis, log: () => undefined }).summarizeDay(yesterday, sub);
  }
  await addSampleCuts(12, yesterday);
  await createGame({ redis: world.redis, log: () => undefined }).summarizeDay(yesterday, world.context.subredditName);
  world.log('sample', `Seeded yesterday’s league (#${yesterday}) with 6 communities`);
};

const resetDay = async (): Promise<void> => {
  const day = world.context.postData?.day ?? 1;
  await world.redis.del(
    keys.cuts(day),
    keys.scores(day),
    keys.podium(day),
    keys.heat(day),
    keys.shared(day),
    keys.final(day),
    keys.crowdCache(day)
  );
  world.log('reset', `Cleared every cut on #${day}`);
};

const resetMe = async (): Promise<void> => {
  const day = world.context.postData?.day ?? 1;
  const me = world.context.userId ?? 't2_you';
  await world.redis.hDel(keys.cuts(day), [me]);
  await world.redis.hDel(keys.shared(day), [me]);
  await world.redis.zRem(keys.scores(day), [me]);
  await world.redis.zRem(keys.podium(day), [me]);
  await world.redis.del(keys.crowdCache(day));
  world.log('reset', `Removed your cut on #${day} (your lines stay in the heatmap)`);
};

const runDailyJob = async (): Promise<void> => {
  const res = await window.fetch('/internal/scheduler/daily-puzzle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  world.log('job', `Daily job finished (${res.status})`);
};

const TODAY = dayNumberAt(Date.now());

const Shell = () => {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [version, setVersion] = useState(0);
  useEffect(() => world.subscribe(rerender), []);
  const today = TODAY;
  const day = world.context.postData?.day ?? today;
  const loggedIn = Boolean(world.context.userId);
  const reload = (): void => setVersion((v) => v + 1);
  const days = Array.from({ length: Math.min(today, 21) }, (_, i) => today - i);

  return (
    <div className="preview-shell">
      <aside className="preview-bar" aria-label="Preview controls">
        <div className="preview-title">
          <strong>One Cut · local preview</strong>
          <span>Reddit is simulated here. Nothing is posted.</span>
        </div>
        <label className="preview-field">
          Puzzle
          <select
            value={day}
            onChange={(e) => {
              const d = Number(e.target.value);
              world.setDay(d, puzzleForDay(d).rule.id);
              reload();
            }}
          >
            {days.map((d) => (
              <option key={d} value={d}>
                #{d} · {shortDate(d)} · {puzzleForDay(d).rule.title}
                {puzzleForDay(d).title ? ` · ${puzzleForDay(d).title}` : ''}
                {d === today ? ' (today)' : ''}
              </option>
            ))}
          </select>
        </label>
        <div className="preview-seg" role="group" aria-label="View">
          <button type="button" aria-pressed={world.view === 'post'} onClick={() => world.setView('post')}>
            Feed post
          </button>
          <button type="button" aria-pressed={world.view === 'game'} onClick={() => world.setView('game')}>
            Full game
          </button>
        </div>
        <div className="preview-actions">
          <button type="button" onClick={() => void addSampleCuts(25).then(reload)}>
            Add 25 sample cuts
          </button>
          <button type="button" onClick={() => void resetMe().then(reload)}>
            Undo my cut
          </button>
          <button type="button" onClick={() => void resetDay().then(reload)}>
            Clear this puzzle
          </button>
          <button
            type="button"
            onClick={() => {
              world.setLoggedIn(!loggedIn);
              reload();
            }}
          >
            {loggedIn ? 'Log out' : 'Log in'}
          </button>
          <button type="button" onClick={() => void runDailyJob().then(reload)}>
            Run the 00:00 UTC job
          </button>
          <button
            type="button"
            onClick={() => {
              world.isMod = !world.isMod;
              world.log('mod', world.isMod ? 'You are a moderator' : 'You are a regular player');
              void world.redis.del(keys.modCache(world.context.userId ?? 't2_you')).then(reload);
            }}
          >
            {world.isMod ? 'Stop being a mod' : 'Be a mod'}
          </button>
          <button
            type="button"
            onClick={() =>
              void (async () => {
                const cutIds = await world.redis.hKeys(keys.cuts(day));
                const challengerId = cutIds.find((id) => id !== world.context.userId) ?? cutIds[0];
                if (!challengerId) {
                  world.log('challenge', 'Add sample cuts first: the challenger needs a cut on this puzzle.');
                  return;
                }
                const rawCut = await world.redis.hGet(keys.cuts(day), challengerId);
                let challengerName = challengerId;
                if (rawCut) {
                  try {
                    const parsed = JSON.parse(rawCut) as { u?: unknown };
                    if (typeof parsed.u === 'string' && parsed.u) challengerName = parsed.u;
                  } catch {
                    // Keep fallback id
                  }
                }
                const sample = await createGame({ redis: world.redis, log: () => undefined }).createChallenge(day, {
                  userId: challengerId,
                  username: challengerName,
                  snoovatar: null,
                });
                if (!sample.ok) {
                  world.log('challenge', 'Add sample cuts first: the challenger needs a cut on this puzzle.');
                  return;
                }
                world.shareData = `ch:${sample.id}`;
                world.log('challenge', 'Opened the post from a friend’s challenge link');
                reload();
              })()
            }
          >
            Open a challenge link
          </button>
        </div>
        <section className="preview-log" aria-label="What the app asked Reddit to do">
          <h2>Reddit activity</h2>
          {world.events.length === 0 ? (
            <p>Posts, comments and flair the app creates show up here.</p>
          ) : (
            <ul>
              {world.events.map((e, i) => (
                <li key={`${e.at}-${i}`}>
                  <span className="preview-kind">{e.kind}</span>
                  <pre>{e.text}</pre>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>
      <div className={`preview-stage preview-${world.view}`}>
        {world.view === 'post' ? (
          <div className="preview-post">
            <div className="preview-post-meta">
              r/{world.context.subredditName} · u/onecut-daily · One Cut #{day}: {puzzleForDay(day).rule.title} ✂️
            </div>
            <div className="preview-post-frame" key={`post-${day}-${loggedIn}-${version}`}>
              <I18nProvider>
                <SplashApp />
              </I18nProvider>
            </div>
          </div>
        ) : (
          <div className="preview-game-frame" key={`game-${day}-${loggedIn}-${version}`}>
            <I18nProvider>
              <GameApp />
            </I18nProvider>
          </div>
        )}
      </div>
    </div>
  );
};

world.setDay(TODAY, puzzleForDay(TODAY).rule.id);
void seedLeague();
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Shell />
    </StrictMode>
  );
}
