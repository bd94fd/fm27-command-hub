# FM27 Command Hub — Application Map

Single source of truth for every reachable tab, sub-panel, overlay, URL parameter, Express API endpoint, viewport difference, and Demo Mode gate in `bd94fd/fm27-command-hub`.

Machine-readable companion: [`docs/app-map.json`](./app-map.json) — verified automatically by `npm run check:app-map` (also enforced in `npm run verify:gate`).

## Snapshot & Counts

| Dimension | Verified Count | Source of Truth |
| --- | ---: | --- |
| Top-level tabs | **6** | `src/utils/navigationUrl.ts` (`NAV_TABS`) |
| Sub-panels (total) | **25** | 25 URL-mapped + 0 local-only |
| URL-mapped sub-panels | **25** | `src/utils/navigationUrl.ts` (`HUB_PANELS`, `SQUAD_PANELS`, `TACTICS_PANELS`, `RECRUITMENT_PANELS`, `MATCHES_PANELS`, `STAFF_PANELS`) |
| Local-only sub-panels | **0** | All 6 tabs support `?panel=` deep links |
| Overlays (total) | **24** | 14 global + 10 workspace-local |
| Global overlays | **14** | `src/components/shell/AppOverlays.tsx` |
| Workspace-local overlays | **10** | Mounted inside feature workspaces |
| Express API endpoints | **14** | `server/routes/fm27Routes.ts` (7) + `server/routes/fmDecodeRoutes.ts` (7) |

Runtime pins at verification (`7191fed7`, 1 January 2027): `fmsave==0.26.3`, Pyodide `314.0.8`, FM27 Patch `27.2.1`, cache-buster `?v=113`.

---

## 1. Entry Points

| Entry Point | File | Role |
| --- | --- | --- |
| Client root wrapper | `src/App.tsx` | 103-line lazy wrapper routing `?share=` links to `SharedReportView` and standard sessions to `CommandHubApp`. |
| Primary app shell | `src/CommandHubApp.tsx` | Full React 19 shell owning campaign state, URL/history navigation, persistence, overlays, and workspace wiring. |
| Read-only share viewer | `src/components/SharedReportView.tsx` | Standalone viewer for `?share=` club, tactics, and shortlist summary links. |
| Express 5 server | `server.ts` | Mounts `/api` routers, Helmet CSP, pre-body `HUB_ACCESS_TOKEN` gate, JSON `/api` 404 guards, and Vite dev / `dist/` SPA fallback. |
| Pyodide Web Worker | `public/fm-save-worker.js` | Browser worker running Pyodide `314.0.8` with native Zstd and `WORKERFS` zero-copy `.fm` save decoding (`?v=113`). |

---

## 2. URL Query Parameters

| Parameter | Source | Accepted Values | Behaviour |
| --- | --- | --- | --- |
| `?tab=` | `src/utils/navigationUrl.ts` | `sync`, `squad`, `tactics`, `recruitment`, `matches`, `staff`, `setpieces` (alias) | Selects active tab; `?tab=setpieces` redirects to `?tab=tactics&panel=setpieces`. Unknown tabs are dropped. |
| `?panel=` | `src/utils/navigationUrl.ts` | Valid panel ID for `sync`, `squad`, `tactics`, `recruitment`, `matches`, or `staff` | Selects addressable sub-panel across all 6 tabs. Invalid tab/panel pairs are stripped. `?tab=sync&panel=quality` redirects to `analyst` unless Developer Mode is on. |
| `?action=` | `src/hooks/usePwaLifecycle.ts` | `sync`, `open-fm` | Android PWA shortcut / OS file-handler entry that opens Hub and prompts `.fm` import. |
| `?share=` | `src/hooks/useShareSummary.ts` | Encoded share token | Opens `SharedReportView` instead of loading `CommandHubApp`. |
| `?dev=1` | `src/utils/developerDiagnostics.ts` | `1` | Enables Developer Diagnostics for the session (unlocks Hub `quality` panel, `Fm27BinaryCalibrationLab`, and provenance badges). |

---

## 3. Tabs & All 25 Sub-Panels

### URL-Mapped Tabs & Sub-Panels (6 tabs, 25 URL panels)

