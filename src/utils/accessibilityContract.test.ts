import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusBanner, getStatusBannerLiveProps } from '../components/StatusBanner';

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
    const inside = css
      .slice(0, layerBlock.index! + layerBlock[0].length)
      .includes(':focus-visible');
    assert.equal(inside, false, 'the focus rule must be unlayered');
  }
  assert.ok(ruleIndex > -1);

  assert.match(
    rule![0],
    /outline:\s*2px solid #34d399/,
    'permanent dark mode focus ring uses #34d399',
  );
  assert.match(css, /forced-colors:\s*active/, 'high-contrast mode needs a ring too');
});

test('the desktop tab strip meets the 24px minimum target size', () => {
  const header = read('src/components/shell/AppHeader.tsx');
  const tabClass = header.match(/inline-flex items-center min-h-\[36px\][^`]*/);
  assert.ok(tabClass, 'tab buttons should carry an explicit minimum height');
  assert.match(
    header,
    /(?:md|desktop-shell):min-h-\[36px\] flex items-center/,
    'brand link needs the same floor',
  );
  assert.doesNotMatch(
    header,
    /md:min-h-0 flex items-center text-base/,
    'the old 28px brand link is gone',
  );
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
        const hasSolidLowContrastBg = /(?:^|\s)(?:focus:)?bg-(?:emerald|amber)-600(?:\s|$)/.test(
          cls,
        );
        const hasWhiteText = /(?:^|\s)(?:focus:)?text-white(?:\s|$)/.test(cls);
        const hasDarkTextOverride = /(?:^|\s)dark:(?:focus:)?text-slate-950(?:\s|$)/.test(cls);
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
    'solid emerald-600 / amber-600 with white text fails WCAG AA (3.65:1); use emerald-700/amber-700 + dark:bg-emerald-500/dark:bg-amber-400 dark:text-slate-950',
  );
});

test('dark-mode muted slate text and placeholders stay at slate-400 or brighter', () => {
  const offenders: string[] = [];
  const forbidden =
    /\b(?:dark:text-slate-[56]00|(?:dark:)?placeholder:text-slate-[56]00|(?:dark:)?placeholder-slate-[56]00)\b/;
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
    'dark:text-slate-500/600 and dark/legacy placeholder slate-500/600 classes fail WCAG AA on dark slate surfaces; use slate-400',
  );

  const indexCss = read('src/index.css');
  assert.match(
    indexCss,
    /\.dark \.placeholder\\:text-slate-500::placeholder,[\s\S]*\.dark \.placeholder-slate-500::placeholder,[\s\S]*\.dark \.placeholder-slate-600::placeholder,[\s\S]*\.dark \.dark\\:placeholder-slate-500::placeholder,[\s\S]*\.dark \.dark\\:placeholder-slate-600::placeholder\s*\{\s*color:\s*#94a3b8;\s*\}/,
  );
});

test('WCAG 2.2 SC 1.4.3: native <select> controls never pair dark slate backgrounds with dark slate text', () => {
  const offenders: string[] = [];
  const darkSlateBg = /(?:^|\s)bg-slate-(?:800|900|950)(?:\/\d+)?(?:\s|$)/;
  const darkSlateText = /(?:^|\s)text-slate-(?:600|700|800|900|950)(?:\/\d+)?(?:\s|$)/;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.includes('.test.')) continue;
      const src = read(full);
      if (!src.includes('<select')) continue;
      const selectMatches = src.matchAll(/<select\b[\s\S]*?>/g);
      for (const m of selectMatches) {
        const tagSrc = m[0];
        const clsMatch = tagSrc.match(/className\s*=\s*(?:"([^"]*)"|\{`([^`]*)`\}|\{'([^']*)'\})/);
        const cls = clsMatch?.[1] ?? clsMatch?.[2] ?? clsMatch?.[3] ?? '';
        if (darkSlateBg.test(cls) && darkSlateText.test(cls)) {
          const line = src.slice(0, m.index ?? 0).split('\n').length;
          offenders.push(`${full}:${line}: ${cls.trim().slice(0, 120)}`);
        }
      }
    }
  };
  walk('src');
  assert.deepEqual(
    offenders,
    [],
    'Dark slate <select> backgrounds (bg-slate-800/900/950) must not pair with dark slate text (text-slate-600..950)',
  );
});

test('TSX components use Tailwind v4 placeholder:text-slate-* syntax instead of removed placeholder-slate-*', () => {
  const offenders: string[] = [];
  const legacyPlaceholder = /\b(?:dark:)?placeholder-slate-\d+\b/;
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
        const match = line.match(legacyPlaceholder);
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
    'Tailwind CSS v4 removed placeholder-<color> utilities; use placeholder:text-slate-* instead',
  );
});

