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
import { MatchPrepCard } from './MatchPrepCard';
import { ShortlistView } from './recruitment/ShortlistView';
import { AnalystComposer } from './analyst/AnalystComposer';
import { resolveComposerSyncStatus } from './AutoSyncWorkspace';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import type { ShortlistAuditSummary } from '../utils/shortlistAdviceEngine';

describe('R578 Full Sync recovery flow and partial-mode status', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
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
});
