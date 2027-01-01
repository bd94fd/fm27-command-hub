import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'child_process';
import { transformSync } from 'esbuild';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { analyzer } from 'vite-bundle-analyzer';
import { VitePWA } from 'vite-plugin-pwa';
import { normalizeSentryRelease } from './src/utils/sentryRelease.ts';

export default defineConfig(({ command, mode }) => {
  // Prevent a shell-level NODE_ENV=development from leaking React dev-runtime
  // (jsx-dev-runtime + react-dom.development.js) into production builds while
  // leaving local dev server & HMR completely untouched.
  if (command === 'build' && mode === 'production') {
    process.env.NODE_ENV = 'production';
  }

  // Derive a 12-char lowercase commit-SHA Sentry release (matching server/config.ts
  // and CI/release source-map uploads) unless explicitly overridden.
  const resolvedRelease = normalizeSentryRelease(
    process.env.VITE_SENTRY_RELEASE ||
      process.env.SENTRY_RELEASE ||
      process.env.RENDER_GIT_COMMIT ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      process.env.GITHUB_SHA ||
      process.env.VITE_APP_VERSION,
  );
  if (command === 'build' && resolvedRelease) {
    process.env.VITE_SENTRY_RELEASE = resolvedRelease;
    if (!process.env.VITE_APP_VERSION) {
      process.env.VITE_APP_VERSION = resolvedRelease;
    }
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

  const DANGLING_COMBINATOR_RE = /Invalid dangling combinator in selector/i;
  let originalConsoleWarn: typeof console.warn | null = null;
  const danglingCombinatorWarnings: string[] = [];

  const restoreConsoleWarn = () => {
    if (originalConsoleWarn) {
      console.warn = originalConsoleWarn;
      originalConsoleWarn = null;
    }
  };

  return {
    plugins: [
      // R536: Fail production builds if Tailwind CSS / LightningCSS emits
      // `Invalid dangling combinator in selector` warnings (for example,
      // comma-separated media queries inside single-line `@custom-variant`).
      {
        name: 'fail-on-css-dangling-combinator',
        apply: 'build',
        buildStart(): void {
          danglingCombinatorWarnings.length = 0;
          if (!originalConsoleWarn) {
            originalConsoleWarn = console.warn;
            console.warn = (...args: unknown[]) => {
              const message = args.map((arg) => String(arg)).join(' ');
              if (DANGLING_COMBINATOR_RE.test(message)) {
                danglingCombinatorWarnings.push(message);
              }
              originalConsoleWarn?.(...args);
            };
          }
        },
        buildEnd(error?: Error): void {
          if (error) {
            restoreConsoleWarn();
          }
        },
        closeBundle(error?: Error): void {
          restoreConsoleWarn();
          if (!error && danglingCombinatorWarnings.length > 0) {
            throw new Error(
              `Build failed: detected ${danglingCombinatorWarnings.length} LightningCSS "Invalid dangling combinator in selector" warning batch(es). Check @custom-variant declarations in src/index.css.`,
            );
          }
        },
      },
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
      // Compact emitted dist/*.py files via AST docstring + type-annotation stripping and
      // 4-to-1 indent collapse with strict AST equivalence verification, leaving public/*.py untouched.
      // Runs before VitePWA so Workbox precache revision hashes match compacted dist/ bytes (R484).
      {
        name: 'compact-dist-python',
        apply: 'build',
        closeBundle: {
          sequential: true,
          order: 'pre',
          handler(error?: Error): void {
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
      },
      // Minify emitted dist/fm-save-worker.js at build time while leaving public/fm-save-worker.js untouched.
      // Runs before VitePWA so Workbox precache revision hashes match minified dist/ bytes (R484).
      {
        name: 'minify-dist-worker',
        apply: 'build',
        closeBundle: {
          sequential: true,
          order: 'pre',
          handler(error?: Error): void {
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
      },
      VitePWA({
        registerType: 'prompt',
        injectRegister: null,
        manifest: false,
        workbox: {
          cleanupOutdatedCaches: true,
          // Claim the first page as soon as the worker activates. Without this the
          // page stays uncontrolled until the next visit, so the decoder warmup that
          // runs on the welcome screen downloads Pyodide outside Cache Storage.
          clientsClaim: true,
          globPatterns: ['**/*.{js,css,html,svg,png,woff2,json,py,csv}'],
          // Keep Python bytecode, hidden source maps, and non-offline-critical assets
          // (dev calibration labs, demo fixtures, telemetry, and manifest icons) out of
          // the precache while keeping the worker, Python decoder scripts, starter CSV,
          // and React core precached for atomic offline PWA updates (R484, R823).
          globIgnores: [
            '**/__pycache__/**',
            '**/*.pyc',
            '**/*.map',
            'icons/icon-*.png',
            'sample-club-fixture.json',
            'assets/Fm27BinaryCalibrationLab-*.js',
            'assets/CalibrationGovernanceTab-*.js',
            'assets/DemoModeBanner-*.js',
            'assets/speed-insights-*.js',
            'assets/*-latin-ext-*.woff2',
            'assets/!(index-*|react-*|CommandHubApp-*|hub-shared-core-*|hub-shared-storage-*|hub-boot-schemas-*|lucide-boot-icons-*|share-core-primitives-*|rolldown-runtime-*).js',
          ],
          ignoreURLParametersMatching: [/^v$/],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /\.csv$/i],
          runtimeCaching: [
            {
              urlPattern: /\/fm-save-worker\.js(\?.*)?$/i,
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
              // this route an offline device can only decode from the HTTP cache,
              // which the browser is free to evict. Version-pinned Pyodide assets are
              // immutable per version so no time-based TTL is applied; stale versions
              // are pruned by purgeStalePinnedDecoderCaches() once the active version
              // is cached online (R572).
              urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/pyodide\//i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'fm-pyodide',
                cacheableResponse: { statuses: [0, 200] },
                expiration: {
                  maxEntries: 80,
                  purgeOnQuotaError: true,
                },
              },
            },
            {
              // Pinned pure-Python fmsave wheel is installed directly from
              // files.pythonhosted.org by public/fm-save-worker.js (R101).
              // Version-pinned wheels are immutable and SHA-256 verified, so no
              // time-based TTL is applied; stale wheels are pruned on version bump (R572).
              urlPattern: /^https:\/\/files\.pythonhosted\.org\/packages\//i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'fm-python-wheels',
                cacheableResponse: { statuses: [0, 200] },
                expiration: {
                  maxEntries: 16,
                  purgeOnQuotaError: true,
                },
              },
            },
            {
              // Content-hashed Vite JS chunks are immutable per build hash. Caching
              // lazy route and feature chunks at runtime (paired with post-import idle
              // warmup) cuts initial precache transfer by ~67% while keeping offline
              // tabs and briefings available after import (R871).
              urlPattern: /\/assets\/[^/]+\.js$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'fm-app-chunks',
                cacheableResponse: { statuses: [200] },
                expiration: {
                  maxEntries: 180,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                  purgeOnQuotaError: true,
                },
              },
            },
            {
              // Content-hashed variable font files (including deferred latin-ext
              // subsets excluded from install precache) are immutable per build hash.
              urlPattern: /\/assets\/[^/]+\.woff2$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'fm-fonts',
                cacheableResponse: { statuses: [200] },
                expiration: {
                  maxEntries: 16,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                  purgeOnQuotaError: true,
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
    ],
    build: {
      sourcemap:
        mode === 'production' && Boolean(process.env.VITE_SENTRY_DSN?.trim()) ? 'hidden' : false,
      rolldownOptions: {
        output: {
          codeSplitting: {
            minSize: 8192,
            groups: [
              {
                debugName: 'speed-insights',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (/[\\/]node_modules[\\/]@vercel[\\/]speed-insights[\\/]/.test(moduleId)) {
                    return 'speed-insights';
                  }
                  return null;
                },
              },
              {
                debugName: 'lucide-boot-icons',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/](?:shared[\\/]|(?:context|Icon|createLucideIcon)\.mjs$|icons[\\/](?:arrow-left|book-open|chevron-down|circle-check|download|folder-open|info|loader-circle|menu|message-square|refresh-cw|search|share-2|trash|triangle-exclamation-point|upload|x)\.mjs$)/.test(
                      moduleId,
                    )
                  ) {
                    return 'lucide-boot-icons';
                  }
                  return null;
                },
              },
              {
                debugName: 'lucide-share-icons',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:arrow-right|bar-chart-3|chart-column|eye|link-2|link-horizontal|shield-check|sparkles|users)\.mjs$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lucide-share-icons';
                  }
                  return null;
                },
              },
              {
                debugName: 'fm27-roles-and-lucide-lazy',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (/[\\/]src[\\/]data[\\/]fm27Roles\.json$/.test(moduleId)) {
                    return 'fm27-roles-data';
                  }
                  if (/[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]/.test(moduleId)) {
                    return 'lucide-lazy-icons';
                  }
                  return null;
                },
              },
              {
                debugName: 'share-core-primitives',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]ui[\\/](?:SectionHeading|PrimaryButton|StatusBadge)\.tsx|design[\\/]statusTokens\.ts|utils[\\/](?:formatting|dateFormat|fmDate|displayValue|moneyFormat)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'share-core-primitives';
                  }
                  return null;
                },
              },
              {
                debugName: 'hub-shared-core',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:context[\\/](?:CurrencyContext|CompareTrayContext|WorkspaceSessionContext)\.tsx|components[\\/](?:DisclosureButton|IconButton|WorkspaceSkeletons|mobile[\\/]MobileSectionBanner)\.tsx|hooks[\\/](?:useIsMobileViewport|useInlineConfirm|useHistoryNavigation|useMobileSwipeNav)\.ts|data[\\/](?:fm27PatchVersion|squadData)\.ts|utils[\\/](?:accessibleName|ageValidity|attributeValidity|browserStorage|checkpointStageLabel|clubKey|playedFixtureGuard|playerIdentity|playerMetricGuards|playerSurname|feedbackBus|sectionLabels|navigationUrl|mobileMoreCopy|mobileSwipeNav|privacyCopy|viewPreferences|matchScopeHelpers|pwaUpdateCheck|viewportBreakpoints|compareTray|valueGuards)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'hub-shared-core';
                  }
                  return null;
                },
              },
              {
                debugName: 'hub-shared-storage',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:services[\\/](?:fmStorage|indexedDbConnection|storageKeyRegistry)\.ts|types[\\/]usageSignals\.ts|utils[\\/](?:mobileNavHelpers|onboardingCopy|persistentStorage|persistedStateRecency|hubAuth|usageSignals|telemetry|sessionSignals|activationFunnel|errorRedaction|developerDiagnostics|campaignState|competitiveSummary|sentryRelease|preferenceChannel)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'hub-shared-storage';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-error-recovery',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]AppErrorBoundaryFallback\.tsx|hooks[\\/]clearAllDataRuntime\.ts|utils[\\/](?:errorReport|posthogPrivacy|returnSignals|sentryScrubber|sentryEventScrubber|telemetryCatalog)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-error-recovery';
                  }
                  return null;
                },
              },
              {
                debugName: 'hub-boot-schemas',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:FeedbackToast\.tsx|recruitment[\\/]recruitmentTypes\.ts)|context[\\/]RecruitmentDossierContext\.tsx|hooks[\\/]useRecruitmentDossierState\.ts|utils[\\/](?:storeSchemaGuards|personalPlaybookSchema|personalPlaybookMeta|shortlistAgentQuotesSchema|clubDnaWeightsSchema|governanceStoreSync|managerActionRadarDismissalsSchema|recruitmentLists|recruitmentTargetMerge)\.ts|services[\\/]crossTabSync\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'hub-boot-schemas';
                  }
                  return null;
                },
              },
              {
                debugName: 'SaveLibraryDrawer',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]shell[\\/]SaveLibraryDrawer\.tsx|hooks[\\/]saveLibraryRuntime\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'SaveLibraryDrawer';
                  }
                  return null;
                },
              },
              {
                debugName: 'DemoModeBanner',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]shell[\\/]DemoModeBanner\.tsx|data[\\/]sampleClubFixture\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'DemoModeBanner';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-store-schemas',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:utils[\\/](?:matchdayCompanionState|analystCitations|analystPreflightHelpers|shortlistAgentQuotesDismissal|shortlistFilterPresetsSchema|squadCustomColumnsSchema|tacticRoleOverridesSchema|fm27BinaryDictionarySchema|roleWeightProfilesSchema|savedMatchTablesSchema)|services[\\/](?:chatStorage|transferPlan|contractPlan|mentoringPlan))\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-store-schemas';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-progression-archive',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:progressionArchiveSchema|progressionArchiveStore)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-progression-archive';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-mentoring-engine',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:mentoringOptimizer|mentoringMapAndMarket|mentoringAnalystLoader|captaincyAudit|trainingPlanner)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-mentoring-engine';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-knowledge-base',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:data[\\/]fm27KnowledgeBase|utils[\\/]knowledgeGrounding)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-knowledge-base';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-tactical-depth',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:tacticalPlayAndDepth|pressingAndPositionInsights)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-tactical-depth';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-playbook',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:utils[\\/]personalPlaybook|data[\\/]matchAndTacticsData)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-playbook';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-guidance',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:data[\\/]fm27GuidanceRegistry|utils[\\/]fixtureRunIn)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-guidance';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-core-utils',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:utils[\\/](?:contractClauseFormat|fmPositionParser|roleAttributeFit|goalkeeperHelpers|tacticalPositionParity|percentileCohort|metaScoreEngine|rollingXgTrend|squadPlannerHelper|fm27RoleMatcher|dualPhaseRoleEngine|playerFilterPredicates)|hooks[\\/]useRoleWeightProfiles)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-core-utils';
                  }
                  return null;
                },
              },
              {
                debugName: 'recruitmentHelpers',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:recruitmentHelpers|clubDnaEngine)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'recruitmentHelpers';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-staff',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:staffRatings|staffOrgChart|staffActionPlan|staffSortHelpers)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-staff';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-staff-hydration',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (/[\\/]src[\\/]utils[\\/](?:hydrateStaff|jobVacancies)\.ts$/.test(moduleId)) {
                    return 'shared-lazy-staff-hydration';
                  }
                  return null;
                },
              },
              {
                debugName: 'postDealBudgetLedger',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (/[\\/]src[\\/]utils[\\/]postDealBudgetLedger\.ts$/.test(moduleId)) {
                    return 'postDealBudgetLedger';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-finances',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (/[\\/]src[\\/]utils[\\/]clubFinances\.ts$/.test(moduleId)) {
                    return 'shared-lazy-finances';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-wage-projections',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:utils[\\/](?:financeScenarios|projectedWageRoom)|hooks[\\/]usePriorSnapshots)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-wage-projections';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-save-utils',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:utils[\\/](?:decodeTarget|saveFileFingerprint|saveCachePredicates|imageCompression|uploadMetrics|fmSaveUiHelpers|apiResponse|fmSaveValidation|saveMemoryBudget|saveLoadBenchmark)\.ts|services[\\/]saveCacheDb\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-save-utils';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-tactics-binary',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:clubGovernanceAndTactics|fm27TacticRoleInference|fm27BinaryDictionary|fm27NativeBinaryDecoder)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-tactics-binary';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-tactics-solver',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:bestXiSolver|restDefenseEngine|pitchTacticHelpers)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-tactics-solver';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-tactics-synergy',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (/[\\/]src[\\/]utils[\\/]tacticalSynergyEngine\.ts$/.test(moduleId)) {
                    return 'shared-lazy-tactics-synergy';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-pitch-overlay',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:pitchOverlayEngine|mobilePitchLayout|pitchLensHelpers)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-pitch-overlay';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-tactics-pitch-builder',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]components[\\/](?:InteractivePitchBuilder|PitchInspectStrip|PitchBenchRail|pitch[\\/](?:PresetTeamInstructionsEditor|PreMatchDiagnosticsPanel))\.tsx$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-tactics-pitch-builder';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-save-cache',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:services[\\/](?:saveCache|snapshotHistoryStorage)\.ts|utils[\\/](?:decoderVersion|saveJourneyReport)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-save-cache';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-save-runtime',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:services[\\/]fmSaveReader\.ts|utils[\\/](?:fm27BuildMemory|fmFileImporter|fmSaveHydrator|hydratePlayerMerge|hydrateMatchLog|hydrateFinances|hydrateExecutiveLabels|hydrateAnalystContext)\.ts)$/.test(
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
                debugName: 'shared-lazy-chronicle-export',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:chronicleExport|seasonDataGraphicsSvg)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-chronicle-export';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-recruitment-engines',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:shortlistAdviceEngine|shortlistBidRealism|shortlistAgentQuotes|loanWatch|playerSimilarityEngine|fifaEligibility|windowTransferPlanner)\.ts$/.test(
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
                    /[\\/]src[\\/](?:components[\\/]CompareTrayToggle\.tsx|(?:utils[\\/](?:cardIntelligenceEngine|playerDetailFormat|progressionDiff)|hooks[\\/]useDeferredProgressionArchive)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-player-analytics';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-season-recap',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:utils[\\/](?:seasonGrade|seasonRecapAwards|seasonRecapStyleHelpers)|hooks[\\/]useSeasonRecapReport)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-season-recap';
                  }
                  return null;
                },
              },
              {
                debugName: 'share-table-tab-primitives',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]ScrollableTableRegion\.tsx|hooks[\\/]useRovingTablist\.ts|utils[\\/]formationCoords\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'share-table-tab-primitives';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-banner-primitives',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]StatusBanner\.tsx|hooks[\\/]useViewportScrollOffset\.ts|utils[\\/]viewportScrollOffsets\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-banner-primitives';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-ui-primitives',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:InlineAiErrorBanner|MobileSheetFrame|ToggleButton)\.tsx|components[\\/]ui[\\/](?:ArmedConfirmButton|EmptyStateActionButtons|FilterResultsStatus|ListWindowFooter|PartialSaveNotice|SlideOverDrawerShell)\.tsx|components[\\/]form[\\/]FormField\.tsx|components[\\/]shell[\\/]InlineMetricStrip\.tsx|components[\\/]charts[\\/]ResponsiveChartFrame\.tsx|hooks[\\/](?:useArmedConfirm|useCancellableAiRequest|useInlineFocusHandoff|usePopoverDialog|useRowSelection)\.ts|utils[\\/](?:balancedGrid|listboxKeyboard)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-ui-primitives';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-palette-helpers',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:agreedDealsFilter|analystContextGuards|contractDecision|fm27EngineMetrics|formationPresetKeys|contractExpiryHelper|staffContractHelpers|loanSemantics|positionGroup)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-palette-helpers';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-leaf-helpers',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:types[\\/]fmSave\.ts|utils[\\/](?:caPaPrivacy|chronicleScope|standingsZone|staffScoutingKnowledge|staffStandardRoles|squadWageSubtotal|playerShirtNumber|playerBadgeFormatters|playerDurability|hydrateAvailability|listSortHelpers|nextMatchBriefing|metricExplainers|metaScoreMetadata|fm27AttributeRegistry|saveJourneyTimeline|squadCardColumns|squadPoolSummary|activeTransferOffersSummary|valuationGuards|targetWagePrecedence|suspensionHelpers|saveImportErrorCopy|saveValidationCopy)\.ts|components[\\/]squad[\\/]squadTableConfig\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-leaf-helpers';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-accuracy-check',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (/[\\/]src[\\/]utils[\\/]fm27AccuracyCheck\.ts$/.test(moduleId)) {
                    return 'shared-lazy-accuracy-check';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-analyst-markdown',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:SaveSnapshotAiBriefingBody|analyst[\\/]AnalystInlineMarkdown)\.tsx|utils[\\/](?:analystMarkdown|analystFeedHelpers)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-analyst-markdown';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-chart-ui',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]ChartRankedListToggle\.tsx|components[\\/]charts[\\/](?:chartScaleHelpers\.ts|chartSeriesEncoding\.tsx|ChartPointInspector\.tsx)|design[\\/]chartTokens\.ts|utils[\\/]mobileChartHelpers\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-chart-ui';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-ui',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:AnchoredListboxPicker|EmptyStatePanel|MetricInfoPopover|CompactListToolbar|KpiTile|DataTable)\.tsx|components[\\/]ui[\\/]FilteredEmptyState\.tsx|components[\\/]recruitment[\\/]FilteredEmptyState\.tsx|components[\\/]squad[\\/]SquadStatsNotice\.tsx|components[\\/]shell[\\/]WorkspaceViewShell\.tsx|components[\\/]mobile[\\/](?:MobileSubTabBar|MobileSummaryBar|MobileViewLensPicker)\.tsx|hooks[\\/](?:useAnchoredPopover|useDeveloperDiagnostics|useRelegatedClubRaids|useSubtabTelemetry)\.ts|utils[\\/](?:emptyStateCopy|listWindow|playerCopyCatalog)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-ui';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-status-pill',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (/[\\/]src[\\/]components[\\/]StatusPillOverflow\.tsx$/.test(moduleId)) {
                    return 'shared-lazy-status-pill';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-compare',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:BulkSelectionBar|mobile[\\/]QuickCompareSheet|charts[\\/]MultiPlayerComparisonChart|recruitment[\\/]SelectionCompareDock|HeadToHeadPanel)\.tsx|utils[\\/](?:comparisonPlayerNormalizer|playerComparisonEngine|headToHeadViewHelpers|headToHeadComparison)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-compare';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-squad-controls',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:filters[\\/]PlayerFilterControls|mobile[\\/]MobilePlayerCard|recruitment[\\/]LazySelectionCompareDock)\.tsx|utils[\\/]mobilePlayerCardSignals\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-squad-controls';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-squad-views',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]charts[\\/](?:WageValueAndPulseCharts|MatchXgMomentumChart|RollingXgTrendChart)\.tsx|utils[\\/]mobileAnalyticsSelectors\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-squad-views';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-squad-training',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]components[\\/](?:squad[\\/](?:SquadTrainingView|IndividualTrainingAuditPanel)\.tsx|(?:MentoringOptimizerCard|MentoringInfluenceMap|MentoringMarketFinder|CaptaincyAuditPanel)\.tsx)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-squad-training';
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
                    /[\\/]src[\\/]components[\\/](?:MatchPrepCard|MatchdayCompanionView|PlayVsInstructionsCard|LastMatchTacticBlueprintCard)\.tsx$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-tactics-subtabs';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-set-piece-editor',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (/[\\/]src[\\/]utils[\\/]setPieceEditor\.ts$/.test(moduleId)) {
                    return 'shared-lazy-set-piece-editor';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-tactics-set-pieces',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (/[\\/]src[\\/]components[\\/]SetPiecesAndTraining\.tsx$/.test(moduleId)) {
                    return 'lazy-tactics-set-pieces';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-tactics-drawers',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]pitch[\\/](?:FormationFitRetrainingDrawer|PitchPositionCoverSheet|RoleWeightEditorDrawer)\.tsx|utils[\\/](?:formationRanker|pitchShortlistCover)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-tactics-drawers';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-staff-subtabs',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]staff[\\/](?:HireTargetsPanel|JobMarketPanel)\.tsx|utils[\\/](?:staffHireTargets|jobMarketAdvisor)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-staff-subtabs';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-fmf-set-piece-codec',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/]fmfSetPieceExporter\.ts$/.test(moduleId) ||
                    /[\\/]node_modules[\\/]fzstd[\\/]/.test(moduleId)
                  ) {
                    return 'lazy-fmf-set-piece-codec';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-transfers-shortlist',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]recruitment[\\/](?:ShortlistView|ShortlistFilterDrawer|ShortlistSwitcherStrip)\.tsx|utils[\\/](?:shortlistFilterEngine|shortlistFilterPresets)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-transfers-shortlist';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-transfers-overlays',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:recruitment[\\/](?:FindSimilarReplacementsDrawer|ReplacementCompareOverlay|SquadAdviceView|AgentQuoteEditorModal)\.tsx|ScoutTargetDetailModal\.tsx)|utils[\\/]scoutTargetFromPlayer\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-transfers-overlays';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-knowledge-base-tabs',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]components[\\/](?:knowledge-base[\\/](?:KnowledgeBaseRolesTab|KnowledgeBasePlaybookTab)|playbook[\\/]PersonalPlaybookManager)\.tsx$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-knowledge-base-tabs';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-transfer-decision-queues',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:recruitment[\\/](?:ContractExpiryCentre|ContractHorizonView|LoanStrategyView|LoanWatchSection|PositionalDepthView)|RelegatedClubRaidsTab)\.tsx|utils[\\/]relegatedClubRaids\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-transfer-decision-queues';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-analyst-grounding',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:shortlistAnalystContext|analystRecruitmentHelpers)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-analyst-grounding';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-analyst-context',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]utils[\\/](?:analystPayloadCore|analystResponse|tacticalAnalystContextAsync|fmfShortlistExporter)\.ts$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-analyst-context';
                  }
                  return null;
                },
              },
              {
                debugName: 'MobileClubHome',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]shell[\\/]MobileClubHome\.tsx|hooks[\\/]useManagerActionRadar\.ts|utils[\\/](?:mobileClubHomeSummary|managerActionRadar)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'MobileClubHome';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-analyst-panels',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]components[\\/]analyst[\\/](?:AnalystChatFeed|AnalystLevelPicker|ManagerActionRadarCard|NextMatchBriefingCard)\.tsx$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-analyst-panels';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-backup-transfer',
                includeDependenciesRecursively: false,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:services[\\/](?:fmBackup|companionStores)\.ts|hooks[\\/]backupTransferRuntime\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-backup-transfer';
                  }
                  return null;
                },
              },
              {
                debugName: 'shared-lazy-league-projections',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:utils[\\/]leagueProjections\.ts|components[\\/](?:PoissonMatchOddsBlock|FixtureRunInStrip)\.tsx)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'shared-lazy-league-projections';
                  }
                  return null;
                },
              },
              {
                debugName: 'LeagueReportPanel',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:LeagueReportPanel|LeagueTrajectoryChart)\.tsx|utils[\\/]divisionComparison\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'LeagueReportPanel';
                  }
                  return null;
                },
              },
              {
                debugName: 'SaveSnapshotDiffPanel',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]SaveSnapshotDiffPanel\.tsx|utils[\\/]decisionImpact\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'SaveSnapshotDiffPanel';
                  }
                  return null;
                },
              },
              {
                debugName: 'SeasonRecapAwardsCard',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (/[\\/]src[\\/]components[\\/]SeasonRecapAwardsCard\.tsx$/.test(moduleId)) {
                    return 'SeasonRecapAwardsCard';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-season-recap-panels',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/](?:ManagerReportCardPanel|SeasonDataGraphicsPanel|SeasonPlayerSpotlightPanel)\.tsx|utils[\\/](?:managerReportCard|seasonDataGraphics)\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-season-recap-panels';
                  }
                  return null;
                },
              },
              {
                debugName: 'SaveChroniclePanel',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/](?:components[\\/]SaveChroniclePanel\.tsx|utils[\\/]saveChronicle\.ts|services[\\/]chronicleStorage\.ts|hooks[\\/]useChronicleStorage\.ts)$/.test(
                      moduleId,
                    )
                  ) {
                    return 'SaveChroniclePanel';
                  }
                  return null;
                },
              },
              {
                debugName: 'lazy-hub-save-status',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]components[\\/](?:ClubGovernanceBanner|LiveFmSaveProofCard)\.tsx$/.test(
                      moduleId,
                    )
                  ) {
                    return 'lazy-hub-save-status';
                  }
                  return null;
                },
              },
              {
                debugName: 'BackupRestoreConfirmModal',
                includeDependenciesRecursively: false,
                minSize: 0,
                name(moduleId) {
                  if (
                    /[\\/]src[\\/]components[\\/](?:BackupRestoreConfirmModal|ClearSavedDataModal|DestructiveConfirmModalShell|shell[\\/]DesktopPrivacyDiagnostics)\.tsx$/.test(
                      moduleId,
                    )
                  ) {
                    return 'BackupRestoreConfirmModal';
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
