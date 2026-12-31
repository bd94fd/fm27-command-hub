#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { PERFORMANCE_BUDGETS, evaluateBundleBudget } from '../src/utils/performanceBudget.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const distDir = path.join(repoRoot, 'dist');
const indexPath = path.join(distDir, 'index.html');

if (!fs.existsSync(indexPath)) {
  console.error('dist/index.html is missing. Run `npm run build` before the budget check.');
  process.exit(1);
}

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(fullPath) : [fullPath];
  });
}

const gzipCache = new Map();
function gzipBytes(filePath) {
  if (!gzipCache.has(filePath)) {
    gzipCache.set(filePath, zlib.gzipSync(fs.readFileSync(filePath), { level: 9 }).length);
  }
  return gzipCache.get(filePath);
}

const files = walk(distDir);
const runtimeFiles = files.filter((filePath) => !filePath.endsWith('.map'));
const jsFiles = runtimeFiles.filter((filePath) => filePath.endsWith('.js'));
const appJsFiles = jsFiles.filter((filePath) => filePath.startsWith(path.join(distDir, 'assets')));
const fontFiles = runtimeFiles.filter((filePath) => filePath.endsWith('.woff2'));

const indexHtml = fs.readFileSync(indexPath, 'utf8');
const referencedFiles = [...indexHtml.matchAll(/\b(?:src|href)="([^"]+)"/g)]
  .map((match) => match[1])
  .filter((url) => url.startsWith('/') && !url.startsWith('//'))
  .map((url) => path.join(distDir, url.slice(1).split('?')[0]))
  .filter((filePath) => fs.existsSync(filePath));

const initialJsFiles = [...new Set(referencedFiles.filter((filePath) => filePath.endsWith('.js')))];
const initialCssFiles = [
  ...new Set(referencedFiles.filter((filePath) => filePath.endsWith('.css'))),
];
const initialJsGzip = initialJsFiles.reduce((total, filePath) => total + gzipBytes(filePath), 0);
const initialCssGzip = initialCssFiles.reduce((total, filePath) => total + gzipBytes(filePath), 0);
const initialFiles = new Set(initialJsFiles);
const asyncJsGzip = appJsFiles
  .filter((filePath) => !initialFiles.has(filePath))
  .map((filePath) => gzipBytes(filePath));

const swPath = path.join(distDir, 'sw.js');
const precacheEntries = fs.existsSync(swPath)
  ? new Set(
      [...fs.readFileSync(swPath, 'utf8').matchAll(/url:"([^"]+)"/g)].map((match) => match[1]),
    ).size
  : 0;

const measurement = {
  totalDistBytes: runtimeFiles.reduce((total, filePath) => total + fs.statSync(filePath).size, 0),
  totalJsGzipBytes: appJsFiles.reduce((total, filePath) => total + gzipBytes(filePath), 0),
  entryJsGzipBytes: initialJsGzip,
  initialCssGzipBytes: initialCssGzip,
  initialShellGzipBytes: gzipBytes(indexPath) + initialJsGzip + initialCssGzip,
  largestAsyncJsGzipBytes: asyncJsGzip.length > 0 ? Math.max(...asyncJsGzip) : 0,
  fontBytes: fontFiles.reduce((total, filePath) => total + fs.statSync(filePath).size, 0),
  precacheEntries,
};

const { bundle } = PERFORMANCE_BUDGETS;
const rows = [
  ['total dist size', measurement.totalDistBytes, bundle.totalDistBytes, 'bytes'],
  ['app JavaScript (gzip)', measurement.totalJsGzipBytes, bundle.totalJsGzipBytes, 'bytes'],
  ['initial JavaScript (gzip)', measurement.entryJsGzipBytes, bundle.entryJsGzipBytes, 'bytes'],
  ['initial CSS (gzip)', measurement.initialCssGzipBytes, bundle.initialCssGzipBytes, 'bytes'],
  [
    'initial shell transfer (gzip)',
    measurement.initialShellGzipBytes,
    bundle.initialShellGzipBytes,
    'bytes',
  ],
  [
    'largest lazy JavaScript chunk (gzip)',
    measurement.largestAsyncJsGzipBytes,
    bundle.largestAsyncJsGzipBytes,
    'bytes',
  ],
  ['font files', measurement.fontBytes, bundle.fontBytes, 'bytes'],
  ['service-worker precache entries', measurement.precacheEntries, bundle.precacheEntries, 'count'],
];

function format(value, unit) {
  if (unit === 'count') return String(value);
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  return `${(value / 1024).toFixed(1)} KiB`;
}

for (const [name, value, limit, unit] of rows) {
  console.log(`${name.padEnd(38)} ${format(value, unit).padStart(10)} / ${format(limit, unit)}`);
}

const violations = evaluateBundleBudget(measurement);

