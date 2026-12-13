# FM27 Command Hub roadmap

Last updated: 6 December 2026
Status: active
Previous archived roadmaps:
- [docs/roadmap-2026-12-06.md](./docs/roadmap-2026-12-06.md) (Waves 1–28, `R54`–`R152`)
- [docs/roadmap-2026-11-28.md](./docs/roadmap-2026-11-28.md) (Early `R01`–`R53` baseline)

## What this roadmap is for

This roadmap keeps the app fast, accurate, and easy to maintain:
1. Keep mobile experiences short, readable, and touch-safe.
2. Enforce single-source parity across `.fm` save decoding, UI views, exports, and the AI Analyst.
3. Keep verification fast and workspace context lean.

## Rules

- One roadmap item per Go (or one scoped wave when explicitly grouped); finish and verify before moving on.
- Every item gets a matching test for the behaviour it fixes or adds, plus a real-save browser check when touching save data or layout.
- Mobile changes cut unnecessary scroll without hiding data behind unmarked controls.
- Read-only share links remain club summaries (`squad/staff/matches/finances/contracts` reports drive CSV/print/PNG).
- Never commit `.fm` saves, decoded payloads, screenshots, `__pycache__/`, or build output.

## Bug terms

- **P0:** data loss, crash, or broken import/backup/app boot.
- **P1:** main action gives the wrong result or two screens/Analyst disagree.
- **P2:** layout, scroll depth, wording, or minor visual fault.

## Current baseline (13 December 2026)

- **Save decoder:** `fmsave==0.18.4` in Docker `/opt/fmsave-venv` and browser Pyodide `314.0.8` (`?v=45`).
- **Tests & coverage:** `1,243+` TypeScript tests + `80` Python tests (`92%` lines, `79%` branches, `89%` functions coverage floors).
- **App shell:** Six main sections (`Hub & Analyst`, `Squad`, `Tactics & Corners`, `Transfers`, `Matches`, `Staff`); Wave 24 4-world mobile strip (`Today · Matchday · Squad · Transfers` + header `Ask`) verified at `390×844`, `412×915`, and Pixel 10 Pro XL `448×998`.

## Deferred trust items (only when explicitly requested)

| ID | Item | Status / Note | Effort |
| --- | --- | --- | --- |
| R60 | Second-club real-save coverage | Deferred — needs second-club `.fm` file & self-hosted runner setup (`FM27_REAL_SAVE_DIR`). | M |
| R62 | Manual screen-reader pass | Deferred — requires hands-on TalkBack/VoiceOver walk (`a11y:audit` automates WCAG 2.2 AA). | M |
| R63 | Real-phone offline proof | Deferred — requires physical Android PWA install check offline (`offline:check` covers Chromium). | M |

*(Wave 3 `R61` Undo coverage completed and archived in [docs/roadmap-2026-12-06.md](./docs/roadmap-2026-12-06.md).)*

## Wave 29: Quota, Tooling, Rules & Bundle Efficiency

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 100 | R153 | Rules, roadmap archive & skill diet | Archive Waves 1–28 (`104 KB → ~5 KB` `ROADMAP.md`), deduplicate `AGENTS.md` / `.agent/rules/core.md` (`-49%`), delete obsolete `.agent/rules/mobile-overhaul.md`, adopt lean 1–2 primary `fm27-*` skill loading, and fix contradictions across `.agents/skills/*` and global `fm27-save-reader-and-app-merge`. | S |
| 101 | R154 | Single-pass quiet verification (`verify:gate`) & faster `a11y:audit` | Add `scripts/lib/quiet-test-reporter.mjs` (`700 KB → <1 KB` test logs), add `npm run verify:gate` with `PYTHONPYCACHEPREFIX=/tmp/fm27-pycache`, drop duplicate `npm test` before `test:coverage` in `ci.yml`, and deduplicate the redundant 252 MB save import in `a11y-audit.mjs`. | S |
| 102 | R155 | Cold-start `fm27Roles.json` fix, lazy Hub panels, single-pass `solveBestXi` & dead-module cleanup | Remove unused `inferFm27Roles` leak in `src/data/squadData.ts` (`initial JS 131.5 → 125.0 KiB`), isolate `fm27Roles.json` in one `fm27-roles-data` lazy chunk, lazy-load `HubFinancesPanel`/`DataQualityPanel`/`SaveCompatibilityPanel` with mobile view gating, share `TacticalWarRoom` `BestXiResult` into `InteractivePitchBuilder`, and delete 4 retired dead files. | M |

