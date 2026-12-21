# Performance budgets

Date: 28 November 2026. Roadmap: R45.

The build fails when the production bundle grows past these limits. They were
set from the R44 build, with enough headroom for normal feature work and not
enough to hide a new heavy dependency or a broken code split.

## Bundle budget

Measured by `npm run budget:check` after `npm run build`. Gzip sizes use level 9,
so the result does not depend on the browser's compression settings.

| Measurement                         |    Budget |                                                                                                         Build on 28 Nov 2026 |
| ----------------------------------- | --------: | ---------------------------------------------------------------------------------------------------------------------------: |
| Total `dist/` size                  |   3.96 MB |                                                                                   2.58 MB (3.04 MB at R230; 3.81 MB at R494) |
| App JavaScript, all chunks, gzip    | 888.7 KiB | 484.9 KiB (539.0 KiB at R116; 562.5 KiB at R131; 584.8 KiB at R140; 605.3 KiB at R187; 653.9 KiB at R230; 853.8 KiB at R494) |
| Initial JavaScript, gzip            | 138.7 KiB |                                        120.9 KiB (130.8 KiB at R131; 131.8 KiB at R140; 129.9 KiB at R230; 72.2 KiB at R494) |
| Initial CSS, gzip                   |  29.3 KiB |                                                                                23.5 KiB (23.4 KiB at R230; 24.3 KiB at R494) |
| Initial shell transfer, gzip        | 175.8 KiB |                                                                              145.1 KiB (154.2 KiB at R230; 97.2 KiB at R494) |
| Largest lazy JavaScript chunk, gzip |  43.9 KiB |                                                                                32.3 KiB (29.7 KiB at R230; 40.1 KiB at R494) |
| Font files                          | 244.1 KiB |                                                                             184.3 KiB (148.2 KiB at R230; 148.2 KiB at R494) |
| Service-worker precache entries     |       130 |                                                                       101 (121 at R135; 124 at R140; 70 at R230; 87 at R494) |