| Tab (`?tab=`) | Label | Default `?panel=` | Workspace Owner | URL-Mapped Sub-Panels (`?panel=`) |
| --- | --- | --- | --- | --- |
| `sync` | Hub (`Hub & Analyst`) | `analyst` | `src/components/AutoSyncWorkspace.tsx` | `analyst` (Analyst + `ManagerActionRadarCard`), `league` (League + `LeagueMatchEvidenceTray` + `StandingsRaceReplay` & Elo Power Rating + Bargain Markets + Player Leaders), `finances` (Finances + Post-Deal Budget Ledger + `TransferPlanSandbox`), `journey` (Journey + `DecisionImpactCard` + 8-tab `SeasonRecapAwardsCard` with Match of the Season spotlight + All-Clubs Save Chronicle), `quality` (Diagnostics — gated by Developer Mode) |
| `squad` | Squad | `table` | `src/components/SquadAnalyticsTable.tsx` | `table` (Squad List), `analytics` (Analytics + Wage-Value surplus audit), `compare` (Compare), `training` (Training), `progression` (Progression + Stalled U23 Prospect Detector + Worldwide U18 Youth Intake Radar), `medical` (Medical & Fitness readiness hub) |
| `tactics` | Tactics (`Tactics & Corners`) | `pitch` | `src/components/TacticalWarRoom.tsx` | `pitch` (Pitch XI + collapsed Last Match Tactic Blueprint strip), `prep` (Match Prep + Rematch Memory), `setpieces` (Set Pieces) |
| `recruitment` | Transfers | `decisions` | `src/components/RecruitmentWorkspace.tsx` | `decisions` (Contracts & Loans + `WindowTransferPlannerPanel`), `shortlist` (Shortlist + Loan-In Realism), `audit` (Depth Audit), `raids` (Relegated Raids) |
| `matches` | Matches | `matches` | `src/components/MatchLogArchive.tsx` | `matches` (Match Log + `OpponentConquestDexPanel` + Saved Record Tables + Manager Notes + Match of the Season pin), `trends` (Trends & xG) |
| `staff` | Staff | `directory` | `src/components/StaffDirectory.tsx` | `directory` (Directory), `matrix` (Matrix), `chart` (Org Chart), `jobs` (Job Market), `targets` (Hire Targets) |

---

## 4. Overlays (24 Total)

### Global Overlays (14 in `src/components/shell/AppOverlays.tsx`)

| # | Component | File | Kind | Gate / Notes |
| ---: | --- | --- | --- | --- |
| 1 | `BackupRestoreConfirmModal` | `src/components/BackupRestoreConfirmModal.tsx` | Modal | Confirms backup restore; warns before exiting Demo Mode. |
| 2 | `ClearSavedDataModal` | `src/components/ClearSavedDataModal.tsx` | Modal | Gated by `!isDemoMode`. |
| 3 | `HubAccessModal` | `src/components/HubAccessModal.tsx` | Modal | Prompts for `HUB_ACCESS_TOKEN`. |
| 4 | `MobileMoreSheet` | `src/components/MobileMoreSheet.tsx` | Sheet | Mobile Menu drawer (Home, Staff, Save Library, FM27 KB, backup/share, PWA, toggles, and dev-gated Data & Save / Binary Calibration Lab actions). |
| 5 | `ShareReportModal` | `src/components/ShareReportModal.tsx` | Modal | CSV/SVG/printable export and read-only `?share=` links. |
| 6 | `PlayerDetailModal` | `src/components/PlayerDetailModal.tsx` | Modal | 5-tab player profile + PNG card export. |
| 7 | `StaffDetailModal` | `src/components/StaffDetailModal.tsx` | Modal | Staff profile sheet with previous/next switcher. |
| 8 | `KnowledgeBasePanel` | `src/components/KnowledgeBasePanel.tsx` | Drawer | Searchable FM27 tactical knowledge base. |
| 9 | `CommandPaletteModal` | `src/components/CommandPaletteModal.tsx` | Palette | `Cmd/Ctrl+K` quick search across all 6 tabs, all 25 sub-panels, utility overlays (`KnowledgeBasePanel`, `ShareReportModal`, `SaveLibraryDrawer`, dev-gated `Fm27BinaryCalibrationLab`), entities, formations, and recent views. |
| 10 | `Fm27BinaryCalibrationLab` | `src/components/Fm27BinaryCalibrationLab.tsx` | Modal | Gated by `developerDiagnosticsEnabled`. |
| 11 | `FindSimilarReplacementsDrawer` | `src/components/recruitment/FindSimilarReplacementsDrawer.tsx` | Drawer | Ranked shortlist replacements for a departing player. |
| 12 | `ScoutTargetDetailModal` | `src/components/ScoutTargetDetailModal.tsx` | Modal | Scouted target dossier with eligibility, bid realism, and agent quote. |
| 13 | `ReplacementCompareOverlay` | `src/components/recruitment/ReplacementCompareOverlay.tsx` | Modal | Side-by-side target vs. departing player comparison. |
| 14 | `SaveLibraryDrawer` | `src/components/shell/SaveLibraryDrawer.tsx` | Drawer | Multi-save cache switcher, deleter, and import trigger. |

