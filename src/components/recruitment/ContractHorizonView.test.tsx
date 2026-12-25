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
import type {
  ContractHorizonSummary,
  ContractHorizonTier,
  PlayerAdviceItem,
} from './recruitmentTypes';
import { ContractHorizonView } from './ContractHorizonView';

function makeHorizonItem(
  id: string,
  name: string,
  monthsLeft: number | null,
  playerOverrides: Partial<PlayerRecord> = {},
): PlayerAdviceItem {
  return {
    player: makeComponentPlayer({ id, name, ...playerOverrides }),
    verdict: 'Hold',
    priority: 5,
    monthsLeft,
    abilityReadinessTier: 'starter_level',
    abilityReadinessLabel: 'Starter',
    tags: [],
    headline: 'Contract secure',
    rationale: 'Adequate coverage',
    recommendedMove: `Keep ${name} under review.`,
  } as unknown as PlayerAdviceItem;
}

describe('R723 ContractHorizonView interactions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when both longer-term tiers are empty', () => {
    const emptySummary: ContractHorizonSummary = {
      urgent6m: [],
      expiring12m: [],
      watch18m: [],
      secure18mPlus: [],
    } as unknown as ContractHorizonSummary;

    const { container } = render(
      <ContractHorizonView
        contractHorizonSummary={emptySummary}
        contractHorizonTier="ALL"
        setContractHorizonTier={() => {}}
        onSelectPlayer={() => {}}
      />,
    );
    assert.equal(container.innerHTML, '');
  });

  test('toggles WATCH_18M and SECURE_18M_PLUS tiers, handles empty tier, fastSync minutes fallback, and player selection', () => {
    const watchItem = makeHorizonItem('p-watch', 'Jonas Peeters', 15, {
      minutes: 0,
      apps: '0',
      personality: '',
    });
    const secureItem = makeHorizonItem('p-secure', 'Lukas Maes', null, {
      minutes: 950,
      apps: '11',
      personality: 'Resolute',
    });

    const summary: ContractHorizonSummary = {
      urgent6m: [],
      expiring12m: [],
      watch18m: [watchItem],
      secure18mPlus: [secureItem],
    } as unknown as ContractHorizonSummary;

    const selected: PlayerRecord[] = [];

    function Harness({ customSummary = summary }: { customSummary?: ContractHorizonSummary }) {
      const [tier, setTier] = useState<ContractHorizonTier>('ALL');
      return (
        <ContractHorizonView
          contractHorizonSummary={customSummary}
          contractHorizonTier={tier}
          setContractHorizonTier={setTier}
          onSelectPlayer={(p) => selected.push(p)}
          fastSync={true}
        />
      );
    }

    const view = render(<Harness />);
    assert.ok(screen.getByText('Jonas Peeters'));
    assert.ok(screen.getByText('Lukas Maes'));
    assert.ok(screen.getByText('Unavailable (Fast Sync)'));
    assert.ok(screen.getByText('15m Horizon'));
    assert.ok(screen.getByText('18m+'));

    // R762: Tier filter group, aria-pressed defaults, and quiet persistent FilterResultsStatus
    const tierGroup = screen.getByRole('group', { name: 'Contract horizon tier filter' });
    const watchBtn = screen.getByRole('button', { name: /Watch \(12–18 Months\)/i });
    const secureBtn = screen.getByRole('button', { name: /Secure \(18\+ Months\)/i });
    assert.equal(tierGroup.contains(watchBtn), true);
    assert.equal(tierGroup.contains(secureBtn), true);
    assert.equal(watchBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(secureBtn.getAttribute('aria-pressed'), 'false');

    const statusRegion = screen.getByTestId('contract-horizon-filter-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(statusRegion.textContent, '', 'Live region must stay quiet on initial mount');

    // Toggle WATCH_18M on -> only watch player visible
    fireEvent.click(watchBtn);
    assert.equal(watchBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(secureBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(statusRegion.textContent, '1 player in Watch (12–18 Months) tier.');
    assert.ok(screen.getByText('Jonas Peeters'));
    assert.equal(screen.queryByText('Lukas Maes'), null);

    // Clicking WATCH_18M again toggles back to ALL
    fireEvent.click(watchBtn);
    assert.equal(watchBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(secureBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(statusRegion.textContent, '2 players across all longer-term contract tiers.');
    assert.ok(screen.getByText('Lukas Maes'));

    // Toggle SECURE_18M_PLUS on -> only secure player visible
    fireEvent.click(secureBtn);
    assert.equal(watchBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(secureBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(statusRegion.textContent, '1 player in Secure (18+ Months) tier.');
    assert.equal(screen.queryByText('Jonas Peeters'), null);
    assert.ok(screen.getByText('Lukas Maes'));

    // Click player row -> invokes onSelectPlayer
    fireEvent.click(screen.getByText('Lukas Maes'));
    assert.equal(selected.length, 1);
    assert.equal(selected[0]!.id, 'p-secure');

    // Empty selected tier message when secure18mPlus is empty and SECURE_18M_PLUS is active
    view.rerender(
      <Harness
        customSummary={{
          ...summary,
          secure18mPlus: [],
        }}
      />,
    );
    assert.equal(statusRegion.textContent, '0 players in the selected contract horizon tier.');
    assert.ok(screen.getByText('No players in the selected contract horizon tier.'));
  });

  test('R811: stacks player row header on mobile with full-width 44px button, nowrap metadata chips, and right-aligned sm+ badges', () => {
    const item = makeHorizonItem('p-r811', 'Ben White', 15, {
      position: 'D (RC)',
      age: 29,
      ability: 4.0,
      potential: 4.0,
    });
    const summary: ContractHorizonSummary = {
      urgent6m: [],
      expiring12m: [],
      watch18m: [item],
      secure18mPlus: [],
    } as unknown as ContractHorizonSummary;

    render(
      <ContractHorizonView
        contractHorizonSummary={summary}
        contractHorizonTier="ALL"
        setContractHorizonTier={() => {}}
        onSelectPlayer={() => {}}
      />,
    );

    const playerButton = screen.getByRole('button', { name: /Ben White/i });
    const btnTokens = playerButton.className.split(/\s+/);
    assert.ok(btnTokens.includes('min-h-[44px]'));
    assert.ok(btnTokens.includes('w-full'));
    assert.ok(btnTokens.includes('sm:w-auto'));
    assert.ok(btnTokens.includes('sm:flex-1'));
    assert.ok(btnTokens.includes('min-w-0'));

    const headerRow = playerButton.parentElement;
    assert.ok(headerRow);
    const rowTokens = headerRow.className.split(/\s+/);
    assert.ok(rowTokens.includes('flex-col'));
    assert.ok(rowTokens.includes('sm:flex-row'));
    assert.ok(rowTokens.includes('sm:items-start'));
    assert.ok(rowTokens.includes('sm:justify-between'));

    const posChip = screen.getByText('D (RC)');
    assert.ok(posChip.className.split(/\s+/).includes('whitespace-nowrap'));
    const ageChip = screen.getByText('29y');
    assert.ok(ageChip.className.split(/\s+/).includes('whitespace-nowrap'));
    const starsChip = screen.getByText('4.0★/4.0★');
    assert.ok(starsChip.className.split(/\s+/).includes('whitespace-nowrap'));

    const horizonBadge = screen.getByText('15m Horizon');
    const badgeGroup = horizonBadge.parentElement;
    assert.ok(badgeGroup);
    const badgeGroupTokens = badgeGroup.className.split(/\s+/);
    assert.ok(badgeGroupTokens.includes('justify-start'));
    assert.ok(badgeGroupTokens.includes('sm:justify-end'));
    assert.ok(badgeGroupTokens.includes('sm:shrink-0'));
  });
});
