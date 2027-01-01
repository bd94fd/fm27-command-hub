#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Fast, dependency-free static drift check (`npm run check:app-map`).
 * Extracts live tabs and URL-mapped panels from `src/utils/navigationUrl.ts`,
 * global overlays from `src/components/shell/AppOverlays.tsx`, and Express API
 * endpoints from `server.ts`, `server/routes/fm27Routes.ts`, and
 * `server/routes/fmDecodeRoutes.ts`, and verifies they match `docs/app-map.json`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';

const DEFAULT_REPO_ROOT = resolve(import.meta.dirname, '..');
const MANIFEST_MODULE_PATH = join(import.meta.dirname, 'lib', 'browser-audit-manifest.mjs');
const manifestModule = existsSync(MANIFEST_MODULE_PATH)
  ? await import('./lib/browser-audit-manifest.mjs')
  : null;
const BROWSER_AUDIT_MANIFEST = manifestModule?.BROWSER_AUDIT_MANIFEST ?? null;
const checkAuditManifestParity = manifestModule?.checkAuditManifestParity ?? null;

/**
 * Shared dialog/modal primitives, root error boundaries, and lightweight inline
 * popovers/pickers that intentionally use `MobileSheetFrame`, `role="dialog"`,
 * or `aria-modal` without being standalone workspace-local overlays.
 */
export const WORKSPACE_OVERLAY_ALLOWLIST = new Set([
  'src/components/MobileSheetFrame.tsx',
  'src/components/DestructiveConfirmModalShell.tsx',
  'src/components/ui/SlideOverDrawerShell.tsx',
  'src/components/AppErrorBoundary.tsx',
  'src/components/AppErrorBoundaryFallback.tsx',
  'src/components/DetailEntitySwitcherBar.tsx',
  'src/components/AnchoredListboxPicker.tsx',
  'src/components/BulkSelectionBar.tsx',
  'src/components/recruitment/LazySelectionCompareDock.tsx',
  'src/components/MetricInfoPopover.tsx',
  'src/components/StatusPillOverflow.tsx',
  'src/components/meta/MetaRatingBadge.tsx',
  'src/components/mobile/MobileViewLensPicker.tsx',
  'src/components/shell/AppHeader.tsx',
  'src/components/squad/SquadCompareView.tsx',
]);

