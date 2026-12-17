/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R349: WCAG 2.2 SC 1.4.4 (200% text scale) mobile navigation wrapping contract tests.
 * Verifies AppHeader, MobileMoreSheet, and MobileSubTabBar use responsive wrapping and
 * auto-fit grids without fixed-column clipping or nowrap/truncate regressions.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MobileMoreSheet } from '../components/MobileMoreSheet';
import { MobileSubTabBar } from '../components/mobile/MobileSubTabBar';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R349: AppHeader allows top header row and 5-tab mobile section bar to wrap without clipping at 200% text scale', () => {
  const headerSrc = readSrc('src/components/shell/AppHeader.tsx');

  // Top header row wraps on mobile and remains unwrapped on desktop-shell
  assert.match(headerSrc, /flex flex-wrap desktop-shell:flex-nowrap items-center justify-between/);
  assert.match(headerSrc, /gap-y-1\.5/);
  assert.match(headerSrc, /min-w-32 flex-1 desktop-shell:min-w-0/);

  // 5-tab mobile section bar uses wrapping flex layout instead of fixed grid-cols-5 + whitespace-nowrap
  const navMatch = headerSrc.match(/<nav\s+aria-label="Mobile sections"[\s\S]*?<\/nav>/);
  assert.ok(navMatch, 'Expected Mobile sections nav in AppHeader.tsx');
  const navSrc = navMatch[0];
  assert.match(navSrc, /flex flex-wrap gap-1/);
  assert.match(navSrc, /flex-1 min-w-fit/);
  assert.match(navSrc, /text-center leading-tight/);
  assert.doesNotMatch(navSrc, /\bgrid-cols-5\b/);
  assert.doesNotMatch(navSrc, /\bwhitespace-nowrap\b/);

  // Scroll-hide behavior stays intact
  assert.match(headerSrc, /data-mobile-header-hidden=\{headerHidden \? 'true' : 'false'\}/);
  assert.match(headerSrc, /headerHidden \? '-translate-y-full' : 'translate-y-0'/);
});

