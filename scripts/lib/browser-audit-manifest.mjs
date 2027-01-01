/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared, Playwright-free browser audit coverage manifest used by:
 *   - `scripts/check-app-map.mjs` (enforces every URL-mapped sub-panel in
 *     `docs/app-map.json` is registered for browser audit coverage)
 *   - `scripts/a11y-audit.mjs` (full sub-panel, overlay, and live-region sweep)
 *   - `scripts/keyboard-audit.mjs` (nested tablists, gated panels, overlays,
 *     and real-browser `useInlineFocusHandoff` checks)
 *   - `scripts/lib/device-matrix-helpers.mjs`, `scripts/device-matrix.mjs`,
 *     and `scripts/webkit-matrix.mjs` (14 seeded views & 6 Safari profiles)
 */

export const AUDIT_URL_SUB_PANELS = [
  // Hub & Analyst (sync)
  { key: 'sync/analyst', tab: 'sync', panel: 'analyst', label: 'Hub — Analyst' },
  { key: 'sync/league', tab: 'sync', panel: 'league', label: 'Hub — League' },
  { key: 'sync/finances', tab: 'sync', panel: 'finances', label: 'Hub — Finances' },
  { key: 'sync/journey', tab: 'sync', panel: 'journey', label: 'Hub — Journey' },
  {
    key: 'sync/quality',
    tab: 'sync',
    panel: 'quality',
    label: 'Hub — Diagnostics',
    gatedBy: 'developerDiagnosticsEnabled',
  },
  // Squad
  { key: 'squad/table', tab: 'squad', panel: 'table', label: 'Squad — Squad List' },
  { key: 'squad/analytics', tab: 'squad', panel: 'analytics', label: 'Squad — Analytics' },
  { key: 'squad/compare', tab: 'squad', panel: 'compare', label: 'Squad — Compare' },
  { key: 'squad/training', tab: 'squad', panel: 'training', label: 'Squad — Training' },
  { key: 'squad/progression', tab: 'squad', panel: 'progression', label: 'Squad — Progression' },
  { key: 'squad/medical', tab: 'squad', panel: 'medical', label: 'Squad — Medical' },
  // Tactics & Corners
  { key: 'tactics/pitch', tab: 'tactics', panel: 'pitch', label: 'Tactics — Pitch XI' },
  { key: 'tactics/prep', tab: 'tactics', panel: 'prep', label: 'Tactics — Match Prep' },
  { key: 'tactics/setpieces', tab: 'tactics', panel: 'setpieces', label: 'Tactics — Set Pieces' },
  // Transfers (recruitment)
  {
    key: 'recruitment/decisions',
    tab: 'recruitment',
    panel: 'decisions',
    label: 'Transfers — Contracts & Loans',
  },
  {
    key: 'recruitment/shortlist',
    tab: 'recruitment',
    panel: 'shortlist',
    label: 'Transfers — Shortlist',
  },
  {
    key: 'recruitment/audit',
    tab: 'recruitment',
    panel: 'audit',
    label: 'Transfers — Depth Audit',
  },
  {
    key: 'recruitment/raids',
    tab: 'recruitment',
    panel: 'raids',
    label: 'Transfers — Relegated Raids',
  },
  // Matches
  { key: 'matches/matches', tab: 'matches', panel: 'matches', label: 'Matches — Match Log' },
  { key: 'matches/trends', tab: 'matches', panel: 'trends', label: 'Matches — Trends & xG' },
  // Staff
  { key: 'staff/directory', tab: 'staff', panel: 'directory', label: 'Staff — Directory' },
  { key: 'staff/matrix', tab: 'staff', panel: 'matrix', label: 'Staff — Matrix' },
  { key: 'staff/chart', tab: 'staff', panel: 'chart', label: 'Staff — Org Chart' },
  { key: 'staff/jobs', tab: 'staff', panel: 'jobs', label: 'Staff — Job Market' },
  { key: 'staff/targets', tab: 'staff', panel: 'targets', label: 'Staff — Hire Targets' },
];

