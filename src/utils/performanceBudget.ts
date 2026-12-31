export interface BundleBudget {
  readonly totalDistBytes: number;
  readonly totalJsGzipBytes: number;
  readonly entryJsGzipBytes: number;
  readonly initialCssGzipBytes: number;
  readonly initialShellGzipBytes: number;
  readonly largestAsyncJsGzipBytes: number;
  readonly fontBytes: number;
  readonly precacheEntries: number;
}

export type BundleMeasurement = BundleBudget;

export const PERFORMANCE_BUDGETS = {
  bundle: {
    // R767/R768: +~25 KB dist from unified 4-tab Season Recap (R767) and compact worldwide U18 intake index & radar UI (R768).
    // R789: +~2.6 KiB aggregate gzip dictionary overhead from splitting KB, Transfers, and Journey lazy chunks (route closures drop 14–110 KiB; precache <= 130 unchanged).
    // R794: +~1.0 KiB gzip from storage-scoped transferPlan/governance sync buses, usePriorSnapshots cross-tab sync, and Demo Mode isolation guards.
    // R795: +~0.3 KiB gzip (+~3.1 KB dist) from Save Library retry UI, 10 LazyBoundary/OverlayBoundary wrappers, and AI client timeout/offline guards.
    // R799: +~10 KiB gzip (+~55 KB dist) from Manager Report Card & Style Fingerprint + 4 Season Data Graphics SVG charts & HTML/Markdown export renderers (precache <= 130 unchanged).
    // R801: +~4.4 KiB gzip (+~18 KB dist) from shared 7-domain Manager Action Radar selector, per-save dismissal store, Hub card, and unified Mobile Club Home radar (precache <= 130 unchanged).
    // R802: +~1.6 KiB gzip (+~8 KB dist) from multi-save Stalled U23 Prospect Detector in progressionDiff.ts and triage card + Stalled U23 filter in SquadProgressionView.tsx (initial/shell/precache unchanged).
    // R805: +~0.5 KiB gzip (+~3 KB dist) from overlay currency propagation, future-contract near-miss/filter sync, unified loan candidate predicate, drilldown fallback, and expandable Loan Strategy lists (initial/shell/precache unchanged).
    // R806: +~1.5 KiB gzip (+~6 KB dist) from Season Recap Fast Sync guard & PartialSaveNotice, unified Best XI export selection, currency unit wording, Youth Intake Radar Inspect/Track/Import Save wiring, and interactive Season Recap / Best XI dossier hooks (initial/shell/precache unchanged).
    // R809: +~3 KB gzip (+~7 KB dist) from shared live/offline Analyst recruitment helpers, realism tokens, Window Transfer Plan summaries, and lazy SaveCompatibilityPanel deferral (initial/shell and precache <= 130 unchanged).
    // R815: +~9 KB dist from Python save parser & adapter accuracy helpers in public/fm_fmsave_adapter.py and public/fm-save-mapper.py (zero JS/CSS/shell/precache delta).
    // R821: +~1.0 KB gzip from Stalled U23 6-column table & Mentoring disclosure in SquadProgressionView.tsx and Conquest Dex summary strip / persistent opponent filter bar in MatchLogArchive.tsx & OpponentConquestDexPanel.tsx (totalDist, initial/shell/largest-async/font/precache unchanged).
    // R830: +~4.5 KB gzip (+~5 KB dist) from shared AnalystInlineMarkdown renderer & extended Markdown parser (nested lists, underscore emphasis, strikethrough, safe links, tilde fences), FM27 natural-prose phase conflation & clause-splitting guardrails, and paired CA/PA scrubbing (initial/shell/largest-async/font/precache unchanged).
    // R834: +~1.5 KB gzip (+~7 KB dist) from shared useSeasonRecapReport Fast Sync gating, Manager Report Card / Data Graphics Fast Sync states & HTML/Markdown export notices, /100 fingerprint axis labels, Markdown Attack vs Defence summary, and live scatter axis label/legend/z-order (initial/shell/largest-async/font/precache unchanged).
    // R837: +~0.5 KB gzip (+~2 KB dist) from allow-listed telemetry catalog schemas and interaction handlers for Window Transfer Planner exit toggles, Opponent Conquest Dex controls & cross-filtering, and desktop/mobile Manager Action Radar events (initial/shell/largest-async/font/precache unchanged).
    // R849: +~1.4 KB gzip (+~4.5 KB dist) from allow-listed telemetry catalog schemas, usage-signal features, and interaction/storage-failure handlers for Scout Dossier, Find Similar Replacements, Agent Quotes, Club DNA weights, Mentoring Plan editor, and Individual Training Audit (initial/shell/largest-async/font/precache unchanged).
    // R862: +~0.6 KB gzip from single-underscore/paired/negative-code CA/PA privacy rules, role-anchored legacy duty checks, role-bound IP/OOP assignment matchers, and scoreline-safe hidden-attribute leak scanning (totalDist, initial/shell/largest-async/font/precache unchanged).
    // R866: +~2.6 KB gzip from Fast Sync PartialSaveNotice in ShareReportModal, Fast Sync disclaimers & pending match labels in reportExport, optional fastSync v2 club share flag in shareSummary, and SharedReportView warning badge (totalDist, initial/shell/largest-async/font/precache unchanged).
    // R871: Narrowed install-time service worker precache to boot shell + offline decoder assets (113 -> 23 entries, -67% precache gzip) with CacheFirst runtime caching + post-import idle warmup; split share chunks (-30.3 KiB inc on SharedReportView), decoupled progression archive store & AI briefing modules (-42.9 KiB inc on SaveSnapshotDiffPanel), and removed squadViewHelpers formatter barrel re-exports (-21.5 to -26.8 KiB inc across lazy routes); +~9 KiB aggregate gzip dictionary overhead / +~7 KB dist from 4 split chunks + offlineWorkspaceWarmup.
    // R873: +~2.5 KB dist from shared-prototype LazyBidRealismAdvice wrapper, reusable MentoringSolverContext & simulateMentorMarketCandidate, and 16ms time-sliced async Analyst shortlist/briefing/context builders (totalJsGzip, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // R877: +~0.9 KB dist from canonical currency/date/decimal formatting imports across 11 drift sites, semantic Club DNA / staff star tone helpers in statusTokens.ts, and secondary outline CTA styling in drawers (totalJsGzip, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // R880: +~1.5 KB gzip from wiring useInlineFocusHandoff and resolveNeighborFocusKeys across 8 unmounting-control panels plus LabeledInput ref forwarding (totalDist, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // R881: +~20 KB dist / +~5 KB gzip from lazy LeaguePlayerLeadersView and pure playerLeaderboard selector in League Report (initial/shell/largest-async/font/precache and all route/hub-card closures unchanged).
    // R882: +~15 KB dist from collapsible SavedMatchTablesBar, dedicated fm27_saved_match_tables_v1 storage helper, and inline one-line Manager Note UI in MatchLogCard (totalJsGzip, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // R883: +~15 KB dist / +~4 KB gzip from All Clubs chronicle scope, Road to Here progression strip, selectCareerClubSpells, buildCareerTrajectoryTimeline, and All Clubs HTML/Markdown export grouping (initial/shell/largest-async/font/precache unchanged).
    // R884: +~25 KB dist / +~6 KB gzip from lazy SeasonPlayerSpotlightPanel and dynamic-imported seasonPlayerCardExport PNG canvas exporter (SeasonRecapAwardsCard closure, initial/shell/largest-async/font/precache unchanged).
    // R905: Scoped Tailwind v4 scanning (`source(none)` + `@source`), subsetted Outfit font to latin/latin-ext (`-4.4 KB` / `-1` precache entry), removed `@custom-variant dark` and converted 4,327 `dark:*` utilities across 114 production files into direct dark-theme classes (`totalDistBytes` `5,338,167 → 5,198,738 B`, `totalJsGzipBytes` `1,231,087 → 1,223,161 B`, `initialCssGzipBytes` `28,993 → 24,230 B`, `precacheEntries` `24 → 23`); tightened `totalDistBytes` (`5_345_000 → 5_280_000`) and `initialCssGzipBytes` (`30_000 → 27_500`) while keeping `totalJsGzipBytes` (`1_235_000`) and `precacheEntries` (`30`) with comfortable headroom for upcoming chunk-splitting PRs.
    // R907: +~1.3 KB gzip from progressive pagination controls in HireTargetsPanel, JobMarketPanel, and LeaguePlayerLeadersView plus lifted leaderboard memoization in LeagueReportPanel (`totalJsGzipBytes` `1,235,989 B` vs `1,235,000 B`; totalDist, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // R911: +~0.5 KB gzip from forwarding live board objectives into Journey Report payloads, normalizing non-positive league positions, prioritizing merged export squads in analyst dispatch, and adding currencySymbol to analyst snapshot cache keys (`totalJsGzipBytes` `1,240,182 B` vs `1,240,000 B`; totalDist, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // R906: +~0.6 KB gzip from shared buildSaveChronicleExportPayload helper, ShareReportModal multi-club scope toggle, SaveChroniclePanel dirty-draft auto-flush + beforeunload guard, and past-spell chapter date anchoring (`totalJsGzipBytes` `1,243,609 B` vs `1,243,000 B`; totalDist, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // R913: Split shared-lazy-tactics-data into binary/solver chunks (TacticalWarRoom -20.0 KiB, save-runtime -9.8 KiB), moved 5 UI primitives into shared-lazy-ui-primitives and decoupled snapshot diff schemas (KnowledgeBasePanel -20.4 KiB, SaveSnapshotDiffPanel -31.9 KiB), and split offlineBriefingAsync (-25.7 KiB) & tacticalAnalystContextAsync (-75.3 KiB, 29 -> 17 chunks) into dynamic domain loaders; +~6.7 KiB aggregate gzip dictionary/preload overhead across split chunks (`totalJsGzipBytes` `1,249,866 B` vs `1,246,000 B`; precache 20/30 unchanged).
    // R908: +~4.0 KB uncompressed dist (`5,283,979 B` vs `5,280,000 B`) from lazy budget/comparison getters + LazyShortlistAdvice class, single-target incremental bid-realism patch (`evaluateSingleShortlistTarget` + `patchBidRealismTargetInShortlistAudit`), and multi-word mentor pair-admissibility masks in `mentoringOptimizer` (`totalJsGzipBytes`, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // R914: +~8.4 KB uncompressed dist / +~3 KB gzip from Batch 2 telemetry wave (19 allow-listed events across player detail, shortlist membership, compare workflows, Knowledge Base, Personal Playbook, market lenses, staff hire targets, job market, and formation presets; initial/shell/largest-async/font/precache and all route/tab/overlay closures unchanged).
    // R909: +~3 KB uncompressed dist (`5,317,664 B` vs `5,315,000 B`) from WCAG 2.2 SC 1.3.1 & 4.1.3 filter group semantics, row headers, Road to Here heading, and persistent FilterResultsStatus / polite role="status" live regions across 10 interactive views (totalJsGzipBytes, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // R909 (desktop Match Log fold ergonomics & button geometry): +~0.6 KB over 5_325_000 B (`5,325,543 B` actual) from FixtureRunInStrip collapsible single-row summary strip and MatchLogArchive desktop Formation <select> control (totalJsGzipBytes, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // R911 (desktop compare dock single-row layout, training planner headers & compact toolbar sort select): `1,264,913 B` local / slightly over `1_265_000 B` in CI (~600 B headroom remaining after R910) from `formatCompactPlannerDate`, `SelectionCompareDock` single-row chip layout & `--bottom-dock-offset` clearance, and `CompactListToolbar` sort select width/tooltip; raised `totalJsGzipBytes` (`1_265_000 → 1_275_000 B`) for CI gzip variance headroom (totalDistBytes, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged).
    // Squad Medical & Fitness sub-tab: +~17.5 KB uncompressed lazy chunk (`SquadMedicalFitnessView` + `squadMedicalFitness.ts`, `5,346,424 B` actual vs `5,335,000 B` where `main` had ~9.5 KB headroom); raised `totalDistBytes` minimally (`5_335_000 → 5_355_000 B`, `5.11 MB`) while keeping `totalJsGzipBytes`, initial/shell/largest-async/font/precache, and all route/tab/overlay closures unchanged.
    // League standings match-evidence drilldown tray: +~11.8 KB uncompressed lazy chunk (`LeagueMatchEvidenceTray` + `leagueMatchEvidence.ts`, `5,358,271 B` actual vs `5,355,000 B` where `main` had ~8.5 KB headroom); raised `totalDistBytes` minimally (`5_355_000 → 5_365_000 B`, `5.12 MB`) while keeping `totalJsGzipBytes`, initial/shell/largest-async/font/precache, and all route/tab/overlay/hub-card closures unchanged.
    // Season Recap Turning Points simulator: +~20 KB uncompressed / +~4.3 KB gzip standalone lazy chunk (`SeasonTurningPointsPanel` + `seasonTurningPoints.ts`, `5,379,662 B` dist / `1,279,266 B` app JS gzip); raised `totalDistBytes` (`5_365_000 → 5_390_000 B`, `5.14 MB`) and `totalJsGzipBytes` (`1_275_000 → 1_285_000 B`, `1.23 MB`) while keeping initial/shell/largest-async/font/precache and `SeasonRecapAwardsCard` closure (`43.0 / 50.0 KiB`) unchanged.
    // Analyst grounding & medical readiness wiring: +~7.3 KB uncompressed dist from splitting `squadMedicalFitness.ts` into a shared dynamic chunk + shared live/offline formatters (`5,397,319 B` actual vs `5,390,000 B` where `main` at `a78e8027` had only `48 B` headroom); raised `totalDistBytes` minimally (`5_390_000 → 5_405_000 B`, `5.15 MB`) while keeping `totalJsGzipBytes`, initial/shell/largest-async/font/precache, and all route/tab/overlay/util closures unchanged.
    // Client crash telemetry & inline chunk-failure fallback: +~1.2 KB gzip across `index.js`, `hub-shared-storage.js`, and `lazy-error-recovery.js` (`1,285,672 B` actual vs `1,285,000 B` where `main` at `9de6ab0b` had only `522 B` headroom); raised `totalJsGzipBytes` minimally (`1_285_000 → 1_290_000 B`, `1.23 MB`) while keeping `totalDistBytes`, initial/shell/largest-async/font/precache, and all route/tab/overlay/hub-boot closures unchanged.
    // Squad List & Charts interaction telemetry: +~7 KB uncompressed across lazy `SquadAnalyticsTable`, `SquadAnalyticsView`, `PlayerRadarAndPizzaCharts`, and `telemetryCatalog` (`5,412,016 B` actual vs `5,405,000 B`); raised `totalDistBytes` minimally (`5_405_000 → 5_420_000 B`, `5.17 MB`) while keeping `totalJsGzipBytes`, initial/shell/largest-async/font/precache, and all route/tab/overlay/util closures unchanged.
    // R927 (Match Log & Calibration Lab telemetry): +~2 KB gzip across `telemetryCatalog`, `MatchLogArchive`, `MatchLogCard`, `Fm27BinaryCalibrationLab`, and `CalibrationGovernanceTab` (`1,291,047 B` actual vs `1,290,000 B`); raised `totalJsGzipBytes` minimally (`1_290_000 → 1_295_000 B`, `1.24 MB`) while keeping `totalDistBytes`, initial/shell/largest-async/font/precache, and all route/tab/overlay/hub-boot closures unchanged.
    // Squad Medical partial-save notice & unavailable fitness states: +~1.7 KB uncompressed across lazy `SquadMedicalFitnessView`, `SquadAnalyticsTable`, `AppMainContent`, `squadMedicalFitness`, and `telemetryCatalog` (`5,420,897 B` actual vs `5,420,000 B`); raised `totalDistBytes` minimally (`5_420_000 → 5_425_000 B`, `5.17 MB`) while keeping `totalJsGzipBytes`, initial/shell/largest-async/font/precache, and all route/tab/overlay/util closures unchanged.
    // Mobile League Standings match evidence tray scroll/wrap/sticky Club & FixtureRunInStrip mobile reflow: +~1.5 KB uncompressed across lazy `LeagueReportPanel`, `LeagueMatchEvidenceTray`, and `FixtureRunInStrip` (`5,428,380 B` actual vs `5,425,000 B`); raised `totalDistBytes` minimally (`5_425_000 → 5_435_000 B`, `5.18 MB`) while keeping `totalJsGzipBytes`, initial/shell/largest-async/font/precache, and all route/tab/overlay/util closures unchanged.
    // Partial-save coverage & recovery across Manager Action Radar, Match Prep, and Squad Training: +~5.2 KB dist / +~3.3 KB gzip over aggregate ceilings across lazy `ManagerActionRadarCard`, `MatchPrepCard`, `SquadTrainingView`, `IndividualTrainingAuditPanel`, and `managerActionRadar.ts` (`5,440,220 B` dist / `1,298,326 B` app JS gzip); raised `totalDistBytes` (`5_435_000 → 5_445_000 B`, `5.19 MB`) and `totalJsGzipBytes` (`1_295_000 → 1_305_000 B`, `1.24 MB`) while keeping initial/shell/largest-async/font/precache and all route/tab/overlay/util closures unchanged.
    // R932 (WCAG 2.2 chart contrast, slider track tokens & non-color series encodings): +~6.0 KB uncompressed across shared lazy `chartSeriesEncoding.tsx`, `OutputPercentilePizzaChart`, `RollingXgTrendChart`, `MultiPlayerComparisonChart`, `PlayerRadarAndPizzaCharts`, and slider forced-colors CSS (`5,446,260 B` actual vs `5,445,000 B` where `main` had ~4.8 KB headroom); raised `totalDistBytes` minimally (`5_445_000 → 5_455_000 B`, `5.20 MB`) while keeping `totalJsGzipBytes`, initial/shell/largest-async/font/precache, and all route/tab/overlay/util closures unchanged.
    totalDistBytes: 5_455_000,
    totalJsGzipBytes: 1_305_000,
    entryJsGzipBytes: 142_000,
    initialCssGzipBytes: 27_500,
    initialShellGzipBytes: 180_000,
    largestAsyncJsGzipBytes: 45_000,
    fontBytes: 250_000,
    precacheEntries: 30,
  },
  serverDecode: {
    peakRssMb: 400,
    peakHeapUsedMb: 80,
  },
} as const satisfies { bundle: BundleBudget; serverDecode: Record<string, number> };