test('the empty-state hint is not the muted grey that failed the contrast check', () => {
  const src = read('src/components/EmptyStatePanel.tsx');
  assert.match(src, /text-slate-400/);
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

test('R151/R325: MetricInfoPopover trigger meets 44px minimum touch size on touch viewports and Durability uses the header badge slot', () => {
  const popover = read('src/components/MetricInfoPopover.tsx');
  assert.match(popover, /min-h-\[44px\]\s+min-w-\[44px\]/);
  assert.doesNotMatch(popover, /sm:min-h-\[2\dpx\]/);
  assert.doesNotMatch(popover, /sm:min-w-\[2\dpx\]/);

  const strip = read('src/components/PlayerModalMobileStrip.tsx');
  assert.doesNotMatch(
    strip,
    /className="[^"]*truncate[^"]*">\s*<span className="truncate">Durability<\/span>\s*<MetricInfoPopover/,
  );
  assert.match(
    strip,
    /label="Durability"\s+badge=\{<MetricInfoPopover metricId="durability" \/>\}/,
  );
});

test('AnchoredListboxPicker, AnalystLevelPicker, MobileViewLensPicker, and MetricInfoPopover reuse MobileSheetFrame on mobile and useAnchoredPopover on desktop', () => {
  const sharedPicker = read('src/components/AnchoredListboxPicker.tsx');
  const analystPicker = read('src/components/analyst/AnalystLevelPicker.tsx');
  const lensPicker = read('src/components/mobile/MobileViewLensPicker.tsx');
  const popover = read('src/components/MetricInfoPopover.tsx');

  for (const src of [sharedPicker, popover]) {
    assert.match(src, /<MobileSheetFrame/);
    assert.match(src, /zIndexClass="z-\[80\]"/);
    assert.match(src, /useAnchoredPopover\(/);
    assert.match(src, /isNarrow/);
    assert.match(src, /tabIndex=\{-1\}/);
    assert.match(src, /aria-labelledby=\{headingId\}/);
    assert.match(src, /ariaLabelledBy=\{headingId\}/);
  }

  for (const src of [analystPicker, lensPicker]) {
    assert.match(src, /<AnchoredListboxPicker\b/);
    assert.match(src, /aria-controls=\{open \? dialogId : undefined\}/);
    assert.match(src, /aria-expanded=\{open\}/);
    assert.match(src, /aria-haspopup="dialog"/);
    assert.doesNotMatch(src, /aria-haspopup="listbox"/);
  }

  assert.match(popover, /aria-controls=\{open \? dialogId : undefined\}/);
  assert.match(popover, /aria-expanded=\{open\}/);
  assert.match(popover, /aria-haspopup="dialog"/);

  assert.match(sharedPicker, /handleListboxKeyDown\(/);
  assert.match(sharedPicker, /getOptionTabIndex\(/);
});

test('WCAG 2.2: MetaRatingBadge portalled popover shares focus management, MobileSheetFrame, and SC 1.4.13 hoverable grace timer', () => {
  const metaBadge = read('src/components/meta/MetaRatingBadge.tsx');
  assert.match(metaBadge, /usePopoverDialog\(/);
  assert.match(metaBadge, /tabIndex=\{-1\}/);
  assert.match(metaBadge, /<MobileSheetFrame/);
  assert.match(metaBadge, /HOVER_CLOSE_DELAY_MS\s*=\s*\d+/);
  assert.match(metaBadge, /closeTimerRef/);
  assert.match(metaBadge, /cancelScheduledClose/);
  assert.match(metaBadge, /scheduleClose/);
  assert.match(metaBadge, /useEffect\(\(\)\s*=>\s*\(\)\s*=>\s*cancelScheduledClose\(\)/);
  assert.match(metaBadge, /panelRef\.current\?\.contains\(document\.activeElement\)/);
  assert.match(
    metaBadge,
    /onMouseEnter=\{supportsHover\(\)\s*\?\s*cancelScheduledClose\s*:\s*undefined\}/,
  );
  assert.match(
    metaBadge,
    /onMouseLeave=\{supportsHover\(\)\s*\?\s*scheduleClose\s*:\s*undefined\}/,
  );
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
  assert.match(
    palette,
    /aria-controls=\{filteredItems\.length > 0 \? 'command-palette-listbox' : undefined\}/,
  );
  assert.match(palette, /aria-autocomplete="list"/);
  assert.match(palette, /aria-activedescendant=\{activeOptionId\}/);
  assert.match(palette, /id="command-palette-listbox"/);
  assert.match(palette, /role="listbox"/);
  assert.match(palette, /role="option"/);
  assert.match(palette, /role="option"[\s\S]{0,60}tabIndex=\{-1\}/);
  assert.match(palette, /aria-selected=\{isSelected\}/);
  assert.match(palette, /role="combobox"[\s\S]{0,450}onKeyDown=\{handleInputKeyDown\}/);
  assert.doesNotMatch(palette, /<MobileSheetFrame[\s\S]{0,300}\bonKeyDown=/);
  assert.match(palette, /includeHomeEnd:\s*false/);
  assert.match(palette, /isComposing/);

  const table = read('src/components/squad/SquadDataTable.tsx');
  const dataTable = read('src/components/DataTable.tsx');
  const ariaSortMatches = table.match(/ariaSort:/g) ?? [];
  assert.equal(
    ariaSortMatches.length,
    2,
    'Both pinned Player column and dynamic sortable columns must declare ariaSort',
  );
  assert.match(
    dataTable,
    /aria-sort=\{col\.ariaSort\}/,
    'DataTable must forward col.ariaSort onto th elements',
  );
  const hiddenArrowMatches =
    table.match(/<span aria-hidden="true" className="text-emerald-400">/g) ?? [];
  assert.equal(
    hiddenArrowMatches.length,
    2,
    'Both sort arrow spans must be hidden from assistive tech',
  );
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
    '.tabular-nums must not force monospace font-family onto mixed prose',
  );
});

test('R191 visual hierarchy: AppHeader has no h1, EmptyStatePanel supports headingLevel, and shared SectionHeading/KpiTile/DataTable primitives enforce structure', () => {
  const appHeader = read('src/components/shell/AppHeader.tsx');
  assert.doesNotMatch(
    appHeader,
    /<h1\b/,
    'AppHeader brand wordmark must not occupy the sole h1 slot',
  );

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
  assert.match(dataTable, /sticky top-0 z-20 bg-slate-900\/95/);
  assert.match(dataTable, /sticky top-0 left-0 z-30/);
  assert.match(dataTable, /font-mono tabular-nums/);
});

test('R205 WCAG 2.2 SC 4.1.3: StatusBanner enforces assertive alert and polite status live regions, aria-hidden icons, persistent container mode, and separated trailing actions', () => {
  const src = read('src/components/StatusBanner.tsx');
  assert.match(src, /role:\s*'alert'/);
  assert.match(src, /'aria-live':\s*'assertive'/);
  assert.match(src, /role:\s*'status'/);
  assert.match(src, /'aria-live':\s*'polite'/);
  assert.match(src, /'aria-atomic':\s*'true'/);
  assert.match(src, /aria-hidden="true"/);
  assert.doesNotMatch(src, /\.focus\(/, 'StatusBanner must never move keyboard focus');

  assert.deepEqual(getStatusBannerLiveProps('error'), {
    role: 'alert',
    'aria-live': 'assertive',
    'aria-atomic': 'true',
  });
  assert.deepEqual(getStatusBannerLiveProps('warning'), {
    role: 'alert',
    'aria-live': 'assertive',
    'aria-atomic': 'true',
  });
  assert.deepEqual(getStatusBannerLiveProps('status'), {
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  });
  assert.deepEqual(getStatusBannerLiveProps('success'), {
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  });

  // Assertive alert rendering with decorative icon
  const errorHtml = renderToStaticMarkup(
    React.createElement(StatusBanner, {
      severity: 'error',
      message: 'Import failed',
      icon: React.createElement('svg'),
    }),
  );
  assert.match(errorHtml, /role="alert"/);
  assert.match(errorHtml, /aria-live="assertive"/);
  assert.match(errorHtml, /aria-atomic="true"/);
  assert.match(errorHtml, /aria-hidden="true"/);
  assert.match(errorHtml, /Import failed/);

  // Non-persistent empty banner renders nothing
  const emptyNonPersistent = renderToStaticMarkup(
    React.createElement(StatusBanner, { severity: 'error', message: null }),
  );
  assert.equal(emptyNonPersistent, '');

  // Persistent live container mounts empty before transient messages appear
  const emptyPersistent = renderToStaticMarkup(
    React.createElement(StatusBanner, {
      severity: 'success',
      persistent: true,
      message: null,
    }),
  );
  assert.match(emptyPersistent, /role="status"/);
  assert.match(emptyPersistent, /aria-live="polite"/);
  assert.match(emptyPersistent, /aria-atomic="true"/);

  // Trailing action controls sit outside the live region body so announcements stay concise
  const withActionsHtml = renderToStaticMarkup(
    React.createElement(StatusBanner, {
      severity: 'success',
      message: React.createElement('p', null, 'Loaded from cache'),
      actions: React.createElement('button', { type: 'button' }, 'Re-decode fresh'),
    }),
  );
  assert.match(
    withActionsHtml,
    /<div role="status" aria-live="polite" aria-atomic="true"[^>]*>.*Loaded from cache<\/p><\/div>/,
  );
  assert.doesNotMatch(
    withActionsHtml,
    /role="status"[^>]*>.*Re-decode fresh.*<\/div><div/,
    'Action buttons should remain outside the live region body',
  );
});

test('R205 WCAG 2.2 SC 4.1.3: all six workspace components adopt StatusBanner for dynamic banners', () => {
  const inlineAi = read('src/components/InlineAiErrorBanner.tsx');
  assert.match(inlineAi, /import\s*\{\s*StatusBanner\s*\}\s*from\s*'\.\/StatusBanner'/);
  assert.match(inlineAi, /<StatusBanner\s+severity="error"/);

  // 1. AutoSyncWorkspace: cacheHitNotice (polite status) + chatError (via InlineAiErrorBanner -> StatusBanner)
  const autoSync = read('src/components/AutoSyncWorkspace.tsx');
  assert.match(autoSync, /import\s*\{\s*StatusBanner\s*\}\s*from\s*'\.\/StatusBanner'/);
  assert.match(
    autoSync,
    /\{cacheHitNotice\s*&&\s*\([\s\S]{0,160}<StatusBanner[\s\S]{0,120}severity="success"/,
  );
  assert.match(autoSync, /\{chatError\s*&&\s*\(\s*<InlineAiErrorBanner/);

  // 2. MatchLogCard + MatchLogDebriefPanel: aiError (via InlineAiErrorBanner -> StatusBanner)
  const matchLog =
    read('src/components/MatchLogCard.tsx') + read('src/components/MatchLogDebriefPanel.tsx');
  assert.match(matchLog, /\{aiError\s*&&\s*\(\s*<InlineAiErrorBanner/);

  // 3. Fm27BinaryCalibrationLab: statusNotice (persistent polite status) + diffError (assertive alert)
  const calLab = read('src/components/Fm27BinaryCalibrationLab.tsx');
  assert.match(calLab, /import\s*\{\s*StatusBanner\s*\}\s*from\s*'\.\/StatusBanner'/);
  assert.match(
    calLab,
    /<StatusBanner[\s\S]{0,160}severity="success"[\s\S]{0,80}persistent[\s\S]{0,260}statusNotice/,
  );
  assert.match(
    calLab,
    /<StatusBanner[\s\S]{0,120}severity="error"[\s\S]{0,120}message=\{diffError\}/,
  );

  // 4. SaveSnapshotDiffPanel: aiError (via InlineAiErrorBanner -> StatusBanner)
  const diffPanel = read('src/components/SaveSnapshotDiffPanel.tsx');
  assert.match(diffPanel, /\{aiError\s*&&\s*\(\s*<InlineAiErrorBanner/);

  // 5. SquadTrainingView: importError (assertive alert)
  const training = read('src/components/squad/SquadTrainingView.tsx');
  assert.match(training, /import\s*\{\s*StatusBanner\s*\}\s*from\s*'\.\.\/StatusBanner'/);
  assert.match(
    training,
    /<StatusBanner[\s\S]{0,120}severity="error"[\s\S]{0,120}message=\{importError\}/,
  );

  // 6. TransferPlanSandbox: savedNote (assertive warning alert)
  const transferPlan = read('src/components/TransferPlanSandbox.tsx');
  assert.match(transferPlan, /import\s*\{\s*StatusBanner\s*\}\s*from\s*'\.\/StatusBanner'/);
  assert.match(
    transferPlan,
    /<StatusBanner[\s\S]{0,120}severity="warning"[\s\S]{0,120}message=\{savedNote\}/,
  );
});

test('R232 WCAG 2.2: TacticalWarRoom and Fm27BinaryCalibrationLab adopt useRovingTablist and no raw tablists omit keyboard support', () => {
  const tactics = read('src/components/TacticalWarRoom.tsx');
  assert.match(
    tactics,
    /import\s*\{\s*useRovingTablist\s*\}\s*from\s*'\.\.\/hooks\/useRovingTablist'/,
  );
  assert.match(tactics, /useRovingTablist<TacticsSubTab>\(/);
  assert.match(
    tactics,
    /<MobileSubTabBar[\s\S]*?idPrefix="tactics-views"[\s\S]*?ariaLabel="Tactics views"/,
  );
  assert.match(tactics, /tacticsTablist\.getPanelProps\('pitch'\)/);
  assert.match(tactics, /tacticsTablist\.getPanelProps\('prep'\)/);
  assert.match(tactics, /tacticsTablist\.getPanelProps\('setpieces'\)/);
  // R416: duplicate inline FM27 KB button is removed from TacticalWarRoom (top AppHeader owns FM27 KB)
  assert.doesNotMatch(
    tactics,
    /CANONICAL_LABELS\.knowledgeBase/,
    'TacticalWarRoom must not render a duplicate inline FM27 KB button beside its sub-tabs',
  );

  const lab = read('src/components/Fm27BinaryCalibrationLab.tsx');
  assert.match(lab, /import\s*\{\s*useRovingTablist\s*\}\s*from\s*'\.\.\/hooks\/useRovingTablist'/);
  assert.match(lab, /useRovingTablist<CalibrationLabTab>\(/);
  assert.ok(
    lab.indexOf('useRovingTablist<CalibrationLabTab>(') < lab.indexOf('if (!isOpen) return null;'),
    'useRovingTablist must be called before the early return in Fm27BinaryCalibrationLab',
  );
  assert.match(lab, /calibrationTablist\.getTablistProps\(\)/);
  assert.match(lab, /calibrationTablist\.getTabProps\(/);
  assert.match(lab, /calibrationTablist\.getPanelProps\('roles'\)/);
  assert.match(lab, /calibrationTablist\.getPanelProps\('instructions'\)/);
  assert.match(lab, /calibrationTablist\.getPanelProps\('diff'\)/);
  assert.match(lab, /calibrationTablist\.getPanelProps\('governance'\)/);
  assert.match(lab, /<Icon className="h-3\.5 w-3\.5" aria-hidden="true" \/>/);

  // Guard against any component introducing raw role="tablist" without roving keyboard support,
  // or using useRovingTablist / MobileSubTabBar without matching getPanelProps / getTabPanelProps.
  const unmigratedTablists: string[] = [];
  const unboundTablists: string[] = [];
  const sharedTabBarPrimitives = new Set([
    path.normalize('src/components/mobile/MobileSubTabBar.tsx'),
    path.normalize('src/components/ChartRankedListToggle.tsx'),
  ]);
  const splitParentPanelMap = new Map<string, string>([
    [
      path.normalize('src/components/recruitment/RecruitmentHeader.tsx'),
      path.normalize('src/components/RecruitmentWorkspace.tsx'),
    ],
  ]);

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.endsWith('.test.tsx')) continue;
      const normalized = path.normalize(full);
      const src = read(full);
      if (src.includes('role="tablist"')) {
        const hasRovingSupport =
          src.includes('useRovingTablist') ||
          src.includes('resolveRovingTabIndex') ||
          (src.includes('ArrowRight') && src.includes('ArrowLeft'));
        if (!hasRovingSupport) {
          unmigratedTablists.push(full);
        }
      }

      const usesRovingTablist = /\buseRovingTablist\s*(?:<[^>]+>)?\s*\(/.test(src);
      const usesMobileSubTabBar = /<MobileSubTabBar\b/.test(src);
      if ((usesRovingTablist || usesMobileSubTabBar) && !sharedTabBarPrimitives.has(normalized)) {
        const panelTargetFile = splitParentPanelMap.get(normalized) ?? full;
        const panelSrc = panelTargetFile === full ? src : read(panelTargetFile);
        const hasPanelBinding =
          panelSrc.includes('getPanelProps(') || panelSrc.includes('getTabPanelProps(');
        if (!hasPanelBinding) {
          unboundTablists.push(full);
        }
      }
    }
  };
  walk('src');
  assert.deepEqual(
    unmigratedTablists,
    [],
    'Every role="tablist" must adopt useRovingTablist or roving arrow-key navigation',
  );
  assert.deepEqual(
    unboundTablists,
    [],
    'Every MobileSubTabBar and useRovingTablist consumer must bind tabpanels via getTabPanelProps or getPanelProps',
  );

  // R329: MatchLogArchive binds both mobile sub-tab panels when matches.length >= 2
  const matchLog = read('src/components/MatchLogArchive.tsx');
  assert.match(
    matchLog,
    /import\s*\{\s*getTabPanelProps\s*\}\s*from\s*'\.\.\/hooks\/useRovingTablist'/,
  );
  assert.match(matchLog, /getTabPanelProps\('matches-views',\s*'trends'\)/);
  assert.match(matchLog, /getTabPanelProps\('matches-views',\s*'matches'\)/);

  // R329/R416: AutoSyncWorkspace adopts MobileSubTabBar (backed by useRovingTablist), filters quality when diagnostics are off, and binds all hub panels
  const workspace = read('src/components/AutoSyncWorkspace.tsx');
  assert.match(
    workspace,
    /import\s*\{\s*getTabPanelProps\s*\}\s*from\s*'\.\.\/hooks\/useRovingTablist'/,
  );
  assert.match(workspace, /HUB_PANELS\.filter\(\(panelId\)\s*=>\s*panelId\s*!==\s*'quality'\)/);
  assert.match(workspace, /<MobileSubTabBar[\s\S]*?idPrefix="hub"[\s\S]*?ariaLabel="Hub sections"/);
  assert.match(workspace, /getTabPanelProps\('hub',\s*'analyst'\)/);
  assert.match(workspace, /getTabPanelProps\('hub',\s*'finances'\)/);
  assert.match(workspace, /getTabPanelProps\('hub',\s*'quality'\)/);
  assert.match(workspace, /getTabPanelProps\('hub',\s*'journey'\)/);
});

test('R232 + R250 WCAG 2.2: BulkSelectionBar renders its shortlist picker in MobileSheetFrame and exposes dialog ARIA attributes', () => {
  const bar = read('src/components/BulkSelectionBar.tsx');
  assert.match(bar, /import\s*\{\s*MobileSheetFrame\s*\}\s*from\s*'\.\/MobileSheetFrame'/);
  assert.match(bar, /<MobileSheetFrame/);
  assert.match(bar, /zIndexClass="z-\[60\]"/);
  assert.match(bar, /ariaLabel="Choose custom shortlist"/);
  assert.match(bar, /aria-haspopup="dialog"/);
  assert.match(bar, /aria-expanded=\{pickerOpen\}/);
  assert.match(bar, /aria-controls=\{pickerOpen \? dialogId : undefined\}/);
});

test('R232 WCAG 2.2: RollingXgTrendChart and OutputPercentilePizzaChart keep SVG images non-interactive with accessible HTML controls', () => {
  const rolling = read('src/components/charts/RollingXgTrendChart.tsx');
  const rollingSvg = rolling.slice(rolling.indexOf('<svg'), rolling.indexOf('</svg>'));
  assert.match(rollingSvg, /role="img"/);
  assert.doesNotMatch(rollingSvg, /role="button"/);
  assert.doesNotMatch(rollingSvg, /tabIndex=/);
  assert.match(rolling, /<ChartPointInspector\b/);
  assert.match(rolling, /previousLabel="Previous match"/);
  assert.match(rolling, /nextLabel="Next match"/);
  assert.match(rolling, /aria-live="polite"/);
  assert.match(rolling, /aria-atomic="true"/);

  const pizza = read('src/components/charts/OutputPercentilePizzaChart.tsx');
  const pizzaSvg = pizza.slice(pizza.indexOf('<svg'), pizza.indexOf('</svg>'));
  assert.match(pizzaSvg, /role="img"/);
  assert.doesNotMatch(pizzaSvg, /role="button"/);
  assert.doesNotMatch(pizzaSvg, /tabIndex=/);
  assert.match(pizza, /aria-pressed=\{isSelected\}/);
  assert.match(pizza, /aria-live="polite"/);
  assert.match(pizza, /aria-atomic="true"/);
});

test('R317 WCAG 2.2: PlayerRadarAndPizzaCharts, MultiPlayerComparisonChart, LeagueTrajectoryChart, and SquadScatterAndPlannerCharts keep SVG images non-interactive with ChartPointInspector controls and live readouts', () => {
  const inspector = read('src/components/charts/ChartPointInspector.tsx');
  assert.match(inspector, /aria-pressed=\{isPinned\}/);
  assert.match(inspector, /resolveRovingTabIndex/);
  assert.match(inspector, /event\.key === 'Escape'/);

  for (const file of [
    'src/components/charts/PlayerRadarAndPizzaCharts.tsx',
    'src/components/charts/MultiPlayerComparisonChart.tsx',
    'src/components/LeagueTrajectoryChart.tsx',
    'src/components/charts/SquadScatterAndPlannerCharts.tsx',
  ]) {
    const src = read(file);
    const svgBlocks = src.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
    assert.ok(svgBlocks.length >= 1, `Expected SVG block(s) in ${file}`);
    for (const svg of svgBlocks) {
      assert.match(svg, /role="img"/, `Expected role="img" on SVG in ${file}`);
      assert.doesNotMatch(svg, /role="button"/, `No role="button" inside SVG in ${file}`);
      assert.doesNotMatch(svg, /tabIndex=/, `No tabIndex inside SVG in ${file}`);
    }
    assert.match(src, /<ChartPointInspector\b/, `Expected ChartPointInspector in ${file}`);
    assert.match(src, /aria-live="polite"/, `Expected aria-live="polite" in ${file}`);
    assert.match(src, /aria-atomic="true"/, `Expected aria-atomic="true" in ${file}`);
  }
});

test('R235 unified heading scale: type-section-title and type-card-title are removed and SectionHeading enforces monotonic scales', async () => {
  const css = read('src/index.css');
  assert.doesNotMatch(css, /@utility\s+type-section-title\b/);
  assert.doesNotMatch(css, /@utility\s+type-card-title\b/);

  const deprecatedUsage: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(?:ts|tsx)$/.test(entry.name) || entry.name.includes('.test.')) continue;
      const src = read(full);
      if (/\btype-(?:section|card)-title\b/.test(src)) {
        deprecatedUsage.push(full);
      }
    }
  };
  walk('src');
  assert.deepEqual(
    deprecatedUsage,
    [],
    'Use heading-section / heading-card instead of removed type-section-title / type-card-title utilities',
  );

  const {
    SectionHeading,
    resolveSectionHeadingScale,
    sanitizeSectionHeadingClassName,
    isForbiddenSectionHeadingClassToken,
  } = await import('../components/ui/SectionHeading');
  assert.equal(resolveSectionHeadingScale(1), 'page');
  assert.equal(resolveSectionHeadingScale(2), 'section');
  assert.equal(
    resolveSectionHeadingScale(2, 'card'),
    'section',
    'level={2} must never flatten down to 15px card scale',
  );
  assert.equal(
    resolveSectionHeadingScale(2, 'eyebrow'),
    'section',
    'level={2} must never collapse down to 12px eyebrow scale',
  );
  assert.equal(resolveSectionHeadingScale(3), 'card');
  assert.equal(
    resolveSectionHeadingScale(3, 'eyebrow'),
    'card',
    'level={3} must never collapse down to 12px eyebrow scale',
  );
  assert.equal(resolveSectionHeadingScale(4), 'eyebrow');

  assert.equal(
    sanitizeSectionHeadingClassName(
      'type-label text-sm sm:text-base md:text-lg text-2xl text-[14px] heading-eyebrow text-slate-300 truncate sm:not-sr-only mt-0.5',
    ),
    'text-slate-300 truncate sm:not-sr-only mt-0.5',
  );

  const h2Markup = renderToStaticMarkup(
    React.createElement(SectionHeading, { level: 2, scale: 'section' }, 'Section Title'),
  );
  assert.match(h2Markup, /<h2 class="heading-section">Section Title<\/h2>/);

  const hardenedMarkup = renderToStaticMarkup(
    React.createElement(
      SectionHeading,
      { level: 3, scale: 'card', className: 'type-label text-sm text-white truncate' },
      'Card Title',
    ),
  );
  assert.match(hardenedMarkup, /<h3 class="heading-card text-white truncate">Card Title<\/h3>/);

  // R475 static check: reject any <SectionHeading className=...> passing font-size or typography-role overrides
  const { parseSync } = await import('oxc-parser');
  const overrideViolations: string[] = [];
  const walkAst = (node: unknown, visit: (n: Record<string, unknown>) => void) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walkAst(item, visit);
      return;
    }
    const rec = node as Record<string, unknown>;
    if (typeof rec.type === 'string') visit(rec);
    for (const key of Object.keys(rec)) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
      if (rec[key] && typeof rec[key] === 'object') walkAst(rec[key], visit);
    }
  };
  const scanForSectionHeadingOverrides = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanForSectionHeadingOverrides(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.includes('.test.')) continue;
      const rel = full.replace(/\\/g, '/');
      const src = read(rel);
      if (!src.includes('SectionHeading')) continue;
      const parsed = parseSync(rel, src);
      walkAst(parsed.program, (node) => {
        if (node.type !== 'JSXOpeningElement') return;
        const nameNode = node.name as Record<string, unknown> | undefined;
        if (nameNode?.type !== 'JSXIdentifier' || nameNode.name !== 'SectionHeading') return;
        const attrs = (node.attributes as Array<Record<string, unknown>> | undefined) ?? [];
        let headingLevel: number | null = null;
        let headingScale: string | null = null;
        for (const attr of attrs) {
          if (attr.type !== 'JSXAttribute' || !attr.value) continue;
          const propName = (attr.name as Record<string, unknown> | undefined)?.name;
          const attrVal = attr.value as Record<string, unknown>;
          if (propName === 'level') {
            if (
              attrVal.type === 'JSXExpressionContainer' &&
              (attrVal.expression as Record<string, unknown> | undefined)?.type === 'Literal' &&
              typeof (attrVal.expression as Record<string, unknown>).value === 'number'
            ) {
              headingLevel = (attrVal.expression as Record<string, unknown>).value as number;
            }
            continue;
          }
          if (propName === 'scale') {
            if (attrVal.type === 'Literal' && typeof attrVal.value === 'string') {
              headingScale = attrVal.value;
            } else if (
              attrVal.type === 'JSXExpressionContainer' &&
              (attrVal.expression as Record<string, unknown> | undefined)?.type === 'Literal' &&
              typeof (attrVal.expression as Record<string, unknown>).value === 'string'
            ) {
              headingScale = (attrVal.expression as Record<string, unknown>).value as string;
            }
            continue;
          }
          if (propName !== 'className') continue;
          const literals: string[] = [];
          walkAst(attr.value, (strNode) => {
            if (strNode.type === 'Literal' && typeof strNode.value === 'string') {
              literals.push(strNode.value);
            } else if (strNode.type === 'TemplateElement') {
              const val = strNode.value as { cooked?: string; raw?: string } | undefined;
              literals.push(val?.cooked ?? val?.raw ?? '');
            }
          });
          const forbidden = literals
            .join(' ')
            .split(/\s+/)
            .filter((token) => token.length > 0 && isForbiddenSectionHeadingClassToken(token));
          if (forbidden.length > 0) {
            const start = typeof node.start === 'number' ? node.start : 0;
            const line = src.slice(0, start).split('\n').length;
            overrideViolations.push(
              `${rel}:${line}: <SectionHeading> className must not pass font-size/typography-role override(s): ${forbidden.join(', ')}`,
            );
          }
        }
        // R537 strict heading hierarchy contract: h2 cannot flatten to card/eyebrow, h3 cannot collapse to eyebrow
        if (
          (headingLevel === 2 && (headingScale === 'card' || headingScale === 'eyebrow')) ||
          (headingLevel === 3 && headingScale === 'eyebrow')
        ) {
          const start = typeof node.start === 'number' ? node.start : 0;
          const line = src.slice(0, start).split('\n').length;
          overrideViolations.push(
            `${rel}:${line}: <SectionHeading level={${headingLevel}} scale="${headingScale}"> violates strict heading hierarchy (h2 requires page/section, h3 requires card)`,
          );
        }
      });
    }
  };
  scanForSectionHeadingOverrides('src');
  assert.deepEqual(overrideViolations, []);
});

test('R235 raw-heading ratchet: no new raw h1-h4 elements outside SectionHeading.tsx and legacy allowlist', () => {
  const LEGACY_RAW_HEADING_CAPS: Record<string, number> = {
    'src/components/MobileMoreSheet.tsx': 3,
    'src/components/mobile/QuickCompareSheet.tsx': 2,
    'src/components/shell/MobileClubHome.tsx': 2,
  };

  const violations: string[] = [];
  const seenFiles = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.includes('.test.')) continue;
      const rel = full.replace(/\\/g, '/');
      if (rel === 'src/components/ui/SectionHeading.tsx') continue;
      seenFiles.add(rel);
      const src = read(rel);
      const count = (src.match(/<h[1-4]\b/g) ?? []).length;
      const hasCap = Object.hasOwn(LEGACY_RAW_HEADING_CAPS, rel);
      const cap = hasCap ? LEGACY_RAW_HEADING_CAPS[rel] : 0;
      if (count > cap) {
        violations.push(
          `${rel}: has ${count} raw <h1-h4> element(s) (cap ${cap}) — use <SectionHeading> from src/components/ui/SectionHeading.tsx instead`,
        );
      } else if (hasCap && cap > count) {
        violations.push(
          `${rel}: LEGACY_RAW_HEADING_CAPS entry (${cap}) exceeds actual raw <h1-h4> count (${count}) — tighten or remove stale slack`,
        );
      }
    }
  };
  walk('src/components');
  for (const rel of Object.keys(LEGACY_RAW_HEADING_CAPS)) {
    if (!seenFiles.has(rel)) {
      violations.push(`${rel}: stale LEGACY_RAW_HEADING_CAPS entry for missing component file`);
    }
  }
  assert.deepEqual(violations, []);
});

test('R236 status contrast contract: StatusBadge enforces rounded-md + 12px full-opacity text and components avoid alpha-dimmed HTML labels', () => {
  const statusBadge = read('src/components/ui/StatusBadge.tsx');
  assert.match(statusBadge, /rounded-md/);
  assert.match(statusBadge, /type-meta/);
  assert.doesNotMatch(statusBadge, /\bopacity-(?:70|75|80)\b/);
  assert.doesNotMatch(
    statusBadge,
    /\btext-(?:slate|emerald|rose|amber|sky|white)-\d+\/(?:[1-8]\d|90)\b/,
  );

  // R237-owned parallel files and SVG stroke gridlines (currentColor) are explicitly excluded.
  const ALPHA_TEXT_ALLOWLIST = new Set([
    'src/components/AutoSyncWorkspace.tsx',
    'src/components/charts/OutputPercentilePizzaChart.tsx',
    'src/components/charts/PlayerRadarAndPizzaCharts.tsx',
  ]);
  const DIM_SMALL_LABEL_ALLOWLIST = new Set(['src/components/MatchLogArchive.tsx']);

  const alphaTextRe = /\btext-(?:slate|emerald|rose|amber|sky|white)-\d+\/(?:[1-8]\d|90)\b/g;
  const alphaSvgFillRe = /\bfill-(?:slate|emerald|rose|amber|sky|white)-\d+\/(?:[1-8]\d|90)\b/g;
  const svgTextTagRe = /<text\b[^>]*>/g;
  const dimOpacityRe = /\bopacity-(?:70|75|80)\b/;
  const smallLabelRe = /\b(?:text-2xs|text-micro|type-meta|type-label|text-xs)\b/;

  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.includes('.test.')) continue;
      const rel = full.replace(/\\/g, '/');
      const src = read(rel);

      if (!ALPHA_TEXT_ALLOWLIST.has(rel)) {
        const alphaMatches = src.match(alphaTextRe);
        if (alphaMatches) {
          offenders.push(`${rel}: alpha-dimmed text (${[...new Set(alphaMatches)].join(', ')})`);
        }
      }

      const svgTextTags = src.match(svgTextTagRe);
      if (svgTextTags) {
        const svgFillMatches = svgTextTags.flatMap((tag) => tag.match(alphaSvgFillRe) ?? []);
        if (svgFillMatches.length > 0) {
          offenders.push(
            `${rel}: alpha-dimmed SVG <text> fill (${[...new Set(svgFillMatches)].join(', ')})`,
          );
        }
      }

      if (!DIM_SMALL_LABEL_ALLOWLIST.has(rel)) {
        const lines = src.split('\n');
        lines.forEach((line, idx) => {
          if (dimOpacityRe.test(line) && smallLabelRe.test(line)) {
            offenders.push(`${rel}:${idx + 1}: dimmed small label (${line.trim().slice(0, 100)})`);
          }
        });
      }
    }
  };
  walk('src/components');
  assert.deepEqual(
    offenders,
    [],
    'Small status labels and text must use full-opacity semantic tokens rather than text-*-*/80 or opacity-70/75/80',
  );
});

test('R237 permanent dark-mode contrast: six migrated views avoid KpiTile text-white overrides, zero dark:* prefixes, and adopt statusTokens', () => {
  const migratedViews = [
    'src/components/MatchLogArchive.tsx',
    'src/components/analyst/AnalystComposer.tsx',
    'src/components/AutoSyncWorkspace.tsx',
    'src/components/TacticalWarRoom.tsx',
    'src/components/MatchPrepCard.tsx',
    'src/components/squad/SquadProgressionView.tsx',
  ];

  // 1. No KpiTile valueClassName="text-white" (or ternary 'text-white') overrides
  const kpiWhiteOffenders: string[] = [];
  for (const rel of migratedViews) {
    const src = read(rel);
    if (/valueClassName\s*=\s*(?:"[^"]*\btext-white\b|\{[^}]*\btext-white\b)/.test(src)) {
      kpiWhiteOffenders.push(rel);
    }
  }
  assert.deepEqual(
    kpiWhiteOffenders,
    [],
    'KpiTile must inherit its default strong value ink instead of forcing text-white',
  );

  // 2. Zero dark:* utility prefixes remain in the six views (app is permanently dark)
  const darkPrefixOffenders = migratedViews.filter((rel) => /\bdark:/.test(read(rel)));
  assert.deepEqual(
    darkPrefixOffenders,
    [],
    'Migrated views must use direct dark-theme utilities without redundant dark:* prefixes',
  );

  // 3. Canonical statusTokens adoption in AnalystComposer, AutoSyncWorkspace, and SquadProgressionView
  assert.match(
    read('src/components/analyst/AnalystComposer.tsx'),
    /getStatusTextClass\('warning'\)/,
  );
  assert.match(
    read('src/components/AutoSyncWorkspace.tsx'),
    /STATUS_TONE_CLASSES\.critical\.interactiveBadge/,
  );
  assert.match(
    read('src/components/AutoSyncWorkspace.tsx'),
    /STATUS_TONE_CLASSES\.positive\.badge/,
  );
  assert.match(
    read('src/components/squad/SquadProgressionView.tsx'),
    /<StatusBadge[\s\S]{0,120}?tone="warning"/,
  );
});

test('R327: DetailEntitySwitcherBar, CommandPaletteModal, AppHeader, and AnalystComposer enforce shared menu/listbox ARIA and keyboard contracts', () => {
  const switcher = read('src/components/DetailEntitySwitcherBar.tsx');
  assert.match(switcher, /usePopoverDialog\(\{/);
  assert.match(switcher, /roleMode:\s*'listbox'/);
  assert.match(switcher, /getOptionTabIndex\(/);
  assert.match(switcher, /role="status"/);
  // Search input must appear before role="listbox" (never nested inside it)
  const searchIdx = switcher.indexOf('type="text"');
  const listboxIdx = switcher.indexOf('role="listbox"');
  assert.ok(
    searchIdx > 0 && listboxIdx > searchIdx,
    'Search input must be a sibling above role="listbox"',
  );

  const palette = read('src/components/CommandPaletteModal.tsx');
  assert.match(palette, /getNextListboxIndex\([\s\S]{0,120}includeHomeEnd:\s*false/);
  assert.match(palette, /onKeyDown=\{handleInputKeyDown\}/);
  assert.doesNotMatch(palette, /<MobileSheetFrame[\s\S]{0,300}\bonKeyDown=/);
  assert.match(palette, /role="option"[\s\S]{0,60}tabIndex=\{-1\}/);
  assert.match(palette, /<FilterResultsStatus\b/);
  assert.match(
    palette,
    /aria-controls=\{filteredItems\.length > 0 \? 'command-palette-listbox' : undefined\}/,
  );
  // Persistent FilterResultsStatus (role="status") must render outside role="listbox"
  const paletteStatusIdx = palette.indexOf('<FilterResultsStatus');
  const paletteListboxIdx = palette.indexOf('role="listbox"');
  assert.ok(
    paletteStatusIdx > 0 && paletteListboxIdx > paletteStatusIdx,
    'Persistent FilterResultsStatus (role="status") must render outside role="listbox"',
  );

  const header = read('src/components/shell/AppHeader.tsx');
  assert.match(header, /import\('\.\.\/\.\.\/hooks\/usePopoverDialog'\)/);
  assert.match(header, /roleMode:\s*'menu'/);

  const composer = read('src/components/analyst/AnalystComposer.tsx');
  assert.match(composer, /usePopoverDialog\(\{/);
  assert.match(composer, /roleMode:\s*'menu'/);
  assert.match(composer, /ref=\{attachMenuRef\}/);
  assert.match(composer, /tabIndex=\{-1\}/);
});

test('R363/R537: populated views, StaffActionPlanPanel, PlayerDetailModal tabs, and HeadToHeadPanel adopt SectionHeading with strict hierarchy and E2E heading-order gate', () => {
  // Tactics Team Instructions promoted to level={2} scale="section" (18px desktop > 15px Tactical Guardrails)
  const teamInstructions = read('src/components/pitch/PresetTeamInstructionsEditor.tsx');
  assert.match(teamInstructions, /<SectionHeading\s+level=\{2\}\s+scale="section"/);
  assert.doesNotMatch(teamInstructions, /<SectionHeading\s+level=\{3\}/);

  // R644: StaffOrgChartView demotes reporting-lines banner to non-heading label and promotes department cards to level={2} scale="section"
  const staffOrgChart = read('src/components/staff/StaffOrgChartView.tsx');
  assert.match(staffOrgChart, /<SectionHeading[\s\S]*?level=\{2\}[\s\S]*?scale="section"/);
  assert.doesNotMatch(staffOrgChart, /<h[1-4]\b/);

  // R644: FormationFitRetrainingDrawer uses level={2} scale="section" for drawer title and level={3} scale="card" for Retraining Upside
  const fitDrawer = read('src/components/pitch/FormationFitRetrainingDrawer.tsx');
  assert.match(fitDrawer, /<SectionHeading[\s\S]*?level=\{2\}[\s\S]*?scale="section"/);
  assert.match(fitDrawer, /<SectionHeading[\s\S]*?level=\{3\}[\s\S]*?scale="card"/);
  assert.doesNotMatch(fitDrawer, /<SectionHeading[\s\S]*?level=\{4\}/);

  // R644: LastMatchTacticBlueprintCard uses level={2} scale="section" with zero raw headings
  const tacticBlueprint = read('src/components/LastMatchTacticBlueprintCard.tsx');
  assert.match(tacticBlueprint, /<SectionHeading\s+level=\{2\}\s+scale="section"/);
  assert.doesNotMatch(tacticBlueprint, /<h[1-4]\b/);

  // Backroom Action Plan promoted to level={2} scale="section"
  const staffPlan = read('src/components/staff/StaffActionPlanPanel.tsx');
  assert.match(staffPlan, /<SectionHeading\s+level=\{2\}\s+scale="section"/);
  assert.doesNotMatch(staffPlan, /<h2\b/);

  // Squad Training sibling cards share uniform SectionHeading level={2} scale="section"
  for (const rel of [
    'src/components/MentoringOptimizerCard.tsx',
    'src/components/squad/SquadTrainingView.tsx',
    'src/components/squad/SquadProgressionView.tsx',
    'src/components/SeasonRecapAwardsCard.tsx',
    'src/components/SaveSnapshotDiffPanel.tsx',
    'src/components/charts/PitchZoneHeatmap.tsx',
    'src/components/charts/FinishingDumbbellChart.tsx',
    'src/components/charts/PressingLeadersCard.tsx',
    'src/components/charts/AgeMinutesCurveChart.tsx',
    'src/components/charts/WageValueAndPulseCharts.tsx',
    'src/components/charts/SquadScatterAndPlannerCharts.tsx',
    'src/components/squad/SquadDepthVerdictCard.tsx',
  ]) {
    const src = read(rel);
    assert.match(
      src,
      /<SectionHeading\s+level=\{2\}\s+scale="section"/,
      `Expected level=2 section SectionHeading in ${rel}`,
    );
    assert.doesNotMatch(src, /<h[1-4]\b/, `Expected zero raw headings in ${rel}`);
  }

  // MatchPrepCard uses SectionHeading level={2} scale="section"
  const matchPrep = read('src/components/MatchPrepCard.tsx');
  assert.match(matchPrep, /<SectionHeading[\s\S]{0,60}level=\{2\}[\s\S]{0,60}scale="section"/);
  assert.doesNotMatch(matchPrep, /<h[1-4]\b/);

  // PlayerDetailModal tabs use SectionHeading level={3} under modal h2
  for (const rel of [
    'src/components/player-detail/AttributesTab.tsx',
    'src/components/player-detail/RolesTab.tsx',
    'src/components/player-detail/ContractTab.tsx',
    'src/components/player-detail/EngineTab.tsx',
  ]) {
    const src = read(rel);
    assert.match(
      src,
      /<SectionHeading[\s\S]{0,40}level=\{3\}/,
      `Expected level=3 SectionHeading in ${rel}`,
    );
    assert.doesNotMatch(src, /<h[1-4]\b/, `Expected zero raw headings in ${rel}`);
  }

  // HeadToHeadPanel exposes semantic SectionHeading titles (default level 3 card, level 2 section in SquadCompareView)
  const h2h = read('src/components/HeadToHeadPanel.tsx');
  assert.match(h2h, /headingLevel\?:\s*2\s*\|\s*3/);
  assert.match(h2h, /level:\s*2,\s*scale:\s*'section'/);
  assert.match(h2h, /<SectionHeading\s+\{\.\.\.headingProps\}/);
  const compareView = read('src/components/squad/SquadCompareView.tsx');
  assert.match(compareView, /<HeadToHeadPanel[\s\S]{0,120}headingLevel=\{2\}/);

  // Audit & E2E scripts enforce axe-core heading-order rule
  const a11yAudit = read('scripts/a11y-audit.mjs');
  assert.match(a11yAudit, /heading-order/);
  const e2eSeeded = read('scripts/e2e-seeded.mjs');
  assert.match(e2eSeeded, /heading-order/);
});

test('R375: MinimalErrorFallback overlay wires useModalDialog, trapTabKey, useId aria-labelledby, and tabIndex={-1}', () => {
  const boundary = read('src/components/AppErrorBoundary.tsx');
  assert.match(boundary, /import \{ useModalDialog \} from '\.\.\/hooks\/useModalDialog';/);
  assert.match(boundary, /import \{ trapTabKey \} from '\.\.\/utils\/focusTrap';/);
  assert.match(boundary, /const titleId = useId\(\);/);
  assert.match(
    boundary,
    /useModalDialog\(\{[\s\S]{0,160}isOpen:\s*mode === 'overlay'[\s\S]{0,160}disableEscape:\s*!onClose/,
  );
  assert.match(boundary, /<HeadingTag id=\{titleId\}/);
  assert.match(boundary, /ref=\{rootRef\}/);
  assert.match(boundary, /aria-labelledby=\{titleId\}/);
  assert.match(boundary, /ref=\{surfaceRef\}/);
  assert.match(boundary, /tabIndex=\{-1\}/);
  assert.match(boundary, /trapTabKey\(e,\s*surfaceRef\.current,\s*document\.activeElement\)/);
});

test('R379: WCAG 2.2 SC 2.5.3 Label in Name contract across ChartPointInspector, PercentilePizzaChart, AppHeader, SquadCompareView, and a11y-audit', () => {
  const inspector = read('src/components/charts/ChartPointInspector.tsx');
  assert.match(inspector, /ariaDescription\?:\s*string/);
  assert.doesNotMatch(inspector, /ariaLabel\?:\s*string/);
  assert.match(inspector, /aria-describedby=\{descriptionId\}/);
  assert.doesNotMatch(inspector, /aria-label=\{item\.ariaLabel\}/);
  assert.match(
    inspector,
    /\{' '\}\s*<span className="font-mono tabular-nums text-emerald-300(?:\s+[^"]*)?">/,
  );

  const charts = read('src/components/charts/PlayerRadarAndPizzaCharts.tsx');
  assert.match(
    charts,
    /ariaDescription:\s*`\$\{slice\.label\}:\s*\$\{isRated \? `\$\{slice\.percentile\}th percentile` : 'Unrated'\}`/,
  );
  assert.doesNotMatch(charts, /ariaLabel:\s*`\$\{slice\.label\}:/);

  const header = read('src/components/shell/AppHeader.tsx');
  assert.match(header, /buildVisiblePrefixAriaLabel\(/);
  assert.match(header, /<RefreshCw[\s\S]{0,60}aria-hidden="true"/);
  assert.match(header, /<Upload[\s\S]{0,60}aria-hidden="true"/);

  const compareView = read('src/components/squad/SquadCompareView.tsx');
  assert.doesNotMatch(compareView, /aria-label=\{`Change Player [ABC]:/);
  assert.match(compareView, /<span className="sr-only">, change Player A<\/span>/);
  assert.match(compareView, /<span className="sr-only">, change Player B<\/span>/);
  assert.match(compareView, /<span className="sr-only">, change Player C<\/span>/);

  const mentoringMarket = read('src/components/MentoringMarketFinder.tsx');
  assert.doesNotMatch(mentoringMarket, /aria-label="Maximum transfer fee"/);
  assert.doesNotMatch(mentoringMarket, /aria-label="Maximum weekly wage"/);
  assert.doesNotMatch(mentoringMarket, /aria-label="Maximum mentor age"/);

  const a11yAudit = read('scripts/a11y-audit.mjs');
  assert.match(a11yAudit, /async function runLabelInNameChecks\(/);
  assert.match(a11yAudit, /await runLabelInNameChecks\(client, label, results\)/);

  const shortlistView = read('src/components/recruitment/ShortlistView.tsx');
  const trayLabelMatches =
    shortlistView.match(/buildVisiblePrefixAriaLabel\(\s*inCompareTray \? 'In Tray' : 'Tray',/g) ??
    [];
  assert.equal(
    trayLabelMatches.length,
    1,
    'Expected shared CompareTrayToggleButton in ShortlistView to use In Tray / Tray prefix aria-label (SC 2.5.3)',
  );
  const trayButtonUsages = shortlistView.match(/<CompareTrayToggleButton\b/g) ?? [];
  assert.equal(
    trayButtonUsages.length,
    3,
    'Expected all 3 ShortlistView card render sites to use shared CompareTrayToggleButton (SC 2.5.3)',
  );
  assert.match(
    shortlistView,
    /buildVisiblePrefixAriaLabel\(isPinned \? 'Pinned' : 'Pin',\s*target\.name,\s*' '\)/,
  );
  assert.match(shortlistView, /aria-haspopup=\{isMobileViewport \? undefined : 'dialog'\}/);

  const filterDrawer = read('src/components/recruitment/ShortlistFilterDrawer.tsx');
  assert.match(filterDrawer, /useIsMobileViewport\('compact'\)/);
  assert.match(filterDrawer, /useModalDialog\(\{/);
  assert.match(
    filterDrawer,
    /trapTabKey\(event,\s*surfaceRef\.current,\s*document\.activeElement\)/,
  );
  assert.match(filterDrawer, /tabIndex=\{-1\}/);
  assert.match(filterDrawer, /role=\{isDesktopModal \? 'dialog' : undefined\}/);
  assert.match(filterDrawer, /aria-modal=\{isDesktopModal \? 'true' : undefined\}/);
  assert.match(filterDrawer, /aria-labelledby=\{isDesktopModal \? titleId : undefined\}/);
  assert.match(filterDrawer, /<SectionHeading id=\{titleId\} level=\{2\} scale="section">/);
});

test('R525/R778: FindSimilarReplacementsDrawer, SetPieceImportAuditDrawer, RivalSquadDrawer, and SaveLibraryDrawer use SlideOverDrawerShell with useModalDialog, tabIndex={-1}, and 3-arg trapTabKey, and all production trapTabKey calls pass activeElement', () => {
  const drawerShell = read('src/components/ui/SlideOverDrawerShell.tsx');
  assert.match(
    drawerShell,
    /import \{ useModalDialog \} from '\.\.\/\.\.\/hooks\/useModalDialog';/,
  );
  assert.match(drawerShell, /import \{ trapTabKey \} from '\.\.\/\.\.\/utils\/focusTrap';/);
  assert.match(
    drawerShell,
    /useModalDialog\(\{[\s\S]{0,120}isOpen[\s\S]{0,120}onClose[\s\S]{0,120}surfaceRef[\s\S]{0,120}rootRef[\s\S]{0,40}\}\)/,
  );
  assert.match(drawerShell, /ref=\{rootRef\}/);
  assert.match(drawerShell, /ref=\{surfaceRef\}/);
  assert.match(drawerShell, /role="dialog"/);
  assert.match(drawerShell, /aria-modal="true"/);
  assert.match(drawerShell, /tabIndex=\{-1\}/);
  assert.match(drawerShell, /outline-none/);
  assert.match(
    drawerShell,
    /trapTabKey\(event,\s*surfaceRef\.current,\s*document\.activeElement\)/,
  );
  assert.doesNotMatch(drawerShell, /window\.addEventListener\('keydown'/);

  for (const drawerPath of [
    'src/components/recruitment/FindSimilarReplacementsDrawer.tsx',
    'src/components/SetPieceImportAuditDrawer.tsx',
    'src/components/RivalSquadDrawer.tsx',
    'src/components/shell/SaveLibraryDrawer.tsx',
  ]) {
    const src = read(drawerPath);
    assert.match(
      src,
      /<SlideOverDrawerShell\b/,
      `Expected ${drawerPath} to render SlideOverDrawerShell`,
    );
    assert.doesNotMatch(src, /window\.addEventListener\('keydown'/);
  }

  // Reject any production trapTabKey( call in src/ that omits the third activeElement argument
  const twoArgCallers: string[] = [];
  const scanDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full);
        continue;
      }
      if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
      if (/\.test\.(?:ts|tsx)$/.test(entry.name)) continue;
      if (full.endsWith(path.join('src', 'utils', 'focusTrap.ts'))) continue;

      const src = read(full);
      const callRe = /\btrapTabKey\(/g;
      let match: RegExpExecArray | null;
      while ((match = callRe.exec(src)) !== null) {
        let depth = 1;
        let topLevelCommas = 0;
        let idx = match.index + match[0].length;
        while (idx < src.length && depth > 0) {
          const ch = src[idx];
          if (ch === '(' || ch === '[' || ch === '{') depth += 1;
          else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
          else if (ch === ',' && depth === 1) topLevelCommas += 1;
          idx += 1;
        }
        if (topLevelCommas < 2) {
          const line = src.slice(0, match.index).split('\n').length;
          twoArgCallers.push(`${full}:${line}`);
        }
      }
    }
  };
  scanDir('src');
  assert.deepEqual(
    twoArgCallers,
    [],
    'Every production trapTabKey(...) call must pass the 3rd activeElement argument explicitly',
  );
});

test('R529 WCAG 2.2 SC 2.1.1 & SC 1.3.1: ShortlistView uses keyboard-accessible MetricInfoPopover triggers and DataTable defaults captions to label', () => {
  const shortlist = read('src/components/recruitment/ShortlistView.tsx');
  assert.doesNotMatch(
    shortlist,
    /\bcursor-help\b/,
    'ShortlistView must not use non-focusable cursor-help tooltip spans',
  );
  const popoverMatches = shortlist.match(/<MetricInfoPopover\b/g) ?? [];
  assert.equal(
    popoverMatches.length,
    3,
    'ShortlistView must wire MetricInfoPopover in all three desktop header branches (custom, market scan, in-game)',
  );

  const dataTable = read('src/components/DataTable.tsx');
  assert.match(dataTable, /const resolvedCaption = \(caption \?\? label\)\.trim\(\)/);
  assert.match(
    dataTable,
    /resolvedCaption && <caption className="sr-only">\{resolvedCaption\}<\/caption>/,
  );

  const metricPopover = read('src/components/MetricInfoPopover.tsx');
  assert.match(metricPopover, /<SectionHeading[\s\S]*level=\{2\}/);
});

test('R650 WCAG 2.2 SC 2.1.1 & SC 1.3.1: AST contract enforces ScrollableTableRegion wrappers, table captions/names, and thead th scope across src/components', async () => {
  const { parseSync } = await import('oxc-parser');

  const getJsxElementName = (opening: Record<string, unknown> | undefined): string | null => {
    const nameNode = opening?.name as Record<string, unknown> | undefined;
    if (nameNode?.type === 'JSXIdentifier' && typeof nameNode.name === 'string') {
      return nameNode.name;
    }
    return null;
  };

  const getJsxAttrs = (opening: Record<string, unknown> | undefined) =>
    (opening?.attributes as Array<Record<string, unknown>> | undefined) ?? [];

  const getAttrByName = (opening: Record<string, unknown> | undefined, propName: string) =>
    getJsxAttrs(opening).find(
      (attr) =>
        attr.type === 'JSXAttribute' &&
        (attr.name as Record<string, unknown> | undefined)?.name === propName,
    );

  const extractStringLiterals = (node: unknown, out: string[]) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) extractStringLiterals(item, out);
      return;
    }
    const rec = node as Record<string, unknown>;
    if (rec.type === 'Literal' && typeof rec.value === 'string') {
      out.push(rec.value);
    } else if (rec.type === 'TemplateElement') {
      const val = rec.value as { cooked?: string; raw?: string } | undefined;
      out.push(val?.cooked ?? val?.raw ?? '');
    }
    for (const key of Object.keys(rec)) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
      if (rec[key] && typeof rec[key] === 'object') extractStringLiterals(rec[key], out);
    }
  };

  const scanTableViolations = (rel: string, src: string): string[] => {
    const violations: string[] = [];
    const parsed = parseSync(rel, src);

    const hasCaptionDescendant = (node: unknown): boolean => {
      if (!node || typeof node !== 'object') return false;
      if (Array.isArray(node)) return node.some((item) => hasCaptionDescendant(item));
      const rec = node as Record<string, unknown>;
      if (rec.type === 'JSXElement') {
        const tag = getJsxElementName(rec.openingElement as Record<string, unknown> | undefined);
        if (tag === 'caption') return true;
      }
      for (const key of Object.keys(rec)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
        if (rec[key] && typeof rec[key] === 'object' && hasCaptionDescendant(rec[key])) {
          return true;
        }
      }
      return false;
    };

    const collectTheadThMissingScope = (node: unknown, insideThead: boolean) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) collectTheadThMissingScope(item, insideThead);
        return;
      }
      const rec = node as Record<string, unknown>;
      let nextInsideThead = insideThead;
      if (rec.type === 'JSXElement') {
        const opening = rec.openingElement as Record<string, unknown> | undefined;
        const tag = getJsxElementName(opening);
        if (tag === 'thead') {
          nextInsideThead = true;
        } else if (tag === 'th' && insideThead) {
          const scopeAttr = getAttrByName(opening, 'scope');
          if (!scopeAttr) {
            const start = typeof opening?.start === 'number' ? opening.start : 0;
            const line = src.slice(0, start).split('\n').length;
            violations.push(`${rel}:${line}: <thead> <th> is missing a scope attribute`);
          }
        }
      }
      for (const key of Object.keys(rec)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
        if (rec[key] && typeof rec[key] === 'object') {
          collectTheadThMissingScope(rec[key], nextInsideThead);
        }
      }
    };

    const walk = (node: unknown, jsxAncestors: Array<Record<string, unknown>>) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, jsxAncestors);
        return;
      }
      const rec = node as Record<string, unknown>;
      let nextAncestors = jsxAncestors;
      if (rec.type === 'JSXElement') {
        const opening = rec.openingElement as Record<string, unknown> | undefined;
        const tag = getJsxElementName(opening);
        if (tag === 'table') {
          const start = typeof opening?.start === 'number' ? opening.start : 0;
          const line = src.slice(0, start).split('\n').length;

          // 1. Reject raw overflow-x-auto / overflow-auto container without ScrollableTableRegion
          for (let i = jsxAncestors.length - 1; i >= 0; i -= 1) {
            const ancOpening = jsxAncestors[i].openingElement as
              Record<string, unknown> | undefined;
            const ancTag = getJsxElementName(ancOpening);
            if (ancTag === 'ScrollableTableRegion') break;
            const classAttr = getAttrByName(ancOpening, 'className');
            if (classAttr?.value) {
              const literals: string[] = [];
              extractStringLiterals(classAttr.value, literals);
              const tokens = literals.join(' ').split(/\s+/).filter(Boolean);
              if (tokens.includes('overflow-x-auto') || tokens.includes('overflow-auto')) {
                violations.push(
                  `${rel}:${line}: <table> is wrapped in a raw <${ancTag ?? 'unknown'}> overflow container instead of ScrollableTableRegion`,
                );
                break;
              }
            }
          }

          // 2. Require <caption> or aria-label / aria-labelledby on <table>
          const hasNameAttr = Boolean(
            getAttrByName(opening, 'aria-label') || getAttrByName(opening, 'aria-labelledby'),
          );
          if (!hasNameAttr && !hasCaptionDescendant(rec.children)) {
            violations.push(
              `${rel}:${line}: <table> must declare a <caption>, aria-label, or aria-labelledby`,
            );
          }

          // 3. Require scope attribute on every <th> inside <thead>
          collectTheadThMissingScope(rec.children, false);
        }
        nextAncestors = [...jsxAncestors, rec];
      }
      for (const key of Object.keys(rec)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
        if (rec[key] && typeof rec[key] === 'object') walk(rec[key], nextAncestors);
      }
    };

    walk(parsed.program, []);
    return violations;
  };

  // Self-check that synthetic violations are caught
  const syntheticViolations = scanTableViolations(
    'synthetic.tsx',
    `export const Bad = () => (
      <div className="overflow-x-auto">
        <table>
          <thead><tr><th>Col</th></tr></thead>
          <tbody><tr><td>Val</td></tr></tbody>
        </table>
      </div>
    );`,
  );
  assert.equal(syntheticViolations.length, 3);

  const repoViolations: string[] = [];
  const scanDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.includes('.test.')) continue;
      const rel = full.replace(/\\/g, '/');
      const src = read(rel);
      if (!src.includes('<table')) continue;
      repoViolations.push(...scanTableViolations(rel, src));
    }
  };
  scanDir('src/components');
  assert.deepEqual(repoViolations, []);

  // Verify the 5 migrated components adopt ScrollableTableRegion
  for (const file of [
    'src/components/pitch/FormationFitRetrainingDrawer.tsx',
    'src/components/squad/IndividualTrainingAuditPanel.tsx',
    'src/components/staff/JobMarketPanel.tsx',
    'src/components/RelegatedClubRaidsTab.tsx',
    'src/components/MentoringInfluenceMap.tsx',
  ]) {
    assert.match(read(file), /<ScrollableTableRegion\b/, `${file} must use ScrollableTableRegion`);
  }
});