export const AUDIT_NESTED_TABLISTS = {
  leagueViewModes: [
    { id: 'standings', label: 'Standings' },
    { id: 'finances', label: 'Finances' },
    { id: 'all', label: 'All Stats' },
    { id: 'projections', label: 'Projections' },
    { id: 'charts', label: 'Charts' },
    { id: 'bargain_markets', label: 'Bargain Markets' },
    { id: 'player_leaders', label: 'Player Leaders' },
  ],
  seasonRecapTabs: [
    { id: 'overview', label: 'Overview' },
    { id: 'manager_card', label: 'Manager Card' },
    { id: 'data_graphics', label: 'Data Graphics' },
    { id: 'turning_points', label: 'Turning Points' },
    { id: 'best_xi', label: 'Best XI Lab' },
    { id: 'squad_grades', label: 'Squad Grades' },
    { id: 'loaned_out', label: 'Loaned Out' },
    { id: 'player_spotlight', label: 'Player Spotlight' },
  ],
  scoutTargetDossierTabs: [
    { id: 'fit', label: 'Fit' },
    { id: 'attributes', label: 'Attributes' },
    { id: 'compare', label: 'Compare' },
  ],
};

export const AUDIT_PRIORITY_OVERLAYS = [
  'SquadFilterDrawer',
  'FormationFitRetrainingDrawer',
  'RoleWeightEditorDrawer',
  'PitchPositionCoverSheet',
  'QuickCompareSheet',
  'StaffDetailModal',
  'AgentQuoteEditorModal',
  'ScoutTargetDetailModal',
  'Fm27BinaryCalibrationLab',
  'RivalSquadDrawer',
  'SetPieceImportAuditDrawer',
  'ShortlistFilterDrawer',
  'SaveLibraryDrawer',
  'SelectionCompareDock',
  'ShareReportModal',
  'CommandPaletteModal',
  'FindSimilarReplacementsDrawer',
  'ReplacementCompareOverlay',
];

export const AUDIT_INLINE_FOCUS_HANDOFF_TARGETS = [
  'SavedMatchTablesBar',
  'LeagueReportPanel',
  'MentoringOptimizerCard',
  'ShortlistSwitcherStrip',
  'HireTargetsPanel',
];

/**
 * Populated sub-views and modals swept by Chromium and WebKit device matrices
 * when running with a seeded campaign state (`--seed=builtin` or `--seed=<file>`).
 * Covers all non-gated URL sub-panels, high-risk nested tabs, and priority overlays.
 */
