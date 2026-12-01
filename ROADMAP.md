# FM27 Command Hub roadmap

Last updated: 28 November 2026
Status: active
Previous roadmap: [docs/roadmap-2026-11-28.md](./docs/roadmap-2026-11-28.md)

## What this roadmap is for

This roadmap starts from how the app feels in use, not from the old feature list.
Three things come first:

1. Make the phone experience shorter and clearer.
2. Make share and export do the whole job and say what it does.
3. Remove known bugs, then keep them removed.

No new feature work jumps ahead of those three.

## Rules

- One roadmap item per Go. Finish it before starting the next.
- Every item has a named skill, a real-save check where it touches data, and a
  repeatable test for the behaviour it fixes.
- A user-reported bug goes into the bug queue the same day. It is closed only
  with a regression test, or with a written reason it cannot be automated.
- Mobile fixes reduce the number of screens before the main action. They never
  hide data behind an unmarked control.
- A read-only share link stays a club summary until a privacy decision says
  otherwise. A club-only link must be labelled as a club summary, not left to
  look like a full report.
- Do not commit `.fm` saves, decoded payloads, screenshots or build output.

## Bug terms

- P0: data loss, a crash, or the user cannot import, back up or open the app.
- P1: a main action gives the wrong result or no result. This includes share,
  export, sync and any data shown differently in two places.
- P2: layout, scrolling, unclear wording or a minor visual fault. It still gets
  a test, but it does not stop a P0 or P1 fix.

## Current baseline

On 28 November 2026:

- 1006 JavaScript and TypeScript tests pass, plus the Python suite. The coverage
  floors are 92% lines, 79% branches and 89% functions.
- The app has six sections: Hub & Analyst, Squad, Tactics & Corners, Transfers,
  Matches and Staff. Mobile is 390×844 and 412×915 first.
- Share & Export already has five report types in code: squad, staff, matches,
  finances and contracts. CSV, print and PNG act on the selected report. The
  read-only link is deliberately a club summary.
- User reports to fix: share and export feel like they only do the club, and
  mobile has too much scrolling.
- The real-save corpus has three saves but only one club.
- The previous roadmap is closed. Its unfinished work is carried into R60–R63.

## Wave 1: Build the two missing skills

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 1 | R54 | Mobile UX audit skill | The project has general UI rules but no repeatable mobile audit. Build `fm27-mobile-ux-audit` with a script that measures scroll depth, first-action position, bottom-nav clearance, overlay stacking, one-hand reach, tap targets and horizontal overflow on the real build. It records before and after evidence. | S |
| 2 | R55 | Bug-hunt and fix skill | Bugs are found by hand and the lessons are not captured. Build `fm27-bug-hunt` with a real-save walk that clears storage from the browser side, imports a save, walks every section and overlay, records console errors, failed requests and broken states, and adds a regression test for every fix. | S |

## Wave 2: Fix what the user sees

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 3 | R56 | Share and export, end to end | Reproduce the “only the club” experience on a phone. Make all five report types and all four delivery actions visible without hunting. Make the selected report drive the preview, file name, CSV, print and PNG. Label the read-only link as a club summary, or write the privacy decision for a report-scoped link before changing it. | M |
| 4 | R57 | Mobile scroll depth and reachability | Run the new mobile audit on every tab and main overlay at 390×844 and 412×915. Cut median scroll depth by 25% and bring each tab's first primary action within one screen, without removing data. Use grouping, collapse, sticky section jumps and denser defaults. | L |
| 5 | R58 | Mobile detail views and overlays | Fix the long player, staff, match and share sheets. Tabs, actions and close controls must be reachable with one thumb; no nested scroll traps; the bottom nav must not cover actions; focus returns where it came from. | M |
| 6 | R59 | Known-bug zero pass | Use `fm27-bug-hunt` on the real save. Triage every known issue, fix all P0 and P1 bugs, then clear P2. Done when there are no open P0/P1 bugs and no uncaught errors in the full walk. | L |

## Wave 3: Close the old trust gaps

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 7 | R60 | Second-club real-save coverage | Carried from R03. Add a save from a second club, keep the fingerprint manifest safe, and make the opt-in CI job run with `FM27_REAL_SAVE_DIR` and `FM27_REAL_SAVE_RUNNER`. | M |
| 8 | R61 | Undo coverage for destructive actions | Carried from R27. Every destructive action gets undo or a confirmation that says exactly what will be lost. No silent clears, archive resets or history wipes. | M |
| 9 | R62 | Manual screen-reader pass | Carried from R30. Walk the six sections and every overlay with a real screen reader. Record what works, what does not, and fix the failures. Automation is not a substitute. | M |
| 10 | R63 | Real-phone offline proof | Carried from R31. Prove the shell, sections, Analyst, backup and phone decoder on a real Android phone and the installed PWA with the network cut. | M |

## Wave 4: Keep it from drifting

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 11 | R64 | Mobile UX regression gate | Turn the measurements from R54 and R57 into a repeatable gate: scroll depth, first-action position, overflow, tap targets and bottom-nav clearance on the six tabs. Fail on a real regression, not on a cosmetic wobble. | S |
| 12 | R65 | Bug queue and recurring sweep | Keep `docs/known-issues.md` with severity, steps, status and the test that guards each fix. Run the bug sweep after each release and before a new roadmap item starts. | S |
| 13 | R66 | AI Analyst evaluation suite (Promptfoo) | Test AI Analyst replies against 20 real FM27 manager questions with deterministic checks (zero raw CA/PA, zero retired FM24 roles, finance parity, no hallucinated names) and model-graded football-sense rubrics comparing Fast vs Deep. | S |

## Wave 5: Sense-check, data gaps, and upstream health

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 14 | R67 | Tabs, cards, text and data sense-check | Walk all 6 tabs and every detail sheet on a real `.fm` save to verify numbers agree everywhere, wording is plain FM27 football English (no retired FM24 terms or developer jargon), and cards do not duplicate or truncate key facts. Lock in an automated `npm run sanity:check` gate so drift cannot return. | M |
| 15 | R68 | Close remaining decoded data-parity gaps | Surface Scouting Budget (already decoded from `.fm` saves) and align the Journey Report squad wage subtotal with the Hub Finances card, updating `docs/data-parity-contract-map.md` and unit tests. | S |
| 16 | R69 | Upstream GitHub repos, `fmsave` update and weekly auto-check | Review and bump `rhiever/fmsave` (`0.14.5` → `0.14.7`), audit pinned GitHub tools and npm packages, add a single `npm run check:upstream` command, and wire a weekly scheduled GitHub Actions workflow so upstream updates are always checked automatically. | S |

## Wave 6: Full `fmsave 0.14.7` data integration

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 17 | R70 | 8 new FM27 Staff Preferred Job ratings | `fmsave 0.14.7` now exports 14 staff preferred job ratings (up from 6). Surface all 14 in `public/fm-save-mapper.py`, `staffRatings.ts`, `StaffDetailModal.tsx`, and the AI Analyst `backroom_staff` summary. | S |
| 18 | R71 | Transfer window dates and countdown (`transfer_windows()`) | Decode league transfer window open/close dates from `fmsave`, hydrate them, show a live transfer window countdown on the Transfers tab, and pass window status to the AI Analyst. | M |
| 19 | R72 | In-game Squad Planner (`squad_planner()`) | Decode the manager's FM27 Squad Planner depth slots from `fmsave`, hydrate them, surface them on the Squad tab, and feed them to the AI Analyst. | M |
| 20 | R73 | Club training and mentoring (`training()`, `mentoring()`) | Decode current club training focus and mentoring groups from `fmsave`, hydrate them, show them in the app, and feed them to the AI Analyst for youth-development advice. | M |
| 21 | R74 | Affiliate clubs (`affiliates()`) | Decode parent/feeder affiliate clubs from `fmsave`, hydrate them, show them on the Transfers tab for loan pathways, and feed them to the AI Analyst. | S |

