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
  assert.match(header, /(?:md|desktop-shell):min-h-\[36px\] flex items-center/, 'brand link needs the same floor');
  assert.doesNotMatch(header, /md:min-h-0 flex items-center text-base/, 'the old 28px brand link is gone');
});

test('filled emerald and amber CTAs keep readable WCAG AA contrast in both themes', () => {
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx')) continue;
      const src = read(full);
      // Inspect quoted className strings and ternary class branches
      const literals = src.matchAll(/(?:className\s*=\s*(?:"([^"]*)"|\{`([^`]*)`\}))|'([^']*)'/g);
      for (const m of literals) {
        const cls = m[1] ?? m[2] ?? m[3] ?? '';
        // Solid bg-emerald-600 or bg-amber-600 (excluding translucent tints like bg-emerald-600/15 and hover: variants)
        const hasSolidLowContrastBg =
          /(?:^|\s)(?:focus:)?bg-(?:emerald|amber)-600(?:\s|$)/.test(cls);
        const hasWhiteText = /(?:^|\s)(?:focus:)?text-white(?:\s|$)/.test(cls);
        const hasDarkTextOverride =
          /(?:^|\s)dark:(?:focus:)?text-slate-950(?:\s|$)/.test(cls);
        if (hasSolidLowContrastBg && hasWhiteText && !hasDarkTextOverride) {
          offenders.push(`${full}: ${cls.trim().slice(0, 120)}`);
        }
      }
    }
  };
  walk('src');
  assert.deepEqual(
    offenders,
    [],
    'solid emerald-600 / amber-600 with white text fails WCAG AA (3.65:1); use emerald-700/amber-700 + dark:bg-emerald-500/dark:bg-amber-400 dark:text-slate-950'
  );
});

test('dark-mode muted slate text and placeholders stay at slate-400 or brighter', () => {
  const offenders: string[] = [];
  const forbidden = /\b(?:dark:text-slate-[56]00|placeholder:text-slate-[56]00)\b/;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx')) continue;
      const lines = read(full).split('\n');
      lines.forEach((line, idx) => {
        const match = line.match(forbidden);
        if (match) {
          offenders.push(`${full}:${idx + 1} (${match[0]})`);
        }
      });
    }
  };
  walk('src');
  assert.deepEqual(
    offenders,
    [],
    'dark:text-slate-500/600 and placeholder:text-slate-500/600 fail WCAG AA on dark slate surfaces; use slate-400'
  );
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

test('AnalystLevelPicker and MetricInfoPopover reuse MobileSheetFrame on mobile and useAnchoredPopover on desktop', () => {
  const picker = read('src/components/analyst/AnalystLevelPicker.tsx');
  const popover = read('src/components/MetricInfoPopover.tsx');

  for (const src of [picker, popover]) {
    assert.match(src, /<MobileSheetFrame/);
    assert.match(src, /zIndexClass="z-\[80\]"/);
    assert.match(src, /useAnchoredPopover\(/);
    assert.match(src, /isNarrow/);
    assert.match(src, /tabIndex=\{-1\}/);
    assert.match(src, /aria-controls=\{open \? dialogId : undefined\}/);
    assert.match(src, /aria-labelledby=\{headingId\}/);
    assert.match(src, /ariaLabelledBy=\{headingId\}/);
    assert.match(src, /aria-expanded=\{open\}/);
    assert.match(src, /aria-haspopup="dialog"/);
  }

  assert.doesNotMatch(picker, /aria-haspopup="listbox"/);
  assert.match(picker, /handleListboxKeyDown\(/);
  assert.match(picker, /getOptionTabIndex\(/);
});

test('WCAG 2.2: MetaRatingBadge portalled popover shares focus management and MobileSheetFrame', () => {
  const metaBadge = read('src/components/meta/MetaRatingBadge.tsx');
  assert.match(metaBadge, /usePopoverDialog\(/);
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
  const dataTable = read('src/components/DataTable.tsx');
  const ariaSortMatches = table.match(/ariaSort:/g) ?? [];
  assert.equal(ariaSortMatches.length, 2, 'Both pinned Player column and dynamic sortable columns must declare ariaSort');
  assert.match(dataTable, /aria-sort=\{col\.ariaSort\}/, 'DataTable must forward col.ariaSort onto th elements');
  const hiddenArrowMatches = table.match(/<span aria-hidden="true" className="text-emerald-400">/g) ?? [];
  assert.equal(hiddenArrowMatches.length, 2, 'Both sort arrow spans must be hidden from assistive tech');
});

test('R191 visual hierarchy: Outfit Variable covers h1-h6, 4 heading-scale utilities exist, and tabular-nums is decoupled from font-mono', () => {
  const css = read('src/index.css');
  assert.match(css, /h1,\s*h2,\s*h3,\s*h4,\s*h5,\s*h6,\s*\.font-display/);
  assert.match(css, /@utility heading-page\b/);
  assert.match(css, /@utility heading-section\b/);
  assert.match(css, /@utility heading-card\b/);
  assert.match(css, /@utility heading-eyebrow\b/);

  const tabularBlockMatch = css.match(/\.tabular-nums\s*\{([^}]*)\}/);
  assert.ok(tabularBlockMatch, 'index.css must define a standalone .tabular-nums rule');
  assert.match(tabularBlockMatch[1], /font-variant-numeric:\s*tabular-nums/);
  assert.doesNotMatch(
    tabularBlockMatch[1],
    /font-family:/,
    '.tabular-nums must not force monospace font-family onto mixed prose'
  );
});

test('R191 visual hierarchy: AppHeader has no h1, EmptyStatePanel supports headingLevel, and shared SectionHeading/KpiTile/DataTable primitives enforce structure', () => {
  const appHeader = read('src/components/shell/AppHeader.tsx');
  assert.doesNotMatch(appHeader, /<h1\b/, 'AppHeader brand wordmark must not occupy the sole h1 slot');

  const emptyState = read('src/components/EmptyStatePanel.tsx');
  assert.match(emptyState, /headingLevel\?: SectionHeadingLevel/);
  assert.match(emptyState, /headingLevel = 2/);
  assert.match(emptyState, /<SectionHeading\s+level=\{headingLevel\}/);

  const sectionHeading = read('src/components/ui/SectionHeading.tsx');
  assert.match(sectionHeading, /heading-page/);
  assert.match(sectionHeading, /heading-section/);
  assert.match(sectionHeading, /heading-card/);
  assert.match(sectionHeading, /heading-eyebrow/);

  const kpiTile = read('src/components/KpiTile.tsx');
  assert.match(kpiTile, /export const KpiStrip/);
  assert.match(kpiTile, /export const KpiTile/);
  assert.match(kpiTile, /font-mono tabular-nums/);

  const dataTable = read('src/components/DataTable.tsx');
  assert.match(dataTable, /sticky top-0 z-20 bg-slate-100\/95 dark:bg-slate-900\/95/);
  assert.match(dataTable, /sticky top-0 left-0 z-30/);
  assert.match(dataTable, /font-mono tabular-nums/);
});
