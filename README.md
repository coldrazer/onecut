<div align="center">

<img src="docs/images/banner.png" alt="One Cut — Daily Geometry Puzzle for Reddit" width="100%" />

# One Cut ✂️

**A daily geometry puzzle for Reddit, built for the [Reddit Game of the Day Hackathon 2026](https://redditgameofday2026.devpost.com/) on Devvit Web.**

One straight cut, exact pieces. Every day each subreddit gets a fresh craft-paper shape and geometric rule.

[![Devvit 0.15](https://img.shields.io/badge/Reddit%20Devvit-0.15.4-ff4500?style=flat-square&logo=reddit&logoColor=white)](https://developers.reddit.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React 19](https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![Tests](https://img.shields.io/badge/Vitest-164%20passing-2b8f60?style=flat-square)](package.json)
[![Hackathon](https://img.shields.io/badge/Reddit%20Game%20of%20the%20Day-2026-ff6a3d?style=flat-square)](https://redditgameofday2026.devpost.com/)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue?style=flat-square)](LICENSE)

[Screenshots](#screenshots) · [Daily Rules](#daily-rules) · [Features](#whats-in-the-game) · [Try Locally](#try-it-locally) · [Deploy to Reddit](#deploy-to-reddit) · [Scoring](#how-scoring-works) · [Architecture](ARCHITECTURE.md)

</div>

---

Every day at **00:00 UTC** (Puzzle #1 launched Mon, Nov 23, 2026), each subreddit receives a new paper shape. Line up **one straight cut** (or two on weekend double-cut puzzles) to split it according to the day's rule, lock it in, and watch the scissors snip. Reveal how close your split came to perfection, explore a live-updating crowd heatmap of every player's cut, compare against the day's **par**, replay the sharpest cutters on your own board, challenge friends head-to-head, earn badges and streak flair, and climb the weekly, monthly, and cross-subreddit leaderboards.

---

## Screenshots

### Desktop — Dark Cutting Mat & Light Craft Table

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/desktop-dark-replay.webp" alt="One Cut desktop dark theme replaying a top podium cut through the pin" width="100%" />
      <br />
      <sub><strong>Dark Desk Theme:</strong> Ghost replay on <em>Through the pin</em> (#9), live par & points, podium cut playback, and <em>Challenge a friend</em>.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/desktop-light-replay.webp" alt="One Cut desktop light craft-table theme with crowd heatmap and perfect line toggles" width="100%" />
      <br />
      <sub><strong>Light Craft-Table Theme:</strong> Automatic system light/dark palette matching with interactive crowd heatmap and perfect-cut overlays.</sub>
    </td>
  </tr>
</table>

### Mobile — Precision Cutting & Instant Reveal

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/mobile-cut-pin.webp" alt="One Cut mobile cutting screen with Through the pin puzzle and nudge pad" width="100%" />
      <br />
      <sub><strong>Cutting View (Mobile):</strong> Drag endpoints, fine/coarse nudge controls, pinned angle rotation, and live player counter.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/mobile-reveal-third.webp" alt="One Cut mobile reveal showing split percentages, dashed perfect cut, and shareable result card" width="100%" />
      <br />
      <sub><strong>Reveal View (Mobile):</strong> Clean paper split (`53.1%` / `46.9%`), dashed <em>perfect</em> line comparison, and one-tap result sharing.</sub>
    </td>
  </tr>
</table>

### Multi-Cut Heatmap & Interactive Local Preview Workbench

<div align="center">
  <img src="docs/images/desktop-preview-double-cut.webp" alt="One Cut local preview environment running Double cut with 25 simulated crowd cuts and Reddit activity log" width="92%" />
  <br />
  <sub><strong>Local Preview Workbench (<code>npm run preview</code>):</strong> Four-piece <em>Double cut</em> (#7) with 25 simulated crowd lines radiating across the mat alongside the live Reddit activity inspector.</sub>
</div>

---

## Daily Rules

Shapes are deterministically generated per puzzle number, spiced up on holidays (Pi Day circle, Valentine's heart, Halloween carved pumpkin, Christmas tree, New Year firework, St. Patrick's shamrock), and open to community-drawn shapes on Thursdays. Moderators can customize the weekly schedule at any time without redeploying.

| Day (UTC) | Rule | Objective |
|---|---|---|
| **Mon** | **Halve it** | One straight cut, two equal `50% / 50%` pieces |
| **Tue** | **Through the pin** | One cut passing through a fixed pin; find the angle that halves the paper |
| **Wed** | **Cut a third** | One straight cut making one piece exactly `33.3%` (`1/3`) |
| **Thu** | **Cut 2 : 3** | One straight cut yielding `40%` and `60%` pieces *(features community shapes)* |
| **Fri** | **Mind the holes** | One cut halving a shape with punched-out holes |
| **Sat** | **Double cut** | Two straight cuts, four equal `25%` pieces |
| **Sun** | **Three slices** | Two cuts that don't intersect on the paper, three equal `33.3%` pieces |

---

## What's in the Game

| Feature | Details |
|---|---|
| **Play & Tutorial** | 10-second interactive warm-up tutorial for first-time players (also accessible anytime from the header), smooth pointer dragging, nudge pad (press-and-hold repeat, fine/coarse steps), toggleable **Precision HUD** (live angle & midpoint readout), full keyboard controls, and mutable sound/haptic feedback |
| **Inline Feed Card** | Feed splash entrypoint renders today's craft-paper preview cleanly inside Reddit feeds with player count, live par once ≥ 3 players have cut, your rank & top percentile after cutting, streak-at-risk alerts, and a countdown timer to `00:00 UTC` |
| **Reveal & Sandbox** | Animated scissors snip & paper separation, real-time crowd heatmap updates over Devvit Realtime, ideal cut overlay at your angle, par, board points, replayable podium cuts, and a post-reveal **Practice Sandbox** to keep experimenting on today's paper unranked |
| **Streaks & Blades** | Automated Reddit user flair tiers at `3`, `7`, and `30` days (`✂️ Sharp`, `🗡️ Surgeon`, `⚔️ Laser`, plus `👑` for each day's sharpest cut); streak-at-risk alerts on today's puzzle; automatic spare blades earned every 7 consecutive days (up to 2 stored); and a 7-day blade progress meter on the **Me** tab |
| **16 Achievements** | Collectible milestones (*Flawless*, *Hat trick*, *Pin drop*, *Baguette*, *Full set*, *Champion*, etc.) — equip any unlocked badge in your flair |
| **Boards & League** | Weekly & monthly subreddit leaderboards by points, cross-subreddit daily league ranked by par, automated Monday weekly recap posts, and monthly season podium posts (`🏆🥈🥉` flair for a month) on the 1st |
| **Social & Challenges** | One-tap comment sharing as yourself (via Devvit user consent or share sheet), 2× **PNG result card** export (copy/download with spoiler-free toggle), and **Challenge a friend** links featuring spoiler-gated group leaderboards, replayable cuts, and persistent head-to-head rival tallies |
| **Practice Archive** | Play any past puzzle unranked with weekday rule filter chips and a live session counter tracking cuts and average error |
| **Community Shapes** | Draw custom polygons on the **Draw** tab, upvote queued community submissions, and earn board credit when moderators schedule top-voted shapes for Thursdays |
| **Accessibility & Palette** | Dark cutting mat & light craft-table system themes, selectable **Classic**, **High-contrast**, and **Colorblind-friendly** board palettes, plus localized UI in **English, Spanish, French, German, and Brazilian Portuguese** |
| **Reminders & Privacy** | Opt-in daily puzzle notifications, toggleable leaderboard anonymity, and one-tap account data + flair deletion (see [PRIVACY.md](PRIVACY.md)) |

---

## Moderator Controls

Two levels of control, both scoped per subreddit:

1. **Subreddit App Settings** (Reddit install settings): toggle daily auto-posting (`00:00 UTC`), streak/champion flair, and automated end-of-day results comments.
2. **In-Game Mod Tab** (server-verified moderator access):
   - **Funnel & Difficulty Analytics:** 14-day conversion funnel (`viewers → cutters → shares`), D1/D7 retention telemetry, and per-rule difficulty averages
   - **One-Click Recovery Actions:** Manually trigger today's puzzle post, finalize yesterday's results comment/flair, or sweep stale user flair
   - **Upcoming Queue:** Preview the next 7 puzzles and swap or reset shapes (locked once any player cuts)
   - **Community Queue & Anti-Cheat:** Approve/reject upvote-sorted community shapes and review/clear suspiciously fast near-perfect flagged cuts
   - **Live Error Logs & Instant Config:** Inspect client/server telemetry and tune rules, banners, post title templates, grading thresholds, podium karma/age gates, and social toggles without redeploying

---

## Try It Locally

Play the real client and server game logic right in your browser with zero Reddit setup:

```bash
npm install
npm run preview        # builds and serves the local preview on http://localhost:4173
```

The built-in simulator sidebar (`src/preview`) lets you switch puzzle days, inject 25 simulated crowd cuts, toggle feed vs. expanded mode, test challenge links, switch between moderator/player/logged-out states, trigger midnight scheduler jobs, and inspect every mock Reddit post, comment, flair, modmail, and notification. A standalone single-file build is also emitted to `dist/preview/index.html`.

---

## Deploy to Reddit

Requires a Reddit account, a test subreddit you moderate, and **Node.js ≥ 24** (`.nvmrc` pins `24.18.0`).

```bash
npm run login                      # devvit login (opens your browser)
npm run deploy                     # runs check:all (types, lint, tests, builds, E2E) then `devvit upload`
npx devvit playtest <your_sub>     # installs on your test subreddit and watches changes
```

- **App Name:** Configured as `onecut-daily` in [devvit.json](devvit.json) (change `name` if globally claimed on Reddit).
- **Automated Lifecycle:** Installing creates today's post immediately; the `0 0 * * *` UTC cron scheduler posts each new puzzle daily; moderators also receive a **Post today's One Cut** subreddit menu action, plus automatic first-visitor self-healing and modmail alerting on repeated failures.
- **Hackathon Reminder:** Keep the app uploaded / in playtest during [Reddit Game of the Day 2026](https://redditgameofday2026.devpost.com/) judging — do not submit for public publishing until after the event concludes.

---

## Commands

| Command | Description |
|---|---|
| `npm run check` | Type-check, ESLint (`--max-warnings 0`), Vitest unit & route tests (`164` tests), and Vite production build |
| `npm run check:all` | `npm run check` + single-file preview build + Playwright Chromium E2E across `390px` mobile and `1280px` desktop |
| `npm test` | Run Vitest unit & route suite |
| `npm run e2e` | Run browser E2E test against `dist/preview/index.html` (auto-detects Chrome on macOS/Linux; override via `CHROME_PATH`) |
| `npm run preview` | Build & serve local standalone preview workbench (`http://localhost:4173`) |
| `npm run shapes -- --days 14` | Render upcoming puzzle SVGs & contact sheet to `previews/` (`--holidays` for holiday shapes) |
| `npm run simulate -- --players 2000` | Simulate a full day of cuts and output difficulty stats + crowd heatmap SVG |
| `npm run deploy` | Run `check:all` and execute `devvit upload` |
| `npm run release` | Run `check:all` and execute `devvit upload --bump patch` |
| `npm run dev` | Start live `devvit playtest` |
| `npm run logs` | Tail live Reddit server logs (`devvit logs`) |

CI runs automatically on pushes and pull requests to `main` via [`.github/workflows/ci.yaml`](.github/workflows/ci.yaml). Offline scripts never touch Reddit.

---

## How Scoring Works

- Cuts are exact infinite straight lines evaluated via analytical polygon clipping (`src/shared/geometry.ts`), subtracting punched holes cleanly.
- **Error:** Sum of absolute percentage-point deviations from the day's target piece sizes (e.g., a `49.82% / 50.18%` split on **Halve it** scores `0.18 off`).
- **Default Grades:** `Flawless ≤ 0.1` · `Surgical ≤ 0.5` · `Sharp ≤ 1.5` · `Steady hand ≤ 3.5` · `Wobbly ≤ 7.0` · `Hacked at it` (configurable per subreddit).
- **Par & Points:** Par is the median cut error; leaderboard points follow `max(1, round(100 / (1 + error / 1.5)))`.
- **Server-Side Integrity:** Scores and geometric rule constraints (pin intersection, non-crossing slices) are always recomputed server-side from submitted cut lines inside atomic Redis transactions. Podium & crown eligibility enforce configurable account-age/karma minimums and anti-cheat flagging.

---

## Project Layout

```text
src/shared/     Pure deterministic math, shape/holiday generators, rules, achievements, config & scoring
src/server/     Hono server routes (/api, /api/mod, /internal), Devvit Reddit/cron/menu handlers
  core/         Framework-free Redis game engine (runs identically on Devvit, Vitest, CLI scripts & browser preview)
src/client/     React 19 + Canvas UI (splash.html feed entrypoint & game.html tabbed app)
  views/        Today, Me, Boards, Practice, Draw, Mod
  lib/          API client, 5-locale i18n, Web Audio/haptic feedback, PNG share card renderer, telemetry
src/preview/    Standalone browser Devvit SDK simulator & activity inspector
scripts/        Offline CLI generators & Playwright E2E runner (shapes, simulate-day, e2e)
docs/images/    README hero banner and gameplay screenshots
assets/icon.png 1024x1024 Devvit app listing icon
```

More documentation: [ARCHITECTURE.md](ARCHITECTURE.md) · [PROGRESS.md](PROGRESS.md) · [PRIVACY.md](PRIVACY.md)

## License

One Cut is licensed under the Apache License 2.0 — see [LICENSE](LICENSE). The project scaffolding derives from Reddit's BSD-3 template ([TEMPLATE-LICENSE.md](TEMPLATE-LICENSE.md)). Bundled fonts are licensed under the SIL Open Font License ([`src/client/fonts/OFL.txt`](src/client/fonts/OFL.txt)).
