# FM27 Command Hub — Architecture Map

Quick file index so developers and AI agents can jump directly to the right module without scanning the repository. Keep this page short; subsystem detail belongs in `docs/`.

## 1. Entrypoints, Shell & Deployment
- `server.ts` — Express 5 app entrypoint (`trust proxy`, Helmet, gzip, pre-body `HUB_ACCESS_TOKEN` gate on `/api/fm27`, 25 MB global body cap, JSON `/api/{*splat}` 404, Vite dev / static `dist/` SPA fallback).
- `src/App.tsx` — Root React 19 shell. It keeps the shared tab state, derived summaries and the render tree, and passes counts and callbacks down.
- `src/hooks/` — App-level logic: `useAppNavigation`, `useSavePersistence`, `useFmSaveImport`, `useFmFileIngest`, `useAnalystDispatch`, `useOverlayState`, `useCampaignSummaries`, `useLiveGovernance`, `usePwaLifecycle`, `useUploadWakeLock` and the other state hooks.
- `src/components/shell/` — `AppHeader`, `AppMainContent`, `AppOverlays`, `BackgroundSyncPill` and `ClubBaselineStrip`. `docs/component-map.md` records ownership.
- `Dockerfile` / `render.yaml` — 2-stage container with `/opt/fmsave-venv` (`fmsave==0.18.0`), `PORT=8080`, `GET /api/health`.
- `.github/workflows/ci.yml` — Python compile and tests, `npm run lint` (TypeScript plus `oxlint`), `npm run format:check`, `npm test`, `npm run test:coverage`, `npm run build`, `npm run budget:check`, `npm run verify:precache`, then a bundle size summary.
- `.github/workflows/release.yml` — A `v*` tag runs lint, tests, build and `budget:check`, writes notes from commits since the previous tag, and creates or updates the GitHub release. See `docs/release-process.md`.
- Vercel (`vercel.json`) — Pull-request previews and production static deploy after merge; mirrors `server/contentSecurityPolicy.ts` production CSP, security headers, shell `no-cache` headers, and SPA rewrites excluding `/api/`.

## 2. `.fm` Save Decoding Pipeline (Mobile-First & Large-Save Safe)
- `public/fm-save-mapper.py` — Pass 0 Python extractor (capable on `fmsave 0.14.4+`, pinned and tested at `0.18.0`): single-pass `game_db` borrow, club-scoped fast extractors, `_finalize_payload_dict()` + `deep_scrub_ca_pa()`, CLI JSON streaming and the `step_*` API. **Large file (~11k lines): search with `rg -n` before reading bounded ranges.**
- `public/fm_layout_patcher.py` — Runtime FM27 layout patcher, dynamic build registration and per-save telemetry reset.
- `public/fm-save-worker.js` — Browser Web Worker running Pyodide `314.0.8` (native `compression.zstd`, zero-copy `WORKERFS`, 64 MB MEMFS cap, synced cache-buster `?v=43`).
- `server/routes/fmDecodeRoutes.ts` — Chunked upload (`/init`, `/chunk`, `/finish`, `/job/:jobId`), 1 GB total cap, 8 MB per-chunk cap, JSON `413`/`400` handling, single-job `503` guard, `507` OOM fallback, optional `layoutBase` forwarding, and raw JSON passthrough (`rawPayloadJson`).
- `src/services/fmSaveReader.ts` & `src/workers/fmSaveWorkerClient.ts` — On-phone decode client (terminating the shared Pyodide worker after completion/cancel/recovery to reclaim WASM heap) and opt-in server upload path (2 MB slices, four at a time), with bounded poll timeouts, retries and Pyodide fallback.
- `src/utils/fmSaveHydrator.ts` — Converts decoded payloads into app state (`PlayerRecord`, `StaffRecord`, `MatchLogEntry`, injuries, governance, finances). `hydrateAnalystContext.ts` owns the block the Analyst receives; `analystPayload.ts` owns diagnostics and pre-flight validation.

## 3. Server AI & Prompts
- `server/config.ts` — Env loading (`GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FAST_MODEL`, `45s`/`60s` timeouts).
- `server/geminiService.ts` — `gemini-3.5-flash-lite` (Fast/Fallback) and `gemini-3.6-flash` (Deep), retired-model filter, discovery cache, 503/429 retry and Fast failover.
- `server/routes/fm27Routes.ts` — `/client-error`, `/usage`, `/usage-summary`, `/tactical-chat` (strict user/model alternation), `/analyze-screenshot`, `/match-debrief`, `/journey-report`.
- `server/middleware/securityGuard.ts` — Rate limiting, optional `HUB_ACCESS_TOKEN`, payload checks.
- `server/prompts.ts` & `server/schemas.ts` — FM27 Patch 27.1.0 prompts and structured JSON response schemas.
- `src/utils/analystResponse.ts` — The only reader of model output. It parses and repairs the answer, and its `issues` list is part of the contract.