## Wave 7: Matchday & Manager Intelligence

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 22 | R75 | Next-match opponent briefing card | Surface the next decoded opponent's venue, date, competition, and league standing in a compact Hub card with a one-tap button to generate a tailored FM27 match plan in the AI Analyst. | S |
| 23 | R76 | Multi-save season story highlights | Distil biggest attribute risers/fallers, points-per-game swing, and bank-balance trend between two saves into a glanceable mobile summary helper and test suite. | S |
| 24 | R77 | AI Analyst evaluation coverage & tuning | Expand deterministic Promptfoo eval assertions (tactical dual-phase IP/OOP check, finance parity, zero raw CA/PA) and verify 100% pass across all 20 FM27 manager questions. | S |
| 25 | R78 | Analyst chat quality, deep default & clean rendering | Upgrade Analyst chat to match Save Journey AI depth and presentation: default chat to Deep Analyst (`deep_high`), remove robotic inline `[Hub · ...]` bracket spam while preserving `Grounded in` chips, stop prepending unrequested Save-to-Save Journey audits to focused tactical questions, and render headings, dividers, italics, inline code, and numbered lists cleanly. | S |
| 26 | R79 | Mobile flow, endless-scroll elimination & quick-find polish | Eliminate endless mobile scroll on Transfers (paginate Squad Advice & Shortlist to 10-card pages, collapse mobile Strategy/Registration banner, 2-up KPIs) and Matches (mobile Matches vs Trends & xG switcher + 10-match page size), make MobileHubTabs sticky, and add direct quick-jump destinations (Finances, Save Journey, Contracts, Loans) to Quick Search. | M |

## Wave 8: Mobile-First UI/UX Overhaul (Tab-Free Shell)

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 27 | R80 | Tab-free mobile shell, Club Home tile hub & Knowledge Base fix | Remove the frustrating mobile bottom tab bar, More tab, and Club KPIs dropdown. Open mobile on a clean Club Home (2×2 live snapshot + 1-tap tile launcher for every section), add a `← Home` bar and top-left `☰` quick-switcher drawer on inner screens, and fix the `useSheetHistory` race condition that prevented FM27 Knowledge Base from popping up from the mobile menu (BUG-006). | M |
| 28 | R81 | Single-row scrollable chips & mobile Filter sheet | Replace wrapping multi-row sub-tab and filter button grids on Squad, Transfers, Tactics, and Staff with crisp single-row horizontal scrollable chips and a compact Filters button/sheet. | M |
| 29 | R82 | Consistent medium 3-line mobile cards | Standardise Squad, Transfers, Matches, and Staff mobile cards to scannable 3-line cards (keeping wages, contract expiry, and xG visible at a glance, showing 3–4 per screen). | M |
| 30 | R83 | Dedicated full-height mobile AI Analyst chat | Give AI Analyst a clean full-screen mobile chat layout with a sticky bottom input bar and a single compact pill for model, persona, and sync settings. | M |
| 31 | R84 | Impeccable mobile critique & full regression gate | Run `impeccable` critique plus full mobile UI, accessibility, and keyboard audits across the new tab-free mobile shell and lock in regression tests. | S |

## Wave 9: Mobile-First Football Analytics

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 32 | R85 | Mobile Analytics Deck (1 visual at a time) | Replace the tall vertical chart stack in `Squad → Analytics` on mobile with a clean single-row scrollable deck switcher so one focused, full-width visual owns the screen at a time. | S |
| 33 | R86 | Pitch Zone Strength Heatmap | Interactive vertical pitch showing squad depth and star-rating quality across all 10 tactical zones (`GK` to `ST`), colour-coded emerald/amber/rose with 1-tap player drill-down. | M |
| 34 | R87 | xG vs Goals & xA vs Assists Finishing Dumbbell Chart | Clean horizontal two-dot dumbbell bars (`○ Expected —— ● Actual`) highlighting clinical overperformers vs cold streaks without scatter-plot squinting on phones. | M |
| 35 | R88 | Age-Curve & Minutes Peak-Window Strip | Four football age bands (`16–20 Developing`, `21–24 Rising`, `25–28 Peak`, `29+ Veteran`) with tappable player pills sized by season minutes played and a plain-English balance verdict. | M |
| 36 | R89 | Wage Value-for-Money & Matchday xG Pulse | Ranked wage-efficiency bars (impact/rating per £100/wk) and a compact diverging Matchday xG Pulse ribbon across recent competitive fixtures (also surfaced in Matches → Trends & xG). | M |

## Wave 10: Mobile AI Analyst & Staff Actionability

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 37 | R90 | Mobile AI Analyst declutter & compact multi-turn thread | Make the mobile Analyst screen clean and low-scroll after multiple turns: single-row mobile header with a collapsible tools tray (`Sync Status`, `Copy Chat`, `Clear Chat`), auto-collapse earlier Analyst replies to a tappable 2-line preview while keeping the latest reply open, show follow-up buttons on the latest reply only, fold `Grounded in` sources into a tappable pill on mobile, add a `Jump to latest` pill, and hide starter prompts and the Next-Match Briefing card once a mobile conversation starts. | S |
| 38 | R91 | Actionable Backroom Staff Plan & Declutter | Replace the low-value Staff intro banner with a real **Backroom Action Plan** (`buildStaffActionPlan` + `StaffActionPlanPanel`) surfacing missing non-board roles to hire, overloaded pitch coaches & weak `< 2.5★` training units, ≤190d contract calls (`Renew` vs `Upgrade`), high-wage low-rating payroll watch, a 1-tap `Ask Analyst` handoff, overloaded badges on staff cards, and single-row scrollable mobile sub-tabs. | S |
| 39 | R92 | Mobile 1-tap section bar, compact headers & zero-wasted-space layout | Replace the extra `← Home` bar and 2-tap section switching with a slim 1-tap horizontal section strip directly under the sticky mobile header (`Home`, `Analyst`, `Squad`, `Tactics`, `Transfers`, `Matches`, `Staff`, `Finances`, `Journey`), tighten mobile padding/gaps and `MobileClubHome` so it fits in ~1 screen, collapse redundant mobile titles/helpers and default-collapse Staff Action Plan details on mobile, put Match competition scope cards into a compact 3-up row, and cut wasted vertical space across all 6 mobile screens. | M |
| 40 | R93 | Live Mobile Club Home Dashboard | Replace the 8 duplicate nav launcher tiles on `MobileClubHome` (already 1-tap in the R92 top bar) with live club intelligence filling the screen: non-truncated Club Snapshot, Next Match briefing with 1-tap `Match Plan` + Last-5 competitive form pills, Action Radar (injuries/suspensions, wage cap/runway, expiring contracts, backroom staff alerts), and Top 3 Season Form players with 1-tap Player Detail drill-down. | S |
| 41 | R94 | Full Club Cashflow Ledger, `fmsave 0.14.9` & Finances Context | Bump `fmsave` from `0.14.7` to `0.14.9`, decode full monthly Money In / Money Out / Total Wages Paid / Transfer Flow from `FinanceMonth`, surface a 12-month average net, lump-sum income callout, collapsible 12-month ledger, and human-readable `SponsorType` labels (`Main Kit` instead of `Sponsorship 1`) in `HubFinancesPanel`, clarify What-If baseline & lump-sum sponsorship timing, and feed the same summary to the AI Analyst. | M |
| 42 | R95 | Plain-English Payroll Breakdown & No False Re-import Warning During Sync | Suppress the Pre-Flight `Re-import Required` warning and amber sync badges while a `.fm` save import (e.g. Stage 4/4 fixtures & match results) is still running (`BUG-008`), add a Combined Weekly Wages summary (`Players + Known Staff`), rewrite the Weekly Payroll Breakdown in plain football English (removing `(Canonical)` jargon and clarifying that Squad Wage Subtotal is included inside Player Wage Bill), and deduplicate identical Sponsorship deal subtitles (`BUG-009`). | S |
| 43 | R96 | Cup Extra Time (AET) Detection & Penalty Shootout Outcome Note | Detect Extra Time (`wentToExtraTime: true`) from squad `player_match_stats` appearances (`>= 100` mins) in `public/fm-save-mapper.py` (`?v=30`) and `hydrateMatchLog.ts`; add shared cup outcome selectors (`formatMatchScoreBadgeLabel`, `getCupOutcomeNote`, `formatAnalystMatchOutcomeSuffix`, `isKnockoutCupDraw`) in `matchScopeHelpers.ts`; surface `AET` badges and honest penalty-shootout notes on `MatchLogCard`, `MatchLogArchive` debriefs, and both AI Analyst contexts (`hydrateAnalystContext.ts`, `tacticalAnalystContext.ts`). | S |

