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

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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

function checkWorkspaceLocalOverlays(repoRoot, appMap) {
  const errors = [];
  const list = Array.isArray(appMap.overlays?.workspaceLocal) ? appMap.overlays.workspaceLocal : [];
  for (const entry of list) {
    const label = entry?.component || '<unknown>';
    if (!entry?.file || !existsSync(join(repoRoot, entry.file))) {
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
  const cacheBuster = appMap.meta?.cacheBuster;
  if (typeof cacheBuster === 'string' && cacheBuster.length > 0) {
    const pinLine = md.match(/Runtime pins at verification \([^)]+\):[^\n]*/);
    if (!pinLine || !pinLine[0].includes(cacheBuster)) {
      errors.push(
        `docs/app-map.md: Runtime pins line does not match meta.cacheBuster (${cacheBuster})`,
      );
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
  const localOnlyCount = appMap.meta?.counts?.localOnlySubPanels ?? 0;
  if (localOnlyCount === 0) {
    const navIa = readFileSync(navIaPath, 'utf8');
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
  return errors;
}

export function checkAppMap(repoRoot = DEFAULT_REPO_ROOT) {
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

  errors.push(
    ...diffSets('Global overlays (AppOverlays.tsx)', liveGlobalOverlays, docGlobalOverlays),
  );
  errors.push(...diffSets('Express API endpoints', liveEndpoints, docEndpoints));
  errors.push(...checkMetaCounts(appMap));
  errors.push(...checkWorkspaceLocalOverlays(repoRoot, appMap));
  errors.push(...checkAppMapMarkdownParity(repoRoot, appMap));
  errors.push(...checkNavigationIaConsistency(repoRoot, appMap));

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
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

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