> `AppOverlays.tsx` also renders `FeedbackToast` / `FeedbackToastHost` for transient status and undo toasts. Shared dialog primitives (`MobileSheetFrame`, `DestructiveConfirmModalShell`, `AppErrorBoundary`, `AppErrorBoundaryFallback`) and lightweight contextual popovers (`AppHeader` Privacy popover, `DetailEntitySwitcherBar`, `MetricInfoPopover`, `MetaRatingBadge`, `StatusPillOverflow`, `AnchoredListboxPicker`, `BulkSelectionBar`, `MobileViewLensPicker`, `SquadCompareView` mobile picker) are inline controls rather than full overlays.

### Workspace-Local Overlays (10)

| # | Component | File | Mounted In | Tab / Panel | Kind |
| ---: | --- | --- | --- | --- | --- |
| 1 | `RivalSquadDrawer` | `src/components/RivalSquadDrawer.tsx` | `LeagueReportPanel.tsx` | `sync` / `league` | Drawer |
| 2 | `SetPieceImportAuditDrawer` | `src/components/SetPieceImportAuditDrawer.tsx` | `SetPiecesAndTraining.tsx` | `tactics` / `setpieces` | Drawer |
| 3 | `FormationFitRetrainingDrawer` | `src/components/pitch/FormationFitRetrainingDrawer.tsx` | `InteractivePitchBuilder.tsx` | `tactics` / `pitch` | Drawer |
| 4 | `PitchPositionCoverSheet` | `src/components/pitch/PitchPositionCoverSheet.tsx` | `InteractivePitchBuilder.tsx` | `tactics` / `pitch` | Sheet |
| 5 | `RoleWeightEditorDrawer` | `src/components/pitch/RoleWeightEditorDrawer.tsx` | `InteractivePitchBuilder.tsx` | `tactics` / `pitch` | Drawer |
| 6 | `SquadFilterDrawer` | `src/components/squad/SquadFilterDrawer.tsx` | `SquadListView.tsx` | `squad` / `table` | Drawer |
| 7 | `QuickCompareSheet` | `src/components/mobile/QuickCompareSheet.tsx` | `PitchPositionCoverSheet.tsx` & `ReplacementCompareOverlay.tsx` | `tactics` / `pitch` | Sheet |
| 8 | `ShortlistFilterDrawer` | `src/components/recruitment/ShortlistFilterDrawer.tsx` | `ShortlistView.tsx` | `recruitment` / `shortlist` | Drawer |
| 9 | `AgentQuoteEditorModal` | `src/components/recruitment/AgentQuoteEditorModal.tsx` | `RecruitmentWorkspace.tsx` | `recruitment` / `shortlist` | Modal |
| 10 | `SelectionCompareDock` | `src/components/recruitment/SelectionCompareDock.tsx` | `SquadAnalyticsTable.tsx` & `RecruitmentWorkspace.tsx` | `squad` / `recruitment` | Sheet |

---

## 5. Data Sources & Decoding Pipeline