const assetsDir = path.join(distDir, 'assets');
if (fs.existsSync(assetsDir)) {
  const assetJsNames = fs.readdirSync(assetsDir).filter((name) => name.endsWith('.js'));
  const staticAdj = new Map();
  for (const name of assetJsNames) {
    const code = fs.readFileSync(path.join(assetsDir, name), 'utf8');
    const deps = [
      ...[...code.matchAll(/from\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
      ...[...code.matchAll(/import\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]),
    ];
    staticAdj.set(name, [...new Set(deps)]);
  }
  const getClosure = (start) => {
    const visited = new Set();
    const stack = [start];
    while (stack.length > 0) {
      const current = stack.pop();
      if (visited.has(current)) continue;
      visited.add(current);
      for (const next of staticAdj.get(current) ?? []) {
        if (!visited.has(next)) stack.push(next);
      }
    }
    return [...visited];
  };
  const indexChunk = assetJsNames.find((name) => name.startsWith('index-'));
  const entryClosure = new Set(indexChunk ? getClosure(indexChunk) : []);

  // R359/R697: Guard the thin root entry closure so Hub shell, boot schemas, storage, icons, and error recovery stay lazy.
  const SPLIT_CORE_DOMAIN_PATTERNS = [
    /^shared-lazy-mentoring-engine-/,
    /^shared-lazy-knowledge-base-/,
    /^shared-lazy-training-planner-/,
    /^shared-lazy-tactical-depth-/,
    /^shared-lazy-playbook-/,
  ];
  const SPLIT_FINANCES_STAFF_PATTERNS = [
    /^shared-lazy-staff-/,
    /^shared-lazy-finances-/,
    /^shared-lazy-wage-projections-/,
  ];
  const SPLIT_TACTICS_DATA_PATTERNS = [
    /^shared-lazy-tactics-binary-/,
    /^shared-lazy-tactics-solver-/,
  ];
  const ROOT_ENTRY_MAX_BYTES = 115 * 1024;
  const ROOT_ENTRY_FORBIDDEN = [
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
    ...SPLIT_CORE_DOMAIN_PATTERNS,
  ];
  const entryClosureList = [...entryClosure];
  const entryClosureGzip = entryClosureList.reduce(
    (sum, name) => sum + gzipBytes(path.join(assetsDir, name)),
    0,
  );
  console.log(
    `${'root entry transitive closure'.padEnd(38)} ${format(entryClosureGzip, 'bytes').padStart(10)} (${entryClosureList.length} ch) / ${format(ROOT_ENTRY_MAX_BYTES, 'bytes')}`,
  );
  if (entryClosureGzip > ROOT_ENTRY_MAX_BYTES) {
    violations.push(
      `root entry transitive closure ${format(entryClosureGzip, 'bytes')} exceeds budget ${format(ROOT_ENTRY_MAX_BYTES, 'bytes')}`,
    );
  }
  const leakedInEntry = entryClosureList.filter((name) =>
    ROOT_ENTRY_FORBIDDEN.some((re) => re.test(name)),
  );
  if (leakedInEntry.length > 0) {
    violations.push(
      `root entry transitive closure leaked lazy chunks: ${leakedInEntry.join(', ')}`,
    );
  }

  // R359: Guard the lazy Hub shell boot closure (CommandHubApp) and keep rare/mobile-only modules out.
  const commandHubChunk = assetJsNames.find((name) => name.startsWith('CommandHubApp-'));
  if (!commandHubChunk) {
    violations.push('expected standalone lazy chunk matching CommandHubApp-*.js in dist/assets');
  }
  const hubBootClosure = new Set(
    commandHubChunk ? [...entryClosure, ...getClosure(commandHubChunk)] : [...entryClosure],
  );
  if (commandHubChunk) {
    // R359/R459/R491/R494/R495/R566/R578/R580/R582/R600/R604/R641/R668/R669/R671/R672/R697/R788: Hub boot closure uses dedicated hub-boot-schemas and lucide-boot-icons (17 boot icons + runtime helpers) while keeping 12 feature schemas and 107 lazy icons off the boot path.
    // R886: +~80 B gzip in hub boot closure from syncing direct npm deps (vite 8.4.6, @vitejs/plugin-react 6.4.0, lucide-react 1.96.0, posthog-js 1.467.13); 167 KiB preserves ~1.9 KiB Node 26 GITHUB_SHA headroom.
    // Decode-target privacy notice copy (`analystCloudServerDecodeNotice` + `getAnalystCloudNotice` in `privacyCopy.ts` / `hub-shared-core`) pushed hub boot closure just over 167.0 KiB; raise minimally to 168 KiB with GITHUB_SHA headroom.
    const HUB_BOOT_MAX_BYTES = 168 * 1024;
    const HUB_BOOT_FORBIDDEN = [
      /^AppOverlays-/,
      /^MobileClubHome-/,
      /^SharedReportView-/,
      /^SaveLibraryDrawer-/,
      /^saveLibraryRuntime-/,
      /^lucide-lazy-icons-/,
      /^lazy-error-recovery-/,
      /^lazy-backup-transfer-/,
      /^lazy-hub-cards-/,
      /^fmSaveImportRuntime-/,
      /^shared-lazy-store-schemas-/,
      /^shared-lazy-save-runtime-/,
      /^shared-lazy-save-cache-/,
      /^shared-lazy-ui-/,
      /^offlineBriefing(?:Engine|Async)-/,
      ...SPLIT_CORE_DOMAIN_PATTERNS,
    ];
    const hubBootList = [...hubBootClosure];
    const hubBootTotalGzip = hubBootList.reduce(
      (sum, name) => sum + gzipBytes(path.join(assetsDir, name)),
      0,
    );
    const hubBootInc = hubBootList.filter((name) => !entryClosure.has(name));
    const hubBootIncGzip = hubBootInc.reduce(
      (sum, name) => sum + gzipBytes(path.join(assetsDir, name)),
      0,
    );
    console.log(
      `${'hub boot: CommandHubApp'.padEnd(38)} ${format(hubBootIncGzip, 'bytes').padStart(10)} inc (${hubBootInc.length} ch) · ${format(hubBootTotalGzip, 'bytes')} total (${hubBootList.length} ch) / ${format(HUB_BOOT_MAX_BYTES, 'bytes')} total`,
    );
    if (hubBootTotalGzip > HUB_BOOT_MAX_BYTES) {
      violations.push(
        `hub boot closure ${format(hubBootTotalGzip, 'bytes')} exceeds budget ${format(HUB_BOOT_MAX_BYTES, 'bytes')}`,
      );
    }
    const leakedInHub = hubBootList.filter((name) =>
      HUB_BOOT_FORBIDDEN.some((re) => re.test(name)),
    );
    if (leakedInHub.length > 0) {
      violations.push(`hub boot closure leaked deferred chunks: ${leakedInHub.join(', ')}`);
    }

    // R749: Fail if any chunk statically reverse-imports CommandHubApp-*.js.
    const reverseImporters = assetJsNames.filter(
      (name) => name !== commandHubChunk && (staticAdj.get(name) ?? []).includes(commandHubChunk),
    );
    if (reverseImporters.length > 0) {
      violations.push(
        `chunks statically reverse-import ${commandHubChunk}: ${reverseImporters.join(', ')}`,
      );
    }
  }

  // R359/R467: Guard SharedReportView so share links stay lean and never pull CommandHubApp, heavy UI, or Hub storage.
  const sharedReportChunk = assetJsNames.find((name) => name.startsWith('SharedReportView-'));
  if (!sharedReportChunk) {
    violations.push('expected standalone lazy chunk matching SharedReportView-*.js in dist/assets');
  } else {
    // R871: Split share-core-primitives, share-table-tab-primitives, and lucide-share-icons (~20.7 KiB baseline, <25 KiB target).
    const SHARE_VIEW_MAX_INC_BYTES = 24 * 1024;
    const shareClosure = getClosure(sharedReportChunk);
    const shareTotalGzip = shareClosure.reduce(
      (sum, name) => sum + gzipBytes(path.join(assetsDir, name)),
      0,
    );
    const shareInc = shareClosure.filter((name) => !entryClosure.has(name));
    const shareIncGzip = shareInc.reduce(
      (sum, name) => sum + gzipBytes(path.join(assetsDir, name)),
      0,
    );
    console.log(
      `${'share-view: SharedReportView'.padEnd(38)} ${format(shareIncGzip, 'bytes').padStart(10)} inc (${shareInc.length} ch) · ${format(shareTotalGzip, 'bytes')} total (${shareClosure.length} ch) / ${format(SHARE_VIEW_MAX_INC_BYTES, 'bytes')} inc`,
    );
    if (shareIncGzip > SHARE_VIEW_MAX_INC_BYTES) {
      violations.push(
        `share-view: SharedReportView incremental closure ${format(shareIncGzip, 'bytes')} exceeds budget ${format(SHARE_VIEW_MAX_INC_BYTES, 'bytes')}`,
      );
    }
    const SHARE_FORBIDDEN = [
      /^CommandHubApp-/,
      /^hub-shared-core-/,
      /^hub-shared-storage-/,
      /^hub-boot-schemas-/,
      /^lucide-lazy-icons-/,
      /^MobileClubHome-/,
      /^lazy-error-recovery-/,
      /^lazy-backup-transfer-/,
      /^shared-lazy-save-runtime-/,
      /^shared-lazy-save-cache-/,
      /^saveDataQuality-/,
      /^shared-lazy-ui-primitives-/,
      /^shared-lazy-ui-(?!primitives-)/,
      /^shared-lazy-core-utils-/,
      ...SPLIT_CORE_DOMAIN_PATTERNS,
      ...SPLIT_TACTICS_DATA_PATTERNS,
      ...SPLIT_FINANCES_STAFF_PATTERNS,
      /^postDealBudgetLedger-/,
      /^shared-lazy-report-export-/,
      /^shared-lazy-chronicle-export-/,
      /^squadViewHelpers-/,
      /^offlineBriefing(?:Engine|Async)-/,
    ];
    const leakedInShare = shareClosure.filter((name) =>
      SHARE_FORBIDDEN.some((re) => re.test(name)),
    );
    if (leakedInShare.length > 0) {
      violations.push(
        `share-view: SharedReportView transitive closure leaked Hub chunks: ${leakedInShare.join(', ')}`,
      );
    }
  }

  for (const retiredPrefix of [
    'shared-lazy-analysis-engines-',
    'shared-lazy-sheets-',
    'lazy-hub-cards-',
    'lazy-transfers-subtabs-',
    'shared-lazy-finances-staff-',
    'shared-lazy-tactics-data-',
  ]) {
    const retired = assetJsNames.find((name) => name.startsWith(retiredPrefix));
    if (retired) {
      violations.push(`retired coupled manual chunk reappeared: ${retired}`);
    }
  }

  const forbiddenDomainInUi = [
    /^shared-lazy-core-utils-/,
    ...SPLIT_CORE_DOMAIN_PATTERNS,
    /^shared-lazy-analysis-engines-/,
    /^shared-lazy-report-export-/,
    /^shared-lazy-chronicle-export-/,
    /^shared-lazy-recruitment-engines-/,
    /^shared-lazy-player-analytics-/,
    /^shared-lazy-compare-/,
    /^shared-lazy-sheets-/,
    ...SPLIT_TACTICS_DATA_PATTERNS,
    /^shared-lazy-save-utils-/,
    /^shared-lazy-save-runtime-/,
    /^shared-lazy-save-cache-/,
    /^saveDataQuality-/,
    ...SPLIT_FINANCES_STAFF_PATTERNS,
    /^postDealBudgetLedger-/,
    /^offlineBriefing(?:Engine|Async)-/,
    /^squadViewHelpers-/,
    /^transferAudit-/,
    /^fm27-roles-data-/,
  ];

  // R467: Keep shared-lazy-ui-primitives strictly one-directional (never imports shared-lazy-ui or domain chunks).
  const sharedLazyUiPrimitivesChunk = assetJsNames.find((name) =>
    name.startsWith('shared-lazy-ui-primitives-'),
  );
  if (!sharedLazyUiPrimitivesChunk) {
    violations.push(
      'expected standalone lazy chunk matching shared-lazy-ui-primitives-*.js in dist/assets',
    );
  } else {
    const primitivesClosure = getClosure(sharedLazyUiPrimitivesChunk);
    const primitivesGzip = primitivesClosure.reduce(
      (sum, name) => sum + gzipBytes(path.join(assetsDir, name)),
      0,
    );
    console.log(
      `${'shared-lazy-ui-primitives closure'.padEnd(38)} ${format(primitivesGzip, 'bytes').padStart(10)} (${primitivesClosure.length} chunks)`,
    );
    const leakedInPrimitives = primitivesClosure.filter((name) =>
      [/^shared-lazy-ui-(?!primitives-)/, ...forbiddenDomainInUi].some((re) => re.test(name)),
    );
    if (leakedInPrimitives.length > 0) {
      violations.push(
        `shared-lazy-ui-primitives transitive closure pulled heavy UI or domain chunks: ${leakedInPrimitives.join(', ')}`,
      );
    }
  }

  const sharedLazyUiChunk = assetJsNames.find((name) =>
    /^shared-lazy-ui-(?!primitives-)/.test(name),
  );
  if (sharedLazyUiChunk) {
    const uiClosure = getClosure(sharedLazyUiChunk);
    const uiGzip = uiClosure.reduce((sum, name) => sum + gzipBytes(path.join(assetsDir, name)), 0);
    console.log(
      `${'shared-lazy-ui transitive closure'.padEnd(38)} ${format(uiGzip, 'bytes').padStart(10)} (${uiClosure.length} chunks)`,
    );
    const leaked = uiClosure.filter((name) => forbiddenDomainInUi.some((re) => re.test(name)));
    if (leaked.length > 0) {
      violations.push(
        `shared-lazy-ui transitive closure pulled domain chunks: ${leaked.join(', ')}`,
      );
    }
  }

  const OVERLAY_CHUNK_PATTERNS = [
    /^BackupRestoreConfirmModal-/,
    /^ShareReportModal-/,
    /^StaffDetailModal-/,
    /^CommandPaletteModal-/,
    /^MobileMoreSheet-/,
  ];
  const LIGHTWEIGHT_OVERLAY_MAX_INC_BYTES = 50 * 1024;
  const LIGHTWEIGHT_OVERLAY_FORBIDDEN_BASE = [
    /^offlineBriefing(?:Engine|Async)-/,
    /^shared-lazy-compare-/,
    /^shared-lazy-sheets-/,
    /^shared-lazy-analysis-engines-/,
    /^shared-lazy-report-export-/,
    /^shared-lazy-recruitment-engines-/,
    /^shared-lazy-player-analytics-/,
    /^shared-lazy-core-utils-/,
    ...SPLIT_CORE_DOMAIN_PATTERNS,
    ...SPLIT_TACTICS_DATA_PATTERNS,
    ...SPLIT_FINANCES_STAFF_PATTERNS,
    /^postDealBudgetLedger-/,
    /^shared-lazy-save-cache-/,
    /^squadViewHelpers-/,
    /^transferAudit-/,
    /^fm27-roles-data-/,
  ];

  const closureGuards = [
    {
      label: 'view: MobileClubHome',
      prefix: 'MobileClubHome-',
      // R788: +~8.0 KiB incremental shift from lucide-lazy-icons moving out of Hub boot closure.
      // R801: +~1.0 KiB from shared 7-domain Manager Action Radar selector + per-save dismissal/restore.
      // R823: Decoupled from shared-lazy-ui by moving IconButton to hub-shared-core and onboardingCopy to hub-shared-storage (-35.8 KiB inc).
      maxIncrementalGzipBytes: 36 * 1024,
      forbidden: [
        /^shared-lazy-ui-/,
        /^shared-lazy-core-utils-/,
        ...SPLIT_FINANCES_STAFF_PATTERNS,
        /^postDealBudgetLedger-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^bestXiSolver-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'overlay: BackupRestoreConfirmModal',
      prefix: 'BackupRestoreConfirmModal-',
      maxIncrementalGzipBytes: LIGHTWEIGHT_OVERLAY_MAX_INC_BYTES,
      forbidden: [
        ...LIGHTWEIGHT_OVERLAY_FORBIDDEN_BASE,
        ...OVERLAY_CHUNK_PATTERNS.filter((re) => !re.test('BackupRestoreConfirmModal-')),
      ],
    },
    {
      label: 'overlay: MobileMoreSheet',
      prefix: 'MobileMoreSheet-',
      // R788: +~8.0 KiB incremental shift from lucide-lazy-icons moving out of Hub boot closure.
      maxIncrementalGzipBytes: 28 * 1024,
      forbidden: [
        ...LIGHTWEIGHT_OVERLAY_FORBIDDEN_BASE,
        /^shared-lazy-ui-(?!primitives-)/,
        /^bestXiSolver-/,
        ...OVERLAY_CHUNK_PATTERNS.filter((re) => !re.test('MobileMoreSheet-')),
      ],
    },
    {
      label: 'overlay: ShareReportModal',
      prefix: 'ShareReportModal-',
      maxIncrementalGzipBytes: 98 * 1024,
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-ui-(?!primitives-)/,
        /^shared-lazy-compare-/,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        /^saveDataQuality-/,
        /^shared-lazy-squad-views-/,
        /^squadViewHelpers-/,
        /^lazy-analyst-panels-/,
        /^lazy-transfers-shortlist-/,
        /^lazy-transfers-overlays-/,
        ...OVERLAY_CHUNK_PATTERNS.filter((re) => !re.test('ShareReportModal-')),
      ],
    },
    {
      label: 'overlay: StaffDetailModal',
      prefix: 'StaffDetailModal-',
      maxIncrementalGzipBytes: 82 * 1024,
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-ui-(?!primitives-)/,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^squadViewHelpers-/,
        /^shared-lazy-compare-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        /^saveDataQuality-/,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-player-analytics-/,
        ...OVERLAY_CHUNK_PATTERNS.filter((re) => !re.test('StaffDetailModal-')),
      ],
    },
    {
      label: 'overlay: CommandPaletteModal',
      prefix: 'CommandPaletteModal-',
      // R788: +~8.0 KiB incremental shift from lucide-lazy-icons moving out of Hub boot closure.
      maxIncrementalGzipBytes: 39 * 1024,
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-ui-(?!primitives-)/,
        /^shared-lazy-core-utils-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...SPLIT_FINANCES_STAFF_PATTERNS,
        /^postDealBudgetLedger-/,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^squadViewHelpers-/,
        /^bestXiSolver-/,
        /^fm27-roles-data-/,
        /^shared-lazy-compare-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^saveDataQuality-/,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-player-analytics-/,
        ...OVERLAY_CHUNK_PATTERNS.filter((re) => !re.test('CommandPaletteModal-')),
      ],
    },
    {
      label: 'overlay: DemoModeBanner',
      prefix: 'DemoModeBanner-',
      maxIncrementalGzipBytes: LIGHTWEIGHT_OVERLAY_MAX_INC_BYTES,
      forbidden: [
        ...LIGHTWEIGHT_OVERLAY_FORBIDDEN_BASE,
        /^lazy-hub-cards-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-ui-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'overlay: PwaStatusBanners',
      prefix: 'PwaStatusBanners-',
      // R788: +~8.0 KiB incremental shift from lucide-lazy-icons moving out of Hub boot closure.
      maxIncrementalGzipBytes: 24 * 1024,
      forbidden: [
        ...LIGHTWEIGHT_OVERLAY_FORBIDDEN_BASE,
        /^lazy-hub-cards-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-ui-(?!primitives-)/,
        /^bestXiSolver-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'overlay: HubAccessModal',
      prefix: 'HubAccessModal-',
      maxIncrementalGzipBytes: LIGHTWEIGHT_OVERLAY_MAX_INC_BYTES,
      forbidden: [
        ...LIGHTWEIGHT_OVERLAY_FORBIDDEN_BASE,
        /^lazy-hub-cards-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-ui-(?!primitives-)/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'tab: TacticalWarRoom',
      prefix: 'TacticalWarRoom-',
      // Split shared-lazy-tactics-data into binary/solver chunks (-20.4 KiB inc; ~134.1 KiB baseline).
      maxIncrementalGzipBytes: 150 * 1024,
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-tactics-binary-/,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-compare-/,
        /^headToHeadComparison-/,
        /^lazy-fmf-set-piece-codec-/,
        /^SetPieceImportAuditDrawer-/,
        /^recruitmentHelpers-/,
        /^shared-lazy-squad-controls-/,
        /^lazy-tactics-drawers-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'tab: RecruitmentWorkspace',
      prefix: 'RecruitmentWorkspace-',
      // R820: +0.1 KiB inc for on-demand Club Finances drawer prop and full-width Shortlist layout.
      // R823: Redirected formatter-only squadViewHelpers imports and contractExpiryCentre staffRatings import (-32.9 KiB inc; ~4.8 KiB CI headroom over 193.2 KiB).
      // R874: +~10 B gzip in shared-lazy-ui-primitives from default StatusBadge wrapping (`text-left`) after R873 filled remaining headroom to 198.0 KiB.
      maxIncrementalGzipBytes: 199 * 1024,
      forbidden: [
        /^squadViewHelpers-/,
        /^fmSyncEngine-/,
        /^shared-lazy-guidance-/,
        /^shared-lazy-staff-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^bestXiSolver-/,
        /^shared-lazy-save-utils-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-mentoring-engine-/,
        /^shared-lazy-training-planner-/,
        /^shared-lazy-tactical-depth-/,
        /^shared-lazy-playbook-/,
        /^shared-lazy-knowledge-base-/,
        /^shared-lazy-analyst-grounding-/,
        /^lazy-transfer-decision-queues-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'tab: SquadAnalyticsTable',
      prefix: 'SquadAnalyticsTable-',
      maxIncrementalGzipBytes: 194 * 1024,
      forbidden: [
        /^fmSyncEngine-/,
        /^shared-lazy-guidance-/,
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-save-utils-/,
        /^saveDataQuality-/,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^bestXiSolver-/,
        /^shared-lazy-report-export-/,
        /^shareSummary-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-squad-views-/,
        /^lazy-analyst-panels-/,
        /^AutoSyncWorkspace-/,
        /^lazy-transfers-shortlist-/,
        /^lazy-transfers-overlays-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'tab: SquadAnalyticsView',
      prefix: 'SquadAnalyticsView-',
      maxIncrementalGzipBytes: 172 * 1024,
      forbidden: [
        /^squadViewHelpers-/,
        /^fmSyncEngine-/,
        /^shared-lazy-guidance-/,
        /^offlineBriefing(?:Engine|Async)-/,
        /^SquadAnalyticsTable-/,
        /^shared-lazy-compare-/,
        /^shared-lazy-player-analytics-/,
        /^bestXiPitch-/,
        /^shared-lazy-season-recap-/,
        /^formationCoords-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-save-utils-/,
        /^saveDataQuality-/,
        /^bestXiSolver-/,
        /^lazy-analyst-panels-/,
        /^AutoSyncWorkspace-/,
        /^lazy-transfers-shortlist-/,
        /^lazy-transfers-overlays-/,
        /^shared-lazy-mentoring-engine-/,
        /^shared-lazy-knowledge-base-/,
        /^shared-lazy-training-planner-/,
        /^shared-lazy-playbook-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'tab: PlayerDetailModal',
      prefix: 'PlayerDetailModal-',
      // R788: +~8.0 KiB incremental shift from lucide-lazy-icons moving out of Hub boot closure.
      maxIncrementalGzipBytes: 153 * 1024,
      forbidden: [
        /^squadViewHelpers-/,
        /^fmSyncEngine-/,
        /^shared-lazy-guidance-/,
        /^offlineBriefing(?:Engine|Async)-/,
        /^SquadAnalyticsTable-/,
        /^shared-lazy-squad-views-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-save-utils-/,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^bestXiSolver-/,
        /^saveDataQuality-/,
        /^lazy-analyst-panels-/,
        /^AutoSyncWorkspace-/,
        /^lazy-transfers-shortlist-/,
        /^lazy-transfers-overlays-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'tab: MatchLogArchive',
      prefix: 'MatchLogArchive-',
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-core-utils-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        /^shared-lazy-report-export-/,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-compare-/,
        /^shared-lazy-season-recap-/,
        /^formationCoords-/,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        ...SPLIT_FINANCES_STAFF_PATTERNS,
        /^postDealBudgetLedger-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^squadViewHelpers-/,
        /^transferAudit-/,
        /^fm27-roles-data-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'util: offlineBriefingEngine',
      prefix: 'offlineBriefingAsync-',
      // R600: +0.2 KiB from canonical 27-group FM27 team instruction catalog and OOP setting ranges in shared-lazy-tactics-data.
      // R601: +1.3 KiB from fifaEligibility.ts in shared-lazy-recruitment-engines (used by shortlistAnalystContext).
      // R676: tightened after removing barrel imports of squadViewHelpers and keeping shared-lazy-save-utils out.
      // R697: tightened after splitting mentoring, training planner, and tactical depth out of shared-lazy-core-utils.
      // R764: +~2.9 KiB from Post-Deal Budget Ledger in shared-lazy-finances-staff (imported via clubFinances).
      // R789: +~1.5 KiB multi-chunk gzip overhead from splitting shared-lazy-guidance and shared-lazy-analyst-grounding out of core-utils and recruitment-engines.
      // R794: +~0.2 KiB from storage-scoped same-tab transferPlan listener bus in shared-lazy-core-utils.
      // R809: +~5.0 KiB from shared R764 postDealBudgetLedger + R766 windowTransferPlanner parity in offline briefings (grouped into shared-lazy-recruitment-engines / shared-lazy-analyst-grounding with zero new precache entries).
      // R830: +~0.2 KiB from expanded FM27 accuracy guardrail clause/phase/hidden-attribute checks and paired CA/PA privacy patterns (shared-lazy-accuracy-check / shared-lazy-leaf-helpers).
      // R913: Split lean async entry point (offlineBriefingAsync) with dynamic domain loaders for fmSyncEngine, shared-lazy-staff, shared-lazy-knowledge-base, and fm27SaveCompatibility (-25.7 KiB inc).
      // Dynamic squadMedicalFitness loader + medical availability/training sharpness sentinel wiring (+~0.3 KiB inc).
      // R607: Centralized active-squad eligibility & incoming-loan guards + unmatched player_evaluation fallthrough preloading (`165.9 KiB` measured); raised `166 → 172 KiB` for ~6 KiB Node 22/26 CI gzip headroom.
      maxIncrementalGzipBytes: 172 * 1024,
      forbidden: [
        /^lazy-analyst-panels-/,
        /^AutoSyncWorkspace-/,
        /^lazy-transfers-shortlist-/,
        /^lazy-transfers-overlays-/,
        /^shared-lazy-squad-views-/,
        /^SquadAnalyticsTable-/,
        /^squadViewHelpers-/,
        /^shared-lazy-ui-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-save-utils-/,
        /^saveDataQuality-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-mentoring-engine-/,
        /^shared-lazy-training-planner-/,
        /^shared-lazy-tactical-depth-/,
        /^fmSyncEngine-/,
        /^shared-lazy-staff-/,
        /^shared-lazy-knowledge-base-/,
        /^fm27SaveCompatibility-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'hub-card: SaveCompatibilityPanel',
      prefix: 'SaveCompatibilityPanel-',
      maxIncrementalGzipBytes: 22 * 1024,
      forbidden: [
        /^lazy-hub-cards-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-core-utils-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-ui-(?!primitives-)/,
        /^squadViewHelpers-/,
        /^bestXiSolver-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'hub-card: DataQualityPanel',
      prefix: 'DataQualityPanel-',
      // R788: +~8.0 KiB incremental shift from lucide-lazy-icons moving out of Hub boot closure.
      maxIncrementalGzipBytes: 28 * 1024,
      forbidden: [
        /^lazy-hub-cards-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-core-utils-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-ui-(?!primitives-)/,
        /^squadViewHelpers-/,
        /^bestXiSolver-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'hub-card: FmUploadProgressCard',
      prefix: 'FmUploadProgressCard-',
      // R788: +~8.0 KiB incremental shift from lucide-lazy-icons moving out of Hub boot closure.
      maxIncrementalGzipBytes: 74 * 1024,
      forbidden: [
        /^lazy-hub-cards-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-core-utils-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^squadViewHelpers-/,
        /^bestXiSolver-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'hub-card: LeagueReportPanel',
      prefix: 'LeagueReportPanel-',
      // R788: Decoupled from clubFinances, postDealBudgetLedger, and staffRatings via shared-lazy-wage-projections.
      // R882: Restore ~2 KiB Node 26 GITHUB_SHA chunk-hash variance headroom after Player Leaders Fast Sync recovery (#1099) left incremental closure within 4 B of 96 KiB.
      maxIncrementalGzipBytes: 98 * 1024,
      forbidden: [
        /^lazy-hub-cards-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-core-utils-/,
        /^shared-lazy-finances-/,
        /^shared-lazy-staff-/,
        /^postDealBudgetLedger-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^squadViewHelpers-/,
        /^bestXiSolver-/,
        /^RivalSquadDrawer-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'panel: HubFinancesPanel',
      prefix: 'HubFinancesPanel-',
      // R764: +~5.5 KiB from Post-Deal Budget Ledger 3-stage strip, commitments table, and usePriorSnapshots hook.
      // R788: Decoupled from shared-lazy-staff (-6.6 KiB total) while lucide-lazy-icons shifted +7.9 KiB into incremental.
      maxIncrementalGzipBytes: 96 * 1024,
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-staff-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-chronicle-export-/,
        /^squadViewHelpers-/,
        /^bestXiSolver-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'panel: StaffDirectory',
      prefix: 'StaffDirectory-',
      // R788: Decoupled from shared-lazy-core-utils, fm27-roles-data, clubFinances, and postDealBudgetLedger.
      maxIncrementalGzipBytes: 92 * 1024,
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-core-utils-/,
        /^fm27-roles-data-/,
        /^shared-lazy-finances-/,
        /^shared-lazy-wage-projections-/,
        /^postDealBudgetLedger-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-chronicle-export-/,
        /^squadViewHelpers-/,
        /^bestXiSolver-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'panel: KnowledgeBasePanel',
      prefix: 'KnowledgeBasePanel-',
      // R789: Lazy-loaded roles & playbook tabs and decoupled fm27KnowledgeBase from shared-lazy-core-utils & store-schemas (-32.2 KiB inc).
      maxIncrementalGzipBytes: 86 * 1024,
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-ui-(?!primitives-)/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-core-utils-/,
        /^shared-lazy-store-schemas-/,
        /^shared-lazy-playbook-/,
        /^lazy-knowledge-base-tabs-/,
        /^shared-lazy-mentoring-engine-/,
        /^shared-lazy-training-planner-/,
        /^shared-lazy-tactical-depth-/,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-chronicle-export-/,
        /^squadViewHelpers-/,
        /^bestXiSolver-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'util: shared-lazy-report-export',
      prefix: 'shared-lazy-report-export-',
      // R788: Tightened after decoupling shared-lazy-finances-staff into domain-aligned chunks.
      maxIncrementalGzipBytes: 52 * 1024,
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-finances-/,
        /^shared-lazy-wage-projections-/,
        /^postDealBudgetLedger-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        /^saveDataQuality-/,
        /^squadViewHelpers-/,
        /^shared-lazy-ui-/,
        ...SPLIT_TACTICS_DATA_PATTERNS,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-compare-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'util: shared-lazy-recruitment-engines',
      prefix: 'shared-lazy-recruitment-engines-',
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-compare-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'util: shared-lazy-player-analytics',
      prefix: 'shared-lazy-player-analytics-',
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-compare-/,
        /^bestXiPitch-/,
        /^shared-lazy-season-recap-/,
        /^formationCoords-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'util: shared-lazy-compare',
      prefix: 'shared-lazy-compare-',
      forbidden: [
        /^squadViewHelpers-/,
        /^fmSyncEngine-/,
        /^shared-lazy-guidance-/,
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-player-analytics-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'util: shared-lazy-save-runtime',
      prefix: 'shared-lazy-save-runtime-',
      // R764: +~3.8 KiB from Post-Deal Budget Ledger in shared-lazy-finances-staff (imported via clubFinances).
      // Split shared-lazy-tactics-data into binary/solver chunks (-10.5 KiB inc; ~157.5 KiB baseline).
      maxIncrementalGzipBytes: 164 * 1024,
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-tactics-solver-/,
        /^shared-lazy-ui-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-player-analytics-/,
        /^shared-lazy-compare-/,
        ...SPLIT_CORE_DOMAIN_PATTERNS,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'panel: lazy-analyst-panels',
      prefix: 'lazy-analyst-panels-',
      // R788: Decoupled analystMarkdown.ts from shared-lazy-analyst-context (-~176 KiB incremental gzip).
      maxIncrementalGzipBytes: 110 * 1024,
      forbidden: [
        /^shared-lazy-analyst-context-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'util: shared-lazy-analyst-context',
      prefix: 'shared-lazy-analyst-context-',
      // R913: Split lean async entry point (tacticalAnalystContextAsync + analystPayloadCore) with dynamic loaders for 12 domain modules (-75.3 KiB inc, 29 -> 17 static chunks).
      maxIncrementalGzipBytes: 190 * 1024,
      forbidden: [
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-mentoring-engine-/,
        /^shared-lazy-season-recap-/,
        /^shared-lazy-tactical-depth-/,
        /^fmSyncEngine-/,
        /^shared-lazy-staff-/,
        /^shared-lazy-wage-projections-/,
        /^shared-lazy-knowledge-base-/,
        /^fm27SaveCompatibility-/,
        /^playerCardAnalysis-/,
        /^squadViewHelpers-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'panel: SeasonRecapAwardsCard',
      prefix: 'SeasonRecapAwardsCard-',
      // R789: Split from monolithic lazy-hub-journey; dynamic-imports report/chronicle exports and lazy-loads BestXiPitchCard.
      // R799: Adds ManagerReportCardPanel + SeasonDataGraphicsPanel + pure selectors grouped into existing chunks (+~8.4 KiB inc; zero precache increase).
      // R823: Lazy-loaded ManagerReportCardPanel & SeasonDataGraphicsPanel and decoupled initial overview from shared-lazy-ui (-31.2 KiB inc).
      // R906: Deferred managerReportCard & seasonDataGraphics out of eager overview path (~41.3 KiB inc baseline).
      maxIncrementalGzipBytes: 50 * 1024,
      forbidden: [
        /^shared-lazy-ui-(?!primitives-)/,
        /^lazy-season-recap-panels-/,
        /^managerReportCard-/,
        /^seasonDataGraphics-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-knowledge-base-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-player-analytics-/,
        /^SaveSnapshotDiffPanel-/,
        /^SaveChroniclePanel-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'panel: SaveChroniclePanel',
      prefix: 'SaveChroniclePanel-',
      // R789: Split from monolithic lazy-hub-journey; dynamic-imports report/chronicle exports and isolates from SaveSnapshotDiffPanel.
      // R883: +~2.5 KiB inc for All Clubs scope toggle, Road to Here progression strip, and selectCareerClubSpells.
      // R906: Split lazy BestXiPitchCard out of SaveChroniclePanel chunk and decoupled pure club-scope/date/storage helpers from shared-lazy-save-cache (~53.2 KiB inc baseline).
      maxIncrementalGzipBytes: 64 * 1024,
      forbidden: [
        /^shared-lazy-ui-(?!primitives-)/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-save-utils-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-knowledge-base-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^shared-lazy-player-analytics-/,
        /^SaveSnapshotDiffPanel-/,
        /^SeasonRecapAwardsCard-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'panel: SaveSnapshotDiffPanel',
      prefix: 'SaveSnapshotDiffPanel-',
      // R789: Isolated into its own Journey chunk so progression/role deps stay off Recap & Chronicle.
      // R871: Extracted scoring-free progressionArchiveStore and lazy-loaded AI briefing modules (~101.2 KiB baseline).
      maxIncrementalGzipBytes: 110 * 1024,
      forbidden: [
        /^shared-lazy-ui-(?!primitives-)/,
        /^shared-lazy-store-schemas-/,
        /^shared-lazy-core-utils-/,
        /^recruitmentHelpers-/,
        /^fm27-roles-data-/,
        /^shared-lazy-accuracy-check-/,
        /^shared-lazy-analyst-markdown-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-recruitment-engines-/,
        /^shared-lazy-knowledge-base-/,
        /^shared-lazy-report-export-/,
        /^shared-lazy-chronicle-export-/,
        /^SeasonRecapAwardsCard-/,
        /^SaveChroniclePanel-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'util: shared-lazy-chronicle-export',
      prefix: 'shared-lazy-chronicle-export-',
      // R788: Decoupled from finance, ledger, staff, and store-schema chunks via squadWageSubtotal leaf helper.
      // R789: Narrowed to click-only chronicleExport.ts (-24.2 KiB inc).
      // R799: Embeds 5 pure inline SVG renderers (seasonDataGraphicsSvg.ts) + Manager Report Card/Data Graphics export tables (+~8 KiB inc; decoupled from shared-lazy-ui).
      // R833: Adds Opponent Conquest & Nemesis summary to Season Recap HTML/Markdown exports (+~0.4 KiB inc).
      // R906: Split bestXiPitch out of shared-lazy-season-recap (~13.6 KiB inc baseline).
      maxIncrementalGzipBytes: 20 * 1024,
      forbidden: [
        /^shared-lazy-season-recap-/,
        /^shared-lazy-leaf-helpers-/,
        /^shared-lazy-save-runtime-/,
        ...SPLIT_FINANCES_STAFF_PATTERNS,
        /^postDealBudgetLedger-/,
        /^shared-lazy-store-schemas-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'util: shared-lazy-save-cache',
      prefix: 'shared-lazy-save-cache-',
      // R788: Decoupled from finance, ledger, staff, and store-schema chunks via squadWageSubtotal leaf helper.
      maxIncrementalGzipBytes: 40 * 1024,
      forbidden: [
        /^shared-lazy-save-runtime-/,
        ...SPLIT_FINANCES_STAFF_PATTERNS,
        /^postDealBudgetLedger-/,
        /^shared-lazy-store-schemas-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'lazy: lazy-transfers-shortlist',
      prefix: 'lazy-transfers-shortlist-',
      forbidden: [
        /^squadViewHelpers-/,
        /^fmSyncEngine-/,
        /^shared-lazy-guidance-/,
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-knowledge-base-/,
        /^shared-lazy-analyst-grounding-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'lazy: lazy-transfers-overlays',
      prefix: 'lazy-transfers-overlays-',
      forbidden: [
        /^squadViewHelpers-/,
        /^fmSyncEngine-/,
        /^shared-lazy-guidance-/,
        /^lazy-transfers-shortlist-/,
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        /^shared-lazy-knowledge-base-/,
        /^shared-lazy-analyst-grounding-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'lazy: RivalSquadDrawer',
      prefix: 'RivalSquadDrawer-',
      forbidden: [
        /^LeagueReportPanel-/,
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        ...SPLIT_FINANCES_STAFF_PATTERNS,
        /^postDealBudgetLedger-/,
        /^shared-lazy-store-schemas-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'lazy: lazy-tactics-drawers',
      prefix: 'lazy-tactics-drawers-',
      forbidden: [
        /^offlineBriefing(?:Engine|Async)-/,
        /^shared-lazy-save-runtime-/,
        /^shared-lazy-save-cache-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'lazy: lazy-player-detail-tabs',
      prefix: 'lazy-player-detail-tabs-',
      forbidden: [
        /^squadViewHelpers-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'lazy: lazy-transfer-decision-queues',
      prefix: 'lazy-transfer-decision-queues-',
      forbidden: [
        /^squadViewHelpers-/,
        /^fmSyncEngine-/,
        /^shared-lazy-guidance-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
    {
      label: 'lazy: lazy-squad-training',
      prefix: 'lazy-squad-training-',
      forbidden: [
        /^squadViewHelpers-/,
        /^offlineBriefing(?:Engine|Async)-/,
        ...OVERLAY_CHUNK_PATTERNS,
      ],
    },
  ];

  for (const guard of closureGuards) {
    const chunk = assetJsNames.find((name) => name.startsWith(guard.prefix));
    if (!chunk) {
      violations.push(`expected standalone lazy chunk matching ${guard.prefix}*.js in dist/assets`);
      continue;
    }
    const closure = getClosure(chunk);
    const totalGzip = closure.reduce((sum, name) => sum + gzipBytes(path.join(assetsDir, name)), 0);
    const incremental = closure.filter((name) => !hubBootClosure.has(name));
    const incGzip = incremental.reduce(
      (sum, name) => sum + gzipBytes(path.join(assetsDir, name)),
      0,
    );
    const limitSuffix = guard.maxIncrementalGzipBytes
      ? ` / ${format(guard.maxIncrementalGzipBytes, 'bytes')} inc`
      : '';
    console.log(
      `${guard.label.padEnd(38)} ${format(incGzip, 'bytes').padStart(10)} inc (${incremental.length} ch) · ${format(totalGzip, 'bytes')} total (${closure.length} ch)${limitSuffix}`,
    );
    if (guard.maxIncrementalGzipBytes && incGzip > guard.maxIncrementalGzipBytes) {
      violations.push(
        `${guard.label} incremental closure ${format(incGzip, 'bytes')} exceeds budget ${format(guard.maxIncrementalGzipBytes, 'bytes')}`,
      );
    }
    const leaked = closure.filter((name) => guard.forbidden.some((re) => re.test(name)));
    if (leaked.length > 0) {
      violations.push(`${guard.label} transitive closure leaked chunks: ${leaked.join(', ')}`);
    }
  }
}

if (violations.length > 0) {
  console.error('\nPerformance budget exceeded:');
  for (const violation of violations) console.error(`  ${violation}`);
  process.exit(1);
}

console.log(
  `\nok: bundle within budget (${appJsFiles.length} app JS chunks, ${precacheEntries} precached files)`,
);
