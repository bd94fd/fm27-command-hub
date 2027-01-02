import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const requireDistBundleChecks = process.env.REQUIRE_DIST_BUNDLE_CHECKS === '1';

const appSource = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
const scoutTargetSource = readFileSync(
  new URL('./scoutTargetFromPlayer.ts', import.meta.url),
  'utf8',
);
const summariesSource = readFileSync(
  new URL('../hooks/useCampaignSummaries.ts', import.meta.url),
  'utf8',
);

test('App shell imports display and summary helpers without the heavy squad engines', () => {
  // The shell is App.tsx plus the hooks it imports directly; display formatting
  // now lives in the scout-target builder and the league summary in the
  // campaign summaries hook.
  assert.match(scoutTargetSource, /from '\.\/displayValue'/);
  assert.match(summariesSource, /from '\.\.\/utils\/competitiveSummary'/);
  assert.doesNotMatch(summariesSource, /from '\.\.\/utils\/clubFinances'/);
  assert.doesNotMatch(appSource, /from '\.\/utils\/squadViewHelpers'/);
  assert.doesNotMatch(appSource, /from '\.\/utils\/fmSyncEngine'/);
});

test('R148: SharedReportView stays lazy and ingest-only helpers load dynamically', () => {
  const overlaysSource = readFileSync(
    new URL('../components/shell/AppOverlays.tsx', import.meta.url),
    'utf8',
  );
  const ingestSource = readFileSync(
    new URL('../hooks/useFmFileIngest.ts', import.meta.url),
    'utf8',
  );
  const shareModalSource = readFileSync(
    new URL('../components/ShareReportModal.tsx', import.meta.url),
    'utf8',
  );

  assert.match(appSource, /const SharedReportView = createRetryableLazy\(/);
  assert.doesNotMatch(overlaysSource, /SharedReportView/);
  assert.match(shareModalSource, /buildFinancesPanelFromSave/);
  assert.doesNotMatch(ingestSource, /^import\s+\{[^}]*assertValidDecodedFmSavePayload/m);
  assert.doesNotMatch(ingestSource, /^import\s+\{[^}]*recordFm27BuildRun/m);
  assert.doesNotMatch(ingestSource, /^import\s+\{[^}]*compressImageFile/m);
});

test('R152: src/index.css loads only latin and latin-ext font subsets without cyrillic, greek, vietnamese, or outfit-extra woff2 and scopes Tailwind scanning', () => {
  const indexCss = readFileSync(new URL('../index.css', import.meta.url), 'utf8');

  assert.match(indexCss, /@import\s+["']tailwindcss["']\s+source\(none\);/);
  assert.match(indexCss, /@source\s+["']\.\.\/index\.html["'];/);
  assert.match(indexCss, /@source\s+["']\.\/["'];/);
  assert.match(indexCss, /@source\s+not\s+["']\.\/\*\*\/\*\.test\.\*["'];/);

  assert.doesNotMatch(indexCss, /@import\s+["']@fontsource-variable\/plus-jakarta-sans["']/);
  assert.doesNotMatch(indexCss, /@import\s+["']@fontsource-variable\/jetbrains-mono["']/);
  assert.doesNotMatch(indexCss, /@import\s+["']@fontsource-variable\/outfit["']/);

  assert.match(indexCss, /outfit-latin-ext-wght-normal\.woff2/);
  assert.match(indexCss, /outfit-latin-wght-normal\.woff2/);
  assert.match(indexCss, /plus-jakarta-sans-latin-ext-wght-normal\.woff2/);
  assert.match(indexCss, /plus-jakarta-sans-latin-wght-normal\.woff2/);
  assert.match(indexCss, /jetbrains-mono-latin-ext-wght-normal\.woff2/);
  assert.match(indexCss, /jetbrains-mono-latin-wght-normal\.woff2/);

  assert.doesNotMatch(indexCss, /cyrillic|greek|vietnamese|outfit-extra/i);

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (existsSync(distAssetsDir)) {
    const assets = readdirSync(distAssetsDir);
    const outfitExtraFonts = assets.filter((name) => /outfit-extra.*\.woff2$/i.test(name));
    assert.deepEqual(
      outfitExtraFonts,
      [],
      'dist/assets must omit outfit-extra-wght-normal-*.woff2',
    );

    const cssFiles = assets.filter((name) => name.endsWith('.css'));
    assert.ok(cssFiles.length > 0, 'Expected emitted CSS asset in dist/assets');
    for (const cssFile of cssFiles) {
      const css = readFileSync(path.join(distAssetsDir, cssFile), 'utf8');
      assert.doesNotMatch(
        css,
        /:where\(\.dark,\s*\.dark \*\)/,
        `${cssFile} must emit zero :where(.dark,.dark *) rules`,
      );
      for (const deadSelector of ['.p-101', '.p-3001', '.m-2526', '.top-150']) {
        assert.equal(
          css.includes(deadSelector),
          false,
          `${cssFile} must not contain dead non-production selector ${deadSelector}`,
        );
      }
    }
  }
});

test('R155: fm27Roles.json stays out of squadData.ts and initial index.js, and secondary Hub panels stay lazy', () => {
  const squadDataSource = readFileSync(new URL('../data/squadData.ts', import.meta.url), 'utf8');
  const workspaceSource = readFileSync(
    new URL('../components/AutoSyncWorkspace.tsx', import.meta.url),
    'utf8',
  );

  assert.doesNotMatch(squadDataSource, /fm27RoleMatcher|fm27Roles/);
  assert.match(workspaceSource, /const HubFinancesPanel = createRetryableLazy\(/);
  assert.match(workspaceSource, /const DataQualityPanel = createRetryableLazy\(/);
  assert.match(workspaceSource, /const SaveCompatibilityPanel = createRetryableLazy\(/);

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (existsSync(distAssetsDir)) {
    const jsAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
    const roleChunks = jsAssets.filter((name) =>
      readFileSync(path.join(distAssetsDir, name), 'utf8').includes(
        '"positionGroups":["Goalkeeper"]',
      ),
    );
    const indexRoleChunks = roleChunks.filter((name) => name.startsWith('index-'));
    assert.equal(indexRoleChunks.length, 0, 'fm27Roles.json must never be bundled into index-*.js');
    assert.ok(
      roleChunks.length <= 1,
      `fm27Roles.json should live in at most 1 shared lazy chunk, found ${roleChunks.join(', ')}`,
    );
  }
});

test('R156: normalizePlayerName stays out of fmFileImporter boundary, dead modules stay gone, and lazy UI chunks stay off index-*.js', () => {
  const displaySource = readFileSync(new URL('./displayValue.ts', import.meta.url), 'utf8');
  const hydratorSource = readFileSync(new URL('./fmSaveHydrator.ts', import.meta.url), 'utf8');
  const mergeSource = readFileSync(new URL('./hydratePlayerMerge.ts', import.meta.url), 'utf8');
  const availabilitySource = readFileSync(
    new URL('./hydrateAvailability.ts', import.meta.url),
    'utf8',
  );
  const squadCardsSource = readFileSync(
    new URL('../components/squad/SquadCardsList.tsx', import.meta.url),
    'utf8',
  );
  const scatterSource = readFileSync(
    new URL('../components/charts/SquadScatterAndPlannerCharts.tsx', import.meta.url),
    'utf8',
  );

  assert.match(displaySource, /export function normalizePlayerName\(/);
  assert.doesNotMatch(hydratorSource, /from '\.\/fmFileImporter'/);
  assert.doesNotMatch(mergeSource, /from '\.\/fmFileImporter'/);
  assert.doesNotMatch(availabilitySource, /from '\.\/fmFileImporter'/);

  assert.equal(
    existsSync(path.resolve(process.cwd(), 'src', 'services', 'liveBridge.ts')),
    false,
    'Retired liveBridge.ts must stay deleted',
  );

  const cardEvalMatches = squadCardsSource.match(/evaluateSquadPlayerCard\(/g) ?? [];
  assert.equal(
    cardEvalMatches.length,
    1,
    `SquadCardsList.tsx should call evaluateSquadPlayerCard once per row, found ${cardEvalMatches.length}`,
  );
  assert.doesNotMatch(scatterSource, /SquadAgeValueScatterPlot/);

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (existsSync(distAssetsDir)) {
    const jsAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
    const indexAsset = jsAssets.find((name) => name.startsWith('index-'));
    if (requireDistBundleChecks) {
      assert.ok(indexAsset, 'Expected index-*.js inside dist/assets');
    }
    if (indexAsset) {
      const indexSource = readFileSync(path.join(distAssetsDir, indexAsset), 'utf8');
      const staticImports = [...indexSource.matchAll(/from\s*["'](\.\/[^"']+)["']/g)].map(
        (m) => m[1],
      );
      assert.equal(
        staticImports.some((imp) => /lucide-(?:boot|lazy)-icons|shared-lazy-ui/.test(imp)),
        false,
        `index-*.js must not statically import lazy icon/UI chunks: ${staticImports.join(', ')}`,
      );
    }
  }
});

test('R157: clubFinances, staffRatings, and matchAndTacticsData stay off entry shell and dist/*.py is safely compacted', async () => {
  const { statSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');

  const moneyFormatSource = readFileSync(new URL('./moneyFormat.ts', import.meta.url), 'utf8');
  const mobileHomeSummarySource = readFileSync(
    new URL('./mobileClubHomeSummary.ts', import.meta.url),
    'utf8',
  );
  const managerActionRadarSource = readFileSync(
    new URL('./managerActionRadar.ts', import.meta.url),
    'utf8',
  );
  const campaignStateSource = readFileSync(new URL('./campaignState.ts', import.meta.url), 'utf8');

  assert.match(moneyFormatSource, /export function formatClubMoney\(/);
  assert.match(moneyFormatSource, /export function formatWeeklyAmount\(/);
  assert.match(moneyFormatSource, /export function formatSignedClubMoney\(/);
  assert.doesNotMatch(moneyFormatSource, /^import\s/m);

  assert.match(managerActionRadarSource, /from '\.\/moneyFormat'/);
  assert.doesNotMatch(managerActionRadarSource, /from '\.\/clubFinances'/);
  assert.doesNotMatch(mobileHomeSummarySource, /from '\.\/clubFinances'/);
  assert.doesNotMatch(campaignStateSource, /from '\.\.\/data\/matchAndTacticsData'/);

  const distDir = path.resolve(process.cwd(), 'dist');
  const distAssetsDir = path.join(distDir, 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (existsSync(distAssetsDir)) {
    const jsAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
    const indexAsset = jsAssets.find((name) => name.startsWith('index-'));
    assert.ok(indexAsset, 'Expected index-*.js inside dist/assets');
    const indexSource = readFileSync(path.join(distAssetsDir, indexAsset), 'utf8');
    const staticImports = [...indexSource.matchAll(/from\s*["'](\.\/[^"']+)["']/g)].map(
      (m) => m[1],
    );
    assert.equal(
      staticImports.some((imp) =>
        /lucide-(?:boot|lazy)-icons|fm27-roles-data|shared-lazy-/.test(imp),
      ),
      false,
      `index-*.js must not statically import lazy chunks: ${staticImports.join(', ')}`,
    );
    assert.equal(
      indexSource.includes('buildClubFinancesPanel'),
      false,
      'index-*.js must not bundle clubFinances.ts',
    );
    assert.equal(
      indexSource.includes('computeWeeklyStaffPayroll'),
      false,
      'index-*.js must not bundle staffRatings.ts',
    );
    assert.equal(
      indexSource.includes('PLAYBOOK_V2_REFERENCE_RULES'),
      false,
      'index-*.js must not bundle matchAndTacticsData.ts',
    );

    const adj = new Map<string, string[]>();
    for (const file of jsAssets) {
      const code = readFileSync(path.join(distAssetsDir, file), 'utf8');
      const staticDeps = [
        ...code.matchAll(/from\s*["']\.\/([^"']+)["']/g),
        ...code.matchAll(/import\s*["']\.\/([^"']+)["']/g),
      ].map((m) => m[1]);
      adj.set(file, [...new Set(staticDeps)]);
    }
    const color = new Map<string, number>(jsAssets.map((file) => [file, 0]));
    const stack: string[] = [];
    const cycles: string[] = [];
    const dfs = (node: string): void => {
      color.set(node, 1);
      stack.push(node);
      for (const next of adj.get(node) ?? []) {
        const state = color.get(next);
        if (state === 1) {
          cycles.push(stack.slice(stack.indexOf(next)).concat(next).join(' -> '));
        } else if (state === 0) {
          dfs(next);
        }
      }
      stack.pop();
      color.set(node, 2);
    };
    for (const file of jsAssets) {
      if (color.get(file) === 0) dfs(file);
    }
    assert.equal(
      cycles.length,
      0,
      `Static chunk import cycles cause TDZ crashes in production: ${cycles.join('; ')}`,
    );
  }

  const pyPairs = [
    ['fm-save-mapper.py', true],
    ['fm_fmsave_adapter.py', false],
    ['fm_layout_patcher.py', false],
  ] as const;
  if (requireDistBundleChecks) {
    for (const [name] of pyPairs) {
      assert.ok(
        existsSync(path.join(distDir, name)),
        `dist/${name} is missing. Run \`npm run build\` before \`npm run verify:bundle\`.`,
      );
    }
  }
  const distPyFiles = pyPairs
    .map(([name]) => path.join(distDir, name))
    .filter((filePath) => existsSync(filePath));
  if (distPyFiles.length === pyPairs.length) {
    const distMapperSource = readFileSync(path.join(distDir, 'fm-save-mapper.py'), 'utf8');
    assert.match(distMapperSource, /MAPPER_CACHE_BUSTER/);

    const probe = spawnSync(
      'python3',
      ['-B', '-c', 'import sys; print(sys.version_info >= (3, 9))'],
      {
        env: { ...process.env, PYTHONPYCACHEPREFIX: '/tmp/fm27-pycache' },
        encoding: 'utf8',
      },
    );
    const pythonMissing = probe.error && 'code' in probe.error && probe.error.code === 'ENOENT';
    if (!pythonMissing && probe.status === 0 && probe.stdout.trim() === 'True') {
      for (const [name] of pyPairs) {
        const pubSize = statSync(path.resolve(process.cwd(), 'public', name)).size;
        const distSize = statSync(path.join(distDir, name)).size;
        assert.ok(
          distSize < pubSize,
          `Expected dist/${name} (${distSize} B) to be smaller than public/${name} (${pubSize} B)`,
        );
      }
      const compile = spawnSync('python3', ['-m', 'py_compile', ...distPyFiles], {
        env: { ...process.env, PYTHONPYCACHEPREFIX: '/tmp/fm27-pycache' },
        encoding: 'utf8',
      });
      assert.equal(
        compile.status,
        0,
        `dist/*.py must compile cleanly: ${compile.stderr || compile.stdout}`,
      );
    }
  }

  const distWorkerPath = path.join(distDir, 'fm-save-worker.js');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distWorkerPath),
      'dist/fm-save-worker.js is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (existsSync(distWorkerPath)) {
    const pubWorkerSize = statSync(path.resolve(process.cwd(), 'public', 'fm-save-worker.js')).size;
    const distWorkerSize = statSync(distWorkerPath).size;
    assert.ok(
      distWorkerSize < pubWorkerSize,
      `Expected dist/fm-save-worker.js (${distWorkerSize} B) to be smaller than public/fm-save-worker.js (${pubWorkerSize} B)`,
    );
    const distWorkerSrc = readFileSync(distWorkerPath, 'utf8');
    assert.match(distWorkerSrc, /fm-save-mapper\.py/);
    assert.match(distWorkerSrc, /fmsave-/);
  }
});

test('R160: .agents/skills stays lean with fm27-* repo skills only', () => {
  const skillsDir = path.resolve(process.cwd(), '.agents', 'skills');
  if (!existsSync(skillsDir)) return;
  const skillDirs = readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const nonFm27 = skillDirs.filter((name) => !name.startsWith('fm27-'));
  assert.deepEqual(
    nonFm27,
    [],
    `Unexpected non-fm27 skill directories inflate per-turn quota: ${nonFm27.join(', ')}`,
  );
  assert.ok(skillDirs.includes('fm27-release-check'));
  assert.ok(skillDirs.includes('fm27-performance-audit'));
});

test('R161: AutoSyncWorkspace does not statically import saveDataQuality and delegates onboarding to HubOnboardingCard', () => {
  const workspaceSource = readFileSync(
    new URL('../components/AutoSyncWorkspace.tsx', import.meta.url),
    'utf8',
  );
  const dataQualityPanelSource = readFileSync(
    new URL('../components/DataQualityPanel.tsx', import.meta.url),
    'utf8',
  );

  assert.doesNotMatch(workspaceSource, /from '\.\.\/utils\/saveDataQuality'/);
  assert.doesNotMatch(workspaceSource, /from '\.\.\/utils\/decoderFieldCoverage'/);
  assert.match(workspaceSource, /from '\.\/analyst\/HubOnboardingCard'/);
  assert.match(dataQualityPanelSource, /buildSaveDataQualityReport/);
});

test('R164: Fm27BinaryCalibrationLab lazy-loads CalibrationGovernanceTab', () => {
  const labSource = readFileSync(
    new URL('../components/Fm27BinaryCalibrationLab.tsx', import.meta.url),
    'utf8',
  );
  assert.match(labSource, /const CalibrationGovernanceTab = createRetryableLazy\(/);
  assert.match(labSource, /import\('\.\/calibration\/CalibrationGovernanceTab'\)/);
});

test('R165: TacticalWarRoom and RecruitmentWorkspace lazy-load secondary sub-tabs and modals', () => {
  const tacticsSource = readFileSync(
    new URL('../components/TacticalWarRoom.tsx', import.meta.url),
    'utf8',
  );
  const transfersSource = readFileSync(
    new URL('../components/RecruitmentWorkspace.tsx', import.meta.url),
    'utf8',
  );

  assert.match(tacticsSource, /const SetPiecesAndTraining = createRetryableLazy\(/);
  assert.match(tacticsSource, /const MatchPrepCard = createRetryableLazy\(/);
  assert.match(tacticsSource, /const MatchdayCompanionView = createRetryableLazy\(/);
  assert.match(tacticsSource, /const PlayVsInstructionsCard = createRetryableLazy\(/);

  const overlaysSource = readFileSync(
    new URL('../components/shell/AppOverlays.tsx', import.meta.url),
    'utf8',
  );

  assert.match(transfersSource, /const ShortlistView = createRetryableLazy\(/);
  assert.match(transfersSource, /const SquadAdviceView = createRetryableLazy\(/);
  assert.doesNotMatch(transfersSource, /const ScoutTargetDetailModal = createRetryableLazy\(/);
  assert.match(overlaysSource, /const ScoutTargetDetailModal = createRetryableLazy\(/);
  assert.match(transfersSource, /const AgentQuoteEditorModal = createRetryableLazy\(/);
});

test('R166: PlayerDetailModal lazy-loads secondary tabs and dynamically imports playerCardExport', () => {
  const modalSource = readFileSync(
    new URL('../components/PlayerDetailModal.tsx', import.meta.url),
    'utf8',
  );
  assert.match(modalSource, /const AttributesTab = createRetryableLazy\(/);
  assert.match(modalSource, /const ContractTab = createRetryableLazy\(/);
  assert.match(modalSource, /const RolesTab = createRetryableLazy\(/);
  assert.match(modalSource, /const EngineTab = createRetryableLazy\(/);
  assert.doesNotMatch(modalSource, /^import\s+\{[^}]*exportPlayerCardPng/m);
  assert.match(modalSource, /import\('\.\.\/utils\/playerCardExport'\)/);
});

test('R168: MatchLogArchive lazy-loads xG charts and SquadAnalyticsTable stays off saveCache', () => {
  const matchArchiveSource = readFileSync(
    new URL('../components/MatchLogArchive.tsx', import.meta.url),
    'utf8',
  );
  const squadTableSource = readFileSync(
    new URL('../components/SquadAnalyticsTable.tsx', import.meta.url),
    'utf8',
  );

  assert.match(matchArchiveSource, /const MatchXgMomentumChart = createRetryableLazy\(/);
  assert.match(matchArchiveSource, /const RollingXgTrendChart = createRetryableLazy\(/);
  assert.match(matchArchiveSource, /const MatchdayXgPulseRibbon = createRetryableLazy\(/);
  assert.doesNotMatch(squadTableSource, /['"]\.\.\/services\/saveCache['"]/);
});

test('R172: AutoSyncWorkspace stays off squadViewHelpers and TacticalWarRoom lazy-loads LastMatchTacticBlueprintCard', () => {
  const workspaceSource = readFileSync(
    new URL('../components/AutoSyncWorkspace.tsx', import.meta.url),
    'utf8',
  );
  const tacticsSource = readFileSync(
    new URL('../components/TacticalWarRoom.tsx', import.meta.url),
    'utf8',
  );

  assert.doesNotMatch(workspaceSource, /from '\.\.\/utils\/squadViewHelpers'/);
  assert.match(workspaceSource, /from '\.\.\/utils\/squadPoolSummary'/);
  assert.match(tacticsSource, /const LastMatchTacticBlueprintCard = createRetryableLazy\(/);
  assert.match(tacticsSource, /import\('\.\/LastMatchTacticBlueprintCard'\)/);
});

test('R176: public/robots.txt is valid and PwaStatusBanners install prompt uses fixed positioning to prevent CLS', () => {
  const robotsTxt = readFileSync(new URL('../../public/robots.txt', import.meta.url), 'utf8');
  const pwaBannersSource = readFileSync(
    new URL('../components/PwaStatusBanners.tsx', import.meta.url),
    'utf8',
  );

  assert.match(robotsTxt, /^User-agent:\s*\*/m);
  assert.match(robotsTxt, /^Disallow:\s*\/api\//m);
  assert.match(pwaBannersSource, /fixed\s+bottom-\[/);
});

test('R177: AutoSyncWorkspace lazy-loads AnalystChatFeed, AnalystLevelPicker, and NextMatchBriefingCard', () => {
  const workspaceSource = readFileSync(
    new URL('../components/AutoSyncWorkspace.tsx', import.meta.url),
    'utf8',
  );

  assert.match(workspaceSource, /const AnalystChatFeed = createRetryableLazy\(/);
  assert.match(workspaceSource, /const AnalystLevelPicker = createRetryableLazy\(/);
  assert.match(workspaceSource, /const NextMatchBriefingCard = createRetryableLazy\(/);
});

test('R178/R630: VitePWA disables injected registerSW.js so explicit guarded registration stays off the render-blocking path', () => {
  const viteConfigSource = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
  assert.match(viteConfigSource, /injectRegister:\s*null/);
  assert.doesNotMatch(viteConfigSource, /injectRegister:\s*['"](?:inline|script|script-defer)['"]/);
});

const FORBIDDEN_SHARED_LAZY_UI_CLOSURE_PATTERNS = [
  /^shared-lazy-core-utils-/,
  /^shared-lazy-analysis-engines-/,
  /^shared-lazy-report-export-/,
  /^shared-lazy-recruitment-engines-/,
  /^shared-lazy-player-analytics-/,
  /^shared-lazy-compare-/,
  /^shared-lazy-sheets-/,
  /^shared-lazy-tactics-binary-/,
  /^shared-lazy-tactics-solver-/,
  /^shared-lazy-save-utils-/,
  /^shared-lazy-staff-/,
  /^shared-lazy-finances-/,
  /^shared-lazy-wage-projections-/,
  /^postDealBudgetLedger-/,
  /^offlineBriefing(?:Engine|Async)-/,
  /^squadViewHelpers-/,
  /^transferAudit-/,
  /^fm27-roles-data-/,
];

function computeStaticImportClosure(distAssetsDir: string, startChunk: string): Set<string> {
  const adj = new Map<string, string[]>();
  const jsAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  for (const file of jsAssets) {
    const code = readFileSync(path.join(distAssetsDir, file), 'utf8');
    const deps = [
      ...code.matchAll(/from\s*["']\.\/([^"']+)["']/g),
      ...code.matchAll(/import\s*["']\.\/([^"']+)["']/g),
    ].map((m) => m[1]);
    adj.set(file, [...new Set(deps)]);
  }
  const visited = new Set<string>();
  const stack = [startChunk];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adj.get(current) ?? []) {
      if (!visited.has(next)) stack.push(next);
    }
  }
  return visited;
}

test('R228: shared-lazy-ui stays domain-free and AppMainContent defers AutoSyncWorkspace mount', () => {
  const mainContentSource = readFileSync(
    new URL('../components/shell/AppMainContent.tsx', import.meta.url),
    'utf8',
  );
  assert.match(mainContentSource, /hasMountedSync/);
  assert.match(
    mainContentSource,
    /activeTab === 'sync'\s*\|\|\s*Boolean\(pendingAnalystPrompt\)\s*\|\|\s*Boolean\(externalFmFile\)/,
  );
  assert.match(mainContentSource, /\{shouldMountSync\s*&&\s*\(/);

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const jsAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  const sharedLazyUiChunk = jsAssets.find((name) => name.startsWith('shared-lazy-ui-'));
  assert.ok(sharedLazyUiChunk, 'Expected shared-lazy-ui-*.js inside dist/assets');

  const uiClosure = [...computeStaticImportClosure(distAssetsDir, sharedLazyUiChunk)];
  const uiViolations = uiClosure.filter((chunk) =>
    FORBIDDEN_SHARED_LAZY_UI_CLOSURE_PATTERNS.some((pattern) => pattern.test(chunk)),
  );
  assert.deepEqual(
    uiViolations,
    [],
    `shared-lazy-ui transitive closure must exclude domain engines: ${uiViolations.join(', ')}`,
  );

  const matchLogChunk = jsAssets.find((name) => name.startsWith('MatchLogArchive-'));
  assert.ok(matchLogChunk, 'Expected MatchLogArchive-*.js inside dist/assets');
  const matchClosure = [...computeStaticImportClosure(distAssetsDir, matchLogChunk)];
  const matchForbidden = [
    /^shared-lazy-core-utils-/,
    /^shared-lazy-analysis-engines-/,
    /^shared-lazy-report-export-/,
    /^shared-lazy-recruitment-engines-/,
    /^shared-lazy-player-analytics-/,
    /^shared-lazy-compare-/,
    /^shared-lazy-sheets-/,
    /^shared-lazy-tactics-binary-/,
    /^shared-lazy-tactics-solver-/,
    /^shared-lazy-staff-/,
    /^shared-lazy-finances-/,
    /^shared-lazy-wage-projections-/,
    /^postDealBudgetLedger-/,
    /^offlineBriefing(?:Engine|Async)-/,
    /^squadViewHelpers-/,
    /^transferAudit-/,
    /^fm27-roles-data-/,
  ];
  const matchViolations = matchClosure.filter((chunk) =>
    matchForbidden.some((pattern) => pattern.test(chunk)),
  );
  assert.deepEqual(
    matchViolations,
    [],
    `MatchLogArchive transitive closure must exclude unrelated domain chunks: ${matchViolations.join(', ')}`,
  );
});

test('R358: coupled manual chunk groups stay split by domain with isolated overlays, tabs, and offlineBriefingEngine', () => {
  const viteConfigSource = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(viteConfigSource, /shared-lazy-analysis-engines/);
  assert.doesNotMatch(viteConfigSource, /shared-lazy-sheets/);
  assert.doesNotMatch(viteConfigSource, /lazy-hub-cards/);
  assert.doesNotMatch(viteConfigSource, /shared-lazy-tactics-data/);
  assert.match(viteConfigSource, /shared-lazy-tactics-binary/);
  assert.match(viteConfigSource, /shared-lazy-tactics-solver/);
  assert.match(viteConfigSource, /shared-lazy-report-export/);
  assert.match(viteConfigSource, /shared-lazy-recruitment-engines/);
  assert.match(viteConfigSource, /shared-lazy-player-analytics/);
  assert.match(viteConfigSource, /shared-lazy-compare/);
  assert.doesNotMatch(viteConfigSource, /offlineBriefingEngine/);

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const jsAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  const gzipSize = (file: string): number =>
    zlib.gzipSync(readFileSync(path.join(distAssetsDir, file)), { level: 9 }).length;

  assert.equal(
    jsAssets.some((name) => name.startsWith('shared-lazy-analysis-engines-')),
    false,
    'shared-lazy-analysis-engines must stay retired',
  );
  assert.equal(
    jsAssets.some((name) => name.startsWith('shared-lazy-sheets-')),
    false,
    'shared-lazy-sheets must stay retired',
  );
  assert.equal(
    jsAssets.some((name) => name.startsWith('lazy-hub-cards-')),
    false,
    'lazy-hub-cards must stay retired',
  );
  assert.equal(
    jsAssets.some((name) => name.startsWith('shared-lazy-tactics-data-')),
    false,
    'shared-lazy-tactics-data must stay retired',
  );
  assert.ok(
    jsAssets.some((name) => name.startsWith('shared-lazy-tactics-binary-')),
    'Expected shared-lazy-tactics-binary-*.js inside dist/assets',
  );
  assert.ok(
    jsAssets.some((name) => name.startsWith('shared-lazy-tactics-solver-')),
    'Expected shared-lazy-tactics-solver-*.js inside dist/assets',
  );

  const indexChunk = jsAssets.find((name) => name.startsWith('index-'));
  assert.ok(indexChunk, 'Expected index-*.js inside dist/assets');
  const entryClosure = computeStaticImportClosure(distAssetsDir, indexChunk);
  const commandHubChunk = jsAssets.find((name) => name.startsWith('CommandHubApp-'));
  const hubBootClosure = new Set<string>([
    ...entryClosure,
    ...(commandHubChunk ? computeStaticImportClosure(distAssetsDir, commandHubChunk) : []),
  ]);

  const findChunk = (prefix: string): string => {
    const found = jsAssets.find((name) => name.startsWith(prefix));
    assert.ok(found, `Expected standalone lazy chunk matching ${prefix}*.js inside dist/assets`);
    return found;
  };

  const overlayPrefixes = [
    'BackupRestoreConfirmModal-',
    'ShareReportModal-',
    'StaffDetailModal-',
    'CommandPaletteModal-',
    'MobileMoreSheet-',
  ];
  const overlayPatterns = overlayPrefixes.map((prefix) => new RegExp(`^${prefix}`));

  // Standalone offlineBriefingEngine chunk must exist and stay free of overlays.
  const offlineChunk = findChunk('offlineBriefingAsync-');
  const offlineClosure = [...computeStaticImportClosure(distAssetsDir, offlineChunk)];
  assert.deepEqual(
    offlineClosure.filter((chunk) => overlayPatterns.some((pattern) => pattern.test(chunk))),
    [],
    'offlineBriefingEngine must not pull overlay chunks',
  );

  // Lightweight overlays must stay under 50 KiB incremental gzip and domain-isolated.
  const lightweightForbiddenBase = [
    /^offlineBriefing(?:Engine|Async)-/,
    /^shared-lazy-compare-/,
    /^shared-lazy-report-export-/,
    /^shared-lazy-recruitment-engines-/,
    /^shared-lazy-player-analytics-/,
    /^shared-lazy-core-utils-/,
    /^shared-lazy-tactics-binary-/,
    /^shared-lazy-tactics-solver-/,
    /^shared-lazy-staff-/,
    /^shared-lazy-finances-/,
    /^shared-lazy-wage-projections-/,
    /^postDealBudgetLedger-/,
    /^squadViewHelpers-/,
    /^transferAudit-/,
    /^fm27-roles-data-/,
  ];
  const maxLightweightIncBytes = 50 * 1024;
  for (const prefix of ['BackupRestoreConfirmModal-', 'MobileMoreSheet-']) {
    const chunk = findChunk(prefix);
    const closure = [...computeStaticImportClosure(distAssetsDir, chunk)];
    const incremental = closure.filter((name) => !hubBootClosure.has(name));
    const incBytes = incremental.reduce((sum, name) => sum + gzipSize(name), 0);
    assert.ok(
      incBytes < maxLightweightIncBytes,
      `${prefix} incremental gzip (${(incBytes / 1024).toFixed(1)} KiB) must stay under 50.0 KiB`,
    );
    const forbidden = [
      ...lightweightForbiddenBase,
      ...overlayPatterns.filter((pattern) => !pattern.test(prefix)),
    ];
    assert.deepEqual(
      closure.filter((name) => forbidden.some((pattern) => pattern.test(name))),
      [],
      `${prefix} transitive closure leaked cross-domain chunks`,
    );
  }

  // Remaining lazy overlays must stay independent of offlineBriefingEngine, compare, and sibling overlays.
  for (const prefix of ['ShareReportModal-', 'StaffDetailModal-', 'CommandPaletteModal-']) {
    const chunk = findChunk(prefix);
    const closure = [...computeStaticImportClosure(distAssetsDir, chunk)];
    const forbidden = [
      /^offlineBriefing(?:Engine|Async)-/,
      /^shared-lazy-compare-/,
      ...overlayPatterns.filter((pattern) => !pattern.test(prefix)),
    ];
    assert.deepEqual(
      closure.filter((name) => forbidden.some((pattern) => pattern.test(name))),
      [],
      `${prefix} transitive closure leaked unrelated chunks`,
    );
  }

  // Major lazy tabs must not pull offlineBriefingEngine or unrelated overlay chunks.
  for (const prefix of [
    'TacticalWarRoom-',
    'RecruitmentWorkspace-',
    'SquadAnalyticsTable-',
    'SquadAnalyticsView-',
    'PlayerDetailModal-',
  ]) {
    const chunk = findChunk(prefix);
    const closure = [...computeStaticImportClosure(distAssetsDir, chunk)];
    const forbidden = [/^offlineBriefing(?:Engine|Async)-/, ...overlayPatterns];
    assert.deepEqual(
      closure.filter((name) => forbidden.some((pattern) => pattern.test(name))),
      [],
      `${prefix} transitive closure must exclude offlineBriefingEngine and unrelated overlays`,
    );
  }

  // Decoupled domain utility chunks must not pull offlineBriefingEngine or each other.
  const domainGroups = [
    'shared-lazy-report-export-',
    'shared-lazy-recruitment-engines-',
    'shared-lazy-player-analytics-',
    'shared-lazy-compare-',
  ];
  for (const prefix of domainGroups) {
    const chunk = findChunk(prefix);
    const closure = [...computeStaticImportClosure(distAssetsDir, chunk)];
    const forbidden = [
      /^offlineBriefing(?:Engine|Async)-/,
      ...domainGroups.filter((other) => other !== prefix).map((other) => new RegExp(`^${other}`)),
      ...overlayPatterns,
    ];
    assert.deepEqual(
      closure.filter((name) => forbidden.some((pattern) => pattern.test(name))),
      [],
      `${prefix} transitive closure must stay decoupled from sibling domain groups and overlays`,
    );
  }
});

test('R359: thin root entry splits CommandHubApp, error recovery, MobileClubHome, and rare action runtimes off the initial boot path', () => {
  const appSource = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const mainSource = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8');
  const boundarySource = readFileSync(
    new URL('../components/AppErrorBoundary.tsx', import.meta.url),
    'utf8',
  );
  const lazyBoundarySource = readFileSync(
    new URL('../components/LazyBoundary.tsx', import.meta.url),
    'utf8',
  );
  const mainContentSource = readFileSync(
    new URL('../components/shell/AppMainContent.tsx', import.meta.url),
    'utf8',
  );
  const backupHookSource = readFileSync(
    new URL('../hooks/useBackupTransfer.ts', import.meta.url),
    'utf8',
  );
  const saveImportHookSource = readFileSync(
    new URL('../hooks/useFmSaveImport.ts', import.meta.url),
    'utf8',
  );
  const clearAllHookSource = readFileSync(
    new URL('../hooks/useClearAllData.ts', import.meta.url),
    'utf8',
  );

  // Thin root router + immediate Hub preload when not in share mode
  assert.match(appSource, /const CommandHubApp = lazy\(/);
  assert.match(appSource, /export function preloadCommandHubApp\(/);
  assert.doesNotMatch(appSource, /from '\.\/components\/shell\/AppHeader'/);
  assert.doesNotMatch(appSource, /from '\.\/services\/fmStorage'/);
  assert.match(mainSource, /preloadCommandHubApp\(\)/);
  assert.doesNotMatch(mainSource, /^import\s+\{[^}]*\}\s+from\s+['"]\.\/utils\/errorReport['"]/m);

  // Thin AppErrorBoundary wrapper without heavy recovery/icon dependencies
  assert.match(boundarySource, /import\('\.\/AppErrorBoundaryFallback'\)/);
  assert.doesNotMatch(boundarySource, /from 'lucide-react'/);
  assert.doesNotMatch(boundarySource, /^import\s+(?!type\b).*from '\.\.\/utils\/errorReport'/m);
  assert.doesNotMatch(boundarySource, /from '\.\.\/utils\/errorRedaction'/);
  assert.doesNotMatch(boundarySource, /from '\.\.\/hooks\/clearAllDataRuntime'/);

  // LazyBoundary decoupled from WorkspaceSkeletons; MobileClubHome lazy in AppMainContent
  assert.doesNotMatch(lazyBoundarySource, /from\s+['"]\.\/WorkspaceSkeletons['"]/);
  assert.match(mainContentSource, /const MobileClubHome = createRetryableLazy\(/);

  // Rare action hooks dynamically load their runtime modules
  assert.match(backupHookSource, /import\('\.\/backupTransferRuntime'\)/);
  assert.match(saveImportHookSource, /import\('\.\/fmSaveImportRuntime'\)/);
  assert.match(clearAllHookSource, /import\('\.\/clearAllDataRuntime'\)/);

  const distAssetsDir = path.join(process.cwd(), 'dist', 'assets');
  if (!existsSync(distAssetsDir)) {
    assert.ok(
      !requireDistBundleChecks,
      'dist/assets is required when REQUIRE_DIST_BUNDLE_CHECKS=1',
    );
    return;
  }

  const jsAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  const indexChunk = jsAssets.find((name) => name.startsWith('index-'));
  const hubChunk = jsAssets.find((name) => name.startsWith('CommandHubApp-'));
  const shareChunk = jsAssets.find((name) => name.startsWith('SharedReportView-'));
  assert.ok(indexChunk, 'Expected index-*.js in dist/assets');
  assert.ok(hubChunk, 'Expected CommandHubApp-*.js in dist/assets');
  assert.ok(shareChunk, 'Expected SharedReportView-*.js in dist/assets');

  const gzipSize = (fileName: string): number =>
    zlib.gzipSync(readFileSync(path.join(distAssetsDir, fileName)), { level: 9 }).length;

  const entryClosure = [...computeStaticImportClosure(distAssetsDir, indexChunk)];
  const entryGzip = entryClosure.reduce((sum, name) => sum + gzipSize(name), 0);
  assert.ok(
    entryGzip < 115 * 1024,
    `Thin root entry closure (${(entryGzip / 1024).toFixed(1)} KiB) must stay under 115.0 KiB`,
  );
  const entryForbidden = [
    /^CommandHubApp-/,
    /^hub-shared-core-/,
    /^hub-shared-storage-/,
    /^hub-boot-schemas-/,
    /^lucide-boot-icons-/,
    /^lucide-lazy-icons-/,
    /^MobileClubHome-/,
    /^lazy-error-recovery-/,
    /^lazy-backup-transfer-/,
    /^SharedReportView-/,
    /^shared-lazy-/,
  ];
  assert.deepEqual(
    entryClosure.filter((name) => entryForbidden.some((re) => re.test(name))),
    [],
    'Thin root entry must not statically import Hub shell, storage, icons, or lazy UI chunks',
  );

  const shareClosure = [...computeStaticImportClosure(distAssetsDir, shareChunk)];
  const shareForbidden = [
    /^CommandHubApp-/,
    /^hub-shared-storage-/,
    /^hub-boot-schemas-/,
    /^MobileClubHome-/,
    /^lazy-error-recovery-/,
    /^lazy-backup-transfer-/,
    /^shared-lazy-save-runtime-/,
    /^shared-lazy-save-cache-/,
  ];
  assert.deepEqual(
    shareClosure.filter((name) => shareForbidden.some((re) => re.test(name))),
    [],
    'SharedReportView must not statically import CommandHubApp or Hub storage chunks',
  );

  const hubClosure = [...computeStaticImportClosure(distAssetsDir, hubChunk)];
  const hubForbidden = [
    /^MobileClubHome-/,
    /^SharedReportView-/,
    /^lucide-lazy-icons-/,
    /^lazy-error-recovery-/,
    /^lazy-backup-transfer-/,
    /^fmSaveImportRuntime-/,
    /^shared-lazy-store-schemas-/,
    /^shared-lazy-save-runtime-/,
    /^shared-lazy-save-cache-/,
    /^shared-lazy-ui-/,
  ];
  assert.deepEqual(
    hubClosure.filter((name) => hubForbidden.some((re) => re.test(name))),
    [],
    'CommandHubApp boot closure must exclude MobileClubHome, error recovery, and rare action runtimes',
  );

  const mobileClubHomeChunk = jsAssets.find((name) => name.startsWith('MobileClubHome-'));
  assert.ok(mobileClubHomeChunk, 'Expected MobileClubHome lazy chunk in dist/assets');
  const mobileClubHomeClosure = [...computeStaticImportClosure(distAssetsDir, mobileClubHomeChunk)];
  assert.deepEqual(
    mobileClubHomeClosure.filter((name) => /^shared-lazy-ui-/.test(name)),
    [],
    'R823: MobileClubHome static import closure must exclude shared-lazy-ui and shared-lazy-ui-primitives',
  );
});

test('R360: AutoSyncWorkspace cold-start closure excludes save runtime, core-utils, tactics, squad, and finances chunks', () => {
  const workspaceSource = readFileSync(
    new URL('../components/AutoSyncWorkspace.tsx', import.meta.url),
    'utf8',
  );
  const ingestSource = readFileSync(
    new URL('../hooks/useFmFileIngest.ts', import.meta.url),
    'utf8',
  );
  const dispatchSource = readFileSync(
    new URL('../hooks/useAnalystDispatch.ts', import.meta.url),
    'utf8',
  );
  const playbookMetaSource = readFileSync(
    new URL('./personalPlaybookMeta.ts', import.meta.url),
    'utf8',
  );
  const financesPanelSource = readFileSync(
    new URL('../components/analyst/HubFinancesPanel.tsx', import.meta.url),
    'utf8',
  );

  // Source-level seam guards
  assert.match(ingestSource, /from '\.\.\/utils\/saveCachePredicates'/);
  assert.doesNotMatch(
    ingestSource,
    /^import\s+\{[^}]*\}\s+from\s+['"]\.\.\/services\/saveCache['"]/m,
  );
  assert.match(workspaceSource, /from '\.\.\/utils\/personalPlaybookMeta'/);
  assert.doesNotMatch(
    workspaceSource,
    /^import\s+\{[^}]*\}\s+from\s+['"]\.\.\/utils\/personalPlaybook['"]/m,
  );
  assert.doesNotMatch(workspaceSource, /from '\.\.\/utils\/clubFinances'/);
  assert.doesNotMatch(workspaceSource, /from '\.\.\/utils\/nextMatchBriefing'/);
  assert.match(dispatchSource, /from '\.\.\/utils\/personalPlaybookMeta'/);
  assert.doesNotMatch(
    dispatchSource,
    /^import\s+\{[^}]*\}\s+from\s+['"]\.\.\/utils\/personalPlaybook['"]/m,
  );
  assert.doesNotMatch(
    dispatchSource,
    /^import\s+\{[^}]*parseAnalystChatResponse[^}]*\}\s+from\s+['"]\.\.\/utils\/analystResponse['"]/m,
  );
  assert.doesNotMatch(playbookMetaSource, /from\s+['"][^'"]*matchAndTacticsData['"]/);
  assert.match(financesPanelSource, /buildFinancesPanelFromSave\(/);

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const jsAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  const autoSyncChunk = jsAssets.find((name) => name.startsWith('AutoSyncWorkspace-'));
  assert.ok(autoSyncChunk, 'Expected AutoSyncWorkspace-*.js inside dist/assets');

  const closure = [...computeStaticImportClosure(distAssetsDir, autoSyncChunk)];
  const forbidden = [
    /^shared-lazy-save-runtime-/,
    /^shared-lazy-core-utils-/,
    /^shared-lazy-staff-/,
    /^shared-lazy-finances-/,
    /^shared-lazy-wage-projections-/,
    /^postDealBudgetLedger-/,
    /^fmSaveHydrator-/,
    /^squadViewHelpers-/,
    /^shared-lazy-tactics-binary-/,
    /^shared-lazy-tactics-solver-/,
    /^saveDataQuality-/,
    /^fm27-roles-data-/,
  ];
  const violations = closure.filter((name) => forbidden.some((re) => re.test(name)));
  assert.deepEqual(
    violations,
    [],
    `AutoSyncWorkspace cold-start closure leaked heavy lazy chunks: ${violations.join(', ')}`,
  );

  const gzipSize = (fileName: string): number =>
    zlib.gzipSync(readFileSync(path.join(distAssetsDir, fileName)), { level: 9 }).length;
  const totalGzip = closure.reduce((sum, name) => sum + gzipSize(name), 0);
  assert.ok(
    totalGzip <= 236 * 1024,
    `AutoSyncWorkspace closure (${(totalGzip / 1024).toFixed(1)} KiB) must stay at or under 236.0 KiB gzip`,
  );
  assert.ok(
    closure.length <= 17,
    `AutoSyncWorkspace closure (${closure.length} chunks) must stay at or under 17 chunks`,
  );
});

test('R536: compact-shell and desktop-shell custom variants use block @slot syntax and emit both media branches in dist/assets/*.css', () => {
  const indexCss = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
  const viteConfigSource = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');

  assert.match(
    indexCss,
    /@custom-variant\s+compact-shell\s*\{\s*@media\s*\(max-width:\s*1023px\)\s*\{\s*@slot;\s*\}\s*@media\s*\(pointer:\s*coarse\)\s+and\s+\(max-height:\s*500px\)\s*\{\s*@slot;\s*\}\s*\}/,
    'compact-shell must use Tailwind CSS v4 block syntax with separate @media blocks and @slot directives',
  );
  assert.match(
    indexCss,
    /@custom-variant\s+desktop-shell\s*\{\s*@media\s*\(min-width:\s*1024px\)\s+and\s+\(min-height:\s*501px\)\s*\{\s*@slot;\s*\}\s*@media\s*\(min-width:\s*1024px\)\s+and\s+\(pointer:\s*fine\)\s*\{\s*@slot;\s*\}\s*\}/,
    'desktop-shell must use Tailwind CSS v4 block syntax with separate @media blocks and @slot directives',
  );
  assert.match(
    indexCss,
    /@custom-variant\s+short-viewport\s+\(@media\s*\(max-height:\s*500px\)\);/,
    'short-viewport must remain unchanged',
  );
  assert.match(
    viteConfigSource,
    /Invalid dangling combinator in selector/,
    'vite.config.ts must guard production builds against LightningCSS dangling combinator warnings',
  );

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const cssAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.css'));
  assert.ok(cssAssets.length > 0, 'Expected at least one compiled .css stylesheet in dist/assets');

  const compiledCss = cssAssets
    .map((name) => readFileSync(path.join(distAssetsDir, name), 'utf8'))
    .join('\n');

  const desktopHeightMatches = [
    ...compiledCss.matchAll(
      /@media[^{]*(?:min-width:\s*1024px|width\s*>=\s*1024px)[^{]*(?:min-height:\s*501px|height\s*>=\s*501px)[^{]*\{[^}]*\.desktop-shell\\:/g,
    ),
  ];
  const desktopFineMatches = [
    ...compiledCss.matchAll(
      /@media[^{]*(?:min-width:\s*1024px|width\s*>=\s*1024px)[^{]*pointer:\s*fine[^{]*\{[^}]*\.desktop-shell\\:/g,
    ),
  ];
  const compactWidthMatches = [
    ...compiledCss.matchAll(
      /@media[^{]*(?:max-width:\s*1023px|width\s*<=\s*1023px)[^{]*\{[^}]*\.compact-shell\\:/g,
    ),
  ];
  const compactCoarseMatches = [
    ...compiledCss.matchAll(
      /@media[^{]*pointer:\s*coarse[^{]*(?:max-height:\s*500px|height\s*<=\s*500px)[^{]*\{[^}]*\.compact-shell\\:/g,
    ),
  ];

  assert.ok(
    desktopHeightMatches.length > 0,
    'Compiled CSS must emit min-width:1024px + min-height:501px rules for desktop-shell utilities',
  );
  assert.ok(
    desktopFineMatches.length > 0,
    'Compiled CSS must emit min-width:1024px + pointer:fine rules for desktop-shell utilities',
  );
  assert.equal(
    desktopFineMatches.length,
    desktopHeightMatches.length,
    `Expected equal desktop-shell branch counts (height=${desktopHeightMatches.length}, fine=${desktopFineMatches.length})`,
  );

  assert.ok(
    compactWidthMatches.length > 0,
    'Compiled CSS must emit max-width:1023px rules for compact-shell utilities',
  );
  assert.ok(
    compactCoarseMatches.length > 0,
    'Compiled CSS must emit pointer:coarse + max-height:500px rules for compact-shell utilities',
  );
  assert.equal(
    compactCoarseMatches.length,
    compactWidthMatches.length,
    `Expected equal compact-shell branch counts (width=${compactWidthMatches.length}, coarse=${compactCoarseMatches.length})`,
  );
});

test('R543: SetPiecesAndTraining lazy-loads FMF codec and audit drawer, and tactics/shell/workspace chunks stay decoupled', () => {
  const setPiecesSource = readFileSync(
    new URL('../components/SetPiecesAndTraining.tsx', import.meta.url),
    'utf8',
  );
  const squadListSource = readFileSync(
    new URL('../components/squad/SquadListView.tsx', import.meta.url),
    'utf8',
  );
  const coverSheetSource = readFileSync(
    new URL('../components/pitch/PitchPositionCoverSheet.tsx', import.meta.url),
    'utf8',
  );
  const saveReaderSource = readFileSync(
    new URL('../services/fmSaveReader.ts', import.meta.url),
    'utf8',
  );

  // Part 1: SetPiecesAndTraining keeps FMF codec and audit drawer off initial module load
  assert.doesNotMatch(
    setPiecesSource,
    /^import\s+(?!type\b)[^;]*from\s+['"]\.\.\/utils\/fmfSetPieceExporter['"]/m,
    'SetPiecesAndTraining.tsx must not statically import runtime exports from fmfSetPieceExporter',
  );
  assert.doesNotMatch(
    setPiecesSource,
    /^import\s+(?!type\b)[^;]*from\s+['"]\.\/SetPieceImportAuditDrawer['"]/m,
    'SetPiecesAndTraining.tsx must not statically import SetPieceImportAuditDrawer',
  );
  assert.match(setPiecesSource, /const SetPieceImportAuditDrawer = createRetryableLazy\(/);
  assert.match(setPiecesSource, /import\('\.\.\/utils\/fmfSetPieceExporter'\)/);

  // Part 3: Click-only actions and leaf error copy stay decoupled
  assert.doesNotMatch(
    squadListSource,
    /^import\s+[^;]*from\s+['"]\.\.\/\.\.\/utils\/report(?:Export|Delivery)['"]/m,
    'SquadListView.tsx must dynamically import CSV export helpers on click',
  );
  assert.match(squadListSource, /import\('\.\.\/\.\.\/utils\/reportExport'\)/);
  assert.match(squadListSource, /import\('\.\.\/\.\.\/utils\/reportDelivery'\)/);
  assert.doesNotMatch(
    coverSheetSource,
    /^import\s+[^;]*from\s+['"]\.\.\/mobile\/QuickCompareSheet['"]/m,
    'PitchPositionCoverSheet.tsx must lazy-load QuickCompareSheet',
  );
  assert.match(coverSheetSource, /const QuickCompareSheet = createRetryableLazy\(/);
  assert.doesNotMatch(
    saveReaderSource,
    /from\s+['"]\.\.\/utils\/playerCopyCatalog['"]/,
    'fmSaveReader.ts must import save error copy from saveImportErrorCopy instead of playerCopyCatalog',
  );

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const assetJsNames = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  const readStaticDeps = (chunkName: string): string[] => {
    const code = readFileSync(path.join(distAssetsDir, chunkName), 'utf8');
    return [
      ...new Set([
        ...[...code.matchAll(/from\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
        ...[...code.matchAll(/import\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
      ]),
    ];
  };

  const tacticsSubtabs = assetJsNames.find((name) => name.startsWith('lazy-tactics-subtabs-'));
  const setPiecesChunk = assetJsNames.find((name) => name.startsWith('lazy-tactics-set-pieces-'));
  const fmfCodecChunk = assetJsNames.find((name) => name.startsWith('lazy-fmf-set-piece-codec-'));
  const auditDrawerChunk = assetJsNames.find((name) =>
    name.startsWith('SetPieceImportAuditDrawer-'),
  );
  assert.ok(tacticsSubtabs, 'Expected lazy-tactics-subtabs-*.js in dist/assets');
  assert.ok(setPiecesChunk, 'Expected lazy-tactics-set-pieces-*.js in dist/assets');
  assert.ok(fmfCodecChunk, 'Expected lazy-fmf-set-piece-codec-*.js in dist/assets');
  assert.ok(auditDrawerChunk, 'Expected SetPieceImportAuditDrawer-*.js in dist/assets');

  const tacticsSubtabsCode = readFileSync(path.join(distAssetsDir, tacticsSubtabs), 'utf8');
  assert.doesNotMatch(
    tacticsSubtabsCode,
    /fzstd|serializeSetPieceRoutineFmf|parseFmfV8Archive/,
    'lazy-tactics-subtabs must not bundle fzstd or FMF codec',
  );
  const tacticsSubtabsDeps = readStaticDeps(tacticsSubtabs);
  assert.equal(
    tacticsSubtabsDeps.some((dep) =>
      /^(?:lazy-tactics-set-pieces-|lazy-fmf-set-piece-codec-|SetPieceImportAuditDrawer-)/.test(
        dep,
      ),
    ),
    false,
    `lazy-tactics-subtabs must not statically import set-piece UI, codec, or audit drawer: ${tacticsSubtabsDeps.join(', ')}`,
  );

  const setPiecesDeps = readStaticDeps(setPiecesChunk);
  assert.equal(
    setPiecesDeps.some((dep) =>
      /^(?:lazy-fmf-set-piece-codec-|SetPieceImportAuditDrawer-)/.test(dep),
    ),
    false,
    `lazy-tactics-set-pieces must not statically import FMF codec or audit drawer: ${setPiecesDeps.join(', ')}`,
  );

  for (const overlayPrefix of ['DemoModeBanner-', 'PwaStatusBanners-', 'HubAccessModal-']) {
    const overlayChunk = assetJsNames.find((name) => name.startsWith(overlayPrefix));
    assert.ok(overlayChunk, `Expected standalone lazy chunk ${overlayPrefix}*.js in dist/assets`);
    const deps = readStaticDeps(overlayChunk);
    assert.equal(
      deps.some((dep) => dep.startsWith('lazy-hub-cards-')),
      false,
      `${overlayChunk} must not statically import lazy-hub-cards: ${deps.join(', ')}`,
    );
  }

  for (const hubCardPrefix of [
    'SaveCompatibilityPanel-',
    'DataQualityPanel-',
    'FmUploadProgressCard-',
    'LeagueReportPanel-',
  ]) {
    const hubCardChunk = assetJsNames.find((name) => name.startsWith(hubCardPrefix));
    assert.ok(hubCardChunk, `Expected standalone lazy chunk ${hubCardPrefix}*.js in dist/assets`);
    const deps = readStaticDeps(hubCardChunk);
    assert.equal(
      deps.some((dep) =>
        /^(?:shared-lazy-save-runtime-|shared-lazy-chronicle-export-|lazy-hub-cards-)/.test(dep),
      ),
      false,
      `${hubCardChunk} must stay decoupled from heavy Hub card runtime chunks: ${deps.join(', ')}`,
    );
  }

  for (const panelPrefix of ['HubFinancesPanel-', 'StaffDirectory-', 'KnowledgeBasePanel-']) {
    const panelChunk = assetJsNames.find((name) => name.startsWith(panelPrefix));
    assert.ok(panelChunk, `Expected standalone lazy chunk ${panelPrefix}*.js in dist/assets`);
    const deps = readStaticDeps(panelChunk);
    assert.equal(
      deps.some((dep) => /^(?:squadViewHelpers-|bestXiSolver-)/.test(dep)),
      false,
      `${panelChunk} must not statically import squadViewHelpers or bestXiSolver: ${deps.join(', ')}`,
    );
  }

  for (const lightOverlayPrefix of ['MobileMoreSheet-', 'PwaStatusBanners-']) {
    const lightOverlayChunk = assetJsNames.find((name) => name.startsWith(lightOverlayPrefix));
    assert.ok(
      lightOverlayChunk,
      `Expected standalone lazy chunk ${lightOverlayPrefix}*.js in dist/assets`,
    );
    const deps = readStaticDeps(lightOverlayChunk);
    assert.equal(
      deps.some((dep) => /^shared-lazy-ui-(?!primitives-)/.test(dep)),
      false,
      `${lightOverlayChunk} must not statically import shared-lazy-ui: ${deps.join(', ')}`,
    );
  }
});

test('R750: InteractivePitchBuilder lazy-loads tactics drawers, pitchLensHelpers drops recruitmentHelpers, and transfers/LeagueReport chunks stay decoupled', () => {
  const pitchBuilderSource = readFileSync(
    new URL('../components/InteractivePitchBuilder.tsx', import.meta.url),
    'utf8',
  );
  const pitchLensSource = readFileSync(new URL('./pitchLensHelpers.ts', import.meta.url), 'utf8');

  assert.doesNotMatch(
    pitchBuilderSource,
    /^import\s+[^;]*from\s+['"]\.\/pitch\/(?:FormationFitRetrainingDrawer|PitchPositionCoverSheet)['"]/m,
    'InteractivePitchBuilder.tsx must lazy-load FormationFitRetrainingDrawer and PitchPositionCoverSheet',
  );
  assert.doesNotMatch(
    pitchBuilderSource,
    /^import\s+(?!type\b)[^;]*from\s+['"]\.\.\/utils\/formationRanker['"]/m,
    'InteractivePitchBuilder.tsx must not statically import formationRanker',
  );
  assert.doesNotMatch(
    pitchBuilderSource,
    /\bfindShortlistCoverTargets\b/,
    'InteractivePitchBuilder.tsx must not import or call findShortlistCoverTargets directly',
  );
  assert.match(pitchBuilderSource, /const PitchPositionCoverSheet = createRetryableLazy\(/);
  assert.match(pitchBuilderSource, /const FormationFitRetrainingDrawer = createRetryableLazy\(/);

  assert.doesNotMatch(
    pitchLensSource,
    /from\s+['"]\.\/recruitmentHelpers['"]/,
    'pitchLensHelpers.ts must not statically import recruitmentHelpers',
  );
  assert.doesNotMatch(
    pitchLensSource,
    /\bfindShortlistCoverTargets\b/,
    'pitchLensHelpers.ts must not define or re-export findShortlistCoverTargets',
  );

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const assetJsNames = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  const readStaticDeps = (chunkName: string): string[] => {
    const code = readFileSync(path.join(distAssetsDir, chunkName), 'utf8');
    return [
      ...new Set([
        ...[...code.matchAll(/from\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
        ...[...code.matchAll(/import\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
      ]),
    ];
  };

  assert.equal(
    assetJsNames.some((name) => name.startsWith('lazy-transfers-subtabs-')),
    false,
    'Retired lazy-transfers-subtabs chunk must not be emitted',
  );

  for (const prefix of [
    'lazy-transfers-shortlist-',
    'lazy-transfers-overlays-',
    'RivalSquadDrawer-',
    'lazy-tactics-drawers-',
  ]) {
    assert.ok(
      assetJsNames.some((name) => name.startsWith(prefix)),
      `Expected standalone lazy chunk ${prefix}*.js in dist/assets`,
    );
  }

  const overlaysChunk = assetJsNames.find((name) => name.startsWith('lazy-transfers-overlays-'))!;
  assert.equal(
    readStaticDeps(overlaysChunk).some((dep) => dep.startsWith('lazy-transfers-shortlist-')),
    false,
    `${overlaysChunk} must not statically import lazy-transfers-shortlist`,
  );

  const leagueReportChunk = assetJsNames.find((name) => name.startsWith('LeagueReportPanel-'))!;
  assert.equal(
    readStaticDeps(leagueReportChunk).some((dep) => dep.startsWith('RivalSquadDrawer-')),
    false,
    `${leagueReportChunk} must not statically import RivalSquadDrawer`,
  );

  const tacticsChunk = assetJsNames.find((name) => name.startsWith('TacticalWarRoom-'))!;
  const tacticsDeps = readStaticDeps(tacticsChunk);
  assert.equal(
    tacticsDeps.some((dep) =>
      /^(?:recruitmentHelpers-|shared-lazy-squad-controls-|lazy-tactics-drawers-)/.test(dep),
    ),
    false,
    `${tacticsChunk} must not statically import recruitmentHelpers, shared-lazy-squad-controls, or lazy-tactics-drawers: ${tacticsDeps.join(', ')}`,
  );
});

test('R788: analystMarkdown, lucide-boot-icons, and split staff/finance/wage-projection chunks stay decoupled', () => {
  const projectedWageRoomSource = readFileSync(
    new URL('./projectedWageRoom.ts', import.meta.url),
    'utf8',
  );
  const financeScenariosSource = readFileSync(
    new URL('./financeScenarios.ts', import.meta.url),
    'utf8',
  );
  const saveJourneySource = readFileSync(
    new URL('./saveJourneyReport.ts', import.meta.url),
    'utf8',
  );
  const clubFinancesSource = readFileSync(new URL('./clubFinances.ts', import.meta.url), 'utf8');

  assert.match(projectedWageRoomSource, /from '\.\/moneyFormat'/);
  assert.doesNotMatch(projectedWageRoomSource, /from '\.\/clubFinances'/);
  assert.match(financeScenariosSource, /from '\.\/moneyFormat'/);
  assert.doesNotMatch(financeScenariosSource, /from '\.\/clubFinances'/);
  assert.match(saveJourneySource, /from '\.\/squadWageSubtotal'/);
  assert.doesNotMatch(saveJourneySource, /from '\.\/clubFinances'/);
  assert.match(clubFinancesSource, /from '\.\/staffContractHelpers'/);
  assert.doesNotMatch(clubFinancesSource, /from '\.\/staffRatings'/);

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const assetJsNames = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  assert.equal(
    assetJsNames.some((name) => name.startsWith('shared-lazy-finances-staff-')),
    false,
    'Retired shared-lazy-finances-staff chunk must not be emitted',
  );

  for (const prefix of [
    'lucide-boot-icons-',
    'lucide-lazy-icons-',
    'shared-lazy-staff-',
    'shared-lazy-finances-',
    'shared-lazy-wage-projections-',
  ]) {
    assert.ok(
      assetJsNames.some((name) => name.startsWith(prefix)),
      `Expected standalone chunk ${prefix}*.js in dist/assets`,
    );
  }

  const analystPanelsChunk = assetJsNames.find((name) => name.startsWith('lazy-analyst-panels-'))!;
  const analystPanelsClosure = [...computeStaticImportClosure(distAssetsDir, analystPanelsChunk)];
  assert.equal(
    analystPanelsClosure.some((name) => name.startsWith('shared-lazy-analyst-context-')),
    false,
    `lazy-analyst-panels must not import shared-lazy-analyst-context: ${analystPanelsClosure.join(', ')}`,
  );

  const staffDirChunk = assetJsNames.find((name) => name.startsWith('StaffDirectory-'))!;
  const staffDirClosure = [...computeStaticImportClosure(distAssetsDir, staffDirChunk)];
  assert.equal(
    staffDirClosure.some((name) =>
      /^(?:shared-lazy-core-utils-|fm27-roles-data-|shared-lazy-finances-|shared-lazy-wage-projections-|postDealBudgetLedger-)/.test(
        name,
      ),
    ),
    false,
    `StaffDirectory must stay decoupled from core-utils, roles, and finances: ${staffDirClosure.join(', ')}`,
  );

  for (const prefix of ['shared-lazy-save-cache-', 'shared-lazy-chronicle-export-']) {
    const chunk = assetJsNames.find((name) => name.startsWith(prefix))!;
    const closure = [...computeStaticImportClosure(distAssetsDir, chunk)];
    assert.equal(
      closure.some((name) =>
        /^(?:shared-lazy-staff-|shared-lazy-finances-|shared-lazy-wage-projections-|postDealBudgetLedger-|shared-lazy-store-schemas-)/.test(
          name,
        ),
      ),
      false,
      `${prefix} must stay decoupled from staff, finances, ledger, and store schemas: ${closure.join(', ')}`,
    );
  }

  const leagueReportChunk = assetJsNames.find((name) => name.startsWith('LeagueReportPanel-'))!;
  const leagueReportClosure = [...computeStaticImportClosure(distAssetsDir, leagueReportChunk)];
  assert.equal(
    leagueReportClosure.some((name) =>
      /^(?:shared-lazy-finances-|shared-lazy-staff-|postDealBudgetLedger-)/.test(name),
    ),
    false,
    `LeagueReportPanel must stay decoupled from clubFinances, postDealBudgetLedger, and staffRatings: ${leagueReportClosure.join(', ')}`,
  );
});

test('R789: KnowledgeBasePanel tabs, TransferDecisionsView queues, and Journey panels/exports stay lazy and decoupled', () => {
  const kbPanelSource = readFileSync(
    new URL('../components/KnowledgeBasePanel.tsx', import.meta.url),
    'utf8',
  );
  const kbDataSource = readFileSync(
    new URL('../data/fm27KnowledgeBase.ts', import.meta.url),
    'utf8',
  );
  const transferDecisionsSource = readFileSync(
    new URL('../components/recruitment/TransferDecisionsView.tsx', import.meta.url),
    'utf8',
  );
  const recapSource = readFileSync(
    new URL('../components/SeasonRecapAwardsCard.tsx', import.meta.url),
    'utf8',
  );
  const chronicleSource = readFileSync(
    new URL('../components/SaveChroniclePanel.tsx', import.meta.url),
    'utf8',
  );

  // 1. KnowledgeBasePanel lazy-loads Roles & Playbook tabs and fm27KnowledgeBase imports metaScoreMetadata
  assert.match(kbPanelSource, /createRetryableLazy\(/);
  assert.match(kbPanelSource, /import\(['"]\.\/knowledge-base\/KnowledgeBaseRolesTab['"]\)/);
  assert.match(kbPanelSource, /import\(['"]\.\/knowledge-base\/KnowledgeBasePlaybookTab['"]\)/);
  assert.doesNotMatch(kbPanelSource, /from '\.\/playbook\/PersonalPlaybookManager'/);
  assert.match(kbDataSource, /from '\.\.\/utils\/metaScoreMetadata'/);
  assert.doesNotMatch(kbDataSource, /from '\.\.\/utils\/metaScoreEngine'/);

  // 2. TransferDecisionsView lazy-loads collapsed decision accordions while keeping WindowTransferPlannerPanel sync
  assert.match(transferDecisionsSource, /from '\.\/WindowTransferPlannerPanel'/);
  assert.match(transferDecisionsSource, /import\(['"]\.\/ContractExpiryCentre['"]\)/);
  assert.match(transferDecisionsSource, /import\(['"]\.\/ContractHorizonView['"]\)/);
  assert.match(transferDecisionsSource, /import\(['"]\.\/LoanStrategyView['"]\)/);
  assert.match(transferDecisionsSource, /import\(['"]\.\/PositionalDepthView['"]\)/);

  // 3. Journey panels dynamic-import report/chronicle exports and lazy-load BestXiPitchCard
  for (const [label, src] of [
    ['SeasonRecapAwardsCard', recapSource],
    ['SaveChroniclePanel', chronicleSource],
  ] as const) {
    assert.doesNotMatch(
      src,
      /^import\s+[\s\S]*?\s+from\s+['"]\.\.\/utils\/(?:reportDelivery|chronicleExport)['"]/m,
      `${label} must dynamic-import reportDelivery and chronicleExport inside click handlers`,
    );
    assert.doesNotMatch(
      src,
      /^import\s+\{[^}]*\bBestXiPitchCard\b[^}]*\}\s+from\s+['"]\.\/BestXiPitchCard['"]/m,
      `${label} must lazy-load BestXiPitchCard`,
    );
    assert.match(src, /import\(['"]\.\/BestXiPitchCard['"]\)/);
  }

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const assetJsNames = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  assert.equal(
    assetJsNames.some((name) => name.startsWith('lazy-hub-journey-')),
    false,
    'Monolithic lazy-hub-journey chunk must stay split into per-panel chunks',
  );

  for (const prefix of [
    'shared-lazy-guidance-',
    'shared-lazy-analyst-grounding-',
    'lazy-knowledge-base-tabs-',
    'lazy-transfer-decision-queues-',
    'SeasonRecapAwardsCard-',
    'SaveChroniclePanel-',
    'SaveSnapshotDiffPanel-',
  ]) {
    assert.ok(
      assetJsNames.some((name) => name.startsWith(prefix)),
      `Expected standalone chunk ${prefix}*.js in dist/assets`,
    );
  }

  const kbChunk = assetJsNames.find((name) => name.startsWith('KnowledgeBasePanel-'))!;
  const kbClosure = [...computeStaticImportClosure(distAssetsDir, kbChunk)];
  assert.equal(
    kbClosure.some((name) =>
      /^(?:shared-lazy-core-utils-|shared-lazy-store-schemas-|shared-lazy-playbook-|lazy-knowledge-base-tabs-)/.test(
        name,
      ),
    ),
    false,
    `KnowledgeBasePanel must stay decoupled from core-utils, store-schemas, playbook, and lazy tabs: ${kbClosure.join(', ')}`,
  );

  for (const prefix of [
    'RecruitmentWorkspace-',
    'lazy-transfers-shortlist-',
    'lazy-transfers-overlays-',
  ]) {
    const chunk = assetJsNames.find((name) => name.startsWith(prefix))!;
    const closure = [...computeStaticImportClosure(distAssetsDir, chunk)];
    assert.equal(
      closure.some((name) =>
        /^(?:shared-lazy-knowledge-base-|shared-lazy-analyst-grounding-)/.test(name),
      ),
      false,
      `${prefix} must stay decoupled from knowledge-base and analyst-grounding: ${closure.join(', ')}`,
    );
  }

  for (const prefix of [
    'SeasonRecapAwardsCard-',
    'SaveChroniclePanel-',
    'SaveSnapshotDiffPanel-',
  ]) {
    const chunk = assetJsNames.find((name) => name.startsWith(prefix))!;
    const closure = [...computeStaticImportClosure(distAssetsDir, chunk)];
    assert.equal(
      closure.some((name) =>
        /^(?:shared-lazy-report-export-|shared-lazy-chronicle-export-)/.test(name),
      ),
      false,
      `${prefix} must stay decoupled from report-export and chronicle-export: ${closure.join(', ')}`,
    );
  }
});

function expandRegexPathBranches(pattern: string): string[] {
  const splitTopLevel = (expr: string): string[] => {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < expr.length; i += 1) {
      const ch = expr[i];
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      else if (ch === '|' && depth === 0) {
        parts.push(expr.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(expr.slice(start));
    return parts;
  };

  const expand = (expr: string): string[] => {
    const openIdx = expr.indexOf('(?:');
    if (openIdx === -1) return [expr];
    let depth = 0;
    let closeIdx = -1;
    for (let i = openIdx; i < expr.length; i += 1) {
      const ch = expr[i];
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx === -1) return [expr];
    const prefix = expr.slice(0, openIdx);
    const inner = expr.slice(openIdx + 3, closeIdx);
    const suffix = expr.slice(closeIdx + 1);
    const branches = splitTopLevel(inner);
    const results: string[] = [];
    for (const branch of branches) {
      for (const expandedBranch of expand(branch)) {
        for (const expandedSuffix of expand(suffix)) {
          results.push(prefix + expandedBranch + expandedSuffix);
        }
      }
    }
    return results;
  };

  return expand(pattern.replace(/\[\\\\\/\]/g, '/').replace(/\\\./g, '.'));
}

test('vite.config.ts manual chunk paths exist on disk and docs/performance-budgets.md matches performanceBudget.ts', async () => {
  const repoRoot = process.cwd();
  const viteSrc = readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8');
  const docsSrc = readFileSync(path.join(repoRoot, 'docs', 'performance-budgets.md'), 'utf8');
  const { PERFORMANCE_BUDGETS } = await import('./performanceBudget.ts');

  assert.doesNotMatch(
    viteSrc,
    /sampleClubFixture-\*\.js/,
    'vite.config.ts must not retain obsolete assets/sampleClubFixture-*.js globIgnore',
  );

  const groupsMatch = viteSrc.match(/groups:\s*\[([\s\S]*?)\n\s*\],\s*\n\s*\},\s*\n\s*\},/);
  assert.ok(groupsMatch, 'Expected codeSplitting.groups block in vite.config.ts');

  const srcRegexMatches = [...groupsMatch[1].matchAll(/\/\[\\\\\/\]src\[\\\\\/\]([^\n]+?)\$\//g)];
  assert.ok(
    srcRegexMatches.length > 0,
    'Expected explicit src/ manual chunk patterns in vite.config.ts',
  );

  const missingPaths: string[] = [];
  for (const match of srcRegexMatches) {
    const expanded = expandRegexPathBranches(match[1]);
    for (const relPath of expanded) {
      const fullPath = path.join(repoRoot, 'src', relPath);
      if (!existsSync(fullPath)) {
        missingPaths.push(`src/${relPath}`);
      }
    }
  }
  assert.deepEqual(
    missingPaths,
    [],
    `vite.config.ts manual chunk rules reference nonexistent files: ${missingPaths.join(', ')}`,
  );

  const formatBudget = (value: number, unit: 'bytes' | 'count'): string => {
    if (unit === 'count') return `${value}`;
    if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
    return `${(value / 1024).toFixed(1)} KiB`;
  };

  const expectedDocRows: ReadonlyArray<readonly [string, number, 'bytes' | 'count']> = [
    ['Total `dist/` size', PERFORMANCE_BUDGETS.bundle.totalDistBytes, 'bytes'],
    ['App JavaScript, all chunks, gzip', PERFORMANCE_BUDGETS.bundle.totalJsGzipBytes, 'bytes'],
    ['Initial JavaScript, gzip', PERFORMANCE_BUDGETS.bundle.entryJsGzipBytes, 'bytes'],
    ['Initial CSS, gzip', PERFORMANCE_BUDGETS.bundle.initialCssGzipBytes, 'bytes'],
    ['Initial shell transfer, gzip', PERFORMANCE_BUDGETS.bundle.initialShellGzipBytes, 'bytes'],
    [
      'Largest lazy JavaScript chunk, gzip',
      PERFORMANCE_BUDGETS.bundle.largestAsyncJsGzipBytes,
      'bytes',
    ],
    ['Font files', PERFORMANCE_BUDGETS.bundle.fontBytes, 'bytes'],
    ['Service-worker precache entries', PERFORMANCE_BUDGETS.bundle.precacheEntries, 'count'],
  ];

  const docRows = new Map<string, string>();
  for (const line of docsSrc.split('\n')) {
    const rowMatch = line.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/);
    if (rowMatch) {
      docRows.set(rowMatch[1].trim(), rowMatch[2].trim());
    }
  }

  for (const [label, limit, unit] of expectedDocRows) {
    const expectedText = formatBudget(limit, unit);
    assert.equal(
      docRows.get(label),
      expectedText,
      `docs/performance-budgets.md row "${label}" must match performanceBudget.ts (${expectedText})`,
    );
  }
});

test('R938: pure leaf helpers decouple sibling view chunks and split tactics engines/pitch builder with zero TacticalWarRoom reverse importers', () => {
  const standingsZoneSource = readFileSync(new URL('./standingsZone.ts', import.meta.url), 'utf8');
  const contractDecisionSource = readFileSync(
    new URL('./contractDecision.ts', import.meta.url),
    'utf8',
  );
  const chronicleScopeSource = readFileSync(
    new URL('./chronicleScope.ts', import.meta.url),
    'utf8',
  );
  const seasonTurningPointsSource = readFileSync(
    new URL('./seasonTurningPoints.ts', import.meta.url),
    'utf8',
  );
  const contractExpiryComponentSource = readFileSync(
    new URL('../components/recruitment/ContractExpiryCentre.tsx', import.meta.url),
    'utf8',
  );

  // Pure leaf modules stay free of React UI, IndexedDB, and raw CA/PA dependencies.
  for (const [name, src] of [
    ['standingsZone.ts', standingsZoneSource],
    ['contractDecision.ts', contractDecisionSource],
    ['chronicleScope.ts', chronicleScopeSource],
  ] as const) {
    assert.doesNotMatch(
      src,
      /^import\s+.*from\s+['"][^'"]*(?:react|saveCache|idb|IndexedDB)/m,
      `${name} must stay free of React UI and IndexedDB imports`,
    );
    assert.doesNotMatch(
      src,
      /\b(?:indexedDB|localStorage|sessionStorage)\b/,
      `${name} must stay free of browser storage access`,
    );
  }

  assert.match(seasonTurningPointsSource, /from '\.\/standingsZone'/);
  assert.doesNotMatch(seasonTurningPointsSource, /from '\.\/divisionComparison'/);
  assert.match(contractExpiryComponentSource, /from '\.\.\/\.\.\/utils\/contractDecision'/);
  assert.doesNotMatch(
    contractExpiryComponentSource,
    /import\s+\{[^}]*isContractDecisionAllowed[^}]*\}\s+from\s+['"]\.\.\/\.\.\/utils\/contractExpiryCentre['"]/,
  );

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const assetJsNames = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  const staticAdj = new Map<string, string[]>();
  for (const name of assetJsNames) {
    const code = readFileSync(path.join(distAssetsDir, name), 'utf8');
    const deps = [
      ...[...code.matchAll(/from\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
      ...[...code.matchAll(/import\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
    ];
    staticAdj.set(name, [...new Set(deps)]);
  }
  const getClosure = (start: string): string[] => {
    const visited = new Set<string>();
    const stack = [start];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const next of staticAdj.get(current) ?? []) {
        if (!visited.has(next)) stack.push(next);
      }
    }
    return [...visited];
  };
  const gzipBytes = (name: string): number =>
    zlib.gzipSync(readFileSync(path.join(distAssetsDir, name)), { level: 9 }).length;

  const turningPointsChunk = assetJsNames.find((n) => n.startsWith('SeasonTurningPointsPanel-'))!;
  const playerLeadersChunk = assetJsNames.find((n) => n.startsWith('LeaguePlayerLeadersView-'))!;
  const shareModalChunk = assetJsNames.find((n) => n.startsWith('ShareReportModal-'))!;
  const decisionQueuesChunk = assetJsNames.find((n) =>
    n.startsWith('lazy-transfer-decision-queues-'),
  )!;
  const tacticalWarRoomChunk = assetJsNames.find((n) => n.startsWith('TacticalWarRoom-'))!;
  const pitchBuilderChunk = assetJsNames.find((n) => n.startsWith('lazy-tactics-pitch-builder-'))!;
  const pitchOverlayChunk = assetJsNames.find((n) => n.startsWith('shared-lazy-pitch-overlay-'))!;
  const tacticsSynergyChunk = assetJsNames.find((n) =>
    n.startsWith('shared-lazy-tactics-synergy-'),
  )!;
  const tacticsSubtabsChunk = assetJsNames.find((n) => n.startsWith('lazy-tactics-subtabs-'))!;

  assert.ok(turningPointsChunk, 'Expected SeasonTurningPointsPanel-*.js');
  assert.ok(playerLeadersChunk, 'Expected LeaguePlayerLeadersView-*.js');
  assert.ok(shareModalChunk, 'Expected ShareReportModal-*.js');
  assert.ok(decisionQueuesChunk, 'Expected lazy-transfer-decision-queues-*.js');
  assert.ok(tacticalWarRoomChunk, 'Expected TacticalWarRoom-*.js');
  assert.ok(pitchBuilderChunk, 'Expected lazy-tactics-pitch-builder-*.js');
  assert.ok(pitchOverlayChunk, 'Expected shared-lazy-pitch-overlay-*.js');
  assert.ok(tacticsSynergyChunk, 'Expected shared-lazy-tactics-synergy-*.js');
  assert.ok(tacticsSubtabsChunk, 'Expected lazy-tactics-subtabs-*.js');

  assert.equal(
    getClosure(turningPointsChunk).some((n) => n.startsWith('LeagueReportPanel-')),
    false,
    'SeasonTurningPointsPanel must not pull LeagueReportPanel',
  );
  assert.equal(
    getClosure(playerLeadersChunk).some((n) => n.startsWith('LeagueReportPanel-')),
    false,
    'LeaguePlayerLeadersView must not pull LeagueReportPanel',
  );
  assert.equal(
    getClosure(shareModalChunk).some((n) => n.startsWith('SaveChroniclePanel-')),
    false,
    'ShareReportModal must not pull SaveChroniclePanel',
  );
  assert.equal(
    getClosure(decisionQueuesChunk).some((n) => n.startsWith('RecruitmentWorkspace-')),
    false,
    'lazy-transfer-decision-queues must not pull RecruitmentWorkspace',
  );

  // Zero static reverse importers on TacticalWarRoom-*.js
  const tacticsReverseImporters = assetJsNames.filter(
    (n) => n !== tacticalWarRoomChunk && (staticAdj.get(n) ?? []).includes(tacticalWarRoomChunk),
  );
  assert.deepEqual(
    tacticsReverseImporters,
    [],
    `TacticalWarRoom must have 0 static reverse importers, found: ${tacticsReverseImporters.join(', ')}`,
  );

  // lazy-tactics-subtabs imports shared-lazy-tactics-synergy instead of TacticalWarRoom
  const subtabsDeps = staticAdj.get(tacticsSubtabsChunk) ?? [];
  assert.ok(
    subtabsDeps.includes(tacticsSynergyChunk),
    'lazy-tactics-subtabs must statically import shared-lazy-tactics-synergy',
  );
  assert.equal(
    subtabsDeps.includes(tacticalWarRoomChunk),
    false,
    'lazy-tactics-subtabs must not statically import TacticalWarRoom',
  );

  // All split tactics chunks stay >= 2.0 KiB and < 30 KiB gzipped
  for (const chunk of [
    tacticalWarRoomChunk,
    pitchBuilderChunk,
    pitchOverlayChunk,
    tacticsSynergyChunk,
  ]) {
    const size = gzipBytes(chunk);
    assert.ok(
      size >= 2 * 1024 && size < 30 * 1024,
      `${chunk} gzip size ${(size / 1024).toFixed(2)} KiB must be within [2.0 KiB, 30.0 KiB)`,
    );
  }
});

test('R970: decoupled shared chunks, isolated Shortlist lazy imports, split Squad/Hub/FMF chunks, and 100% capped closureGuards', () => {
  const budgetScript = readFileSync(
    new URL('../../scripts/check-bundle-budget.mjs', import.meta.url),
    'utf8',
  );
  const guardsBlockMatch = budgetScript.match(
    /const closureGuards = \[([\s\S]*?)\n  \];\n\n  \/\/ R934: Fail closed/,
  );
  assert.ok(guardsBlockMatch, 'Expected closureGuards array in scripts/check-bundle-budget.mjs');
  const guardEntries = guardsBlockMatch[1].match(/\{\s*\n\s*label:/g) ?? [];
  const cappedEntries = guardsBlockMatch[1].match(/maxIncrementalGzipBytes:/g) ?? [];
  assert.equal(
    cappedEntries.length,
    guardEntries.length,
    `Every closureGuards entry (${guardEntries.length}) must define maxIncrementalGzipBytes (found ${cappedEntries.length})`,
  );

  const distAssetsDir = path.resolve(
    path.dirname(new URL(import.meta.url).pathname),
    '../../dist/assets',
  );
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const assetJsNames = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  assert.equal(
    assetJsNames.some((name) => name.startsWith('seasonGrade-')),
    false,
    'seasonGrade-*.js micro-chunk must be merged into shared-lazy-season-recap',
  );

  const staticAdj = new Map<string, string[]>();
  for (const name of assetJsNames) {
    const code = readFileSync(path.join(distAssetsDir, name), 'utf8');
    const deps = [
      ...new Set([
        ...[...code.matchAll(/from\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
        ...[...code.matchAll(/import\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
      ]),
    ].filter((dep) => assetJsNames.includes(dep));
    staticAdj.set(name, deps);
  }
  const getClosure = (entry: string): string[] => {
    const visited = new Set<string>();
    const stack = [entry];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const dep of staticAdj.get(current) ?? []) stack.push(dep);
    }
    return [...visited];
  };
  const mustFind = (prefix: string): string => {
    const hit = assetJsNames.find((name) => name.startsWith(prefix));
    assert.ok(hit, `Expected chunk matching ${prefix}*.js in dist/assets`);
    return hit;
  };

  const mobileMoreSheet = mustFind('MobileMoreSheet-');
  const playerDetailModal = mustFind('PlayerDetailModal-');
  const saveRuntime = mustFind('shared-lazy-save-runtime-');
  const shortlistChunk = mustFind('lazy-transfers-shortlist-');
  const transfersOverlays = mustFind('lazy-transfers-overlays-');
  const decisionQueues = mustFind('lazy-transfer-decision-queues-');
  const squadCompare = mustFind('SquadCompareView-');
  const squadProgression = mustFind('SquadProgressionView-');
  const squadTraining = mustFind('lazy-squad-training-');
  const hubJourney = mustFind('HubJourneySubTab-');
  const hubSaveStatus = mustFind('lazy-hub-save-status-');
  const fmfCodec = mustFind('lazy-fmf-set-piece-codec-');

  const assertExcludes = (chunk: string, patterns: RegExp[]) => {
    const closure = getClosure(chunk);
    const leaked = closure.filter((name) => patterns.some((re) => re.test(name)));
    assert.deepEqual(leaked, [], `${chunk} must not pull forbidden chunks: ${leaked.join(', ')}`);
  };

  assertExcludes(mobileMoreSheet, [/^shared-lazy-ui-/]);
  assertExcludes(playerDetailModal, [/^shared-lazy-squad-controls-/]);
  assertExcludes(saveRuntime, [/^recruitmentHelpers-/, /^shared-lazy-staff-(?!hydration-)/]);
  assertExcludes(shortlistChunk, [
    /^shared-lazy-compare-/,
    /^shared-lazy-chart-ui-/,
    /^shared-lazy-report-export-/,
    /^shareSummary-/,
    /^shared-lazy-staff-/,
  ]);
  assertExcludes(transfersOverlays, [/^shared-lazy-staff-/]);
  assertExcludes(decisionQueues, [/^shared-lazy-staff-/]);
  assertExcludes(squadCompare, [
    /^shared-lazy-mentoring-engine-/,
    /^lazy-squad-training-/,
    /^SquadProgressionView-/,
  ]);
  assertExcludes(squadProgression, [
    /^shared-lazy-compare-/,
    /^shared-lazy-mentoring-engine-/,
    /^lazy-squad-training-/,
    /^SquadCompareView-/,
  ]);
  assertExcludes(squadTraining, [/^SquadCompareView-/, /^SquadProgressionView-/]);
  assertExcludes(hubJourney, [
    /^lazy-hub-save-status-/,
    /^shared-lazy-tactics-binary-/,
    /^shared-lazy-mentoring-engine-/,
  ]);
  assertExcludes(hubSaveStatus, [/^HubJourneySubTab-/]);
  assertExcludes(fmfCodec, [
    /^lazy-tactics-set-pieces-/,
    /^shared-lazy-mentoring-engine-/,
    /^shared-lazy-ui-/,
    /^shared-lazy-ui-primitives-/,
    /^lucide-lazy-icons-/,
  ]);
});

test('R989: CommandHubApp boot closure defers errorRedaction, telemetryInitRuntime, pwaServiceWorkerRuntime, savePersistenceCrossTabRuntime, and mobileNavHelpers', () => {
  const telemetrySource = readFileSync(new URL('./telemetry.ts', import.meta.url), 'utf8');
  const commandHubSource = readFileSync(new URL('../CommandHubApp.tsx', import.meta.url), 'utf8');
  const pwaHookSource = readFileSync(
    new URL('../hooks/usePwaLifecycle.ts', import.meta.url),
    'utf8',
  );
  const persistenceHookSource = readFileSync(
    new URL('../hooks/useSavePersistence.ts', import.meta.url),
    'utf8',
  );
  const viteConfigSource = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');

  // 1. telemetry.ts defers errorRedaction and telemetryInitRuntime behind dynamic import
  assert.doesNotMatch(
    telemetrySource,
    /^import\s+\{[^}]*\}\s+from\s+['"]\.\/errorRedaction['"]/m,
    'telemetry.ts must not value-import errorRedaction on boot',
  );
  assert.match(telemetrySource, /import\(['"]\.\/telemetryInitRuntime['"]\)/);

  // 2. CommandHubApp and usePwaLifecycle defer pwaUpdateCheck and pwaServiceWorkerRuntime
  assert.doesNotMatch(
    commandHubSource,
    /^import\s+\{[^}]*\}\s+from\s+['"]\.\/utils\/pwaUpdateCheck['"]/m,
    'CommandHubApp.tsx must not statically import pwaUpdateCheck',
  );
  assert.doesNotMatch(
    pwaHookSource,
    /^import\s+\{[^}]*\}\s+from\s+['"]\.\.\/utils\/pwaUpdateCheck['"]/m,
    'usePwaLifecycle.ts must not value-import pwaUpdateCheck',
  );
  assert.match(pwaHookSource, /import\(['"]\.\/pwaServiceWorkerRuntime['"]\)/);

  // 3. useSavePersistence defers cross-tab conflict reconciliation runtime
  assert.match(persistenceHookSource, /import\(['"]\.\/savePersistenceCrossTabRuntime['"]\)/);

  // 4. vite.config.ts keeps errorRedaction/telemetryInitRuntime in lazy-error-recovery and excludes mobileNavHelpers/pwaUpdateCheck from boot chunks
  assert.match(viteConfigSource, /errorRedaction\|errorReport/);
  assert.match(viteConfigSource, /telemetryCatalog\|telemetryInitRuntime/);

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (requireDistBundleChecks) {
    assert.ok(
      existsSync(distAssetsDir),
      'dist/assets is missing. Run `npm run build` before `npm run verify:bundle`.',
    );
  }
  if (!existsSync(distAssetsDir)) return;

  const assetJsNames = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
  const commandHubChunk = assetJsNames.find((name) => name.startsWith('CommandHubApp-'));
  assert.ok(commandHubChunk, 'Expected CommandHubApp-*.js in dist/assets');
  const bootClosure = [...computeStaticImportClosure(distAssetsDir, commandHubChunk)];
  const forbiddenInBoot = bootClosure.filter((name) =>
    /^(?:lazy-error-recovery-|pwaServiceWorkerRuntime-|pwaUpdateCheck-|savePersistenceCrossTabRuntime-|mobileNavHelpers-)/.test(
      name,
    ),
  );
  assert.deepEqual(
    forbiddenInBoot,
    [],
    `CommandHubApp boot closure must exclude deferred runtimes: ${forbiddenInBoot.join(', ')}`,
  );
});
