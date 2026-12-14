import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

test('keyboard focus has a ring that utility classes cannot remove', () => {
  const css = read('src/index.css');
  const rule = css.match(/:focus-visible\s*\{[^}]*\}/);
  assert.ok(rule, 'a :focus-visible rule must exist');
  assert.match(rule![0], /outline:\s*2px solid/, 'ring must be at least 2px');
  assert.match(rule![0], /outline-offset:\s*2px/);
  assert.doesNotMatch(rule![0], /border-radius/, 'must not reshape a rounded button');

  // The rule has to sit outside @layer, otherwise `focus:outline-none` wins.
  const ruleIndex = css.indexOf(':focus-visible');
  const layerBlock = css.match(/@layer\s+base\s*\{[\s\S]*?\n\}/);
  if (layerBlock) {
    const inside = css.slice(0, layerBlock.index! + layerBlock[0].length).includes(':focus-visible');
    assert.equal(inside, false, 'the focus rule must be unlayered');
  }
  assert.ok(ruleIndex > -1);

  assert.match(css, /outline-color:\s*#34d399/, 'dark mode needs its own ring colour');
  assert.match(css, /forced-colors:\s*active/, 'high-contrast mode needs a ring too');
});

test('the desktop tab strip meets the 24px minimum target size', () => {
  const header = read('src/components/shell/AppHeader.tsx');
  const tabClass = header.match(/inline-flex items-center min-h-\[36px\][^`]*/);
  assert.ok(tabClass, 'tab buttons should carry an explicit minimum height');
  assert.match(header, /md:min-h-\[36px\] flex items-center/, 'brand link needs the same floor');
  assert.doesNotMatch(header, /md:min-h-0 flex items-center text-base/, 'the old 28px brand link is gone');
});

test('filled emerald pills keep readable text in both themes', () => {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.tsx') && read(full).includes('bg-emerald-600 text-white')) {
        offenders.push(full);
      }
    }
  };
  walk('src');
  assert.deepEqual(offenders, [], 'white on emerald-600 is 3.65:1; use emerald-700 or dark text');
});

test('the empty-state hint is not the muted grey that failed the contrast check', () => {
  const src = read('src/components/EmptyStatePanel.tsx');
  assert.match(src, /text-slate-600 dark:text-slate-400/);
  assert.doesNotMatch(src, /dark:text-slate-500/);
});

test('icon-only send button keeps an accessible name on mobile', () => {
  const src = read('src/components/analyst/AnalystComposer.tsx');
  const submit = src.slice(src.indexOf('type="submit"'), src.indexOf('type="submit"') + 400);
  assert.match(submit, /aria-label="Send message"/, 'the label is hidden below 640px');
});

test('MobilePlayerCard keeps WCAG contrast and includes visible VS text in aria-label', () => {
  const src = read('src/components/mobile/MobilePlayerCard.tsx');
  assert.doesNotMatch(src, /dark:text-slate-500/);
  assert.match(src, /aria-label=\{`VS — Compare \$\{p\.name\}`\}/);
});

test('R151: MetricInfoPopover trigger meets 36px minimum touch size on touch viewports and avoids outer truncate clipping', () => {
  const popover = read('src/components/MetricInfoPopover.tsx');
  assert.match(popover, /min-h-\[36px\]\s+min-w-\[36px\]/);
  assert.doesNotMatch(popover, /sm:min-h-\[2\dpx\]/);
  assert.doesNotMatch(popover, /sm:min-w-\[2\dpx\]/);

  const strip = read('src/components/PlayerModalMobileStrip.tsx');
  assert.doesNotMatch(
    strip,
    /className="[^"]*truncate[^"]*">\s*<span className="truncate">Durability<\/span>\s*<MetricInfoPopover/
  );
  assert.match(
    strip,
    /className="[^"]*min-w-0[^"]*">\s*<span className="truncate">Durability<\/span>\s*<MetricInfoPopover metricId="durability" \/>/
  );
});

test('WCAG 2.2: portalled popovers share focus management, narrow aria-modal, and aligned dialog semantics', () => {
  const metricPopover = read('src/components/MetricInfoPopover.tsx');
  assert.match(metricPopover, /usePopoverFocus\(/);
  assert.match(metricPopover, /isModal:\s*isNarrow/);
  assert.match(metricPopover, /tabIndex=\{-1\}/);
  assert.match(metricPopover, /aria-modal="true"/);
  assert.match(metricPopover, /aria-haspopup="dialog"/);

  const levelPicker = read('src/components/analyst/AnalystLevelPicker.tsx');
  assert.match(levelPicker, /usePopoverFocus\(/);
  assert.match(levelPicker, /isModal:\s*isNarrow/);
  assert.match(levelPicker, /tabIndex=\{-1\}/);
  assert.match(levelPicker, /aria-modal="true"/);
  assert.match(levelPicker, /aria-haspopup="dialog"/);
  assert.doesNotMatch(levelPicker, /aria-haspopup="listbox"/);

  const metaBadge = read('src/components/meta/MetaRatingBadge.tsx');
  assert.match(metaBadge, /usePopoverFocus\(/);
  assert.match(metaBadge, /tabIndex=\{-1\}/);
  assert.match(metaBadge, /<MobileSheetFrame/);
});

test('WCAG 2.2: Fm27BinaryCalibrationLab wires useModalDialog, trapTabKey, and tabIndex={-1}', () => {
  const lab = read('src/components/Fm27BinaryCalibrationLab.tsx');
  assert.match(lab, /useModalDialog\(\{\s*isOpen,\s*onClose,\s*surfaceRef,\s*rootRef\s*\}\)/);
  assert.match(lab, /ref=\{rootRef\}/);
  assert.match(lab, /ref=\{surfaceRef\}/);
  assert.match(lab, /tabIndex=\{-1\}/);
  assert.match(lab, /trapTabKey\(e,\s*surfaceRef\.current,\s*document\.activeElement\)/);
});

test('WCAG 2.2: all 11 form controls across 5 views have programmatic accessible labels', () => {
  const palette = read('src/components/CommandPaletteModal.tsx');
  assert.match(palette, /id="command-palette-search"/);
  assert.match(palette, /name="command-palette-search"/);
  assert.match(palette, /aria-label="Search players, staff, tabs, or status"/);

  const attrs = read('src/components/player-detail/AttributesTab.tsx');
  assert.match(attrs, /useId\(\)/);
  assert.match(attrs, /htmlFor=\{ipRoleSelectId\}/);
  assert.match(attrs, /id=\{ipRoleSelectId\}/);
  assert.match(attrs, /htmlFor=\{oopRoleSelectId\}/);
  assert.match(attrs, /id=\{oopRoleSelectId\}/);

  const kb = read('src/components/KnowledgeBasePanel.tsx');
  assert.match(kb, /aria-label="Search FM27 mechanics"/);
  assert.match(kb, /aria-label="Paste tactical advice or AI reply to check FM27 accuracy"/);
  assert.match(kb, /aria-label="Search FM27 roles or key attributes"/);

  const lab = read('src/components/Fm27BinaryCalibrationLab.tsx');
  assert.match(lab, /aria-label="Team instruction phase"/);
  assert.match(lab, /aria-label="Team instruction category"/);
  assert.match(lab, /aria-label="Team instruction label"/);
  assert.match(lab, /aria-label="Team instruction match type"/);

  const gov = read('src/components/calibration/CalibrationGovernanceTab.tsx');
  assert.match(gov, /aria-label="Paste FM27 Binary Dictionary JSON to preview and merge"/);
});

test('WCAG 2.2: CommandPaletteModal exposes combobox/listbox/option semantics and SquadDataTable exposes aria-sort', () => {
  const palette = read('src/components/CommandPaletteModal.tsx');
  assert.match(palette, /role="combobox"/);
  assert.match(palette, /aria-expanded=\{filteredItems\.length > 0\}/);
  assert.match(palette, /aria-controls="command-palette-listbox"/);
  assert.match(palette, /aria-autocomplete="list"/);
  assert.match(palette, /aria-activedescendant=\{activeOptionId\}/);
  assert.match(palette, /id="command-palette-listbox"/);
  assert.match(palette, /role="listbox"/);
  assert.match(palette, /role="option"/);
  assert.match(palette, /aria-selected=\{isSelected\}/);

  const table = read('src/components/squad/SquadDataTable.tsx');
  const ariaSortMatches = table.match(/aria-sort=/g) ?? [];
  assert.equal(ariaSortMatches.length, 2, 'Both pinned Player th and dynamic sortable th must declare aria-sort');
  const hiddenArrowMatches = table.match(/<span aria-hidden="true" className="text-emerald-400">/g) ?? [];
  assert.equal(hiddenArrowMatches.length, 2, 'Both sort arrow spans must be hidden from assistive tech');
});
