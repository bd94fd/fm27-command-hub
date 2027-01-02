# Performance budgets

Last verified: 2 January 2027 · Roadmap: R989.

The build fails when the production bundle grows past these limits, when an emitted standalone lazy view ships without a closure guard, when a split-domain chunk regex becomes stale, or when this summary table drifts from the verified build.

## Bundle budget

Measured by `npm run budget:check` after `npm run build`. Gzip sizes use level 9,
so the result does not depend on the browser's compression settings. Refresh the
table after verified build changes with `npm run budget:check -- --sync-docs`.

| Measurement                         |    Budget | Verified build (1 Jan 2027) |
| ----------------------------------- | --------: | --------------------------: |
| Total `dist/` size | 5.77 MB | 5.36 MB |
| App JavaScript, all chunks, gzip | 1.38 MB | 1.29 MB |
| Initial JavaScript, gzip | 138.7 KiB | 73.6 KiB |
| Initial CSS, gzip | 26.9 KiB | 24.4 KiB |
| Initial shell transfer, gzip | 175.8 KiB | 98.6 KiB |
| Largest lazy JavaScript chunk, gzip | 43.9 KiB | 39.3 KiB |
| Font files | 244.1 KiB | 145.7 KiB |
| Service-worker precache entries | 30 | 20 |

> **2 Jan 2027 (R989 — CommandHubApp boot closure trim & headroom restoration):** Reclaimed `4.3 KiB` gzip from the `CommandHubApp` boot closure (`169.5 → 165.2 KiB` / `178.0 KiB`, `95.2% → 92.8%` utilization, `7.2%` headroom) without raising any budget cap and cleared all `>=95%` utilization warnings: deferred `errorRedaction` and extracted async Sentry/PostHog initialization into `src/utils/telemetryInitRuntime.ts` (`lazy-error-recovery`), removed lazy-only `mobileNavHelpers` from `hub-shared-storage` and `pwaUpdateCheck` from `hub-shared-core`, extracted Service Worker registration/update-polling orchestration from `usePwaLifecycle.ts` into lazy `src/hooks/pwaServiceWorkerRuntime.ts`, and extracted cross-tab conflict reconciliation from `useSavePersistence.ts` into lazy `src/hooks/savePersistenceCrossTabRuntime.ts`.
>
> **1 Jan 2027 (R970 — Shared chunk decoupling, Shortlist lazy isolation & 3 lazy chunk splits):** Moved `mobileMoreCopy` into `hub-shared-core` (`MobileMoreSheet` `27.1 → 13.6 KiB` inc, cap tightened `28 → 18 KiB`, forbidding `/^shared-lazy-ui-/`), isolated `StatusPillOverflow` into `shared-lazy-status-pill` (`PlayerDetailModal` `147.0 → 143.7 KiB` inc, forbidding `/^shared-lazy-squad-controls-/`), extracted `contractClauseFormat.ts` into `shared-lazy-core-utils` and split `hydrateStaff`/`jobVacancies` into `shared-lazy-staff-hydration` (`shared-lazy-save-runtime` `159.8 → 147.6 KiB` inc, forbidding `recruitmentHelpers` and `shared-lazy-staff`), absorbed `seasonGrade.ts` into `shared-lazy-season-recap` (eliminating `seasonGrade-*.js`), lazy-loaded `BulkSelectionBar` and click-time CSV export modules (`reportExport`/`reportDelivery`) in `ShortlistView` while keeping `reportExport` warmed in `offlineWorkspaceWarmup.ts`, split staff sorting into `staffSortHelpers.ts` (`listSortHelpers.ts` → `shared-lazy-leaf-helpers`, cutting `lazy-transfers-shortlist` `216.5 → 176.7 KiB`, `lazy-transfers-overlays` `190.5 → 178.6 KiB`, `lazy-transfer-decision-queues` `136.3 → 128.7 KiB`), split `SquadCompareView` (`113.6 KiB`), `SquadProgressionView` (`66.2 KiB`), `HubJourneySubTab` (`2.1 KiB`), and `shared-lazy-set-piece-editor` (`lazy-fmf-set-piece-codec` `134.0 → 69.4 KiB`, `lazy-squad-training` `184.0 → 155.0 KiB`), enforced `maxIncrementalGzipBytes` caps on all 10 previously uncapped `closureGuards` plus all 5 newly guarded chunks (removing `lazy-fmf-set-piece-codec-` and `lazy-hub-save-status-` from `NON_VIEW_STANDALONE_ALLOWLIST`), and restored `>= 5%` operating headroom on aggregate ceilings (`totalDistBytes` `5_800_000 → 6_050_000 B`, `totalJsGzipBytes` `1_385_000 → 1_450_000 B`) while keeping all six critical-path startup caps unchanged.
>
> **31 Dec 2026 (R934 — Budget governance automation, headroom reclamation & medical leaf chunks):** Decoupled `PwaStatusBanners` from `lucide-lazy-icons` (inline SVGs) and `shared-lazy-ui-primitives` (`shared-lazy-banner-primitives`, `23.2 → 4.5 KiB` inc, cap tightened `24 → 12 KiB`), extracted `playerDurability.ts` and `suspensionLookup` helpers + reassigned `hydrateAvailability.ts` into `shared-lazy-leaf-helpers` (`SquadMedicalFitnessView` `195.3 → 38.1 KiB` inc, guarded at `45 KiB`), consolidated eligible micro-chunks (`balancedGrid`, `chartSeriesEncoding`, `playerDetailFormat`), added closure guards for all five previously unguarded lazy views (`SquadMedicalFitnessView`, `SeasonTurningPointsPanel`, `LeagueMatchEvidenceTray`, `LeaguePlayerLeadersView`, `lazy-season-recap-panels`), added fail-closed unguarded-view discovery, stale-pattern checks, 95% utilization warnings, and automated doc-sync verification, and restored `>= 5%` headroom on aggregate ceilings (`totalDistBytes` `5_455_000 → 5_800_000 B`, `totalJsGzipBytes` `1_305_000 → 1_385_000 B`, `HUB_BOOT_MAX_BYTES` `169 → 178 KiB`) while keeping all six critical-path startup caps unchanged.
>
> Earlier release-by-release budget history (`R116`–`R932`) is archived in [docs/performance-budgets-history.md](./performance-budgets-history.md).