## Wave 11: Decoder Research & Next-Gen Pipeline

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 44 | R97 | Phone-first Pyodide profiling & cold-boot caching research | Capture real browser Pyodide stage timings, cold-boot `micropip` cost, fingerprint latency, and checkpoint overhead on `auto_save.fm` (`412×915`) to guide mobile-first speedups. | S |
| 45 | R98 | Decoder field-coverage & Live Analyst parity research | Re-baseline `npm run audit:decoder` on `fmsave 0.14.9`, separate mapper bugs from upstream schema limits, and map untapped `0.14.9` fields and Live Analyst parity gaps. | S |
| 46 | R99 | Upstream `fmsave` (`0.14.9`+) & FM27 ecosystem schema research | Audit `rhiever/fmsave` commits/issues, verify which `fm_layout_patcher.py` overlays are still needed on `0.14.9`, and classify read-only watchlist repos (Adopt/Defer/Reject). | S |
| 47 | R100 | Patch resilience, layout caching & mapper maintainability research | Design per-build layout-base caching, inventory the 18 stale payload aliases, and evaluate single-file vs split architecture for `public/fm-save-mapper.py`. | S |

## Wave 12: Decoder Speed, Parity & Data Upgrades (From R97–R100)

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 48 | R101 | Phone cold-boot & Pyodide speedups (Wheel Cache + Checkpoint Trim + Parallel Fingerprint) | Cache the pinned `fmsave` wheel via Workbox `CacheFirst` (direct `files.pythonhosted.org` URL, 0 KB `dist/` growth), overlap `computeSaveFileFingerprint` with `worker.warmup()`, and trim `fm-save-worker.js` from 5 checkpoints to 2 high-value checkpoints. | M |
| 49 | R102 | Real Qualitative Scout Badges & Division Benchmarks Fix | Fix `_extract_reliability_badges` to read `p.attributes` (`consistency`, `important_matches`, `injury_proneness`, `versatility`) for authentic zero-raw-CA/PA Scout Badges, and fix `_compute_division_benchmarks` so `divisionBenchmarks` populates reliably. | S |
| 50 | R103 | Live Analyst Training & Full Match Detail Parity + Untapped `0.14.9` Metrics | Surface already-decoded `training` schedule and full match stats (`possession`, `shots`, `CCC`, `passCompletion`) in `buildLiveTacticalAnalystContext()` within the 18k-char budget, plus home-grown flags and GK `xG prevented` / `LeagueTableRow` home-away splits. | M |
| 51 | R104 | Layout-Base Cache & Stale Schema Alias Cleanup | Persist chosen `27.0`/`27.1` layout base per build in `fm27BuildMemory.ts` to prevent double-decode trials on unseen builds, and clean up stale payload aliases (`squadPlanner[].positionCode` typing, `meta.fastSync`, legacy flat staff ratings). | S |

## Wave 13: Continuous Improvement & External Radar

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 52 | R105 | On-demand external-first Improvement Radar skill (`fm27-improvement-radar`) | Build a reusable on-demand skill and `npm run radar:sweep` script that scans FM27 community repos, AI skills/QA tools, and mobile/AI web libraries plus a light internal health snapshot, filters out already-watched, rejected, paid, or memory-editor tools, and delivers a strict Top 3–5 Adopt/Watch/Skip shortlist in plain English before updating `ROADMAP.md` or `TOOLING-WATCHLIST.md`. | S |
| 53 | R106 | `fmsave 0.14.10` upgrade & structured contract clauses | Bump `fmsave` from `0.14.9` to `0.14.10` across Dockerfile, Pyodide worker (cached wheel URL), and CI; decode all 10 newly named contract clauses (yearly wage rises, sell-on %, assist bonuses, appearance-triggered extensions & wage rises, landmark bonuses) in `public/fm-save-mapper.py` (`?v=34`) and surface them consistently in `ContractTab.tsx` and both AI Analyst contexts via shared `formatContractClauseSummary`. | S |
| 54 | R107 | "Play vs Instructions" tactical check & 3-tier Squad Depth verdicts | Inspired by `iinatee/half-space` (strictly read-only, zero raw CA/PA): compare actual competitive match stats (possession, shots, passing, xG) against the decoded FM27 team instructions in Tactics, and add a clear **First Choice / Backup / Development** 3-tier depth verdict per position on Squad, sharing the exact same selectors with the AI Analyst. | M |

## Wave 14: Youth Development & Mentoring Intelligence

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 55 | R108 | FM27 Mentoring Group Optimiser & Bad-Influence Flagger | Inspired by `ziwtir/fm-mentor-optimizer` (strictly visible FM27 data — Personality label, Determination, Leadership, Age, Squad Unit, relative star potential headroom; zero hidden attributes or raw CA/PA): flag senior bad influences to keep out of mentoring, audit active in-game groups, recommend unit-matched Mentor + Mentee groups without shuffling working ones, highlight U18/U21 prospects worth promoting to First Team training, and share the exact same plan with the AI Analyst. | M |
| 56 | R109 | Magazine-Style Season Recap & Awards Card | Inspired by `YagoBi123/FM27-Season-Recap-KR` (100% read-only from `.fm` save, zero fake data, zero raw CA/PA): surface competitive W-D-L/PPG/clean-sheet summary and 6 real awards (Player of the Season, Young Player of the Season, Golden Boot, Most Clinical Finisher, Best Wage Value, Statement Result) in Journey with a one-tap **AI Season Story** button, sharing the exact same selector with the AI Analyst. | M |

