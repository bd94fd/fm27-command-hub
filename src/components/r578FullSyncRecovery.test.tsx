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
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import { computeCompetitiveSummary } from '../utils/competitiveSummary';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import { analyzePlayerCard } from '../utils/playerCardAnalysis';
import type { ClubGovernanceState } from '../types/fmSave';
import { OverviewTab } from './player-detail/OverviewTab';
import { ContractTab } from './player-detail/ContractTab';
import { SquadStatsNotice } from './squad/SquadStatsNotice';
import { ClubBaselineStrip } from './shell/ClubBaselineStrip';
import { MobileClubHome } from './shell/MobileClubHome';
import { HubFinancesPanel } from './analyst/HubFinancesPanel';
import { MatchPrepCard } from './MatchPrepCard';
import { ShortlistView } from './recruitment/ShortlistView';
import { ContractHorizonView } from './recruitment/ContractHorizonView';
import { HireTargetsPanel } from './staff/HireTargetsPanel';
import { JobMarketPanel } from './staff/JobMarketPanel';
import { PlayerDetailModal } from './PlayerDetailModal';
import { AnalystComposer } from './analyst/AnalystComposer';
import { resolveComposerSyncStatus } from './AutoSyncWorkspace';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import type { ShortlistAuditSummary } from '../utils/shortlistAdviceEngine';
import { buildClubGovernanceState } from '../utils/clubGovernanceAndTactics';
import {
  evaluateSquadPlayerCard,
  type CardIntelligenceSummary,
} from '../utils/cardIntelligenceEngine';
import { buildLiveTacticalAnalystContext } from '../utils/tacticalAnalystContext';
import { buildOfflineTacticalBriefing } from '../utils/offlineBriefingEngine';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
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

    const scoutRunFullSyncBtn = within(screen.getByTestId('opponent-scout-fallback')).getByRole(
      'button',
      { name: 'Run Full Sync' },
    );
    fireEvent.click(scoutRunFullSyncBtn);
    assert.equal(fullSyncCalls, 1);
    assert.equal(genericImportCalls, 0);

    const xiRunFullSyncBtn = within(screen.getByTestId('xi-readiness-fast-sync')).getByRole(
      'button',
      { name: 'Run Full Sync' },
    );
    fireEvent.click(xiRunFullSyncBtn);
    assert.equal(fullSyncCalls, 2);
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
      syncStatusLabel: 'Fast Sync Active · Server Upload Ready',
      syncStatusWarning: true,
      fullSyncRecoveryNonce: 0,
      fullSyncHighlighted: false,
    };

    const { container, rerender } = render(<AnalystComposer {...baseProps} />);
    const syncOptionsDrawer = container.querySelector('#analyst-composer-sync-options');
    assert.ok(syncOptionsDrawer);
    assert.match(syncOptionsDrawer.className, /\bhidden\b/);
    assert.ok(screen.getByText('Fast Sync Active · Server Upload Ready'));
    assert.ok(
      screen.getByText(/The file is uploaded, decoded on the server and deleted afterwards/i),
    );

    // Full Sync recovery increments nonce, disables fastSync, expands drawer, and highlights status
    rerender(
      <AnalystComposer
        {...baseProps}
        fastSync={false}
        syncStatusLabel="Full Sync Ready · Server Upload Ready"
        syncStatusWarning={false}
        fullSyncRecoveryNonce={1}
        fullSyncHighlighted={true}
      />,
    );
    assert.doesNotMatch(syncOptionsDrawer.className, /\bhidden\b/);
    const statusEl = screen.getByText('Full Sync Ready · Server Upload Ready');
    assert.match(statusEl.className, /text-emerald-400/);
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
      label: 'Full Sync Ready · Server Upload Ready',
      warning: false,
      highlighted: true,
    });

    const standardStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: null,
      decodeTarget: 'server',
      isDeviceOnline: true,
      serverDecodeAvailable: true,
      fastSync: false,
      fullSyncHighlighted: false,
    });
    assert.deepEqual(standardStatus, {
      label: 'Server Upload Ready',
      warning: false,
      highlighted: false,
    });

    const offlineServerStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: null,
      decodeTarget: 'server',
      isDeviceOnline: false,
      serverDecodeAvailable: false,
      fastSync: false,
      fullSyncHighlighted: false,
    });
    assert.deepEqual(offlineServerStatus, {
      label: 'Server Decoder Offline',
      warning: true,
      highlighted: false,
    });

    const unavailableServerStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: null,
      decodeTarget: 'server',
      isDeviceOnline: true,
      serverDecodeAvailable: false,
      fastSync: false,
      fullSyncHighlighted: false,
    });
    assert.deepEqual(unavailableServerStatus, {
      label: 'Server Decoder Unavailable',
      warning: true,
      highlighted: false,
    });

    const fastOfflineServerStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: null,
      decodeTarget: 'server',
      isDeviceOnline: false,
      serverDecodeAvailable: null,
      fastSync: true,
      fullSyncHighlighted: false,
    });
    assert.deepEqual(fastOfflineServerStatus, {
      label: 'Fast Sync Active · Server Decoder Offline',
      warning: true,
      highlighted: false,
    });

    const probingServerStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: null,
      decodeTarget: 'server',
      isDeviceOnline: true,
      serverDecodeAvailable: null,
      fastSync: false,
      fullSyncHighlighted: false,
    });
    assert.deepEqual(probingServerStatus, {
      label: 'Checking server decoder…',
      warning: false,
      highlighted: false,
    });

    const fastProbingServerStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: null,
      decodeTarget: 'server',
      isDeviceOnline: true,
      serverDecodeAvailable: null,
      fastSync: true,
      fullSyncHighlighted: false,
    });
    assert.deepEqual(fastProbingServerStatus, {
      label: 'Fast Sync Active · Checking server decoder…',
      warning: true,
      highlighted: false,
    });

    const missingOneDetailStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: {
        valid: false,
        checkedAt: '2026-12-25T00:00:00Z',
        missingFields: ['clubStanding'],
        missingLabels: ['Club Standing'],
        fields: {} as never,
        warningTitle: 'Incomplete Save Data — Re-import Advised',
        warningMessage: 'Some club details were missing from your save (Club Standing).',
        needsReimport: true,
      },
      decodeTarget: 'local',
      isDeviceOnline: true,
      serverDecodeAvailable: true,
      fastSync: false,
      fullSyncHighlighted: false,
    });
    assert.deepEqual(missingOneDetailStatus, {
      label: 'Save incomplete: 1 club detail missing — re-import advised',
      warning: true,
      highlighted: false,
    });
    assert.doesNotMatch(missingOneDetailStatus.label, /core field\(s\) missing|Pre-flight check/i);

    const missingTwoDetailsStatus = resolveComposerSyncStatus({
      isFmImportInProgress: false,
      activePreFlightValidation: {
        valid: false,
        checkedAt: '2026-12-25T00:00:00Z',
        missingFields: ['clubStanding', 'nextOpponent'],
        missingLabels: ['Club Standing', 'Next Opponent'],
        fields: {} as never,
        warningTitle: 'Incomplete Save Data — Re-import Advised',
        warningMessage:
          'Some club details were missing from your save (Club Standing, Next Opponent).',
        needsReimport: true,
      },
      decodeTarget: 'local',
      isDeviceOnline: true,
      serverDecodeAvailable: true,
      fastSync: false,
      fullSyncHighlighted: false,
    });
    assert.deepEqual(missingTwoDetailsStatus, {
      label: 'Save incomplete: 2 club details missing — re-import advised',
      warning: true,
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
      {
        event: 'full_sync_cta_clicked',
        properties: { app_version: '1.0.0', source: 'finances_panel' },
      },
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
      {
        event: 'full_sync_cta_clicked',
        properties: { app_version: '1.0.0', source: 'mobile_club_home' },
      },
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
      {
        event: 'full_sync_cta_clicked',
        properties: { app_version: '1.0.0', source: 'baseline_strip' },
      },
    ]);
  });

  test('R639: HireTargetsPanel and JobMarketPanel invoke onRequestFullSync over onRequestImport and avoid Stage 3 jargon', () => {
    let fullSyncCalls = 0;
    let importCalls = 0;

    const { rerender } = render(
      <HireTargetsPanel
        candidates={[]}
        isFastSync={true}
        onSelectStaff={() => {}}
        onRequestImport={() => {
          importCalls += 1;
        }}
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );

    const hireBody = harness.document.body.textContent ?? '';
    assert.doesNotMatch(hireBody, /bounded Stage 3 staff market scan/i);
    assert.match(hireBody, /free-agent and expiring staff listings/i);
    fireEvent.click(screen.getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 1);
    assert.equal(importCalls, 0);

    rerender(
      <JobMarketPanel
        jobVacancies={[]}
        currentClub={{
          clubName: 'KVV Zelzate',
          reputation: 4500,
          balance: 100_000,
          transferBudget: 50_000,
          wageBudgetWeekly: 12_000,
          leaguePosition: 4,
        }}
        isFastSync={true}
        onRequestImport={() => {
          importCalls += 1;
        }}
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 2);
    assert.equal(importCalls, 0);
  });

  test('R639: PlayerDetailModal closes before invoking onRequestFullSync from ContractTab', async () => {
    const events: string[] = [];
    const squad = makeComponentSquad().map((p) => ({
      ...p,
      minutes: 0,
      apps: '0',
      goals: 0,
      assists: 0,
      rating: null,
    }));
    const player = squad[0];

    render(
      <CompareTrayProvider>
        <PlayerDetailModal
          player={player}
          squadPlayers={squad}
          isFastSync={true}
          playedMatchesCount={10}
          shortlists={[]}
          onClose={() => {
            events.push('close');
          }}
          onAddRecruitment={() => {}}
          onAddToShortlist={() => {}}
          onRequestFullSync={() => {
            events.push('full_sync');
          }}
        />
      </CompareTrayProvider>,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Stats & Contract/i }));
    const runBtn = await screen.findByRole('button', { name: 'Run Full Sync' });
    fireEvent.click(runBtn);
    assert.deepEqual(events, ['close', 'full_sync']);
  });

  test('R639: ContractHorizonView displays unavailable label instead of 0m (0 apps) on Fast Sync', () => {
    const squad = makeComponentSquad();
    const fastSyncPlayer = { ...squad[0], minutes: 0, apps: '' };
    const horizonItem = {
      player: fastSyncPlayer,
      squadTier: 'senior' as const,
      primaryBucketCode: 'ST' as const,
      abilityReadinessTier: 'starter_level' as const,
      abilityReadinessLabel: 'Starter',
      clubWidePositionRank: 1,
      verdict: 'Hold' as const,
      priority: 'Medium' as const,
      monthsLeft: 15,
      annualWage: 120000,
      tags: [],
      headline: 'Monitor contract',
      rationale: 'Expires in 15 months',
      recommendedMove: 'Review contract next window',
    };
    const summary = {
      critical6m: [],
      warning12m: [],
      watch18m: [horizonItem],
      secure18mPlus: [],
      wageAtRisk12m: 0,
      keyAssetsAtRisk: [],
      projectedWageFreed: 0,
      activeList: [horizonItem],
    };

    const { rerender } = render(
      <ContractHorizonView
        contractHorizonSummary={summary}
        contractHorizonTier="ALL"
        setContractHorizonTier={() => {}}
        onSelectPlayer={() => {}}
        fastSync={true}
      />,
    );

    assert.ok(screen.getByText('Unavailable (Fast Sync)'));
    assert.equal(screen.queryByText('0m (0 apps)'), null);

    rerender(
      <ContractHorizonView
        contractHorizonSummary={summary}
        contractHorizonTier="ALL"
        setContractHorizonTier={() => {}}
        onSelectPlayer={() => {}}
        fastSync={false}
      />,
    );
    assert.ok(screen.getByText('0m (0 apps)'));
  });

  test('R639: cardIntelligenceEngine, tacticalAnalystContext, and offlineBriefingEngine emit zero false promise breaches on Fast Sync', () => {
    const squad = makeComponentSquad().map((p, idx) => ({
      ...p,
      minutes: 0,
      apps: '0',
      contractDetails:
        idx === 0
          ? {
              releaseClauses: [],
              optionalExtensionYears: 0,
              bonuses: {},
              loanWageContributionPct: null,
              ...p.contractDetails,
              promisedPlayingTime: 'Star Player',
            }
          : p.contractDetails,
    }));
    const tenMatches = Array.from({ length: 10 }, (_, idx) => ({
      dateIso: `2027-09-${String(idx + 1).padStart(2, '0')}`,
      dateDmy: `${String(idx + 1).padStart(2, '0')}/09/2027`,
      competition: 'Challenger Pro League',
      opponent: `Club ${idx + 1}`,
      score: '2-1',
    }));
    const decoded = {
      fastSync: true,
      meta: { clubName: 'KVV Zelzate', gameDateDmy: '15/11/2027', fastSync: true },
      leagueStanding: { played: 10, position: 4, totalTeams: 16 },
      playedMatches: tenMatches,
    } as unknown as DecodedFmSavePayload;

    const gov = buildClubGovernanceState(decoded, squad);
    assert.equal(gov.seasonStatsAvailable, false);
    assert.equal(gov.playerPromiseAudits[0]?.status, 'unverified');

    const intel = evaluateSquadPlayerCard(squad[0], squad, { governance: gov, isFastSync: true });
    assert.equal(intel.promiseTag, null);
    assert.equal(intel.promiseAlignment?.status, 'unverified');
    assert.equal(intel.promiseAlignment?.tone, 'neutral');
    assert.doesNotMatch(intel.promiseAlignment?.label ?? '', /currently aligned with minutes/i);
    assert.doesNotMatch(intel.primaryRisk, /High morale\/promise risk/i);

    const hydrated = {
      fastSync: true,
      decodedPayload: decoded,
      governance: gov,
      updatedSquad: squad,
      updatedMatches: [],
      saveDateLabel: '15/11/2027',
    } as unknown as HydratedSaveState;

    const analystCtxText = buildLiveTacticalAnalystContext({
      clubName: 'KVV Zelzate',
      managerName: 'Boss',
      saveDate: '15/11/2027',
      nextFixture: 'vs Lommel (H)',
      leagueStandingSub: '4th · 10 GP',
      wageSpend: '£12K/wk',
      balance: '£200K',
      players: squad,
      staff: [],
      matches: [],
      recruitmentCases: [],
      trackedTargets: [],
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      hydratedFmSave: hydrated,
      userQuery: 'audit squad morale and playing-time promises',
    });
    assert.match(analystCtxText, /Season minutes were skipped by Fast Sync/i);
    assert.doesNotMatch(analystCtxText, /At Risk\/Breached/i);

    const briefing = buildOfflineTacticalBriefing({
      userQuery: 'audit squad morale and playing-time promises',
      clubName: 'KVV Zelzate',
      saveDate: '15/11/2027',
      nextFixture: 'vs Lommel (H)',
      leagueStandingSub: '4th · 10 GP',
      wageSpend: '£12K/wk',
      balance: '£200K',
      players: squad,
      matches: [],
      hydratedFmSave: hydrated,
      liveGovernance: gov,
    });
    assert.match(briefing.analysisMarkdown, /Season minutes were skipped by Fast Sync/i);
    assert.doesNotMatch(briefing.analysisMarkdown, /Priority Promise Risks/i);
  });

  test('R694: OverviewTab renders explicit promise alignment status with semantic tones across Fast Sync, pre-season, healthy, at-risk, breached, and fallback states', () => {
    const player = makeComponentPlayer({ id: 'p-1', uid: 101, name: 'Sam Peeters' });
    const analysis = analyzePlayerCard(player, [player], null, undefined, '14/03/2027');
    const makeGov = (
      status: ClubGovernanceState['playerPromiseAudits'][number]['status'],
      note: string,
      seasonStatsAvailable = true,
    ): ClubGovernanceState =>
      ({
        seasonStatsAvailable,
        playerPromiseAudits: [
          {
            playerId: 'p-1',
            playerUid: 101,
            playerName: 'Sam Peeters',
            position: 'MC',
            promisedPlayingTime: 'Star Player',
            expectedMinMinutesSharePct: 60,
            actualMinutesSharePct: status === 'breached' ? 15 : 65,
            minutesPlayed: status === 'unverified' || status === 'preseason' ? 0 : 1200,
            status,
            note,
          },
        ],
      }) as unknown as ClubGovernanceState;

    const fastSyncIntel = evaluateSquadPlayerCard(player, [player], {
      governance: makeGov(
        'unverified',
        'Fast Sync skips season minutes — run Full Sync to audit playing-time promises.',
        false,
      ),
      isFastSync: true,
    });
    const { rerender } = render(
      <OverviewTab
        player={player}
        analysis={analysis}
        cardIntel={fastSyncIntel}
        shortlistUpgrades={[]}
        isFastSync={true}
        onClose={() => {}}
      />,
    );
    const fastSyncLine = screen.getByText(/Fast Sync skips season minutes/i);
    assert.match(fastSyncLine.className, /text-slate-400/);
    assert.doesNotMatch(fastSyncLine.className, /text-amber-300/);
    assert.equal(screen.queryByText(/Playing-time promise currently aligned with minutes/i), null);

    const preseasonIntel = evaluateSquadPlayerCard(player, [player], {
      governance: makeGov(
        'preseason',
        'Pre-season. Tracked promise awaits competitive matches',
        true,
      ),
    });
    rerender(
      <OverviewTab
        player={player}
        analysis={analysis}
        cardIntel={preseasonIntel}
        shortlistUpgrades={[]}
        onClose={() => {}}
      />,
    );
    const preseasonLine = screen.getByText(/Pre-season\. Tracked promise awaits/i);
    assert.match(preseasonLine.className, /text-sky-300/);
    assert.equal(screen.queryByText(/Playing-time promise currently aligned with minutes/i), null);

    const onTrackIntel = evaluateSquadPlayerCard(player, [player], {
      governance: makeGov('on_track', 'Playing-time promise currently aligned with minutes', true),
    });
    rerender(
      <OverviewTab
        player={player}
        analysis={analysis}
        cardIntel={onTrackIntel}
        shortlistUpgrades={[]}
        onClose={() => {}}
      />,
    );
    const onTrackLine = screen.getByText(/Playing-time promise currently aligned with minutes/i);
    assert.match(onTrackLine.className, /text-emerald-300/);
    assert.doesNotMatch(onTrackLine.className, /text-amber-300/);

    const atRiskIntel = evaluateSquadPlayerCard(player, [player], {
      governance: makeGov('at_risk', 'Minutes lagging', true),
    });
    rerender(
      <OverviewTab
        player={player}
        analysis={analysis}
        cardIntel={atRiskIntel}
        shortlistUpgrades={[]}
        onClose={() => {}}
      />,
    );
    assert.match(screen.getByText('Monitor: Star Player').className, /text-amber-300/);

    const breachedIntel = evaluateSquadPlayerCard(player, [player], {
      governance: makeGov('breached', 'Promise breached', true),
    });
    rerender(
      <OverviewTab
        player={player}
        analysis={analysis}
        cardIntel={breachedIntel}
        shortlistUpgrades={[]}
        onClose={() => {}}
      />,
    );
    assert.match(screen.getByText('Promise Risk: Star Player').className, /text-rose-300/);

    const legacyIntel: CardIntelligenceSummary = {
      ...onTrackIntel,
      promiseTag: null,
      promiseAlignment: undefined,
    };
    rerender(
      <OverviewTab
        player={player}
        analysis={analysis}
        cardIntel={legacyIntel}
        shortlistUpgrades={[]}
        isFastSync={true}
        onClose={() => {}}
      />,
    );
    assert.match(
      screen.getByText(/Season minutes skipped by Fast Sync/i).className,
      /text-slate-400/,
    );

    rerender(
      <OverviewTab
        player={player}
        analysis={analysis}
        cardIntel={legacyIntel}
        shortlistUpgrades={[]}
        isFastSync={false}
        onClose={() => {}}
      />,
    );
    assert.match(
      screen.getByText(/No active playing-time promise tracked/i).className,
      /text-slate-400/,
    );
  });

  test('R713: emits full_sync_cta_clicked with distinct source across all six newly instrumented upgrade surfaces', async () => {
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r713_full_sync_cta_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    let fullSyncCalls = 0;
    let importFallbackCalls = 0;

    // 1. MatchPrepCard (match_prep) — also verifies onRequestImport fallback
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

    const matchPrep = render(
      <MatchPrepCard
        players={makeComponentSquad()}
        hydratedFmSave={fastSyncHydrated}
        clubName="KVV Zelzate"
        onRequestImport={() => {
          importFallbackCalls += 1;
        }}
      />,
    );
    fireEvent.click(
      within(screen.getByTestId('opponent-scout-fallback')).getByRole('button', {
        name: 'Run Full Sync',
      }),
    );
    assert.equal(importFallbackCalls, 1);
    matchPrep.unmount();

    // 2. ShortlistView Market Scan (market_scan)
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
    const shortlist = render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={emptyAudit}
          trackedTargets={[]}
          players={makeComponentSquad()}
          clubName="KVV Zelzate"
          fastSync={true}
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
    fireEvent.click(screen.getByRole('button', { name: /Expiring/i }));
    fireEvent.click(screen.getByRole('button', { name: /Import Save with Full Sync/i }));
    assert.equal(fullSyncCalls, 1);
    shortlist.unmount();

    // 3. HireTargetsPanel (staff_hire_targets)
    const hireTargets = render(
      <HireTargetsPanel
        candidates={[]}
        isFastSync={true}
        onSelectStaff={() => {}}
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 2);
    hireTargets.unmount();

    // 4. JobMarketPanel (career_job_market)
    const jobMarket = render(
      <JobMarketPanel
        jobVacancies={[]}
        currentClub={{
          clubName: 'KVV Zelzate',
          reputation: 4500,
          balance: 100_000,
          transferBudget: 50_000,
          wageBudgetWeekly: 12_000,
          leaguePosition: 4,
        }}
        isFastSync={true}
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 3);
    jobMarket.unmount();

    // 5. SquadStatsNotice (squad_stats_notice)
    const statsNotice = render(
      <SquadStatsNotice
        showStatsNotice={true}
        statsNoticeMode="fast_sync"
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(fullSyncCalls, 4);
    statsNotice.unmount();

    // 6. ContractTab — both fast_sync_missing and stats_unavailable banners (player_contract_tab)
    const zeroStatPlayer = {
      ...makeComponentPlayer({ id: 'p-contract-cta', name: 'Contract Player', position: 'MC' }),
      minutes: 0,
      apps: '0',
      goals: 0,
      assists: 0,
      rating: null,
    };
    const fastSyncAnalysis = analyzePlayerCard(zeroStatPlayer, [zeroStatPlayer], null, {
      isFastSync: true,
      playedMatchesCount: 10,
    });
    const unavailableAnalysis = analyzePlayerCard(zeroStatPlayer, [zeroStatPlayer], null, {
      isFastSync: false,
      playedMatchesCount: 10,
    });
    const contractFast = render(
      <ContractTab
        player={zeroStatPlayer}
        analysis={fastSyncAnalysis}
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(fullSyncCalls, 5);
    contractFast.unmount();

    const contractUnavailable = render(
      <ContractTab
        player={zeroStatPlayer}
        analysis={unavailableAnalysis}
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
    assert.equal(fullSyncCalls, 6);
    contractUnavailable.unmount();

    assert.deepEqual(
      posthogCalls.filter((call) => call.event === 'full_sync_cta_clicked'),
      [
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'match_prep' },
        },
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'market_scan' },
        },
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'staff_hire_targets' },
        },
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'career_job_market' },
        },
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'squad_stats_notice' },
        },
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'player_contract_tab' },
        },
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'player_contract_tab' },
        },
      ],
    );
  });
});