export const AUDIT_SEEDED_DEVICE_VIEWS = [
  {
    kind: 'subview',
    label: 'Hub — Finances',
    tab: 'Hub & Analyst',
    subTabMatch: '^(Finances|Balance)\\b',
  },
  {
    kind: 'subview',
    label: 'League — Standings',
    tab: 'Hub & Analyst',
    subTabMatch: '^League\\b',
    viewModeMatch: '^Standings$',
  },
  {
    kind: 'subview',
    label: 'League — Player Leaders',
    tab: 'Hub & Analyst',
    subTabMatch: '^League\\b',
    viewModeMatch: '^Player Leaders$',
  },
  {
    kind: 'subview',
    label: 'Hub — Journey',
    tab: 'Hub & Analyst',
    subTabMatch: '^Journey\\b',
  },
  {
    kind: 'subview',
    label: 'Journey — Turning Points',
    tab: 'Hub & Analyst',
    subTabMatch: '^Journey\\b',
    nestedTabId: 'season-recap-tab-turning_points',
    nestedTabMatch: '^Turning Points\\b',
  },
  {
    kind: 'subview',
    label: 'Squad — Analytics',
    tab: 'Squad',
    subTabMatch: '^Analytics\\b',
  },
  {
    kind: 'subview',
    label: 'Squad — Compare',
    tab: 'Squad',
    subTabMatch: '^Compare\\b',
  },
  {
    kind: 'subview',
    label: 'Squad — Progression',
    tab: 'Squad',
    subTabMatch: '^Progress(?:ion)?\\b',
  },
  {
    kind: 'subview',
    label: 'Squad — Training',
    tab: 'Squad',
    subTabMatch: '^Training\\b',
  },
  {
    kind: 'subview',
    label: 'Squad — Medical',
    tab: 'Squad',
    subTabMatch: '^Medical\\b',
  },
  {
    kind: 'subview',
    label: 'Tactics — Match Prep',
    tab: 'Tactics & Corners',
    subTabMatch: '^Match Prep\\b',
  },
  {
    kind: 'subview',
    label: 'Tactics — Set Pieces',
    tab: 'Tactics & Corners',
    subTabMatch: '^Set Pieces\\b',
  },
  {
    kind: 'subview',
    label: 'Transfers — Shortlist',
    tab: 'Transfers',
    subTabMatch: '^Shortlist\\b',
  },
  {
    kind: 'subview',
    label: 'Transfers — Depth Audit',
    tab: 'Transfers',
    subTabMatch: '^(Squad Audit|Depth Audit)\\b',
  },
  {
    kind: 'subview',
    label: 'Transfers — Relegated Raids',
    tab: 'Transfers',
    subTabMatch: '^Relegated Raids\\b',
  },
  {
    kind: 'subview',
    label: 'Transfers — Contract Horizon',
    tab: 'Transfers',
    subTabMatch: '^Decisions\\b',
    expandSummaryMatch: 'Longer-term contracts',
  },
  {
    kind: 'subview',
    label: 'Matches — Trends & xG',
    tab: 'Matches',
    subTabMatch: '^Trends\\b',
  },
  {
    kind: 'subview',
    label: 'Staff — Matrix',
    tab: 'Staff',
    subTabMatch: '^(Training & Dept Matrix|Matrix)\\b',
  },
  {
    kind: 'subview',
    label: 'Staff — Org Chart',
    tab: 'Staff',
    subTabMatch: '^Org Chart\\b',
  },
  {
    kind: 'subview',
    label: 'Staff — Job Market',
    tab: 'Staff',
    subTabMatch: '^Job Market\\b',
  },
  {
    kind: 'subview',
    label: 'Staff — Hire Targets',
    tab: 'Staff',
    subTabMatch: '^Hire Targets\\b',
  },
  {
    kind: 'modal',
    label: 'Overlay — Squad Filter Drawer',
    tab: 'Squad',
    subTabMatch: '^(Players|Squad List)\\b',
    opener: 'squad-filter-drawer',
    closer: 'squad-filter-drawer',
    dialogSelector: '[role="group"][aria-label="Position group filter"]',
  },
  {
    kind: 'modal',
    label: 'Overlay — Shortlist Filter Drawer',
    tab: 'Transfers',
    subTabMatch: '^Shortlist\\b',
    opener: 'shortlist-filter-drawer',
    closer: 'shortlist-filter-drawer',
    dialogSelector:
      '[role="dialog"][aria-modal="true"], main [aria-label*="Shortlist filters" i], main button[aria-expanded="true"]',
  },
  {
    kind: 'modal',
    label: 'Modal — Share Report',
    tab: 'Hub & Analyst',
    opener: 'share-report',
    dialogSelector: '[role="dialog"][aria-modal="true"]',
  },
  {
    kind: 'modal',
    label: 'Modal — Command Palette',
    tab: 'Hub & Analyst',
    opener: 'command-palette',
    dialogSelector: '[role="dialog"][aria-modal="true"]',
  },
  {
    kind: 'modal',
    label: 'Drawer — Save Library',
    tab: 'Hub & Analyst',
    opener: 'save-library',
    dialogSelector: '[role="dialog"][aria-modal="true"]',
  },
  {
    kind: 'modal',
    label: 'Modal — Scout Target Detail',
    tab: 'Transfers',
    subTabMatch: '^Shortlist\\b',
    opener: 'scout-target-detail',
    dialogSelector: '[role="dialog"][aria-modal="true"][aria-label*="Shortlist player profile" i]',
  },
  {
    kind: 'modal',
    label: 'Modal — Scout Target Detail (Attributes)',
    tab: 'Transfers',
    subTabMatch: '^Shortlist\\b',
    opener: 'scout-target-detail',
    dialogSelector: '[role="dialog"][aria-modal="true"][aria-label*="Shortlist player profile" i]',
    dialogTabId: 'scout-dossier-tab-attributes',
    dialogTabMatch: '^(Attributes|Attrs)\\b',
  },
  {
    kind: 'modal',
    label: 'Modal — Scout Target Detail (Compare)',
    tab: 'Transfers',
    subTabMatch: '^Shortlist\\b',
    opener: 'scout-target-detail',
    dialogSelector: '[role="dialog"][aria-modal="true"][aria-label*="Shortlist player profile" i]',
    dialogTabId: 'scout-dossier-tab-compare',
    dialogTabMatch: '^(Compare|Head-to-Head)\\b',
  },
];

