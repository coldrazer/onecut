# Progress

_Last updated: Tue 1 Dec 2026. Hackathon deadline: **Tue 8 Dec 2026, 6:00 PM PST**._

## Where things stand

| Blueprint phase | Status |
|---|---|
| 1 · Foundation & core build | ✅ Done, plus 37 production add-ons (below). |
| 2 · Debug & self-heal | ✅ Edge cases covered by tests; missing daily posts and missing scores heal themselves. |
| 3 · UI/UX | ✅ Done for the preview: tabs, dark/light themes, high-contrast/colorblind palettes, tutorial, sandbox, nudge pad, keyboard play, five languages, phone and desktop. Still needs a look inside the real Reddit apps. |
| 4 · Completeness audit | ✅ No mocks or placeholders in app code. All Reddit calls are real Devvit APIs, covered by route tests with a mocked Reddit. |
| 5 · Data integrity | ✅ Atomic claims, transactional aggregates, puzzles locked at posting, bounded reads, retention, documented keys. |
| 6 · Security & abuse | ✅ Server-side scoring and rule checks, server-side moderator checks, Zod validation, rate limits, anti-cheat flags, account-age bar for the podium, no secrets in the repo. |
| 7 · Tests & observability | ✅ 164 unit, property and route tests, a Chrome end-to-end test, structured logs, an error log in the Mod tab, modmail on repeated failures. |
| 8 · Launch gate | ⏳ Needs your Reddit account: upload, playtest, demo subreddit, submission. |

## Add-ons built (#3–#39)