test('R650 WCAG 2.2 SC 4.1.2 & SC 1.4.1: AST contract rejects roleless div/span aria-label across src and verifies ARIA fixes', async () => {
  const { parseSync } = await import('oxc-parser');

  const isGuaranteedNonEmptyRoleExpr = (node: unknown): boolean => {
    if (!node || typeof node !== 'object') return false;
    const rec = node as Record<string, unknown>;
    switch (rec.type) {
      case 'Literal':
        return typeof rec.value === 'string' && rec.value.trim().length > 0;
      case 'JSXExpressionContainer':
        return isGuaranteedNonEmptyRoleExpr(rec.expression);
      case 'ParenthesizedExpression':
      case 'TSAsExpression':
      case 'TSSatisfiesExpression':
      case 'TSNonNullExpression':
        return isGuaranteedNonEmptyRoleExpr(rec.expression);
      case 'TemplateLiteral': {
        const quasis = (rec.quasis as Array<Record<string, unknown>> | undefined) ?? [];
        const hasStaticText = quasis.some((q) => {
          const val = q.value as Record<string, unknown> | undefined;
          return typeof val?.cooked === 'string' && val.cooked.trim().length > 0;
        });
        if (hasStaticText) return true;
        const exprs = (rec.expressions as unknown[] | undefined) ?? [];
        return exprs.length > 0 && exprs.every((e) => isGuaranteedNonEmptyRoleExpr(e));
      }
      case 'ConditionalExpression':
        return (
          isGuaranteedNonEmptyRoleExpr(rec.consequent) &&
          isGuaranteedNonEmptyRoleExpr(rec.alternate)
        );
      case 'LogicalExpression':
        if (rec.operator === '&&') return false;
        return isGuaranteedNonEmptyRoleExpr(rec.right);
      case 'Identifier':
        return rec.name !== 'undefined';
      default:
        return false;
    }
  };

  const scanRolelessLabeledGenerics = (rel: string, src: string): string[] => {
    const violations: string[] = [];
    const parsed = parseSync(rel, src);

    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      const rec = node as Record<string, unknown>;
      if (rec.type === 'JSXOpeningElement') {
        const nameNode = rec.name as Record<string, unknown> | undefined;
        if (
          nameNode?.type === 'JSXIdentifier' &&
          (nameNode.name === 'div' || nameNode.name === 'span')
        ) {
          const attrs = (rec.attributes as Array<Record<string, unknown>> | undefined) ?? [];
          const hasSpread = attrs.some((attr) => attr.type === 'JSXSpreadAttribute');
          if (!hasSpread) {
            const hasAriaName = attrs.some(
              (attr) =>
                attr.type === 'JSXAttribute' &&
                ((attr.name as Record<string, unknown> | undefined)?.name === 'aria-label' ||
                  (attr.name as Record<string, unknown> | undefined)?.name === 'aria-labelledby'),
            );
            const roleAttr = attrs.find(
              (attr) =>
                attr.type === 'JSXAttribute' &&
                (attr.name as Record<string, unknown> | undefined)?.name === 'role',
            );
            const hasValidRole = roleAttr ? isGuaranteedNonEmptyRoleExpr(roleAttr.value) : false;
            if (hasAriaName && !hasValidRole) {
              const start = typeof rec.start === 'number' ? rec.start : 0;
              const line = src.slice(0, start).split('\n').length;
              violations.push(
                `${rel}:${line}: <${nameNode.name}> uses aria-label/aria-labelledby without a guaranteed non-empty semantic role`,
              );
            }
          }
        }
      }
      for (const key of Object.keys(rec)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
        if (rec[key] && typeof rec[key] === 'object') walk(rec[key]);
      }
    };

    walk(parsed.program);
    return violations;
  };

  // Self-check that synthetic violations are caught and valid cases pass
  const syntheticCheck = scanRolelessLabeledGenerics(
    'synthetic.tsx',
    `export const C = (props: Record<string, unknown>, live: boolean) => (
      <>
        <div aria-label="Bad div" />
        <span aria-labelledby="bad-id" />
        <span role={live ? 'status' : undefined} aria-label="Bad conditional undefined" />
        <span role={live ? 'status' : ''} aria-label="Bad conditional empty" />
        <span role={live ? 'status' : null} aria-label="Bad conditional null" />
        <span role={live ? 'status' : false} aria-label="Bad conditional false" />
        <span role={live && 'status'} aria-label="Bad logical" />
        <div role="" aria-label="Bad empty role" />
        <div role="region" aria-label="Good div" />
        <span role="status" aria-label="Good" />
        <span role={live ? 'status' : 'note'} aria-label="Good conditional" />
        <div {...props} aria-label="Spread div" />
      </>
    );`,
  );
  assert.equal(syntheticCheck.length, 8);

  const repoViolations: string[] = [];
  const scanDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.includes('.test.')) continue;
      const rel = full.replace(/\\/g, '/');
      const src = read(rel);
      if (!src.includes('aria-label')) continue;
      repoViolations.push(...scanRolelessLabeledGenerics(rel, src));
    }
  };
  scanDir('src');
  assert.deepEqual(repoViolations, []);

  // Component wiring checks across the five fixed components and DataTable
  const hireTargets = read('src/components/staff/HireTargetsPanel.tsx');
  assert.match(hireTargets, /<section\b[^>]*aria-label="Backroom Staff Hire Targets"/);

  const jobMarket = read('src/components/staff/JobMarketPanel.tsx');
  assert.match(jobMarket, /<section\b[^>]*aria-label="Career Job Market Advisor"/);
  assert.match(jobMarket, /aria-pressed=\{Boolean\(isSelected\)\}/);
  assert.match(jobMarket, /rowAriaCurrent=/);

  const dataTable = read('src/components/DataTable.tsx');
  assert.match(dataTable, /rowAriaCurrent\?:/);
  assert.match(dataTable, /aria-current=\{resolvedRowAriaCurrent\}/);

  const shortlist = read('src/components/recruitment/ShortlistView.tsx');
  assert.match(shortlist, /<aside[\s\S]{0,80}aria-label="Adaptive wage ceiling hint"/);

  const toolbar = read('src/components/squad/SquadListToolbar.tsx');
  assert.match(toolbar, /<Columns3\s+aria-hidden="true"/);
  assert.match(toolbar, /Choose table columns \(custom columns active\)/);
  assert.match(toolbar, />\s*Custom\s*</);

  const statusOverflow = read('src/components/StatusPillOverflow.tsx');
  assert.match(statusOverflow, /<MobileSheetFrame[\s\S]{0,80}id=\{popoverId\}/);
});