const OVERLAY_FILENAME_RE = /(?:Modal|Drawer|Sheet|Overlay|Dialog|Dock)$/;
const ROLE_DIALOG_RE = /\brole\s*=\s*['"]dialog['"]/;
const ARIA_MODAL_RE = /\baria-modal\b/;

function parseConstStringArray(source, constName) {
  const rx = new RegExp(
    `export\\s+const\\s+${constName}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*as\\s+const\\s*;`,
  );
  const match = source.match(rx);
  if (!match) {
    throw new Error(`Could not locate \`export const ${constName} = [...] as const;\``);
  }
  return [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
}

export function extractLiveNavigation(navigationSource) {
  const tabs = parseConstStringArray(navigationSource, 'NAV_TABS');
  const panelConstMap = new Map();

  for (const match of navigationSource.matchAll(
    /export\s+const\s+([A-Z0-9_]+_PANELS)\s*=\s*\[([\s\S]*?)\]\s*as\s+const\s*;/g,
  )) {
    const constName = match[1];
    const items = [...match[2].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    panelConstMap.set(constName, items);
  }

  const panelsByTabMatch = navigationSource.match(
    /const\s+PANELS_BY_TAB[\s\S]*?=\s*\{([\s\S]*?)\};/,
  );
  if (!panelsByTabMatch) {
    throw new Error('Could not locate `PANELS_BY_TAB` in src/utils/navigationUrl.ts');
  }

  const urlPanelsByTab = {};
  for (const tab of tabs) {
    urlPanelsByTab[tab] = [];
  }

  for (const entry of panelsByTabMatch[1].matchAll(/([a-zA-Z0-9_]+)\s*:\s*([A-Z0-9_]+)/g)) {
    const tabId = entry[1];
    const constName = entry[2];
    const panels = panelConstMap.get(constName);
    if (!panels) {
      throw new Error(`Unknown panel constant \`${constName}\` referenced by tab \`${tabId}\``);
    }
    urlPanelsByTab[tabId] = panels;
  }

  return { tabs, urlPanelsByTab };
}

export function extractLiveGlobalOverlays(overlaysSource) {
  const overlays = [];
  const rx = /const\s+([A-Z][A-Za-z0-9_]*)\s*=\s*(?:createRetryableLazy|lazy)\s*\(/g;
  for (const match of overlaysSource.matchAll(rx)) {
    overlays.push(match[1]);
  }
  return overlays;
}

export function extractApiMountPrefix(serverSource) {
  const fm27Mount = serverSource.match(/app\.use\(\s*['"]([^'"]+)['"]\s*,\s*createFm27Router\(/);
  const decodeMount = serverSource.match(
    /app\.use\(\s*['"]([^'"]+)['"]\s*,\s*createFmDecodeRouter\(/,
  );
  const fm27Prefix = fm27Mount ? fm27Mount[1] : '/api';
  const decodePrefix = decodeMount ? decodeMount[1] : '/api';
  return { fm27Prefix, decodePrefix };
}

export function extractRouterEndpoints(routeSource, mountPrefix) {
  const prefix = mountPrefix.endsWith('/') ? mountPrefix.slice(0, -1) : mountPrefix;
  const endpoints = [];
  const rx = /router\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g;
  for (const match of routeSource.matchAll(rx)) {
    const method = match[1].toUpperCase();
    const rawPath = match[2];
    const normalizedPath = rawPath.startsWith('/') ? `${prefix}${rawPath}` : `${prefix}/${rawPath}`;
    endpoints.push(`${method} ${normalizedPath}`);
  }
  return endpoints;
}

function diffSets(label, liveItems, docItems) {
  const liveSet = new Set(liveItems);
  const docSet = new Set(docItems);
  const missingFromDocs = [...liveSet].filter((item) => !docSet.has(item));
  const extraInDocs = [...docSet].filter((item) => !liveSet.has(item));
  const errors = [];

  if (missingFromDocs.length > 0) {
    errors.push(`${label}: missing from docs/app-map.json -> ${missingFromDocs.join(', ')}`);
  }
  if (extraInDocs.length > 0) {
    errors.push(
      `${label}: stale entries in docs/app-map.json (not in live code) -> ${extraInDocs.join(', ')}`,
    );
  }
  return errors;
}

function checkMetaCounts(appMap) {
  const errors = [];
  const counts = appMap.meta?.counts;
  if (!counts || typeof counts !== 'object') {
    errors.push('meta.counts: missing object in docs/app-map.json');
    return errors;
  }
  const tabs = Array.isArray(appMap.tabs) ? appMap.tabs : [];
  const expected = {
    tabs: tabs.length,
    urlMappedSubPanels: tabs.reduce(
      (sum, t) => sum + (Array.isArray(t.urlPanels) ? t.urlPanels.length : 0),
      0,
    ),
    localOnlySubPanels: tabs.reduce(
      (sum, t) => sum + (Array.isArray(t.localPanels) ? t.localPanels.length : 0),
      0,
    ),
    globalOverlays: Array.isArray(appMap.overlays?.global) ? appMap.overlays.global.length : 0,
    workspaceLocalOverlays: Array.isArray(appMap.overlays?.workspaceLocal)
      ? appMap.overlays.workspaceLocal.length
      : 0,
    apiEndpoints: Array.isArray(appMap.apiEndpoints) ? appMap.apiEndpoints.length : 0,
  };
  expected.subPanels = expected.urlMappedSubPanels + expected.localOnlySubPanels;
  expected.overlays = expected.globalOverlays + expected.workspaceLocalOverlays;

  for (const [key, actual] of Object.entries(expected)) {
    if (counts[key] !== actual) {
      errors.push(`meta.counts.${key}: expected ${actual}, found ${String(counts[key])}`);
    }
  }
  return errors;
}

function walkTsxFiles(dir) {
  const results = [];
  if (!existsSync(dir)) {
    return results;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsxFiles(fullPath));
    } else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) {
      results.push(fullPath);
    }
  }
  return results;
}

export function discoverLiveWorkspaceLocalOverlays(repoRoot, appMap) {
  const componentsDir = join(repoRoot, 'src', 'components');
  const globalFiles = new Set(
    (Array.isArray(appMap.overlays?.global) ? appMap.overlays.global : [])
      .map((entry) => (typeof entry?.file === 'string' ? entry.file.replace(/\\/g, '/') : null))
      .filter(Boolean),
  );
  const globalComponents = new Set(
    (Array.isArray(appMap.overlays?.global) ? appMap.overlays.global : [])
      .map((entry) => entry?.component)
      .filter(Boolean),
  );

  const discovered = [];
  for (const fullPath of walkTsxFiles(componentsDir)) {
    const relPath = relative(repoRoot, fullPath).replace(/\\/g, '/');
    if (relPath === 'src/components/shell/AppOverlays.tsx') {
      continue;
    }
    const componentName = basename(relPath, '.tsx');
    if (
      globalFiles.has(relPath) ||
      globalComponents.has(componentName) ||
      WORKSPACE_OVERLAY_ALLOWLIST.has(relPath)
    ) {
      continue;
    }
    const source = readFileSync(fullPath, 'utf8');
    const isOverlay =
      source.includes('MobileSheetFrame') ||
      ROLE_DIALOG_RE.test(source) ||
      ARIA_MODAL_RE.test(source) ||
      OVERLAY_FILENAME_RE.test(componentName);
    if (isOverlay) {
      discovered.push({ component: componentName, file: relPath });
    }
  }
  return discovered.sort((a, b) => a.file.localeCompare(b.file));
}

function checkWorkspaceLocalOverlays(repoRoot, appMap) {
  const errors = [];
  const list = Array.isArray(appMap.overlays?.workspaceLocal) ? appMap.overlays.workspaceLocal : [];
  const documentedFiles = new Set();

  for (const entry of list) {
    const label = entry?.component || '<unknown>';
    const normalizedFile = typeof entry?.file === 'string' ? entry.file.replace(/\\/g, '/') : '';
    if (normalizedFile) {
      documentedFiles.add(normalizedFile);
    }
    if (!normalizedFile || !existsSync(join(repoRoot, normalizedFile))) {
      errors.push(`Workspace-local overlay "${label}": missing file -> ${String(entry?.file)}`);
    }
    const owners = [
      entry?.owner,
      ...(Array.isArray(entry?.additionalOwners) ? entry.additionalOwners : []),
    ].filter(Boolean);
    if (owners.length === 0) {
      errors.push(`Workspace-local overlay "${label}": missing owner path`);
      continue;
    }
    for (const owner of owners) {
      const ownerPath = join(repoRoot, owner);
      if (!existsSync(ownerPath)) {
        errors.push(`Workspace-local overlay "${label}": missing owner file -> ${owner}`);
        continue;
      }
      const ownerSource = readFileSync(ownerPath, 'utf8');
      if (!ownerSource.includes(label)) {
        errors.push(
          `Workspace-local overlay "${label}": owner ${owner} does not reference ${label}`,
        );
      }
    }
  }

  for (const discovered of discoverLiveWorkspaceLocalOverlays(repoRoot, appMap)) {
    if (!documentedFiles.has(discovered.file)) {
      errors.push(
        `Workspace-local overlay "${discovered.component}" (${discovered.file}): missing from docs/app-map.json overlays.workspaceLocal (document it there or add to WORKSPACE_OVERLAY_ALLOWLIST if it is a shared primitive/inline popover)`,
      );
    }
  }

  return errors;
}

function checkRuntimePins(repoRoot, appMap) {
  const errors = [];
  const meta = appMap.meta ?? {};

  const releasePath = join(repoRoot, 'config', 'fmsave-release.json');
  if (!existsSync(releasePath)) {
    errors.push('config/fmsave-release.json: file is missing');
  } else {
    const release = JSON.parse(readFileSync(releasePath, 'utf8'));
    if (meta.fmsaveVersion !== release.fmsaveVersion) {
      errors.push(
        `meta.fmsaveVersion: expected "${String(release.fmsaveVersion)}" (from config/fmsave-release.json), found "${String(meta.fmsaveVersion)}"`,
      );
    }
    if (meta.pyodideVersion !== release.pyodideVersion) {
      errors.push(
        `meta.pyodideVersion: expected "${String(release.pyodideVersion)}" (from config/fmsave-release.json), found "${String(meta.pyodideVersion)}"`,
      );
    }
    if (meta.verifiedFm27Patch !== release.verifiedFm27Patch) {
      errors.push(
        `meta.verifiedFm27Patch: expected "${String(release.verifiedFm27Patch)}" (from config/fmsave-release.json), found "${String(meta.verifiedFm27Patch)}"`,
      );
    }
  }

  const patchVersionPath = join(repoRoot, 'src', 'data', 'fm27PatchVersion.ts');
  if (!existsSync(patchVersionPath)) {
    errors.push('src/data/fm27PatchVersion.ts: file is missing');
  } else {
    const patchSource = readFileSync(patchVersionPath, 'utf8');
    const patchMatch = patchSource.match(
      /export\s+const\s+VERIFIED_FM27_PATCH\s*=\s*['"]([^'"]+)['"]/,
    );
    if (!patchMatch) {
      errors.push('src/data/fm27PatchVersion.ts: could not parse VERIFIED_FM27_PATCH');
    } else if (meta.verifiedFm27Patch !== patchMatch[1]) {
      errors.push(
        `meta.verifiedFm27Patch: expected "${patchMatch[1]}" (from src/data/fm27PatchVersion.ts), found "${String(meta.verifiedFm27Patch)}"`,
      );
    }
  }

  const decoderVersionPath = join(repoRoot, 'src', 'utils', 'decoderVersion.ts');
  if (!existsSync(decoderVersionPath)) {
    errors.push('src/utils/decoderVersion.ts: file is missing');
  } else {
    const decoderSource = readFileSync(decoderVersionPath, 'utf8');
    const busterMatch = decoderSource.match(
      /export\s+const\s+WORKER_CACHE_BUSTER\s*=\s*['"]([^'"]+)['"]/,
    );
    if (!busterMatch) {
      errors.push('src/utils/decoderVersion.ts: could not parse WORKER_CACHE_BUSTER');
    } else if (meta.cacheBuster !== busterMatch[1]) {
      errors.push(
        `meta.cacheBuster: expected "${busterMatch[1]}" (from src/utils/decoderVersion.ts), found "${String(meta.cacheBuster)}"`,
      );
    }
  }

  return errors;
}

const PASCAL_CASE_COMPONENT_RE = /^[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*$/;

function checkNestedSubViews(repoRoot, appMap) {
  const errors = [];
  const list = Array.isArray(appMap.nestedSubViews) ? appMap.nestedSubViews : [];
  for (const entry of list) {
    const label = entry?.component || '<unknown>';
    const file = typeof entry?.file === 'string' ? entry.file.replace(/\\/g, '/') : '';
    const fullPath = file ? join(repoRoot, file) : '';
    if (!file || !existsSync(fullPath)) {
      errors.push(`nestedSubViews "${label}": missing file -> ${String(entry?.file)}`);
      continue;
    }
    const source = readFileSync(fullPath, 'utf8');
    const subViews = Array.isArray(entry?.subViews) ? entry.subViews : [];
    for (const subView of subViews) {
      if (typeof subView !== 'string' || subView.length === 0) continue;
      if (!source.includes(subView)) {
        errors.push(`nestedSubViews "${label}": subView "${subView}" not found in ${file}`);
      }
    }
    const extras = Array.isArray(entry?.extras) ? entry.extras : [];
    for (const extra of extras) {
      if (typeof extra !== 'string') continue;
      const trimmed = extra.trim();
      if (!PASCAL_CASE_COMPONENT_RE.test(trimmed)) continue;
      if (!source.includes(trimmed)) {
        errors.push(
          `nestedSubViews "${label}": extra component "${trimmed}" not referenced in ${file}`,
        );
      }
    }
  }
  return errors;
}

function extractMarkdownSection(md, startHeadingRe, endBoundaryRe) {
  const startMatch = startHeadingRe.exec(md);
  if (!startMatch) {
    return null;
  }
  const rest = md.slice(startMatch.index + startMatch[0].length);
  const endMatch = endBoundaryRe.exec(rest);
  return endMatch ? rest.slice(0, endMatch.index) : rest;
}

function diffMarkdownTableSet(label, jsonItems, mdItems) {
  const jsonSet = new Set(jsonItems);
  const mdSet = new Set(mdItems);
  const missingFromMd = [...jsonSet].filter((item) => !mdSet.has(item));
  const extraInMd = [...mdSet].filter((item) => !jsonSet.has(item));
  const errors = [];

  if (missingFromMd.length > 0) {
    errors.push(`docs/app-map.md ${label}: missing rows -> ${missingFromMd.join(', ')}`);
  }
  if (extraInMd.length > 0) {
    errors.push(
      `docs/app-map.md ${label}: extra rows not in docs/app-map.json -> ${extraInMd.join(', ')}`,
    );
  }
  return errors;
}

const SUB_PANEL_PROSE_COUNT_RE = /\b(\d+)\s+(?:URL(?:-mapped)?\s+)?(?:sub-)?panels\b/gi;
const NAV_IA_URL_PANEL_COUNT_RE = /\b(\d+)\s+URL(?:-mapped)?\s+(?:sub-)?panels\b/gi;

function checkUrlQueryParams(appMap, liveNav) {
  const errors = [];
  const params = Array.isArray(appMap.urlQueryParams) ? appMap.urlQueryParams : [];
  const panelParam = params.find((entry) => entry?.param === 'panel');
  if (!panelParam || !Array.isArray(panelParam.values)) {
    errors.push(
      'urlQueryParams[panel]: missing "panel" entry or values array in docs/app-map.json',
    );
    return errors;
  }

  const parsedByTab = new Map();
  for (const rawEntry of panelParam.values) {
    if (typeof rawEntry !== 'string') {
      errors.push(`urlQueryParams[panel]: expected string entry, found ${typeof rawEntry}`);
      continue;
    }
    const match = rawEntry.match(/^\s*([a-zA-Z0-9_]+)\s*:\s*(.+)$/);
    if (!match) {
      errors.push(`urlQueryParams[panel]: could not parse tab/panel list entry "${rawEntry}"`);
      continue;
    }
    const tabId = match[1];
    const panels = match[2]
      .split('|')
      .map((item) => item.trim())
      .filter(Boolean);
    parsedByTab.set(tabId, panels);
  }

  errors.push(...diffSets('urlQueryParams[panel] tabs', liveNav.tabs, [...parsedByTab.keys()]));
  for (const tabId of liveNav.tabs) {
    const livePanels = liveNav.urlPanelsByTab[tabId] ?? [];
    const queryPanels = parsedByTab.get(tabId) ?? [];
    errors.push(...diffSets(`urlQueryParams[panel] for tab "${tabId}"`, livePanels, queryPanels));
  }
  return errors;
}

function checkAppMapJsonSubPanelCounts(appMap) {
  const errors = [];
  const expectedSubPanels = appMap.meta?.counts?.subPanels;
  if (typeof expectedSubPanels !== 'number') {
    return errors;
  }

  const visit = (node, pathLabel) => {
    if (typeof node === 'string') {
      for (const match of node.matchAll(SUB_PANEL_PROSE_COUNT_RE)) {
        if (Number(match[1]) !== expectedSubPanels) {
          errors.push(
            `docs/app-map.json (${pathLabel}): stale sub-panel count "${match[0]}", expected ${expectedSubPanels} (from meta.counts.subPanels)`,
          );
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, idx) => visit(item, `${pathLabel}[${idx}]`));
      return;
    }
    if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        visit(value, pathLabel ? `${pathLabel}.${key}` : key);
      }
    }
  };

  visit(appMap, '');
  return errors;
}

function checkAppMapMarkdownParity(repoRoot, appMap) {
  const errors = [];
  const mdPath = join(repoRoot, 'docs', 'app-map.md');
  if (!existsSync(mdPath)) {
    errors.push('docs/app-map.md: file is missing');
    return errors;
  }
  const md = readFileSync(mdPath, 'utf8');
  const counts = appMap.meta?.counts ?? {};
  const rowChecks = [
    ['Top-level tabs', counts.tabs],
    ['Sub-panels (total)', counts.subPanels],
    ['URL-mapped sub-panels', counts.urlMappedSubPanels],
    ['Local-only sub-panels', counts.localOnlySubPanels],
    ['Overlays (total)', counts.overlays],
    ['Global overlays', counts.globalOverlays],
    ['Workspace-local overlays', counts.workspaceLocalOverlays],
    ['Express API endpoints', counts.apiEndpoints],
  ];
  for (const [label, expected] of rowChecks) {
    const rx = new RegExp(`\\|\\s*${label.replace(/[()]/g, '\\$&')}\\s*\\|\\s*\\*\\*(\\d+)\\*\\*`);
    const match = md.match(rx);
    if (!match) {
      errors.push(`docs/app-map.md: missing Snapshot & Counts row "${label}"`);
    } else if (Number(match[1]) !== expected) {
      errors.push(
        `docs/app-map.md: "${label}" count is ${match[1]}, expected ${String(expected)} (from docs/app-map.json)`,
      );
    }
  }

  const fmsaveVersion = appMap.meta?.fmsaveVersion;
  const pyodideVersion = appMap.meta?.pyodideVersion;
  const verifiedFm27Patch = appMap.meta?.verifiedFm27Patch;
  const cacheBuster = appMap.meta?.cacheBuster;

  const pinLine = md.match(/Runtime pins at verification \([^)]+\):[^\n]*/);
  if (typeof cacheBuster === 'string' && cacheBuster.length > 0) {
    if (!pinLine || !pinLine[0].includes(cacheBuster)) {
      errors.push(
        `docs/app-map.md: Runtime pins line does not match meta.cacheBuster (${cacheBuster})`,
      );
    }
  }
  if (typeof fmsaveVersion === 'string' && fmsaveVersion.length > 0) {
    if (!pinLine || !pinLine[0].includes(`fmsave==${fmsaveVersion}`)) {
      errors.push(
        `docs/app-map.md: Runtime pins line does not match meta.fmsaveVersion (fmsave==${fmsaveVersion})`,
      );
    }
  }
  if (typeof pyodideVersion === 'string' && pyodideVersion.length > 0) {
    if (!pinLine || !pinLine[0].includes(pyodideVersion)) {
      errors.push(
        `docs/app-map.md: Runtime pins line does not match meta.pyodideVersion (${pyodideVersion})`,
      );
    }
  }
  if (typeof verifiedFm27Patch === 'string' && verifiedFm27Patch.length > 0) {
    if (!pinLine || !pinLine[0].includes(verifiedFm27Patch)) {
      errors.push(
        `docs/app-map.md: Runtime pins line does not match meta.verifiedFm27Patch (${verifiedFm27Patch})`,
      );
    }
  }

  // Scan ALL occurrences of `fmsave==`, `?v=`, and prose/heading sub-panel counts across the entire markdown document.
  const lines = md.split('\n');
  let sawFmsavePin = false;
  let sawCacheBuster = false;
  const expectedSubPanels = counts.subPanels;
  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1;
    const line = lines[idx];
    if (typeof expectedSubPanels === 'number') {
      for (const match of line.matchAll(SUB_PANEL_PROSE_COUNT_RE)) {
        if (Number(match[1]) !== expectedSubPanels) {
          errors.push(
            `docs/app-map.md:${lineNum}: stale sub-panel count "${match[0]}", expected ${expectedSubPanels} (from meta.counts.subPanels)`,
          );
        }
      }
    }
    if (typeof fmsaveVersion === 'string' && fmsaveVersion.length > 0) {
      for (const match of line.matchAll(/fmsave==([0-9]+\.[0-9]+\.[0-9]+)/g)) {
        sawFmsavePin = true;
        if (match[1] !== fmsaveVersion) {
          errors.push(
            `docs/app-map.md:${lineNum}: stale fmsave pin "fmsave==${match[1]}", expected "fmsave==${fmsaveVersion}"`,
          );
        }
      }
    }
    if (typeof cacheBuster === 'string' && cacheBuster.length > 0) {
      for (const match of line.matchAll(/(\?v=\d+)/g)) {
        sawCacheBuster = true;
        if (match[1] !== cacheBuster) {
          errors.push(
            `docs/app-map.md:${lineNum}: stale cache-buster "${match[1]}", expected "${cacheBuster}"`,
          );
        }
      }
    }
  }
  if (typeof fmsaveVersion === 'string' && fmsaveVersion.length > 0 && !sawFmsavePin) {
    errors.push(`docs/app-map.md: missing any fmsave==${fmsaveVersion} reference`);
  }
  if (typeof cacheBuster === 'string' && cacheBuster.length > 0 && !sawCacheBuster) {
    errors.push(`docs/app-map.md: missing any ${cacheBuster} cache-buster reference`);
  }

  // Table parity: Global overlays
  const docGlobalOverlays = (
    Array.isArray(appMap.overlays?.global) ? appMap.overlays.global : []
  ).map((o) => o.component);
  const globalSection = extractMarkdownSection(md, /^### Global Overlays[^\n]*/m, /^### |\n---/m);
  if (globalSection === null) {
    errors.push('docs/app-map.md: missing "### Global Overlays" section');
  } else {
    const mdGlobalOverlays = [...globalSection.matchAll(/^\|\s*\d+\s*\|\s*`([^`]+)`/gm)].map(
      (m) => m[1],
    );
    errors.push(
      ...diffMarkdownTableSet('Global overlays table', docGlobalOverlays, mdGlobalOverlays),
    );
  }

  // Table parity: Workspace-local overlays
  const docWorkspaceOverlays = (
    Array.isArray(appMap.overlays?.workspaceLocal) ? appMap.overlays.workspaceLocal : []
  ).map((o) => o.component);
  const workspaceSection = extractMarkdownSection(
    md,
    /^### Workspace-Local Overlays[^\n]*/m,
    /^## |\n---/m,
  );
  if (workspaceSection === null) {
    errors.push('docs/app-map.md: missing "### Workspace-Local Overlays" section');
  } else {
    const mdWorkspaceOverlays = [...workspaceSection.matchAll(/^\|\s*\d+\s*\|\s*`([^`]+)`/gm)].map(
      (m) => m[1],
    );
    errors.push(
      ...diffMarkdownTableSet(
        'Workspace-local overlays table',
        docWorkspaceOverlays,
        mdWorkspaceOverlays,
      ),
    );
  }

  // Table parity: Express API endpoints
  const docEndpoints = (Array.isArray(appMap.apiEndpoints) ? appMap.apiEndpoints : []).map(
    (e) => `${String(e.method).toUpperCase()} ${e.path}`,
  );
  const apiSection = extractMarkdownSection(
    md,
    /^## 6\. Express API Endpoints[^\n]*/m,
    /^## |\n---/m,
  );
  if (apiSection === null) {
    errors.push('docs/app-map.md: missing "## 6. Express API Endpoints" section');
  } else {
    const mdEndpoints = [
      ...apiSection.matchAll(/^\|\s*`(GET|POST|PUT|PATCH|DELETE)`\s*\|\s*`([^`]+)`/gm),
    ].map((m) => `${m[1]} ${m[2]}`);
    errors.push(...diffMarkdownTableSet('Express API endpoints table', docEndpoints, mdEndpoints));
  }

  // Table parity: Nested sub-views
  const docNested = Array.isArray(appMap.nestedSubViews) ? appMap.nestedSubViews : [];
  const nestedSection = extractMarkdownSection(
    md,
    /^## 9\. Nested Sub-Views[^\n]*/m,
    /^## |\n---/m,
  );
  if (docNested.length > 0 && nestedSection === null) {
    errors.push('docs/app-map.md: missing "## 9. Nested Sub-Views" section');
  } else if (nestedSection !== null) {
    const mdNestedRows = [
      ...nestedSection.matchAll(
        /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\(`([^`]+)`\)\s*\|\s*([^|]+)\|/gm,
      ),
    ].map((m) => ({
      key: `${m[1]}::${m[2]}::${m[3]}`,
      subViewsCell: m[4],
    }));
    const docNestedKeys = docNested.map((n) => `${n.parent}::${n.component}::${n.file}`);
    const mdNestedKeys = mdNestedRows.map((r) => r.key);
    errors.push(...diffMarkdownTableSet('Nested Sub-Views table', docNestedKeys, mdNestedKeys));

    const mdNestedByKey = new Map(mdNestedRows.map((r) => [r.key, r.subViewsCell]));
    for (const entry of docNested) {
      const key = `${entry.parent}::${entry.component}::${entry.file}`;
      const cell = mdNestedByKey.get(key);
      if (!cell) continue;
      for (const subView of Array.isArray(entry.subViews) ? entry.subViews : []) {
        if (!cell.includes(`\`${subView}\``)) {
          errors.push(
            `docs/app-map.md Nested Sub-Views table: row "${entry.component}" missing sub-view \`${subView}\``,
          );
        }
      }
    }
  }

  return errors;
}

function checkNavigationIaConsistency(repoRoot, appMap) {
  const errors = [];
  const navIaPath = join(repoRoot, 'docs', 'navigation-ia.md');
  if (!existsSync(navIaPath)) {
    return errors;
  }
  const navIa = readFileSync(navIaPath, 'utf8');
  const localOnlyCount = appMap.meta?.counts?.localOnlySubPanels ?? 0;
  if (localOnlyCount === 0) {
    const stalePhrases = [
      '17 URL-mapped',
      '7 local-only',
      'Local-only: Match Log',
      'Local-only: Directory',
    ];
    for (const phrase of stalePhrases) {
      if (navIa.includes(phrase)) {
        errors.push(`docs/navigation-ia.md: stale claim "${phrase}" (all panels are URL-mapped)`);
      }
    }
  }
  const expectedUrlMapped = appMap.meta?.counts?.urlMappedSubPanels;
  if (typeof expectedUrlMapped === 'number') {
    const matches = [...navIa.matchAll(NAV_IA_URL_PANEL_COUNT_RE)];
    if (matches.length === 0) {
      errors.push(
        `docs/navigation-ia.md: missing URL-mapped sub-panel count (expected ${expectedUrlMapped} from meta.counts.urlMappedSubPanels)`,
      );
    } else {
      for (const match of matches) {
        if (Number(match[1]) !== expectedUrlMapped) {
          errors.push(
            `docs/navigation-ia.md: stale URL-mapped sub-panel count "${match[0]}", expected ${expectedUrlMapped} (from meta.counts.urlMappedSubPanels)`,
          );
        }
      }
    }
  }
  return errors;
}

function resolveAuditManifestForRepo(repoRoot, explicitManifest) {
  if (explicitManifest) return explicitManifest;
  const manifestPath = join(repoRoot, 'scripts', 'lib', 'browser-audit-manifest.mjs');
  if (!existsSync(manifestPath)) {
    return resolve(repoRoot) === resolve(DEFAULT_REPO_ROOT) ? BROWSER_AUDIT_MANIFEST : null;
  }
  if (resolve(repoRoot) === resolve(DEFAULT_REPO_ROOT)) {
    return BROWSER_AUDIT_MANIFEST;
  }
  const source = readFileSync(manifestPath, 'utf8');
  const blockMatch = source.match(/export\s+const\s+AUDIT_URL_SUB_PANELS\s*=\s*\[([\s\S]*?)\];/);
  if (!blockMatch) {
    return { urlSubPanels: [] };
  }
  const urlSubPanels = [...blockMatch[1].matchAll(/\bkey\s*:\s*['"]([^'"]+)['"]/g)].map((m) => ({
    key: m[1],
  }));
  return { urlSubPanels };
}

export function checkAppMap(repoRoot = DEFAULT_REPO_ROOT, options = {}) {
  const appMapPath = join(repoRoot, 'docs', 'app-map.json');
  const navPath = join(repoRoot, 'src', 'utils', 'navigationUrl.ts');
  const overlaysPath = join(repoRoot, 'src', 'components', 'shell', 'AppOverlays.tsx');
  const serverPath = join(repoRoot, 'server.ts');
  const fm27RoutesPath = join(repoRoot, 'server', 'routes', 'fm27Routes.ts');
  const fmDecodeRoutesPath = join(repoRoot, 'server', 'routes', 'fmDecodeRoutes.ts');

  const appMap = JSON.parse(readFileSync(appMapPath, 'utf8'));
  const navSource = readFileSync(navPath, 'utf8');
  const overlaysSource = readFileSync(overlaysPath, 'utf8');
  const serverSource = readFileSync(serverPath, 'utf8');
  const fm27RoutesSource = readFileSync(fm27RoutesPath, 'utf8');
  const fmDecodeRoutesSource = readFileSync(fmDecodeRoutesPath, 'utf8');

  const liveNav = extractLiveNavigation(navSource);
  const liveGlobalOverlays = extractLiveGlobalOverlays(overlaysSource);
  const { fm27Prefix, decodePrefix } = extractApiMountPrefix(serverSource);
  const liveEndpoints = [
    ...extractRouterEndpoints(fm27RoutesSource, fm27Prefix),
    ...extractRouterEndpoints(fmDecodeRoutesSource, decodePrefix),
  ];

  const docTabs = Array.isArray(appMap.tabs) ? appMap.tabs.map((t) => t.id) : [];
  const docGlobalOverlays = Array.isArray(appMap.overlays?.global)
    ? appMap.overlays.global.map((o) => o.component)
    : [];
  const docEndpoints = Array.isArray(appMap.apiEndpoints)
    ? appMap.apiEndpoints.map((e) => `${String(e.method).toUpperCase()} ${e.path}`)
    : [];

  const errors = [];
  errors.push(...diffSets('Tabs (NAV_TABS)', liveNav.tabs, docTabs));

  const docTabMap = new Map(
    (Array.isArray(appMap.tabs) ? appMap.tabs : []).map((t) => [
      t.id,
      Array.isArray(t.urlPanels) ? t.urlPanels.map((p) => p.id) : [],
    ]),
  );
  for (const tabId of liveNav.tabs) {
    const livePanels = liveNav.urlPanelsByTab[tabId] ?? [];
    const docPanels = docTabMap.get(tabId) ?? [];
    errors.push(...diffSets(`URL panels for tab "${tabId}"`, livePanels, docPanels));
  }
  errors.push(...checkUrlQueryParams(appMap, liveNav));

  errors.push(
    ...diffSets('Global overlays (AppOverlays.tsx)', liveGlobalOverlays, docGlobalOverlays),
  );
  errors.push(...diffSets('Express API endpoints', liveEndpoints, docEndpoints));
  errors.push(...checkMetaCounts(appMap));
  errors.push(...checkAppMapJsonSubPanelCounts(appMap));
  errors.push(...checkRuntimePins(repoRoot, appMap));
  errors.push(...checkWorkspaceLocalOverlays(repoRoot, appMap));
  errors.push(...checkNestedSubViews(repoRoot, appMap));
  errors.push(...checkAppMapMarkdownParity(repoRoot, appMap));
  errors.push(...checkNavigationIaConsistency(repoRoot, appMap));
  const auditManifest = resolveAuditManifestForRepo(repoRoot, options.auditManifest);
  if (auditManifest && checkAuditManifestParity) {
    errors.push(...checkAuditManifestParity(appMap, auditManifest));
  }

  const liveUrlPanelCount = Object.values(liveNav.urlPanelsByTab).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  const workspaceLocalOverlaysCount = Array.isArray(appMap.overlays?.workspaceLocal)
    ? appMap.overlays.workspaceLocal.length
    : 0;

  return {
    ok: errors.length === 0,
    errors,
    counts: {
      tabs: liveNav.tabs.length,
      urlPanels: liveUrlPanelCount,
      globalOverlays: liveGlobalOverlays.length,
      workspaceLocalOverlays: workspaceLocalOverlaysCount,
      apiEndpoints: liveEndpoints.length,
    },
  };
}

const isDirectExecution =
  process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);

if (isDirectExecution) {
  const result = checkAppMap(process.cwd());
  if (!result.ok) {
    console.error(`App map drift check failed (${result.errors.length} mismatch(es)):`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    console.error(
      '\nUpdate docs/app-map.json, docs/app-map.md, and docs/navigation-ia.md to match live routes, overlays, and endpoints.',
    );
    process.exit(1);
  }
  console.log(
    `App map drift check ok — ${result.counts.tabs} tabs, ${result.counts.urlPanels} URL panels, ${result.counts.globalOverlays} global + ${result.counts.workspaceLocalOverlays} local overlays, ${result.counts.apiEndpoints} API endpoints verified against docs/app-map.json.`,
  );
}