- **On-device Pyodide (default on desktop & mobile):** `src/services/fmSaveReader.ts` spawns `public/fm-save-worker.js?v=113` (Pyodide `314.0.8`, `fmsave==0.26.3`, zero-copy `WORKERFS`) executing `public/fm-save-mapper.py`, `public/fm_fmsave_adapter.py`, and `public/fm_layout_patcher.py`.
- **Opt-in server decode backup:** Chunked upload (2 MB client slices, 8 MB request cap, 1 GB total cap) via `/api/fm27/decode-save/*` with single-job `503` guard and `507` OOM fallback back to Pyodide.
- **Local persistence:** `localStorage` + IndexedDB (`fmStorage.ts`, `saveCache.ts`, `saveCacheDb.ts`) with per-club chat (`chatStorage.ts`) and isolated user plans (`transferPlan.ts`, `contractPlan.ts`). Zero raw numeric CA/PA values are emitted or persisted.

---

## 6. Express API Endpoints (14)

Mounted under `/api` in `server.ts`. All `/api/fm27/*` routes enforce `HUB_ACCESS_TOKEN` before body parsing when configured. Unmatched `/api/*` paths return strict JSON `404` before the SPA fallback (`GET /{*splat}`).

### Core & AI Routes (`server/routes/fm27Routes.ts` — 7)

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Health check and active Gemini model metadata. |
| `POST` | `/api/fm27/client-error` | Token (if set) | Redacted client error telemetry intake. |
| `POST` | `/api/fm27/usage` | Token (if set) | Allow-listed usage signal ingestion (1–20 events). |
| `GET` | `/api/fm27/usage-summary` | Token (if set) | Aggregated usage summary (`Cache-Control: no-store`). |
| `POST` | `/api/fm27/tactical-chat` | Token (if set) | Grounded AI Analyst turn with CA/PA scrubbing and Fast failover. |
| `POST` | `/api/fm27/match-debrief` | Token (if set) | Structured AI post-match tactical debrief. |
| `POST` | `/api/fm27/journey-report` | Token (if set) | Structured AI Save Journey comparison report. |

### Opt-In Server Decode Routes (`server/routes/fmDecodeRoutes.ts` — 7)

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/fm27/decode-status` | Token (if set) | Reports server Python/`fmsave` decode availability. |
| `POST` | `/api/fm27/decode-save/init` | Token (if set) | Starts a chunked `.fm` upload session (max 1 GB). |
| `POST` | `/api/fm27/decode-save/chunk` | Token (if set) | Uploads a raw binary chunk (max 8 MB per request). |
| `GET` | `/api/fm27/decode-save/upload/:uploadId/status` | Token (if set) | Queries received chunks/bytes for upload resume. |
| `DELETE` | `/api/fm27/decode-save/upload/:uploadId` | Token (if set) | Aborts an upload and cleans up temp storage. |
| `POST` | `/api/fm27/decode-save/finish` | Token (if set) | Finalizes upload and launches single-job Python decode. |
| `GET` | `/api/fm27/decode-save/job/:jobId` | Token (if set) | Polls decode progress and retrieves `rawPayloadJson` (or `507` OOM fallback). |

---

## 7. Desktop vs. Mobile Parity

- **Primary navigation:** Desktop renders all 6 tabs in `AppHeader`. Mobile renders a sticky top 5-tab bar (`Hub · Tactics · Matches · Squad · Transfers`) inside `AppHeader.tsx` — there is **no** mobile bottom tab bar.
- **Secondary access & header utility parity:** On mobile, `Staff`, `MobileClubHome`, `SaveLibraryDrawer`, `KnowledgeBasePanel`, backup/restore, share, PWA install/update, local storage diagnostics, the `Developer diagnostics` switch, and dev-gated `Developer Diagnostics` actions (`Data & Save` and `Binary Calibration Lab`) are opened from the header Menu button via `MobileMoreSheet`. On desktop, `#desktop-header-overflow-menu` renders in both empty and loaded states with `Share`, `Restore`, `Check for Updates` (or `Apply App Update`), and eligible `Install App` items (gating `Backup` and `Clear Saved Data` on `hasData && !isDemoMode`), while `#desktop-privacy-popover` exposes `Usage signals`, `Reset Access Token`, local storage diagnostics (`Cached Saves`, `Save Journey`, `Storage Protection`), and the `Developer diagnostics` switch.
- **Mobile Club Home:** Mobile supports `MobileClubHome` (`src/components/shell/MobileClubHome.tsx`) for live matchday and club intelligence summaries without duplicating the top section strip.
- **Demo banner:** `DemoModeBanner` sits inside `ClubBaselineStrip` on desktop and below the 5-tab mobile bar inside `AppHeader` on mobile.
- **Decode default:** Both desktop and mobile default to on-device Pyodide decoding; server decode is opt-in.

