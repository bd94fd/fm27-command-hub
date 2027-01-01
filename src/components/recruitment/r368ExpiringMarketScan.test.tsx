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
} from '../../test/domTestHarness';
import { CurrencyProvider } from '../../context/CurrencyContext';
import { CompareTrayProvider } from '../../context/CompareTrayContext';
import { makeComponentSquad } from '../../test/componentFixtures';
import type { ShortlistRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import { evaluateInGameShortlist } from '../../utils/shortlistAdviceEngine';
import { buildSquadTransferAudit } from '../../utils/transferAudit';
import {
  countShortlistBosman6m,
  countShortlistQuickFilters,
  findShortlistNearMisses,
  isShortlistBosman6m,
  matchesShortlistTierFilter,
} from '../../utils/shortlistFilterEngine';
import {
  EXPIRING_MARKET_LIST_ID,
  IN_GAME_SHORTLIST_ID,
  ShortlistSwitcherStrip,
} from './ShortlistSwitcherStrip';
import { ShortlistView } from './ShortlistView';

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string },
): RecruitmentTarget {
  return {
    age: 24,
    nationality: 'FRA',
    primaryPosition: 'DL',
    currentClub: 'Olympique de Marseille',
    shortlistOrigin: 'in_game_shortlist',
    currentWagePw: 32_000,
    transferValue: 8_000_000,
    transferValueState: 'ok',
    demandedWageEur: 35_000,
    contractExpiryMonths: 18,
    isFreeAgent: false,
    personality: 'Consistent',
    secondaryPositions: [],
    attributes: {
      pace: 15,
      acceleration: 15,
      passing: 14,
      vision: 14,
      decisions: 14,
      stamina: 15,
      tackling: 14,
      positioning: 14,
      dribbling: 14,
      workRate: 15,
    },
    ...overrides,
  };
}

function buildTestAudit(targets: RecruitmentTarget[]) {
  const squad = makeComponentSquad();
  const finances = {
    balance: 15_000_000,
    wageBudgetWeekly: 400_000,
    wagePayrollWeekly: 320_000,
    transferBudgetRemaining: 12_000_000,
    currencySymbol: '£' as const,
  };
  const transferAudit = buildSquadTransferAudit(squad, '2027-01-15', finances);
  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit: transferAudit,
    transferBudgetRemaining: finances.transferBudgetRemaining,
  });
  return { squad, shortlistAudit };
}

