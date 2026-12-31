# Performance budgets

Last verified: 31 December 2026 · Roadmap: R934.

The build fails when the production bundle grows past these limits, when an emitted standalone lazy view ships without a closure guard, when a split-domain chunk regex becomes stale, or when this summary table drifts from the verified build.

## Bundle budget

Measured by `npm run budget:check` after `npm run build`. Gzip sizes use level 9,
so the result does not depend on the browser's compression settings. Refresh the
table after verified build changes with `npm run budget:check -- --sync-docs`.

| Measurement                         |    Budget | Verified build (31 Dec 2026) |
| ----------------------------------- | --------: | ---------------------------: |
| Total `dist/` size                  |   5.53 MB |                      5.20 MB |
| App JavaScript, all chunks, gzip    |   1.32 MB |                      1.24 MB |
| Initial JavaScript, gzip            | 138.7 KiB |                     73.5 KiB |
| Initial CSS, gzip                   |  26.9 KiB |                     24.0 KiB |
| Initial shell transfer, gzip        | 175.8 KiB |                     98.2 KiB |
| Largest lazy JavaScript chunk, gzip |  43.9 KiB |                     41.5 KiB |
| Font files                          | 244.1 KiB |                    143.3 KiB |
| Service-worker precache entries     |        30 |                           20 |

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
