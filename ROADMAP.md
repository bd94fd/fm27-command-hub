# FM27 Command Hub roadmap

Last updated: 13 December 2026 · Status: complete (all active items R01–R169 done; R60, R62, R63 deferred)
Archived roadmaps:
- [docs/roadmap-2026-12-13.md](./docs/roadmap-2026-12-13.md) (Waves 29–30, `R153`–`R159`)
- [docs/roadmap-2026-12-06.md](./docs/roadmap-2026-12-06.md) (Waves 1–28, `R54`–`R152`)
- [docs/roadmap-2026-11-28.md](./docs/roadmap-2026-11-28.md) (`R01`–`R53` baseline)

## Rules

- One roadmap item per Go (or one scoped wave); finish and verify before moving on.
- Every item gets a matching test, plus a real-save browser check when touching save data or layout.
- Mobile changes cut scroll without hiding data behind unmarked controls.
- Read-only share links remain club summaries; never commit `.fm` saves, decoded payloads, screenshots, `__pycache__/`, or build output.
- **Bug terms:** **P0** crash/data loss/broken boot; **P1** wrong result or screen/Analyst disagreement; **P2** layout, scroll, wording, or minor visual fault.

## Current baseline (13 December 2026)

- **Save decoder:** `fmsave==0.18.4` in Docker `/opt/fmsave-venv` and browser Pyodide `314.0.8` (`?v=46`).
- **Tests & coverage:** `1,245+` TypeScript tests + `82` Python tests (`92%` lines, `79%` branches, `89%` functions floors).
- **App shell:** Six sections (`Hub & Analyst`, `Squad`, `Tactics & Corners`, `Transfers`, `Matches`, `Staff`); 4-world mobile strip (`Today · Matchday · Squad · Transfers` + header `Ask`) verified at `390×844`, `412×915`, and `448×998`.

## Deferred trust items (only when explicitly requested)

| ID | Item | Status / Note | Effort |
| --- | --- | --- | --- |
| R60 | Second-club real-save coverage | Deferred — needs second-club `.fm` file & self-hosted runner (`FM27_REAL_SAVE_DIR`). | M |
| R62 | Manual screen-reader pass | Deferred — requires hands-on TalkBack/VoiceOver walk (`a11y:audit` covers WCAG 2.2 AA). | M |
| R63 | Real-phone offline proof | Deferred — requires physical Android PWA offline check (`offline:check` covers Chromium). | M |

## Status

