import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R417: AppMainContent tightens desktop top padding and stack spacing while preserving mobile padding and safe-area insets', () => {
  const src = readSrc('src/components/shell/AppMainContent.tsx');
  assert.match(src, /pt-2 sm:pt-5 desktop-shell:pt-3/);
  assert.match(src, /space-y-2\.5 sm:space-y-5 desktop-shell:space-y-2\.5/);
  assert.match(src, /env\(safe-area-inset-left,0px\)/);
  assert.match(src, /env\(safe-area-inset-right,0px\)/);
  assert.match(src, /env\(safe-area-inset-bottom,0px\)/);
});

test('R417: ClubBaselineStrip slims desktop strip height and vertical padding without losing heading ownership', () => {
  const src = readSrc('src/components/shell/ClubBaselineStrip.tsx');
  assert.match(src, /min-h-\[44px\] desktop-shell:min-h-8 px-4 py-1\.5/);
  assert.match(src, /const ownsPrimaryHeading =/);
});

test('R417: only AppHeader renders the desktop FM27 KB button (no duplicate in TacticalWarRoom)', () => {
  const headerSrc = readSrc('src/components/shell/AppHeader.tsx');
  const tacticsSrc = readSrc('src/components/TacticalWarRoom.tsx');
  assert.match(headerSrc, /FM27 KB/);
  assert.doesNotMatch(tacticsSrc, /FM27 KB/);
});

test('R417: InteractivePitchBuilder merges Pitch view lens, Game phase stage, and type-meta Avg XI Fit into one horizontal control row', () => {
  const src = readSrc('src/components/InteractivePitchBuilder.tsx');
  const mergedRowMatch = src.match(
    /aria-label="Pitch view lens"[\s\S]*?aria-label="Game phase stage"[\s\S]*?Avg XI Fit:/,
  );
  assert.ok(
    mergedRowMatch,
    'Expected Pitch view lens, Game phase stage, and Avg XI Fit inside the same control row',
  );
  // Ensure Avg XI Fit uses type-meta rather than legacy text-micro
  assert.match(
    src,
    /<span className="type-meta font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0 md:ml-auto">\s*Avg XI Fit:/,
  );
  assert.doesNotMatch(src, /text-micro[^"]*">\s*Avg XI Fit:/);
  // Preserve roving keyboard navigation and aria-pressed semantics
  assert.match(src, /role="radiogroup"\s+aria-label="Pitch view lens"/);
  assert.match(src, /onKeyDown=\{\(e\) => handlePitchLensKeyDown\(e, index\)\}/);
  assert.match(src, /role="group"\s+aria-label="Game phase stage"/);
});

test('R417: SetPiecesAndTraining flattens nested tablist into aria-pressed group while keeping MobileViewLensPicker', () => {
  const src = readSrc('src/components/SetPiecesAndTraining.tsx');
  assert.doesNotMatch(src, /useRovingTablist/);
  assert.doesNotMatch(src, /role="tablist"/);
  assert.match(src, /role="group"\s+aria-label="Set Piece Categories"/);
  assert.match(src, /aria-pressed=\{isActive\}/);
  assert.match(src, /<MobileViewLensPicker/);
});

test('R593: SquadTrainingView flattens nested desktop tablist into aria-pressed group while keeping MobileViewLensPicker', () => {
  const src = readSrc('src/components/squad/SquadTrainingView.tsx');
  assert.doesNotMatch(src, /useRovingTablist/);
  assert.doesNotMatch(src, /role="tablist"/);
  assert.match(src, /role="group"\s+aria-label="Squad Training Views"/);
  assert.match(src, /aria-pressed=\{isActive\}/);
  assert.match(src, /<MobileViewLensPicker/);
});