## Wave 30: Headroom, Cleanliness & Verification

| Rank | ID | Item | Why it matters | Effort |
| ---: | --- | --- | --- | --- |
| 103 | R156 | Reclaim App Size Headroom & Post-Wave-29 Phone Check | Consolidate remaining lazy-only `lucide-react` icons and 12 shared lazy UI primitives (`shared-lazy-ui`), sever `fmSaveHydrator → fmFileImporter` via `displayValue.normalizePlayerName`, delete retired `liveBridge`, `SquadAgeValueScatterPlot`, `inspectFmSaveBuffer`, and unused `fmSyncEngine`/CSV/prose exports, remove `SquadCardsList` duplicate card evaluation + unreachable `sm:hidden` block, optimise `public/icons/*.png` (`125.0 → 29.2 KiB`), and verify the Wave 29 + R156 build on `auto_save.fm`. | S |
| 104 | R157 | Deep Space Reclaim: Entry Shell Eviction, Lazy Chunk Consolidation & Dist Python Compaction | Extract zero-dependency `moneyFormat.ts` + local `EMPTY_MATCH_LOGS` in `campaignState.ts` to evict `clubFinances.ts`, `staffRatings.ts`, and `matchAndTacticsData.ts` from `index-*.js`; consolidate fragmented lazy modules into bounded domain chunks in `vite.config.ts`; AST-compact emitted `dist/*.py` at build time while keeping `public/*.py` untouched (`?v=43`). | S |

## Status

