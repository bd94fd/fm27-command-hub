/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R533: Regression assertions for Tactics & Pitch Builder mobile ergonomics:
 * - FormationFitRetrainingDrawer view switcher wrapping and 44px mobile targets
 * - InteractivePitchBuilder Sandbox Draft button wrapping and 44px mobile targets
 * - LastMatchTacticBlueprintCard header buttons, IP/OOP role candidates, and selects
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const formationFitDrawerSource = readFileSync(
  new URL('../components/pitch/FormationFitRetrainingDrawer.tsx', import.meta.url),
  'utf8',
);
const interactivePitchBuilderSource = readFileSync(
  new URL('../components/InteractivePitchBuilder.tsx', import.meta.url),
  'utf8',
);
const lastMatchBlueprintSource = readFileSync(
  new URL('../components/LastMatchTacticBlueprintCard.tsx', import.meta.url),
  'utf8',
);

test('R533: FormationFitRetrainingDrawer wraps view switcher and enforces 44px mobile button targets', () => {
  // No mobile-level min-h-[36px] remains outside desktop-shell: overrides
  assert.doesNotMatch(formationFitDrawerSource, /(?<!desktop-shell:)min-h-\[36px\]/);

  // Header view switcher wraps cleanly on narrow viewports and restores inline-flex on desktop-shell
  assert.match(
    formationFitDrawerSource,
    /role="group"\s+aria-label="Formation Fit and Retraining views"\s+className="flex flex-wrap items-center gap-1 w-full max-w-full min-w-0 desktop-shell:inline-flex desktop-shell:w-auto/,
  );

  // Both view toggle buttons allow wrapping on mobile and restore nowrap on desktop-shell
  const wrappingToggleButtons =
    formationFitDrawerSource.match(
      /min-h-\[44px\] desktop-shell:min-h-\[36px\] flex-1 basis-\[7rem\] sm:flex-initial sm:basis-auto min-w-0 px-3 py-1\.5 rounded-md text-xs font-semibold transition cursor-pointer whitespace-normal text-center desktop-shell:whitespace-nowrap/g,
    ) ?? [];
  assert.equal(
    wrappingToggleButtons.length,
    2,
    `Expected both view toggle buttons to wrap and enforce 44px mobile / 36px desktop-shell height, found ${wrappingToggleButtons.length}`,
  );

  // Apply button enforces 44x44px mobile target with desktop-shell compaction
  assert.match(
    formationFitDrawerSource,
    /min-h-\[44px\] desktop-shell:min-h-\[36px\] min-w-\[44px\] desktop-shell:min-w-0/,
  );

  // All 4 drawer buttons (2 view toggles, Apply, conditional View all) enforce 44px mobile / 36px desktop-shell
  const drawerButtons44 =
    formationFitDrawerSource.match(/min-h-\[44px\] desktop-shell:min-h-\[36px\]/g) ?? [];
  assert.equal(
    drawerButtons44.length,
    4,
    `Expected all 4 drawer buttons to enforce min-h-[44px] desktop-shell:min-h-[36px], found ${drawerButtons44.length}`,
  );
});

test('R533: InteractivePitchBuilder Sandbox Draft bar wraps actions and enforces 44px mobile buttons', () => {
  const sandboxBarMatch = interactivePitchBuilderSource.match(
    /data-testid="sandbox-draft-bar"[\s\S]*?<\/div>\s*\)\}/,
  );
  assert.ok(sandboxBarMatch, 'Expected sandbox-draft-bar markup in InteractivePitchBuilder.tsx');
  const sandboxBarSource = sandboxBarMatch[0];

  assert.doesNotMatch(sandboxBarSource, /min-h-\[36px\]/);
  assert.match(sandboxBarSource, /className="flex flex-wrap items-center gap-2"/);

  const sandboxButtons44 =
    sandboxBarSource.match(/min-h-\[44px\] desktop-shell:min-h-\[32px\]/g) ?? [];
  assert.equal(
    sandboxButtons44.length,
    2,
    `Expected both Commit to Preset and Discard Draft buttons to enforce min-h-[44px] desktop-shell:min-h-[32px], found ${sandboxButtons44.length}`,
  );
});

test('R533: LastMatchTacticBlueprintCard enforces 44px mobile heights on header buttons, role candidates, and selects', () => {
  // No mobile-level min-h-[36px] remains outside desktop-shell: overrides
  assert.doesNotMatch(lastMatchBlueprintSource, /(?<!desktop-shell:)min-h-\[36px\]/);

  // Reset, Audit Tactic in Analyst, and R759 substitute drilldown + disclosure buttons
  const headerButtons44 =
    lastMatchBlueprintSource.match(/min-h-\[44px\] desktop-shell:min-h-\[36px\]/g) ?? [];
  assert.equal(
    headerButtons44.length,
    4,
    `Expected Reset, Audit Tactic in Analyst, substitute drilldown, and substitutes disclosure buttons to enforce min-h-[44px] desktop-shell:min-h-[36px], found ${headerButtons44.length}`,
  );

  // IP and OOP role candidate buttons
  const candidateButtons44 =
    lastMatchBlueprintSource.match(
      /inline-flex items-center min-h-\[44px\] desktop-shell:min-h-0/g,
    ) ?? [];
  assert.equal(
    candidateButtons44.length,
    2,
    `Expected IP and OOP role candidate buttons to enforce inline-flex items-center min-h-[44px] desktop-shell:min-h-0, found ${candidateButtons44.length}`,
  );

  // IP and OOP role select elements
  const roleSelects44 =
    lastMatchBlueprintSource.match(/w-full min-h-\[44px\] desktop-shell:min-h-0/g) ?? [];
  assert.equal(
    roleSelects44.length,
    2,
    `Expected IP and OOP role <select> elements to enforce min-h-[44px] desktop-shell:min-h-0, found ${roleSelects44.length}`,
  );
});