test('R879 WCAG 2.2 SC 1.1.1: AST contract requires every inline <svg> in src/components/ to be aria-hidden or explicitly named', async () => {
  const { parseSync } = await import('oxc-parser');

  const isAriaHiddenTrueAttr = (attr: Record<string, unknown>): boolean => {
    if (attr.type !== 'JSXAttribute') return false;
    if ((attr.name as Record<string, unknown> | undefined)?.name !== 'aria-hidden') return false;
    const val = attr.value as Record<string, unknown> | null | undefined;
    if (!val) return true;
    if (val.type === 'Literal') return val.value === 'true' || val.value === true;
    if (val.type === 'JSXExpressionContainer') {
      const expr = val.expression as Record<string, unknown> | undefined;
      return expr?.type === 'Literal' && (expr.value === true || expr.value === 'true');
    }
    return false;
  };

  const hasNonEmptyStringOrExprAttr = (
    attrs: Array<Record<string, unknown>>,
    name: string,
  ): boolean => {
    const attr = attrs.find(
      (a) =>
        a.type === 'JSXAttribute' && (a.name as Record<string, unknown> | undefined)?.name === name,
    );
    if (!attr || !attr.value) return false;
    const val = attr.value as Record<string, unknown>;
    if (val.type === 'Literal') return typeof val.value === 'string' && val.value.trim().length > 0;
    if (val.type === 'JSXExpressionContainer') {
      const expr = val.expression as Record<string, unknown> | undefined;
      if (!expr) return false;
      if (expr.type === 'Literal') {
        return typeof expr.value === 'string' && expr.value.trim().length > 0;
      }
      if (expr.type === 'Identifier' && expr.name === 'undefined') return false;
      return true;
    }
    return false;
  };

  const scanUnnamedInlineSvgs = (rel: string, src: string): string[] => {
    const violations: string[] = [];
    const parsed = parseSync(rel, src);

    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      const rec = node as Record<string, unknown>;
      if (rec.type === 'JSXElement') {
        const opening = rec.openingElement as Record<string, unknown> | undefined;
        const nameNode = opening?.name as Record<string, unknown> | undefined;
        if (nameNode?.type === 'JSXIdentifier' && nameNode.name === 'svg') {
          const attrs = (opening?.attributes as Array<Record<string, unknown>> | undefined) ?? [];
          const children = (rec.children as Array<Record<string, unknown>> | undefined) ?? [];
          const isHidden = attrs.some(isAriaHiddenTrueAttr);
          const hasRoleAndName =
            hasNonEmptyStringOrExprAttr(attrs, 'role') &&
            (hasNonEmptyStringOrExprAttr(attrs, 'aria-label') ||
              hasNonEmptyStringOrExprAttr(attrs, 'aria-labelledby'));
          const hasDirectTitleChild = children.some((child) => {
            if (child.type !== 'JSXElement') return false;
            const childOpening = child.openingElement as Record<string, unknown> | undefined;
            const childName = childOpening?.name as Record<string, unknown> | undefined;
            return childName?.type === 'JSXIdentifier' && childName.name === 'title';
          });
          if (!isHidden && !hasRoleAndName && !hasDirectTitleChild) {
            const start = typeof opening?.start === 'number' ? opening.start : 0;
            const line = src.slice(0, start).split('\n').length;
            violations.push(
              `${rel}:${line}: inline <svg> must declare aria-hidden="true" or an accessible name (role + aria-label/aria-labelledby, or direct <title> child)`,
            );
          }
        }
      }
      for (const key of Object.keys(rec)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
        if (rec[key] && typeof rec[key] === 'object') walk(rec[key]);
      }
    };

    walk(parsed.program);
    return violations;
  };

  // Synthetic fixture self-check
  const syntheticViolations = scanUnnamedInlineSvgs(
    'synthetic-svg.tsx',
    `export const SvgFixture = () => (
      <>
        <svg viewBox="0 0 10 10"><path d="M0 0" /></svg>
        <svg aria-hidden="false" viewBox="0 0 10 10"><path d="M0 0" /></svg>
        <svg role="img" viewBox="0 0 10 10"><path d="M0 0" /></svg>
        <svg aria-hidden="true" focusable="false" viewBox="0 0 10 10"><path d="M0 0" /></svg>
        <svg aria-hidden={true} viewBox="0 0 10 10"><path d="M0 0" /></svg>
        <svg role="img" aria-label="Trend chart" viewBox="0 0 10 10"><path d="M0 0" /></svg>
        <svg role="graphics-document" aria-labelledby="chart-heading" viewBox="0 0 10 10"><path d="M0 0" /></svg>
        <svg viewBox="0 0 10 10"><title>Sparkline</title><path d="M0 0" /></svg>
      </>
    );`,
  );
  assert.equal(syntheticViolations.length, 3);

  const repoViolations: string[] = [];
  const scanDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.includes('.test.')) continue;
      const rel = full.replace(/\\/g, '/');
      const src = read(rel);
      if (!src.includes('<svg')) continue;
      repoViolations.push(...scanUnnamedInlineSvgs(rel, src));
    }
  };
  scanDir('src/components');
  assert.deepEqual(repoViolations, []);
});

