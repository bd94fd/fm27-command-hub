/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { checkAppMap } from '../scripts/check-app-map.mjs';
import {
  AUDIT_URL_SUB_PANELS,
  BROWSER_AUDIT_MANIFEST,
} from '../scripts/lib/browser-audit-manifest.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function createFixtureRepo(): string {
  const tempRoot = mkdtempSync(join(tmpdir(), 'fm27-app-map-'));
  const appMap = JSON.parse(readFileSync(join(REPO_ROOT, 'docs', 'app-map.json'), 'utf8'));
  const files = new Set<string>([
    'docs/app-map.json',
    'docs/app-map.md',
    'docs/navigation-ia.md',
    'config/fmsave-release.json',
    'src/data/fm27PatchVersion.ts',
    'src/utils/decoderVersion.ts',
    'src/utils/navigationUrl.ts',
    'src/components/shell/AppOverlays.tsx',
    'server.ts',
    'server/routes/fm27Routes.ts',
    'server/routes/fmDecodeRoutes.ts',
  ]);
  for (const entry of appMap.overlays.workspaceLocal ?? []) {
    if (entry.file) files.add(entry.file);
    if (entry.owner) files.add(entry.owner);
    for (const extraOwner of entry.additionalOwners ?? []) {
      files.add(extraOwner);
    }
  }
  for (const entry of appMap.nestedSubViews ?? []) {
    if (entry.file) files.add(entry.file);
  }
  for (const rel of files) {
    cpSync(join(REPO_ROOT, rel), join(tempRoot, rel), { recursive: true });
  }
  return tempRoot;
}

test('R662/R679/R731: checkAppMap passes on the live repository with expected counts', () => {
  const result = checkAppMap(REPO_ROOT);
  assert.equal(result.ok, true, `Expected clean app-map check, got: ${result.errors.join('; ')}`);
  assert.equal(result.counts.tabs, 6);
  assert.equal(result.counts.urlPanels, 25);
  assert.equal(result.counts.globalOverlays, 14);
  assert.equal(result.counts.workspaceLocalOverlays, 10);
  assert.equal(result.counts.apiEndpoints, 14);
});