---

## 8. Demo Mode Gates

- **Storage isolation:** Demo Mode runs against isolated session storage so persistent campaigns, IndexedDB caches, and companion plans are untouched.
- **Persistent banner:** `DemoModeBanner` displays `Demo Mode · Sample Club` with `Import Your Save` and `Exit Demo` actions on both viewports.
- **Destructive action guard:** `ClearSavedDataModal` is suppressed in Demo Mode (`!isDemoMode`).
- **Save Library guard:** `SaveLibraryDrawer` disables active-save mutations in Demo Mode and offers `Exit Demo` or `Import New Save`.
- **Backup restore warning:** `BackupRestoreConfirmModal` explicitly warns that confirming a restore exits Demo Mode and overwrites the persistent campaign on the device.
- **Export & Share labelling:** Exports use `fm27-demo-` filenames and sample-club headers/footers; `?share=` payloads carry `demo: true` and render a Demo badge in `SharedReportView`.
- **Relegated Raids:** `useRelegatedClubRaids` skips persistent snapshot-history queries while in Demo Mode.
- **Clean exit on real import:** Importing a real `.fm` save or scouting shortlist exits Demo Mode automatically and persists to real browser storage.

---

## 9. Nested Sub-Views

Inside the 25 URL-mapped panels and global drawers, eight high-density surfaces expose local sub-views or embedded sandboxes (alongside R715 `TeamType` squad units & agreed transfers filter, R716 `CaptaincyAuditPanel` & Former Players tracker, R717 Ball-Zone Phase Simulator, R764–R842 Post-Deal Budget Ledger, Loan-In Realism, `WindowTransferPlannerPanel`, Worldwide U18 Youth Intake Radar, `OpponentConquestDexPanel`, `ManagerActionRadarCard`, Stalled U23 Prospect Detector, collapsed Last Match Tactic Blueprint strip, R949 Match of the Season pin & Rematch Memory, R950 `StandingsRaceReplay` & Elo Power Rating, and R951 `DecisionImpactCard`):

| Parent | Component | Nested Sub-Views | Extras |
| --- | --- | --- | --- |
| `sync/league` | `LeagueReportPanel` (`src/components/LeagueReportPanel.tsx`) | `standings`, `finances`, `all`, `projections`, `charts`, `bargain_markets`, `player_leaders` | `RivalSquadDrawer`, `LeagueMatchEvidenceTray`, `StandingsRaceReplay`, Elo Power Rating & Season Trajectory / Poisson odds |
| `sync/finances` | `HubFinancesPanel` (`src/components/analyst/HubFinancesPanel.tsx`) | — | `TransferPlanSandbox`, Post-Deal Budget Ledger (R764) |
| `sync/journey` | `SeasonRecapAwardsCard` (`src/components/SeasonRecapAwardsCard.tsx`) | `overview`, `manager_card`, `data_graphics`, `turning_points`, `best_xi`, `squad_grades`, `loaned_out`, `player_spotlight` | `ManagerReportCardPanel`, `SeasonDataGraphicsPanel`, `SeasonTurningPointsPanel`, `BestXiPitchCard`, Single-player PNG card export (R884) |
| `sync/journey` | `SaveSnapshotDiffPanel` (`src/components/SaveSnapshotDiffPanel.tsx`) | `summary`, `stats`, `risers`, `fallers`, `contracts`, `arrivals`, `departed` | `DecisionImpactCard` (R951), Former Players tracker (R716), AI Journey briefing |
| `recruitment/decisions` | `TransferDecisionsView` (`src/components/recruitment/TransferDecisionsView.tsx`) | `expiring`, `sell_high`, `move_on`, `loans`, `gaps` | `WindowTransferPlannerPanel` |
| `tactics/setpieces` | `SetPiecesAndTraining` (`src/components/SetPiecesAndTraining.tsx`) | `corners`, `free_kicks`, `throw_ins`, `penalties` | Multi-variant Rev-60 routine editor (R718), Team Training schedule |
| `PlayerDetailModal` | `PlayerDetailModal` (`src/components/PlayerDetailModal.tsx`) | `overview`, `attributes`, `positions`, `metrics`, `contract` | PNG Player Card export |
| `KnowledgeBasePanel` | `KnowledgeBasePanel` (`src/components/KnowledgeBasePanel.tsx`) | `mechanics`, `roles`, `playbook` | — |