test('R880 WCAG 2.2 SC 2.4.3: all unmounting interactive panels adopt useInlineFocusHandoff', () => {
  const guardedPanels = [
    'src/components/KnowledgeBasePanel.tsx',
    'src/components/MentoringOptimizerCard.tsx',
    'src/components/recruitment/ShortlistSwitcherStrip.tsx',
    'src/components/squad/SquadCompareView.tsx',
    'src/components/staff/HireTargetsPanel.tsx',
    'src/components/squad/IndividualTrainingAuditPanel.tsx',
    'src/components/LeagueReportPanel.tsx',
    'src/components/AppErrorBoundaryFallback.tsx',
    'src/components/InteractivePitchBuilder.tsx',
    'src/components/LeaguePlayerLeadersView.tsx',
    'src/components/staff/JobMarketPanel.tsx',
    'src/components/SaveChroniclePanel.tsx',
    'src/components/SeasonPlayerSpotlightPanel.tsx',
    'src/components/SavedMatchTablesBar.tsx',
    'src/components/MatchLogCard.tsx',
    'src/components/MatchLogArchive.tsx',
    'src/components/recruitment/ShortlistView.tsx',
  ] as const;

  for (const relPath of guardedPanels) {
    const src = read(relPath);
    assert.match(
      src,
      /import\s*\{[^}]*\buseInlineFocusHandoff\b[^}]*\}\s*from\s*['"][^'"]*useInlineFocusHandoff['"]/,
      `${relPath} must import useInlineFocusHandoff`,
    );
    assert.match(src, /\buseInlineFocusHandoff\s*\(/, `${relPath} must call useInlineFocusHandoff`);
    assert.match(
      src,
      /(?:\.\s*registerTarget\s*\(|\bregister\w*Target\s*\()/,
      `${relPath} must register focus handoff targets via registerTarget`,
    );
    assert.match(
      src,
      /(?:\.\s*requestFocus\s*\(|\brequest\w*Focus\s*\()/,
      `${relPath} must request focus handoff via requestFocus`,
    );
  }

  const neighborGuardedPanels = [
    'src/components/KnowledgeBasePanel.tsx',
    'src/components/MentoringOptimizerCard.tsx',
    'src/components/recruitment/ShortlistSwitcherStrip.tsx',
    'src/components/MatchLogArchive.tsx',
    'src/components/recruitment/ShortlistView.tsx',
  ] as const;

  for (const relPath of neighborGuardedPanels) {
    const src = read(relPath);
    assert.match(
      src,
      /\bresolveNeighborFocusKeys\s*\(/,
      `${relPath} must compute neighbor focus candidates via resolveNeighborFocusKeys`,
    );
  }

  const errorFallbackSrc = read('src/components/AppErrorBoundaryFallback.tsx');
  assert.match(
    errorFallbackSrc,
    /<button[\s\S]{0,180}registerTarget\(['"]reset-cache-button['"]\)/,
    'AppErrorBoundaryFallback must keep armed/unarmed cache reset on a single stable <button> node',
  );
  assert.match(
    errorFallbackSrc,
    /data-testid="overlay-error-status"/,
    'AppErrorBoundaryFallback must preserve R879 overlay-error-status polite live region',
  );
  assert.match(
    errorFallbackSrc,
    /data-testid="inline-error-status"/,
    'AppErrorBoundaryFallback must preserve R879 inline-error-status polite live region',
  );
});

test('WCAG 2.2 SC 4.1.3 & 2.4.3: InteractivePitchBuilder and PwaStatusBanners adopt StatusBanner and keep buttons outside live regions', async () => {
  const pitchSrc = read('src/components/InteractivePitchBuilder.tsx');
  assert.match(pitchSrc, /import\s*\{\s*StatusBanner\s*\}\s*from\s*'\.\/StatusBanner'/);
  const pitchStatusBannerMatches =
    pitchSrc.match(/<StatusBanner\b[\s\S]*?severity="status"/g) ?? [];
  assert.ok(
    pitchStatusBannerMatches.length >= 3,
    `Expected at least 3 StatusBanner severity="status" banners in InteractivePitchBuilder.tsx, found ${pitchStatusBannerMatches.length}`,
  );

  const pwaSrc = read('src/components/PwaStatusBanners.tsx');
  assert.match(pwaSrc, /import\s*\{\s*StatusBanner\s*\}\s*from\s*'\.\/StatusBanner'/);
  assert.match(
    pwaSrc,
    /data-testid="storage-warning-banner"[\s\S]{0,120}<StatusBanner[\s\S]{0,80}severity="error"/,
  );
  assert.match(pwaSrc, /<StatusBanner[\s\S]{0,80}severity="status"/);

  // Behavioral SSR check: PwaStatusBanners renders storage-full and update-ready actions outside live regions
  const [{ renderToStaticMarkup }, { PwaStatusBanners }] = await Promise.all([
    import('react-dom/server'),
    import('../components/PwaStatusBanners'),
  ]);
  const html = renderToStaticMarkup(
    React.createElement(PwaStatusBanners, {
      isOnline: true,
      clubName: 'KVV Zelzate',
      hasLoadedSave: true,
      showStorageWarning: true,
      onExportBackup: () => {},
      onDismissStorageWarning: () => {},
      showUpdateBanner: true,
      onApplyUpdate: () => {},
      onDismissUpdate: () => {},
      showInstallBanner: false,
      canPromptInstall: false,
      isIosSafari: false,
      onPromptInstall: () => {},
      onDismissInstall: () => {},
    }),
  );

  assert.match(html, /data-testid="storage-warning-banner"/);
  assert.match(html, /role="alert"[^>]*aria-live="assertive"[^>]*aria-atomic="true"/);
  assert.match(html, /role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
  assert.doesNotMatch(
    html,
    /<div[^>]*role="(?:alert|status)"[^>]*>(?:(?!<\/div>\s*<div[^>]*>)[\s\S])*?<button\b/,
    'No <button> may be rendered inside PwaStatusBanners role="alert" or role="status" live regions',
  );
});

test('WCAG 2.2 SC 4.1.2 & 4.1.3: AST contract enforces DisclosureButton controlsId and forbids interactive descendants inside role="status", role="alert", and aria-live regions', async () => {
  const { parseSync } = await import('oxc-parser');

  const INTERACTIVE_TAGS = new Set([
    'button',
    'a',
    'input',
    'select',
    'textarea',
    'PrimaryButton',
    'ActionButton',
    'DisclosureButton',
    'ToggleButton',
    'IconButton',
  ]);

  const getTagName = (opening: Record<string, unknown> | undefined): string | null => {
    const name = opening?.name as Record<string, unknown> | undefined;
    return name?.type === 'JSXIdentifier' && typeof name.name === 'string' ? name.name : null;
  };

  const getAttr = (opening: Record<string, unknown> | undefined, attrName: string) => {
    const attrs = (opening?.attributes ?? []) as Array<Record<string, unknown>>;
    return attrs.find(
      (a) =>
        a.type === 'JSXAttribute' &&
        (a.name as Record<string, unknown> | undefined)?.type === 'JSXIdentifier' &&
        (a.name as Record<string, unknown>).name === attrName,
    );
  };

  const getStringLiteralAttr = (attr: Record<string, unknown> | undefined): string | null => {
    const value = attr?.value as Record<string, unknown> | undefined;
    if (!value) return null;
    if (value.type === 'Literal' && typeof value.value === 'string') return value.value;
    if (value.type === 'JSXExpressionContainer') {
      const expr = value.expression as Record<string, unknown> | undefined;
      if (expr?.type === 'Literal' && typeof expr.value === 'string') return expr.value;
    }
    return null;
  };

  const hasNonEmptyProp = (attr: Record<string, unknown> | undefined): boolean => {
    const value = attr?.value as Record<string, unknown> | undefined;
    if (!value) return false;
    if (value.type === 'Literal') {
      return typeof value.value === 'string' && value.value.trim().length > 0;
    }
    if (value.type === 'JSXExpressionContainer') {
      const expr = value.expression as Record<string, unknown> | undefined;
      if (!expr || expr.type === 'JSXEmptyExpression') return false;
      if (expr.type === 'Identifier' && expr.name === 'undefined') return false;
      if (expr.type === 'Literal' && (expr.value === '' || expr.value === null)) return false;
      return true;
    }
    return false;
  };

  const scanFile = (rel: string, src: string) => {
    const parsed = parseSync(rel, src, { lang: 'tsx' });
    const missingControls: string[] = [];
    const liveInteractive: string[] = [];

    const visit = (node: unknown, liveRegionLabel: string | null) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item, liveRegionLabel);
        return;
      }
      const rec = node as Record<string, unknown>;
      let nextLiveRegionLabel = liveRegionLabel;

      if (rec.type === 'JSXElement') {
        const opening = rec.openingElement as Record<string, unknown> | undefined;
        const tag = getTagName(opening);
        const start = typeof opening?.start === 'number' ? opening.start : 0;
        const line = src.slice(0, start).split('\n').length;

        if (tag === 'DisclosureButton' && !hasNonEmptyProp(getAttr(opening, 'controlsId'))) {
          missingControls.push(`${rel}:${line}: <DisclosureButton> must specify controlsId`);
        }

        if (liveRegionLabel && tag && INTERACTIVE_TAGS.has(tag)) {
          liveInteractive.push(
            `${rel}:${line}: <${tag}> must not sit inside a ${liveRegionLabel} live region`,
          );
        }

        const roleAttr = getStringLiteralAttr(getAttr(opening, 'role'));
        const ariaLiveAttr = getStringLiteralAttr(getAttr(opening, 'aria-live'));
        if (roleAttr === 'status' || roleAttr === 'alert') {
          nextLiveRegionLabel = `role="${roleAttr}"`;
        } else if (
          (ariaLiveAttr === 'polite' || ariaLiveAttr === 'assertive') &&
          roleAttr !== 'log'
        ) {
          nextLiveRegionLabel = `aria-live="${ariaLiveAttr}"`;
        }
      }

      for (const key of Object.keys(rec)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
        if (rec[key] && typeof rec[key] === 'object') visit(rec[key], nextLiveRegionLabel);
      }
    };

    visit(parsed.program, null);
    return { missingControls, liveInteractive };
  };

  // Synthetic positive & negative fixture self-checks
  const synthetic = scanFile(
    'synthetic-aria.tsx',
    `export const Fixture = () => (
      <>
        <DisclosureButton expanded={false}>Missing controlsId</DisclosureButton>
        <DisclosureButton expanded={false} controlsId="">Empty controlsId</DisclosureButton>
        <DisclosureButton expanded={false} controlsId="panel-1">Valid</DisclosureButton>
        <div role="status">
          <span>Saved</span>
          <button type="button">Undo</button>
          <PrimaryButton>Retry</PrimaryButton>
        </div>
        <div role="alert">
          <span>Error occurred</span>
          <button type="button">Retry</button>
          <PrimaryButton>Reload</PrimaryButton>
        </div>
        <div aria-live="polite">
          <span>Selected player</span>
          <button type="button">Open Profile</button>
        </div>
        <div aria-live="assertive">
          <span>Critical error</span>
          <PrimaryButton>Fix Now</PrimaryButton>
        </div>
        <div role="log" aria-live="polite">
          <button type="button">Copy transcript entry</button>
        </div>
        <div>
          <span role="status">Saved</span>
          <button type="button">Undo</button>
        </div>
        <div>
          <span role="alert">Error occurred</span>
          <button type="button">Retry</button>
        </div>
        <div>
          <span aria-live="polite">Selected player</span>
          <button type="button">Open Profile</button>
        </div>
      </>
    );`,
  );
  assert.equal(synthetic.missingControls.length, 2);
  assert.equal(synthetic.liveInteractive.length, 6);

  const repoMissingControls: string[] = [];
  const repoLiveInteractive: string[] = [];
  const scanDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.includes('.test.')) continue;
      const rel = full.replace(/\\/g, '/');
      const src = read(rel);
      if (
        !src.includes('DisclosureButton') &&
        !src.includes('status') &&
        !src.includes('alert') &&
        !src.includes('aria-live')
      ) {
        continue;
      }
      const { missingControls, liveInteractive } = scanFile(rel, src);
      repoMissingControls.push(...missingControls);
      repoLiveInteractive.push(...liveInteractive);
    }
  };
  scanDir('src/components');

  assert.deepEqual(repoMissingControls, []);
  assert.deepEqual(repoLiveInteractive, []);
});

test('R974 WCAG 2.2 SC 4.1.2: AST contract forbids raw <button aria-expanded> outside allowlisted aria-haspopup popover/menu triggers and flags unconditional aria-controls', async () => {
  const { parseSync } = await import('oxc-parser');

  const POPOVER_TRIGGER_ALLOWLIST = new Set([
    'src/components/MetricInfoPopover.tsx',
    'src/components/StatusPillOverflow.tsx',
    'src/components/analyst/AnalystLevelPicker.tsx',
    'src/components/meta/MetaRatingBadge.tsx',
    'src/components/mobile/MobileViewLensPicker.tsx',
    'src/components/shell/AppHeader.tsx',
  ]);

  const getTagName = (opening: Record<string, unknown> | undefined): string | null => {
    const name = opening?.name as Record<string, unknown> | undefined;
    return name?.type === 'JSXIdentifier' && typeof name.name === 'string' ? name.name : null;
  };

  const getAttr = (opening: Record<string, unknown> | undefined, attrName: string) => {
    const attrs = (opening?.attributes ?? []) as Array<Record<string, unknown>>;
    return attrs.find(
      (a) =>
        a.type === 'JSXAttribute' &&
        (a.name as Record<string, unknown> | undefined)?.type === 'JSXIdentifier' &&
        (a.name as Record<string, unknown>).name === attrName,
    );
  };

  const isConditionalExpressionAttr = (attr: Record<string, unknown> | undefined): boolean => {
    const value = attr?.value as Record<string, unknown> | undefined;
    if (!value || value.type !== 'JSXExpressionContainer') return false;
    const expr = value.expression as Record<string, unknown> | undefined;
    return expr?.type === 'ConditionalExpression' || expr?.type === 'LogicalExpression';
  };

  const scanFile = (rel: string, src: string) => {
    const parsed = parseSync(rel, src, { lang: 'tsx' });
    const violations: string[] = [];

    const visit = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      const rec = node as Record<string, unknown>;
      if (rec.type === 'JSXElement') {
        const opening = rec.openingElement as Record<string, unknown> | undefined;
        const tag = getTagName(opening);
        if (tag === 'button' && getAttr(opening, 'aria-expanded')) {
          const start = typeof opening?.start === 'number' ? opening.start : 0;
          const line = src.slice(0, start).split('\n').length;
          const hasPopup = Boolean(getAttr(opening, 'aria-haspopup'));
          if (!POPOVER_TRIGGER_ALLOWLIST.has(rel) || !hasPopup) {
            violations.push(
              `${rel}:${line}: raw <button aria-expanded> must migrate to <DisclosureButton expanded={...} controlsId={...}>`,
            );
          } else {
            const controlsAttr = getAttr(opening, 'aria-controls');
            if (controlsAttr && !isConditionalExpressionAttr(controlsAttr)) {
              violations.push(
                `${rel}:${line}: allowlisted <button aria-expanded> must not set unconditional aria-controls`,
              );
            }
          }
        }
      }

      for (const key of Object.keys(rec)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
        if (rec[key] && typeof rec[key] === 'object') visit(rec[key]);
      }
    };

    visit(parsed.program);
    return violations;
  };

  // Synthetic positive & negative fixture self-checks
  assert.equal(
    scanFile(
      'src/components/ExampleInline.tsx',
      `export const Bad = () => (
        <>
          <button type="button" aria-expanded={open}>Toggle</button>
          <button type="button" aria-expanded={open} aria-haspopup="dialog">Unallowlisted</button>
          <DisclosureButton expanded={open} controlsId="panel-1">Valid</DisclosureButton>
        </>
      );`,
    ).length,
    2,
  );
  assert.equal(
    scanFile(
      'src/components/MetricInfoPopover.tsx',
      `export const BadPopover = () => (
        <>
          <button type="button" aria-expanded={open} aria-haspopup="dialog" aria-controls="pop-1">Bad</button>
          <button type="button" aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? popId : undefined}>Good</button>
        </>
      );`,
    ).length,
    1,
  );

  const repoViolations: string[] = [];
  const scanDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.includes('.test.')) continue;
      const rel = full.replace(/\\/g, '/');
      if (rel === 'src/components/DisclosureButton.tsx') continue;
      const src = read(rel);
      if (!src.includes('aria-expanded')) continue;
      repoViolations.push(...scanFile(rel, src));
    }
  };
  scanDir('src/components');

  assert.deepEqual(repoViolations, []);
});