const LABELS: Record<keyof BundleBudget, { name: string; unit: 'bytes' | 'count' }> = {
  totalDistBytes: { name: 'total dist size', unit: 'bytes' },
  totalJsGzipBytes: { name: 'app JavaScript (gzip)', unit: 'bytes' },
  entryJsGzipBytes: { name: 'initial JavaScript (gzip)', unit: 'bytes' },
  initialCssGzipBytes: { name: 'initial CSS (gzip)', unit: 'bytes' },
  initialShellGzipBytes: { name: 'initial shell transfer (gzip)', unit: 'bytes' },
  largestAsyncJsGzipBytes: { name: 'largest lazy JavaScript chunk (gzip)', unit: 'bytes' },
  fontBytes: { name: 'font files', unit: 'bytes' },
  precacheEntries: { name: 'service-worker precache entries', unit: 'count' },
};

function formatValue(value: number, unit: 'bytes' | 'count'): string {
  if (unit === 'count') return `${value}`;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  return `${(value / 1024).toFixed(1)} KiB`;
}

export function evaluateBundleBudget(
  measurement: BundleMeasurement,
  budget: BundleBudget = PERFORMANCE_BUDGETS.bundle,
): string[] {
  return (Object.keys(LABELS) as Array<keyof BundleBudget>)
    .filter((key) => measurement[key] > budget[key])
    .map((key) => {
      const { name, unit } = LABELS[key];
      return `${name} ${formatValue(measurement[key], unit)} exceeds budget ${formatValue(
        budget[key],
        unit,
      )}`;
    });
}
