/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { buildProgressionSnapshot, saveProgressionArchive } from '../../utils/progressionDiff';
import { activateAndAssertFocusPreserved } from '../../test/focusPreservation';
import { resetActivationFunnelStateForTests } from '../../utils/activationFunnel';
import {
  RETURN_SIGNAL_STORAGE_KEY,
  resetReturnSignalsStateForTests,
} from '../../utils/returnSignals';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests, takeQueuedUsageSignals } from '../../utils/usageSignals';
import { makeComponentPlayer } from '../../test/componentFixtures';
import { CompareTrayProvider } from '../../context/CompareTrayContext';
import { WorkspaceSessionProvider } from '../../context/WorkspaceSessionContext';
import type { ShortlistRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type {
  ShortlistAuditSummary,
  ShortlistTargetAdvice,
} from '../../utils/shortlistAdviceEngine';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../../utils/feedbackBus';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';
import { ShortlistView, formatShortlistCardMetadata, splitFeeLabel } from './ShortlistView';

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string; primaryPosition: string },
): RecruitmentTarget {
  return {
    age: 23,
    nationality: 'Belgium',
    currentClub: 'Cercle Brugge',
    currentWagePw: 1400,
    transferValue: 300_000,
    demandedWageEur: 1400,
    contractExpiryMonths: 18,
    isFreeAgent: false,
    personality: 'Resolute',
    secondaryPositions: [],
    attributes: {
      passing: 15,
      vision: 15,
      firstTouch: 14,
      decisions: 14,
      stamina: 14,
      tackling: 13,
    },
    ...overrides,
  };
}

function makeAdvice(
  target: RecruitmentTarget,
  overrides: Partial<ShortlistTargetAdvice> = {},
): ShortlistTargetAdvice {
  return {
    target,
    syntheticPlayer: makeComponentPlayer({
      id: String(target.uid),
      uid: target.uid,
      name: target.name,
      position: target.primaryPosition,
      age: target.age,
      nation: target.nationality,
      wagePw: target.currentWagePw ?? 1200,
    }),
    bucketCode: 'CM',
    exactSlot: 'MC',
    tier: 'direct_xi_upgrade',
    tierLabel: 'Direct XI Upgrade',
    badgeTone: 'emerald',
    priorityScore: 88,
    isActionable: true,
    bestIpRole: 'Deep-Lying Playmaker',
    bestOopRole: 'Pressing Central Midfielder',
    ipRoleFitPct: 84,
    oopRoleFitPct: 79,
    dnaFitPct: 82,
    archetypeName: 'Tempo Controller',
    archetypeScore: 83,
    targetIncumbent: null,
    incumbentRoleLabel: 'First-Team Starter',
    comparison: null,
    footballDelta: 4.5,
    budget: {
      passesBudgetGate: true,
      dealRoute: 'cash_fee',
      estimatedFee: 300_000,
      feeLabel: '£300K',
      expectedWagePw: 1400,
      netWeeklyWageDelta: -150,
      budgetSummary: 'Fits within transfer and wage budgets',
      whenViableNote: null,
    },
    character: {
      modifier: 3,
      personalityLabel: 'Resolute',
      positiveSignals: ['Resolute'],
      riskSignals: [],
      traitNotes: [],
      hasSeriousRedFlag: false,
    },
    matchedNeed: null,
    headline: 'Immediate upgrade in central midfield',
    howFitsNow: 'Steps straight into the starting XI.',
    howFitsFuture: 'Prime years ahead.',
    whyUpgradeOrHold: 'Stronger passing and composure.',
    dealStructureAdvice: 'Cash fee within remaining budget.',
    ...overrides,
  };
}

function makeAudit(items: ShortlistTargetAdvice[]): ShortlistAuditSummary {
  const byBucketCode: ShortlistAuditSummary['byBucketCode'] = {
    GK: [],
    RB: [],
    CB: [],
    LB: [],
    DM: [],
    CM: [],
    AM: [],
    W: [],
    ST: [],
  };
  for (const item of items) {
    byBucketCode[item.bucketCode].push(item);
  }
  return {
    items,
    directUpgrades: items.filter((i) => i.tier === 'direct_xi_upgrade'),
    gapFillersNow: items.filter((i) => i.tier === 'fills_gap_now'),
    cheaperBackups: items.filter((i) => i.tier === 'cheaper_squad_upgrade'),
    futureSuccessors: items.filter((i) => i.tier === 'future_succession'),
    budgetBlocked: items.filter((i) => i.tier === 'monitor_budget_blocked'),
    belowLevel: items.filter((i) => i.tier === 'below_squad_level'),
    actionableCount: items.filter((i) => i.isActionable).length,
    bySquadPlayerId: {},
    byBucketCode,
    loanViableTargets: items.filter((i) => i.budget.dealRoute === 'loan_option'),
  };
}

function buildFixtures() {
  const cmTarget = makeTarget({
    uid: 4101,
    name: 'Callum Vance',
    primaryPosition: 'M (C)',
    age: 24,
    nationality: 'England',
    currentClub: 'Exeter City',
    contractExpiryMonths: 14,
  });
  const freeAgentStriker = makeTarget({
    uid: 4102,
    name: 'Matteo Rossi',
    primaryPosition: 'ST (C)',
    age: 21,
    nationality: 'Italy',
    currentClub: '',
    isFreeAgent: true,
    transferValue: 0,
    contractExpiryMonths: 0,
  });
  const loanKeeper = makeTarget({
    uid: 4103,
    name: 'Noah Lindholm',
    primaryPosition: 'GK',
    age: 20,
    nationality: 'Sweden',
    currentClub: 'Malmo FF',
    contractExpiryMonths: 24,
  });

  const cmAdvice = makeAdvice(cmTarget, {
    bucketCode: 'CM',
    exactSlot: 'MC',
    tier: 'direct_xi_upgrade',
    tierLabel: 'Direct XI Upgrade',
    priorityScore: 91,
    footballDelta: 5.2,
    headline: 'Controls midfield tempo',
  });
  const strikerAdvice = makeAdvice(freeAgentStriker, {
    bucketCode: 'ST',
    exactSlot: 'STC',
    tier: 'fills_gap_now',
    tierLabel: 'Fills Gap Now',
    badgeTone: 'sky',
    priorityScore: 84,
    footballDelta: 3.1,
    bestIpRole: 'Channel Forward',
    ipRoleFitPct: 81,
    budget: {
      passesBudgetGate: true,
      dealRoute: 'free_agent',
      estimatedFee: 0,
      feeLabel: 'Free',
      expectedWagePw: 950,
      netWeeklyWageDelta: -300,
      budgetSummary: 'Free transfer within wage cap',
      whenViableNote: null,
    },
    headline: 'Free-agent striker depth',
  });
  const keeperAdvice = makeAdvice(loanKeeper, {
    bucketCode: 'GK',
    exactSlot: 'GK',
    tier: 'future_succession',
    tierLabel: 'Future U23',
    badgeTone: 'amber',
    priorityScore: 76,
    footballDelta: 1.4,
    bestIpRole: 'Ball-Playing Goalkeeper',
    ipRoleFitPct: 78,
    budget: {
      passesBudgetGate: true,
      dealRoute: 'loan_option',
      estimatedFee: 0,
      feeLabel: 'Loan',
      expectedWagePw: 800,
      netWeeklyWageDelta: -400,
      budgetSummary: 'Loan cover available',
      whenViableNote: null,
    },
    headline: 'Loan goalkeeper cover',
  });

  const squadPlayer = makeComponentPlayer({
    id: 'sq-410',
    uid: 99410,
    name: 'Bram Maes',
    position: 'D (C)',
    age: 25,
    nation: 'Belgium',
    status: 'Starter',
    ipRole: 'Ball-Playing Centre-Back',
    personality: 'Model Citizen',
    wagePw: 1800,
    expires: '30/06/2029',
    notes: 'Club captain and aerial leader',
  });

  const customShortlist: ShortlistRecord = {
    id: 'sl-custom-1',
    name: 'Summer Priority',
    description: 'Mixed targets and managed squad benchmark',
    playerIds: ['4101', 'sq-410'],
    createdAt: '2026-06-01T00:00:00.000Z',
  };

  return {
    cmTarget,
    freeAgentStriker,
    loanKeeper,
    cmAdvice,
    strikerAdvice,
    keeperAdvice,
    squadPlayer,
    customShortlist,
    audit: makeAudit([cmAdvice, strikerAdvice, keeperAdvice]),
  };
}