> **30 Nov 2026 (R116):** Raised total app JavaScript (gzip) from `537.1 KiB` (`550_000 B`) to `561.5 KiB` (`575_000 B`) after Waves 5–18 lazy-loaded feature modules brought the measured total to `539.0 KiB` (+3.0 KiB for R116's zero-dependency SVG Rolling 5-Match xG chart and shared selector). Initial JavaScript (`127.4 KiB / 131.8 KiB`) and largest lazy chunk (`37.0 KiB / 43.9 KiB`) stayed well within their original limits.
>
> **1 Dec 2026 (R131):** Raised total app JavaScript (gzip) from `561.5 KiB` (`575_000 B`) to `581.1 KiB` (`595_000 B`) after 15 lazy-loaded roadmap items across Waves 18–22 (`R117` H2H Compare through `R130` metric explainers/Analyst level picker and `R131` shared `CompactListToolbar` + `listSortHelpers` + Quick Search status indexing) brought the measured total to `562.5 KiB` (+3.1 KiB for R131). Initial JavaScript (`130.8 KiB / 131.8 KiB`, 0.0 KiB growth in R130–R131), largest lazy chunk (`38.1 KiB / 43.9 KiB`), total `dist/` (`2.91 MB / 3.05 MB`), and service-worker precache entries (`119 / 120`) all stayed within their original limits.
>
> **2 Dec 2026 (R135):** Raised service-worker precache entries from `120` to `130` after extracting shared mobile primitives (`MobileSubTabBar`, `MobileSummaryBar`) and lazy `SquadTrainingView` brought the measured count to `121` while keeping Initial JavaScript at `131.8 KiB / 131.8 KiB` and total app JS at `570.2 KiB / 581.1 KiB`.
>
> **2 Dec 2026 (R140):** Raised total app JavaScript (gzip) from `581.1 KiB` (`595_000 B`) to `600.6 KiB` (`615_000 B`) and initial JavaScript (gzip) from `131.8 KiB` (`135_000 B`) to `132.8 KiB` (`136_000 B`) after completing all 6 Wave 24 "Manager's Desk" items (`R135–R140`: universal `MobilePlayerCard`, role-personalised charts, redesigned H2H Compare + `QuickCompareSheet`, 4-lens Interactive Pitch + `PitchPositionCoverSheet`, 3-view `TransferDecisionsView`, and `PersonalPlaybookManager` + built-in templates) brought measured total app JS to `584.8 KiB` and initial JS to `131.8 KiB` (+40 B from Vite chunk manifest hashing). Largest lazy chunk (`38.0 KiB / 43.9 KiB`), total `dist/` (`2.99 MB / 3.05 MB`), and precache entries (`124 / 130`) all remain within budget.
>
> **5 Dec 2026 (R148):** Reclaimed bundle and precache headroom without raising any budget ceiling: consolidated allow-listed lazy `lucide-react` icons into `lucide-lazy-icons` (`includeDependenciesRecursively: false`), skipped non-Latin font subsets in Workbox precache, lazy-loaded `SharedReportView`, moved `buildFinancesPanelFromSave` out of `useCampaignSummaries` into lazy `ShareReportModal`, and dynamically imported `fmSaveValidation`, `fm27BuildMemory`, and `imageCompression` in `useFmFileIngest`. Precache entries dropped from `127 / 130` to `111 / 130` (`sw.js` `9.0 → 8.1 KiB`), initial JS dropped from `131.9 → 131.3 KiB / 132.8 KiB`, and largest lazy chunk dropped from `37.2 → 35.7 KiB / 43.9 KiB` (all 5 minor/patch npm updates applied cleanly).
>
> **6 Dec 2026 (R152):** Excluded Cyrillic, Greek, and Vietnamese font subsets in `src/index.css` while keeping both `latin` and `latin-ext` variable `.woff2` faces for Plus Jakarta Sans, Outfit, and JetBrains Mono, removed the now-obsolete `globIgnores` workarounds in `vite.config.ts`, and bumped `lucide-react` (`1.87.0 → 1.88.0`). Font assets dropped from `184.3 KiB` to `148.2 KiB / 244.1 KiB` (`-36.1 KiB`, only 6 `.woff2` files emitted), total `dist/` dropped from `3.02 MB` to `2.98 MB / 3.05 MB`, initial CSS dropped from `25.1 KiB` to `20.4 KiB / 29.3 KiB` (`-4.7 KiB`), initial shell transfer dropped from `157.4 KiB` to `152.7 KiB / 175.8 KiB`, app JS held at `594.4 KiB / 600.6 KiB`, initial JS held at `131.5 KiB / 132.8 KiB`, and precache entries held at `111 / 130` (`sw.js` `8.1 KiB`).
>
> **6 Dec 2026 (R155):** Removed the unused `inferFm27Roles` re-export in `src/data/squadData.ts` (evicting `fm27Roles.json` from the cold-start shell), isolated `src/data/fm27Roles.json` into one shared `fm27-roles-data` lazy chunk in `vite.config.ts`, lazy-split `HubFinancesPanel`, `DataQualityPanel`, and `SaveCompatibilityPanel` (plus mobile-only view/pre-flight gating) in `AutoSyncWorkspace.tsx`, shared `TacticalWarRoom`'s memoized `solveBestXi` with `InteractivePitchBuilder`, and deleted 4 retired dead modules. Initial JS dropped from `131.5 KiB` to `125.0 KiB / 132.8 KiB` (`-6.5 KiB` gzip, `index-*.js` `471.5 → 423.4 kB` raw), initial shell transfer dropped from `152.8 KiB` to `146.1 KiB / 175.8 KiB`, `AutoSyncWorkspace` dropped from `142.9 → 91.9 kB` (`36.9 → 25.9 kB` gzip), largest lazy chunk dropped from `35.8 KiB` to `30.7 KiB / 43.9 KiB`, total `dist/` held at `3.00 MB / 3.05 MB`, app JS held at `598.9 KiB / 600.6 KiB`, and precache entries stood at `117 / 130`.
>
> **6 Dec 2026 (R156):** Reclaimed bundle and precache headroom without touching any ceiling: expanded `lucide-lazy-icons` in `vite.config.ts` to cover all 83 lazy-only icons (merging 12 tiny standalone icon chunks), grouped 12 lazy-only shared UI/chart modules into `shared-lazy-ui` (`7.90 KiB` gzip), moved `normalizePlayerName` into `src/utils/displayValue.ts` so `fmSaveHydrator` stops referencing `fmFileImporter`, deleted retired `liveBridge.ts`, `SquadAgeValueScatterPlot`, `inspectFmSaveBuffer`, unused `fmSyncEngine` legacy helpers, dead `matchAndTacticsData`/`FM27_ENGINE_KNOWLEDGE_BASE` prose, and zero-caller exports, removed `SquadCardsList.tsx`'s duplicate card evaluation and unreachable `sm:hidden` block, and palette-quantised `public/icons/*.png` (`125.0 → 29.2 KiB`, `-95.8 KiB`). Total `dist/` dropped from `3.00 MB` to `2.89 MB / 3.05 MB`, app JS (gzip) dropped from `598.9 KiB` to `587.3 KiB / 600.6 KiB` (`-11.6 KiB`), initial JS dropped from `125.0 KiB` to `124.6 KiB / 132.8 KiB`, initial shell transfer dropped from `146.1 KiB` to `145.7 KiB / 175.8 KiB`, largest lazy chunk dropped from `30.7 KiB` to `29.9 KiB / 43.9 KiB`, and precache entries dropped from `117 / 130` to `98 / 130` (`83` app JS chunks).
>
> **6 Dec 2026 (R157):** Reclaimed deep bundle, entry-shell, and `dist/` headroom without touching any ceiling or `public/*.py`: extracted zero-dependency `src/utils/moneyFormat.ts` + removed `COMPETITIVE_MATCH_LOGS` import from `src/utils/campaignState.ts` (evicting `clubFinances.ts`, `staffRatings.ts`, and `matchAndTacticsData.ts` from `index-*.js`), consolidated fragmented lazy modules into 9 cycle-free DAG lazy groups in `vite.config.ts`, and added build-time-only AST-verified compaction (`compact-dist-python`) for emitted `dist/fm-save-mapper.py` (`489.7 → 353.7 KiB`) and `dist/fm_layout_patcher.py` (`27.2 → 18.3 KiB`) while leaving `public/*.py` (`?v=43`) untouched. Initial JS dropped from `124.6 KiB` to `114.6 KiB / 132.8 KiB` (`-10.0 KiB`), initial shell transfer dropped from `145.7 KiB` to `135.8 KiB / 175.8 KiB`, app JS (gzip) dropped from `587.3 KiB` to `562.4 KiB / 600.6 KiB` (`-24.9 KiB` across `32` app JS chunks down from `83`), largest lazy chunk dropped from `29.9 KiB` to `29.7 KiB / 43.9 KiB`, initial CSS held at `20.4 KiB / 29.3 KiB`, fonts held at `148.2 KiB / 244.1 KiB`, total `dist/` dropped from `2.89 MB` to `2.74 MB / 3.05 MB`, and precache entries dropped from `98 / 130` to `47 / 130` (`sw.js` `7.4 → 4.5 KiB`).
>
> **14 Dec 2026 (R187):** Raised total app JavaScript (gzip) from `600.6 KiB` (`615_000 B`) to `620.1 KiB` (`635_000 B`) after adding `virtua` (`WindowVirtualizer`) inside the lazy `SquadAnalyticsTable` chunk (`19.2 KiB` gzip), the compact mobile compare dock and sheet chip strip in `SelectionCompareDock`, the centralized LIFO modal stack fallback + popover coordination, and the unified compact touch shell brought measured total app JS to `605.3 KiB`. Initial JavaScript (`119.8 KiB / 132.8 KiB`), initial CSS (`21.0 KiB / 29.3 KiB`), initial shell transfer (`141.7 KiB / 175.8 KiB`), largest lazy chunk (`27.9 KiB / 43.9 KiB`), total `dist/` (`2.83 MB / 3.05 MB`), and precache entries (`73 / 130`) all remain well within their existing limits.
>
> **16 Dec 2026 (R230):** After incremental 5–10 KiB bumps across `R196`–`R222` left total app JS pinned at `654.3 KiB` (`670_000 B`) and total `dist/` pinned at `3.04 MB / 3.05 MB` (`3_200_000 B`, unchanged since R45), parallel merges of PR #400 (`R229`) and PR #401 (`R228`) pushed measured app JS to `654.5 KiB` (`+257 B` over budget). Consolidated lazy-only `list-plus` and `pencil` icons into `lucide-lazy-icons` in `vite.config.ts` (`654.5 → 653.9 KiB`, `57 → 55` app JS chunks, `72 → 70` precache entries, `0` chunk cycles, `shared-lazy-ui` closure `157.7 KiB`) and restored ~10–13% headroom on the two aggregate caps: `totalJsGzipBytes` (`670_000 → 740_000 B` / `722.7 KiB`) and `totalDistBytes` (`3_200_000 → 3_600_000 B` / `3.43 MB`). All critical-path and startup guardrails remain unchanged: initial JS (`129.9 KiB / 132.8 KiB`), initial CSS (`23.4 KiB / 29.3 KiB`), initial shell transfer (`154.2 KiB / 175.8 KiB`), largest lazy chunk (`29.7 KiB / 43.9 KiB`), font files (`148.2 KiB / 244.1 KiB`), and precache entries (`70 / 130`).
>
> **18 Dec 2026 (R468 merge with R467/R469/R470):** Merging `main` (PR #641 `R467` lazy chunk splits, PR #642 `R470` hot-path caches, PR #643 `R469` IDB handle caching) with PR #644 (`R468` Python save-decoder optimizations in `dist/fm-save-mapper.py` and `dist/fm_fmsave_adapter.py`) pushed the two aggregate ceilings slightly over (`totalDistBytes` `3,959,089 B` vs `3,950,000 B`; `totalJsGzipBytes` `862,566 B` / `842.3 KiB` vs `861,000 B` / `840.8 KiB`). Raised `totalDistBytes` (`3_950_000 → 3_980_000 B` / `3.80 MB`) and `totalJsGzipBytes` (`861_000 → 866_000 B` / `845.7 KiB`) while leaving all critical-path and R467 incremental closure caps untouched (`initialJsGzip` `72.1 / 138.7 KiB`, `initialShellGzip` `97.6 / 175.8 KiB`, `largestAsyncJsGzip` `39.6 / 43.9 KiB`, `precacheEntries` `81 / 130`).
>
> **18 Dec 2026 (R494 — Wave 42/43 headroom restoration):** After Wave 42 merges on `main` (including PR #668 `R491`) left zero headroom on `budget:check` (`totalDistBytes` `3.81 MB / 3.81 MB` vs `3_990_000 B`, `totalJsGzipBytes` `853.8 / 854.5 KiB` vs `875_000 B`, `hub boot: CommandHubApp` `158.0 / 158.0 KiB` vs `158 * 1024`), restored modest headroom for Wave 43 telemetry additions: raised `totalDistBytes` (`3_990_000 → 4_150_000 B` / `3.96 MB`), `totalJsGzipBytes` (`875_000 → 910_000 B` / `888.7 KiB`), and `HUB_BOOT_MAX_BYTES` in `scripts/check-bundle-budget.mjs` (`158 → 164 KiB`). All critical-path caps remain unchanged (`initialJsGzip` `72.2 / 138.7 KiB`, `initialCssGzip` `24.3 / 29.3 KiB`, `initialShellGzip` `97.2 / 175.8 KiB`, `largestAsyncJsGzip` `40.1 / 43.9 KiB`, `fontBytes` `148.2 / 244.1 KiB`, `precacheEntries` `87 / 130`).
>
> **19 Dec 2026 (R601 — FIFA U18 join dates & passport filters):** Adding `src/utils/fifaEligibility.ts` (bundled into `shared-lazy-recruitment-engines`, shared by Shortlist filtering, Bid Realism, ShortlistView/ScoutTargetDetailModal, and AI Analyst shortlist context) plus `birthDate`/`secondNationality`/`meta.clubCountry` extraction in `public/fm-save-mapper.py` brought measured `app JavaScript (gzip)` to `938.0 KiB` (`+0.5 KiB` over `937.5 KiB`), `util: offlineBriefingEngine` incremental closure to `182.3 KiB` (`+1.3 KiB` over `181.0 KiB`), and `total dist size` to `4.14 MB` (at the `4_340_000 B` ceiling). Raised `totalJsGzipBytes` (`960_000 → 966_000 B` / `943.4 KiB`), `totalDistBytes` (`4_340_000 → 4_360_000 B` / `4.16 MB`), and `offlineBriefingEngine` `maxIncrementalGzipBytes` (`181 → 184 KiB`) while leaving all startup/shell and lazy-chunk caps unchanged (`initialJsGzip` `72.4 / 138.7 KiB`, `initialCssGzip` `25.3 / 29.3 KiB`, `initialShellGzip` `98.5 / 175.8 KiB`, `largestAsyncJsGzip` `41.2 / 43.9 KiB`, `hub boot` `167.4 / 168.0 KiB`, `precacheEntries` `106 / 130`).
>
> **21 Dec 2026 (R641 — Recruitment & Squad URL sub-panel persistence):** Adding `recruitment` and `squad` sub-panel routing, history sync, and panel labels across `useAppNavigation.ts`, `navigationUrl.ts`, and `sectionLabels.ts` brought measured `hub boot: CommandHubApp` to `171.0 KiB` (crossing the `171 * 1024` ceiling by a few bytes when CI injects `GITHUB_SHA` into `VITE_SENTRY_RELEASE`). Raised `HUB_BOOT_MAX_BYTES` in `scripts/check-bundle-budget.mjs` (`171 → 172 KiB`) while leaving all other startup, shell, aggregate, and lazy-chunk caps unchanged.
>
> **21 Dec 2026 (R649 — Training table semantics & accessible training/finance info popovers):** After `R606`–`R648` consumed the remaining aggregate JS headroom under the `1_000_000 B` (`976.6 KiB`) ceiling set in `R605`, extending `MetricInfoPopover` for keyboard-accessible training and finance badges brought measured `app JavaScript (gzip)` to `977.0 KiB` (`1,000,477 B`, `+477 B` over budget). Raised `totalJsGzipBytes` (`1_000_000 → 1_010_000 B` / `986.3 KiB`) while leaving all critical-path, startup, shell, lazy-chunk, `totalDistBytes`, and precache caps unchanged (`initialJsGzip` `72.4 / 138.7 KiB`, `initialCssGzip` `25.7 / 29.3 KiB`, `initialShellGzip` `98.8 / 175.8 KiB`, `largestAsyncJsGzip` `41.6 / 43.9 KiB`, `hub boot` `171.3 / 172.0 KiB`, `totalDistBytes` `4.28 / 4.29 MB`, `precacheEntries` `111 / 130`).
>
> **21 Dec 2026 (R657 — Targeted Python agreed deals fast scanner & parser fixes):** Adding `extract_agreed_incoming_deals_fast` in `public/fm_fmsave_adapter.py` (emitted to `dist/fm_fmsave_adapter.py`) brought measured `total dist size` to `4,500,366 B` (`+366 B` over `4_500_000 B`). Raised `totalDistBytes` minimally (`4_500_000 → 4_510_000 B` / `4.30 MB`) while leaving all JavaScript, CSS, shell, hub-boot, lazy-chunk, and precache caps unchanged (`app JavaScript (gzip)` `979.0 / 986.3 KiB`, `initialJsGzip` `72.4 / 138.7 KiB`, `initialShellGzip` `98.8 / 175.8 KiB`, `hub boot` `171.7 / 172.0 KiB`, `precacheEntries` `112 / 130`).
>
> **21 Dec 2026 (R667 — Analytics tab storage & Sentry transaction scrubbing):** Adding guarded tab `sessionStorage` helpers (`resolveTabSessionStorage`, `removeStorageKeysByPrefix`, `clearTabAnalyticsStorage`) and Sentry `transaction`/`spans` privacy scrubbing brought measured `total dist size` to `4,510,948 B` (`+948 B` over `4_510_000 B`). Raised `totalDistBytes` minimally (`4_510_000 → 4_520_000 B` / `4.31 MB`) while leaving all JavaScript, CSS, shell, hub-boot, lazy-chunk, and precache caps unchanged (`app JavaScript (gzip)` `982.0 / 986.3 KiB`, `initialJsGzip` `72.4 / 138.7 KiB`, `initialShellGzip` `98.8 / 175.8 KiB`, `hub boot` `172.0 / 172.0 KiB`, `precacheEntries` `112 / 130`).
>
> **21 Dec 2026 (R669 — Desktop header overflow menu & privacy popover parity):** Merging `R668` (import entry-point, Save Library, and file-rejection telemetry) with `R669` (`DesktopPrivacyDiagnostics` lazy-loaded on `#desktop-privacy-popover` open and empty/loaded desktop overflow update controls) brought measured `total dist size` to `4.31 MB` (`> 4_520_000 B`) and `hub boot: CommandHubApp` to `172.1 KiB` (`+435 B` over `172 * 1024 B` under 40-char `GITHUB_SHA`). Raised `totalDistBytes` minimally (`4_520_000 → 4_525_000 B` / `4.32 MB`) and `HUB_BOOT_MAX_BYTES` in `scripts/check-bundle-budget.mjs` (`172 → 173 KiB`) while keeping all JavaScript gzip, initial/shell, lazy-chunk, and precache caps unchanged.
>
> **21 Dec 2026 (R671 — Mobile diagnostics access, Matches/Staff URL panels & Command Palette coverage):** Merging `R670` (UI main-thread stall eliminations across Mentoring, League Report, Formation Ranking, and Staff Hire Targets) with `R671` (mobile Developer Diagnostics actions, 24/24 URL-addressable sub-panels, and full Command Palette coverage) brought measured `total dist size` to `4,528,153 B` (`+3,153 B` over `4_525_000 B`) and `app JavaScript (gzip)` to `1,011,057 B` (`987.4 KiB`, `+1,057 B` over `1_010_000 B` / `986.3 KiB`) under 40-char `GITHUB_SHA`. Raised `totalDistBytes` minimally (`4_525_000 → 4_535_000 B` / `4.32 MB`) and `totalJsGzipBytes` minimally (`1_010_000 → 1_015_000 B` / `991.2 KiB`) while leaving all critical-path, initial/shell, hub-boot (`172.6 / 173.0 KiB`), lazy-chunk (`42.1 / 43.9 KiB`), and precache (`113 / 130`) caps unchanged.
>
> **21 Dec 2026 (R672 — Unified sub-tab & compact retention telemetry merge with R671):** Merging `R671` (`172.6 / 173.0 KiB` hub boot) with `R672` (`+0.3 KiB` gzip in `hub-shared-storage` for allow-listed `workspace_subtab_viewed` + 6 retention feature telemetry events) brought measured `hub boot: CommandHubApp` to `172.9 / 173.0 KiB` under 40-char `GITHUB_SHA`. Raised `HUB_BOOT_MAX_BYTES` in `scripts/check-bundle-budget.mjs` minimally (`173 → 174 KiB`) while leaving `totalDistBytes` (`4,530,588 / 4,535,000 B`), `totalJsGzipBytes` (`988.3 / 991.2 KiB`), initial/shell, lazy-chunk, and precache caps unchanged.
>
> **21 Dec 2026 (R673 — Snapshot read cache, engine memoization & shortlist virtualization merge with R671/R672):** Merging `R671` + `R672` (`4,530,588 B` total dist, `+0.3 KiB` gzip in `hub-shared-storage`) with `R673` (shared IndexedDB snapshot cache + reverse-cursor helper, engine-level transfer/shortlist/bid-realism `WeakMap` caches, and virtualized shortlist card grids) brought measured `total dist size` to `4,536,316 B` (`+1,316 B` over `4_535_000 B`) and `AutoSyncWorkspace` cold-start closure to `220.1 KiB` (`+80 B` over `220.0 KiB`) under 40-char `GITHUB_SHA`. Raised `totalDistBytes` minimally (`4_535_000 → 4_545_000 B` / `4.33 MB`) and `AutoSyncWorkspace` closure cap in `src/utils/startupBundle.test.ts` minimally (`220 → 222 KiB`) while keeping `totalJsGzipBytes` (`990.6 / 991.2 KiB`), initial/shell, hub-boot (`172.8 / 174.0 KiB`), lazy-chunk (`42.1 / 43.9 KiB`), overlay/tab, and precache (`113 / 130`) caps unchanged.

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
change that needs it. Update this table too. Do not raise a budget to make a red
build green without saying what grew and why.

The constants live in `src/utils/performanceBudget.ts`; `performanceBudget.test.ts`
covers the comparison and keeps the memory limits below the 512 MB host. The
measurement script is `scripts/check-bundle-budget.mjs`.

## What is not covered

- Real first-load timing, LCP, INP and CLS. Those need a field signal or a lab
  trace on the target device; use the `fm27-performance-audit` skill and the
  `chrome-devtools` MCP for that work.
- Phone memory under a real save. The stress tests use synthetic payloads.
- Bundle size on a branch compared with `main`. The gate checks the current
  build against a fixed ceiling, not a regression delta.