| # | Add-on | Where |
|---|---|---|
| 3 | Precision nudge pad (hold to repeat, fine/coarse; rotate-only on pin days) | `client/ui/NudgePad.tsx`, `board/lineMath.ts` |
| 4 | Sounds and haptics (WebAudio, no files), mute switch | `client/lib/feedback.ts` |
| 5 | Light theme from the device setting | `index.css` |
| 6 | Replay any podium cut on your board | `TodayView`, `draw.ts` |
| 7 | Personal stats: history chart with par, averages by rule, week/month rank | `views/StatsView.tsx` |
| 8 | Spare blades: one per 7-day run (max 2), each covers a missed day | `core/store.ts` |
| 9 | Opt-in daily reminder notification | `reddit.ts` `sendReminders`, `/api/reminders` |
| 10 | Practice on every past puzzle, unranked | `views/ArchiveView.tsx`, `/api/practice` |
| 11 | Par (the day's middle cut) and points | `rules.ts`, `TodayView` |
| 12 | 16 badges, one can go in your flair | `shared/achievements.ts`, `core/progress.ts` |
| 13 | Monthly seasons with 🏆🥈🥉 flair for a month | `core/boards.ts` |
| 14 | Weekly recap post on Mondays | `core/boards.ts`, scheduler |
| 15 | Cross-subreddit league (global Redis) | `core/boards.ts`, Boards tab |
| 16 | Challenge a friend (share link carries an id the server checks) | `/api/challenge`, `TodayView` |
| 17 | Live crowd: player count and heatmap update as people cut | realtime `onecut_{day}` |
| 18 | Community shapes: draw, moderators approve, played on Thursdays with credit | `views/ShapesView.tsx`, `core/community.ts` |
| 19 | Holiday shapes (6) | `shared/holidays.ts` |
| 20 | New rules: Through the pin, Cut 2 : 3, Three slices | `shared/rules.ts`, `puzzle.ts` |
| 21 | Self-healing daily post | `core/posts.ts` `healDue`, `GET /api/state` |
| 22 | Moderator dashboard | `views/ModView.tsx`, `routes/mod.ts`, `core/admin.ts` |
| 23 | Settings without redeploying | `shared/config.ts`, `core/puzzles.ts` |
| 24 | Anti-cheat flags and a podium bar for new accounts | `core/moderation.ts` |
| 25 | Cached crowd results (15 s, cleared on each cut) | `core/cuts.ts` |
| 26 | Error reporting from devices and the server; modmail after 3 failures a day | `core/telemetry.ts`, `ErrorBoundary.tsx` |
| 27 | Privacy: hide your name, delete everything | `core/privacy.ts`, [PRIVACY.md](PRIVACY.md) |
| 28 | CI and tagged releases on GitHub, `npm run release` locally | `.github/workflows/` |
| 29 | Spanish, French, German, Brazilian Portuguese | `client/lib/i18n.ts` |
| 30 | 10-second interactive warm-up tutorial modal & first-visit banner | `client/ui/TutorialModal.tsx`, `views/TodayView.tsx` |
| 31 | Classic, High-contrast, and Colorblind-friendly palettes + Precision HUD (live angle & midpoint) | `client/lib/prefs.ts`, `board/draw.ts`, `ui/NudgePad.tsx` |
| 32 | Post-cut Practice Sandbox (re-cut today's paper unranked after reveal) | `views/TodayView.tsx` |
| 33 | 2× PNG result share card export with spoiler-free toggle | `client/lib/shareCard.ts`, `views/TodayView.tsx` |
| 34 | Streak urgency banner, automatic blade-save copy, and 7-day blade progress meter | `views/TodayView.tsx`, `views/StatsView.tsx`, `SplashApp.tsx` |
| 35 | Practice tab weekday rule filter chips and live session counter | `views/ArchiveView.tsx` |
| 36 | Community shape voting queue sorted by upvotes | `views/ShapesView.tsx`, `core/community.ts` |
| 37 | Friend challenge spoiler-gated group leaderboard + persistent H2H rival tallies | `core/cuts.ts`, `views/TodayView.tsx` |
| 38 | Enhanced inline splash card (live par at ≥ 3 cuts, top-% pill, streak urgency, countdown) | `SplashApp.tsx`, `core/cuts.ts` |
| 39 | Mod funnel metrics (14d), per-rule difficulty averages, and one-click recovery actions | `views/ModView.tsx`, `core/admin.ts`, `routes/mod.ts` |

## Audit follow-up (1 Dec)

Fixed 42 verified audit findings across shared geometry/math, server concurrency/privacy, client UI/a11y, and tooling/E2E after adding #30–#39:

- **Concurrency & atomicity:** Wrapped claim settle/release, shape voting/review, challenge rival updates, and mod shape swaps in `WATCH`/`MULTI`/`EXEC` retries; isolated `ensurePostForDay` lock handling; guarded `sweepFlair` with a sweep lock; tightened cron skew to `5 s`.
- **Privacy & anti-cheat:** Scrubbed deleted users from challenge entries, joined challenges, opponent rivals, and pending shape votes; suppressed shape credits for hidden authors; kept deleted/hidden users anonymous; locked unplayed past days as practiced when viewing challenge entries; preserved `confirmedFlags` checks in `weeklyRecap`; gated live `par` at `>= 3` cuts; rate-limited `/api/mod/*` and `/api/shapes/pending`.
- **UI, canvas & CLI:** Fixed high-contrast styling in system light mode, colorblind heatmap luminance, PNG card bundled font loading & `try/catch` handling, NudgePad angle/midpoint math, pluralization across all 5 locales, thin-polygon `placeHoles` fallback, and Chrome auto-detection + DOM-attach wait in `scripts/e2e.ts`.
- **Regression tests:** Added unit and route tests covering the fixes above (`164` total passing tests, golden 40-day puzzle snapshot unchanged).

## Audit follow-up (30 Nov)

An outside audit (written against the code before the add-ons) was checked item by item against the current code.

| Finding | Outcome |
|---|---|
| Missing `asUser` / moderator scope in `devvit.json` | **Not a bug** for Devvit 0.15: the installed schema marks `"moderator"` as deprecated (treated as `"user"`) and says `asUser` is not in use. Reddit's docs add that `runAs: 'USER'` comments post from the app account until the app is published and approved, so in playtest, shared results appear under the app's name. |
| Invalid `parallel:` CI syntax | Already fixed when the workflows were rewritten. |
| Streaks farmed by playing old posts in order | **Fixed.** Only today's or yesterday's puzzle moves a streak; old puzzles still count as plays. Test added. |
| Late cuts taking #1 after the results comment | **Fixed.** Late cuts still score, but the podium stays as announced; the comment now says "final results". |
| `WATCH` after reading the stats; whole record overwritten | **Fixed.** `WATCH` first, and a cut writes only the fields it changes. Test added. |
| Results comment blocked forever after one failure | **Fixed.** All once-only work (daily post, results comment, recap, season post, share) now uses one claim helper: timestamped, released on failure, stale claims taken over atomically. Tests added. |
| Share recorded inside the comment try, risking a duplicate | **Fixed.** Once Reddit accepts the comment the player gets success even if recording it fails. |
| Cron firing just before midnight skips a day | **Fixed.** The daily job reads the clock 2 minutes ahead. Test added. |
| Fast flicks lost; a second finger hijacking a drag | **Fixed.** Drags are tied to their pointer and use the last known line. |
| Keyboard nudges leaving the board; board live under the confirm sheet | **Fixed.** Nudges are clamped to the board; the board is locked while the sheet is open; the sheet traps focus, restores it, and ignores a double confirm. |
| Ruler font cached before web fonts load; repaint on every render | **Fixed.** The mat redraws once when fonts arrive; the board repaints only when something it draws changes. |
| Ties ordered by user id; tied players shown as "everyone was closer" | **Fixed.** Earlier cut wins the order; cuts level at two decimals share a rank and percentile. Test added. |
| Expired crown, trophy or streak flair never removed | **Fixed.** Flair is removed when nothing is left to show, and a daily sweep checks players who stopped playing. Also no more "🔥0". Tests added. |
| Counter without expiry after a crash | **Fixed.** Post lock uses a claim; rate-limit counters set their expiry every time. |
| Heatmap missing inside holes | **Fixed.** |
| Menu errors returned as HTTP 500 | **Fixed.** 200 with the toast. |
| Unthrottled refresh on focus; stale "revealed" screen | **Fixed.** One refresh at a time, at most every 15 s from focus; the screen returns to cutting if a refresh finds no cut. |
| Avatar stuck on initials when the podium changes | **Fixed.** |
| Lock-in button off-screen on short landscape phones | **Fixed.** The screen scrolls when it can't fit; checked at 844×390. |
| Unused font packages, Node version in README, countdown seconds, CLI flag parsing, oversized fallback hole, preview reset and list keys, dead CSS | **Fixed.** Puzzles are unchanged (golden test passes). |
| Polyomino outline trace starting from a fixed cell | **Left as is.** Fixing it changes past puzzles; only worth doing with a seed-version bump. |

Also found while checking: the simulator didn't know the pin or three-slice rules. It now shares a rule-aware "good attempt" with the preview, and every weekday simulates cleanly.

## Changes from the blueprint

- **No live percentages while cutting.** Showing 49.2 / 50.8 as you drag would let everyone nudge to 50.00. The numbers appear after you lock in.
- **New weekly schedule.** Seven different rules, one per weekday (see README). Puzzles changed as a result; that was safe because nothing has launched. From now on a day's puzzle is locked when its post is created.
- **Anti-cheat flags instead of blocking.** A false positive only keeps someone off the podium until a moderator clears them.
- **No fake players on Reddit.** Simulation stays local (`npm run simulate`, sample cuts and a sample league in the preview). Get real people to play the demo post.

## Verified here

- `npm run check`: types, lint (0 warnings), 164 tests, production build. All pass.
- `npm run simulate` for puzzles #9–#15 (all seven rules): counts, ranks and heatmap agree.
- `npm run e2e`: plays today's puzzle with the keyboard and opens every tab in Chrome at 390 px and 1280 px, no page errors.
- Played by hand in headless Chrome: pin rule by drag and nudge, reveal, podium replay, all tabs, dark phone, light desktop, Spanish practice on a Three slices puzzle.

## Can only be checked on Reddit

1. **Commenting as the player** (`runAs: 'USER'`). Until the app is published and approved, Reddit posts these from the app account. Falls back to the share sheet if refused.
2. **User flair:** the app account needs flair permissions. Failures are logged; after 3 in a day, moderators get a modmail.
3. **Realtime** in the Reddit apps (channel `onecut_{day}`). Without it, the crowd still refreshes when you come back to the post.
4. **Notifications** are an experimental Devvit feature. If Reddit refuses opt-in, the Me tab says reminders aren't available.
5. **Share data on challenge links** (`showShareSheet({ data })` → `getShareData()`).
6. **Global Redis** for the league; with one subreddit installed, the league shows only yours once it has enough players (5 by default; moderators can lower it).
7. **Redis transactions**, snoovatar images, the 00:00 UTC scheduler, and the `tall` inline post on phones.

## Next actions

1. `npm install && npm run preview`, play a few days, try the Mod tab and the Draw tab.
2. `npm run login`, create a test subreddit (e.g. r/OneCutGame), `npm run deploy`, then `npx devvit playtest <sub>`.
3. Open the post in the Reddit iOS and Android apps and on desktop; walk the list above.
4. Lower "League: minimum players" in the Mod tab for the demo if fewer than 5 people play.
5. Ask 5–10 people to play the demo post so the heatmap, podium and par are real.
6. Add the `DEVVIT_AUTH_TOKEN` secret on GitHub and tag `v0.2.0` if using the release workflow.
7. Submit: developers.reddit.com app link, demo post link, a 60-second video.