test('WCAG 2.2 SC 1.3.1: recursive AST scan enforces rowHeader on all DataTable consumers and <th scope="row"> on all standalone tables', async () => {
  const { parseSync } = await import('oxc-parser');

  const STANDALONE_TABLE_ALLOWLIST = new Set([
    'src/components/DataTable.tsx',
    'src/components/analyst/AnalystChatFeed.tsx',
  ]);
  const TEXT_LEFT_RE = /\btext-left\b/;
  const FONT_WEIGHT_RE = /\bfont-(?:normal|medium|semibold)\b/;

  const getTagName = (opening: Record<string, unknown> | undefined): string | null => {
    const name = opening?.name as Record<string, unknown> | undefined;
    return name?.type === 'JSXIdentifier' && typeof name.name === 'string' ? name.name : null;
  };

  const getAttr = (opening: Record<string, unknown> | undefined, attrName: string) => {
    const attrs = (opening?.attributes ?? []) as Array<Record<string, unknown>>;
    return attrs.find(
      (a) =>
        a.type === 'JSXAttribute' &&
        (a.name as Record<string, unknown> | undefined)?.type === 'JSXIdentifier' &&
        (a.name as Record<string, unknown>).name === attrName,
    );
  };

  const getStaticStringValue = (attr: Record<string, unknown> | undefined): string => {
    const value = attr?.value as Record<string, unknown> | undefined;
    if (!value) return '';
    if (value.type === 'Literal' && typeof value.value === 'string') return value.value;
    if (value.type === 'JSXExpressionContainer') {
      const expr = value.expression as Record<string, unknown> | undefined;
      if (expr?.type === 'Literal' && typeof expr.value === 'string') return expr.value;
      if (expr?.type === 'TemplateLiteral' && Array.isArray(expr.quasis)) {
        return expr.quasis
          .map((q) => {
            const qVal = (q as Record<string, unknown>).value as
              Record<string, unknown> | undefined;
            return typeof qVal?.raw === 'string' ? qVal.raw : '';
          })
          .join(' ');
      }
    }
    return '';
  };

  const scanTableFile = (rel: string, src: string) => {
    const parsed = parseSync(rel, src, { lang: 'tsx' });
    let tableCount = 0;
    let dataTableCount = 0;
    let rowHeaderTrueCount = 0;
    const rowHeaders: Array<{ line: number; className: string }> = [];

    const visit = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      const rec = node as Record<string, unknown>;

      if (rec.type === 'JSXElement') {
        const opening = rec.openingElement as Record<string, unknown> | undefined;
        const tag = getTagName(opening);
        if (tag === 'table') {
          tableCount += 1;
        } else if (tag === 'DataTable') {
          dataTableCount += 1;
        } else if (tag === 'th') {
          const scopeVal = getStaticStringValue(getAttr(opening, 'scope'));
          if (scopeVal === 'row') {
            const start = typeof opening?.start === 'number' ? opening.start : 0;
            const line = src.slice(0, start).split('\n').length;
            const className = getStaticStringValue(getAttr(opening, 'className'));
            rowHeaders.push({ line, className });
          }
        }
      } else if (rec.type === 'Property') {
        const key = rec.key as Record<string, unknown> | undefined;
        const val = rec.value as Record<string, unknown> | undefined;
        if (
          key?.type === 'Identifier' &&
          key.name === 'rowHeader' &&
          val?.type === 'Literal' &&
          val.value === true
        ) {
          rowHeaderTrueCount += 1;
        }
      }

      for (const key of Object.keys(rec)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
        if (rec[key] && typeof rec[key] === 'object') visit(rec[key]);
      }
    };

    visit(parsed.program);

    const violations: string[] = [];
    if (!STANDALONE_TABLE_ALLOWLIST.has(rel) && tableCount > 0) {
      if (rowHeaders.length < tableCount) {
        violations.push(
          `${rel}: found ${tableCount} <table> element(s) but only ${rowHeaders.length} <th scope="row"> row header(s)`,
        );
      }
      for (const rh of rowHeaders) {
        if (!TEXT_LEFT_RE.test(rh.className)) {
          violations.push(`${rel}:${rh.line}: <th scope="row"> must specify explicit text-left`);
        }
        if (!FONT_WEIGHT_RE.test(rh.className)) {
          violations.push(
            `${rel}:${rh.line}: <th scope="row"> must specify explicit font-normal, font-medium, or font-semibold`,
          );
        }
      }
    }

    if (rel !== 'src/components/DataTable.tsx' && dataTableCount > 0) {
      if (rowHeaderTrueCount < dataTableCount) {
        violations.push(
          `${rel}: found ${dataTableCount} <DataTable> instance(s) but only ${rowHeaderTrueCount} rowHeader: true declaration(s)`,
        );
      }
    }

    return { tableCount, dataTableCount, rowHeaders, rowHeaderTrueCount, violations };
  };

  // Synthetic negative fixtures proving the scanner rejects missing row headers and styling
  const missingRowHeaderFixture = scanTableFile(
    'src/components/SyntheticBadTable.tsx',
    `export const BadTable = () => (
      <table>
        <thead><tr><th scope="col">Player</th><th scope="col">Age</th></tr></thead>
        <tbody><tr><td>Alex</td><td>22</td></tr></tbody>
      </table>
    );`,
  );
  assert.equal(missingRowHeaderFixture.violations.length, 1);
  assert.match(missingRowHeaderFixture.violations[0] ?? '', /<th scope="row">/);

  const missingRowHeaderClassesFixture = scanTableFile(
    'src/components/SyntheticUnstyledRowHeader.tsx',
    `export const UnstyledRowHeader = () => (
      <table>
        <thead><tr><th scope="col">Player</th></tr></thead>
        <tbody><tr><th scope="row" className="px-2 py-1">Alex</th></tr></tbody>
      </table>
    );`,
  );
  assert.equal(missingRowHeaderClassesFixture.violations.length, 2);

  const missingDataTableRowHeaderFixture = scanTableFile(
    'src/components/SyntheticBadDataTable.tsx',
    `export const BadDataTable = () => (
      <DataTable columns={[{ id: 'name', header: 'Name' }]} rows={[]} />
    );`,
  );
  assert.equal(missingDataTableRowHeaderFixture.violations.length, 1);
  assert.match(missingDataTableRowHeaderFixture.violations[0] ?? '', /rowHeader: true/);

  const validRowHeadersFixture = scanTableFile(
    'src/components/SyntheticValidTables.tsx',
    `export const ValidTables = () => (
      <>
        <table><tbody><tr><th scope="row" className="py-2 text-left font-medium">A</th></tr></tbody></table>
        <table><tbody><tr><th scope="row" className="py-2 text-left font-semibold">B</th></tr></tbody></table>
      </>
    );`,
  );
  assert.deepEqual(validRowHeadersFixture.violations, []);

  // Recursive scan across all non-test .tsx files under src/components/
  const repoViolations: string[] = [];
  const discoveredStandaloneFiles: string[] = [];
  const discoveredDataTableFiles: string[] = [];

  const scanDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx') || entry.name.includes('.test.')) continue;
      const rel = full.replace(/\\/g, '/');
      const src = read(rel);
      if (!src.includes('<table') && !src.includes('<DataTable')) continue;
      const result = scanTableFile(rel, src);
      if (!STANDALONE_TABLE_ALLOWLIST.has(rel) && result.tableCount > 0) {
        discoveredStandaloneFiles.push(rel);
      }
      if (rel !== 'src/components/DataTable.tsx' && result.dataTableCount > 0) {
        discoveredDataTableFiles.push(rel);
      }
      repoViolations.push(...result.violations);
    }
  };
  scanDir('src/components');

  assert.deepEqual(repoViolations, []);
  assert.ok(
    discoveredStandaloneFiles.includes('src/components/RivalSquadDrawer.tsx'),
    'Scanner must discover RivalSquadDrawer.tsx',
  );
  assert.ok(
    discoveredStandaloneFiles.includes('src/components/MentoringInfluenceMap.tsx'),
    'Scanner must discover MentoringInfluenceMap.tsx',
  );
  assert.ok(
    discoveredStandaloneFiles.includes('src/components/share/SharedShortlistView.tsx'),
    'Scanner must discover SharedShortlistView.tsx',
  );
  assert.ok(
    discoveredStandaloneFiles.includes('src/components/OpponentConquestDexPanel.tsx'),
    'Scanner must discover OpponentConquestDexPanel.tsx',
  );
  assert.ok(
    discoveredStandaloneFiles.includes('src/components/staff/JobMarketPanel.tsx'),
    'Scanner must discover JobMarketPanel.tsx',
  );
  assert.ok(
    discoveredDataTableFiles.length >= 12,
    `Expected at least 12 DataTable consumer files, found ${discoveredDataTableFiles.length}`,
  );
});

