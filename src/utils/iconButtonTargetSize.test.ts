import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const indexCss = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
const iconButtonSource = readFileSync(
  new URL('../components/IconButton.tsx', import.meta.url),
  'utf8',
);
const autoSyncSource = readFileSync(
  new URL('../components/AutoSyncWorkspace.tsx', import.meta.url),
  'utf8',
);
const anchoredPickerSource = readFileSync(
  new URL('../components/AnchoredListboxPicker.tsx', import.meta.url),
  'utf8',
);
const analystPickerSource = readFileSync(
  new URL('../components/analyst/AnalystLevelPicker.tsx', import.meta.url),
  'utf8',
);
const metricPopoverSource = readFileSync(
  new URL('../components/MetricInfoPopover.tsx', import.meta.url),
  'utf8',
);
const governanceSource = readFileSync(
  new URL('../components/calibration/CalibrationGovernanceTab.tsx', import.meta.url),
  'utf8',
);
const squadTableSource = readFileSync(
  new URL('../components/squad/SquadDataTable.tsx', import.meta.url),
  'utf8',
);
const knowledgeBaseSource = readFileSync(
  new URL('../components/KnowledgeBasePanel.tsx', import.meta.url),
  'utf8',
);
const knowledgeBaseRolesSource = readFileSync(
  new URL('../components/knowledge-base/KnowledgeBaseRolesTab.tsx', import.meta.url),
  'utf8',
);
const a11yAuditSource = readFileSync(
  new URL('../../scripts/a11y-audit.mjs', import.meta.url),
  'utf8',
);

test('src/index.css defines @utility target-min with 24px desktop and 44px touch/mobile minimums', () => {
  assert.match(indexCss, /@utility\s+target-min\s*\{/);
  assert.match(indexCss, /min-width:\s*1\.5rem;/);
  assert.match(indexCss, /min-height:\s*1\.5rem;/);
  assert.match(indexCss, /@media\s*\(max-width:\s*1023px\),\s*\(pointer:\s*coarse\)/);
  assert.match(indexCss, /min-width:\s*2\.75rem;/);
  assert.match(indexCss, /min-height:\s*2\.75rem;/);
  // Global focus-visible outline must remain intact.
  assert.match(indexCss, /:focus-visible\s*\{/);
});

test('IconButton enforces native button, required aria-label, target-min, and focus visibility', () => {
  assert.match(iconButtonSource, /'aria-label':\s*string;/);
  assert.match(iconButtonSource, /type\s*=\s*'button'/);
  assert.match(iconButtonSource, /target-min inline-flex items-center justify-center shrink-0/);
  assert.doesNotMatch(iconButtonSource, /outline-none/);
});

test('all six affected components adopt IconButton or target-min with accessible labels', () => {
  // AutoSyncWorkspace chip remove buttons
  assert.match(autoSyncSource, /import\s+\{\s*IconButton\s*\}\s+from\s+'\.\/IconButton'/);
  assert.match(autoSyncSource, /<IconButton[\s\S]*?aria-label=\{`Remove \$\{fmFile\.name\}`\}/);
  assert.match(autoSyncSource, /<IconButton[\s\S]*?aria-label=\{`Remove \$\{img\.name\}`\}/);

  // AnchoredListboxPicker close button (desktop IconButton + mobile MobileSheetFrame 44px close button)
  // shared by AnalystLevelPicker and MobileViewLensPicker
  assert.match(anchoredPickerSource, /import\s+\{\s*IconButton\s*\}\s+from\s+'\.\/IconButton'/);
  const pickerIconButtons = anchoredPickerSource.match(/<IconButton\b/g) ?? [];
  assert.equal(pickerIconButtons.length, 1);
  assert.match(anchoredPickerSource, /<MobileSheetFrame\b/);
  assert.match(analystPickerSource, /<AnchoredListboxPicker\b/);

  // MetricInfoPopover close button (desktop IconButton + mobile MobileSheetFrame 44px close button)
  assert.match(metricPopoverSource, /import\s+\{\s*IconButton\s*\}\s+from\s+'\.\/IconButton'/);
  const popoverIconButtons =
    metricPopoverSource.match(/<IconButton[\s\S]*?\/>|<IconButton[\s\S]*?<\/IconButton>/g) ?? [];
  assert.equal(popoverIconButtons.length, 1);
  assert.match(metricPopoverSource, /<MobileSheetFrame\b/);
  for (const snippet of popoverIconButtons) {
    assert.doesNotMatch(snippet, /focus-visible:outline-none/);
  }

  // CalibrationGovernanceTab delete rule buttons
  assert.match(governanceSource, /import\s+\{\s*IconButton\s*\}\s+from\s+'\.\.\/IconButton'/);
  const governanceIconButtons = governanceSource.match(/<IconButton\b/g) ?? [];
  assert.equal(governanceIconButtons.length, 3);

  // SquadDataTable sortable headers
  const squadTargetMins = squadTableSource.match(/target-min inline-flex items-center/g) ?? [];
  assert.equal(squadTargetMins.length, 2);

  // KnowledgeBasePanel category, tier, role phase, and position filter pills and row gap
  assert.match(knowledgeBaseSource, /className="flex flex-wrap gap-1\.5"/);
  assert.match(
    knowledgeBaseRolesSource,
    /target-min inline-flex items-center justify-center rounded-md/,
  );
  const kbMechanicsRoundedMd =
    knowledgeBaseSource.match(
      /min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[24px\] desktop-shell:min-w-\[24px\] inline-flex items-center justify-center rounded-md/g,
    ) ?? [];
  assert.equal(
    kbMechanicsRoundedMd.length,
    3,
    'Expected 44px mobile / 24px desktop-shell targets on unified rounded-md KnowledgeBasePanel category, verification tier, and status chips',
  );
  const kbRoleTargetMins =
    knowledgeBaseRolesSource.match(
      /target-min inline-flex items-center justify-center rounded-lg/g,
    ) ?? [];
  assert.equal(
    kbRoleTargetMins.length,
    1,
    'Expected target-min on KnowledgeBaseRolesTab role phase pills',
  );
});

test('scripts/a11y-audit.mjs includes automated WCAG 2.2 SC 2.5.8 target-size audit and exception filters', () => {
  assert.match(a11yAuditSource, /async function runTargetSizeChecks\(/);
  assert.match(a11yAuditSource, /MIN_TARGET_CSS_PX\s*=\s*24/);
  assert.match(a11yAuditSource, /isVisuallyHidden/);
  assert.match(a11yAuditSource, /isInlineProseLink/);
  assert.match(a11yAuditSource, /hasPassingLabelWrapper/);
  assert.match(a11yAuditSource, /await runTargetSizeChecks\(client,/);
});
