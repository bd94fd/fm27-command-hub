# Active Handover Tracker

Persistent queue of remaining work across all 14 loops so new chats never lose track of progress or remaining tasks.

## Live Status

- **Repository:** `bd94fd/fm27-command-hub` (default branch `main`)
- **Last Updated:** 23 December 2026 (`Roadmap: R748`)
- **Roadmap Status:** Complete (`R01`–`R748` done; `0` open items · v1.1.0; `ROADMAP.md` trimmed to ~50 KB with `R661`–`R714` archived in `docs/roadmap-2026-12-23.md`)
- **Next Roadmap Number:** **`Roadmap: R749`** (always verify the latest `Roadmap: R<N>` on `main` and check `gh pr list --state open` before opening a PR)
- **Latest Real-Save Verification (`Kvv Zelzate 3.10.27.fm`, 257.2 MB, headless Chromium on Linux desktop — not physical phone):**
  - `smoke:e2e`: **56/56 pass** (desktop + mobile backup, wipe, restore, reload)
  - `offline:check`: **29/29 pass** (including full offline decode with zero signal)
  - `a11y:audit`: **332/332 pass** (desktop + mobile, loaded save)
  - `ui:audit`, `device:matrix` (7 profiles), `sanity:check`, `mobile:gate` (`390×844`, `412×915`, `448×998`), `bug:hunt` (`P0: 0, P1: 0, P2: 0`): all **pass**
- **Live Repo Health (read-only, 23 December 2026):**
  - `check:ruleset:parity`: **0 drift items** on GitHub Ruleset `27718811` (aligned with live `enforcement: active`, `deletion`, `non_fast_forward`, and required status checks `roadmap`, `verify`; `browser-audits` continues running in CI).
  - `check:fmsave`: all 7 pins synced at `0.24.0` (matching PyPI latest).
- **Optional Next Items (`R736+`):**
  1. Add `Kvv Zelzate 3.10.27.fm` (SHA-256 `b84ae3cf...`) to `tests/fixtures/real-saves/manifest.json` via `scripts/real-save-manifest.py` (with `fmsave` venv) — requires the local `.fm` save file on the user's machine (not committed in the repo).

### Recent Merged PRs

