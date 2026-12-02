# Architecture

## Pieces

```
            Reddit post (Devvit Web)
 ┌───────────────────────────────────────────────┐
 │ splash.html (inline)   game.html (expanded)    │  React + <canvas>, tabs
 │        │  fetch /api/*        │  realtime ◄─┐  │  src/client
 └────────┼──────────────────────┼─────────────┼──┘
          ▼                      ▼             │
     Hono server on Devvit  ── src/server/routes (api, mod, internal)
          │  context, reddit, settings, realtime, notifications
          │  (src/server/reddit.ts is the only file that talks to Reddit)
          ▼
     Game service  ── src/server/core/*.ts   (pure TS, takes a RedisLike)
          │
          ▼
     Devvit Redis: per subreddit, plus a global scope for the league

 src/shared: geometry, shapes, holidays, rules, achievements, config,
             scoring, heatmap bins, share text. Used by the client (drawing)
             and the server (authoritative scoring).
```

- **Shared, pure domain code** (`src/shared`). Seeded RNG → shape generator (or a holiday or community shape) → rule of the day → polygon clipping and scoring. No DOM, no Devvit, no I/O. The same functions draw the board and score the cut.
- **Game service** (`src/server/core`) holds all state logic against a small `RedisLike` interface. Devvit's `redis` satisfies it (checked by the compiler); so does `memoryRedis.ts`, used by tests, the offline scripts and the browser preview. `game.ts` composes the modules:

| Module | Owns |
|---|---|
| `store.ts` | Context, player stats (streaks, spare blades), cut records, failures |
| `puzzles.ts` | Moderator config, overrides, and the puzzle in play for a day (locked once posted) |
| `cuts.ts` | State, cutting, crowd cache, sharing, challenges, practice, archive |
| `progress.ts` | Aggregates (one transaction), badges, flair text, preferences, reminders |
| `boards.ts` | Weekly and monthly boards, the league, recap and season posts |
| `posts.ts` | Daily post claims, self-heal timing, end-of-day summary and results comment |
| `moderation.ts` | Seen times, cheat flags, account eligibility |
| `community.ts` | Shape submissions and review |
| `admin.ts` | Mod dashboard numbers, shape swaps, previews |
| `claims.ts` | Once-only work: claim, settle, release, stale takeover |
| `privacy.ts` | Deleting a player's data |
| `telemetry.ts` | Error log and repeated-failure alerts |

- **Devvit wiring** (`src/server/reddit.ts`, `routes/`) is thin: read context, check input with Zod, call the service, talk to Reddit.

## Why these choices

- **Canvas, not Phaser or three.js.** One board with polygons and lines. Canvas keeps the inline feed view small and gives exact control over the paper look.
- **Infinite cut lines, exact area by clipping.** Sutherland–Hodgman against half-planes works for concave shapes and holes, so client and server agree to floating-point precision.
- **Heatmap as Hough bins.** Each cut maps to (angle, distance from centre), bucketed 72 × 64. Per-day data stays bounded however many people play. Live updates send only the bins a new cut fell into.
- **Puzzles are locked when posted.** The post creation stores the full puzzle spec, so later changes to the schedule, a swap, or a new community shape can't change a puzzle people already played. Swaps are refused once anyone has cut.
- **Server-authoritative scoring.** The client sends only line endpoints; the server validates and recomputes everything, including the pin and "don't cross" rules.
- **Anti-cheat flags, never blocks.** A near-perfect cut within 4 seconds of opening (or with no open recorded), or a run of near-perfect cuts, is flagged: the player still sees their result, but stays off the podium and the crown until a moderator clears them.
- **Golden test for puzzles.** `puzzle.test.ts` fingerprints the first 40 puzzles. Changing the generator would silently change past puzzles, so the test fails. Bump the seed version in `puzzle.ts` instead.
- **Settings without redeploying.** The game config lives in Redis (`config`), edited from the Mod tab, cleaned by `sanitizeConfig` on every read and write.
- **Translations by id.** The server sends rule, grade and badge ids; the client names them in the player's language. Comments the app posts stay in English.

## Redis keys

Per subreddit unless marked global. `keys.ts` is the single source of truth.