## Wave 15: FM27 27.1.1 & `fmsave 0.15.0` Parity

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 57 | R110 | `fmsave 0.15.0` upgrade, FM27 27.1.1 support & new decoded fields | Bump `fmsave` from `0.14.10` to `0.15.0` across Dockerfile, Pyodide worker (cached wheel URL), and CI (`?v=36`); fix `fm_layout_patcher.py` for `0.15.0` `read_planner_selectors(..., allow_absent)` and register `27.1.1`; decode and surface player `rawMorale`, `player_promises()`, `board_requests()`, `transfer_offers()`, Academy Coaching & Youth Recruitment facilities, coach training assignments, and Training Kit / Shirt Sleeve sponsor labels across UI and AI Analyst via shared selectors. | M |
| 58 | R111 | Reliable mobile PWA update detection & one-tap Check for Updates | Fix the `usePwaLifecycle` startup race that missed an already-installing Service Worker when `updatefound` fired before React mounted, shorten the foreground update-check interval from 30 minutes to 5 minutes, and add a one-tap **Check for Updates** button in the mobile `☰` menu (`MobileMoreSheet`) with plain-English status feedback. | S |

## Wave 16: `fmsave 0.16.0` Parity (Pressing, Loan Bids & Match Positions)

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 59 | R112 | `fmsave 0.16.0` upgrade, loan bids, pressing stats & match positions | Bump `fmsave` from `0.15.0` to `0.16.0` across Dockerfile, Pyodide worker (cached wheel URL), and CI (`?v=38`); decode `loan_offers()` (active loan bids + monthly playing fee), current-season pressing stats (`pressures_attempted`/`pressures_completed`), and named outfield `MatchPosition` in `player_match_stats`, surfacing them consistently across UI and AI Analyst via shared selectors. | M |
| 60 | R113 | Pressing Leaders, Play-vs-Instructions Pressing Check & Recent Match Positions | Built on `fmsave 0.16.0` via shared selectors (`pressingAndPositionInsights.ts`): add a **Pressing** slide to `Squad → Analytics` ranking outfielders by pressures/90 and win % with 1-tap player drill-down, add a **Pressing Execution** check to `PlayVsInstructionsCard` in Tactics comparing real pressing against Out-of-Possession Trigger Press instructions, show decoded recent positions played on `Player Detail → Attributes`, and share the exact same summaries with the AI Analyst. | S |

## Wave 17: Save Re-Sync & Cache Freshness

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 61 | R114 | History-safe same-save re-sync after decoder updates | Tie the IndexedDB decoded-save fingerprint cache (`DECODED_CACHE_SCHEMA_VERSION`) to `WORKER_CACHE_BUSTER` via a zero-dependency `decoderVersion.ts` module so re-uploading the same `.fm` save after an app/decoder update automatically runs a fresh decode, and add a one-tap **Re-decode fresh** (`forceRefresh`) button on the cache-hit notice without wiping Save Journey snapshots, progression history, chats, or plans. | S |

## Wave 18: Football Visual Analytics & Comparisons

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 62 | R115 | Player Percentile Pizza Chart | Add a lightweight, zero-dependency SVG percentile pizza chart on Player Detail showing real per-90 stats (xG, xA, key passes, passing %, pressures, tackles, rating) ranked 0–100 against squad and division benchmarks, grouped by Attacking, Possession, and Pressing/Defending (zero fake data, zero raw CA/PA). | M |
| 63 | R116 | Rolling 5-Match xG & Tactical Trendline | Add a mobile-friendly rolling 5-match average SVG line chart in `Matches → Trends & xG` plotting competitive xG For vs xG Against with green/red shaded dominance bands so managers can see whether tactical tweaks genuinely improved chance creation or rest defence. | S |
| 64 | R117 | Head-to-Head 2-Player Visual Comparison | Add a 2-player visual comparison overlay (squad vs squad or squad vs shortlist) comparing visible role profiles and real per-90 output on one clean mobile card with automatic "Who has the edge" callouts and a 1-tap AI Analyst handoff. | S |

## Wave 19: Swipe-First Mobile Navigation, Scrollable Sub-Tabs & In-Place Player Switcher

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 65 | R118 | Mobile swipe navigation, auto-hiding header & matchday-first scrollable strips | Let managers swipe left/right anywhere on mobile to step through inner sub-tabs first and then glide cleanly across the 9 sections in matchday-first order (`Home → Analyst → Matches → Tactics → Squad → Transfers → Staff → Finances → Journey`), stopping cleanly at `Home` and `Journey` with edge-back and horizontal-scroll safety; auto-centre active pills on both the top strip and inner sub-tab strips; and auto-hide the top header on scroll-down / reveal on scroll-up for full-bleed mobile reading space. | M |
| 66 | R119 | Inner screen sub-tab/filter declutter & tidy 3×3 mobile menu | Unify mobile sub-tab and filter rows into one clean, compact bar per screen (Squad, Transfers, Tactics, Matches, Staff) and turn the `☰` mobile menu (`MobileMoreSheet`) into a tidy 3×3 quick-jump grid plus compact app tools. | M |
| 67 | R120 | In-place Player & Staff switcher inside detail sheets | Add `‹ Prev` / `Next ›` buttons plus a tappable player/staff name picker inside the `PlayerDetailModal` and `StaffDetailModal` headers so managers can switch players while staying locked on the exact same tab (e.g. `Contract`, `Attributes`, or `Engine & Charts`). | S |

## Status