---

## 10. Empty & Fast Sync Gates

- **Awaiting `.fm` Save (empty state):** Boots cleanly with zero fake/seeded clubs or players, empty tables, and `--` placeholders until a real `.fm` save or scouting shortlist is imported (or Demo Mode is explicitly entered).
- **Fast Sync — playing-time promises:** Season minutes are omitted in Fast Sync; promised players remain visible with status `unverified` and are excluded from false promise-risk alerts.
- **Fast Sync — contract & season stats:** `ContractHorizonView` prints `Unavailable (Fast Sync)` instead of `0m (0 apps)`, and Squad/Finances surfaces prompt Full Sync recovery.
- **Fast Sync — Full Sync recovery actions:** `JobMarketPanel`, `HireTargetsPanel`, `SquadStatsNotice`, `HubFinancesPanel`, `LeaguePlayerLeadersView`, `PlayerDetailModal` `ContractTab`, and R713 recovery surfaces (`SquadTrainingView`, `MatchPrepCard`, `ShortlistView`) wire Full Sync recovery actions (`fastSyncOverride: false`, `isRetry: true`).

---

## 11. Read-Only Share Modes (`?share=`)

`SharedReportView` (`src/components/SharedReportView.tsx`) handles standalone `?share=` tokens without booting the full `CommandHubApp` shell across three modes: `club`, `tactics`, and `shortlist`.

---

## 12. Offline & Privacy/Telemetry Contracts

- **Offline Briefing fallback (`src/utils/offlineBriefingEngine.ts`):** When offline or live AI fails, deterministic local briefings answer tactical, squad, shortlist, and playbook queries using the same shared selectors.
- **AI opt-out propagation (`R674`, `server/routes/fm27Routes.ts`):** Client usage-signal opt-out propagates to server AI endpoints alongside session correlation IDs and HTTP `429` rate-limit alerting.
- **`HUB_ACCESS_TOKEN` gate (`server.ts`):** When configured, all `/api/fm27/*` routes enforce `HUB_ACCESS_TOKEN` before body parsing; unmatched `/api/*` paths return strict JSON `404`.
- **Telemetry & CA/PA privacy scrubbing (`src/utils/caPaPrivacy.ts`):** Raw numeric CA/PA values are never emitted, persisted, or sent to Gemini, Sentry, or PostHog. Sentry performance transactions are scrubbed, and PostHog uses tab-scoped `sessionStorage`.

---

## 13. Automated Drift Check

Run locally or as part of `npm run verify:gate`:

```sh
npm run check:app-map
```

`scripts/check-app-map.mjs` extracts live tabs and URL panels from `src/utils/navigationUrl.ts`, global overlays from `src/components/shell/AppOverlays.tsx`, workspace-local overlays by recursively scanning `src/components/`, Express endpoints from `server.ts`, `server/routes/fm27Routes.ts`, and `server/routes/fmDecodeRoutes.ts`, and canonical runtime pins from `config/fmsave-release.json`, `src/data/fm27PatchVersion.ts`, and `src/utils/decoderVersion.ts`. It also validates `meta.counts` internal consistency, `urlQueryParams` panel lists against `liveNav.urlPanelsByTab`, workspace-local overlay files and owner references (including `additionalOwners`), `nestedSubViews` file existence plus `subViews` token and PascalCase `extras` component references inside each declared file, full-document `docs/app-map.md` count/pin/prose sub-panel count/table parity (global overlays, workspace-local overlays, API endpoints, nested sub-views, and every `fmsave==` / `?v=` occurrence) alongside `docs/app-map.json` prose sub-panel counts, and guards `docs/navigation-ia.md` against stale local-only panel claims and numeric URL-mapped sub-panel count drift.
