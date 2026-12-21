# FM27 Command Hub — Architecture Map

Quick module index; subsystem detail lives in `docs/`.

## 1. Entrypoints, Shell & Deployment
- `server.ts` — Express 5 entrypoint (`trust proxy`, Helmet, gzip, pre-body `HUB_ACCESS_TOKEN` gate on `/api/fm27`, route-scoped JSON limits, JSON `/api/{*splat}` 404, Vite dev / `dist/` SPA fallback).
- `src/App.tsx`, `src/CommandHubApp.tsx`, `src/hooks/`, `src/components/shell/` — 103-line lazy root wrapper (`src/App.tsx`) around `src/CommandHubApp.tsx` (React 19 shell) and `SharedReportView`, app hooks (`useAppNavigation`, `useSavePersistence`, `useFmSaveImport`, `useFmFileIngest`, `useAnalystDispatch`, `useOverlayState`, `useCampaignSummaries`, `useLiveGovernance`, `usePwaLifecycle`, `useUploadWakeLock`), and chrome (`AppHeader`, `AppMainContent`, `AppOverlays`, `MobileClubHome`, `SaveLibraryDrawer`, `DemoModeBanner`, `BackgroundSyncPill`, `ClubBaselineStrip`). See `docs/app-map.md` and `docs/component-map.md`.
- `Dockerfile` / `render.yaml` — 2-stage container (`/opt/fmsave-venv` `fmsave==0.21.0`, `PORT=8080`, `GET /api/health`).
- `.github/workflows/ci.yml` & `release.yml` — CI (`py_compile`, Python tests, `lint`, `format:check`, `check:app-map`, `test:coverage:quiet`, `build`, `build:server`, `budget:check`, `verify:precache`) and `v*` tag releases (`docs/release-process.md`).
- `vercel.json` — PR previews & production static deploy; mirrors `server/contentSecurityPolicy.ts` CSP and SPA rewrites excluding `/api/`.

## 2. `.fm` Save Decoding Pipeline
- `public/fm-save-mapper.py` — Pass 0 Python extractor (pinned `fmsave==0.21.0`): single-pass `game_db` borrow, club-scoped fast extractors, `_finalize_payload_dict()` + `deep_scrub_ca_pa()`, CLI JSON & `step_*` API. **Large (~11k lines): use `rg -n` + bounded reads.**
- `public/fm_layout_patcher.py` & `public/fm_fmsave_adapter.py` — Runtime FM27 layout patcher, fmsave compatibility adapter, dynamic build registration, telemetry reset.
- `public/fm-save-worker.js` — Pyodide `314.0.8` Web Worker (native `compression.zstd`, zero-copy `WORKERFS`, 64 MB MEMFS cap, `?v=92`).
- `server/routes/fmDecodeRoutes.ts` — Opt-in chunked upload (`/init`, `/chunk`, `/finish`, `/job/:jobId`), 1 GB total / 8 MB chunk caps, single-job `503`, `507` OOM fallback, `rawPayloadJson` passthrough.
- `src/services/fmSaveReader.ts` — On-phone decode client (terminates worker after decode/cancel) + opt-in server upload (2 MB slices × 4) with Pyodide fallback.
- `src/utils/fmSaveHydrator.ts`, `hydrateAnalystContext.ts`, `analystPayload.ts` — Payload hydration, Analyst context block, diagnostics & pre-flight validation.

## 3. Server AI & Prompts
- `server/config.ts` & `server/geminiService.ts` — `GEMINI_API_KEY`, `gemini-3.5-flash-lite` (Fast/Fallback), `gemini-3.6-flash` (Deep), `45s`/`60s` timeouts, retired-model filter, 503/429 retry & Fast failover.
- `server/routes/fm27Routes.ts` & `server/middleware/securityGuard.ts` — `/client-error`, `/usage`, `/usage-summary`, `/tactical-chat` (strict user/model alternation), `/analyze-screenshot`, `/match-debrief`, `/journey-report`, rate limits & `HUB_ACCESS_TOKEN`.
- `server/prompts.ts`, `server/schemas.ts`, `src/utils/analystResponse.ts` — Patch 27.1.0 prompts, JSON schemas, and sole model-output parser/repairer.

## 4. Domain Engines (`src/utils/` & `src/data/`)
- `src/data/fm27Roles.json` & `fm27KnowledgeBase.ts` — Patch 27.1.0 IP + OOP roles & playbook.
- `dualPhaseRoleEngine.ts`, `bestXiSolver.ts`, `clubDnaEngine.ts`, `metaScoreEngine.ts`, `cardIntelligenceEngine.ts` — Role scoring (`ST`↔`STC`), Best/Rotated XI, `PosFam` gate, Surplus `-22`, DNA & card verdicts.
- `transferAudit.ts`, `recruitmentHelpers.ts`, `loanWatch.ts`, `clubFinances.ts`, `moneyFormat.ts` — Transfer/loan verdicts, depth gaps, financial runway & scenarios.
- `tacticalAnalystContext.ts`, `analystPayload.ts`, `offlineBriefingEngine.ts` — Live Analyst prompt builder & offline fallback (`analystPayload` → `tacticalAnalystContext`, never reverse).
- `squadViewHelpers.ts`, `progressionDiff.ts`, `saveSnapshotDiff.ts`, `seasonInsights.ts`, `restDefenseEngine.ts`, `playerComparisonEngine.ts`, `transferPlan.ts`, `reportExport.ts`, `shareSummary.ts`, `staffOrgChart.ts`, `errorReport.ts`, `usageSignals.ts` — Squad/Journey/plan/export/staff/telemetry engines.

## 5. Persistence & UI (`src/services/` & `src/components/`)
- `fmStorage.ts`, `saveCache.ts`, `saveCacheDb.ts`, `chatStorage.ts`, `transferPlan.ts`, `contractPlan.ts` — `localStorage` + IndexedDB persistence, quota pruning (`selectCacheKeysToPrune`), per-club chat & plans (isolated from decoded save state).
- `AutoSyncWorkspace.tsx` (`src/components/analyst/`), `TacticalWarRoom.tsx`, `InteractivePitchBuilder.tsx`, `SquadAnalyticsTable.tsx` (`src/components/squad/`), `RecruitmentWorkspace.tsx` (`src/components/recruitment/`), `MatchLogArchive.tsx`, `SaveSnapshotDiffPanel.tsx`, `SetPiecesAndTraining.tsx`, `StaffDirectory.tsx`, `src/components/player-detail/` (`playerCardExport.ts`).

## 6. Verification
- `npm run verify:gate` (Python compile/tests, `lint`, `format:check`, `check:app-map`, `test:coverage:quiet`, `build`, `build:server`, `budget:check`, `verify:precache`, optional `-- --browser=ui|save|all`).
- `npm run check:app-map` verifies `docs/app-map.json` (and companion `docs/app-map.md`) against live tabs, URL panels, global overlays, and Express API endpoints.
- Browser gates: `smoke:e2e`, `a11y:audit`, `keyboard:audit`, `device:matrix`, `device:webkit`, `offline:check`, `ui:audit`, `bug:hunt`, `mobile:gate`, `parity:snapshot`/`parity:compare`.
