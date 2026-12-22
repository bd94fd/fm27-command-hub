/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { useState } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { makeComponentPlayer } from '../../test/componentFixtures';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { TransferActionVerdict } from '../../utils/transferAudit';
import type { PlayerAdviceItem } from './recruitmentTypes';
import { SquadAdviceView } from './SquadAdviceView';

const ALL_VERDICTS: TransferActionVerdict[] = [
  'Protect Youth Asset',
  'Renew Now',
  'Sell / Transfer List',
  'Replace Before Selling',
  'Let Expire',
  'Loan Out',
  'Hold',
];

function makeAdviceItem(
  index: number,
  overrides: Partial<PlayerAdviceItem> = {},
): PlayerAdviceItem {
  const verdict = ALL_VERDICTS[index % ALL_VERDICTS.length]!;
  const player = makeComponentPlayer({
    id: `adv-${index}`,
    uid: 8000 + index,
    name: `Advice Player ${index}`,
    age: 19 + (index % 12),
    position: index % 2 === 0 ? 'ST (C)' : 'M (C)',
    wagePw: 1000 + index * 200,
    marketValue: 200_000 + index * 50_000,
    marketValueCapped: index === 0,
    status: index === 2 ? 'Surplus' : 'Starter',
    rating: index === 1 ? 0 : 7.2,
  });
  return {
    player,
    verdict,
    priority: index,
    monthsLeft: index === 0 ? 5 : index === 1 ? 10 : 24,
    abilityReadinessTier:
      index === 0
        ? 'squad_star'
        : index === 1
          ? 'starter_level'
          : index === 2
            ? 'rotation_ready'
            : 'depth_option',
    abilityReadinessLabel: `Tier ${index}`,
    tags:
      index === 0
        ? [
            'BANNED 2 matches',
            'Club Option +1y',
            'Release Clause £2M',
            'Promote to First Team',
            'Extra Tag',
          ]
        : ['Depth'],
    headline: `Headline ${index}`,
    rationale: `Rationale ${index}`,
    recommendedMove: `Move ${index}`,
    ...overrides,
  } as PlayerAdviceItem;
}

function countByVerdict(items: PlayerAdviceItem[]): Record<TransferActionVerdict, number> {
  const counts: Record<TransferActionVerdict, number> = {
    'Protect Youth Asset': 0,
    'Renew Now': 0,
    'Sell / Transfer List': 0,
    'Replace Before Selling': 0,
    'Let Expire': 0,
    'Loan Out': 0,
    Hold: 0,
  };
  for (const item of items) {
    counts[item.verdict] = (counts[item.verdict] ?? 0) + 1;
  }
  return counts;
}

describe('R723 SquadAdviceView interactions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('supports verdict chips, sort key/direction toggles, FilteredEmptyState reset, shortlist actions, and pagination', () => {
    const items = Array.from({ length: 28 }, (_, i) => makeAdviceItem(i));
    const counts = countByVerdict(items);
    const selectedPlayers: PlayerRecord[] = [];
    const openedTargets: RecruitmentTarget[] = [];
    const comparedTargets: RecruitmentTarget[] = [];

    const upgradeTarget: RecruitmentTarget = {
      uid: 9101,
      name: 'Kobe De Smet',
      age: 21,
      nationality: 'BEL',
      primaryPosition: 'ST (C)',
      currentClub: 'KSC Lokeren',
      shortlistOrigin: 'in_game_shortlist',
      currentWagePw: 1300,
      transferValue: 300_000,
      isFreeAgent: false,
      contractExpiryMonths: 14,
      demandedWageEur: 1400,
      attributes: {},
    };

    const shortlistBySquadPlayerId: Record<string, ShortlistTargetAdvice[]> = {
      'adv-0': [
        {
          target: upgradeTarget,
          tier: 'direct_xi_upgrade',
          whyUpgradeOrHold: 'Stronger finishing and pace.',
          budget: { feeLabel: '£300K' },
        } as unknown as ShortlistTargetAdvice,
      ],
    };

    function Harness() {
      const [verdictFilter, setVerdictFilter] = useState<'ALL' | TransferActionVerdict>('ALL');
      const [search, setSearch] = useState('');
      const filtered = items.filter((it) => {
        if (verdictFilter !== 'ALL' && it.verdict !== verdictFilter) return false;
        if (search.trim() && !it.player.name.toLowerCase().includes(search.trim().toLowerCase())) {
          return false;
        }
        return true;
      });
      return (
        <SquadAdviceView
          scopedPlayerAdvice={items}
          scopedCountsByVerdict={counts}
          verdictFilter={verdictFilter}
          setVerdictFilter={setVerdictFilter}
          search={search}
          setSearch={setSearch}
          filteredAdvice={filtered}
          shortlistBySquadPlayerId={shortlistBySquadPlayerId}
          onSelectPlayer={(p) => selectedPlayers.push(p)}
          onOpenShortlistTarget={(t) => openedTargets.push(t)}
          onCompareShortlistTarget={(t) => comparedTargets.push(t)}
        />
      );
    }

    render(<Harness />);

    // Pagination buttons appear for 28 items (initial page size 10)
    assert.ok(screen.getByText(/Showing 10 of 28 players/));
    fireEvent.click(screen.getByRole('button', { name: /Show 10 More/i }));
    assert.ok(screen.getByText(/Showing 20 of 28 players/));

    // Shortlist callout actions + player card click
    fireEvent.click(screen.getByRole('button', { name: /Open Shortlist Profile/i }));
    fireEvent.click(screen.getByRole('button', { name: /Compare vs 0/i }));
    assert.equal(openedTargets.length, 1);
    assert.equal(comparedTargets.length, 1);

    fireEvent.click(screen.getByText('Advice Player 0'));
    assert.equal(selectedPlayers.length, 1);
    assert.equal(selectedPlayers[0]!.id, 'adv-0');

    // Sort select and direction toggle
    const sortSelect = screen.getByLabelText('Sort squad transfer advice');
    fireEvent.change(sortSelect, { target: { value: 'wage' } });
    fireEvent.click(screen.getByRole('button', { name: /Sort direction|Ascending|Descending/i }));

    // Show All button after reset from sort change
    fireEvent.click(screen.getByRole('button', { name: /Show All \(28\)/i }));
    assert.equal(screen.queryByText(/Showing .* of 28 players/), null);

    // Verdict filter chip + non-matching search -> FilteredEmptyState -> Reset
    fireEvent.click(screen.getByRole('button', { name: /Sell \(4\)/i }));
    fireEvent.change(screen.getByLabelText('Filter squad transfer advice'), {
      target: { value: 'NoSuchPlayer' },
    });
    assert.ok(screen.getByTestId('filtered-empty-state'));
    fireEvent.click(screen.getByRole('button', { name: /Reset Filters/i }));
    assert.equal(screen.queryByTestId('filtered-empty-state'), null);
  });

  test('renders compact 1-line mobile stat strip on compact viewports', () => {
    harness.matchMedia.setMatches((q) => q.includes('max-width: 1023px'));
    const items = [makeAdviceItem(0), makeAdviceItem(2)];
    render(
      <SquadAdviceView
        scopedPlayerAdvice={items}
        scopedCountsByVerdict={countByVerdict(items)}
        verdictFilter="ALL"
        setVerdictFilter={() => {}}
        search=""
        setSearch={() => {}}
        filteredAdvice={items}
        onSelectPlayer={() => {}}
      />,
    );

    assert.ok(screen.getAllByText(/Exp /).length >= 1);
    assert.ok(screen.getByText('In-Game: Surplus'));
    assert.ok(screen.getByText('App Advice: Sell'));
  });
});