- **`Roadmap: R748`** — Improve Mobile Experience (PR 3 of 3, final PR): upgraded Bargain Markets sort headers (`min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-[24px]` + `focus-visible` emerald rings) and league selection row buttons (`min-h-[44px] desktop-shell:min-h-[36px] flex flex-col justify-center py-1`), added zoom-safe wrapping to the Bargain Markets comparison card header, metric value/delta/baseline rows, and rem-based `auto-fit` Position-Group Value Breakdown grid in `LeagueReportPanel.tsx`; fixed `ClubGovernanceBanner.tsx` to pass `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4` via `gridClassName`, replaced unconditional horizontal `truncate` with `break-words` in `InlineMetricStrip.tsx` (preserving `<dl>` semantics and `summary`/`compact` scales), and added `flex-wrap`/`min-w-0`/`min-w-[2.75rem]` to Squad Benchmarks headers and attribute rows in `LeagueReportPanel.tsx`; locked with regression tests in `LeagueReportPanel.test.tsx`, `ClubGovernanceBanner.test.tsx`, and `r192ViewShellAndStatus.test.ts`.
- **`Roadmap: R747`** — Improve Mobile Experience (PR 2 of 3): upgraded `SetPiecesAndTraining.tsx` role priority Move up/Move down buttons to `min-w-[44px]` with wrapping non-truncating rows, `md:block` assignment `<select>`s to `min-h-[44px] desktop-shell:min-h-[36px]`, rem-based `auto-fit` grids for Frequency/Swing/Strategy/Throw-In pickers, and wrapping specialist card headers/metric badges; added `flex-wrap` and clamped `min-w-[min(100%,...)]` wrappers to Row 1 mobile search/sort controls in `SquadListToolbar.tsx` (preserving R744 desktop widths and multi-unit rail); separated GK/CB vertical pitch geometry across all 7 formations and added a width/zoom auto-switching `List`/`Pitch` formation-line roster view in `BestXiPitchCard.tsx`, stacked narrow `CaptaincyAuditPanel.tsx` headers with wrapping `StatusBadge` pills, and enabled safe wrapping on Former Players filter chips and status badges in `SaveSnapshotDiffPanel.tsx`; locked with regression tests across `SetPiecesAndTraining.test.tsx`, `SquadListToolbar.test.ts`, `SaveChroniclePanel.test.tsx`, `r605MentoringMapAndMarketUi.test.tsx`, and `SaveSnapshotDiffPanel.test.tsx`.
- **`Roadmap: R746`** — Improve Mobile Experience (PR 1 of 3): enabled `scrollBehavior="outer"` on `BackupRestoreConfirmModal` and changed `DestructiveConfirmModalShell`'s default from `'pinned'` to `'outer'` for safe 200% mobile zoom scrolling; replaced unconditional `shrink-0` on the Ball Sim toolbar wrapper in `InteractivePitchBuilder.tsx` with responsive `min-w-0 max-w-full w-full md:w-auto md:shrink-0` (`role="group"`, `aria-label="Ball simulator controls"`), `whitespace-normal sm:whitespace-nowrap` buttons, and `w-full` / `whitespace-normal break-words sm:truncate` on the docked `ball-sim-status` bar while preserving all R745 desktop refinements; upgraded `RoleWeightEditorDrawer.tsx` and `src/index.css` with 44px mobile / 36px desktop touch hit boxes on range sliders (`.role-weight-slider` WebKit/Firefox 8px centered track), Delete profile button, and framed Choose File button, plus `flex-wrap` / `min-w-0 w-full` / `shrink-0` on the New profile form; locked with unit/regression tests across `BackupRestoreConfirmModal.test.ts`, `r708MobileReflowAndOverlayScroll.test.ts`, `InteractivePitchBuilder.test.tsx`, and `RoleWeightEditorDrawer.test.tsx`.
- **`Roadmap: R745`** — Refine product UI design P2 desktop layout fixes: compacted the Tactics Pitch XI toolbar to a single row at `1280×800` when Ball Sim is active (`Grid` + icon-only `Reset` with accessible labels, keeping GK bottom `<= 800px`), offset `DEFAULT_BALL_POSITION` to `{ x: 50, y: 42 }` with 13-unit IP carrier separation clear of the DM tile, anchored 15-Zone Grid ratio badges to non-colliding cell corners, docked `ball-sim-status` into a slim footer bar beneath the pitch canvas, and pinned `role-weight-live-preview` in `MobileSheetFrame`'s `subHeader` slot in `RoleWeightEditorDrawer.tsx`; unclipped the desktop Slot & Backup Assignment `DataTable` in `SetPiecesAndTraining.tsx` (removing `overflow-y-auto max-h-[32rem]`), added `title={variant.name}` and `max-w-48 lg:max-w-60` to variant pills, rebalanced `mainTask` (`min-w-56`) and `backupTask` (`min-w-36`) columns with `px-2` selects and native selected-option `title` tooltips; locked with unit/component regression tests and 1280×800 Chromium geometry checks.
- **`Roadmap: R744`** — Refine product UI design desktop layout fixes: moved multi-unit (`> 3` pills) desktop squad unit chips to a dedicated wrapping rail in `src/components/squad/SquadListToolbar.tsx`, removed `lg:flex-nowrap` from Row 1, enforced Search (`sm:min-w-[200px]`) and Sort (`shrink-0 sm:min-w-[200px]` wrapper, `sm:min-w-[168px]` select) min-widths, and aligned active unit chips with R647 translucent emerald toggles; capped `NumericRangeInputs` (`layout === 'grid'` in `src/components/filters/PlayerFilterControls.tsx`) and the lower 4-control row in `src/components/recruitment/ShortlistFilterDrawer.tsx` at `grid-cols-1 sm:grid-cols-2` inside the `460px` desktop drawer; locked with regression tests in `SquadListToolbar.test.ts` and `ShortlistFilterDrawer.test.tsx`.
- **`Roadmap: R743`** — AI Analyst offline briefings & eval/smoke gate hardening: extended `form_and_finances` in `src/utils/offlineBriefingEngine.ts` with decoded transfer/wage budgets, weekly wage headroom, and financial runway burn/months/status using shared `src/utils/formatting.ts` helpers, and extended `set_pieces` with penalty, direct/wide free-kick, and long-throw takers from `buildDynamicSetPieceRoutines` while keeping `full_briefing` compact (locked in `src/utils/offlineBriefingEngine.test.ts`); aligned `evals/analyst/promptfooconfig.yaml` `journeySummary` fixtures to production `aiPayload` keys and populated `match-debrief` context fields (keeping Beerschot tactic-free with a deterministic anti-fabrication assertion); hardened `evals/analyst/fm27-contract-assert.mjs` (`isMatchResult`, `allowMatchResult`, `allowPlayerUpdates`, and `playerUpdates` status/condition/rating/delta bounds); expanded `scripts/smoke-analyst-eval.mjs` with forwarded payload/compaction checks, negative guardrail/currency/fabrication/contract gates across `match-debrief` and `journey-report`, 5 contract false-pass unit checks, and CA/PA input scrubbing across all 3 endpoints.
- **`Roadmap: R742`** — AI Analyst privacy, pre-flight validation, and shortlist context improvements: refactored `RAW_CA_PA_PATTERNS` in `src/utils/caPaPrivacy.ts` from shared regex fragments to redact prose slash pairs and approximate markers as single `[redacted]` tokens while protecting `/5` star ratings, decimal stars, percentages, lowercase tokens, and `RAW_CA_PA_LEAK_PATTERNS` identity, and scrubbed `notes` and user-visible text fields in `src/utils/analystResponse.ts`; updated `diagnoseTacticalAnalystPayload`, `extractPreFlightPayloadFields`, and `validatePreFlightAnalystPayload` (`src/utils/analystPayload.ts`) so pre-season `0GP` standings and off-season empty `upcomingFixtures` report as informational checks (`valid: true`, `needsReimport: false`) while preserving persistent `dismissedPreFlightSignature` across unchanged failure turns in `useAnalystDispatch.ts`; extracted `mergeRecruitmentTargets` into `src/utils/recruitmentTargetMerge.ts` (re-exported from `AppMainContent.tsx`), merged in-game + pinned + imported shortlist targets in `tacticalAnalystContext.ts` (preserving the R470 zero-read Club DNA guard), and extended `shortlistAgentQuotes.ts` for cross-UID / normalized-name quote lookup.
- **`Roadmap: R741`** — AI Analyst resilience & guardrail improvements: separated local deadline timeouts from transient upstream timeouts (`503`/`429`/`504`/`DEADLINE_EXCEEDED`/gateway timeout) in `server/geminiService.ts` so primary retries and backup model failover run for both `fast_lite` and `deep_high` with accurate `AnalystOverloadError(503)` exhaustion messages; added pure `parseMatchDebriefResponse` and `parseJourneyBriefingResponse` helpers in `src/utils/analystResponse.ts` wired into `MatchLogArchive.tsx`, `MatchLogCard.tsx` (defensive `Array.isArray`), and `SaveSnapshotDiffPanel.tsx` (network + IndexedDB cache self-healing); added inline `SHARED_FM27_ROLES` (11 roles, zero JSON imports), role-anchored `RETIRED_FM24_DUTY_PATTERNS[5]`, and guarded `IP_ROLE_AS_OOP_MATCHERS` in `src/utils/fm27AccuracyCheck.ts`; locked with regression tests in `geminiService.test.ts`, `analystResponse.test.ts`, and `fm27AccuracyCheck.test.ts` (including 68-role catalog parity).
- **`Roadmap: R740`** — Grow User Activation & Analytics wave (PR 2 of 2, final PR): added 24 privacy-safe allow-listed analytics events, `role_weight_profiles` storage store, and `club_governance` Full Sync CTA source in `src/utils/telemetry.ts`; added pure `classifyFmfImportError` in `src/utils/fmfSetPieceExporter.ts` and instrumented FMF export/import, editor controls, and pack routine switching across `SetPiecesAndTraining.tsx` and `SetPieceImportAuditDrawer.tsx` (zero bare `catch` blocks, `file_too_large` emitted without Sentry); instrumented R717 Tactical War Room controls, `useRoleWeightProfiles.ts` (`storage_write_failed` + deduplicated lifecycle events), `RoleWeightEditorDrawer.tsx` (hardened JSON export + `FileReader.onerror`), `ClubGovernanceBanner.tsx` (`club_governance` Full Sync CTA), and `CaptaincyAuditPanel.tsx` (`captaincy_audit_analyst_handoff`); synced `config/posthog-dashboards.json` (8 new managed tiles, 7 updated tiles, and explicit `unplottedEvents` allowlist) and enforced bidirectional catalog coverage in `scripts/lib/posthog-dashboard-spec.mjs`.
- **`Roadmap: R739`** — Grow User Activation & Analytics wave (PR 1 of 2): hardened PostHog SDK privacy flags (`capture_performance: false`, `disable_external_dependency_loading: true`, `POSTHOG_PROPERTY_DENYLIST`) and `filterPostHogEventForPrivacy` (`$geoip_disable: true` + UA/device/session/GeoIP stripping) while aligning `privacyCopy.ts` and `docs/privacy-usage-signals.md`; enforced `isTelemetryOptOutRequest` across `POST /api/fm27/usage`, `POST /api/fm27/client-error`, `logFailure`, `createApiErrorMiddleware`, `logDecodeRouteError` (all 8 sites + background jobs), and `setupExpressErrorHandler`, disabled/re-enabled active browser Sentry client in place via `syncPrivacyPreference`, and added a synchronous in-flight guard + opt-out gate in `installDeferredGlobalErrorReporting`; injected validated `app_version` across all `ANALYTICS_EVENT_CATALOG` events in `captureEvent`, statically imported `trackSessionStarted` in `CommandHubApp.tsx`, and gated initial `section_viewed` on `persistence.isColdStartHydrated`.
- **`Roadmap: R738`** — Protect Save Parsing & Data Accuracy wave (PR 3 of 3, final PR): rejected `'zero'` state in `readValidValuation` (`valuationGuards.ts`), applied shared `readValidAge` and `readValidMarketValue` guards in `saveJourneyReport.ts`, excluded trialists and sentinel valuations in `saveChronicle.ts` and Chronicle exports; added optional `flank` parameter to `doesPlayerMatchRolePositionGroup(s)` (`fm27RoleMatcher.ts`), threaded `effectiveFlank` in `scorePlayerForFm27Role`, and replaced duplicate `doesPlayerMatchFlankText` in `bestXiSolver.ts`; reused `inferAssignmentGroupId`, `inferAssignmentTaskId`, and `STRATEGY_OPTIONS_BY_KIND` from `setPieceEditor.ts` in `fmfSetPieceExporter.ts`, honored explicit `backupTaskId: 0`, and enforced per-category Rev-60 strategy bounds.
- **PR #914 (`Roadmap: R737`)** — Protect Save Parsing & Data Accuracy wave (PR 2 of 3): made `resolveSquadUnitFromPlayer` loan-aware (`squadPoolSummary.ts`), forwarded `isLoanedOut` in `resolveSquadUnit` (`hydratePlayerMerge.ts`), unified `captaincyAudit.ts` first-team & loaned-out filtering, anchored `rivalTargetResolver.ts` contract months to `saveDate` via `parseFmDate`/`monthsBetweenDates` (wired through `RelegatedClubRaidsTab`, `RivalSquadDrawer`, and `LeagueReportPanel`), delegated `evaluateContractStanding` directly to `resolvePlayerContractMonthsLeft` (`playerCardAnalysis.ts`), and guarded U22 depth checks and analyst age formatting with `isAgeAtMost`/`readValidAge` (`tacticalPlayAndDepth.ts`).
- **PR #913 (`Roadmap: R736`)** — Protect Save Parsing & Data Accuracy wave (PR 1 of 3, `fmsave==0.24.0`, `?v=99`): unified `CodedValue` team-type extraction and fixed falsy `0` `owner_team_type` drop; repaired `extract_former_players_fast` (`PlayerDecoder.decode`, `former_pindex_map`), `extract_club_season_stats_fast`, and `step_4_1_season_stats` (`PlayerSeasonStats` attributes, `former_uids` stream guards, `averageRating`); deferred Cross-League Value Index resolution to Stage 4 domestic division `LeagueTable` groups (excluding cup groups without overlapping `game_db` and `span`); and required a future start date strictly after `game_date` for free-agent `contract.chain` agreed-transfer entries.
- **`Roadmap: R735`** — Aligned `scripts/check-ruleset-parity.mjs`, `docs/release-process.md`, `AGENTS.md`, and `server/runtimeBaselineParity.test.ts` with live GitHub Ruleset `27718811` (`enforcement: active`, `deletion`, `non_fast_forward`, required status checks `roadmap` and `verify`; `browser-audits` unchanged in `.github/workflows/ci.yml`), achieving `0 drift items` without manual GitHub dashboard toggles.
- **PR #911 (`Roadmap: R734`)** — Upgraded `fmsave` from `0.22.0` to `0.24.0` (PyPI latest, including `0.23.0` and `0.24.0` fixes) across `config/fmsave-release.json`, all 7 active pin sites, synced `?v=98` cache-busters, app-map/compatibility/watchlist docs, and unit tests, and cleared resolved Loop 14 governance notes from this handover tracker.
- **PR #910 (`Roadmap: R733`)** — Archived `R661`–`R714` from `ROADMAP.md` into `docs/roadmap-2026-12-23.md` (`151 KB → 38 KB`), recorded live `check:ruleset:parity` & `check:fmsave` health checks, and refreshed this handover baseline from `R684` to post-`R733`.
- **PR #909 (`Roadmap: R732`)** — Realigned `smoke:e2e`, `offline:check`, and `a11y:audit` with desktop overflow menu, header club/date lookup, current offline Analyst copy, and large-save `localStorage` flush/reload timing; fixed `DataQualityPanel` heading levels (`h2`/`h3`) and `CalibrationGovernanceTab` focusable Governance probes region (`56/56`, `29/29`, `332/332` clean).
- **PR #908 (`Roadmap: R731`)** — Synced app map to `HEAD`, hardened drift checks/pre-commit triggers, and fixed `CommandPaletteModal` default panels & R715–R718 keywords.
- **PR #907 (`Roadmap: R730`) / #906 (`R729`) / #905 (`R728`) / #904 (`R727`)** — Code health wave: React 19 ref/context modernisation, `Object.hasOwn`, deduplicated helpers, shared modal/empty-state shells, and dead-code cleanup.
- **PR #903 (`Roadmap: R726`) / #902 (`R725`) / #901 (`R724`) / #900 (`R723`) / #899 (`R722`)** — Test coverage & QA wave across Chromium E2E, Python mapper stages, and coverage ratchets.
- **PR #898 (`Roadmap: R721`) / #897 (`R720`) / #896 (`R719`)** — CI/CD workflow extraction & Vercel ignore hardening.
- **PR #895 (`Roadmap: R718`) / #894 (`R717`) / #893 (`R716`) / #892 (`R715`)** — Multi-variant Rev-60 set-piece editor, custom role weights & ball-zone phase simulator, Best XI pitch & former-player tracker & captaincy audit, and `TeamType` squad units & Bargain Markets.
- _(Earlier PRs `R661`–`R714` archived in `docs/roadmap-2026-12-23.md`; `R611`–`R660` in `docs/roadmap-2026-12-21.md`.)_