The "initial shell transfer" is the gzip size of `index.html` plus every script
and stylesheet that `index.html` references. It is a transfer-weight proxy for
first load, not a timing. CI has no representative phone or network, so it
cannot claim an LCP number. The phone timing path is the separate benchmark in
`scripts/benchmark-save-load.mjs` and the device gates.

The largest lazy chunk stops one screen from quietly becoming the new entry
bundle; the total app JavaScript budget stops code split chunks from adding up.

## Server decode memory budget

The two memory stress tests in `server/fmDecodeStress.test.ts` now assert the
peak they already measured. The limit leaves room under the 512 MB Render host
for the OS, Node and the Python child.

| Measurement                            | Budget | Latest local run |
| -------------------------------------- | -----: | ---------------: |
| Peak server RSS, 24 MB upload stress   | 400 MB |           254 MB |
| Peak server heap, 24 MB upload stress  |  80 MB |            17 MB |
| Peak server RSS, 12 MB handoff stress  | 400 MB |           254 MB |
| Peak server heap, 12 MB handoff stress |  80 MB |            27 MB |

This is a server-path guard. It does not measure a phone. Phone memory stays
covered by `saveMemoryBudget.ts` (200 MB large-save threshold, 64 MB worker
buffer, 4 GB low-memory device) and the Fast Sync fallback; a real Android run
is still the only proof for the phone.

## Changing a budget

Raise a number only with a measured reason, in the same pull request as the
change that needs it. Update this table too (or run `npm run budget:check -- --sync-docs`).
Do not raise a budget to make a red build green without saying what grew and why.

The constants and governance helpers live in `src/utils/performanceBudget.ts`;
`performanceBudget.test.ts` covers budget evaluation, utilization warnings,
stale-pattern detection, unguarded-view discovery, doc-sync verification, and
keeps the memory limits below the 512 MB host. The measurement script is
`scripts/check-bundle-budget.mjs`.

## What is not covered

- Real first-load timing, LCP, INP and CLS. Those need a field signal or a lab
  trace on the target device; use the `fm27-performance-audit` skill and the
  `chrome-devtools` MCP for that work.
- Phone memory under a real save. The stress tests use synthetic payloads.
- Bundle size on a branch compared with `main`. The gate checks the current
  build against a fixed ceiling, not a regression delta.