## 4. FM27 Domain Engines (`src/utils/` & `src/data/`)
- `src/data/fm27Roles.json` & `src/data/fm27KnowledgeBase.ts` — Authentic Patch 27.1.0 IP + OOP role definitions and tactical playbook.
- `src/utils/dualPhaseRoleEngine.ts` & `src/utils/bestXiSolver.ts` — Dual-phase role scoring (`ST`↔`STC` aliased), Best XI / Rotated XI solver, `PosFam` gate, Surplus `-22` penalty.
- `src/utils/clubDnaEngine.ts`, `src/utils/metaScoreEngine.ts`, `src/utils/cardIntelligenceEngine.ts` — Club DNA pillars, squad benchmarks (loanee-excluded median value), inline card verdicts.
- `src/utils/transferAudit.ts` & `src/utils/recruitmentHelpers.ts` — Squad transfer verdicts, depth gaps, financial strategy, recruitment target scoring.
- `src/utils/tacticalAnalystContext.ts`, `analystPayload.ts` & `offlineBriefingEngine.ts` — Live AI Analyst prompt builder, diagnostics and pre-flight validation, and the offline tactical briefing fallback. Imports run one way: `analystPayload` may import the context, never the reverse.
- `src/utils/squadViewHelpers.ts`, `progressionDiff.ts`, `saveSnapshotDiff.ts`, `seasonInsights.ts`, `restDefenseEngine.ts`, `playerComparisonEngine.ts` — Squad filtering, progression and Journey diffs, season insights, rest defence and comparison.
- `src/utils/transferPlan.ts`, `src/services/contractPlan.ts`, `reportExport.ts`, `shareSummary.ts`, `staffOrgChart.ts` — User-intent plans, report rows, read-only sharing and the staff org view. See the matching `docs/` page before changing one.
- `src/utils/errorReport.ts` & `src/utils/usageSignals.ts` — Redacted error reports with the current section, and opt-out first-party tab/feature signals that never carry save data. See `docs/privacy-usage-signals.md`.

## 5. Persistence, Bridge & UI (`src/services/` & `src/components/`)
- `src/services/fmStorage.ts` & `src/services/saveCache.ts` / `saveCacheDb.ts` — `localStorage` + IndexedDB persistence, quota handling, IndexedDB store plumbing, and `selectCacheKeysToPrune` (isolating saved Journey briefings from `.fm` full-save eviction and snapshot history deletion).
- `src/services/chatStorage.ts`, `transferPlan.ts`, `contractPlan.ts` — Per-club chat history and the user's plan keys. Plans are never merged into decoded save state.
- `src/services/liveBridge.ts` — Local `fm-cli` bridge (`http://127.0.0.1:7777`, `/state`, `/status`, `/health`).
- `src/components/AutoSyncWorkspace.tsx` — Save upload hub and Analyst chat. Its markup is split into `src/components/analyst/` panels.
- `src/components/TacticalWarRoom.tsx` & `src/components/InteractivePitchBuilder.tsx` — Last Match XI / Best XI / Rotated XI pitch and Rest Defence view.
- `src/components/SquadAnalyticsTable.tsx` & `src/components/squad/` — FM-style table, mobile cards, analytics, compare and progression.
- `src/components/RecruitmentWorkspace.tsx` & `src/components/recruitment/` — Transfer audit, scout market (`VList`), shortlist and compare dock.
- `src/components/MatchLogArchive.tsx`, `SaveSnapshotDiffPanel.tsx`, `SetPiecesAndTraining.tsx`, `StaffDirectory.tsx` — Match archive, Journey diffs, set pieces/training and staff.
- `src/components/player-detail/` — The Player Detail sheet, one component per tab. The PNG model and canvas drawing live in `src/utils/playerCardExport.ts`.

## 6. Verification & Documentation
- `tests/python/` — Python tests for `fm-save-mapper.py`, `fm_layout_patcher.py`, the real-save manifest and decode stress cases. Local private `.fm` cases skip when the save corpus is absent.
- `server/*.test.ts` — Server config, Gemini failover, decode and AI route tests.
- `src/**/*.test.ts` — Engine, hydrator, storage, planner and regression tests (`npm test`).
- `npm run verify:gate` (runs Python compile/tests, `lint`, `format:check`, single-pass quiet `test:coverage:quiet`, `build`, `budget:check`, and `verify:precache`, plus optional `-- --browser=ui|save|all`). `test:coverage:quiet` covers every `.ts` file under `src/` and `server/` except tests and `.tsx`; `npm run budget:check` reads `dist/` and fails on size or decode-memory regressions.
- Browser gates: `npm run smoke:e2e`, `a11y:audit`, `keyboard:audit`, `device:matrix`, `device:webkit`, `offline:check`, `ui:audit`, `parity:snapshot` / `parity:compare`. See `docs/` for the one that matches the change.
- `README.md` is the quick start. `AGENTS.md` holds the working rules. `ROADMAP.md` is the only work queue. `docs/component-map.md`, `docs/test-coverage.md` and `docs/release-process.md` cover the rest.