| Key | Type | Contents | Expires |
|---|---|---|---|
| `config` | string | Moderator game config (JSON) | never |
| `puzzle:{day}` | hash | `postId`, `createdAt`, locked `spec`, `ruleId`, `title` | never |
| `override:{day}` | string | Swap or community shape for an unposted day | never |
| `post:{postId}` | string | Day number | never |
| `lock:post:{day}` | hash | Claim: lets exactly one caller create the day's post | 2 days |
| `heal:{day}` | string | Time of the last failed self-heal | 1 day |
| `cuts:{day}` | hash | userId → cut record (lines, pieces, error, points, time) | 400 days |
| `scores:{day}` | zset | userId → error, everyone | 400 days |
| `podium:{day}` | zset | userId → error, eligible and unflagged only | 400 days |
| `heat:{day}` | hash | `"theta.rho"` → count | 400 days |
| `seen:{day}` | hash | userId → first open (ms) | 400 days |
| `shared:{day}` | hash | userId → commentId (or `pending:<ms>`) | 400 days |
| `final:{day}` | hash | Results comment id, final median, players | never |
| `crowdcache:{day}` | string | Crowd JSON | 15 s |
| `user:{userId}` | hash | Stats: streak, best, plays, blades, badge, prefs, eligibility, trophy, flag | never |
| `hist:{userId}` | zset | day → error | 400 days |
| `ach:{userId}` | hash | badge → day earned | never |
| `names`, `hidden`, `streaks`, `reminders`, `flags`, `flaired` | hash / zset | Lookups across players (`flaired`: when each player's flair was last checked) | never |
| `week:{n}`, `weekplays:{n}` | zset / hash | Weekly points and cuts | 400 days |
| `season:{yyyy-mm}`, `seasonplays:{yyyy-mm}` | zset / hash | Monthly points and cuts | 400 days |
| `recap:{n}`, `seasonpost:{yyyy-mm}` | hash | Claims for the recap and season posts, then the post id | never |
| `challenge:{id}`, `mychallenge:{day}` | hash | Challenge links | 30 days |
| `shapes`, `shapes:pending`, `shapes:n:{user}:{day}` | hash / zset / string | Community shapes and per-day limits | never / never / 2 days |
| `rate:{action}:{user}:{minute}` | string | Rate limit counter | 2 min |
| `errors`, `errcount:{day}`, `fail:{day}`, `alerts:{day}` | zset / hash | Error log, error counts, failure counts, modmail-once markers | latest 200 / 30 days / 14 days / 14 days |
| `mod:{userId}`, `modoverview` | string | Moderator check and dashboard caches | 10 min / 60 s |
| `league:{day}`, `leaguen:{day}` (global) | zset / hash | Subreddit → par, subreddit → players | 400 days |

### Consistency

- **One cut per player:** `HSETNX cuts:{day} userId …` claims the cut atomically; a second attempt returns the original cut.
- **Aggregates** (scores, podium, heat, stats, history, boards) are written in one `WATCH user:{userId}` / `MULTI` / `EXEC` transaction, retried up to 3 times; then a plain write, which is safe because the claim already happened.
- **Self-heal:** a claimed cut with a missing score is re-added on the next read; a missing daily post is created by the first visitor 5 minutes after midnight (retrying every 2 minutes after a failure).
- **Once-only work** (`claims.ts`): the daily post, results comment, recap, season post and each share take a claim first: an `HSETNX` of a timestamped token. Success settles it with the created id; failure releases it (only if the token is still ours) so the next run retries; a holder that crashed leaves a stale claim that the next caller takes over with a `WATCH`/`MULTI`/`EXEC` compare-and-set.
- **Ranks:** scores in the sorted sets carry under a millionth of tie-break by submission time, so earlier cuts win exact ties. Cuts level at two decimals share a rank and percentile.
- **Streaks** only move for today's or yesterday's puzzle. After a day's results comment, late cuts still score but stay off the podium.
- **Stats writes** watch the stats hash before reading it and write only the fields a cut changes.

## Requests

| Route | Who | What |
|---|---|---|
| `GET /api/state` | client | Puzzle spec, config, viewer, stats, player count; the viewer's cut and the crowd only after they've cut |
| `POST /api/cut` | client | `{ lines }` → records once, broadcasts to the live channel, returns the reveal, new badges and blades used; 10/min |
| `POST /api/share` | client | Comments the result as the player (`runAs: 'USER'`); 5/min |
| `POST /api/challenge`, `GET /api/challenge/:id` | client | Create and read challenge links |
| `GET /api/stats`, `POST /api/prefs`, `POST /api/reminders`, `POST /api/delete-me` | client | The Me tab |
| `GET /api/boards`, `GET /api/archive`, `GET /api/day/:day`, `POST /api/practice` | client | Boards and practice |
| `POST /api/shapes` | client | Send a drawn shape; 3 a day |
| `POST /api/telemetry` | client | Client error reports; 10/min |
| `GET /api/mod/overview`, `POST /api/mod/config`, `/shapes`, `/swap`, `/flags`, `GET /api/mod/preview/:day` | moderators | The Mod tab; every request checks moderator status on the server |
| `POST /internal/scheduler/daily-puzzle` | cron `0 0 * * *` | Post today (and send reminders), close yesterday, weekly recap on Mondays, season results on the 1st, then update or remove flair that ran out. Reads the clock 2 minutes ahead so an early tick counts as the new day. Each step runs even if another fails; repeated failures send modmail |
| `POST /internal/menu/post-today` | moderators | Post today's puzzle now |
| `POST /internal/triggers/on-app-install` | Reddit | Post today's puzzle on install |

Realtime channel per puzzle: `onecut_{day}` (letters, numbers and underscores only), carrying `{ players, bins }`.

## Commands (checked against the current template, Devvit 0.15)

- Template: `reddit/devvit-template-react` (Hono server, `@devvit/start/vite` plugin, splash + game entrypoints)
- `npm run login` → `devvit login` · `npm run deploy` → all checks + `devvit upload` · `npm run dev` → `devvit playtest` · `npm run logs` → `devvit logs`
- Build: `vite build` produces `dist/client` (web views) and `dist/server/index.cjs`
- CI uploads with `DEVVIT_AUTH_TOKEN` (the contents of `~/.devvit/token`) and `devvit upload --bump patch --just-do-it`