- **R153** — Done. Archived Waves 1–28 (`R54`–`R152`) to `docs/roadmap-2026-12-06.md` (preserving `docs/roadmap-2026-11-28.md` reference); deduplicated `AGENTS.md` and `.agent/rules/core.md`; deleted finished `.agent/rules/mobile-overhaul.md`; trimmed `SKILLS-MAP.md` to active task mapping; aligned `fm27-release-check`, `fm27-performance-audit`, `ARCHITECTURE.md`, and global `fm27-save-reader-and-app-merge` skill with `fmsave 0.18.0`, `?v=43`, PR auto-merge, and `npm run verify:gate`.
- **R154** — Done. Added failure-only `scripts/lib/quiet-test-reporter.mjs` (tested in `src/utils/quietTestReporter.test.ts`), added `test:quiet`, `test:coverage:quiet`, and `verify:gate` (`scripts/verify-gate.mjs`) in `package.json`, eliminated duplicate `npm test` + isolated `PYTHONPYCACHEPREFIX=/tmp/fm27-pycache` in `.github/workflows/ci.yml`, and refactored `scripts/a11y-audit.mjs` so multi-profile desktop/mobile runs import `.fm` once after checking empty first-run landmarks.
- **R155** — Done. Removed `inferFm27Roles` re-export from `src/data/squadData.ts`, added `fm27-roles-data` shared chunk splitting in `vite.config.ts`, lazy-loaded `HubFinancesPanel`, `DataQualityPanel`, and `SaveCompatibilityPanel` (plus mobile viewport/tab gating on off-screen selectors and pre-flight validation) in `src/components/AutoSyncWorkspace.tsx`, passed memoized `BestXiResult` from `TacticalWarRoom.tsx` to `InteractivePitchBuilder.tsx` to skip duplicate `solveBestXi`, deleted retired `MobileBottomNav.tsx` (+ test), `HeadToHeadCompareModal.tsx`, `FootballAnalyticsCharts.tsx`, and `seasonStoryHighlights.ts` (+ test), updated `docs/component-map.md` and `docs/performance-budgets.md`, and locked invariants in `src/utils/startupBundle.test.ts`. **Wave 29 complete.**
- **R156** — Done. Consolidated all 83 lazy-only `lucide-react` icons into `lucide-lazy-icons` and 12 lazy-only UI/chart modules into `shared-lazy-ui` in `vite.config.ts`; moved `normalizePlayerName` into `src/utils/displayValue.ts` so `fmSaveHydrator.ts` no longer pulls `fmFileImporter.ts`; deleted retired `liveBridge.ts` (+ test), `SquadAgeValueScatterPlot`, `inspectFmSaveBuffer`, unused `fmSyncEngine` legacy helpers, dead `matchAndTacticsData`/`FM27_ENGINE_KNOWLEDGE_BASE` prose, and zero-caller exports; removed `SquadCardsList.tsx`'s duplicate `evaluateSquadPlayerCard` call and unreachable `sm:hidden` block; palette-optimised `public/icons/*.png` (`125.0 → 29.2 KiB`); reclaimed `app JS (gzip)` `598.9 → 587.3 KiB`, `dist/` `3.00 → 2.89 MB`, and `precacheEntries` `117 → 98`; locked invariants in `src/utils/startupBundle.test.ts`; and verified all real-save browser gates (`ui:audit`, `device:matrix`, `sanity:check`, `a11y:audit`, `mobile:gate`) on `auto_save.fm`.
- **R157** — Done. Extracted zero-dependency `src/utils/moneyFormat.ts` (re-exported cleanly from `clubFinances.ts` and guarded as single source in `clubFinances.test.ts`) + repointed `mobileClubHomeSummary.ts` and replaced `COMPETITIVE_MATCH_LOGS` in `campaignState.ts` with `EMPTY_MATCH_LOGS`, evicting `clubFinances.ts`, `staffRatings.ts`, and `matchAndTacticsData.ts` from `index-*.js` (`initial JS` `124.6 → 114.6 KiB / 132.8 KiB` gz, `initial shell transfer` `145.7 → 135.8 KiB / 175.8 KiB`); consolidated fragmented lazy modules into 9 topologically layered, cycle-free lazy groups in `vite.config.ts` (`app JS` `587.3 → 562.4 KiB / 600.6 KiB` gz across `32` chunks down from `83`, `precacheEntries` `98 → 47 / 130`, `largest lazy chunk` `29.9 → 29.7 KiB / 43.9 KiB` gz); added AST-verified build-time `compact-dist-python` for `dist/*.py` (`fm-save-mapper.py` `489.7 → 353.7 KiB`, `fm_layout_patcher.py` `27.2 → 18.3 KiB`, `total dist/` `2.89 → 2.74 MB / 3.05 MB`) leaving `public/*.py` and `?v=43` untouched; verified 100% decoded data parity on `auto_save.fm`, locked guards (including static chunk cycle check) in `src/utils/startupBundle.test.ts`, and passed all browser suites (`ui:audit`, `device:matrix`, `sanity:check`, `a11y:audit`, `mobile:gate`, `smoke:e2e`, `offline:check`) on `auto_save.fm`.
- **R158** — Done. Implemented single-source Loan Watch (`src/utils/loanWatch.ts`, `LoanWatchSection.tsx`) covering both Loans Out (`loansOut[]` decoded via `public/fm-save-mapper.py` `?v=44` without polluting `players[]`) and Loans In (`players[].loanDetails`), with parent/borrower wage split, loan end & months left, competitive minutes/ratings/G+A, contract-expires-with-loan risk flag, deterministic verdicts, `ContractTab.tsx` loan details, `PositionalDepthView.tsx` `"On Loan In"` label fix, and identical `league_level_and_loans` Analyst parity (`tacticalAnalystContext.ts`).
- **R159** — Done. Brought dependencies and save decoder up to date: merged Dependabot PR #269 (`astral-sh/uv` `0.13.13`) and bumped `uv` to `0.13.15` in `Dockerfile`; upgraded `fmsave` from `0.18.0` to `0.18.4` (FM27 27.2.0 layout support, bounded player completeness memory, faster match-report decoding) across `Dockerfile`, `public/fm-save-worker.js`, CI workflows, and docs with synced `?v=45` cache busters; fixed `team_match_stats_fast` `TypeError` on `fmsave 0.18.3+` (`_squads` `seed_run: bytes` vs legacy regex `seed_pattern`) with unit + real-save regression coverage; upgraded outdated npm packages (`@google/genai 3.9.0`, `helmet 9.0.0`, `lucide-react 1.91.0`, `vite 8.4.2`, `@tailwindcss/vite`/`tailwindcss 4.3.5`, `@fontsource-variable/* 5.3.1`, `react`/`react-dom 19.3.1`, `oxlint 1.97.0`, `prettier 3.10.2`, `tsx 4.23.16`, `@types/node`/`@types/react`); and passed full `verify:gate`, real-save regression, and browser audits.
- **Next up:** Select the next item with Bobby (recommended: **R160**; excluding `R60`, `R62`, and `R63`).