test('WCAG 2.2 SC 2.2.1 / 2.4.3 / 4.1.3: armed confirmations default to untimed with focus handoffs and alert error announcement', () => {
  const armedHook = read('src/hooks/useArmedConfirm.ts');
  assert.match(
    armedHook,
    /export const DEFAULT_ARMED_CONFIRM_TIMEOUT_MS(?::\s*number\s*\|\s*null)?\s*=\s*null;/,
    'useArmedConfirm must default to untimed (null) for WCAG 2.2 SC 2.2.1',
  );
  assert.doesNotMatch(
    armedHook,
    /DEFAULT_ARMED_CONFIRM_TIMEOUT_MS\s*=\s*\d+/,
    'useArmedConfirm must not default to a numeric auto-disarm timer',
  );
  assert.match(armedHook, /cancelInline\(\{\s*restoreFocus:\s*isFocusInsideArmed\s*\}\)/);

  const inlineConfirm = read('src/hooks/useInlineConfirm.ts');
  assert.match(inlineConfirm, /trigger-if-lost/);

  const governanceTab = read('src/components/calibration/CalibrationGovernanceTab.tsx');
  assert.match(governanceTab, /useInlineFocusHandoff/);
  assert.match(governanceTab, /resolveNeighborFocusKeys/);
  assert.match(
    governanceTab,
    /<StatusBanner[\s\S]*?severity="error"[\s\S]*?Invalid dictionary JSON:/,
  );

  const transferSandbox = read('src/components/TransferPlanSandbox.tsx');
  assert.match(transferSandbox, /useInlineFocusHandoff/);

  const pitchBuilder = read('src/components/InteractivePitchBuilder.tsx');
  assert.match(
    pitchBuilder,
    /data-testid="discard-sandbox-draft-guardrail"[\s\S]*?onDiscardSandboxDraft|pitchBannerFocusHandoff\.requestFocus\([\s\S]*?onDiscardSandboxDraft\?\.\(\)/,
  );
});

test('WCAG 2.2 SC 2.4.3 / 4.1.2 / 4.1.3: shared steppers use boundary-safe aria-disabled and MatchXgMomentumChart exposes a polite status live region', () => {
  const inspector = read('src/components/charts/ChartPointInspector.tsx');
  const stepperSlice = inspector.slice(inspector.indexOf('const StepperInspector'));
  assert.match(stepperSlice, /aria-disabled=\{!canStepBack\}/);
  assert.match(stepperSlice, /aria-disabled=\{!canStepForward\}/);
  assert.match(stepperSlice, /aria-disabled:opacity-35/);
  assert.match(stepperSlice, /aria-disabled:cursor-not-allowed/);
  assert.doesNotMatch(
    stepperSlice,
    /(?<!aria-)\bdisabled=\{!canStep(?:Back|Forward)\}/,
    'StepperInspector must not use native disabled on boundary stepper buttons',
  );

  const switcher = read('src/components/DetailEntitySwitcherBar.tsx');
  assert.match(switcher, /aria-disabled=\{!neighbors\.prev\}/);
  assert.match(switcher, /aria-disabled=\{!neighbors\.next\}/);
  assert.match(switcher, /aria-disabled:opacity-40/);
  assert.match(switcher, /aria-disabled:cursor-not-allowed/);
  assert.doesNotMatch(
    switcher,
    /(?<!aria-)\bdisabled=\{!neighbors\.(?:prev|next)\}/,
    'DetailEntitySwitcherBar must not use native disabled on Previous/Next buttons',
  );

  const momentum = read('src/components/charts/MatchXgMomentumChart.tsx');
  assert.match(momentum, /<ChartPointInspector\b/);
  assert.match(momentum, /mode="stepper"/);
  assert.match(momentum, /previousLabel="Previous match"/);
  assert.match(momentum, /nextLabel="Next match"/);
  assert.match(momentum, /role="status"[\s\S]*?aria-live="polite"[\s\S]*?aria-atomic="true"/);
  assert.doesNotMatch(
    momentum,
    /\bdisabled=\{selectedIndex\s*<=|\bdisabled=\{selectedIndex\s*>=/,
    'MatchXgMomentumChart must delegate stepping to ChartPointInspector',
  );

  const rolling = read('src/components/charts/RollingXgTrendChart.tsx');
  assert.match(rolling, /<ChartPointInspector\b/);
  assert.match(rolling, /mode="stepper"/);
  assert.doesNotMatch(
    rolling,
    /\bdisabled=\{activePoint\.index\s*<=|\bdisabled=\{activePoint\.index\s*>=/,
    'RollingXgTrendChart must delegate stepping to ChartPointInspector',
  );
});

test('WCAG 2.2 SC 3.3.1 / 4.1.2 / 4.1.3: StatusBanner id forwarding, form error associations, and ToggleButton/DisclosureButton AST & render contracts', async () => {
  const [
    { parseSync },
    { renderToStaticMarkup },
    { StatusBanner },
    { SquadSummaryStrip },
    { CurrencyProvider },
  ] = await Promise.all([
    import('oxc-parser'),
    import('react-dom/server'),
    import('../components/StatusBanner'),
    import('../components/squad/SquadSummaryStrip'),
    import('../context/CurrencyContext'),
  ]);

  // 1. StatusBanner id forwarding across non-persistent, persistent, and actions variants
  const alertHtml = renderToStaticMarkup(
    React.createElement(StatusBanner, {
      id: 'create-table-err',
      severity: 'error',
      as: 'p',
      message: 'Name is required',
      className: 'text-xs text-rose-300',
    }),
  );
  assert.match(
    alertHtml,
    /<p[^>]*id="create-table-err"[^>]*role="alert"[^>]*aria-live="assertive"[^>]*aria-atomic="true"[^>]*>Name is required<\/p>/,
  );

  const persistentEmptyHtml = renderToStaticMarkup(
    React.createElement(StatusBanner, {
      id: 'persistent-err',
      severity: 'error',
      persistent: true,
      message: null,
    }),
  );
  assert.match(
    persistentEmptyHtml,
    /<div[^>]*id="persistent-err"[^>]*role="alert"[^>]*aria-live="assertive"[^>]*aria-atomic="true"[^>]*><\/div>/,
  );

  const actionsHtml = renderToStaticMarkup(
    React.createElement(StatusBanner, {
      id: 'status-with-actions',
      severity: 'status',
      persistent: true,
      message: 'Saved changes',
      actions: React.createElement('button', { type: 'button' }, 'Undo'),
    }),
  );
  assert.match(
    actionsHtml,
    /<div[^>]*id="status-with-actions"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*>Saved changes<\/div>/,
  );
  assert.doesNotMatch(
    actionsHtml,
    /<div[^>]*role="status"[^>]*>(?:(?!<\/div>\s*<div[^>]*>)[\s\S])*?<button\b/,
    'Action buttons must stay outside StatusBanner live region',
  );

  // 2. SquadSummaryStrip SSR check for ToggleButton aria-pressed and stable visible text
  const stripUnavailableHtml = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(SquadSummaryStrip, {
        summary: {
          count: 25,
          avgAge: 24.5,
          totalWagePw: 50000,
          bannedCount: 1,
          injuredCount: 2,
          expiringSoonCount: 3,
        },
        availabilityFilter: 'UNAVAILABLE',
        setAvailabilityFilter: () => {},
      }),
    }),
  );
  assert.match(stripUnavailableHtml, /aria-pressed="true"[^>]*>1 Banned<\/button>/);
  assert.match(stripUnavailableHtml, /aria-pressed="true"[^>]*>2 Injured<\/button>/);
  assert.match(stripUnavailableHtml, /aria-pressed="false"[^>]*>3 Expiring ≤6m<\/button>/);

  // 3. oxc-parser AST checks across the five updated components
  const getTagName = (opening: Record<string, unknown> | undefined): string | null => {
    const name = opening?.name as Record<string, unknown> | undefined;
    return name?.type === 'JSXIdentifier' && typeof name.name === 'string' ? name.name : null;
  };

  const getAttr = (opening: Record<string, unknown> | undefined, attrName: string) => {
    const attrs = (opening?.attributes ?? []) as Array<Record<string, unknown>>;
    return attrs.find(
      (a) =>
        a.type === 'JSXAttribute' &&
        (a.name as Record<string, unknown> | undefined)?.type === 'JSXIdentifier' &&
        (a.name as Record<string, unknown>).name === attrName,
    );
  };

  const getStringLiteralAttr = (attr: Record<string, unknown> | undefined): string | null => {
    const value = attr?.value as Record<string, unknown> | undefined;
    if (!value) return null;
    if (value.type === 'Literal' && typeof value.value === 'string') return value.value;
    if (value.type === 'JSXExpressionContainer') {
      const expr = value.expression as Record<string, unknown> | undefined;
      if (expr?.type === 'Literal' && typeof expr.value === 'string') return expr.value;
    }
    return null;
  };

  const hasTruthyBooleanProp = (attr: Record<string, unknown> | undefined): boolean => {
    if (!attr) return false;
    const value = attr.value as Record<string, unknown> | null | undefined;
    if (!value) return true; // shorthand JSX boolean prop e.g. `persistent`
    if (value.type === 'JSXExpressionContainer') {
      const expr = value.expression as Record<string, unknown> | undefined;
      return expr?.type === 'Literal' && expr.value === true;
    }
    return false;
  };

  const collectJsxElements = (rel: string) => {
    const src = read(rel);
    const parsed = parseSync(rel, src, { lang: 'tsx' });
    const elements: Array<{ tag: string; opening: Record<string, unknown> }> = [];
    const visit = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      const rec = node as Record<string, unknown>;
      if (rec.type === 'JSXElement') {
        const opening = rec.openingElement as Record<string, unknown> | undefined;
        const tag = getTagName(opening);
        if (tag && opening) elements.push({ tag, opening });
      }
      for (const key of Object.keys(rec)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
        if (rec[key] && typeof rec[key] === 'object') visit(rec[key]);
      }
    };
    visit(parsed.program);
    return elements;
  };

  // SavedMatchTablesBar: create-table input has aria-invalid & aria-describedby + StatusBanner(error, as="p", id)
  const savedTablesEls = collectJsxElements('src/components/SavedMatchTablesBar.tsx');
  const invalidDescribedInputs = savedTablesEls.filter(
    (el) =>
      el.tag === 'input' &&
      Boolean(getAttr(el.opening, 'aria-invalid')) &&
      Boolean(getAttr(el.opening, 'aria-describedby')),
  );
  assert.ok(
    invalidDescribedInputs.length >= 2,
    'SavedMatchTablesBar must wire aria-invalid and aria-describedby on both create and rename inputs',
  );
  assert.ok(
    savedTablesEls.some(
      (el) =>
        el.tag === 'StatusBanner' &&
        getStringLiteralAttr(getAttr(el.opening, 'severity')) === 'error' &&
        getStringLiteralAttr(getAttr(el.opening, 'as')) === 'p' &&
        Boolean(getAttr(el.opening, 'id')),
    ),
    'SavedMatchTablesBar create form must render StatusBanner with severity="error", as="p", and id',
  );

  // RoleWeightEditorDrawer: textarea has aria-invalid & aria-describedby + separate persistent error & status StatusBanners
  const roleWeightEls = collectJsxElements('src/components/pitch/RoleWeightEditorDrawer.tsx');
  assert.ok(
    roleWeightEls.some(
      (el) =>
        el.tag === 'textarea' &&
        Boolean(getAttr(el.opening, 'aria-invalid')) &&
        Boolean(getAttr(el.opening, 'aria-describedby')),
    ),
    'RoleWeightEditorDrawer import textarea must wire aria-invalid and aria-describedby',
  );
  assert.ok(
    roleWeightEls.some(
      (el) =>
        el.tag === 'StatusBanner' &&
        getStringLiteralAttr(getAttr(el.opening, 'severity')) === 'error' &&
        hasTruthyBooleanProp(getAttr(el.opening, 'persistent')) &&
        Boolean(getAttr(el.opening, 'id')),
    ),
    'RoleWeightEditorDrawer must mount a persistent error StatusBanner with id',
  );
  assert.ok(
    roleWeightEls.some(
      (el) =>
        el.tag === 'StatusBanner' &&
        getStringLiteralAttr(getAttr(el.opening, 'severity')) === 'status' &&
        hasTruthyBooleanProp(getAttr(el.opening, 'persistent')),
    ),
    'RoleWeightEditorDrawer must mount a separate persistent status StatusBanner',
  );

  // CalibrationGovernanceTab: LabeledTextarea has aria-invalid & aria-describedby + persistent error StatusBanner with id
  const calibrationEls = collectJsxElements(
    'src/components/calibration/CalibrationGovernanceTab.tsx',
  );
  assert.ok(
    calibrationEls.some(
      (el) =>
        el.tag === 'LabeledTextarea' &&
        Boolean(getAttr(el.opening, 'aria-invalid')) &&
        Boolean(getAttr(el.opening, 'aria-describedby')),
    ),
    'CalibrationGovernanceTab LabeledTextarea must wire aria-invalid and aria-describedby',
  );
  assert.ok(
    calibrationEls.some(
      (el) =>
        el.tag === 'StatusBanner' &&
        getStringLiteralAttr(getAttr(el.opening, 'severity')) === 'error' &&
        hasTruthyBooleanProp(getAttr(el.opening, 'persistent')) &&
        Boolean(getAttr(el.opening, 'id')),
    ),
    'CalibrationGovernanceTab must render persistent error StatusBanner with id',
  );

  // AgentQuoteEditorModal: DisclosureButton with expanded & controlsId matching role="group" id
  const agentQuoteEls = collectJsxElements('src/components/recruitment/AgentQuoteEditorModal.tsx');
  assert.ok(
    agentQuoteEls.some(
      (el) =>
        el.tag === 'DisclosureButton' &&
        Boolean(getAttr(el.opening, 'expanded')) &&
        Boolean(getAttr(el.opening, 'controlsId')),
    ),
    'AgentQuoteEditorModal must use DisclosureButton with expanded and controlsId',
  );
  assert.ok(
    agentQuoteEls.some(
      (el) =>
        el.tag === 'div' &&
        getStringLiteralAttr(getAttr(el.opening, 'role')) === 'group' &&
        getStringLiteralAttr(getAttr(el.opening, 'aria-label')) === 'Dismissal reason' &&
        Boolean(getAttr(el.opening, 'id')),
    ),
    'AgentQuoteEditorModal dismissal reason group must expose an id matching controlsId',
  );

  // SquadListView & SquadSummaryStrip: passes availabilityFilter and uses ToggleButton for all three quick filters
  const squadListEls = collectJsxElements('src/components/squad/SquadListView.tsx');
  assert.ok(
    squadListEls.some(
      (el) => el.tag === 'SquadSummaryStrip' && Boolean(getAttr(el.opening, 'availabilityFilter')),
    ),
    'SquadListView must pass availabilityFilter to SquadSummaryStrip',
  );

  const summaryStripEls = collectJsxElements('src/components/squad/SquadSummaryStrip.tsx');
  const toggleButtons = summaryStripEls.filter(
    (el) => el.tag === 'ToggleButton' && Boolean(getAttr(el.opening, 'pressed')),
  );
  assert.equal(
    toggleButtons.length,
    3,
    'SquadSummaryStrip must render 3 ToggleButton quick filters with pressed state',
  );
  assert.equal(
    summaryStripEls.filter((el) => el.tag === 'button').length,
    0,
    'SquadSummaryStrip must not leave raw <button> elements for quick-filter toggles',
  );
});