test('R349: MobileMoreSheet uses auto-fit grids, col-span-full cards, and wrapping labels for Jump To, Tools & Data, and Storage & Privacy', () => {
  const html = renderToStaticMarkup(
    <MobileMoreSheet
      isOpen={true}
      onClose={() => undefined}
      activeTab="tactics"
      hubPanel="analyst"
      mobileHomeOpen={false}
      onOpenHome={() => undefined}
      onOpenMobileSection={() => undefined}
      onSelectSecondaryTab={() => undefined}
      onOpenKnowledgeBase={() => undefined}
      onOpenShare={() => undefined}
      onExportBackup={() => undefined}
      onRequestRestore={() => undefined}
      hasLoadedSave={true}
      hasBackupableData={true}
      isImportingBackup={false}
      isOnline={true}
      isRestoredFromMemory={true}
      canPromptInstall={false}
      isInstalled={false}
      isIosSafari={false}
      onPromptInstall={() => undefined}
      updateAvailable={false}
      onApplyUpdate={() => undefined}
      onCheckForUpdate={() => undefined}
      isCheckingForUpdate={false}
      clubName="KVV Zelzate"
      saveDate="18/10/2027"
      playersCount={24}
      matchesCount={18}
      staffCount={11}
      usageSignalsEnabled={true}
      onToggleUsageSignals={() => undefined}
      developerDiagnosticsEnabled={false}
      onToggleDeveloperDiagnostics={() => undefined}
      confirmResetPending={false}
      onResetMemory={() => undefined}
    />,
  );

  // Jump To and Tools & Data use responsive auto-fit grids
  assert.match(
    html,
    /grid grid-cols-\[repeat\(auto-fit,minmax\(min\(100%,5\.5rem\),1fr\)\)\] gap-1\.5/,
  );
  assert.match(
    html,
    /grid grid-cols-\[repeat\(auto-fit,minmax\(min\(100%,8\.5rem\),1fr\)\)\] gap-1\.5/,
  );

  // Full-width Install App card uses col-span-full rather than col-span-2
  assert.match(html, /col-span-full[^"]*">[\s\S]*?Install App/);
  assert.doesNotMatch(html, /\bcol-span-2\b/);

  // Jump To, Tools & Data, and Storage & Privacy sections avoid fixed grids, truncate, and whitespace-nowrap
  const moreSrc = readSrc('src/components/MobileMoreSheet.tsx');
  const sectionsMatch = moreSrc.match(
    /aria-label="Club sections"[\s\S]*?aria-describedby="usage-signals-note"[\s\S]*?<\/button>/,
  );
  assert.ok(sectionsMatch, 'Expected Jump To, Tools & Data, and Storage & Privacy sections');
  const sectionsSrc = sectionsMatch[0];
  assert.doesNotMatch(sectionsSrc, /\bgrid-cols-3\b/);
  assert.doesNotMatch(sectionsSrc, /\bgrid-cols-2\b/);
  assert.doesNotMatch(sectionsSrc, /\bcol-span-2\b/);
  assert.doesNotMatch(sectionsSrc, /\bwhitespace-nowrap\b/);
  assert.doesNotMatch(sectionsSrc, /\btruncate\b/);
  assert.match(sectionsSrc, /aria-expanded=\{storageDetailsOpen\}[\s\S]*?flex-wrap/);
  assert.match(sectionsSrc, /role="switch"[\s\S]*?flex-wrap/);
});

test('R349: MobileSubTabBar wraps grid2 and grid3 labels in auto-fit tracks while preserving nowrap scroll strips', () => {
  const grid3Html = renderToStaticMarkup(
    <MobileSubTabBar
      idPrefix="tactics-views"
      layout="grid3"
      ariaLabel="Tactics views"
      activeId="pitch"
      onChange={() => undefined}
      items={[
        { id: 'pitch', label: 'Pitch XI' },
        { id: 'prep', label: 'Match Prep' },
        { id: 'setpieces', label: 'Set Pieces' },
      ]}
    />,
  );
  assert.match(
    grid3Html,
    /grid grid-cols-\[repeat\(auto-fit,minmax\(min\(100%,5\.5rem\),1fr\)\)\] md:grid-cols-3/,
  );
  assert.match(grid3Html, /whitespace-normal text-center leading-tight break-words/);
  assert.doesNotMatch(grid3Html, /\bwhitespace-nowrap\b/);
  assert.doesNotMatch(grid3Html, /\btruncate\b/);

  const grid2Html = renderToStaticMarkup(
    <MobileSubTabBar
      idPrefix="matches-views"
      layout="grid2"
      ariaLabel="Match views"
      activeId="matches"
      onChange={() => undefined}
      items={[
        { id: 'matches', label: 'Match Log' },
        { id: 'trends', label: 'Trends & xG' },
      ]}
    />,
  );
  assert.match(
    grid2Html,
    /grid grid-cols-\[repeat\(auto-fit,minmax\(min\(100%,8rem\),1fr\)\)\] md:grid-cols-2/,
  );
  assert.match(grid2Html, /whitespace-normal text-center leading-tight break-words/);
  assert.doesNotMatch(grid2Html, /\bwhitespace-nowrap\b/);
  assert.doesNotMatch(grid2Html, /\btruncate\b/);

  const scrollHtml = renderToStaticMarkup(
    <MobileSubTabBar
      idPrefix="transfers-views"
      layout="scroll"
      ariaLabel="Transfer views"
      activeId="shortlist"
      onChange={() => undefined}
      items={[
        { id: 'shortlist', label: 'Shortlist' },
        { id: 'decisions', label: 'Decisions' },
      ]}
    />,
  );
  assert.match(scrollHtml, /flex flex-nowrap overflow-x-auto/);
  assert.match(scrollHtml, /\bwhitespace-nowrap\b/);
  assert.match(scrollHtml, /\btruncate\b/);
});
