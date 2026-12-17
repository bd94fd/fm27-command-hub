import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'child_process';
import { transformSync } from 'esbuild';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { analyzer } from 'vite-bundle-analyzer';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ command, mode }) => {
  // Prevent a shell-level NODE_ENV=development from leaking React dev-runtime
  // (jsx-dev-runtime + react-dom.development.js) into production builds while
  // leaving local dev server & HMR completely untouched.
  if (command === 'build' && mode === 'production') {
    process.env.NODE_ENV = 'production';
  }

  const removePycacheFromDist = () => {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    if (!fs.existsSync(distDir)) return;
    const pycacheDir = path.join(distDir, '__pycache__');
    if (fs.existsSync(pycacheDir)) {
      fs.rmSync(pycacheDir, { recursive: true, force: true });
    }
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === '__pycache__') {
            fs.rmSync(full, { recursive: true, force: true });
          } else {
            walk(full);
          }
        } else if (entry.name.endsWith('.pyc') || entry.name.endsWith('.pyo')) {
          fs.rmSync(full, { force: true });
        }
      }
    };
    walk(distDir);
  };

  return {
    plugins: [
      react(),
      tailwindcss(),
      // Strip Python bytecode (public/__pycache__/*.pyc created by `py_compile`)
      // before VitePWA hashes dist/ so .pyc files never land in dist/ or sw.js.
      {
        name: 'strip-pycache-from-dist',
        apply: 'build',
        writeBundle(): void {
          removePycacheFromDist();
        },
        closeBundle(error?: Error): void {
          if (!error) {
            removePycacheFromDist();
          }
        },
      },
      VitePWA({
        registerType: 'prompt',
        injectRegister: 'script-defer',
        manifest: false,
        workbox: {
          cleanupOutdatedCaches: true,
          // Claim the first page as soon as the worker activates. Without this the
          // page stays uncontrolled until the next visit, so the decoder warmup that
          // runs on the welcome screen downloads Pyodide outside Cache Storage.
          clientsClaim: true,
          globPatterns: ['**/*.{js,css,html,svg,png,woff2,json}'],
          // Keep the worker + Python runtime scripts and any bytecode out of the
          // precache: worker/Python files use a manual ?v= cache buster.
          globIgnores: [
            '**/fm-save-worker.js',
            '**/fm-save-mapper.py',
            '**/fm_fmsave_adapter.py',
            '**/fm_layout_patcher.py',
            '**/__pycache__/**',
            '**/*.pyc',
          ],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//],
          runtimeCaching: [
            {
              urlPattern: /\/fm-save-worker\.js(\?.*)?$/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'fm-runtime-assets',
                networkTimeoutSeconds: 5,
                expiration: {
                  maxEntries: 16,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
              },
            },
            {
              // Versioned (?v=N) Python decoder scripts are immutable per version tag
              // and purged on version bump by purgeStaleDecoderRuntimeCache().
              // CacheFirst removes three network revalidation round-trips on warm and
              // offline-fallback boots while statuses: [200] prevents caching 404s.
              urlPattern:
                /\/(fm-save-mapper\.py|fm_fmsave_adapter\.py|fm_layout_patcher\.py)(\?.*)?$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'fm-runtime-assets',
                cacheableResponse: { statuses: [200] },
                expiration: {
                  maxEntries: 16,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
              },
            },
            {
              // Pyodide is fetched from jsDelivr by public/fm-save-worker.js. Without
              // this route an offline phone can only decode from the HTTP cache,
              // which the browser is free to evict. CacheFirst keeps the phone
              // decoder working with no signal after one successful decode.
              urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/pyodide\//i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'fm-pyodide',
                cacheableResponse: { statuses: [0, 200] },
                expiration: {
                  maxEntries: 80,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
              },
            },
            {
              // Pinned pure-Python fmsave wheel is installed directly from
              // files.pythonhosted.org by public/fm-save-worker.js (R101).
              // CacheFirst eliminates the PyPI JSON lookup and keeps offline
              // cold-boot decoding working with 0 KB added to dist/.
              urlPattern: /^https:\/\/files\.pythonhosted\.org\/packages\//i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'fm-python-wheels',
                cacheableResponse: { statuses: [0, 200] },
                expiration: {
                  maxEntries: 16,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
              },
            },
            {
              urlPattern: /\/api\/.*/i,
              handler: 'NetworkOnly',
            },
          ],
        },
      }),
      ...(process.env.ANALYZE_BUNDLE === 'true'
        ? [analyzer({ analyzerMode: 'static', openAnalyzer: false })]
        : []),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
      // Compact emitted dist/*.py files via AST docstring + type-annotation stripping and
      // 4-to-1 indent collapse with strict AST equivalence verification, leaving public/*.py untouched.
      {
        name: 'compact-dist-python',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const targets = ['fm-save-mapper.py', 'fm_fmsave_adapter.py', 'fm_layout_patcher.py']
            .map((name) => path.join(distDir, name))
            .filter((filePath) => fs.existsSync(filePath));
          if (targets.length === 0) {
            return;
          }
          const pyScript = `
import ast, pathlib, re, sys
if sys.version_info < (3, 9):
    sys.exit(0)
class CompactPy(ast.NodeTransformer):
    def _strip_doc(self, node):
        body = getattr(node, "body", None)
        if body and len(body) > 1:
            first = body[0]
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant) and isinstance(first.value.value, str):
                node.body = body[1:]
    def visit_Module(self, node):
        self.generic_visit(node)
        self._strip_doc(node)
        return node
    def visit_ClassDef(self, node):
        self.generic_visit(node)
        self._strip_doc(node)
        return node
    def visit_FunctionDef(self, node):
        node.returns = None
        for a in (*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs):
            a.annotation = None
        if node.args.vararg:
            node.args.vararg.annotation = None
        if node.args.kwarg:
            node.args.kwarg.annotation = None
        self.generic_visit(node)
        self._strip_doc(node)
        return node
    visit_AsyncFunctionDef = visit_FunctionDef
    def visit_AnnAssign(self, node):
        self.generic_visit(node)
        if node.value is not None:
            return ast.Assign(targets=[node.target], value=node.value)
        return None
for arg in sys.argv[1:]:
    p = pathlib.Path(arg)
    raw = p.read_text("utf-8")
    tree = CompactPy().visit(ast.parse(raw))
    ast.fix_missing_locations(tree)
    unparsed = ast.unparse(tree)
    compacted = re.sub(r"^(?:    )+", lambda m: " " * (len(m.group(0)) // 4), unparsed, flags=re.M) + "\\n"
    assert ast.dump(ast.parse(compacted)) == ast.dump(tree), f"AST mismatch after compacting {arg}"
    if len(compacted.encode("utf-8")) < len(raw.encode("utf-8")):
        p.write_text(compacted, "utf-8")
`;
          try {
            execFileSync('python3', ['-B', '-c', pyScript, ...targets], {
              env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
              stdio: 'pipe',
            });
          } catch (err: unknown) {
            if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
              return;
            }
            throw err;
          }
        },
      },
      // Minify emitted dist/fm-save-worker.js at build time while leaving public/fm-save-worker.js untouched.
      {
        name: 'minify-dist-worker',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const workerPath = path.resolve(import.meta.dirname, 'dist', 'fm-save-worker.js');
          if (!fs.existsSync(workerPath)) {
            return;
          }
          const raw = fs.readFileSync(workerPath, 'utf8');
          const { code } = transformSync(raw, {
            minify: true,
            loader: 'js',
            target: 'es2022',
          });
          if (code.length < raw.length) {
            fs.writeFileSync(workerPath, code, 'utf8');
          }
        },
      },
    ],
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            minSize: 4096,
            groups: [
              {
                debugName: 'fm27-roles-and-lucide-lazy',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (/[\\/]src[\\/]data[\\/]fm27Roles\.json$/.test(moduleId)) {
                    return 'fm27-roles-data';
                  }
                  const match = moduleId.match(
                    /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]([^/\\]+)\.m?js$/,
                  );
                  if (!match) {
                    return null;
                  }
                  const lazyOnlyIcons = new Set([
                    'activity',
                    'arrow-down',
                    'arrow-down-left',
                    'arrow-down-right',
                    'arrow-left-right',
                    'arrow-right',
                    'arrow-up',
                    'arrow-up-right',
                    'award',
                    'bookmark',
                    'bookmark-check',
                    'bookmark-plus',
                    'briefcase',
                    'calculator',
                    'calendar-clock',
                    'chart-column',
                    'chart-no-axes-column',
                    'chevron-down',
                    'chevron-left',
                    'chevron-up',
                    'circle-exclamation-point',
                    'circle-question-mark',
                    'clipboard-list',
                    'clipboard-paste',
                    'clipboard-plus',
                    'clock',
                    'clock-3',
                    'columns-3',
                    'command',
                    'compass',
                    'copy',
                    'crosshair',
                    'database',
                    'ellipsis',
                    'eye',
                    'file-code-corner',
                    'file-pen-line',
                    'file-text',
                    'flag',
                    'folder-open',
                    'funnel',
                    'funnel-x',
                    'git-branch',
                    'git-compare',
                    'house',
                    'image',
                    'layers',
                    'layout-dashboard',
                    'layout-list',
                    'link-horizontal',
                    'list-ordered',
                    'list-plus',
                    'lock',
                    'message-square-quote',
                    'network',
                    'pause',
                    'pen-line',
                    'pencil',
                    'play',
                    'plus',
                    'printer',
                    'rotate-ccw-clock',
                    'send',
                    'share',
                    'shield',
                    'shield-check',
                    'shield-exclamation-point',
                    'sliders-horizontal',
                    'sliders-vertical',
                    'smartphone',
                    'square',
                    'square-check-big',
                    'star',
                    'sun',
                    'table-2',
                    'target',
                    'timer',
                    'trending-down',
                    'trending-up',
                    'user',
                    'user-check',
                    'user-minus',
                    'user-plus',
                    'user-round',
                    'users',
                    'wallet',
                    'wifi',
                    'wifi-off',
                    'wrench',
                    'zap',
                  ]);
                  if (lazyOnlyIcons.has(match[1])) {
                    return 'lucide-lazy-icons';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-store-schemas',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:utils[\\/](?:personalPlaybookSchema|shortlistAgentQuotesSchema|clubDnaWeightsSchema|progressionArchiveSchema|matchdayCompanionState|analystCitations)|services[\\/](?:chatStorage|transferPlan|contractPlan|crossTabSync))\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-store-schemas';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-core-utils',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:utils[\\/](?:attributeValidity|fmPositionParser|fm27AccuracyCheck|roleAttributeFit|goalkeeperHelpers|metaScoreEngine|rollingXgTrend|pressingAndPositionInsights|tacticalPlayAndDepth|mentoringOptimizer|trainingPlanner|squadPlannerHelper|fm27RoleMatcher|dualPhaseRoleEngine|jobVacancies|personalPlaybook|playerFilterPredicates)\.ts|data[\\/](?:fm27KnowledgeBase|matchAndTacticsData|fm27GuidanceRegistry)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-core-utils';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-finances-staff',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:staffRatings|staffOrgChart|staffActionPlan|clubFinances|financeScenarios|projectedWageRoom|listSortHelpers)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-finances-staff';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-save-utils',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:utils[\\/](?:decoderVersion|decodeTarget|saveFileFingerprint|imageCompression|fm27BuildMemory|uploadMetrics|fmSaveUiHelpers|fm27SaveCompatibility|apiResponse|fmSaveValidation|saveMemoryBudget)\.ts|services[\\/]saveCacheDb\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-save-utils';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-tactics-data',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:fm27NativeBinaryDecoder|fm27BinaryDictionary|fm27TacticRoleInference|clubGovernanceAndTactics)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-tactics-data';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-save-runtime',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:services[\\/](?:fmSaveReader|saveCache)\.ts|utils[\\/](?:saveJourneyReport|saveJourneyTimeline|fmFileImporter|fmSaveHydrator|hydrateStaff|hydratePlayerMerge|hydrateAvailability|hydrateMatchLog|hydrateFinances|hydrateExecutiveLabels|hydrateAnalystContext)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-save-runtime';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-report-export',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:reportExport|reportDelivery)\.ts$/.test(moduleId)
                  ) {
                    return 'shared-lazy-report-export';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-recruitment-engines',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:shortlistAdviceEngine|shortlistAgentQuotes|loanWatch)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-recruitment-engines';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-player-analytics',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:cardIntelligenceEngine|progressionDiff|seasonRecapAwards)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-player-analytics';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-ui',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:MobileSheetFrame|ScrollableTableRegion|MetricInfoPopover|EmptyStatePanel|ChartRankedListToggle|DetailEntitySwitcherBar|CompactListToolbar|BulkSelectionBar|KpiTile|DataTable|StatusPillOverflow|DisclosureButton|IconButton|StatusBanner|ToggleButton|InlineAiErrorBanner)\.tsx|components[\\/]ui[\\/]StatusBadge\.tsx|components[\\/]recruitment[\\/]FilteredEmptyState\.tsx|components[\\/]form[\\/]FormField\.tsx|components[\\/]shell[\\/](?:WorkspaceViewShell|InlineMetricStrip)\.tsx|components[\\/]mobile[\\/](?:MobileSubTabBar|MobileSummaryBar|MobileViewLensPicker)\.tsx|components[\\/]charts[\\/](?:chartScaleHelpers\.ts|ChartPointInspector\.tsx)|design[\\/]statusTokens\.ts|hooks[\\/](?:useModalDialog|usePopoverDialog|useAnchoredPopover|useRovingTablist|useRowSelection)\.ts|utils[\\/](?:fm27AttributeRegistry|mobileChartHelpers|focusTrap|emptyStateCopy|detailEntitySwitcher|listWindow|metricExplainers|metaScoreMetadata|playerCopyCatalog|squadPoolSummary|listboxKeyboard)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-ui';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-player-filters',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]components[\\/]filters[\\/]PlayerFilterControls\.tsx$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-player-filters';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-compare',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]mobile[\\/]QuickCompareSheet\.tsx|components[\\/]charts[\\/]MultiPlayerComparisonChart\.tsx|components[\\/]recruitment[\\/]SelectionCompareDock\.tsx|utils[\\/]playerComparisonEngine\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-compare';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-squad-views',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]squad[\\/](?:SquadCompareView|SquadProgressionView|SquadTrainingView)\.tsx|components[\\/]MentoringOptimizerCard\.tsx|components[\\/]charts[\\/](?:WageValueAndPulseCharts|PlayerRadarAndPizzaCharts)\.tsx|utils[\\/]mobileAnalyticsSelectors\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-squad-views';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-player-detail-tabs',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:player-detail[\\/](?:AttributesTab|ContractTab|RolesTab|EngineTab)|charts[\\/]OutputPercentilePizzaChart)\.tsx|utils[\\/](?:playerCardExport|pitchFamiliarity|playerRoleChartProfile|playerOutputPizza)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-player-detail-tabs';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-tactics-subtabs',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]components[\\/](?:SetPiecesAndTraining|MatchPrepCard|MatchdayCompanionView|PlayVsInstructionsCard|LastMatchTacticBlueprintCard)\.tsx$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-tactics-subtabs';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-transfers-subtabs',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:recruitment[\\/](?:ShortlistView|ShortlistFilterDrawer|ShortlistSwitcherStrip|SquadAdviceView|AgentQuoteEditorModal)\.tsx|recruitment[\\/]recruitmentBadges\.ts|ScoutTargetDetailModal\.tsx)|utils[\\/](?:shortlistFilterEngine|shortlistFilterPresets|fmfShortlistExporter)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-transfers-subtabs';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-match-charts',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]components[\\/]charts[\\/](?:MatchXgMomentumChart|RollingXgTrendChart)\.tsx$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-match-charts';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-analyst-panels',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]analyst[\\/](?:AnalystChatFeed|AnalystLevelPicker|NextMatchBriefingCard)\.tsx|utils[\\/]analystMarkdown\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-analyst-panels';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-analyst-payload',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:analystPayload|tacticalAnalystContext)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-analyst-payload';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-backup-transfer',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:services[\\/]fmBackup\.ts|utils[\\/]companionStores\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-backup-transfer';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-hub-cards',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]components[\\/](?:FmUploadProgressCard|SeasonRecapAwardsCard|ClubGovernanceBanner|LiveFmSaveProofCard|SaveCompatibilityPanel)\.tsx$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-hub-cards';
                  }
                  return null;
                },
              },
            ],
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