describe('R368: Expiring Market filter engine, switcher strip, and ShortlistView UI', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('shortlistFilterEngine supports BOSMAN_6M matching, quick counts, and near misses', () => {
    const { shortlistAudit } = buildTestAudit([
      makeTarget({
        uid: 10,
        name: 'Quentin Merlin',
        shortlistOrigin: 'save_market_scan',
        contractExpiryMonths: 5,
      }),
      makeTarget({
        uid: 11,
        name: 'Jonathan David',
        primaryPosition: 'ST',
        currentClub: 'Free Agent',
        shortlistOrigin: 'save_market_scan',
        isFreeAgent: true,
        contractExpiryMonths: 0,
      }),
      makeTarget({
        uid: 12,
        name: 'Morten Frendrup',
        shortlistOrigin: 'save_market_scan',
        contractExpiryMonths: 10,
      }),
    ]);

    const bosman = shortlistAudit.items.find((i) => i.target.uid === 10)!;
    const freeAgent = shortlistAudit.items.find((i) => i.target.uid === 11)!;
    const expiring10m = shortlistAudit.items.find((i) => i.target.uid === 12)!;

    assert.equal(isShortlistBosman6m(bosman), true);
    assert.equal(isShortlistBosman6m(freeAgent), false);
    assert.equal(isShortlistBosman6m(expiring10m), false);

    assert.equal(matchesShortlistTierFilter(bosman, 'BOSMAN_6M', []), true);
    assert.equal(matchesShortlistTierFilter(freeAgent, 'BOSMAN_6M', []), false);
    assert.equal(matchesShortlistTierFilter(expiring10m, 'BOSMAN_6M', []), false);

    const counts = countShortlistQuickFilters([bosman, freeAgent, expiring10m]);
    assert.deepEqual(counts, { freeAgents: 1, expiring12m: 2 });
    assert.equal(countShortlistBosman6m([bosman, freeAgent, expiring10m]), 1);

    const nearMisses = findShortlistNearMisses({
      allItems: [expiring10m],
      matchedItems: [],
      tierFilter: 'BOSMAN_6M',
      posFilter: 'ALL',
      search: '',
      trackedTargets: [],
    });
    assert.equal(nearMisses.length, 1);
    assert.match(nearMisses[0].missedReasons[0], /10m left \(filter: ≤6m\)/);
  });

  test('ShortlistSwitcherStrip renders Expiring Market pill with count next to In-Game Shortlist', () => {
    const selected: string[] = [];
    render(
      <ShortlistSwitcherStrip
        inGameCount={14}
        expiringMarketCount={148}
        shortlists={[]}
        activeListId={IN_GAME_SHORTLIST_ID}
        onSelectList={(id) => selected.push(id)}
      />,
    );

    const inGameBtn = screen.getByRole('button', { name: 'In-Game Shortlist (14)' });
    const marketBtn = screen.getByRole('button', { name: 'Expiring (148)' });
    assert.equal(inGameBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(marketBtn.getAttribute('aria-pressed'), 'false');

    fireEvent.click(marketBtn);
    assert.deepEqual(selected, [EXPIRING_MARKET_LIST_ID]);
  });

  test('ShortlistView partitions Expiring Market targets, filters by Bosman <=6m / Free Agents, and supports Compare, Pin, and Import', () => {
    const inGameTarget = makeTarget({
      uid: 100,
      name: 'In-Game Prospect',
      shortlistOrigin: 'in_game_shortlist',
      contractExpiryMonths: 24,
    });
    const bosmanTarget = makeTarget({
      uid: 201,
      name: 'Quentin Merlin',
      shortlistOrigin: 'save_market_scan',
      contractExpiryMonths: 5,
    });
    const freeAgentTarget = makeTarget({
      uid: 202,
      name: 'Jonathan David',
      primaryPosition: 'ST',
      currentClub: 'Free Agent',
      shortlistOrigin: 'save_market_scan',
      isFreeAgent: true,
      contractExpiryMonths: 0,
    });
    const exp12Target = makeTarget({
      uid: 203,
      name: 'Morten Frendrup',
      shortlistOrigin: 'save_market_scan',
      contractExpiryMonths: 10,
    });

    const { squad, shortlistAudit: audit } = buildTestAudit([
      inGameTarget,
      bosmanTarget,
      freeAgentTarget,
      exp12Target,
    ]);

    const compared: RecruitmentTarget[] = [];
    const pinned: RecruitmentTarget[] = [];
    const customLists: ShortlistRecord[] = [
      {
        id: 'list-1',
        name: 'Summer Wingbacks',
        description: 'Left-sided depth',
        playerIds: ['201'],
        createdAt: '2027-01-01',
      },
    ];

    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={audit}
            trackedTargets={[]}
            shortlists={customLists}
            players={squad}
            clubName="Brighton"
            fastSync={false}
            onImportScoutingTargets={() => true}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={(t) => {
              if (t) compared.push(t);
            }}
            handleToggleTrack={(t) => pinned.push(t)}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    // Default In-Game Shortlist view shows only in-game target, not market scan targets
    assert.ok(screen.getByText('In-Game Prospect'));
    assert.equal(Boolean(screen.queryByText('Quentin Merlin')), false);
    assert.ok(screen.getByRole('button', { name: 'In-Game Shortlist (1)' }));
    assert.ok(screen.getByRole('button', { name: 'Expiring (3)' }));

    // Switch to Expiring
    fireEvent.click(screen.getByRole('button', { name: 'Expiring (3)' }));
    assert.ok(screen.getByText('Quentin Merlin'));
    assert.ok(screen.getByText('Jonathan David'));
    assert.ok(screen.getByText('Morten Frendrup'));
    assert.equal(Boolean(screen.queryByText('In-Game Prospect')), false);

    // Manual Scouting View import remains present
    assert.ok(screen.getByRole('button', { name: /Import Scouting View/i }));

    // Open Filters drawer to access Recommendation Tier chips (R953)
    fireEvent.click(screen.getByRole('button', { name: /^Filters/i }));

    // Bosman <=6m chip appears alongside Free Agents and Expiring <=12m
    const bosmanChip = screen.getByRole('button', { name: 'Bosman ≤6m (1)' });
    const freeAgentChip = screen.getByRole('button', { name: 'Free Agents (1)' });
    assert.ok(screen.getByRole('button', { name: 'Expiring ≤12m (2)' }));

    fireEvent.click(bosmanChip);
    const merlinCard = screen.getByText('Quentin Merlin').closest('article');
    assert.ok(merlinCard, 'expected Quentin Merlin primary card article');
    // Only Quentin Merlin matches Bosman <=6m in the primary results grid (others may appear in near misses)
    const primaryGrid = merlinCard.parentElement;
    assert.ok(primaryGrid);
    assert.equal(primaryGrid.querySelectorAll('article').length, 1);

    // Compare & Pin actions work on Expiring Market card
    fireEvent.click(within(merlinCard).getByRole('button', { name: /Compare/i }));
    assert.equal(compared[0]?.uid, 201);
    fireEvent.click(within(merlinCard).getByRole('button', { name: /Pin/i }));
    assert.equal(pinned[0]?.uid, 201);

    // Filter to Free Agents
    fireEvent.click(freeAgentChip);
    const davidCard = screen.getByText('Jonathan David').closest('article');
    assert.ok(davidCard, 'expected Jonathan David primary card article');
    assert.equal(davidCard.parentElement?.querySelectorAll('article').length, 1);

    // Custom shortlist renders promoted Expiring Market target cleanly
    fireEvent.click(screen.getByRole('button', { name: /Summer Wingbacks/i }));
    assert.ok(screen.getByText('Quentin Merlin'));
  });

  test('ShortlistView displays Fast Sync notice in Expiring Market when fastSync is true and market targets are empty', () => {
    const inGameTarget = makeTarget({
      uid: 100,
      name: 'In-Game Prospect',
      shortlistOrigin: 'in_game_shortlist',
    });
    const { squad, shortlistAudit: audit } = buildTestAudit([inGameTarget]);
    let requestedImport = 0;

    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={audit}
            trackedTargets={[]}
            shortlists={[]}
            players={squad}
            clubName="Brighton"
            fastSync={true}
            onRequestImport={() => {
              requestedImport += 1;
            }}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Expiring (0)' }));
    assert.ok(screen.getByText('Fast Sync Active'));
    assert.ok(screen.getByText('Market Scan Requires Full Sync'));
    assert.ok(screen.getByText(/Re-import your \.fm save with Full Sync enabled/i));
    // R455 plain Football Manager copy: no technical scanner/memory jargon
    assert.equal(screen.queryByText(/Bounded whole-save scan/i), null);
    assert.equal(screen.queryByText(/protect mobile RAM/i), null);
    assert.equal(screen.queryByText(/run a bounded scan/i), null);

    // Inline recovery buttons in Fast Sync empty state
    fireEvent.click(screen.getByRole('button', { name: /Import Save with Full Sync/i }));
    assert.equal(requestedImport, 1);
    fireEvent.click(screen.getByRole('button', { name: /View In-Game Shortlist \(1\)/i }));
    assert.ok(screen.getByText('In-Game Prospect'));
  });

  test('R455: Full Sync empty Expiring Market uses plain Football Manager copy and renders inline recovery buttons', () => {
    const inGameTarget = makeTarget({
      uid: 100,
      name: 'In-Game Prospect',
      shortlistOrigin: 'in_game_shortlist',
    });
    const { squad, shortlistAudit: audit } = buildTestAudit([inGameTarget]);
    let requestedImport = 0;

    render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <ShortlistView
            shortlistAudit={audit}
            trackedTargets={[]}
            shortlists={[]}
            players={squad}
            clubName="Brighton"
            fastSync={false}
            onRequestImport={() => {
              requestedImport += 1;
            }}
            onImportScoutingTargets={() => true}
            handleAskAnalystCompareShortlist={() => {}}
            handleOpenTargetCard={() => {}}
            setCompareTarget={() => {}}
            handleToggleTrack={() => {}}
            handleToggleCompareTray={() => {}}
            compareTrayTargets={[]}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Expiring (0)' }));
    const marketInfoTrigger = screen.getByRole('button', { name: 'About Expiring' });
    fireEvent.click(marketInfoTrigger);
    assert.ok(screen.getByText(/Scanned from your \.fm save/i));
    fireEvent.click(marketInfoTrigger);
    assert.equal(screen.queryByText(/Bounded whole-save scan/i), null);
    assert.equal(screen.queryByText(/run a bounded scan/i), null);

    // Inline recovery actions: import .fm save, import scouting view, and switch back to In-Game Shortlist
    fireEvent.click(screen.getByRole('button', { name: /Import \.fm Save/i }));
    assert.equal(requestedImport, 1);
    assert.ok(screen.getAllByRole('button', { name: /Import Scouting View/i }).length >= 2);
    fireEvent.click(screen.getByRole('button', { name: /View In-Game Shortlist \(1\)/i }));
    assert.ok(screen.getByText('In-Game Prospect'));
  });
});