- **R160** — Done. Deep space reclaim & Neon medium-thinking quota diet: pruned 22 unused generic skills from `.agents/skills/` (`3.4 MB → 196 KB`, `30 → 8` indexed skills); archived `R153`–`R159` to `docs/roadmap-2026-12-13.md` and trimmed `ROADMAP.md`, `ARCHITECTURE.md`, `AGENTS.md`, and `.agent/rules/*.md` (`35.9 KB → ~18 KB` always-loaded context); extended `vite.config.ts` `compact-dist-python` with AST-verified type-annotation stripping (`dist/*.py` `-11.4 KB`) and added build-time `esbuild` minification of `dist/fm-save-worker.js` (`-7.8 KB`), leaving `public/` source files and `?v=45` untouched; verified with `verify:gate`, real-save regression, and `smoke:e2e`.
- **R161** — Done. Evicted `saveDataQuality` (`37.9 KB` / `8.6 KiB` gz, including `decoderFieldCoverage.ts`) from `AutoSyncWorkspace.tsx`'s eager Hub mount by computing `buildSaveDataQualityReport` lazily inside `DataQualityPanel.tsx`, extracted `src/components/analyst/HubOnboardingCard.tsx`, and locked the lazy boundary in `src/utils/startupBundle.test.ts`.
- **R162** — Done. Added `scripts/run-tests.mjs` using `--experimental-test-isolation=none` for the 191 unit test files while keeping process-memory stress tests (`server/fmDecodeStress.test.ts`) isolated, fixed `globalThis.window` cleanup in `fmStorage.test.ts` and listener guards in `fmSaveReader.ts`, cutting `test:coverage:quiet` wall-clock time from `~129s` to `~25s` (5.4× faster local & CI verification) with full coverage floors preserved.
- **R163** — Done. Profiled `auto_save.fm` on `fmsave 0.18.4` and deferred `save.player_promises()` out of `step_open()` into `step_players()` (`_populate_deferred_player_promises`, `?v=46`) so `step_open()` no longer blocks on the ~16s cold `ctx.player_records()` scan before returning club name, game date, and Stage 1 progress; preserved 100% real-save fingerprint parity (`45.7s`, 0 warnings) and verified with Python unit tests, `verify:gate`, and mobile Pyodide `smoke:e2e`.
- **R164** — Done. Split `Fm27BinaryCalibrationLab.tsx` (`1,826 → 1,458` lines) by extracting `src/components/calibration/CalibrationGovernanceTab.tsx` as a lazy-loaded tab chunk and locked the lazy boundary in `src/utils/startupBundle.test.ts`.
- **R165** — Done. Lazy-split the two largest workspace chunks: `TacticalWarRoom.tsx` (`SetPiecesAndTraining`, `MatchPrepCard`, `MatchdayCompanionView`, `PlayVsInstructionsCard`) and `RecruitmentWorkspace.tsx` (`ShortlistView`, `SquadAdviceView`, `ScoutTargetDetailModal`, `AgentQuoteEditorModal`, with modals gated on open state), slashing largest-lazy-chunk parse weight and locked in `src/utils/startupBundle.test.ts`.
- **R166** — Done. Lazy-split `PlayerDetailModal.tsx` (`AttributesTab`, `ContractTab`, `RolesTab`, `EngineTab` via `React.lazy` + on-demand `import('../utils/playerCardExport')` on PNG export), cutting the player modal chunk sharply and locked in `src/utils/startupBundle.test.ts`.
- **R167** — Done. Removed `DataQualityPanel` from `shared-lazy-ui` in `vite.config.ts` so `saveDataQuality` stays truly isolated on the Data Quality tab, and consolidated the 13 tiny secondary sub-tab chunks from `R165`–`R166` into 3 cycle-free domain lazy chunks (`lazy-player-detail-tabs`, `lazy-tactics-subtabs`, `lazy-transfers-subtabs`) to reclaim gzipped app JS headroom and precache entries.
- **R168** — Done. Lazy-loaded `MatchXgMomentumChart`, `RollingXgTrendChart`, and `MatchdayXgPulseRibbon` in `MatchLogArchive.tsx` (grouped cleanly in `lazy-match-charts` in `vite.config.ts`), severed `SquadAnalyticsTable.tsx` from eager `shared-lazy-save-runtime` via dynamic `import('../services/saveCache')` on archive reset, folded exclusive helpers (`pitchFamiliarity`, `OutputPercentilePizzaChart`, `playerRoleChartProfile`, `playerOutputPizza`, `shortlistFilterEngine`) into their owning `lazy-*` groups to eliminate static chunk import cycles (`54` precache entries), and locked the new boundaries in `src/utils/startupBundle.test.ts`.
- **R169** — Done. Cleared all 4 moderate npm audit advisories (`glob` / `minimatch` under `vite-plugin-pwa` → `workbox-build`) via semver-compatible `overrides` (`glob@^14.0.9`, `minimatch@^11.0.13`) in `package.json` (`0` vulnerabilities, `553` licences clean), and completed full release sign-off across all 15 verification gates including `ui:audit`, `device:matrix` (7 profiles), `sanity:check`, `a11y:audit` (43 checks), `mobile:gate`, `offline:check` (29 checks), and real-save `smoke:e2e` (52 checks across desktop + mobile Pyodide on `auto_save.fm`).
- **Next up:** Active roadmap complete (`R01`–`R169` done). Only the 3 explicitly deferred physical-device / second-save items remain (`R60`, `R62`, `R63`).