- **R54** — Done. Built `fm27-mobile-ux-audit` with `scripts/mobile-ux-audit.mjs` and proved it on the production build with a real `.fm` save at `390×844` and `412×915`.
- **R55** — Done. Built `fm27-bug-hunt` with `scripts/bug-hunt-walk.mjs` and proved it on the production build with a real `.fm` save.
- **R56** — Done. Share & export now drives preview, PNG filename, CSV and print from the selected report, places all five reports and four actions above the fold on mobile, and labels the read-only link as a club summary.
- **R57** — Done. Cut median mobile scroll depth by 44.6% at `390×844` (7.55 → 4.18 screens) and 46.2% at `412×915` (6.89 → 3.71 screens) with denser mobile defaults and Show More/All controls on Squad and Staff, keeping 6/6 tabs with first action in 1 screen and 0 overflow.
- **R58** — Done. Added a built-in sticky one-thumb 44px Done footer on mobile sheets in `MobileSheetFrame` (covering Share, Staff, Player, and Match sheets) with safe-area padding, `overscroll-contain`, and focus return via `useModalDialog`.
- **R59** — Done. Ran `npm run bug:hunt` on the production build with `auto_save.fm` at `390×844` and `1440×900` (both CLEAN: 0 open P0/P1/P2 bugs, 0 uncaught errors) and recorded the ledger in `docs/known-issues.md`.
- **R61** — Done. Audited all destructive clears/resets across the app and added an explicit two-step confirmation stating the exact count of decisions to be cleared in `ContractExpiryCentre` (matching `TransferPlanSandbox`, `AutoSyncWorkspace`, and `AppHeader`/`MobileMoreSheet`).
- **R64** — Done. Wired `npm run mobile:gate` (`--enforce` mode on `mobile-ux-audit.mjs`) guarding median scroll depth (`<= 5.0` at `390×844`, `<= 4.5` at `412×915`), first-action-in-1-screen (`6/6`), horizontal overflow (`0`), and overlay stacking (`0`).
- **R65** — Done. Established the recurring post-release and pre-item sweep cadence (`npm run bug:hunt` + `npm run mobile:gate`) and full severity/repro/test ledger in `docs/known-issues.md`.
- **R66** — Done. Added the Promptfoo AI Analyst evaluation suite (`evals/analyst/promptfooconfig.yaml`, `fm27-provider.mjs`, `npm run eval:analyst`) and unit-tested deterministic graders (`src/utils/analystEvalAssertions.ts`).
- **R67** — Done. Built the real-save tabs, cards, text & data sanity gate (`src/utils/uiSanityChecks.ts`, `src/utils/uiSanityChecks.test.ts`, `scripts/sanity-check.mjs`, `npm run sanity:check`) and proved all 6 tabs clean on `auto_save.fm` (0 broken tokens, 0 raw CA/PA leaks, 0 retired FM24 roles, 0 empty screens).
- **R68** — Done. Surfaced decoded Scouting Budget via shared `formatScoutingBudgetLabel` selector in `clubFinances.ts` and `HubFinancesPanel.tsx`, confirmed Journey Report uses shared `computeSquadWageSubtotal`, and closed rows 55 & 58 in `docs/data-parity-contract-map.md`.
- **R69** — Done. Bumped `rhiever/fmsave` from `0.14.5` to `0.14.7` across Dockerfile, Pyodide worker, and CI workflows; added unified `npm run check:upstream` (`scripts/check-upstream.mjs`) and weekly scheduled GitHub Actions workflow (`.github/workflows/weekly-upstream-check.yml`).
- **R70** — Done. Surfaced all 14 FM27 Staff Preferred Job ratings from `fmsave 0.14.7` across `public/fm-save-mapper.py`, `src/types/fm27.ts`, `src/utils/staffRatings.ts`, `src/components/StaffDetailModal.tsx`, and the AI Analyst `backroom_staff` summary, and bumped the decoder cache buster to `?v=28`.
- **R71** — Done. Added shared `formatTransferWindowCountdown` selector (`src/utils/transferWindowHelpers.ts`, `src/utils/transferWindowHelpers.test.ts`) and wired live transfer window open/close dates into `RecruitmentHeader.tsx`.
- **R72** — Done (verified already integrated end-to-end). `squad_planner()` is decoded in `public/fm-save-mapper.py` (`_extract_squad_planner`), hydrated into `hydratedFmSave.squadPlanner`, rendered in `SquadAnalyticsTable.tsx` / `SquadScatterAndPlannerCharts.tsx`, and sent to the AI Analyst (`squad_planner`).
- **R73** — Done (verified already integrated end-to-end). `training()` and `mentoring()` are decoded in `public/fm-save-mapper.py` (`step_3_3_tactics_and_mentoring`), surfaced in `ClubGovernanceBanner.tsx` / `LiveFmSaveProofCard.tsx`, and sent to the AI Analyst.
- **R74** — Closed (Not Adopted). Verified against `rhiever/fmsave` `src/fmsave/models/affiliates.py`: `affiliates()` returns unconfirmed club groupings (multi-club ownership), NOT the club's in-game Affiliated Clubs / loan feeder list. Skipped to preserve strict zero-fake-data accuracy.
- **R75** — Done. Added `buildNextMatchBriefing` (`src/utils/nextMatchBriefing.ts`, `src/utils/nextMatchBriefing.test.ts`) and `NextMatchBriefingCard.tsx` on the Hub with a one-tap **Build Match Plan** button wired to the AI Analyst.
- **R76** — Done. Added `buildSeasonStoryHighlights` (`src/utils/seasonStoryHighlights.ts`, `src/utils/seasonStoryHighlights.test.ts`) using shared `formatSignedClubMoney` to distil cash trend, league climb, PPG swing, and top riser/faller between two saves.
- **R77** — Done. Expanded AI Analyst deterministic Promptfoo graders with `assertDualPhaseTacticalClarity` (`src/utils/analystEvalAssertions.ts`, `src/utils/analystEvalAssertions.test.ts`) enforcing both In Possession and Out of Possession / Rest Defence coverage.
- **R78** — Done. Upgraded Analyst chat default reasoning mode to `deep_high` (matching Save Journey), removed inline `[Hub · ...]` bracket spam from prompt/render/copy while keeping `Grounded in` chips, scoped Save-to-Save Journey recaps to progression/review queries only, and added `src/utils/analystMarkdown.ts` + `src/utils/analystMarkdown.test.ts` so dividers, italics, headings, inline code, and numbered lists render cleanly.
- **R79** — Done. Eliminated endless mobile scroll on Transfers (10-card pagination in `SquadAdviceView` and `ShortlistView`, collapsible mobile Strategy & Registration drawer and 2-up KPIs in `RecruitmentHeader`) and Matches (mobile `Matches` vs `Trends & xG` 2-tab switcher and 10-match page size in `MatchLogArchive`), made `MobileHubTabs` sticky on mobile, and added direct quick-jump entries for Finances, Save Journey, Contracts, and Loans to `CommandPaletteModal`.
- **R80** — Done. Removed the mobile bottom tab bar, More tab, and Club KPIs dropdown; added `MobileClubHome` (2×2 live snapshot + 1-tap tile launcher for every section), `← Home` back bar on inner mobile screens, top-left `☰` quick-switcher drawer (`AppHeader` + `MobileMoreSheet`), and fixed the `useSheetHistory` microtask race so FM27 Knowledge Base and Share open reliably from the mobile menu (BUG-006).
- **R81** — Done. Converted multi-row wrapping sub-tabs and filter pills across Transfers (`RecruitmentHeader`, `SquadAdviceView`), Tactics (`TacticalWarRoom`), Staff (`StaffDirectory`), and Squad (`SquadListToolbar`) into single-row horizontal scrollable mobile chip bars with 44px touch targets.
- **R82** — Done. Standardised mobile cards across Staff (`StaffDirectory`), Transfers (`SquadAdviceView`), Squad (`SquadCardsList`), and Matches (`MatchLogCard`) to crisp 3-line medium cards (keeping wages, contract expiry, and xG visible at a glance without nested mini-card bloat).
- **R83** — Done. Upgraded mobile AI Analyst chat with a taller 62dvh message feed (`AnalystChatFeed`), a sticky bottom chat composer with a compact `Sync options` toggle pill (`AnalystComposer`), and a single-row scrollable `MobileHubTabs` bar.
- **R84** — Done. Locked in Wave 8 mobile invariants with `src/utils/wave8MobileShell.test.ts` and verified clean `npm run lint`, `npm run test:coverage`, `npm run build`, `npm run budget:check`, `npm run verify:precache`, and `npm run ui:audit` (`0px` overflow, `0` touch targets under 36px across all 6 sections on mobile & desktop).
- **R85** — Done. Turned `Squad → Analytics` into a focused single-row **Mobile Analytics Deck** (`SquadAnalyticsView.tsx`, `mobileAnalyticsSelectors.ts`) so one full-width visual owns the phone screen at a time.
- **R86** — Done. Built the interactive 10-zone **Pitch Zone Strength Heatmap** (`PitchZoneHeatmap.tsx`, `buildPitchZoneHeatmap` in `mobileAnalyticsSelectors.ts`) colour-coded by real depth and relative star rating with 1-tap player drill-down, wired as the default mobile analytics deck view.
- **R87** — Done. Added the **xG vs Goals & xA vs Assists Finishing Dumbbell Chart** (`FinishingDumbbellChart.tsx`, `buildFinishingDumbbellRows` in `mobileAnalyticsSelectors.ts`) with horizontal two-dot dumbbell bars, Goals/Assists toggle, 1-tap player drill-down, and clean pre-season empty state.
- **R88** — Done. Added the **Age-Curve & Minutes Peak-Window Strip** (`AgeMinutesCurveChart.tsx`, `buildAgeMinutesProfile` in `mobileAnalyticsSelectors.ts`) grouping the squad into four football age bands with minutes-weighted tappable player pills and a plain-English balance verdict.
- **R89** — Done. Added **Wage Value-for-Money** (`WageValueChart`, `buildWageValueRows` excluding missing/£0 wages and using shared `formatWeeklyWage`) and the competitive-only **Matchday xG Pulse** ribbon (`MatchdayXgPulseRibbon`, `buildMatchdayXgPulse` via `classifyMatchEntryBucket`) across both `Squad → Analytics` and `Matches → Trends & xG`. **Wave 9 complete.**
- **R90** — Done. Decluttered the mobile AI Analyst workspace: collapsed the mobile header into a single row with a `MoreHorizontal` tools tray (`Sync Status`, `Copy Chat`, `Clear Chat`), added `src/utils/analystFeedHelpers.ts` + `src/utils/analystFeedHelpers.test.ts` to auto-collapse older Analyst replies into a tappable 2-line preview on mobile, scoped follow-up prompt buttons to the latest reply only, folded `Grounded in` citations into a tappable mobile pill, added a `Jump to latest` pill when scrolled up, and hid starter prompt chips and the Next-Match Briefing card on mobile once a conversation is active.
- **R91** — Done. Turned the Staff tab into an actionable FM27 backroom audit: added `src/utils/staffActionPlan.ts` + `src/utils/staffActionPlan.test.ts` and `src/components/staff/StaffActionPlanPanel.tsx` surfacing missing non-board roles to hire, overloaded pitch coaches and weak `< 2.5★` training units, ≤190d contract calls (`Renew` vs `Upgrade`), high-wage low-rating payroll watch, a 1-tap `Ask Analyst` handoff, overloaded badges on staff cards, and single-row scrollable mobile sub-tabs.
- **R92** — Done. Eliminated 2-tap section switching and wasted vertical space on mobile: added a slim 1-tap horizontal section bar directly under the sticky mobile header (`Home`, `Analyst`, `Squad`, `Tactics`, `Transfers`, `Matches`, `Staff`, `Finances`, `Journey`) in `AppHeader`, removed the redundant `← Home` bar in `AppMainContent`, compacted `MobileClubHome` to fit cleanly in ~1 phone screen, put Match competition scope cards into a 3-up mobile row, default-collapsed `StaffActionPlanPanel` details on mobile while keeping the headline verdict and `Ask Analyst` visible, and tightened mobile padding/heights across Squad, Tactics, Transfers, Matches, Staff, and Hub.
- **R93** — Done. Turned `MobileClubHome` into a live Matchday & Club Briefing Dashboard (`src/utils/mobileClubHomeSummary.ts`, `src/utils/mobileClubHomeSummary.test.ts`, `MobileClubHome.tsx`): removed the 8 duplicate launcher tiles (already 1-tap in the sticky header strip), fixed truncation on Wage Bill and Next Match, and filled Home with live Next Match + 1-tap `Match Plan`, Last-5 competitive form pills, Action Radar alerts (availability, wage budget/runway, expiring contracts, backroom staff), and Top 3 Season Form players with 1-tap Player Detail drill-down.
- **R94** — Done. Bumped `rhiever/fmsave` from `0.14.7` to `0.14.9` across Dockerfile, Pyodide worker, and CI workflows (`?v=29` cache buster); decoded full `FinanceMonth` cashflow fields (`net`, `totalIncome`, `totalExpenditure`, `incomeExTransfers`, `expenditureExTransfers`, `netTransfers`, `monthlyWageBill`) in `public/fm-save-mapper.py`; built `buildCashflowLedgerSummary` and `formatSponsorKindLabel` in `src/utils/clubFinances.ts`; surfaced Money In vs Money Out, Total Wages Paid (players + staff), Other Running Costs, 12-Mo Avg Net, lump-sum income month detection, collapsible 12-month ledger, and real sponsor names (`Main Kit`) in `HubFinancesPanel.tsx`; clarified What-If baseline and lump-sum sponsorship timing in `FinanceScenarioPanel.tsx`; and passed the exact same cashflow summary into the AI Analyst `club_snapshot`.
- **R95** — Done. Suppressed the Pre-Flight `Re-import Required` warning banner and amber sync badges while a `.fm` save import (e.g. Stage 4/4 fixtures & match results) is still running (`shouldShowPreFlightWarningBanner` in `analystFeedHelpers.ts` + `isFmImportInProgress` guard in `AutoSyncWorkspace.tsx`, `BUG-008`); added `combinedKnownWeeklyPayroll` (`Players + Known Staff`) in `clubFinances.ts`; rewrote `HubFinancesPanel.tsx` Weekly Payroll Breakdown in plain football English (removing `(Canonical)` jargon and clarifying that `Squad Wage Subtotal` is included inside `Player Wage Bill`); and deduplicated identical Sponsorship deal subtitles (`BUG-009`).
- **R96** — Done. Detected Extra Time (`wentToExtraTime: true`) from squad `player_match_stats` appearances (`>= 100` mins) in `public/fm-save-mapper.py` (`_enrich_played_matches_extra_time`, `?v=30` cache buster) and `src/utils/hydrateMatchLog.ts`; added shared cup-tie selectors (`isKnockoutCupDraw`, `formatMatchScoreBadgeLabel`, `getCupOutcomeNote`, `formatAnalystMatchOutcomeSuffix`) in `src/utils/matchScopeHelpers.ts`; surfaced `AET` badges and honest penalty-shootout notes on `MatchLogCard.tsx`, `MatchLogArchive.tsx` debriefs, and both AI Analyst contexts (`hydrateAnalystContext.ts`, `tacticalAnalystContext.ts`).
- **R97** — Done. Profiled real browser Pyodide Full Sync (`fmsave 0.14.9`, Pyodide `314.0.8`, zero-copy `WORKERFS`) on `auto_save.fm` in mobile Chrome (`412×915`): 85.25 s total (`15.75 s` cold boot including `4.35 s` uncached `micropip`, `74.63 s` WASM decode with 70.5% in `step_1_open`/`step_2_players`/`step_5_fixtures`, `~2.44 s` across 5 checkpoints, `78 ms` hydrate+render) and recorded the profile in `docs/decode-stage-profiling.md`.
- **R98** — Done. Re-baselined `npm run audit:decoder` on `fmsave 0.14.9` (293 supplied, up from 254 on `0.14.5`; 0 warnings), uncovered two real mapper bugs (`_extract_reliability_badges` ignoring `p.attributes` and `_compute_division_benchmarks` querying non-existent `Club` fields), separated confirmed upstream schema limits from mapper gaps, and mapped untapped `0.14.9` fields + Live Analyst parity gaps in `docs/decoder-field-coverage.md`.
- **R99** — Done. Audited `rhiever/fmsave` `0.14.9` (`455c4be`), open upstream issues (`#107`, `#127`, `#129`, `#133`), active `fm_layout_patcher.py` overlays, and read-only FM27 watchlist repos into an Adopt/Defer/Reject table in `docs/decoder-research-findings.md`.
- **R100** — Done. Designed per-build layout-base caching, inventoried all 18 stale payload aliases, and evaluated mapper modularisation trade-offs in `docs/decoder-research-findings.md`, queuing **Wave 12 (R101–R104)**.
- **R101** — Done. Added Workbox `CacheFirst` route (`fm-python-wheels`) for `files.pythonhosted.org` in `vite.config.ts` (0 KB `dist/` growth), switched `public/fm-save-worker.js` to install the pinned `fmsave 0.14.9` wheel directly with PyPI fallback, trimmed browser worker checkpoints from 5 to 2 (`stage_1_squad` + `stage_4_fixtures_league`), overlapped `warmBrowserDecoder()` with `computeSaveFileFingerprint()` in `src/hooks/useFmFileIngest.ts`, bumped synced cache busters to `?v=31`, and locked all invariants in `fmSaveHydrator.test.ts`.
- **R102** — Done. Fixed `_extract_reliability_badges` in `public/fm-save-mapper.py` to read `consistency`, `important_matches`, `injury_proneness`, and `versatility` from `p.attributes` (unlocking authentic zero-raw-CA/PA qualitative Scout Badges across Squad & Analyst), fixed `step_3_3_secondary_ops` to resolve real domestic division rival club UIDs via `_extract_club_league_table_and_rules_fast` so `divisionBenchmarks` populates in `club_and_division` scope, added Python unit tests (`TestScoutBadgesAndDivisionBenchmarks`), and bumped synced cache busters to `?v=32`.
- **R103** — Done. Closed the remaining Live Analyst parity gaps in `docs/data-parity-contract-map.md` using shared selectors: `formatCompactMatchStatsSummary` (possession, shots, CCC, pass completion across `MatchLogCard` and live Analyst `recent_matches`), `buildDecodedTrainingSummary` (decoded training schedule across `LiveFmSaveProofCard` and live Analyst `training_schedule`), and `formatLeagueHomeAwaySplit` (`homeSplit`/`awaySplit` from `LeagueTableRow`); decoded `homeGrownClub`/`homeGrownNation` flags and GK `xGPrevented`/`savesTotal` in `public/fm-save-mapper.py` (`?v=33`), hydrated them into `PlayerRecord`, and surfaced compact `HGC`/`HGN` & `xGP` tags in `squad_profiles`.
- **R104** — Done. Added per-build layout-base cache helpers (`getRememberedLayoutBase`, `getLatestRememberedLayoutBase`) in `src/utils/fm27BuildMemory.ts` (refusing to lock in profiles with unavailable sections), wired `--layout-base` override ahead of `--auto-try-layout` in `server/routes/fmDecodeRoutes.ts`, typed `squadPlanner[].positionCode` on `DecodedFmSavePayload` (`src/utils/fmSaveHydrator.ts`) and promoted it from `stale` to `decoder-optional` in `src/utils/decoderFieldCoverage.ts`. **Wave 12 complete.**
- **R105** — Done. Built the on-demand external-first Improvement Radar skill (`.agents/skills/fm27-improvement-radar/`), pure filtering/dedupe/ranking helpers (`src/utils/improvementRadar.ts`, `src/utils/improvementRadar.test.ts`), and `npm run radar:sweep` runner scanning FM27 community repos, AI skills/QA tools, and mobile/AI web libraries plus a light internal health snapshot with strict Adopt/Watch/Skip filtering and `TOOLING-WATCHLIST.md` deduplication.
- **R106** — Done. Bumped `fmsave` from `0.14.9` to `0.14.10` across `Dockerfile`, `public/fm-save-worker.js` (direct Workbox-cached wheel URL), and CI workflows; decoded all 10 newly named contract clauses (yearly wage rises, sell-on %, assist bonuses, appearance-triggered extensions & wage rises, landmark bonuses) in `public/fm-save-mapper.py` (`?v=34` cache buster) without misclassifying appearance-based extensions as appearance fees; surfaced them consistently across `ContractTab.tsx` and both AI Analyst contexts via shared `formatContractClauseSummary`, updated `docs/data-parity-contract-map.md` row 21, and logged `iinatee/half-space` (pure-JS `fzstd` research) and `github/awesome-copilot` as Watch items in `TOOLING-WATCHLIST.md`.
- **R107** — Done. Built shared single-source-of-truth selectors (`src/utils/tacticalPlayAndDepth.ts`, `src/utils/tacticalPlayAndDepth.test.ts`) for the **Play vs Instructions** tactical check (comparing competitive match possession, passing, xG, and shots against decoded FM27 team instructions, excluding friendlies) and **3-Tier Squad Depth Verdicts** (First Choice / Backup / Development per position using relative stars and age only, zero raw CA/PA); surfaced them in `PlayVsInstructionsCard.tsx` (Tactics) and `SquadDepthVerdictCard.tsx` (Squad → Analytics → Depth), wired the same selectors into `buildLiveTacticalAnalystContext()`, and updated `docs/data-parity-contract-map.md` rows 99–100. **Wave 13 complete.**
- **R108** — Done. Built the visible-data **FM27 Mentoring Group Optimiser & Bad-Influence Flagger** (`src/utils/mentoringOptimizer.ts`, `src/utils/mentoringOptimizer.test.ts`, `src/components/MentoringOptimizerCard.tsx`) inspired by `ziwtir/fm-mentor-optimizer` with strict zero-hidden-attribute and zero-raw-CA/PA rules: flags senior bad influences to keep out of mentoring (highlighting any currently in active groups), audits existing decoded FM27 mentoring groups, recommends unit-matched Mentor + Mentee groups without shuffling working ones, surfaces U18/U21 prospects worth promoting to First Team training, wires into `SetPiecesAndTraining.tsx` and `buildLiveTacticalAnalystContext()`, and updates `docs/data-parity-contract-map.md` row 101 and `TOOLING-WATCHLIST.md`.
- **R109** — Done. Built the read-only **Magazine-Style Season Recap & Awards Card** (`src/utils/seasonRecapAwards.ts`, `src/utils/seasonRecapAwards.test.ts`, `src/components/SeasonRecapAwardsCard.tsx`) inspired by `YagoBi123/FM27-Season-Recap-KR`: computes competitive-only W-D-L/PPG/clean-sheet totals and 6 real awards (Player of the Season, Young Player of the Season, Golden Boot, Most Clinical Finisher, Best Wage Value, Statement Result) using shared money/wage formatters, lazy-loads inside the Journey view (`AutoSyncWorkspace.tsx`) with a one-tap **AI Season Story** button, wires the same selector into `buildLiveTacticalAnalystContext()`, updates `docs/data-parity-contract-map.md` row 102, and records `fmsave` `#138–#143` Watch notes and skipped radar repos in `TOOLING-WATCHLIST.md`. **Wave 14 complete.**
- **R110** — Done. Upgraded `fmsave` from `0.14.10` to `0.15.0` across `Dockerfile`, `public/fm-save-worker.js` (direct Workbox-cached wheel URL), and CI workflows (`?v=36` cache buster); fixed `public/fm_layout_patcher.py` for `0.15.0` `read_planner_selectors(..., allow_absent)` and `None`-returning `_planner_start` (restoring all 81 squad planner slots on `27.1.1+2511875`) and registered `27.1.1`; decoded and surfaced player `rawMorale` (`formatPlayerMoraleLabel`), `player_promises()`, `board_requests()` (`formatBoardRequestsSummary`), `transfer_offers()` (`formatActiveTransferOffersSummary`), Academy Coaching & Youth Recruitment facilities (`formatClubFacilitiesSummary`), coach training assignments (`buildDecodedTrainingSummary`), and Training Kit / Shirt Sleeve sponsor labels across UI and AI Analyst; verified on real FM27 `27.1.1+2511875` save `Kvv Zelzate 3.10.27.fm` and updated `docs/data-parity-contract-map.md` row 103. **Wave 15 complete.**
- **R111** — Done. Fixed the `usePwaLifecycle` startup race (`bindRegistrationUpdateListeners` in `src/utils/pwaUpdateCheck.ts`) so an already-installing Service Worker is never missed when `updatefound` fires before React mounts, shortened `FOREGROUND_UPDATE_CHECK_INTERVAL_MS` from 30 minutes to 5 minutes, and added a one-tap **Check for Updates** button in `MobileMoreSheet` (`AppOverlays.tsx` + `checkRegistrationForUpdateNow`) with plain-English toast feedback and regression tests in `src/utils/pwaUpdateCheck.test.ts`.
- **R112** — Done. Upgraded `fmsave` from `0.15.0` to `0.16.0` across `Dockerfile`, `public/fm-save-worker.js` (direct Workbox-cached wheel URL), and CI workflows (`?v=38` cache buster); decoded active `loan_offers()` (with monthly playing fees), current-season pressing stats (`pressures_attempted`/`pressures_completed`), and named outfield `MatchPosition` codes in `public/fm-save-mapper.py`; hydrated and surfaced them across UI (`RecruitmentHeader`, `PlayerOverviewKpiStrip`) and live AI Analyst (`recruitment`, `squad_profiles`) via shared selectors (`formatActiveTransferOffersSummary`, `formatPlayerPressingSummary`), verified on real `.fm` save `auto_save.fm`, and updated `docs/data-parity-contract-map.md` row 104 and `TOOLING-WATCHLIST.md`.
- **R113** — Done. Built pure shared selectors (`src/utils/pressingAndPositionInsights.ts`, `src/utils/pressingAndPositionInsights.test.ts`) for **Pressing Leaders** (`PressingLeadersCard.tsx` in the `Squad → Analytics` mobile deck with 1-tap player drill-down), added the **Pressing Execution** check to `buildPlayVsInstructionsReport` / `PlayVsInstructionsCard` (comparing real outfield pressing volume & win % against Out-of-Possession Trigger Press instructions), surfaced decoded recent positions played on `Player Detail → Attributes` (`Last 5 Match Form`), wired the exact same summaries into `buildLiveTacticalAnalystContext()`, and updated `docs/data-parity-contract-map.md` row 105. **Wave 16 complete.**
- **R114** — Done. Extracted `WORKER_CACHE_BUSTER` and `normalizeDecoderVersionTag` into zero-dependency `src/utils/decoderVersion.ts` (re-exported by `fmSaveHydrator.ts` so bundle splitting stays unchanged), tied `DECODED_CACHE_SCHEMA_VERSION` in `src/services/saveCache.ts` to `WORKER_CACHE_BUSTER` so re-uploading the same `.fm` save after a decoder update automatically runs a fresh decode, added `forceRefresh` + `setCacheHitFile` in `src/hooks/useFmFileIngest.ts` and a one-tap **Re-decode fresh** button (`min-h-[36px]`) on the cache-hit banner in `AutoSyncWorkspace.tsx` without wiping Save Journey history or progression snapshots, and locked all invariants in `decoderCacheBuster.test.ts`, `fingerprintCache.test.ts`, and `useFmFileIngest.test.ts`. **Wave 17 complete.**
- **R115** — Done. Built the lightweight zero-dependency SVG **Player Percentile Pizza Chart** (`src/utils/playerOutputPizza.ts`, `src/utils/playerOutputPizza.test.ts`, `src/components/charts/OutputPercentilePizzaChart.tsx`) on `Player Detail → Engine & Charts` (`EngineTab.tsx`, `PlayerDetailModal.tsx`): ranks real decoded per-90 season stats (`0–100`) grouped by Attacking, Possession, and Pressing & Defending (plus GK shot-stopping & distribution), with a Squad vs Position Group cohort switcher, 90-minute minimum sample guard, honest `--` handling for missing stats, transparent division context label, zero fake data, zero raw CA/PA, and `docs/data-parity-contract-map.md` row 106.
- **R116** — Done. Built the mobile-first zero-dependency SVG **Rolling 5-Match xG & Tactical Trendline** (`src/utils/rollingXgTrend.ts`, `src/utils/rollingXgTrend.test.ts`, `src/components/charts/RollingXgTrendChart.tsx`) in `Matches → Trends & xG` (`MatchLogArchive.tsx`): scopes strictly to competitive (League + Cup) fixtures via `classifyMatchEntryBucket`, plots rolling xG For vs xG Against with green/red crossover-interpolated dominance bands and tappable match snapshots, shares `formatRollingXgTrendSummary` with `buildLiveTacticalAnalystContext()` (`recent_matches`), and records row 107 in `docs/data-parity-contract-map.md`.
- **R117** — Done. Built the **Head-to-Head 2-Player Visual Comparison** (`src/utils/headToHeadComparison.ts`, `src/utils/headToHeadComparison.test.ts`, `src/components/HeadToHeadCompareModal.tsx`) for both squad-vs-squad (`SquadCompareView.tsx`) and squad-vs-shortlist (`CompareTargetModal.tsx`): compares visible FM27 dual-phase role profiles (`evaluateDualPhaseRoles`), shared weekly wages (`formatWeeklyWage`, `--` for £0/missing), and real per-90 output with automatic **Who Has the Edge** callouts and a 1-tap **Ask Analyst** handoff, zero raw CA/PA, and `docs/data-parity-contract-map.md` row 108. **Wave 18 complete.**
- **R118** — Done. Built swipe-first mobile navigation, matchday-first section ordering (`Home → Analyst → Matches → Tactics → Squad → Transfers → Staff → Finances → Journey`), auto-hiding mobile header on scroll-down / instant reveal on scroll-up, and auto-centred scrollable top & inner tab strips (`src/utils/mobileSwipeNav.ts`, `src/utils/mobileSwipeNav.test.ts`, `src/hooks/useMobileSwipeNav.ts`, `AppHeader.tsx`, `AppMainContent.tsx`, `App.tsx`, `MatchLogArchive.tsx`, `TacticalWarRoom.tsx`, `SquadAnalyticsTable.tsx`, `RecruitmentWorkspace.tsx`, `RecruitmentHeader.tsx`, `StaffDirectory.tsx`); two-level swipe steps through inner sub-tabs first before gliding to the next/previous main section, stops cleanly at `Home` and `Journey`, protects Android/iOS edge-back gestures and horizontal chip/table scrolling, and passes `npm run ui:audit` (`0px` overflow, `0` targets under 36px across all 6 sections).
- **R119** — Done. Streamlined `MobileMoreSheet.tsx` into a tidy 3×3 matchday-first quick-jump grid (`MOBILE_SECTION_ORDER`), compact 2-column Tools & Data grid, and collapsible Storage & Privacy disclosure; hid table-only View Presets on mobile Cards mode in `SquadListToolbar.tsx` with auto-centring when visible; tightened `StaffDirectory.tsx` mobile department filters with edge-fade cues; and locked invariants in `src/utils/wave8MobileShell.test.ts`.
- **R120** — Done. Built pure in-place detail switcher helpers (`src/utils/detailEntitySwitcher.ts`, `src/utils/detailEntitySwitcher.test.ts`) and reusable `DetailEntitySwitcherBar.tsx` (`‹ Prev` / searchable picker / `Next ›`) inside `PlayerDetailModal.tsx` and `StaffDetailModal.tsx` (wired via `AppOverlays.tsx`): switching players keeps the manager locked on their current tab (e.g. `Contract`, `Attributes`, `Roles & Fit`, `Engine & Charts`) instead of resetting to Overview, with zero raw CA/PA and documented design-system surface tokens. **Wave 19 complete.**
- **Next up:** Remaining Wave 3 items require user/physical inputs (**R60** second distinct `.fm` save, **R62** manual screen-reader pass, **R63** real Android phone offline & timing proof), or run `npm run radar:sweep` whenever you want a fresh batch of ideas.

The closed roadmap and its delivered history are in
[`docs/roadmap-2026-11-28.md`](./docs/roadmap-2026-11-28.md).