## Workflow & Handover Rules

1. **One PR at a time:** wait for CI checks and merge before starting the next PR to avoid merge conflicts and overlapping edits.
2. **Scope boundaries:** keep changes strictly inside each loop's scope (especially shared files like `server/prompts.ts`, `src/data/*`, `public/fm-save-mapper.py`, and `mobile` vs `desktop` viewports).
3. **Update this file in every PR:** remove completed tasks from the list below, update **Remaining Active Tasks**, add the PR under **Recent Merged PRs**, and advance **Next Roadmap Number** alongside `ROADMAP.md`.
4. **At every pause / end of chat:** state which tasks were completed, confirm `docs/active-handover.md` is updated on `main` (or the active PR), and remind the user that the next chat only needs:
   `Read docs/active-handover.md and run the next PR.`
5. **No manual setup noise:** do not include manual dashboard/secret setup steps unless something is actually broken.
6. **Governance note:** all 4 workspace loop-governance items under **Loop 14 — Improve Existing Loops** have been resolved in the workspace (`0 remaining`).

---

## Remaining Tasks (0 Total)

### 1. Strengthen Offline & State Reliability — 0 remaining (completed in R652–R656)

_All offline, backup/restore, cross-tab sync, and import cancellation tasks are complete._

### 2. Protect Save Parsing & Data Accuracy — 0 remaining (completed in R657–R660)