describe('ShortlistView interactive DOM tests (R410)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    __resetFeedbackBusForTests();
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    __resetFeedbackBusForTests();
    harness.cleanup();
  });

  test('filters by tier chips, position dropdown, and search input, and sorts visible cards', async () => {
    const fx = buildFixtures();

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={fx.audit}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    const getRenderedNames = () =>
      Array.from(harness.document.querySelectorAll('article h3 button')).map((el) =>
        el.textContent?.trim(),
      );

    // All three targets render initially
    assert.deepEqual(getRenderedNames(), ['Callum Vance', 'Matteo Rossi', 'Noah Lindholm']);

    // Open Filters drawer to access Recommendation Tier chips (R953)
    fireEvent.click(screen.getByRole('button', { name: /^Filters/i }));

    // Filter by Free Agents chip -> only Matteo Rossi
    fireEvent.click(screen.getByRole('button', { name: 'Free Agents (1)' }));
    assert.deepEqual(getRenderedNames(), ['Matteo Rossi']);

    // Filter by Loans chip -> only Noah Lindholm
    fireEvent.click(screen.getByRole('button', { name: 'Loans (1)' }));
    assert.deepEqual(getRenderedNames(), ['Noah Lindholm']);

    // Return to All chip -> all three visible again
    fireEvent.click(screen.getByRole('button', { name: 'All (3)' }));
    assert.deepEqual(getRenderedNames(), ['Callum Vance', 'Matteo Rossi', 'Noah Lindholm']);
    fireEvent.click(screen.getByRole('button', { name: 'Close filter drawer' }));

    // Filter by Position dropdown -> GK shows only Noah Lindholm, then reset to ALL
    const posSelect = screen.getByLabelText('Filter shortlist by position') as HTMLSelectElement;
    fireEvent.change(posSelect, { target: { value: 'GK' } });
    assert.deepEqual(getRenderedNames(), ['Noah Lindholm']);
    fireEvent.change(posSelect, { target: { value: 'ALL' } });
    assert.deepEqual(getRenderedNames(), ['Callum Vance', 'Matteo Rossi', 'Noah Lindholm']);

    // Sort by age ascending and verify card order changes (20 -> 21 -> 24)
    const sortSelect = screen.getByLabelText('Sort shortlist targets') as HTMLSelectElement;
    fireEvent.change(sortSelect, { target: { value: 'age' } });
    assert.deepEqual(getRenderedNames(), ['Noah Lindholm', 'Matteo Rossi', 'Callum Vance']);

    // Toggle sort direction to descending (24 -> 21 -> 20)
    const dirBtn = screen.getByLabelText(/Sort Age/i);
    fireEvent.click(dirBtn);
    assert.deepEqual(getRenderedNames(), ['Callum Vance', 'Matteo Rossi', 'Noah Lindholm']);

    // Search narrows down to matching player
    const searchInput = screen.getByLabelText('Search shortlist targets');
    fireEvent.change(searchInput, { target: { value: 'Callum' } });
    assert.deepEqual(getRenderedNames(), ['Callum Vance']);
  });

  test('supports bulk row selection, BulkSelectionBar actions, and selected/active in-game CSV export via adviceToCsvRow', async () => {
    const fx = buildFixtures();
    const feedbackMessages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));
    const bulkPinned: RecruitmentTarget[][] = [];
    const addedToCompare: RecruitmentTarget[] = [];
    const addedToShortlist: Array<{ shortlistId: string; ids: readonly string[] }> = [];

    try {
      render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={fx.audit}
            trackedTargets={[]}
            shortlists={[fx.customShortlist]}
            players={[fx.squadPlayer]}
            clubName="KVV Zelzate"
            onSetTargetsTrackedBulk={(targets) => bulkPinned.push([...targets])}
            onAddPlayersToShortlist={(shortlistId, ids) =>
              addedToShortlist.push({ shortlistId, ids })
            }
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={(target) => addedToCompare.push(target)}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>,
      );

      // Export all active in-game shortlist targets via handleExportActiveCsv
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
      await waitFor(() => {
        assert.equal(harness.downloads.entries.length, 1);
      });
      const activeDownload = harness.downloads.entries[0];
      assert.match(activeDownload.filename, /^fm27-shortlist-kvv-zelzate.*\.csv$/);
      const activeCsv = await activeDownload.readText();
      assert.ok(activeCsv.includes('Callum Vance'));
      assert.ok(activeCsv.includes('Matteo Rossi'));
      assert.ok(activeCsv.includes('Free Agent'));
      assert.ok(activeCsv.includes('14m'));
      assert.ok(activeCsv.includes('Controls midfield tempo'));
      assert.equal(feedbackMessages.at(-1)?.tone, 'success');
      assert.match(feedbackMessages.at(-1)?.text ?? '', /Exported 3 targets to CSV/);

      // Select two targets via checkboxes -> BulkSelectionBar appears
      fireEvent.click(screen.getByLabelText('Select Callum Vance'));
      fireEvent.click(screen.getByLabelText('Select Matteo Rossi'));
      assert.ok(await screen.findByText('2 selected'));

      // Export only selected targets via handleExportSelectedCsv
      fireEvent.click(screen.getByRole('button', { name: 'Export Selected CSV' }));
      await waitFor(() => {
        assert.equal(harness.downloads.entries.length, 2);
      });
      const selectedDownload = harness.downloads.entries[1];
      assert.match(selectedDownload.filename, /^fm27-shortlist-selected-kvv-zelzate.*\.csv$/);
      const selectedCsv = await selectedDownload.readText();
      assert.ok(selectedCsv.includes('Callum Vance'));
      assert.ok(selectedCsv.includes('Matteo Rossi'));
      assert.equal(selectedCsv.includes('Noah Lindholm'), false);
      assert.match(feedbackMessages.at(-1)?.text ?? '', /Exported 2 selected targets to CSV/);

      // Bulk add to compare tray
      fireEvent.click(screen.getByRole('button', { name: /\+ Compare/i }));
      assert.deepEqual(
        addedToCompare.map((t) => t.name),
        ['Callum Vance', 'Matteo Rossi'],
      );

      // Bulk Pin the selected targets (clears selection afterwards)
      fireEvent.click(screen.getByRole('button', { name: /Pin All/i }));
      assert.equal(bulkPinned.length, 1);
      assert.deepEqual(
        bulkPinned[0].map((t) => t.name),
        ['Callum Vance', 'Matteo Rossi'],
      );

      // Verify download failure surfaces error toast
      harness.downloads.setShouldFail(true);
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
      await waitFor(() => {
        assert.equal(feedbackMessages.at(-1)?.tone, 'error');
      });
      assert.equal(feedbackMessages.at(-1)?.text, 'Could not download CSV in this browser.');
    } finally {
      unsubscribe();
    }
  });

  test('exports both adviceToCsvRow and squadPlayerToCsvRow rows from a custom shortlist', async () => {
    const fx = buildFixtures();
    const feedbackMessages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => feedbackMessages.push(msg));

    try {
      render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={fx.audit}
            trackedTargets={[]}
            shortlists={[fx.customShortlist]}
            players={[fx.squadPlayer]}
            clubName="KVV Zelzate"
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>,
      );

      // Switch to custom shortlist "Summer Priority" (contains advice target 4101 + squad player sq-410)
      fireEvent.click(screen.getByRole('button', { name: /Summer Priority/i }));

      // Export all entries in custom shortlist
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
      await waitFor(() => {
        assert.equal(harness.downloads.entries.length, 1);
      });
      const customDownload = harness.downloads.entries[0];
      assert.match(customDownload.filename, /^fm27-shortlist-summer-priority.*\.csv$/);
      const customCsv = await customDownload.readText();
      // Advice row (Callum Vance)
      assert.ok(customCsv.includes('Callum Vance'));
      assert.ok(customCsv.includes('Deep-Lying Playmaker'));
      // Squad player row (Bram Maes via squadPlayerToCsvRow)
      assert.ok(customCsv.includes('Bram Maes'));
      assert.ok(customCsv.includes('In-Squad'));
      assert.ok(customCsv.includes('KVV Zelzate'));
      assert.ok(customCsv.includes('Ball-Playing Centre-Back'));
      assert.ok(customCsv.includes('Model Citizen'));
      assert.ok(customCsv.includes('2029-06-30'));
      assert.ok(customCsv.includes('Club captain and aerial leader'));
      assert.equal(feedbackMessages.at(-1)?.tone, 'success');

      // R538: squad player card renders canonical ISO contract expiry and cohort buttons use tabular-nums
      assert.ok(screen.getByText(/2029-06-30/));
      const inGameTabSpan = screen.getByText(/In-Game Shortlist \(/);
      assert.match(inGameTabSpan.className, /\btabular-nums\b/);

      // Select only the squad player entry and export selected CSV
      fireEvent.click(screen.getByLabelText('Select Bram Maes'));
      fireEvent.click(await screen.findByRole('button', { name: 'Export Selected CSV' }));
      await waitFor(() => {
        assert.equal(harness.downloads.entries.length, 2);
      });
      const selectedCustomCsv = await harness.downloads.entries[1].readText();
      assert.ok(selectedCustomCsv.includes('Bram Maes'));
      assert.equal(selectedCustomCsv.includes('Callum Vance'), false);
    } finally {
      unsubscribe();
    }
  });

  test('R455: zero-result empty states render removable badges for all five PR #546 filters and remove only the clicked filter', () => {
    const fx = buildFixtures();

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={fx.audit}
          trackedTargets={[]}
          shortlists={[fx.customShortlist]}
          players={[fx.squadPlayer]}
          clubName="KVV Zelzate"
          initialFiltersOpen={true}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    // Apply all five PR #546 filters so zero targets match
    fireEvent.change(screen.getByLabelText('Minimum Height in centimetres'), {
      target: { value: '205' },
    });
    fireEvent.change(screen.getByLabelText('Maximum Minimum Release Clause'), {
      target: { value: '50000' },
    });
    fireEvent.change(screen.getByLabelText('Preferred Foot'), {
      target: { value: 'Left' },
    });
    fireEvent.change(screen.getByLabelText('Nationality filter'), {
      target: { value: 'Brazil' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Has Release Clause/i }));

    assert.ok(screen.getByText('No shortlisted players match your active filters'));
    const heightBadge = screen.getByRole('button', { name: 'Remove Height Range filter' });
    const clauseRangeBadge = screen.getByRole('button', { name: 'Remove Release Clause filter' });
    const footBadge = screen.getByRole('button', { name: 'Remove Foot: Left filter' });
    const nationBadge = screen.getByRole('button', { name: 'Remove Nation: Brazil filter' });
    const hasClauseBadge = screen.getByRole('button', { name: 'Remove Has Release Clause filter' });
    assert.ok(heightBadge);
    assert.ok(clauseRangeBadge);
    assert.ok(footBadge);
    assert.ok(nationBadge);
    assert.ok(hasClauseBadge);

    // Clicking one badge clears only that filter while keeping the other four active
    fireEvent.click(footBadge);
    assert.equal(screen.queryByRole('button', { name: 'Remove Foot: Left filter' }), null);
    assert.ok(screen.getByRole('button', { name: 'Remove Height Range filter' }));
    assert.ok(screen.getByRole('button', { name: 'Remove Release Clause filter' }));
    assert.ok(screen.getByRole('button', { name: 'Remove Nation: Brazil filter' }));
    assert.ok(screen.getByRole('button', { name: 'Remove Has Release Clause filter' }));

    // Custom shortlist empty state also renders individual removable badges for active drawer filters
    fireEvent.click(screen.getByRole('button', { name: /Summer Priority/i }));
    assert.ok(screen.getByText(/No players in "Summer Priority" match your active filters/));
    assert.ok(screen.getByRole('button', { name: 'Remove Height Range filter' }));
    assert.ok(screen.getByRole('button', { name: 'Remove Nation: Brazil filter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Nation: Brazil filter' }));
    assert.equal(screen.queryByRole('button', { name: 'Remove Nation: Brazil filter' }), null);
    assert.ok(screen.getByRole('button', { name: 'Remove Height Range filter' }));
  });

  test('R455: empty In-Game Shortlist renders inline recovery buttons for switching to Expiring Market, importing scouting views, and opening save import', () => {
    const marketTarget = makeTarget({
      uid: 4901,
      name: 'Expiring Winger',
      primaryPosition: 'AM (R)',
      shortlistOrigin: 'save_market_scan',
      contractExpiryMonths: 5,
    });
    const audit = makeAudit([makeAdvice(marketTarget)]);
    let importRequests = 0;

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={audit}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          onRequestImport={() => {
            importRequests += 1;
          }}
          onImportScoutingTargets={() => true}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    assert.ok(screen.getByText('No In-Game Shortlist Players Found in This Save'));
    fireEvent.click(screen.getByRole('button', { name: /Import \.fm Save/i }));
    assert.equal(importRequests, 1);
    assert.ok(screen.getAllByRole('button', { name: /Import Scouting View/i }).length >= 2);

    // Inline button switches directly into Expiring Market
    fireEvent.click(screen.getByRole('button', { name: /Browse Expiring Market \(1\)/i }));
    assert.ok(screen.getByText('Expiring Winger'));
  });

  test('R460: custom shortlist renders "Filter custom shortlist by position" and resets activePresetId on drawer edits', () => {
    const fx = buildFixtures();

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={fx.audit}
          trackedTargets={[]}
          shortlists={[fx.customShortlist]}
          players={[fx.squadPlayer]}
          clubName="KVV Zelzate"
          initialFiltersOpen={true}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    // Switch to custom shortlist "Summer Priority" (Callum Vance CM + Bram Maes CB)
    fireEvent.click(screen.getByRole('button', { name: /Summer Priority/i }));

    const customPosSelect = screen.getByLabelText(
      'Filter custom shortlist by position',
    ) as HTMLSelectElement;
    assert.ok(customPosSelect);

    // Filter custom shortlist by CB -> only Bram Maes remains
    fireEvent.change(customPosSelect, { target: { value: 'CB' } });
    assert.ok(screen.getByText('Bram Maes'));
    assert.equal(screen.queryByText('Callum Vance'), null);
    fireEvent.change(customPosSelect, { target: { value: 'ALL' } });
    assert.ok(screen.getByText('Callum Vance'));
    assert.ok(screen.getByText('Bram Maes'));

    // Apply a filter, save it as a preset, verify preset pill is active, then edit a drawer filter to verify activePresetId resets
    fireEvent.change(screen.getByLabelText('Preferred Foot'), { target: { value: 'Right' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Preset/i }));
    fireEvent.change(screen.getByLabelText('New filter preset name'), {
      target: { value: 'Right-Footed Targets' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));

    const presetBtn = screen.getByRole('button', { name: 'Right-Footed Targets' });
    assert.equal(presetBtn.getAttribute('aria-pressed'), 'true');

    // Editing a drawer filter via withPresetReset clears activePresetId
    fireEvent.change(screen.getByLabelText('Nationality filter'), { target: { value: 'Belgium' } });
    assert.equal(presetBtn.getAttribute('aria-pressed'), 'false');
  });

  test('R478: splitFeeLabel splits parenthetical qualifiers and desktop ShortlistView renders single-row chips and KPI/headline tooltips', () => {
    assert.deepEqual(splitFeeLabel('Val £49.00M (asking price unverified)'), {
      primary: 'Val £49.00M',
      qualifier: 'Asking price unverified',
    });
    assert.deepEqual(splitFeeLabel('£0 Pre-Contract (5m left)'), {
      primary: '£0 Pre-Contract',
      qualifier: '5m left',
    });
    assert.deepEqual(splitFeeLabel('£300K'), {
      primary: '£300K',
      qualifier: null,
    });

    const fx = buildFixtures();
    const unverifiedAdvice = makeAdvice(fx.cmTarget, {
      bucketCode: 'CM',
      exactSlot: 'MC',
      tier: 'monitor_budget_blocked',
      tierLabel: 'Watch · Fee/Wage Blocked',
      badgeTone: 'amber',
      headline: 'Elite wide pace & 1v1 threat requiring extra wage headroom before bidding',
      budget: {
        ...fx.cmAdvice.budget,
        budgetSummary: fx.cmAdvice.budget.budgetSummary,
        whenViableNote: fx.cmAdvice.budget.whenViableNote,
        feeLabel: 'Val £49.00M (asking price unverified)',
      },
    });

    const { container } = render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={makeAudit([unverifiedAdvice])}
          trackedTargets={[]}
          clubName="Arsenal"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    // R953: third-row tier chip strip is omitted by default when tierFilter === 'ALL' and lives inside Filters drawer
    assert.equal(
      screen.queryByRole('group', { name: 'Filter shortlist by recommendation tier' }),
      null,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Filters/i }));
    const tierGroup = screen.getByRole('group', {
      name: 'Filter shortlist by recommendation tier',
    });
    assert.ok(tierGroup.className.includes('flex-wrap'));
    // Zero-count tiers are hidden while All and non-zero Blocked remain visible
    assert.ok(within(tierGroup).getByRole('button', { name: 'All (1)' }));
    assert.ok(within(tierGroup).getByRole('button', { name: 'Blocked (1)' }));
    assert.equal(within(tierGroup).queryByRole('button', { name: /Loans \(0\)/ }), null);
    fireEvent.click(screen.getByRole('button', { name: 'Close filter drawer' }));

    // Split Deal / Fee cell with primary value, muted qualifier, and full title attribute
    const feeCell = container.querySelector('[title="Val £49.00M (asking price unverified)"]');
    assert.ok(feeCell, 'expected Deal / Fee cell with full feeLabel title');
    assert.ok(feeCell.textContent?.includes('Val £49.00M'));
    assert.ok(feeCell.textContent?.includes('Asking price unverified'));

    // Headline and KPI values carry matching title tooltips
    const headlineEl = container.querySelector(
      '[title="Elite wide pace & 1v1 threat requiring extra wage headroom before bidding"]',
    );
    assert.ok(headlineEl, 'expected headline span with title attribute');
    assert.ok(container.querySelector('[title="84% · Deep-Lying Playmaker"]'));
    assert.ok(container.querySelector('[title="Resolute"]'));
  });

  test('R495: handleScoutingFilesSelected emits import_started, feature_opened, squad_view_imported, and squad_view_import_failed including storage_quota', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetReturnSignalsStateForTests();
    resetActivationFunnelStateForTests();
    __resetFeedbackBusForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r495_shortlist_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    let persistShouldSucceed = true;
    const fx = buildFixtures();

    try {
      const { container } = render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={fx.audit}
            trackedTargets={[]}
            clubName="KVV Zelzate"
            onImportScoutingTargets={() => persistShouldSucceed}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>,
      );

      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement | null;
      assert.ok(fileInput, 'Expected hidden scouting view file input');

      // 1. Successful scouting CSV import -> emits import_started, feature_opened, squad_view_imported, leaves save_sync_count at 0 (R632)
      takeQueuedUsageSignals();
      const validScoutingCsv = new harness.window.File(
        ['Name,Pos,Club,Pac,Sta,Pas,Fin\nLuka Modric,M (C),AC Milan,11,13,18,12'],
        'scouting-ok.csv',
        { type: 'text/csv' },
      );
      fireEvent.change(fileInput, { target: { files: [validScoutingCsv] } });

      await waitFor(() => {
        assert.ok(captured.some((e) => e.event === 'squad_view_imported'));
      });

      assert.ok(
        captured.some(
          (e) =>
            e.event === 'import_started' &&
            e.properties?.file_kind === 'squad_view' &&
            e.properties?.entry_point === 'shortlist_view',
        ),
      );
      const importedEvt = captured.find((e) => e.event === 'squad_view_imported');
      assert.deepEqual(importedEvt?.properties, {
        app_version: '1.0.0',
        file_format: 'csv',
        player_count: 1,
        attribute_coverage_count: 4,
        has_wages: false,
        is_repeat_sync: false,
        from_demo: false,
        destination: 'recruitment_shortlist',
      });
      const featureSignal = takeQueuedUsageSignals().find((s) => s.feature === 'squad_view_import');
      assert.equal(featureSignal?.feature, 'squad_view_import');
      assert.match(
        harness.window.localStorage.getItem(RETURN_SIGNAL_STORAGE_KEY) ?? '',
        /^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}\|0$/,
      );

      // 2. Missing columns CSV -> emits squad_view_import_failed with failure_reason: 'missing_columns'
      const badHeadersCsv = new harness.window.File(
        ['Club,Date\nArsenal,01/07/2027'],
        'scouting-missing.csv',
        { type: 'text/csv' },
      );
      fireEvent.change(fileInput, { target: { files: [badHeadersCsv] } });
      await waitFor(() => {
        assert.ok(
          captured.some(
            (e) =>
              e.event === 'squad_view_import_failed' &&
              e.properties?.failure_reason === 'missing_columns',
          ),
        );
      });

      // 3. Persistence failure (returns false) -> emits squad_view_import_failed with failure_reason: 'storage_quota'
      persistShouldSucceed = false;
      fireEvent.change(fileInput, { target: { files: [validScoutingCsv] } });
      await waitFor(() => {
        assert.ok(
          captured.some(
            (e) =>
              e.event === 'squad_view_import_failed' &&
              e.properties?.failure_reason === 'storage_quota',
          ),
        );
      });

      // 4. Unreadable file -> emits squad_view_import_failed with failure_reason: 'parse_error'
      const brokenCsv = new harness.window.File(['x'], 'scouting-broken.csv', {
        type: 'text/csv',
      });
      Object.defineProperty(brokenCsv, 'text', {
        value: async () => {
          throw new Error('Read failed');
        },
      });
      fireEvent.change(fileInput, { target: { files: [brokenCsv] } });
      await waitFor(() => {
        assert.ok(
          captured.some(
            (e) =>
              e.event === 'squad_view_import_failed' &&
              e.properties?.failure_reason === 'parse_error',
          ),
        );
      });
    } finally {
      resetActivationFunnelStateForTests();
      resetReturnSignalsStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
      __resetFeedbackBusForTests();
    }
  });

  test('R712: handleScoutingFilesSelected classifies non-squad-view files before import_started, emits import_file_rejected, and handles mixed batches', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetReturnSignalsStateForTests();
    resetActivationFunnelStateForTests();
    __resetFeedbackBusForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    await initTelemetry(
      { posthogKey: 'phc_r712_shortlist_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const importedBatches: Array<{ count: number; fileName?: string }> = [];
    const fx = buildFixtures();

    try {
      const { container } = render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={fx.audit}
            trackedTargets={[]}
            clubName="KVV Zelzate"
            onImportScoutingTargets={(targets, meta) => {
              importedBatches.push({ count: targets.length, fileName: meta?.fileName });
              return true;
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

      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement | null;
      assert.ok(fileInput, 'Expected hidden scouting view file input');

      // 1. Rejected-only uploads (.fmf, .fm, .json, image, unsupported) emit import_file_rejected and skip import_started / squad_view_import_failed
      const rejectedCases: Array<{
        file: File;
        expectedKind: 'fmf_archive' | 'backup_json' | 'image' | 'unsupported';
      }> = [
        {
          file: new harness.window.File(['binary'], 'wonderkids.fmf', {
            type: 'application/octet-stream',
          }),
          expectedKind: 'fmf_archive',
        },
        {
          file: new harness.window.File(['binary'], 'career.fm', {
            type: 'application/octet-stream',
          }),
          expectedKind: 'unsupported',
        },
        {
          file: new harness.window.File(['{}'], 'hub-backup.json', {
            type: 'application/json',
          }),
          expectedKind: 'backup_json',
        },
        {
          file: new harness.window.File(['png'], 'screenshot.png', {
            type: 'image/png',
          }),
          expectedKind: 'image',
        },
        {
          file: new harness.window.File(['pdf'], 'scout-report.pdf', {
            type: 'application/pdf',
          }),
          expectedKind: 'unsupported',
        },
      ];

      for (const { file, expectedKind } of rejectedCases) {
        captured.length = 0;
        messages.length = 0;
        fireEvent.change(fileInput, { target: { files: [file] } });

        await waitFor(() => {
          assert.ok(messages.some((m) => m.tone === 'error'));
        });

        assert.deepEqual(
          captured.filter((e) => e.event === 'import_file_rejected'),
          [
            {
              event: 'import_file_rejected',
              properties: {
                app_version: '1.0.0',
                file_kind: expectedKind,
                entry_point: 'shortlist_view',
              },
            },
          ],
          `expected import_file_rejected (${expectedKind}) for ${file.name}`,
        );
        assert.equal(
          captured.some((e) => e.event === 'import_started'),
          false,
          `must not emit import_started for rejected ${file.name}`,
        );
        assert.equal(
          captured.some((e) => e.event === 'squad_view_import_failed'),
          false,
          `must not emit squad_view_import_failed for rejected ${file.name}`,
        );
        assert.equal(importedBatches.length, 0);
      }

      // 2. Mixed batch (valid .csv + rejected .fmf) imports valid CSV, emits import_file_rejected for .fmf, and lists skipped file in success toast
      captured.length = 0;
      messages.length = 0;
      const validCsv = new harness.window.File(
        ['Name,Pos,Club,Pac,Sta,Pas,Fin\nLuka Modric,M (C),AC Milan,11,13,18,12'],
        'valid-targets.csv',
        { type: 'text/csv' },
      );
      const rejectedFmf = new harness.window.File(['binary'], 'shortlist.fmf', {
        type: 'application/octet-stream',
      });
      fireEvent.change(fileInput, { target: { files: [validCsv, rejectedFmf] } });

      await waitFor(() => {
        assert.ok(messages.some((m) => m.tone === 'success'));
      });

      assert.equal(importedBatches.length, 1);
      assert.equal(importedBatches[0].count, 1);
      assert.equal(
        captured.filter((e) => e.event === 'import_started').length,
        1,
        'only the valid CSV should emit import_started',
      );
      assert.equal(
        captured.filter((e) => e.event === 'squad_view_imported').length,
        1,
        'valid CSV should emit squad_view_imported',
      );
      assert.deepEqual(
        captured.filter((e) => e.event === 'import_file_rejected'),
        [
          {
            event: 'import_file_rejected',
            properties: {
              app_version: '1.0.0',
              file_kind: 'fmf_archive',
              entry_point: 'shortlist_view',
            },
          },
        ],
      );
      assert.equal(
        captured.some((e) => e.event === 'squad_view_import_failed'),
        false,
      );
      const successMsg = messages.find((m) => m.tone === 'success');
      assert.match(successMsg?.text ?? '', /Imported 1 target into Recruitment Shortlist\./);
      assert.match(successMsg?.text ?? '', /Skipped: shortlist\.fmf/);
    } finally {
      unsubscribe();
      resetActivationFunnelStateForTests();
      resetReturnSignalsStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
      __resetFeedbackBusForTests();
    }
  });

  test('R529: desktop shortlist header info triggers use keyboard-accessible MetricInfoPopover dialogs and restore focus on Escape', async () => {
    const fx = buildFixtures();

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={fx.audit}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
          shortlists={[fx.customShortlist]}
          squadPlayers={[fx.squadPlayer]}
        />
      </CompareTrayProvider>,
    );

    const inGameTrigger = screen.getByLabelText('About Your In-Game FM27 Shortlist');
    assert.equal(inGameTrigger.tagName, 'BUTTON');
    assert.equal(inGameTrigger.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(inGameTrigger.getAttribute('aria-expanded'), 'false');

    inGameTrigger.focus();
    fireEvent.click(inGameTrigger);

    const dialog = await waitFor(() => {
      const el = harness.document.querySelector('[role="dialog"]');
      assert.ok(el, 'Expected MetricInfoPopover dialog to open');
      return el as HTMLElement;
    });
    assert.equal(inGameTrigger.getAttribute('aria-expanded'), 'true');
    const heading = dialog.querySelector('h2');
    assert.ok(heading, 'Expected MetricInfoPopover dialog to render an h2 heading');
    assert.equal(heading.textContent?.trim(), 'Your In-Game FM27 Shortlist');
    assert.match(dialog.textContent ?? '', /Pulled strictly from your \.fm save shortlist/);

    fireEvent.keyDown(harness.document, { key: 'Escape' });
    await waitFor(() => {
      assert.equal(harness.document.querySelector('[role="dialog"]'), null);
    });
    assert.equal(harness.document.activeElement, inGameTrigger);

    // Switch to custom shortlist and verify its header info popover renders custom copy
    const customTab = screen.getByRole('button', { name: /Summer Priority/i });
    fireEvent.click(customTab);
    const customTrigger = await waitFor(() => screen.getByLabelText('About Summer Priority'));
    fireEvent.click(customTrigger);
    const customDialog = await waitFor(() => {
      const el = harness.document.querySelector('[role="dialog"]');
      assert.ok(el, 'Expected custom shortlist MetricInfoPopover dialog to open');
      return el as HTMLElement;
    });
    assert.match(customDialog.textContent ?? '', /Mixed targets and managed squad benchmark/);
  });

  test('R542: windows custom shortlist cards with Show More / Show All, resets on search/sort/list change, and preserves bulk selection and CSV export', async () => {
    const customTargets = Array.from({ length: 25 }, (_, idx) =>
      makeTarget({
        uid: 7100 + idx,
        name: `Custom Target ${String(idx + 1).padStart(2, '0')}`,
        primaryPosition: idx % 2 === 0 ? 'M (C)' : 'ST (C)',
        age: 20 + (idx % 8),
      }),
    );
    const customAdvices = customTargets.map((target, idx) =>
      makeAdvice(target, {
        bucketCode: idx % 2 === 0 ? 'CM' : 'ST',
        priorityScore: 95 - idx,
      }),
    );
    const primaryCustomList: ShortlistRecord = {
      id: 'sl-r542-large',
      name: 'Large Custom List',
      description: '25 shortlisted players',
      createdAt: '2026-07-01',
      playerIds: customTargets.map((t) => String(t.uid)),
    };
    const secondaryCustomList: ShortlistRecord = {
      id: 'sl-r542-alt',
      name: 'Alt Custom List',
      description: '15 shortlisted players',
      createdAt: '2026-07-02',
      playerIds: customTargets.slice(0, 15).map((t) => String(t.uid)),
    };

    const { container } = render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={makeAudit(customAdvices)}
          trackedTargets={[]}
          compareTrayTargets={[]}
          handleToggleCompareTray={() => {}}
          shortlists={[primaryCustomList, secondaryCustomList]}
          players={[]}
          clubName="Northbridge FC"
        />
      </CompareTrayProvider>,
    );

    // Switch to Large Custom List
    fireEvent.click(screen.getByRole('button', { name: /Large Custom List/i }));

    // Initially renders only 1 page (10 cards)
    assert.equal(container.querySelectorAll('article').length, 10);
    assert.ok(screen.getByText('Showing 10 of 25 shortlisted players'));

    // Select first card for bulk actions
    fireEvent.click(screen.getByLabelText('Select Custom Target 01'));
    assert.ok(await screen.findByText(/1 selected/i));

    // Click Show 10 more -> 20 cards
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
    assert.equal(container.querySelectorAll('article').length, 20);
    assert.ok(screen.getByText('Showing 20 of 25 shortlisted players'));

    // Click Show 5 more -> all 25 cards
    fireEvent.click(screen.getByRole('button', { name: 'Show 5 more' }));
    assert.equal(container.querySelectorAll('article').length, 25);
    assert.equal(screen.queryByText(/Showing \d+ of 25 shortlisted players/) === null, true);

    // Changing sort resets window back to 10
    const sortSelect = screen.getByLabelText('Sort custom shortlist targets');
    fireEvent.change(sortSelect, { target: { value: 'age' } });
    assert.equal(container.querySelectorAll('article').length, 10);

    // Clicking Show all (25) reveals all 25 cards at once
    fireEvent.click(screen.getByRole('button', { name: 'Show all (25)' }));
    assert.equal(container.querySelectorAll('article').length, 25);

    // Switching custom list resets window back to 10
    fireEvent.click(screen.getByRole('button', { name: /Alt Custom List/i }));
    assert.equal(container.querySelectorAll('article').length, 10);
    assert.ok(screen.getByText('Showing 10 of 15 shortlisted players'));

    // CSV export still works on custom shortlist
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
    await waitFor(() => {
      assert.equal(harness.downloads.entries.length, 1);
    });
    const csv = await harness.downloads.entries[0].readText();
    assert.match(csv, /Custom Target 15/);
  });

  test('R565: scouting import inner parse error and outer unexpected error report to Sentry and failure telemetry without leaking file names', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    const { act, waitFor } = await import('../../test/domTestHarness');

    const fx = buildFixtures();
    const sentryCalls: Array<{ exception: unknown; context?: { tags?: Record<string, string> } }> =
      [];
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        {
          sentryDsn: 'https://public@o123.ingest.sentry.io/456',
          posthogKey: 'phc_r565_shortlist',
        },
        {
          loadSentry: async () => ({
            init: () => {},
            captureException: (exception, context) => {
              sentryCalls.push({ exception, context });
            },
          }),
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              posthogCalls.push({ event, properties });
            },
          }),
        },
      );

      const { container } = render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={fx.audit}
            trackedTargets={[]}
            clubName="KVV Zelzate"
            onImportScoutingTargets={() => {
              throw new Error('Unexpected persistence crash for secret_targets.csv');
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

      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
      assert.ok(fileInput, 'Scouting import file input should render');

      // 1. Inner catch: file.text() throws while reading a CSV file
      const brokenFile = {
        name: 'secret_scout_targets.csv',
        text: async () => {
          throw new Error('FileReader aborted on secret_scout_targets.csv');
        },
      } as unknown as File;
      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [brokenFile] } });
        await harness.flushMicrotasks(12);
      });
      await waitFor(() => {
        assert.equal(sentryCalls.length, 1);
      });
      assert.equal(sentryCalls[0].context?.tags?.scope, 'recruitment.shortlist_import');
      assert.equal(sentryCalls[0].context?.tags?.stage, 'parse_file');
      assert.equal(sentryCalls[0].context?.tags?.fileType, 'csv');
      assert.doesNotMatch((sentryCalls[0].exception as Error).message, /secret_scout_targets\.csv/);
      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'squad_view_import_failed' &&
            e.properties?.file_format === 'csv' &&
            e.properties?.failure_reason === 'parse_error',
        ),
      );

      // 2. Outer catch: valid CSV parsed, then onImportScoutingTargets throws unexpectedly
      const validCsvFile = {
        name: 'secret_targets.csv',
        text: async () =>
          [
            'Name,Position,Age,Club,Wage,Value,Pac,Acc',
            'Liam Carter,ST,22,Test FC,£5,000 p/w,£2M,15,15',
          ].join('\n'),
      } as unknown as File;
      await act(async () => {
        fireEvent.change(fileInput, { target: { files: [validCsvFile] } });
        await harness.flushMicrotasks(16);
      });
      await waitFor(() => {
        assert.equal(sentryCalls.length, 2);
      });
      assert.equal(sentryCalls[1].context?.tags?.scope, 'recruitment.shortlist_import');
      assert.equal(sentryCalls[1].context?.tags?.stage, 'unexpected_error');
      assert.equal(sentryCalls[1].context?.tags?.fileType, 'csv');
      assert.doesNotMatch((sentryCalls[1].exception as Error).message, /secret_targets\.csv/);
      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'squad_view_import_failed' &&
            e.properties?.file_format === 'csv' &&
            e.properties?.failure_reason === 'unexpected_error',
        ),
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R595: desktop Shortlist card rationale exposes full title tooltip and inline More/Less toggle without opening card modal', () => {
    const fx = buildFixtures();
    const longRationale =
      'On the pitch he would upgrade Kai Havertz (Jum +5, Fin +3, Pac +2) as Channel Forward (74.4% IP), but Est. fee (£58.00M) exceeds available transfer budget (£28.10M).';
    const adviceWithLongRationale = makeAdvice(fx.cmTarget, {
      bucketCode: 'ST',
      exactSlot: 'STC',
      tier: 'monitor_budget_blocked',
      tierLabel: 'Watch · Fee/Wage Blocked',
      badgeTone: 'amber',
      howFitsNow: longRationale,
    });

    let openedTargetCount = 0;
    const { container } = render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={makeAudit([adviceWithLongRationale])}
          trackedTargets={[]}
          clubName="Arsenal"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {
            openedTargetCount += 1;
          }}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    const rationaleP = container.querySelector(`p[title="${longRationale}"]`);
    assert.ok(rationaleP, 'Expected desktop rationale paragraph to carry full howFitsNow title');
    assert.ok(rationaleP.className.includes('desktop-shell:line-clamp-2'));

    const moreBtn = screen.getByRole('button', {
      name: new RegExp(`^More scouting rationale for ${fx.cmTarget.name}$`, 'i'),
    });
    assert.equal(moreBtn.getAttribute('aria-expanded'), 'false');
    assert.ok(moreBtn.className.includes('target-min'));
    assert.ok(moreBtn.className.includes('py-1'));
    assert.ok(moreBtn.className.includes('relative'));
    assert.ok(moreBtn.className.includes('z-10'));

    moreBtn.focus();
    assert.equal(document.activeElement, moreBtn);

    fireEvent.click(moreBtn);
    assert.equal(openedTargetCount, 0, 'Clicking More must not open the player detail modal');

    const lessBtn = screen.getByRole('button', {
      name: new RegExp(`^Less scouting rationale for ${fx.cmTarget.name}$`, 'i'),
    });
    assert.equal(lessBtn, moreBtn, 'Expected one persistent DisclosureButton across expand');
    assert.equal(
      document.activeElement,
      lessBtn,
      'Keyboard focus must remain on the rationale toggle after expanding',
    );
    assert.equal(lessBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(rationaleP.className.includes('desktop-shell:line-clamp-2'), false);

    fireEvent.click(lessBtn);
    assert.equal(openedTargetCount, 0, 'Clicking Less must not open the player detail modal');
    const collapsedBtn = screen.getByRole('button', {
      name: new RegExp(`^More scouting rationale for ${fx.cmTarget.name}$`, 'i'),
    });
    assert.equal(collapsedBtn, moreBtn, 'Expected one persistent DisclosureButton across collapse');
    assert.equal(
      document.activeElement,
      collapsedBtn,
      'Keyboard focus must remain on the rationale toggle after collapsing',
    );
    assert.equal(collapsedBtn.getAttribute('aria-expanded'), 'false');
  });

  test('R642: Tactics slot and Loans drilldowns reset stale advanced drawer filters and roleMatchMode', () => {
    const cmTarget = makeTarget({
      uid: 9101,
      name: 'Bram De Smet',
      primaryPosition: 'M (C)',
      nationality: 'Netherlands',
      preferredFoot: 'Right',
      isLoanCandidate: false,
      attributes: {
        passing: 17,
        vision: 17,
        firstTouch: 16,
        technique: 16,
        decisions: 16,
        composure: 16,
        teamwork: 16,
        workRate: 16,
        stamina: 16,
        tackling: 15,
        positioning: 15,
        anticipation: 15,
        offTheBall: 15,
        acceleration: 14,
        pace: 14,
        agility: 14,
        balance: 15,
        strength: 14,
        marking: 14,
        aggression: 14,
        bravery: 14,
        concentration: 15,
      },
    });
    const loanTarget = makeTarget({
      uid: 9102,
      name: 'Koen Vermeulen',
      primaryPosition: 'ST (C)',
      nationality: 'Belgium',
      preferredFoot: 'Right',
      isLoanCandidate: true,
    });
    const cmAdvice = makeAdvice(cmTarget, {
      syntheticPlayer: makeComponentPlayer({
        id: String(cmTarget.uid),
        uid: cmTarget.uid,
        name: cmTarget.name,
        position: cmTarget.primaryPosition,
        age: cmTarget.age,
        nation: cmTarget.nationality,
        wagePw: cmTarget.currentWagePw ?? 1200,
        attributes: {
          ...makeComponentPlayer().attributes,
          ...cmTarget.attributes,
        },
      }),
      bucketCode: 'CM',
      exactSlot: 'MC',
      bestIpRole: 'Midfield Playmaker',
      bestOopRole: 'Pressing Central Midfielder',
      ipRoleFitPct: 86,
      oopRoleFitPct: 82,
    });
    const loanAdvice = makeAdvice(loanTarget, {
      bucketCode: 'ST',
      exactSlot: 'STC',
      tier: 'immediate_gap_filler',
      bestIpRole: 'Channel Forward',
      bestOopRole: 'Pressing Forward',
      ipRoleFitPct: 81,
      oopRoleFitPct: 78,
      budget: {
        passesBudgetGate: true,
        dealRoute: 'loan_preferred',
        estimatedFee: 0,
        feeLabel: 'Loan',
        expectedWagePw: 1200,
        netWeeklyWageDelta: -200,
        budgetSummary: 'Fits within loan wage budget',
        whenViableNote: null,
      },
    });
    const audit = makeAudit([cmAdvice, loanAdvice]);

    const renderView = (drilldown: React.ComponentProps<typeof ShortlistView>['drilldown']) => (
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={audit}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          initialFiltersOpen={true}
          drilldown={drilldown}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>
    );

    const { rerender } = render(renderView({ tier: 'ALL', position: 'ALL', requestId: 0 }));

    // Apply multiple advanced filters that hide both targets
    fireEvent.change(screen.getByLabelText('Preferred Foot'), { target: { value: 'Left' } });
    fireEvent.change(screen.getByLabelText('Nationality filter'), { target: { value: 'Brazil' } });
    fireEvent.click(screen.getByRole('button', { name: /Has Release Clause/i }));
    fireEvent.change(screen.getByLabelText('Maximum Minimum Release Clause'), {
      target: { value: '1' },
    });

    assert.equal(screen.queryByText('Bram De Smet'), null);
    assert.equal(screen.queryByText('Koen Vermeulen'), null);
    assert.ok(screen.getByRole('button', { name: 'Remove Foot: Left filter' }));
    assert.ok(screen.getByRole('button', { name: 'Remove Has Release Clause filter' }));

    // Trigger Tactics slot drilldown (with ipRole and oopRole)
    rerender(
      renderView({
        tier: 'ALL',
        position: 'CM',
        ipRole: 'Midfield Playmaker',
        oopRole: 'Pressing Central Midfielder',
        slotLabel: 'MC',
        requestId: 1,
      }),
    );

    // All stale advanced filters must be cleared and the matching CM target must appear
    assert.equal(screen.queryByRole('button', { name: 'Remove Foot: Left filter' }), null);
    assert.equal(screen.queryByRole('button', { name: 'Remove Has Release Clause filter' }), null);
    assert.equal(screen.queryByRole('button', { name: 'Remove Release Clause filter' }), null);
    assert.equal((screen.getByLabelText('Preferred Foot') as HTMLSelectElement).value, 'ALL');
    assert.equal((screen.getByLabelText('Nationality filter') as HTMLInputElement).value, '');
    assert.ok(screen.getByText('Bram De Smet'));

    // Re-apply stale advanced filters, then trigger Loans drilldown (no ipRole/oopRole)
    fireEvent.change(screen.getByLabelText('Preferred Foot'), { target: { value: 'Left' } });
    fireEvent.change(screen.getByLabelText('Nationality filter'), { target: { value: 'France' } });
    assert.equal(screen.queryByText('Koen Vermeulen'), null);

    rerender(
      renderView({
        tier: 'LOAN',
        position: 'ALL',
        requestId: 2,
      }),
    );

    // Advanced filters and prior role filters must reset and the loan candidate must appear
    assert.equal(screen.queryByRole('button', { name: 'Remove Foot: Left filter' }), null);
    assert.equal((screen.getByLabelText('Preferred Foot') as HTMLSelectElement).value, 'ALL');
    assert.equal((screen.getByLabelText('Nationality filter') as HTMLInputElement).value, '');
    assert.ok(screen.getByText('Koen Vermeulen'));
  });

  test('R645: renders shortlist goalsMinusXg pill with 2 decimal places', () => {
    const clinicalTarget = makeTarget({
      uid: 9101,
      name: 'Clinical Striker',
      primaryPosition: 'ST (C)',
      seasonStats: {
        starts: 13,
        subApps: 1,
        minutes: 1200,
        goals: 9,
        assists: 2,
        keyPasses: 15,
        tacklesCompleted: 7,
        interceptions: 4,
        expectedGoals: 6.6,
        expectedAssists: 1.5,
        goalsMinusXg: 2.4,
        assistsMinusXa: 0.5,
        goalsPer90: 0.68,
        xGPer90: 0.5,
        assistsPer90: 0.15,
        xAPer90: 0.11,
        keyPassesPer90: 1.1,
        tacklesIntPer90: 0.8,
        averageRating: 7.42,
        leaguePeerMedianRating: 6.9,
        ratingVsLeaguePeer: 0.52,
      },
    });

    const clinicalAdvice = makeAdvice(clinicalTarget, {
      bucketCode: 'ST',
      tier: 'direct_xi_upgrade',
    });

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={makeAudit([clinicalAdvice])}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    const bodyText = harness.document.body.textContent ?? '';
    assert.ok(bodyText.includes('+2.40 vs xG'));
    assert.ok(!bodyText.includes('+2.4 vs xG'));
  });

  test('R667: scouting shortlist import from Demo Mode persists fm27_return_signals_v1 to real localStorage while demo storage scope is active', async () => {
    const { activateDemoSessionStorage, createMemoryStorage, deactivateDemoSessionStorage } =
      await import('../../utils/browserStorage.ts');
    const demoStorage = createMemoryStorage();
    const demoToken = Symbol('r667-shortlist-demo');
    harness.window.localStorage.removeItem(RETURN_SIGNAL_STORAGE_KEY);
    activateDemoSessionStorage(demoToken, demoStorage);

    try {
      const { container } = render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={makeAudit([])}
            trackedTargets={[]}
            clubName="Sample Club FC"
            isDemoMode
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
            onImportScoutingTargets={() => ({ ok: true, count: 1 })}
          />
        </CompareTrayProvider>,
      );

      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement | null;
      assert.ok(fileInput);
      const validScoutingCsv = new harness.window.File(
        ['Name,Position,Age,Pas,Pac,Acc,Sta\nDemo Scout Target,ST,21,14,15,15,14'],
        'demo-shortlist.csv',
        { type: 'text/csv' },
      );
      fireEvent.change(fileInput, { target: { files: [validScoutingCsv] } });

      await waitFor(() => {
        assert.match(
          harness.window.localStorage.getItem(RETURN_SIGNAL_STORAGE_KEY) ?? '',
          /^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}\|0$/,
        );
      });
      assert.equal(demoStorage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    } finally {
      deactivateDemoSessionStorage(demoToken);
    }
  });

  test('R671: virtualizes 500 shortlist cards on Show All with bounded DOM nodes, shared ResizeObserver, working rationale toggle, and checkbox selection', async () => {
    const originalResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const originalWindowResizeObserver = (harness.window as unknown as { ResizeObserver?: unknown })
      .ResizeObserver;

    let activeObservers = 0;
    let peakObservers = 0;

    class CountingResizeObserver {
      private observed = new Set<Element>();
      constructor(_cb: ResizeObserverCallback) {
        activeObservers += 1;
        if (activeObservers > peakObservers) peakObservers = activeObservers;
      }
      observe(el: Element) {
        this.observed.add(el);
      }
      unobserve(el: Element) {
        this.observed.delete(el);
      }
      disconnect() {
        this.observed.clear();
        activeObservers = Math.max(0, activeObservers - 1);
      }
    }

    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = CountingResizeObserver;
    (harness.window as unknown as { ResizeObserver?: unknown }).ResizeObserver =
      CountingResizeObserver;

    const longRationale =
      'On the pitch he would upgrade the incumbent starter across pace, finishing, and off-the-ball movement while remaining within our weekly wage structure for the next three seasons.';

    const items = Array.from({ length: 500 }, (_, i) => {
      const target = makeTarget({
        uid: 30_000 + i,
        name: `Virtual Target ${i + 1}`,
        primaryPosition: 'ST (C)',
      });
      return makeAdvice(target, {
        bucketCode: 'ST',
        exactSlot: 'STC',
        howFitsNow: i === 0 ? longRationale : `Compact rationale ${i + 1}`,
      });
    });

    try {
      const { container, unmount } = render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={makeAudit(items)}
            trackedTargets={[]}
            clubName="KVV Zelzate"
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>,
      );

      // Click Show All to reveal all 500 logical targets in the virtualized grid
      const showAllBtn = screen.getByRole('button', { name: /Show All \(500\)/i });
      fireEvent.click(showAllBtn);

      Object.defineProperty(harness.document.documentElement, 'clientHeight', {
        value: 900,
        configurable: true,
      });
      await act(async () => {
        harness.window.dispatchEvent(new harness.window.Event('resize'));
        await harness.flushMicrotasks(4);
      });

      const articles = container.querySelectorAll('article');
      assert.ok(articles.length > 0, 'Expected visible shortlist articles to mount');
      assert.ok(
        articles.length < 60,
        `Expected virtualized shortlist DOM to stay < 60 <article> nodes for 500 items, got ${articles.length}`,
      );
      assert.ok(
        activeObservers <= 3,
        `Expected steady-state active ResizeObserver count <= 3 (shared rationale + virtualizer), got ${activeObservers} (peak ${peakObservers})`,
      );

      // Rationale More/Less toggle works on virtualized card
      const moreBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="More scouting rationale for Virtual Target 1"]',
      );
      assert.ok(moreBtn, 'Expected More scouting rationale button on Virtual Target 1');
      assert.equal(moreBtn.getAttribute('aria-expanded'), 'false');
      fireEvent.click(moreBtn);
      assert.equal(moreBtn.getAttribute('aria-expanded'), 'true');
      fireEvent.click(moreBtn);
      assert.equal(moreBtn.getAttribute('aria-expanded'), 'false');

      // Checkbox selection works on virtualized card without breaking other cards
      const selectFirst = container.querySelector<HTMLInputElement>(
        'input[type="checkbox"][aria-label="Select Virtual Target 1"]',
      );
      assert.ok(selectFirst, 'Expected bulk selection checkbox on Virtual Target 1');
      assert.equal(selectFirst.checked, false);
      fireEvent.click(selectFirst);
      assert.equal(selectFirst.checked, true);

      unmount();
      assert.equal(
        activeObservers,
        0,
        'All ResizeObservers must disconnect cleanly on ShortlistView unmount',
      );
    } finally {
      if (originalResizeObserver === undefined) {
        delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
      } else {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalResizeObserver;
      }
      if (originalWindowResizeObserver === undefined) {
        delete (harness.window as unknown as { ResizeObserver?: unknown }).ResizeObserver;
      } else {
        (harness.window as unknown as { ResizeObserver?: unknown }).ResizeObserver =
          originalWindowResizeObserver;
      }
    }
  });

  test('R774: renders Future Contract Entry badges on ShortlistTargetCard and CustomShortlistEntryCard, hidden-search recovery + Show them, clear_hide_agreed_transfers chip, and custom role weights badge', async () => {
    const profileState = {
      activeProfileId: 'custom-r774',
      profiles: [
        {
          id: 'custom-r774',
          name: 'Custom Press',
          updatedAt: '2027-03-01T10:00:00Z',
          roles: {
            'in::Central Midfielder': { passing: 10 },
          },
        },
      ],
    };
    harness.window.localStorage.setItem(
      'fm27_role_weight_profiles_v1',
      JSON.stringify({
        version: 1,
        clubs: {
          'KVV Zelzate': profileState,
          general: profileState,
        },
      }),
    );

    const agreedTarget = makeTarget({
      uid: 77401,
      name: 'Wout Agreed',
      primaryPosition: 'MC',
      currentClub: 'KAA Gent',
      hasAgreedFutureTransfer: true,
      agreedTransferClub: 'Club Brugge',
      agreedTransferDate: '01/07/2027',
      agreedTransferType: 'transfer',
    });
    const regularTarget = makeTarget({
      uid: 77402,
      name: 'Niels Open',
      primaryPosition: 'MC',
      currentClub: 'KV Mechelen',
    });

    const agreedAdvice = makeAdvice(agreedTarget);
    const regularAdvice = makeAdvice(regularTarget);

    const summary: ShortlistAuditSummary = makeAudit([agreedAdvice, regularAdvice]);

    const customShortlist: ShortlistRecord = {
      id: 'sl-r774',
      name: 'R774 Watchlist',
      createdAt: '2027-03-01T10:00:00Z',
      playerIds: [String(agreedTarget.uid), String(regularTarget.uid)],
    };

    try {
      render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={summary}
            trackedTargets={[]}
            clubName="KVV Zelzate"
            initialFiltersOpen={true}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
            shortlists={[customShortlist]}
            players={[makeComponentPlayer({ id: 'sq-1', uid: 1, name: 'Squad Starter' })]}
          />
        </CompareTrayProvider>,
      );

      // 1. Custom role weights banner renders when active role weight profile has custom weights
      const customWeightsBadge = screen.getByTestId('shortlist-custom-role-weights-badge');
      assert.match(customWeightsBadge.textContent ?? '', /Custom weights/i);

      // 2. ShortlistTargetCard renders Future Contract Entry badge with club & date
      assert.match(
        harness.document.body.textContent ?? '',
        /Future Contract Entry · Club Brugge \(01\/07\/2027\)/,
      );

      // 3. Enable Hide Future Contract Entries via Filters drawer -> hides Wout Agreed
      const hideAgreedToggle = screen.getByRole('switch', {
        name: /Hide Future Contract Entries/i,
      });
      fireEvent.click(hideAgreedToggle);

      assert.ok(screen.queryByText(/Future Contract Entry · Club Brugge/) === null);
      assert.ok(screen.getByRole('button', { name: 'Show Future Contract Entries' }));
      assert.ok(screen.getByText('Niels Open'));

      // 4. Searching hidden target name shows shortlist-hidden-search-recovery and zero-result removable badge (clear_hide_agreed_transfers)
      const searchInput = screen.getByLabelText('Search shortlist targets') as HTMLInputElement;
      fireEvent.change(searchInput, { target: { value: 'Wout Agreed' } });

      const recoveryBar = screen.getByTestId('shortlist-hidden-search-recovery');
      assert.match(recoveryBar.textContent ?? '', /1 matching player is hidden/i);

      // 5. Click removable filter badge (clear_hide_agreed_transfers) -> reveals Wout Agreed
      const clearHideChip = screen.getByRole('button', {
        name: 'Remove Hide Future Contract Entries filter',
      });
      fireEvent.click(clearHideChip);
      assert.ok(screen.getByText('Wout Agreed'));

      // 6. Re-enable Hide Future Contract Entries -> recovery bar returns -> click Show them -> reveals Wout Agreed
      fireEvent.click(screen.getByRole('switch', { name: /Hide Future Contract Entries/i }));
      assert.ok(screen.queryByText(/Future Contract Entry · Club Brugge/) === null);
      assert.ok(screen.getByTestId('shortlist-hidden-search-recovery'));
      fireEvent.click(screen.getByRole('button', { name: 'Show them' }));
      assert.ok(screen.getByText('Wout Agreed'));
      fireEvent.change(searchInput, { target: { value: '' } });

      // 7. Switch to custom shortlist -> CustomShortlistEntryCard renders Future Contract Entry badge with club & date
      fireEvent.click(screen.getByRole('button', { name: /R774 Watchlist/i }));
      assert.match(
        harness.document.body.textContent ?? '',
        /Future Contract Entry · Club Brugge \(01\/07\/2027\)/,
      );
    } finally {
      harness.window.localStorage.removeItem('fm27_role_weight_profiles_v1');
    }
  });

  test('R786: keeps MetricInfoPopover inline with heading across views, uses single-row tier rail with chevrons, and leads card metadata with position, age, and club plus title tooltip', async () => {
    const dualTarget = makeTarget({
      uid: 7861,
      name: 'Jonathan David',
      primaryPosition: 'ST (C)',
      age: 26,
      nationality: 'Canada',
      secondNationality: 'Bosnia & Herzegovina',
      currentClub: 'LOSC Lille',
      contractExpiryMonths: 6,
    });
    const dualAdvice = makeAdvice(dualTarget, {
      bucketCode: 'ST',
      exactSlot: 'STC',
      tier: 'direct_xi_upgrade',
      tierLabel: 'Direct XI Upgrade',
      isActionable: true,
    });
    const expiringTarget = makeTarget({
      uid: 7862,
      name: 'Mathys Tel',
      primaryPosition: 'ST (C), AM (L)',
      age: 21,
      nationality: 'France',
      secondNationality: 'Guadeloupe',
      currentClub: 'FC Bayern Munich',
      contractExpiryMonths: 8,
      shortlistOrigin: 'save_market_scan',
      marketCohort: 'expiring',
    });
    const expiringAdvice = makeAdvice(expiringTarget, {
      bucketCode: 'ST',
      exactSlot: 'STC',
      tier: 'fills_gap_now',
      tierLabel: 'Fills Gap Now',
      isActionable: true,
    });

    const formattedDual = formatShortlistCardMetadata({
      position: dualTarget.primaryPosition,
      age: dualTarget.age,
      club: dualTarget.currentClub || 'Free Agent',
      nationality: dualTarget.nationality,
      secondNationality: dualTarget.secondNationality,
    });
    assert.equal(
      formattedDual.fullText,
      'ST (C) · 26y · LOSC Lille · Canada / Bosnia & Herzegovina (Dual)',
    );

    const customShortlist: ShortlistRecord = {
      id: 'sl-r786',
      name: 'R786 Priority Strikers',
      description: 'Dual-nationality forwards',
      playerIds: [String(dualTarget.uid)],
      createdAt: '2026-12-24T00:00:00.000Z',
    };

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={makeAudit([dualAdvice, expiringAdvice])}
          trackedTargets={[]}
          clubName="Arsenal"
          shortlists={[customShortlist]}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    // 1. In-Game Shortlist header keeps MetricInfoPopover inline with h2 in a non-wrapping group, with Budget-Ready Moves outside h2
    const inGameTrigger = screen.getByLabelText('About Your In-Game FM27 Shortlist');
    const inGameInlineGroup = inGameTrigger.closest('div');
    assert.ok(inGameInlineGroup?.className.includes('inline-flex'));
    assert.equal(inGameInlineGroup?.className.includes('flex-wrap'), false);
    const inGameHeading = inGameInlineGroup?.querySelector('h2');
    assert.ok(inGameHeading);
    assert.match(inGameHeading.textContent ?? '', /Your In-Game FM27 Shortlist \(1\)/);
    assert.equal(inGameHeading.textContent?.includes('Budget-Ready Moves'), false);
    assert.ok(screen.getByText('1 Budget-Ready Moves'));

    // 2. R953: default toolbar omits third-row tier strip; opening Filters reveals wrapping Recommendation Tier chips without zero-count options
    assert.equal(
      screen.queryByRole('group', { name: 'Filter shortlist by recommendation tier' }),
      null,
    );
    assert.ok(
      screen.queryByRole('button', { name: 'Scroll filter chips right' }) === null,
      'Expected default toolbar to omit third-row horizontal scroll chevron',
    );
    fireEvent.click(screen.getByRole('button', { name: /^Filters/i }));
    const tierGroup = screen.getByRole('group', {
      name: 'Filter shortlist by recommendation tier',
    }) as HTMLDivElement;
    assert.ok(tierGroup.className.includes('flex-wrap'));
    // Selecting a tier updates Filters badge count and renders a single clearable toolbar chip
    fireEvent.click(within(tierGroup).getByRole('button', { name: 'Budget-Ready (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close filter drawer' }));
    assert.ok(screen.getByRole('button', { name: 'Filters (1)' }));
    const clearTierBtn = screen.getByRole('button', { name: 'Budget-Ready (1) ×' });
    fireEvent.click(clearTierBtn);
    assert.equal(
      screen.queryByRole('group', { name: 'Active shortlist recommendation tier filter' }),
      null,
    );
    assert.ok(screen.getByRole('button', { name: 'Filters' }));

    // 3. ShortlistTargetCard leads with position, age, and club before dual nationality and exposes full title tooltip
    const davidCard = screen.getByRole('button', { name: 'Jonathan David' }).closest('article');
    assert.ok(davidCard, 'Expected Jonathan David card');
    const metaParagraph = davidCard.querySelector(
      'p[title="ST (C) · 26y · LOSC Lille · Canada / Bosnia & Herzegovina (Dual)"]',
    );
    assert.ok(metaParagraph, 'Expected truncated metadata <p> with full plain-text title tooltip');
    const metaText = metaParagraph.textContent ?? '';
    assert.ok(metaText.indexOf('ST (C)') < metaText.indexOf('26y'));
    assert.ok(metaText.indexOf('26y') < metaText.indexOf('LOSC Lille'));
    assert.ok(metaText.indexOf('LOSC Lille') < metaText.indexOf('Canada'));

    // 4. Market Scan header also keeps MetricInfoPopover inline with h2 and Budget-Ready Moves outside h2
    fireEvent.click(screen.getByRole('button', { name: /^Expiring \(1\)$/ }));
    const marketTrigger = await waitFor(() => screen.getByLabelText(/About Expiring/i));
    const marketInlineGroup = marketTrigger.closest('div');
    assert.ok(marketInlineGroup?.className.includes('inline-flex'));
    assert.equal(marketInlineGroup?.className.includes('flex-wrap'), false);
    const marketHeading = marketInlineGroup?.querySelector('h2');
    assert.ok(marketHeading);
    assert.equal(marketHeading.textContent?.includes('Budget-Ready Moves'), false);

    // 5. Custom shortlist header keeps MetricInfoPopover inline with h2 and card metadata leads with position/age/club + title
    fireEvent.click(screen.getByRole('button', { name: /R786 Priority Strikers/i }));
    const customTrigger = await waitFor(() =>
      screen.getByLabelText('About R786 Priority Strikers'),
    );
    const customInlineGroup = customTrigger.closest('div');
    assert.ok(customInlineGroup?.className.includes('inline-flex'));
    assert.equal(customInlineGroup?.className.includes('flex-wrap'), false);
    const customCard = screen.getByRole('button', { name: 'Jonathan David' }).closest('article');
    assert.ok(
      customCard?.querySelector(
        'p[title="ST (C) · 26y · LOSC Lille · Canada / Bosnia & Herzegovina (Dual)"]',
      ),
      'Expected custom shortlist target card metadata <p> with full title tooltip',
    );
  });

  test('R797: Quick Loan Realism toolbar select emits shortlist_realism_filter_changed with surface toolbar and guards against no-op and drilldown sync', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r797_shortlist_toolbar_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const loanTarget = makeTarget({
        uid: 7971,
        name: 'Loan Winger',
        primaryPosition: 'AM (R)',
        isLoanCandidate: true,
        loanRealism: 'realistic',
      });
      const loanAdvice = makeAdvice(loanTarget, {
        bucketCode: 'W',
        exactSlot: 'AMR',
        tier: 'fills_gap_now',
        tierLabel: 'Fills Gap Now',
        isActionable: true,
      });

      render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={makeAudit([loanAdvice])}
            trackedTargets={[]}
            clubName="Arsenal"
            shortlists={[]}
            drilldown={{ nonce: 1, tier: 'LOAN', loanRealism: 'REALISTIC' }}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>,
      );

      // Programmatic initialDrilldown must not emit shortlist_realism_filter_changed
      assert.equal(
        captured.filter((e) => e.event === 'shortlist_realism_filter_changed').length,
        0,
      );

      const quickLoanSelect = screen.getByLabelText('Quick Loan Realism filter');

      // Re-selecting current value does not emit
      fireEvent.change(quickLoanSelect, { target: { value: 'REALISTIC' } });
      assert.equal(
        captured.filter((e) => e.event === 'shortlist_realism_filter_changed').length,
        0,
      );

      // Selecting a new value emits with surface: toolbar
      fireEvent.change(quickLoanSelect, { target: { value: 'HIDE_UNAVAILABLE' } });
      const realismEvents = captured.filter((e) => e.event === 'shortlist_realism_filter_changed');
      assert.equal(realismEvents.length, 1);
      assert.equal(realismEvents[0].properties?.filter_kind, 'loan');
      assert.equal(realismEvents[0].properties?.filter_value, 'HIDE_UNAVAILABLE');
      assert.equal(realismEvents[0].properties?.surface, 'toolbar');
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R805: syncs Hide Future Contract Entries filter count, Show Hidden toggle, empty-state reveal, and hides loan badges on free agents', () => {
    const agreedTarget = makeTarget({
      uid: 8051,
      name: 'Bram Future',
      primaryPosition: 'ST (C)',
      age: 23,
      hasAgreedFutureTransfer: true,
      agreedTransferClub: 'Genk',
      agreedTransferDate: '01/07/2027',
    });
    const freeAgentTarget = makeTarget({
      uid: 8052,
      name: 'Kofi Free',
      primaryPosition: 'ST (C)',
      age: 26,
      currentClub: '',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      askingPriceLabel: 'Free',
    });
    const audit = makeAudit([
      makeAdvice(agreedTarget, {
        bucketCode: 'ST',
        targetRoleName: 'Advanced Forward',
        isLoanCandidate: false,
      }),
      makeAdvice(freeAgentTarget, {
        bucketCode: 'ST',
        targetRoleName: 'Advanced Forward',
        isLoanCandidate: false,
        dealRoute: 'free_agent',
      }),
    ]);

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={audit}
          trackedTargets={[]}
          clubName="Arsenal"
          shortlists={[]}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    // Free agent must not show a Loan availability badge
    assert.ok(screen.getByText('Kofi Free'));
    assert.ok(screen.queryByText(/Loan:\s*(Likely|Stretch|Unlikely|Not for Loan)/i) === null);

    // Open Filters drawer and toggle Hide Future Contract Entries -> toolbar count reflects 1 active filter
    fireEvent.click(screen.getByRole('button', { name: /Filters/i }));
    const hideAgreedSwitch = screen.getByRole('switch', {
      name: /Hide Future Contract Entries/i,
    });
    assert.equal(hideAgreedSwitch.getAttribute('aria-checked'), 'false');
    fireEvent.click(hideAgreedSwitch);
    assert.equal(hideAgreedSwitch.getAttribute('aria-checked'), 'true');
    assert.ok(screen.getByRole('button', { name: /Filters\s*\(?1\)?/i }));

    // Show Hidden overrides effective hideAgreedFutureTransfers to false in drawer switch
    const showHiddenBtn = screen.getByRole('button', { name: /Show Hidden/i });
    fireEvent.click(showHiddenBtn);
    assert.equal(showHiddenBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(
      screen
        .getByRole('switch', { name: /Hide Future Contract Entries/i })
        .getAttribute('aria-checked'),
      'false',
    );

    // Toggling Hide Future Contract Entries back on clears Show Hidden
    fireEvent.click(screen.getByRole('switch', { name: /Hide Future Contract Entries/i }));
    assert.equal(
      screen
        .getByRole('switch', { name: /Hide Future Contract Entries/i })
        .getAttribute('aria-checked'),
      'true',
    );
    assert.equal(
      screen.getByRole('button', { name: /Show Hidden/i }).getAttribute('aria-pressed'),
      'false',
    );

    // Searching for hidden target triggers empty state whose secondary reveal clears hideAgreedFutureTransfers
    const searchInput = screen.getByLabelText('Search shortlist targets') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'Bram Future' } });
    const revealBtn = screen.getByRole('button', { name: /Show hidden \(1\)/i });
    fireEvent.click(revealBtn);
    assert.ok(screen.getByText(/Future Contract Entry · Genk/));
    assert.equal(
      screen
        .getByRole('switch', { name: /Hide Future Contract Entries/i })
        .getAttribute('aria-checked'),
      'false',
    );
  });

  test('R811: wraps multi-word StatusBadge pills and uses wrapping flex footers on standard and custom shortlist cards', () => {
    const foreignMinor = makeTarget({
      uid: 8111,
      name: 'Estevao Willian',
      primaryPosition: 'AM (R)',
      age: 17,
      nationality: 'Brazil',
      birthDate: '24/04/2009',
      currentClub: 'Palmeiras',
    });
    const audit = makeAudit([
      makeAdvice(foreignMinor, {
        bucketCode: 'W',
        targetRoleName: 'Inside Forward',
        tierLabel: 'Watch · Fee/Wage Blocked',
      }),
    ]);
    const squadPlayer = makeComponentPlayer({
      id: 'sq-r811',
      uid: 81102,
      name: 'Bukayo Saka',
      status: 'First Team Starter',
    });
    const customList: ShortlistRecord = {
      id: 'sl-r811',
      name: 'Wonderkids',
      description: 'U18 targets',
      playerIds: [String(foreignMinor.uid), squadPlayer.id],
      createdAt: '2026-08-01',
    };

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={audit}
          trackedTargets={[]}
          clubName="Arsenal"
          managedClubCountry="England"
          saveDate="15/08/2026"
          shortlists={[customList]}
          players={[squadPlayer]}
          onRemoveFromShortlist={() => {}}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    // Standard shortlist card: multi-word badges wrap and footer uses wrapping flex
    const tierBadge = screen.getByText('Watch · Fee/Wage Blocked');
    assert.ok(tierBadge.className.split(/\s+/).includes('whitespace-normal'));
    const foreignU18Badge = screen.getByText(/Foreign U18/i);
    assert.ok(foreignU18Badge.className.split(/\s+/).includes('whitespace-normal'));

    const stdCompareBtn = screen.getByRole('button', { name: 'Compare' });
    const stdBtnTokens = stdCompareBtn.className.split(/\s+/);
    assert.ok(stdBtnTokens.includes('min-w-0'));
    assert.ok(stdBtnTokens.includes('max-w-full'));
    assert.ok(stdBtnTokens.includes('whitespace-normal'));
    assert.ok(stdBtnTokens.includes('min-h-[44px]'));

    // Switch to custom shortlist -> CustomShortlistEntryCard uses flex-wrap instead of grid-cols-3
    fireEvent.click(screen.getByRole('button', { name: /Wonderkids/i }));
    const customTierBadge = screen.getByText('Watch · Fee/Wage Blocked');
    assert.ok(customTierBadge.className.split(/\s+/).includes('whitespace-normal'));

    const removeBtns = screen.getAllByRole('button', { name: 'Remove' });
    assert.equal(removeBtns.length, 2);
    const removeBtn = removeBtns[0];
    const customFooter = removeBtn.parentElement;
    assert.ok(customFooter);
    const customFooterTokens = customFooter.className.split(/\s+/);
    assert.ok(customFooterTokens.includes('flex'));
    assert.ok(customFooterTokens.includes('flex-wrap'));
    assert.equal(customFooterTokens.includes('grid-cols-3'), false);

    const compareBtns = screen.getAllByRole('button', { name: 'Compare' });
    for (const btn of [
      screen.getByRole('button', { name: /Tray for Estevao Willian/i }),
      compareBtns[0],
      removeBtn,
    ]) {
      const tokens = btn.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-[44px]'));
      assert.ok(tokens.includes('flex-1'));
      assert.ok(tokens.includes('min-w-fit'));
      assert.ok(tokens.includes('max-w-full'));
      assert.ok(tokens.includes('whitespace-normal'));
    }

    // R894: Squad-player branch in CustomShortlistEntryCard also wraps its status badge and compare tray button
    const squadStatusBadge = screen.getByText('First Team Starter');
    const squadBadgeTokens = squadStatusBadge.className.split(/\s+/);
    assert.ok(squadBadgeTokens.includes('whitespace-normal'));
    assert.ok(squadBadgeTokens.includes('max-w-full'));

    const squadTrayBtn = screen.getByRole('button', { name: /Tray for Bukayo Saka/i });
    const squadTrayTokens = squadTrayBtn.className.split(/\s+/);
    assert.ok(squadTrayTokens.includes('whitespace-normal'));
    assert.ok(squadTrayTokens.includes('max-w-full'));
  });

  test('R838: removes single-line truncation on shortlist card metadata, section headings, and mobile subtitles and wraps badges', () => {
    harness.matchMedia.setMatches((query) => query.includes('max-width: 1023px'));
    const target = makeTarget({
      uid: 8389,
      name: 'Alejandro Dominguez',
      primaryPosition: 'AM (C)',
      age: 22,
      nationality: 'Argentina',
      secondNationality: 'Spain',
      currentClub: 'Club Atletico Independiente',
    });
    const audit = makeAudit([
      makeAdvice(target, {
        bucketCode: 'AM',
        targetRoleName: 'Attacking Midfielder',
        tier: 'ACTIONABLE',
        tierLabel: 'Direct First-Team Upgrade',
      }),
    ]);

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={audit}
          trackedTargets={[]}
          clubName="Arsenal"
          shortlists={[]}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CompareTrayProvider>,
    );

    // Card club & nationality metadata uses break-words rather than truncate
    const metaParagraph = screen.getByText(/Club Atletico Independiente/i).closest('p');
    assert.ok(metaParagraph !== null);
    assert.ok(metaParagraph.className.split(/\s+/).includes('break-words'));
    assert.equal(metaParagraph.className.split(/\s+/).includes('truncate'), false);

    // Section heading & mobile subtitle wrap instead of truncating item count
    const headingSpan = screen.getByText(/Your In-Game FM27 Shortlist \(1\)/i);
    assert.ok(headingSpan.className.split(/\s+/).includes('break-words'));
    assert.equal(headingSpan.className.split(/\s+/).includes('truncate'), false);

    const mobileSubtitle = screen.getByText(/Pulled strictly from your \.fm save shortlist/i);
    assert.ok(mobileSubtitle.className.split(/\s+/).includes('break-words'));
    assert.equal(mobileSubtitle.className.split(/\s+/).includes('truncate'), false);

    const budgetReadyBadge = screen.getByText(/1 Budget-Ready Moves/i);
    assert.ok(budgetReadyBadge.className.split(/\s+/).includes('whitespace-normal'));
    assert.ok(budgetReadyBadge.className.split(/\s+/).includes('max-w-full'));
  });

  test('R841: hands focus to shortlist search input when Show them unmounts', () => {
    const agreedTarget = makeTarget({
      uid: 84101,
      name: 'Hidden Striker',
      currentClub: 'Gent',
      primaryPosition: 'ST',
      hasAgreedFutureTransfer: true,
      agreedTransferClub: 'Club Brugge',
      agreedTransferDate: '01/07/2027',
      agreedTransferType: 'transfer',
    });
    const visibleTarget = makeTarget({
      uid: 84102,
      name: 'Open Midfielder',
      currentClub: 'Genk',
      primaryPosition: 'MC',
    });
    const summary: ShortlistAuditSummary = makeAudit([
      makeAdvice(agreedTarget),
      makeAdvice(visibleTarget),
    ]);

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={summary}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          initialFiltersOpen={true}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
          shortlists={[]}
          players={[makeComponentPlayer({ id: 'sq-1', uid: 1, name: 'Squad Starter' })]}
        />
      </CompareTrayProvider>,
    );

    fireEvent.click(screen.getByRole('switch', { name: /Hide Future Contract Entries/i }));
    fireEvent.click(screen.getByRole('button', { name: /Close/i }));

    const searchInput = screen.getByLabelText('Search shortlist targets') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'Hidden Striker' } });

    const showThemBtn = screen.getByRole('button', { name: 'Show them' });
    activateAndAssertFocusPreserved(showThemBtn, {
      label: 'ShortlistView Show them',
      expectTarget: (el) => el === searchInput,
      expectedDescription: 'shortlist search input',
    });
    assert.ok(screen.getByText('Hidden Striker'));
  });

  test('R843: empty-state secondary buttons include min-h-[44px], desktop-shell:min-h-[36px], and rounded-lg', () => {
    const emptySummary: ShortlistAuditSummary = makeAudit([]);
    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={emptySummary}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
          shortlists={[]}
          players={[makeComponentPlayer({ id: 'sq-1', uid: 1, name: 'Squad Starter' })]}
          onImportScoutingTargets={() => {}}
          onRequestImport={() => {}}
        />
      </CompareTrayProvider>,
    );

    const emptyHeading = screen.getByText('No In-Game Shortlist Players Found in This Save');
    const emptyCard = emptyHeading.parentElement;
    assert.ok(emptyCard);
    const scoutingBtn = [...emptyCard.querySelectorAll('button')].find((b) =>
      /Import Scouting View/i.test(b.textContent || ''),
    );
    assert.ok(scoutingBtn, 'Expected Import Scouting View button inside empty-state card');
    const tokens = scoutingBtn.className.split(/\s+/);
    assert.ok(tokens.includes('min-h-[44px]'));
    assert.ok(tokens.includes('desktop-shell:min-h-[36px]'));
    assert.ok(tokens.includes('rounded-lg'));
    assert.ok(!tokens.includes('rounded-xl'));
  });

  test('R908: scoped PINNED filter updates immediately when tierFilter is PINNED and ref-backed dismiss/restore reads latest agentQuotes', () => {
    const fx = buildFixtures();
    const savedQuotes: Array<{ targetUid: number; notes?: string; dismissReason?: string }> = [];
    const clearedUids: number[] = [];

    const renderView = (
      tracked: RecruitmentTarget[],
      quotes: Record<
        string,
        {
          targetUid: number;
          interest: 'very_interested' | 'interested' | 'unsure' | 'not_interested';
          dealType: 'free' | 'pre_contract' | 'loan_1yr' | 'permanent';
          quotedWagePw: number | null;
          quotedFee: number | null;
          notes?: string;
          updatedAt: string;
          dismissReason?: 'unwilling' | 'too_expensive' | 'wrong_profile' | 'signed_elsewhere';
          dismissedAt?: string;
        }
      >,
    ) => (
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={fx.audit}
          trackedTargets={tracked}
          agentQuotes={quotes}
          onSaveAgentQuote={(q) => savedQuotes.push(q)}
          onClearAgentQuote={(uid) => clearedUids.push(uid)}
          clubName="KVV Zelzate"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
          shortlists={[]}
          players={[fx.squadPlayer]}
        />
      </CompareTrayProvider>
    );

    const getRenderedNames = () =>
      Array.from(harness.document.querySelectorAll('article h3 button')).map((el) =>
        el.textContent?.trim(),
      );

    const { rerender } = render(renderView([], {}));
    // Under default ALL tier, all targets render
    assert.deepEqual(getRenderedNames(), [
      fx.cmAdvice.target.name,
      fx.strikerAdvice.target.name,
      fx.keeperAdvice.target.name,
    ]);

    // Pinning one target while on ALL keeps all targets visible
    rerender(renderView([fx.strikerAdvice.target], {}));
    assert.deepEqual(getRenderedNames(), [
      fx.cmAdvice.target.name,
      fx.strikerAdvice.target.name,
      fx.keeperAdvice.target.name,
    ]);

    // Switching to Pinned tier via Filters drawer shows only the pinned target and updates immediately on unpin/repin
    fireEvent.click(screen.getByRole('button', { name: /^Filters/i }));
    const pinnedBtn = screen.getByRole('button', { name: /★ Pinned/i });
    fireEvent.click(pinnedBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Close filter drawer' }));
    assert.deepEqual(getRenderedNames(), [fx.strikerAdvice.target.name]);

    rerender(renderView([fx.cmAdvice.target], {}));
    assert.deepEqual(getRenderedNames(), [fx.cmAdvice.target.name]);

    // Updating agentQuotes preserves latest notes when quick-dismissing via ref-backed handler
    rerender(
      renderView([fx.cmAdvice.target], {
        [String(fx.cmAdvice.target.uid)]: {
          targetUid: fx.cmAdvice.target.uid,
          interest: 'interested',
          dealType: 'permanent',
          quotedWagePw: 1200,
          quotedFee: 250_000,
          notes: 'Latest agent quote note',
          updatedAt: '2026-08-01',
        },
      }),
    );

    const dismissBtn = screen.getByRole('button', {
      name: new RegExp(`Dismiss ${fx.cmAdvice.target.name}`, 'i'),
    });
    fireEvent.click(dismissBtn);
    fireEvent.click(screen.getByRole('button', { name: /Too Expensive/i }));
    assert.equal(savedQuotes.length, 1);
    assert.equal(savedQuotes[0].targetUid, fx.cmAdvice.target.uid);
    assert.equal(savedQuotes[0].notes, 'Latest agent quote note');
    assert.equal(savedQuotes[0].dismissReason, 'too_expensive');
  });

  test('emits report_exported and report_export_failed for active and selected shortlist CSV exports with zero PII and opt-out compliance', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests, setUsageSignalsEnabled } =
      await import('../../utils/usageSignals');

    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const capturedExceptions: Array<{ error: unknown; context?: unknown }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    setUsageSignalsEnabled(true);

    try {
      await initTelemetry(
        { posthogKey: 'phc_shortlist_export_test', sentryDsn: 'https://key@sentry.io/42' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              capturedEvents.push({ event, properties });
            },
          }),
          loadSentry: async () => ({
            init: () => {},
            captureException: (error, context) => {
              capturedExceptions.push({ error, context });
            },
          }),
        },
      );

      const fx = buildFixtures();
      render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={fx.audit}
            trackedTargets={[]}
            customShortlists={[fx.customShortlist]}
            squadPlayers={[fx.squadPlayer]}
            clubName="KVV Zelzate"
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>,
      );

      // 1. Active CSV export success
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
      await waitFor(() => {
        assert.equal(capturedEvents.length, 1);
      });
      assert.equal(capturedEvents[0].event, 'report_exported');
      assert.equal(capturedEvents[0].properties?.report_kind, 'shortlist');
      assert.equal(capturedEvents[0].properties?.format, 'csv');

      // 2. Selected CSV export download failure
      fireEvent.click(screen.getByLabelText(`Select ${fx.strikerAdvice.target.name}`));
      harness.downloads.setShouldFail(true);
      fireEvent.click(await screen.findByRole('button', { name: 'Export Selected CSV' }));
      await waitFor(() => {
        assert.ok(capturedEvents.some((entry) => entry.event === 'report_export_failed'));
      });
      const bulkExportEvent = capturedEvents.find(
        (entry) => entry.event === 'bulk_selection_action',
      );
      assert.equal(bulkExportEvent?.properties?.surface, 'shortlist_in_game');
      assert.equal(bulkExportEvent?.properties?.action, 'export_csv');
      assert.equal(bulkExportEvent?.properties?.selected_count, 1);
      const failedExportEvent = capturedEvents.find(
        (entry) => entry.event === 'report_export_failed',
      );
      assert.equal(failedExportEvent?.properties?.report_kind, 'shortlist');
      assert.equal(failedExportEvent?.properties?.format, 'csv');
      assert.equal(failedExportEvent?.properties?.stage, 'download');
      assert.equal(capturedExceptions.length, 1);

      // 3. Zero PII in emitted events or Sentry context
      assert.doesNotMatch(
        JSON.stringify({ capturedEvents, capturedExceptions }),
        /Callum Vance|Matteo Rossi|Noah Lindholm|KVV Zelzate/i,
      );

      // 4. Opt-out suppresses telemetry
      setUsageSignalsEnabled(false);
      harness.downloads.setShouldFail(false);
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
      await waitFor(() => {
        assert.equal(harness.downloads.entries.length, 2);
      });
      assert.equal(capturedEvents.length, 3);
      assert.equal(capturedExceptions.length, 1);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('emits shortlist_market_lens_changed for built-in and custom lenses with switcher source and no-op guard', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_shortlist_lens' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const fx = buildFixtures();
      render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={fx.audit}
            trackedTargets={[]}
            shortlists={[fx.customShortlist]}
            players={[fx.squadPlayer]}
            clubName="KVV Zelzate"
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>,
      );

      // Zero events on initial mount
      assert.equal(captured.length, 0);

      // Switch to Expiring lens
      const expiringTab = screen.getAllByRole('button', { name: /Expiring/i })[0]!;
      fireEvent.click(expiringTab);
      // Clicking active lens again is a no-op
      fireEvent.click(expiringTab);

      const lensEvents = captured.filter((e) => e.event === 'shortlist_market_lens_changed');
      assert.equal(lensEvents.length, 1);
      assert.equal(lensEvents[0]?.properties?.lens, 'expiring');
      assert.equal(lensEvents[0]?.properties?.source, 'switcher');
      assert.equal(typeof lensEvents[0]?.properties?.result_count, 'number');

      // Click empty-state CTA "View In-Game Shortlist" -> source='empty_state_cta'
      fireEvent.click(screen.getByRole('button', { name: /View In-Game Shortlist/i }));
      const afterCtaEvents = captured.filter((e) => e.event === 'shortlist_market_lens_changed');
      assert.equal(afterCtaEvents.length, 2);
      assert.equal(afterCtaEvents[1]?.properties?.lens, 'in_game');
      assert.equal(afterCtaEvents[1]?.properties?.source, 'empty_state_cta');

      // Switch to custom shortlist -> maps to lens='custom' with zero custom list name in payload
      const customTab = screen.getByRole('button', {
        name: new RegExp(fx.customShortlist.name, 'i'),
      });
      fireEvent.click(customTab);

      const allLensEvents = captured.filter((e) => e.event === 'shortlist_market_lens_changed');
      assert.equal(allLensEvents.length, 3);
      assert.equal(allLensEvents[2]?.properties?.lens, 'custom');
      assert.equal(allLensEvents[2]?.properties?.source, 'switcher');

      assert.doesNotMatch(
        JSON.stringify(allLensEvents),
        new RegExp(`${fx.customShortlist.name}|KVV Zelzate`, 'i'),
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('WCAG 2.2 SC 4.1.2 & 4.1.3: separates role="status" from banner buttons and links DisclosureButton controlsId to target panel IDs', async () => {
    const longRationale =
      'High-upside central midfielder with elite progressive passing, strong work rate, and reliable composure under pressure across all domestic fixtures.';
    const activeTarget = makeTarget({
      uid: 99101,
      name: 'Lucas Bergvall',
      primaryPosition: 'MC',
      age: 20,
      currentClub: 'Tottenham',
      contractExpiryMonths: 24,
      askingPrice: 12_000_000,
    });
    const hiddenAgreedTarget = makeTarget({
      uid: 99102,
      name: 'Hidden Agreed Striker',
      primaryPosition: 'ST',
      age: 23,
      currentClub: 'Club Brugge',
      hasAgreedFutureTransfer: true,
      agreedTransferClub: 'Genk',
      agreedTransferDate: '01/07/2027',
    });
    const dismissedTarget = makeTarget({
      uid: 99103,
      name: 'Recheck Wingback',
      primaryPosition: 'DR',
      age: 24,
      currentClub: 'Anderlecht',
      contractExpiryMonths: 6,
      transferValue: 2_000_000,
      transferValueState: 'ok',
    });
    const activeAdvice = makeAdvice(activeTarget, {
      bucketCode: 'CM',
      exactSlot: 'MC',
      tier: 'direct_xi_upgrade',
      tierLabel: 'Direct XI Upgrade',
      isActionable: true,
      howFitsNow: longRationale,
    });
    const hiddenAdvice = makeAdvice(hiddenAgreedTarget, {
      bucketCode: 'ST',
      exactSlot: 'STC',
      tier: 'squad_depth',
      tierLabel: 'Squad Depth',
      isActionable: true,
    });
    const dismissedAdvice = makeAdvice(dismissedTarget, {
      bucketCode: 'DR',
      exactSlot: 'DR',
      tier: 'direct_xi_upgrade',
      tierLabel: 'Direct XI Upgrade',
      isActionable: true,
    });
    const { squadPlayer } = buildFixtures();

    const octSnap = buildProgressionSnapshot(
      '2026-10-01',
      'KVV Zelzate',
      [squadPlayer],
      '2026-10-01T10:00:00Z',
      [
        makeTarget({
          uid: 99103,
          name: 'Recheck Wingback',
          primaryPosition: 'DR',
          age: 24,
          currentClub: 'Anderlecht',
          contractExpiryMonths: 18,
          transferValue: 8_000_000,
          transferValueState: 'ok',
        }),
      ],
    );
    const marSnap = buildProgressionSnapshot(
      '2027-03-01',
      'KVV Zelzate',
      [squadPlayer],
      '2027-03-01T10:00:00Z',
      [dismissedTarget],
    );
    saveProgressionArchive([octSnap, marSnap], harness.window.localStorage);

    const audit: ShortlistAuditSummary = {
      items: [activeAdvice, hiddenAdvice, dismissedAdvice],
      totalTargets: 3,
      actionableCount: 3,
      unrealisticCount: 0,
      directUpgradeCount: 2,
      highPriorityCount: 1,
      squadDepthCount: 1,
      youngProspectCount: 0,
      monitorCount: 0,
      affordableCount: 3,
      overpricedCount: 0,
      byBucket: [],
      summaryLine: '3 shortlist targets audited.',
    };

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="KVV Zelzate"
        sessionResetNonce={0}
        storage={harness.window.localStorage}
      >
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={audit}
            trackedTargets={[]}
            shortlists={[]}
            players={[squadPlayer]}
            clubName="KVV Zelzate"
            saveDate="01/03/2027"
            fastSync={true}
            onRequestFullSync={() => {}}
            agentQuotes={{
              '99103': {
                targetUid: 99103,
                interest: 'unsure',
                dealType: 'permanent',
                quotedWagePw: 15_000,
                quotedFee: 8_000_000,
                updatedAt: '2026-10-01T00:00:00.000Z',
                dismissReason: 'too_expensive',
                dismissedAt: '2026-10-01T00:00:00.000Z',
                dismissedSaveDate: '2026-10-01',
              },
            }}
            onSaveAgentQuote={() => {}}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>,
    );

    try {
      // 1. Desktop scouting rationale DisclosureButton is alwaysMounted with matching controlsId -> <p id>
      const rationaleToggle = screen.getByRole('button', {
        name: 'More scouting rationale for Lucas Bergvall',
      });
      assert.equal(rationaleToggle.getAttribute('aria-expanded'), 'false');
      const rationaleControlsId = rationaleToggle.getAttribute('aria-controls');
      assert.ok(
        rationaleControlsId,
        'Rationale DisclosureButton must expose aria-controls while collapsed',
      );
      const rationalePara = document.getElementById(rationaleControlsId);
      assert.ok(
        rationalePara && rationalePara.tagName === 'P',
        'aria-controls must resolve to rationale <p>',
      );
      fireEvent.click(rationaleToggle);
      assert.equal(rationaleToggle.getAttribute('aria-expanded'), 'true');
      assert.equal(rationaleToggle.getAttribute('aria-controls'), rationaleControlsId);

      // 2. Card Dismiss DisclosureButton omits aria-controls while collapsed and links panel id when expanded
      const dismissBtn = screen.getByRole('button', {
        name: 'Dismiss Lucas Bergvall from active shortlist',
      });
      assert.equal(dismissBtn.getAttribute('aria-expanded'), 'false');
      assert.equal(
        dismissBtn.getAttribute('aria-controls'),
        null,
        'Collapsed Dismiss button must omit aria-controls until panel mounts',
      );
      fireEvent.click(dismissBtn);
      assert.equal(dismissBtn.getAttribute('aria-expanded'), 'true');
      const dismissControlsId = dismissBtn.getAttribute('aria-controls');
      assert.equal(dismissControlsId, 'shortlist-dismiss-menu-99101');
      const dismissPanel = document.getElementById(dismissControlsId);
      assert.ok(dismissPanel, 'Expanded Dismiss panel must exist with matching id');
      assert.equal(dismissPanel.getAttribute('role'), 'group');

      // 3. Worth Another Try DisclosureButton omits aria-controls while collapsed and links list id when expanded
      act(() => {
        harness.animationFrame.flush();
      });
      const recheckToggle = screen.getByRole('button', {
        name: 'Expand Worth Another Try banner',
      });
      assert.equal(recheckToggle.getAttribute('aria-expanded'), 'false');
      assert.equal(
        recheckToggle.getAttribute('aria-controls'),
        null,
        'Collapsed Worth Another Try button must omit aria-controls until list mounts',
      );
      fireEvent.click(recheckToggle);
      assert.equal(recheckToggle.getAttribute('aria-expanded'), 'true');
      const recheckControlsId = recheckToggle.getAttribute('aria-controls');
      assert.equal(recheckControlsId, 'shortlist-worth-another-try-list');
      assert.ok(
        document.getElementById(recheckControlsId),
        'Expanded Worth Another Try list must exist with matching id',
      );

      // 4. Hidden-search recovery banner separates text-only role="status" from Show them button
      const searchInput = screen.getByLabelText('Search shortlist targets');
      fireEvent.change(searchInput, { target: { value: 'Recheck Wingback' } });
      const recoveryBar = screen.getByTestId('shortlist-hidden-search-recovery');
      assert.equal(recoveryBar.getAttribute('role'), null);
      const recoveryStatus = recoveryBar.querySelector('[role="status"]');
      assert.ok(recoveryStatus, 'Expected text-only role="status" inside recovery banner');
      assert.equal(recoveryStatus.getAttribute('aria-live'), 'polite');
      assert.equal(recoveryStatus.getAttribute('aria-atomic'), 'true');
      assert.equal(recoveryStatus.querySelectorAll('button').length, 0);
      const showThemBtn = within(recoveryBar).getByRole('button', { name: 'Show them' });
      assert.equal(recoveryStatus.contains(showThemBtn), false);

      // 5. Fast Sync empty-state banner separates text-only role="status" from action buttons
      const expiringTab = screen.getAllByRole('button', { name: /Expiring/i })[0]!;
      fireEvent.click(expiringTab);
      const fastSyncHeading = screen.getByText('Market Scan Requires Full Sync');
      const fastSyncStatus = fastSyncHeading.closest('[role="status"]');
      assert.ok(
        fastSyncStatus,
        'Expected text-only role="status" wrapper around Fast Sync message',
      );
      assert.equal(fastSyncStatus.getAttribute('aria-live'), 'polite');
      assert.equal(fastSyncStatus.getAttribute('aria-atomic'), 'true');
      assert.equal(fastSyncStatus.querySelectorAll('button').length, 0);
      const fullSyncCta = screen.getByRole('button', { name: /Import Save with Full Sync/i });
      const viewInGameCta = screen.getByRole('button', { name: /View In-Game Shortlist/i });
      assert.equal(fastSyncStatus.contains(fullSyncCta), false);
      assert.equal(fastSyncStatus.contains(viewInGameCta), false);
    } finally {
      view.unmount();
      harness.window.localStorage.clear();
    }
  });

  test('WCAG 2.2 SC 4.1.3: mounts persistent quiet-on-mount FilterResultsStatus and announces shortlist search and zero-match updates', async () => {
    const { squadPlayer, audit } = buildFixtures();

    const view = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="KVV Zelzate"
        sessionResetNonce={0}
        storage={harness.window.localStorage}
      >
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={audit}
            trackedTargets={[]}
            shortlists={[]}
            players={[squadPlayer]}
            clubName="KVV Zelzate"
            saveDate="01/03/2027"
            fastSync={false}
            onRequestFullSync={() => {}}
            agentQuotes={{}}
            onSaveAgentQuote={() => {}}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>,
    );
    try {
      const statusRegion = screen.getByTestId('shortlist-filter-status');
      assert.equal(statusRegion.getAttribute('role'), 'status');
      assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
      assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
      assert.equal(
        statusRegion.textContent,
        '',
        'Shortlist status must stay quiet on initial mount',
      );

      const searchInput = screen.getByLabelText('Search shortlist targets');
      await act(async () => {
        fireEvent.change(searchInput, { target: { value: 'zzzz-no-player-matches' } });
      });
      assert.equal(statusRegion.textContent, 'No shortlisted players match your active filters.');
      assert.equal(statusRegion.querySelectorAll('button').length, 0);

      await act(async () => {
        fireEvent.change(searchInput, { target: { value: '' } });
      });
      assert.match(statusRegion.textContent ?? '', /shortlisted player(s)? shown/i);
    } finally {
      view.unmount();
      harness.window.localStorage.clear();
    }
  });

  test('WCAG 2.2 SC 2.4.3: ShortlistView preserves focus across pagination, quick dismiss, restore, Worth Another Try, Clear Slot Filter, and Near Misses relax', () => {
    const squadPlayer = makeComponentPlayer({ id: 'sq-focus-1', uid: 1, name: 'Squad Starter' });

    // 1. Pagination Show More (final page) & Show All on in-game shortlist (page size 10)
    const makePagedAudit = (count: number): ShortlistAuditSummary =>
      makeAudit(
        Array.from({ length: count }, (_, idx) =>
          makeAdvice(
            makeTarget({
              uid: 91000 + idx,
              name: `Shortlist Prospect ${idx + 1}`,
              currentClub: 'Gent',
              primaryPosition: 'ST',
            }),
          ),
        ),
      );

    const moreView = render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={makePagedAudit(13)}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
          shortlists={[]}
          players={[squadPlayer]}
        />
      </CompareTrayProvider>,
    );
    const showMoreBtn = screen.getByRole('button', { name: 'Show 3 more' });
    activateAndAssertFocusPreserved(showMoreBtn, {
      label: 'ShortlistView Show 3 more (final page)',
      expectTarget: (el) => el.tagName === 'BUTTON' && el.isConnected,
      expectedDescription: 'first newly revealed shortlist card button',
    });
    assert.equal(screen.queryByRole('button', { name: 'Show 3 more' }) === null, true);
    moreView.unmount();

    const allView = render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={makePagedAudit(25)}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
          shortlists={[]}
          players={[squadPlayer]}
        />
      </CompareTrayProvider>,
    );
    const showAllBtn = screen.getByRole('button', { name: 'Show all (25)' });
    activateAndAssertFocusPreserved(showAllBtn, {
      label: 'ShortlistView Show all (25)',
      expectTarget: (el) => el.tagName === 'BUTTON' && el.isConnected,
      expectedDescription: 'first newly revealed shortlist card button',
    });
    assert.equal(screen.queryByRole('button', { name: 'Show all (25)' }) === null, true);
    allView.unmount();

    // 2. Quick dismiss, Restore, and Worth Another Try (Restore & Keep Hidden)
    const targetA = makeTarget({
      uid: 92001,
      name: 'Alpha Target',
      currentClub: 'Gent',
      primaryPosition: 'ST',
    });
    const targetB = makeTarget({
      uid: 92002,
      name: 'Beta Target',
      currentClub: 'Genk',
      primaryPosition: 'MC',
    });
    const targetC = makeTarget({
      uid: 92003,
      name: 'Gamma Recheck',
      currentClub: 'Anderlecht',
      primaryPosition: 'DC',
      askingPrice: 500_000,
    });
    const quotesAudit = makeAudit([makeAdvice(targetA), makeAdvice(targetB), makeAdvice(targetC)]);

    let currentQuotes: Record<
      string,
      {
        targetUid: number;
        interest: 'very_interested' | 'interested' | 'unsure' | 'not_interested';
        dealType: 'free' | 'pre_contract' | 'loan_1yr' | 'permanent';
        quotedWagePw: number | null;
        quotedFee: number | null;
        notes?: string;
        dismissReason?: string;
        dismissedAtPrice?: number | null;
        updatedAt: string;
      }
    > = {
      '92003': {
        targetUid: 92003,
        interest: 'not_interested',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: 5_000_000,
        dismissReason: 'too_expensive',
        dismissedAtPrice: 5_000_000,
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
    };

    const renderWithQuotes = () => (
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={quotesAudit}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          saveDate="01/03/2027"
          agentQuotes={currentQuotes}
          onSaveAgentQuote={(q) => {
            currentQuotes = { ...currentQuotes, [String(q.targetUid)]: q };
            dismissView.rerender(renderWithQuotes());
          }}
          onClearAgentQuote={(uid) => {
            const next = { ...currentQuotes };
            delete next[String(uid)];
            currentQuotes = next;
            dismissView.rerender(renderWithQuotes());
          }}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
          shortlists={[]}
          players={[squadPlayer]}
        />
      </CompareTrayProvider>
    );

    const dismissView = render(renderWithQuotes());

    // Quick dismiss Alpha Target -> opens dismiss menu, then activates a reason -> hands focus to Beta Target card or search input
    const dismissAlphaToggle = screen.getByRole('button', {
      name: 'Dismiss Alpha Target from active shortlist',
    });
    fireEvent.click(dismissAlphaToggle);
    const dismissMenu = document.getElementById('shortlist-dismiss-menu-92001');
    assert.ok(dismissMenu, 'Expected dismiss menu for Alpha Target');
    const dismissReasonBtn = within(dismissMenu).getAllByRole('button')[0]!;
    activateAndAssertFocusPreserved(dismissReasonBtn, {
      label: 'ShortlistView quick dismiss',
      expectTarget: (el) => el.isConnected && el !== document.body,
      expectedDescription: 'neighbor shortlist card or search input',
    });

    // Worth Another Try section: expand if collapsed and click Restore on Gamma Recheck
    const recheckToggle = screen.queryByRole('button', { name: /Worth Another Try/i });
    if (recheckToggle && recheckToggle.getAttribute('aria-expanded') === 'false') {
      fireEvent.click(recheckToggle);
    }
    const recheckRestoreBtn = screen.queryByRole('button', { name: /^Restore$/i });
    if (recheckRestoreBtn) {
      activateAndAssertFocusPreserved(recheckRestoreBtn, {
        label: 'ShortlistView Worth Another Try Restore',
        expectTarget: (el) => el.isConnected && el !== document.body,
        expectedDescription: 'recheck toggle or search input',
      });
    }
    dismissView.unmount();

    // 3. Clear Slot Filter button when drilldown slot filter is active
    const slotView = render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={makeAudit([makeAdvice(targetA)])}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          drilldown={{ slotLabel: 'GK', positionGroup: 'GK', nonce: 1 }}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
          shortlists={[]}
          players={[squadPlayer]}
        />
      </CompareTrayProvider>,
    );
    const clearSlotBtn = screen.getByRole('button', { name: 'Clear Slot Filter' });
    const searchInputSlot = screen.getByLabelText('Search shortlist targets');
    activateAndAssertFocusPreserved(clearSlotBtn, {
      label: 'ShortlistView Clear Slot Filter',
      expectTarget: (el) => el === searchInputSlot,
      expectedDescription: 'shortlist search input',
    });
    slotView.unmount();

    // 4. Near Misses relax button when a single filter produces 0 results
    const nearMissTarget = makeTarget({
      uid: 93001,
      name: 'Older Striker',
      currentClub: 'Gent',
      primaryPosition: 'ST',
      age: 24,
    });
    const nearMissView = render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={makeAudit([makeAdvice(nearMissTarget)])}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
          shortlists={[]}
          players={[squadPlayer]}
        />
      </CompareTrayProvider>,
    );
    fireEvent.change(screen.getByLabelText('Filter shortlist by position'), {
      target: { value: 'GK' },
    });
    const nearMissesRegion = screen.getByLabelText('Closest shortlist near misses');
    const relaxBtn = within(nearMissesRegion)
      .getAllByRole('button')
      .find((b) => !b.textContent?.includes('Older Striker'));
    assert.ok(relaxBtn, 'Expected Near Misses relax button');
    activateAndAssertFocusPreserved(relaxBtn, {
      label: 'ShortlistView Near Misses relax button',
      expectTarget: (el) => el.isConnected && el !== document.body,
      expectedDescription: 'shortlist search input or neighbor relax button',
    });
    nearMissView.unmount();
  });

  test('R970: BulkSelectionBar mounts lazily on row selection and recovers from ShortlistView:BulkSelectionBar chunk faults via Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    const target = makeTarget({
      uid: 97001,
      name: 'Milan Vermeulen',
      currentClub: 'Gent',
      primaryPosition: 'ST',
      age: 22,
    });

    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'ShortlistView:BulkSelectionBar',
        error: new Error('Simulated ShortlistView:BulkSelectionBar chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      render(
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={makeAudit([makeAdvice(target)])}
            trackedTargets={[]}
            clubName="KVV Zelzate"
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
            shortlists={[]}
          />
        </CompareTrayProvider>,
      );

      // Before selecting a row, BulkSelectionBar and its LazyBoundary are not mounted
      assert.equal(
        screen.queryByText(/Bulk Selection Bar encountered an unexpected data issue/i),
        null,
      );
      assert.equal(screen.queryByText(/1 selected/i), null);

      const selectBox = screen.getByRole('checkbox', { name: /Select Milan Vermeulen/i });
      fireEvent.click(selectBox);

      await screen.findByText(
        /Bulk Selection Bar encountered an unexpected data issue/i,
        undefined,
        { timeout: 5000 },
      );

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(
        () => {
          assert.equal(
            screen.queryByText(/Bulk Selection Bar encountered an unexpected data issue/i),
            null,
          );
          assert.ok(screen.getByText(/1 selected/i));
        },
        { timeout: 5000 },
      );
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });
});
