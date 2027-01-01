/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R708: MobileSectionBanner wraps back-button and heading without whitespace-nowrap', () => {
  const src = readSrc('src/components/mobile/MobileSectionBanner.tsx');
  assert.match(src, /flex\s+flex-wrap\s+items-center/);
  assert.match(src, /break-words/);
  assert.doesNotMatch(src, /whitespace-nowrap/);
});

test('R708: SetPiecesAndTraining Export Routine button wraps inside max-w-full on mobile and stays single-line on sm:', () => {
  const src = readSrc('src/components/SetPiecesAndTraining.tsx');
  assert.match(
    src,
    /onClick=\{\(\)\s*=>\s*handleExportRoutine\(activeRoutine\)\}[\s\S]*?className="[^"]*flex-wrap[^"]*max-w-full[^"]*whitespace-normal[^"]*sm:whitespace-nowrap/,
  );
});

test('R708: League All pins one compact Club identity column on mobile, truncates club names, and aligns sm: dual sticky columns in rem', () => {
  const leagueSrc = readSrc('src/components/LeagueReportPanel.tsx');
  const tableSrc = readSrc('src/components/DataTable.tsx');

  // DataTable supports responsive stickyLeftBreakpoint
  assert.match(tableSrc, /stickyLeftBreakpoint\?:\s*'always'\s*\|\s*'sm'/);
  assert.match(tableSrc, /col\.stickyLeftBreakpoint\s*===\s*'sm'/);

  // Pos column pins only at sm: with matching 4rem (w-16 / min-w-16 / max-w-16) units
  assert.match(leagueSrc, /stickyLeftBreakpoint:\s*'sm'/);
  assert.match(leagueSrc, /stickyLeftClassName:\s*'sm:left-0'/);
  assert.match(leagueSrc, /hidden sm:table-cell[^']*sm:w-16 sm:min-w-16 sm:max-w-16/);
  assert.doesNotMatch(leagueSrc, /sm:max-w-\[64px\]/);

  // Club column pins at left-0 on mobile and sm:left-16 on desktop in All view (and left-0 in Standings) with viewport-bounded responsive mobile width
  assert.match(
    leagueSrc,
    /stickyLeftClassName:\s*isAllView\s*\?\s*'left-0 sm:left-16'\s*:\s*'left-0'/,
  );
  assert.match(leagueSrc, /w-\[min\(10rem,48vw\)\] min-w-\[min\(8\.25rem,46vw\)\] max-w-\[48vw\]/);
  assert.match(leagueSrc, /<span className="truncate">\{row\.clubName\}<\/span>/);
  assert.match(leagueSrc, /title=\{row\.clubName\}/);
});

test('R708: src/index.css removes global html/body overflow-x: clip while preserving short-viewport custom variant', () => {
  const css = readSrc('src/index.css');
  assert.doesNotMatch(css, /html,\s*body\s*\{\s*overflow-x:\s*clip;\s*\}/);
  assert.match(css, /@custom-variant\s+short-viewport\s+\(@media\s+\(max-height:\s*500px\)\);/);
});

test('R708: MobileSheetFrame and ScoutTargetDetailModal use outer vertical scroll, short-viewport compaction, and slimmed header', () => {
  const frameSrc = readSrc('src/components/MobileSheetFrame.tsx');
  const dossierSrc = readSrc('src/components/ScoutTargetDetailModal.tsx');

  const surfaceMatch = frameSrc.match(/surfaceClass:\s*`([^`]+)`/);
  assert.ok(surfaceMatch, 'Expected surfaceClass template literal in MobileSheetFrame.tsx');
  const surfaceTokens = surfaceMatch[1].trim().split(/\s+/);

  assert.ok(surfaceTokens.includes('overflow-y-auto'));
  assert.ok(surfaceTokens.includes('overscroll-contain'));
  assert.equal(
    surfaceTokens.includes('overflow-hidden'),
    false,
    'MobileSheetFrame surfaceClass must not apply unconditional overflow-hidden',
  );
  if (surfaceTokens.includes('desktop-shell:overflow-hidden')) {
    assert.ok(
      surfaceTokens.includes('short-viewport:overflow-y-auto'),
      'desktop-shell:overflow-hidden must be paired with short-viewport:overflow-y-auto',
    );
    assert.ok(
      surfaceTokens.indexOf('desktop-shell:overflow-hidden') <
        surfaceTokens.indexOf('short-viewport:overflow-y-auto'),
      'short-viewport:overflow-y-auto must follow desktop-shell:overflow-hidden',
    );
  }
  assert.match(frameSrc, /sm:hidden short-viewport:hidden/);
  assert.match(
    frameSrc,
    /flex-1 min-h-\[11rem\] desktop-shell:min-h-0 short-viewport:min-h-\[11rem\]/,
  );

  // Secondary metadata moved into scrollable body
  assert.match(dossierSrc, /data-testid="scout-dossier-metadata"/);
});

test('R708/R746: BackupRestoreConfirmModal, ClearSavedDataModal, FindSimilarReplacementsDrawer, KnowledgeBasePanel, Fm27BinaryCalibrationLab, and SetPieceImportAuditDrawer enforce outer scroll and short-viewport compaction', () => {
  const backupSrc = readSrc('src/components/BackupRestoreConfirmModal.tsx');
  assert.match(backupSrc, /<DestructiveConfirmModalShell\b/);
  assert.match(backupSrc, /scrollBehavior="outer"/);

  const clearSrc = readSrc('src/components/ClearSavedDataModal.tsx');
  assert.match(clearSrc, /<DestructiveConfirmModalShell\b/);
  assert.match(clearSrc, /scrollBehavior="outer"/);

  const shellSrc = readSrc('src/components/DestructiveConfirmModalShell.tsx');
  assert.match(shellSrc, /scrollBehavior\s*=\s*'outer'/);
  assert.match(shellSrc, /short-viewport:max-h-full/);
  assert.match(shellSrc, /short-viewport:py-2/);
  assert.match(shellSrc, /overflow-y-auto overscroll-contain/);
  assert.match(shellSrc, /min-h-\[11rem\]/);

  const drawerShellSrc = readSrc('src/components/ui/SlideOverDrawerShell.tsx');
  assert.match(drawerShellSrc, /short-viewport:max-h-full/);
  assert.match(drawerShellSrc, /short-viewport:py-2/);
  assert.match(drawerShellSrc, /overflow-y-auto overscroll-contain/);
  assert.match(drawerShellSrc, /short-viewport:hidden/);

  const similarSrc = readSrc('src/components/recruitment/FindSimilarReplacementsDrawer.tsx');
  assert.match(similarSrc, /<SlideOverDrawerShell\b/);
  assert.match(similarSrc, /headerTestId="find-similar-header"/);
  assert.match(similarSrc, /min-h-\[11rem\] desktop-shell:min-h-0 short-viewport:min-h-\[11rem\]/);

  const kbSrc = readSrc('src/components/KnowledgeBasePanel.tsx');
  assert.match(kbSrc, /data-testid="kb-sticky-header"/);
  assert.match(kbSrc, /short-viewport:py-2/);
  assert.match(kbSrc, /overscroll-contain/);

  const labSrc = readSrc('src/components/Fm27BinaryCalibrationLab.tsx');
  assert.match(labSrc, /short-viewport:max-h-full/);
  assert.match(labSrc, /short-viewport:py-2/);
  assert.match(labSrc, /overflow-y-auto overscroll-contain/);
  assert.match(labSrc, /min-h-\[11rem\] desktop-shell:min-h-0 short-viewport:min-h-\[11rem\]/);
  assert.match(labSrc, /sm:sticky sm:top-0 sm:z-10 short-viewport:static/);

  const auditSrc = readSrc('src/components/SetPieceImportAuditDrawer.tsx');
  assert.match(auditSrc, /<SlideOverDrawerShell\b/);
  assert.match(auditSrc, /short-viewport:py-2/);
  assert.match(auditSrc, /overflow-y-auto overscroll-contain/);
  assert.match(auditSrc, /min-h-\[11rem\] desktop-shell:min-h-0 short-viewport:min-h-\[11rem\]/);

  const rivalSrc = readSrc('src/components/RivalSquadDrawer.tsx');
  assert.match(rivalSrc, /<SlideOverDrawerShell\b/);

  const saveLibrarySrc = readSrc('src/components/shell/SaveLibraryDrawer.tsx');
  assert.match(saveLibrarySrc, /<SlideOverDrawerShell\b/);
});
