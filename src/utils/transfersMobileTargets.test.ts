/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R473: Regression assertions for Transfers mobile layout wrapping and 44x44px
 * touch targets across ShortlistFilterDrawer, PlayerFilterControls,
 * ContractExpiryCentre, PositionalDepthView, LoanStrategyView, and ShortlistView,
 * plus R709's 2.75rem (44px) mobile floor on @utility target-min in src/index.css.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shortlistFilterDrawerSource = readFileSync(
  new URL('../components/recruitment/ShortlistFilterDrawer.tsx', import.meta.url),
  'utf8',
);
const playerFilterControlsSource = readFileSync(
  new URL('../components/filters/PlayerFilterControls.tsx', import.meta.url),
  'utf8',
);
const contractExpiryCentreSource = readFileSync(
  new URL('../components/recruitment/ContractExpiryCentre.tsx', import.meta.url),
  'utf8',
);
const positionalDepthViewSource = readFileSync(
  new URL('../components/recruitment/PositionalDepthView.tsx', import.meta.url),
  'utf8',
);
const loanStrategyViewSource = readFileSync(
  new URL('../components/recruitment/LoanStrategyView.tsx', import.meta.url),
  'utf8',
);
const shortlistViewSource = readFileSync(
  new URL('../components/recruitment/ShortlistView.tsx', import.meta.url),
  'utf8',
);
const indexCssSource = readFileSync(new URL('../index.css', import.meta.url), 'utf8');

test('R473: ShortlistFilterDrawer wraps Save Preset and Rename Preset forms and enforces 44px mobile controls', () => {
  // Rename Preset and Save Preset forms wrap cleanly instead of fixed-width non-wrapping inline-flex
  assert.doesNotMatch(shortlistFilterDrawerSource, /\bw-40\b/);
  assert.doesNotMatch(shortlistFilterDrawerSource, /\bw-48\b/);
  assert.match(
    shortlistFilterDrawerSource,
    /onSubmit=\{\(e\) => handleRenameSubmit\(e, preset\.id\)\}\s+className="flex flex-wrap items-center gap-1\.5 w-full max-w-full min-w-0"/,
  );
  assert.match(
    shortlistFilterDrawerSource,
    /onSubmit=\{handleSavePresetSubmit\}\s+className="flex flex-wrap items-center gap-1\.5 w-full max-w-full min-w-0 desktop-shell:w-auto"/,
  );

  // All interactive controls in ShortlistFilterDrawer use 44px mobile / 36px desktop-shell instead of 36px target-min
  assert.doesNotMatch(shortlistFilterDrawerSource, /\btarget-min\b/);
  const drawer44Controls =
    shortlistFilterDrawerSource.match(/min-h-\[44px\][^"]*desktop-shell:min-h-\[36px\]/g) ?? [];
  assert.ok(
    drawer44Controls.length >= 12,
    `Expected at least 12 44px mobile / 36px desktop-shell controls in ShortlistFilterDrawer, found ${drawer44Controls.length}`,
  );
});

test('R473: PlayerFilterControls raises filter inputs, selects, and buttons to 44px on mobile with desktop-shell compaction', () => {
  assert.doesNotMatch(playerFilterControlsSource, /\btarget-min\b/);
  const filterControls44 =
    playerFilterControlsSource.match(/min-h-\[44px\][^"]*desktop-shell:min-h-\[36px\]/g) ?? [];
  assert.ok(
    filterControls44.length >= 9,
    `Expected at least 9 44px mobile / 36px desktop-shell control styles in PlayerFilterControls, found ${filterControls44.length}`,
  );
});

test('R473: ContractExpiryCentre player-name buttons enforce 44px mobile min-width alongside min-h-11', () => {
  assert.match(
    contractExpiryCentreSource,
    /min-h-11 desktop-shell:min-h-7 min-w-\[44px\] desktop-shell:min-w-0/,
  );
});

test('R473: PositionalDepthView secondary cover and on-loan-in pills enforce a 44x44px mobile touch floor', () => {
  const pillMatches =
    positionalDepthViewSource.match(
      /min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-0 desktop-shell:min-w-0/g,
    ) ?? [];
  assert.equal(
    pillMatches.length,
    2,
    `Expected both secondary cover and on-loan-in pills to enforce 44x44px mobile floor, found ${pillMatches.length}`,
  );
});

test('R473: LoanStrategyView header action buttons and player buttons enforce 44px mobile touch height', () => {
  assert.doesNotMatch(loanStrategyViewSource, /min-h-\[40px\]/);
  const headerButtons =
    loanStrategyViewSource.match(/min-h-\[44px\] desktop-shell:min-h-\[34px\]/g) ?? [];
  assert.equal(
    headerButtons.length,
    2,
    `Expected both Shortlisted Loan Options and Ask Analyst for Loan Plan buttons to enforce min-h-[44px] desktop-shell:min-h-[34px], found ${headerButtons.length}`,
  );
  const playerAndLinkButtons =
    loanStrategyViewSource.match(
      /target-min inline-flex items-center min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[24px\] desktop-shell:min-w-0/g,
    ) ?? [];
  assert.equal(
    playerAndLinkButtons.length,
    4,
    `Expected incoming loan filter link and all three player button groups to enforce 44x44px mobile targets, found ${playerAndLinkButtons.length}`,
  );
});

test('R473: ShortlistView toolbar controls enforce 44px mobile height with min-w-[112px] select and wrapping card headers', () => {
  assert.doesNotMatch(shortlistViewSource, /min-h-\[40px\]/);
  assert.match(
    shortlistViewSource,
    /min-w-\[112px\] flex-1 sm:flex-none min-h-\[44px\] desktop-shell:min-h-\[36px\]/,
  );
  const toolbar44 = shortlistViewSource.match(/min-h-\[44px\] desktop-shell:min-h-\[36px\]/g) ?? [];
  assert.ok(
    toolbar44.length >= 3,
    `Expected position select, Filters, and Show Hidden buttons to enforce min-h-[44px] desktop-shell:min-h-[36px], found ${toolbar44.length}`,
  );

  // Card headers wrap cleanly at 200% zoom and avoid min-h-[24px] title constraints
  assert.doesNotMatch(shortlistViewSource, /min-h-\[24px\]/);
  const wrappingCardHeaders =
    shortlistViewSource.match(/flex flex-wrap items-start gap-2 min-w-0/g) ?? [];
  assert.equal(
    wrappingCardHeaders.length,
    1,
    `Expected shared ShortlistCardHeader in ShortlistView to use flex-wrap, found ${wrappingCardHeaders.length}`,
  );
  const cardHeaderUsages = shortlistViewSource.match(/<ShortlistCardHeader\b/g) ?? [];
  assert.equal(
    cardHeaderUsages.length,
    3,
    `Expected all 3 full ShortlistView card headers to use shared ShortlistCardHeader, found ${cardHeaderUsages.length}`,
  );
});

test('R709: src/index.css enforces 2.75rem (44px) mobile/coarse-pointer floor on @utility target-min', () => {
  assert.match(
    indexCssSource,
    /@utility\s+target-min\s*\{[\s\S]*?@media\s*\(max-width:\s*1023px\),\s*\(pointer:\s*coarse\)\s*\{\s*min-width:\s*2\.75rem;\s*min-height:\s*2\.75rem;\s*\}/,
  );
});