const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

export const WEBKIT_DEFAULT_ARGS = {
  url: 'http://localhost:12000',
  json: false,
  only: null,
  seed: null,
  screenshots: null,
};

export const WEBKIT_PROFILES = [
  {
    name: 'iphone-safari',
    note: 'iPhone portrait',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    userAgent: IPHONE_SAFARI_UA,
  },
  {
    name: 'iphone-se-safari',
    note: 'Smallest iPhone still in use',
    viewport: { width: 320, height: 568 },
    deviceScaleFactor: 2,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.7 Mobile/15E148 Safari/604.1',
  },
  {
    name: 'ipad-safari',
    note: 'iPad portrait',
    viewport: { width: 820, height: 1180 },
    deviceScaleFactor: 2,
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  },
  {
    name: 'iphone-landscape-safari',
    note: 'iPhone landscape, short viewport',
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 3,
    userAgent: IPHONE_SAFARI_UA,
  },
  {
    name: 'iphone-pwa-standalone',
    note: 'iOS Home-Screen PWA standalone mode',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    standalone: true,
    userAgent: IPHONE_SAFARI_UA,
  },
  {
    name: 'iphone-text-200',
    note: 'iPhone with text scaled to 200% (WCAG 1.4.4)',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    rootFontScale: 2,
    userAgent: IPHONE_SAFARI_UA,
  },
];

export const BROWSER_AUDIT_MANIFEST = {
  urlSubPanels: AUDIT_URL_SUB_PANELS,
  nestedTablists: AUDIT_NESTED_TABLISTS,
  priorityOverlays: AUDIT_PRIORITY_OVERLAYS,
  inlineFocusHandoffTargets: AUDIT_INLINE_FOCUS_HANDOFF_TARGETS,
  seededDeviceViews: AUDIT_SEEDED_DEVICE_VIEWS,
  webkitProfiles: WEBKIT_PROFILES,
};

/**
 * Verifies that every URL-mapped sub-panel in `docs/app-map.json` is listed in
 * the shared browser audit manifest (and that the manifest contains no stale
 * sub-panel keys absent from `docs/app-map.json`).
 * @param {{ tabs?: Array<{ id: string; urlPanels?: Array<{ id: string }> }> }} appMap
 * @param {{ urlSubPanels?: Array<{ key?: string; tab?: string; panel?: string }> }} [manifest]
 * @returns {string[]}
 */
export function checkAuditManifestParity(appMap, manifest = BROWSER_AUDIT_MANIFEST) {
  const errors = [];
  const docKeys = [];
  for (const tab of Array.isArray(appMap?.tabs) ? appMap.tabs : []) {
    for (const panel of Array.isArray(tab?.urlPanels) ? tab.urlPanels : []) {
      docKeys.push(`${tab.id}/${panel.id}`);
    }
  }
  const manifestEntries = Array.isArray(manifest?.urlSubPanels) ? manifest.urlSubPanels : [];
  const manifestKeys = manifestEntries.map((entry) =>
    typeof entry?.key === 'string' && entry.key.length > 0
      ? entry.key
      : `${entry?.tab ?? ''}/${entry?.panel ?? ''}`,
  );

  const docSet = new Set(docKeys);
  const manifestSet = new Set(manifestKeys);

  const missingFromManifest = [...docSet].filter((key) => !manifestSet.has(key));
  const extraInManifest = [...manifestSet].filter((key) => !docSet.has(key));

  if (missingFromManifest.length > 0) {
    errors.push(
      `Browser audit manifest (scripts/lib/browser-audit-manifest.mjs): missing URL sub-panels -> ${missingFromManifest.join(', ')}`,
    );
  }
  if (extraInManifest.length > 0) {
    errors.push(
      `Browser audit manifest (scripts/lib/browser-audit-manifest.mjs): stale URL sub-panels (not in docs/app-map.json) -> ${extraInManifest.join(', ')}`,
    );
  }
  if (manifestKeys.length !== manifestSet.size) {
    errors.push(
      'Browser audit manifest (scripts/lib/browser-audit-manifest.mjs): duplicate URL sub-panel entries detected',
    );
  }
  return errors;
}