test('R662: checkAppMap reports missing and stale tabs, URL panels, overlays, and endpoints', () => {
  const fixtureRoot = createFixtureRepo();
  try {
    const mapPath = join(fixtureRoot, 'docs', 'app-map.json');
    const appMap = JSON.parse(readFileSync(mapPath, 'utf8'));

    // Introduce drift across all four checked categories:
    // 1. Remove a tab and add a stale tab
    appMap.tabs = appMap.tabs.filter((t: { id: string }) => t.id !== 'staff');
    appMap.tabs.push({ id: 'legacy_tab', urlPanels: [] });
    // 2. Drop a URL panel on sync and add a stale one
    const syncTab = appMap.tabs.find((t: { id: string }) => t.id === 'sync');
    syncTab.urlPanels = syncTab.urlPanels.filter((p: { id: string }) => p.id !== 'league');
    syncTab.urlPanels.push({ id: 'playbook' });
    // 3. Remove a global overlay
    appMap.overlays.global = appMap.overlays.global.filter(
      (o: { component: string }) => o.component !== 'SaveLibraryDrawer',
    );
    // 4. Remove an API endpoint and add a stale one
    appMap.apiEndpoints = appMap.apiEndpoints.filter(
      (e: { path: string }) => e.path !== '/api/health',
    );
    appMap.apiEndpoints.push({ method: 'POST', path: '/api/fm27/deleted-route' });

    writeFileSync(mapPath, JSON.stringify(appMap, null, 2));

    const result = checkAppMap(fixtureRoot);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.match(joined, /Tabs \(NAV_TABS\): missing from docs\/app-map\.json -> staff/);
    assert.match(joined, /Tabs \(NAV_TABS\): stale entries in docs\/app-map\.json.*legacy_tab/);
    assert.match(joined, /URL panels for tab "sync": missing from docs\/app-map\.json -> league/);
    assert.match(
      joined,
      /URL panels for tab "sync": stale entries in docs\/app-map\.json.*playbook/,
    );
    assert.match(
      joined,
      /Global overlays \(AppOverlays\.tsx\): missing from docs\/app-map\.json -> SaveLibraryDrawer/,
    );
    assert.match(
      joined,
      /Express API endpoints: missing from docs\/app-map\.json -> GET \/api\/health/,
    );
    assert.match(
      joined,
      /Express API endpoints: stale entries in docs\/app-map\.json.*POST \/api\/fm27\/deleted-route/,
    );
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('R679: checkAppMap catches meta.counts mismatches, workspace-local overlay drift, app-map.md drift, and stale navigation-ia.md claims', () => {
  const fixtureRoot = createFixtureRepo();
  try {
    const mapPath = join(fixtureRoot, 'docs', 'app-map.json');
    const mdPath = join(fixtureRoot, 'docs', 'app-map.md');
    const navIaPath = join(fixtureRoot, 'docs', 'navigation-ia.md');

    const appMap = JSON.parse(readFileSync(mapPath, 'utf8'));
    appMap.meta.counts.apiEndpoints = 99;
    appMap.overlays.workspaceLocal.push({
      component: 'MissingOverlaySheet',
      file: 'src/components/MissingOverlaySheet.tsx',
      owner: 'src/components/LeagueReportPanel.tsx',
    });
    writeFileSync(mapPath, JSON.stringify(appMap, null, 2));

    const md = readFileSync(mdPath, 'utf8')
      .replace('| Top-level tabs | **6** |', '| Top-level tabs | **5** |')
      .replace(appMap.meta.cacheBuster, '?v=0');
    writeFileSync(mdPath, md);

    const navIa = `${readFileSync(navIaPath, 'utf8')}\n17 URL-mapped panels\n`;
    writeFileSync(navIaPath, navIa);

    const result = checkAppMap(fixtureRoot);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.match(joined, /meta\.counts\.apiEndpoints: expected 14, found 99/);
    assert.match(
      joined,
      /Workspace-local overlay "MissingOverlaySheet": missing file -> src\/components\/MissingOverlaySheet\.tsx/,
    );
    assert.match(
      joined,
      /Workspace-local overlay "MissingOverlaySheet": owner src\/components\/LeagueReportPanel\.tsx does not reference MissingOverlaySheet/,
    );
    assert.match(joined, /docs\/app-map\.md: "Top-level tabs" count is 5, expected 6/);
    assert.match(joined, /docs\/app-map\.md: Runtime pins line does not match meta\.cacheBuster/);
    assert.match(joined, /docs\/navigation-ia\.md: stale claim "17 URL-mapped"/);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('R731: checkAppMap catches unlisted workspace-local overlays, runtime pin drift, full-doc fmsave/?v= drift, markdown table omissions, and missing nestedSubViews files', () => {
  const fixtureRoot = createFixtureRepo();
  try {
    const mapPath = join(fixtureRoot, 'docs', 'app-map.json');
    const mdPath = join(fixtureRoot, 'docs', 'app-map.md');

    // 1. Add an undocumented workspace-local overlay under src/components/
    const rogueOverlayPath = join(
      fixtureRoot,
      'src',
      'components',
      'pitch',
      'UndocumentedTacticsDrawer.tsx',
    );
    mkdirSync(dirname(rogueOverlayPath), { recursive: true });
    writeFileSync(
      rogueOverlayPath,
      'import { MobileSheetFrame } from \'../MobileSheetFrame\';\nexport const UndocumentedTacticsDrawer = () => <MobileSheetFrame open onClose={() => {}} title="Test" />;\n',
    );

    // 2. Introduce stale runtime pins and a missing nestedSubViews file in docs/app-map.json
    const appMap = JSON.parse(readFileSync(mapPath, 'utf8'));
    appMap.meta.fmsaveVersion = '0.21.0';
    appMap.meta.pyodideVersion = '0.0.0';
    appMap.meta.verifiedFm27Patch = '27.0.0';
    appMap.meta.cacheBuster = '?v=94';
    appMap.nestedSubViews.push({
      parent: 'sync/league',
      component: 'MissingNestedPanel',
      file: 'src/components/MissingNestedPanel.tsx',
      subViews: ['overview'],
      extras: [],
      description: 'Test missing file',
    });
    writeFileSync(mapPath, JSON.stringify(appMap, null, 2));

    // 3. Introduce stale ?v= and fmsave== in Section 5 (not just line 20) and drop overlay/endpoint/nested rows in docs/app-map.md
    const md = readFileSync(mdPath, 'utf8')
      .replace('public/fm-save-worker.js?v=115', 'public/fm-save-worker.js?v=90')
      .replace(/\| 14 \| `SaveLibraryDrawer`[^\n]*\n/, '')
      .replace(/\| 5 \| `RoleWeightEditorDrawer`[^\n]*\n/, '')
      .replace(/\| `GET` \| `\/api\/health`[^\n]*\n/, '')
      .replace(/\| `sync\/league` \| `LeagueReportPanel`[^\n]*\n/, '');
    writeFileSync(mdPath, md);

    const result = checkAppMap(fixtureRoot);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');

    assert.match(
      joined,
      /Workspace-local overlay "UndocumentedTacticsDrawer" \(src\/components\/pitch\/UndocumentedTacticsDrawer\.tsx\): missing from docs\/app-map\.json/,
    );
    assert.match(joined, /meta\.fmsaveVersion: expected "0\.26\.4"/);
    assert.match(joined, /meta\.pyodideVersion: expected "314\.0\.8"/);
    assert.match(joined, /meta\.verifiedFm27Patch: expected "27\.2\.1"/);
    assert.match(joined, /meta\.cacheBuster: expected "\?v=115"/);
    assert.match(
      joined,
      /nestedSubViews "MissingNestedPanel": missing file -> src\/components\/MissingNestedPanel\.tsx/,
    );
    assert.match(joined, /docs\/app-map\.md:\d+: stale cache-buster "\?v=90"/);
    assert.match(joined, /docs\/app-map\.md:\d+: stale fmsave pin "fmsave==0\.26\.4"/);
    assert.match(
      joined,
      /docs\/app-map\.md Global overlays table: missing rows -> SaveLibraryDrawer/,
    );
    assert.match(
      joined,
      /docs\/app-map\.md Workspace-local overlays table: missing rows -> RoleWeightEditorDrawer/,
    );
    assert.match(
      joined,
      /docs\/app-map\.md Express API endpoints table: missing rows -> GET \/api\/health/,
    );
    assert.match(
      joined,
      /docs\/app-map\.md Nested Sub-Views table: missing rows -> .*LeagueReportPanel/,
    );
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('R901: checkAppMap catches non-existent nestedSubViews tokens and misplaced PascalCase extras components without flagging prose labels', () => {
  const fixtureRoot = createFixtureRepo();
  try {
    const mapPath = join(fixtureRoot, 'docs', 'app-map.json');
    const appMap = JSON.parse(readFileSync(mapPath, 'utf8'));

    const kbEntry = appMap.nestedSubViews.find(
      (entry: { component: string }) => entry.component === 'KnowledgeBasePanel',
    );
    assert.ok(kbEntry, 'Expected KnowledgeBasePanel in nestedSubViews');
    kbEntry.subViews.push('kb_search');

    const decisionsEntry = appMap.nestedSubViews.find(
      (entry: { component: string }) => entry.component === 'TransferDecisionsView',
    );
    assert.ok(decisionsEntry, 'Expected TransferDecisionsView in nestedSubViews');
    decisionsEntry.extras.push('TransferPlanSandbox', 'Prose label with spaces (R901)');

    writeFileSync(mapPath, JSON.stringify(appMap, null, 2));

    const result = checkAppMap(fixtureRoot);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.match(
      joined,
      /nestedSubViews "KnowledgeBasePanel": subView "kb_search" not found in src\/components\/KnowledgeBasePanel\.tsx/,
    );
    assert.match(
      joined,
      /nestedSubViews "TransferDecisionsView": extra component "TransferPlanSandbox" not referenced in src\/components\/recruitment\/TransferDecisionsView\.tsx/,
    );
    assert.doesNotMatch(joined, /Prose label with spaces/);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('R917: checkAppMap fails when a URL-mapped sub-panel is missing from the shared browser audit manifest', () => {
  const result = checkAppMap(REPO_ROOT, {
    auditManifest: {
      ...BROWSER_AUDIT_MANIFEST,
      urlSubPanels: AUDIT_URL_SUB_PANELS.filter((entry) => entry.key !== 'matches/trends'),
    },
  });
  assert.equal(result.ok, false);
  const joined = result.errors.join('\n');
  assert.match(joined, /Browser audit manifest.*missing URL sub-panels -> matches\/trends/);
});

test('R964: checkAppMap catches urlQueryParams panel drift and stale sub-panel counts in app-map.md, app-map.json, and navigation-ia.md while ignoring valid 24 overlay counts', () => {
  const fixtureRoot = createFixtureRepo();
  try {
    const mapPath = join(fixtureRoot, 'docs', 'app-map.json');
    const mdPath = join(fixtureRoot, 'docs', 'app-map.md');
    const navIaPath = join(fixtureRoot, 'docs', 'navigation-ia.md');

    // Clean baseline with 24 total overlays passes without false positives
    const cleanResult = checkAppMap(fixtureRoot);
    assert.equal(
      cleanResult.ok,
      true,
      `Expected clean fixture to ignore 24 overlay counts, got: ${cleanResult.errors.join('; ')}`,
    );

    // Introduce urlQueryParams[panel] drift (drop medical, add stale panel) + stale 24 sub-panels in docs/app-map.json
    const appMap = JSON.parse(readFileSync(mapPath, 'utf8'));
    const panelParam = appMap.urlQueryParams.find(
      (entry: { param: string }) => entry.param === 'panel',
    );
    assert.ok(panelParam, 'Expected panel query param entry');
    panelParam.values = panelParam.values.map((val: string) =>
      val.startsWith('squad:')
        ? 'squad: table | analytics | compare | training | progression | legacy_panel'
        : val,
    );
    const paletteOverlay = appMap.overlays.global.find(
      (entry: { component: string }) => entry.component === 'CommandPaletteModal',
    );
    assert.ok(paletteOverlay, 'Expected CommandPaletteModal overlay entry');
    paletteOverlay.description = paletteOverlay.description.replace(
      'all 25 sub-panels',
      'all 24 sub-panels',
    );
    writeFileSync(mapPath, JSON.stringify(appMap, null, 2));

    // Introduce stale 24 sub-panel counts in docs/app-map.md headings and prose
    const md = readFileSync(mdPath, 'utf8')
      .replace('## 3. Tabs & All 25 Sub-Panels', '## 3. Tabs & All 24 Sub-Panels')
      .replace(
        '### URL-Mapped Tabs & Sub-Panels (6 tabs, 25 URL panels)',
        '### URL-Mapped Tabs & Sub-Panels (6 tabs, 24 URL panels)',
      )
      .replace('Inside the 25 URL-mapped panels', 'Inside the 24 URL-mapped panels');
    writeFileSync(mdPath, md);

    // Introduce stale 24 URL-mapped sub-panels count in docs/navigation-ia.md
    const navIa = readFileSync(navIaPath, 'utf8').replace(
      '25 URL-mapped sub-panels',
      '24 URL-mapped sub-panels',
    );
    writeFileSync(navIaPath, navIa);

    const result = checkAppMap(fixtureRoot);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');

    assert.match(
      joined,
      /urlQueryParams\[panel\] for tab "squad": missing from docs\/app-map\.json -> medical/,
    );
    assert.match(
      joined,
      /urlQueryParams\[panel\] for tab "squad": stale entries in docs\/app-map\.json.*legacy_panel/,
    );
    assert.match(
      joined,
      /docs\/app-map\.json \(overlays\.global\[\d+\]\.description\): stale sub-panel count "24 sub-panels", expected 25/,
    );
    assert.match(
      joined,
      /docs\/app-map\.md:\d+: stale sub-panel count "24 Sub-Panels", expected 25/,
    );
    assert.match(
      joined,
      /docs\/app-map\.md:\d+: stale sub-panel count "24 URL panels", expected 25/,
    );
    assert.match(
      joined,
      /docs\/app-map\.md:\d+: stale sub-panel count "24 URL-mapped panels", expected 25/,
    );
    assert.match(
      joined,
      /docs\/navigation-ia\.md: stale URL-mapped sub-panel count "24 URL-mapped sub-panels", expected 25/,
    );
    assert.doesNotMatch(joined, /24 Total|Overlays \(total\)/);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});