_All save parser accuracy, division fixtures, mentor market, watchlist diffs, and tactical/league calculation tasks are complete._

### 3. Improve AI Analyst Quality — 0 remaining (completed in R661, R663–R665)

_All AI route guards, Demo data isolation, offline briefing stability, context accuracy, eval harness, and markdown formatting tasks are complete._

### 4. Grow User Activation & Analytics — 0 remaining (completed in R667–R668, R672, R674)

_All telemetry privacy scrubbing, return signals, import funnels, Save Library analytics, AI opt-out, and 429 alerting tasks are complete._

### 5. Maintain verified FM27 knowledge — 0 remaining (completed in R684)

_All fmsave compatibility gates, built-in playbook terminology, canonical FM27 pitch/planner role mappings, and intra-UK Home Nations 16+ FIFA rules are complete._

### 6. Optimize System Performance — 0 remaining (completed in R670, R673, R675–R676)

_All UI main-thread stall fixes, snapshot read caching, virtualization, Python Full Sync decoder speedups, and bundle chunking optimizations are complete._

### 7. Improve mobile experience — 0 remaining (completed through R748)

_All mobile action bars, drawers, modals (including R746 `BackupRestoreConfirmModal` / `DestructiveConfirmModalShell` outer scroll, wrapping Ball Sim toolbar & docked status bar, and `RoleWeightEditorDrawer` 44px sliders/Delete/Choose File targets & New profile form overflow; R747 Set-Piece Editor 44px touch targets & rem-based `auto-fit` pickers, `SquadListToolbar` mobile wrapping & clamped search/sort min-widths, `BestXiPitchCard` GK/CB pitch separation & auto-switching `List`/`Pitch` formation-line view, `CaptaincyAuditPanel` narrow header stacking, and Former Players wrapping filter chips & status badges; and R748 Bargain Markets 44px sort headers & row buttons, zoom-safe comparison card & `auto-fit` position breakdown, `ClubGovernanceBanner` `gridClassName` mobile stacking, `InlineMetricStrip` non-truncating horizontal wrap, and Squad Benchmarks wrapping rows/deltas), mentoring map targets, League All view widths, Matches analytics strip, Analyst chat, and shared 44px touch targets are complete._

