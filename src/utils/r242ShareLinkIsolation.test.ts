import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SharedReportView } from '../components/SharedReportView.tsx';
import { buildShareSummary, decodeShareSummary, encodeShareSummary } from './shareSummary.ts';

test('R242 / R383: main.tsx defers usage signals, global error reporting, client telemetry, and GatedSpeedInsights while ?share= is active', () => {
  const mainSource = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8');

  assert.doesNotMatch(mainSource, /from\s+['"]@vercel\/speed-insights\/react['"]/);
  assert.match(mainSource, /const initialShareActive = isShareLinkSession\(\);/);
  assert.match(mainSource, /if\s*\(!initialShareActive\)\s*\{\s*activateHubRuntime\(\);\s*\}/);
  assert.match(mainSource, /\{hubEntered && <GatedSpeedInsights \/>\}/);
  assert.match(mainSource, /function activateHubRuntime\(\): void/);
  assert.match(mainSource, /installUsageSignalLifecycle\(\);/);
  assert.match(mainSource, /scheduleDeferredClientTelemetry\(\);/);

  // installDeferredGlobalErrorReporting, installUsageSignalLifecycle, and scheduleDeferredClientTelemetry
  // must NOT run unconditionally at top-level before checking initialShareActive
  const topLevelBeforeRoot = mainSource.slice(0, mainSource.indexOf('function RootEntry'));
  assert.doesNotMatch(topLevelBeforeRoot, /installUsageSignalLifecycle\(\)/);
  assert.doesNotMatch(topLevelBeforeRoot, /scheduleDeferredClientTelemetry\(\)/);
  assert.doesNotMatch(
    topLevelBeforeRoot.replace(/function installDeferredGlobalErrorReporting\(\): void/, ''),
    /installDeferredGlobalErrorReporting\(\)/,
  );

  // installDeferredGlobalErrorReporting must run inside activateHubRuntime()
  const activateBlock = mainSource.slice(mainSource.indexOf('function activateHubRuntime(): void'));
  assert.match(activateBlock, /installDeferredGlobalErrorReporting\(\);/);
});

test('R242: App.tsx short-circuits ?share= at the root gate before mounting CommandHubApp', () => {
  const appSource = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const overlaysSource = readFileSync(
    new URL('../components/shell/AppOverlays.tsx', import.meta.url),
    'utf8',
  );
  const sharedViewSource = readFileSync(
    new URL('../components/SharedReportView.tsx', import.meta.url),
    'utf8',
  );

  assert.match(appSource, /const SharedReportView = createRetryableLazy\(/);
  assert.match(appSource, /const CommandHubApp = lazy\(/);
  assert.match(appSource, /if\s*\(shareToken\)\s*\{[\s\S]*?<SharedReportView/);
  assert.match(appSource, /<CommandHubApp\b/);
  assert.doesNotMatch(appSource, /shared_view_open/);
  assert.doesNotMatch(overlaysSource, /SharedReportView/);

  // SharedReportView must never statically pull hub persistence or heavy engines
  assert.doesNotMatch(sharedViewSource, /useSavePersistence/);
  assert.doesNotMatch(sharedViewSource, /AutoSyncWorkspace/);
  assert.doesNotMatch(sharedViewSource, /squadViewHelpers/);
});

test('R242: SharedReportView renders standalone <main> with EUR € badge and euro-formatted monetary cards', () => {
  const summary = buildShareSummary({
    clubName: 'Bayer 04 Leverkusen',
    saveDate: '14 Feb 2027',
    players: [
      { name: 'Florian Wirtz', position: 'AMC', rating: 7.84 },
      { name: 'Alejandro Grimaldo', position: 'WBL', rating: 7.62 },
    ],
    staff: Array.from({ length: 19 }, (_, i) => ({ id: i })),
    finances: {
      currencySymbol: '€',
      payroll: { wagePayrollWeekly: 1_420_000, wageBudgetWeekly: 1_650_000 },
      cash: { balanceAmount: 42_800_000, runwayLabel: '18 months' },
    },
    generatedAt: new Date('2026-12-15T10:00:00Z'),
  });
  const token = encodeShareSummary(summary)!;
  const decoded = decodeShareSummary(token);

  const html = renderToStaticMarkup(
    React.createElement(SharedReportView, {
      summary: decoded,
      rawToken: token,
      onOpenOwnHub: () => {},
    }),
  );

  assert.match(html, /^<main\b/);
  assert.doesNotMatch(html, /fixed inset-0/);
  assert.match(html, /Bayer 04 Leverkusen/);
  assert.match(html, /EUR €/);
  assert.match(html, /€1\.42M\/wk/);
  assert.match(html, /€1\.65M\/wk/);
  assert.match(html, /€42\.80M/);
  assert.match(html, /Isolated read-only view/);
  assert.match(html, /Open FM27 Command Hub/);
  assert.doesNotMatch(html, /Older share link without currency metadata/);
});

test('R242: SharedReportView renders USD $ badge and dollar-formatted monetary cards', () => {
  const summary = buildShareSummary({
    clubName: 'LAFC',
    saveDate: '02 Mar 2027',
    players: [{ name: 'Denis Bouanga', position: 'AML', rating: 7.6 }],
    staff: [{ id: 1 }],
    finances: {
      currencySymbol: '$',
      payroll: { wagePayrollWeekly: 250_000, wageBudgetWeekly: 320_000 },
      cash: { balanceAmount: 18_500_000, runwayLabel: '24 months' },
    },
    generatedAt: new Date('2026-12-15T10:00:00Z'),
  });

  const html = renderToStaticMarkup(
    React.createElement(SharedReportView, {
      summary,
      rawToken: encodeShareSummary(summary)!,
      onOpenOwnHub: () => {},
    }),
  );

  assert.match(html, /USD \$/);
  assert.match(html, /\$250\.0K\/wk/);
  assert.match(html, /\$320\.0K\/wk/);
  assert.match(html, /\$18\.50M/);
  assert.doesNotMatch(html, /Older share link without currency metadata/);
});

test('R242: SharedReportView displays £ fallback and currency disclosure for legacy v1 links', () => {
  const legacyToken = Buffer.from(
    JSON.stringify({
      v: 1,
      club: 'Wrexham AFC',
      saveDate: '01 Sep 2026',
      squad: 25,
      staff: 14,
      wageBillPw: 180_000,
      wageBudgetPw: 200_000,
      balance: 6_400_000,
      runway: '14 months',
      top: [],
      created: '2026-09-02',
    }),
    'utf8',
  ).toString('base64url');
  const decoded = decodeShareSummary(legacyToken);

  const html = renderToStaticMarkup(
    React.createElement(SharedReportView, {
      summary: decoded,
      rawToken: legacyToken,
      onOpenOwnHub: () => {},
    }),
  );

  assert.match(html, /^<main\b/);
  assert.match(html, /GBP £/);
  assert.match(html, /£180\.0K\/wk/);
  assert.match(html, /£200\.0K\/wk/);
  assert.match(html, /£6\.40M/);
  assert.match(html, /Older share link without currency metadata/);
});

test('R242: SharedReportView renders standalone invalid-link <main> with focusable heading', () => {
  const html = renderToStaticMarkup(
    React.createElement(SharedReportView, {
      summary: null,
      rawToken: 'truncated_token_value_1234567890',
      onOpenOwnHub: () => {},
    }),
  );

  assert.match(html, /^<main\b/);
  assert.match(html, /<h1[^>]*tabindex="-1"[^>]*>This link is not valid<\/h1>/i);
  assert.match(html, /Open FM27 Command Hub/);
});
