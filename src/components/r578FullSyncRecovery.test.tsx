/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentSquad } from '../test/componentFixtures';
import { computeCompetitiveSummary } from '../utils/competitiveSummary';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import { ClubBaselineStrip } from './shell/ClubBaselineStrip';
import { MobileClubHome } from './shell/MobileClubHome';
import { HubFinancesPanel } from './analyst/HubFinancesPanel';
import { MatchPrepCard } from './MatchPrepCard';
import { ShortlistView } from './recruitment/ShortlistView';
import { AnalystComposer } from './analyst/AnalystComposer';
import { resolveComposerSyncStatus } from './AutoSyncWorkspace';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import type { ShortlistAuditSummary } from '../utils/shortlistAdviceEngine';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';

describe('R578 Full Sync recovery flow and partial-mode status', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('ClubBaselineStrip shows partial-coverage badge and Upgrade to Full Sync action for Fast Sync and Squad View saves, and stays clean for Full Sync', () => {
    let upgradeClicks = 0;
    const baseProps = {
      activeTab: 'squad' as const,
      hasSave: true,
      clubName: 'KVV Zelzate',
      saveDate: '14/03/2027',
      nextFixture: 'vs Lommel (H)',
      wageSpend: '£12K/wk',
      summary: computeCompetitiveSummary([]),
      leagueStandingSub: '4th · Challenger Pro League',
      hasManualMatches: false,
      onRequestFullSync: () => {
        upgradeClicks += 1;
      },
    };

    const fastSyncHydrated = {
      fastSync: true,
      decodedPayload: {
        fastSync: true,
        meta: { clubName: 'KVV Zelzate', fastSync: true },
      },
    } as unknown as HydratedSaveState;

    const { rerender } = render(
      <ClubBaselineStrip {...baseProps} hydrated={fastSyncHydrated} importCoverage="full_save" />,
    );

    assert.ok(screen.getByText('Fast Sync · Partial'));
    const upgradeBtn = screen.getByRole('button', { name: 'Upgrade to Full Sync' });
    fireEvent.click(upgradeBtn);
    assert.equal(upgradeClicks, 1);

    // Squad View partial coverage
    rerender(<ClubBaselineStrip {...baseProps} hydrated={null} importCoverage="squad_view" />);
    assert.ok(screen.getByText('Squad View · Partial'));
    assert.ok(screen.getByRole('button', { name: 'Upgrade to Full Sync' }));

    // Full Sync save omits partial badge and upgrade button
    const fullSyncHydrated = {
      fastSync: false,
      decodedPayload: {
        fastSync: false,
        meta: { clubName: 'KVV Zelzate', fastSync: false },
      },
    } as unknown as HydratedSaveState;
    rerender(
      <ClubBaselineStrip {...baseProps} hydrated={fullSyncHydrated} importCoverage="full_save" />,
    );
    assert.equal(screen.queryByText(/Partial/), null);
    assert.equal(screen.queryByRole('button', { name: 'Upgrade to Full Sync' }), null);
  });

  test('MatchPrepCard Run Full Sync button invokes explicit onRequestFullSync instead of generic onRequestImport', () => {
    let fullSyncCalls = 0;
    let genericImportCalls = 0;
    const fastSyncHydrated = {
      fastSync: true,
      decodedPayload: {
        fastSync: true,
        meta: { clubName: 'KVV Zelzate', fastSync: true },
        upcomingFixtures: [
          {
            date: '21/03/2027',
            opponent: 'Lommel SK',
            home: true,
            competition: 'League',
          },
        ],
      },
    } as unknown as HydratedSaveState;

    render(
      <MatchPrepCard
        players={makeComponentSquad()}
        hydratedFmSave={fastSyncHydrated}
        clubName="KVV Zelzate"
        onRequestImport={() => {
          genericImportCalls += 1;
        }}
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );

    const runFullSyncBtn = screen.getByRole('button', { name: 'Run Full Sync' });
    fireEvent.click(runFullSyncBtn);
    assert.equal(fullSyncCalls, 1);
    assert.equal(genericImportCalls, 0);
  });

  test('ShortlistView Import Save with Full Sync button invokes explicit onRequestFullSync', () => {
    let fullSyncCalls = 0;
    let genericImportCalls = 0;
    const emptyAudit: ShortlistAuditSummary = {
      items: [],
      directUpgrades: [],
      gapFillersNow: [],
      cheaperBackups: [],
      futureSuccessors: [],
      budgetBlocked: [],
      belowLevel: [],
      actionableCount: 0,
      bySquadPlayerId: {},
      byBucketCode: {
        GK: [],
        RB: [],
        CB: [],
        LB: [],
        DM: [],
        CM: [],
        AM: [],
        W: [],
        ST: [],
      },
      loanViableTargets: [],
    };

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={emptyAudit}
          trackedTargets={[]}
          players={makeComponentSquad()}
          clubName="KVV Zelzate"
          fastSync={true}
          onRequestImport={() => {
            genericImportCalls += 1;
          }}
          onRequestFullSync={() => {
            fullSyncCalls += 1;
          }}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    const expiringTab = screen.getByRole('button', { name: /Expiring/i });
    fireEvent.click(expiringTab);

    const fullSyncBtn = screen.getByRole('button', { name: /Import Save with Full Sync/i });
    fireEvent.click(fullSyncBtn);
    assert.equal(fullSyncCalls, 1);
    assert.equal(genericImportCalls, 0);
  });

  test('AnalystComposer shows Fast Sync status when collapsed and expands sync options on Full Sync recovery', () => {
    const baseProps = {
      onSubmit: () => {},
      isSending: false,
      isDecoding: false,
      hasLoadedSave: true,
      decodeTarget: 'server' as const,
      onDecodeTargetChange: () => {},
      fastSync: true,
      onFastSyncToggle: () => {},
      onFilesSelected: () => {},
      onPasteButtonClick: () => {},
      onTextareaPaste: () => {},
      syncStatusLabel: 'Fast Sync Active · Server Sync Ready',
      syncStatusWarning: true,
      fullSyncRecoveryNonce: 0,
      fullSyncHighlighted: false,
    };

    const { container, rerender } = render(<AnalystComposer {...baseProps} />);
    const syncOptionsDrawer = container.querySelector('#analyst-composer-sync-options');
    assert.ok(syncOptionsDrawer);
    assert.match(syncOptionsDrawer.className, /\bhidden\b/);
    assert.ok(screen.getByText('Fast Sync Active · Server Sync Ready'));

    // Full Sync recovery increments nonce, disables fastSync, expands drawer, and highlights status
    rerender(
      <AnalystComposer
        {...baseProps}
        fastSync={false}
        syncStatusLabel="Full Sync Ready · Server Sync Ready"
        syncStatusWarning={false}
        fullSyncRecoveryNonce={1}
        fullSyncHighlighted={true}
      />,
    );
    assert.doesNotMatch(syncOptionsDrawer.className, /\bhidden\b/);
    const statusEl = screen.getByText('Full Sync Ready · Server Sync Ready');
    assert.match(statusEl.className, /text-emerald-700/);
  });

  test('resolveComposerSyncStatus surfaces Fast Sync Active when enabled and Full Sync Ready after recovery', () => {
    const fastStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: null,
      decodeTarget: 'local',
      serverDecodeAvailable: false,
      fastSync: true,
      fullSyncHighlighted: false,
    });
    assert.deepEqual(fastStatus, {
      label: 'Fast Sync Active · On-device Sync Selected',
      warning: true,
      highlighted: false,
    });

    const recoveryStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: null,
      decodeTarget: 'server',
      serverDecodeAvailable: true,
      fastSync: false,
      fullSyncHighlighted: true,
    });
    assert.deepEqual(recoveryStatus, {
      label: 'Full Sync Ready · Server Sync Ready',
      warning: false,
      highlighted: true,
    });

    const standardStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: null,
      decodeTarget: 'server',
      serverDecodeAvailable: true,
      fastSync: false,
      fullSyncHighlighted: false,
    });
    assert.deepEqual(standardStatus, {
      label: 'Server Sync Ready',
      warning: false,
      highlighted: false,
    });
  });

  test('R633: HubFinancesPanel renders inline Run Full Sync button in empty state, emits telemetry, and omits it when finances exist or prop is omitted', async () => {
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r633_finances_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    let fullSyncClicks = 0;
    const emptySquad = makeComponentSquad().map((player) => ({ ...player, wage: '--' }));
    const fastSyncEmptyFinances = {
      fastSync: true,
      decodedPayload: {
        fastSync: true,
        meta: { clubName: 'KVV Zelzate', fastSync: true },
        finances: {
          balance: null,
          wagePayrollWeekly: null,
          wageBudgetWeekly: null,
          transferBudgetRemaining: null,
          scoutingBudget: null,
        },
        monthlyFinances: [],
        sponsorships: [],
      },
      balanceLabel: '--',
      wageComplianceLabel: '--',
    } as unknown as HydratedSaveState;

    const { rerender } = render(
      <HubFinancesPanel
        hydratedSave={fastSyncEmptyFinances}
        players={emptySquad}
        onRequestFullSync={() => {
          fullSyncClicks += 1;
        }}
      />,
    );

    const runBtn = screen.getByRole('button', { name: 'Run Full Sync' });
    fireEvent.click(runBtn);
    assert.equal(fullSyncClicks, 1);
    assert.deepEqual(posthogCalls, [
      { event: 'full_sync_cta_clicked', properties: { source: 'finances_panel' } },
    ]);

    // Without onRequestFullSync, no recovery button is rendered
    rerender(<HubFinancesPanel hydratedSave={fastSyncEmptyFinances} players={emptySquad} />);
    assert.equal(screen.queryByRole('button', { name: 'Run Full Sync' }), null);

    // With decoded finances, no recovery button is rendered
    const decodedFinancesSave = {
      fastSync: false,
      decodedPayload: {
        fastSync: false,
        meta: { clubName: 'KVV Zelzate', fastSync: false },
        finances: {
          balance: 1_500_000,
          wagePayrollWeekly: 12_000,
          wageBudgetWeekly: 15_000,
          transferBudgetRemaining: 250_000,
          scoutingBudget: 50_000,
        },
        monthlyFinances: [],
        sponsorships: [],
      },
      balanceLabel: '£1.5M',
      wageComplianceLabel: '£12K / £15K/wk',
    } as unknown as HydratedSaveState;
    rerender(
      <HubFinancesPanel
        hydratedSave={decodedFinancesSave}
        players={emptySquad}
        onRequestFullSync={() => {
          fullSyncClicks += 1;
        }}
      />,
    );
    assert.equal(screen.queryByRole('button', { name: 'Run Full Sync' }), null);
  });

  test('R633: MobileClubHome shows partial-sync pill and 44px Upgrade to Full Sync button for Fast Sync / Squad View, omits them for Full Sync and Demo Mode, and emits telemetry', async () => {
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r633_mobile_home_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    let fullSyncClicks = 0;
    const baseMobileProps = {
      clubName: 'KVV Zelzate',
      saveDate: '14/03/2027',
      hasSave: true,
      isDemoMode: false,
      players: makeComponentSquad(),
      matches: [],
      staff: [],
      leagueRecordLabel: '4th',
      leagueStandingSub: '42 pts',
      nextFixture: 'vs Lommel (H)',
      balance: '--',
      wageSpend: '£12K/wk',
      activeShape: '4-3-3 DM Wide',
      onOpenSection: () => {},
      onSelectPlayer: () => {},
      onAskAnalystPrompt: () => {},
      onQuickSync: () => {},
      onRequestFullSync: () => {
        fullSyncClicks += 1;
      },
      onOpenKnowledgeBase: () => {},
      onOpenShare: () => {},
    };

    const fastSyncHydrated = {
      fastSync: true,
      decodedPayload: { fastSync: true, meta: { clubName: 'KVV Zelzate', fastSync: true } },
    } as unknown as HydratedSaveState;

    const { rerender } = render(
      <MobileClubHome
        {...baseMobileProps}
        hydrated={fastSyncHydrated}
        importCoverage="full_save"
      />,
    );

    assert.ok(screen.getByText('Fast Sync · Partial'));
    const mobileUpgradeBtn = screen.getByRole('button', { name: 'Upgrade to Full Sync' });
    assert.match(mobileUpgradeBtn.className, /min-h-\[44px\]/);
    fireEvent.click(mobileUpgradeBtn);
    assert.equal(fullSyncClicks, 1);
    assert.deepEqual(posthogCalls, [
      { event: 'full_sync_cta_clicked', properties: { source: 'mobile_club_home' } },
    ]);

    // Squad View partial coverage
    rerender(<MobileClubHome {...baseMobileProps} hydrated={null} importCoverage="squad_view" />);
    assert.ok(screen.getByText('Squad View · Partial'));
    assert.ok(screen.getByRole('button', { name: 'Upgrade to Full Sync' }));

    // Demo Mode omits partial pill and button even if fastSync/squad_view is set
    rerender(
      <MobileClubHome
        {...baseMobileProps}
        isDemoMode={true}
        hydrated={fastSyncHydrated}
        importCoverage="squad_view"
      />,
    );
    assert.equal(screen.queryByText(/Partial/), null);
    assert.equal(screen.queryByRole('button', { name: 'Upgrade to Full Sync' }), null);

    // Full Sync save omits partial pill and button
    const fullSyncHydrated = {
      fastSync: false,
      decodedPayload: { fastSync: false, meta: { clubName: 'KVV Zelzate', fastSync: false } },
    } as unknown as HydratedSaveState;
    rerender(
      <MobileClubHome
        {...baseMobileProps}
        isDemoMode={false}
        hydrated={fullSyncHydrated}
        importCoverage="full_save"
      />,
    );
    assert.equal(screen.queryByText(/Partial/), null);
    assert.equal(screen.queryByRole('button', { name: 'Upgrade to Full Sync' }), null);
  });

  test('R633: ClubBaselineStrip emits full_sync_cta_clicked with source baseline_strip', async () => {
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r633_baseline_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    const fastSyncHydrated = {
      fastSync: true,
      decodedPayload: { fastSync: true, meta: { clubName: 'KVV Zelzate', fastSync: true } },
    } as unknown as HydratedSaveState;

    render(
      <ClubBaselineStrip
        activeTab="squad"
        hasSave={true}
        clubName="KVV Zelzate"
        hydrated={fastSyncHydrated}
        importCoverage="full_save"
        saveDate="14/03/2027"
        nextFixture="vs Lommel (H)"
        wageSpend="£12K/wk"
        summary={computeCompetitiveSummary([])}
        leagueStandingSub="4th"
        hasManualMatches={false}
        onRequestFullSync={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Full Sync' }));
    assert.deepEqual(posthogCalls, [
      { event: 'full_sync_cta_clicked', properties: { source: 'baseline_strip' } },
    ]);
  });
});