### 8. Refine product UI design — 0 remaining (completed through R745)

_Desktop layout refinements (including R744 multi-unit squad toolbar rail and 2-column shortlist filter drawer grids, and R745 single-row Ball Sim toolbar/overlay separation, pinned Role Weight Live Impact Preview, and unclipped Set Pieces assignment table), overflow menu parity, and Diagnostics/Calibration Lab accessibility are complete._

### 9. Maintain Product Excellence — 0 remaining (completed in R681)

_Save Library removal-impact guidance, clear status badges, reopened target actions, and adaptive wage cap filter action are complete._

### 10. Refine visual information hierarchy — 0 remaining (completed in R681)

_LeagueTrajectoryChart and MentoringInfluenceMap now use ResponsiveChartFrame and 12px axis labels._

### 11. Achieve Competitor Parity — 0 remaining (completed in R715–R718)

_Multi-variant Rev-60 set-piece editor, `TeamType` squad units, former-player tracker, custom role weights, and ball-zone pitch phase simulator are complete._

### 12. Expand Test Coverage & QA — 0 remaining (completed in R722–R726, R732)

_Seeded & real-save E2E, Python mapper stage coverage, coverage ratchets, and real-save browser gate alignment are complete._

### 13. Improve Code Health — 0 remaining (completed in R727–R730)

_Dead code cleanup, shared modal/empty-state shells, deduplicated helpers, React 19 modernisation, and `Object.hasOwn` migration are complete._

### 14. Improve Existing Loops — 0 remaining (resolved in workspace)

_All 4 workspace loop-governance items (auto-submit file collision guards, peer loop scope boundaries, loop metric boundary alignment, and post-merge health freshness) have been resolved in the workspace._
