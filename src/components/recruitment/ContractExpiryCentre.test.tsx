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
import { buildContractExpiryCentre, type ContractDecision } from '../../utils/contractExpiryCentre';
import type { PlayerTransferAdvice } from '../../utils/transferAudit';
import type { PlayerRecord, StaffRecord } from '../../types/fm27';
import { ContractExpiryCentre } from './ContractExpiryCentre';

function makePlayerAdvice(overrides: Partial<PlayerRecord> = {}): PlayerTransferAdvice {
  return {
    player: {
      id: 'p1',
      name: 'Sam Peeters',
      position: 'ST',
      age: 26,
      wagePw: 3200,
      expires: '30/06/2027',
      marketValue: 650_000,
      marketValueCapped: false,
      ability: 3.5,
      potential: 3.5,
      ...overrides,
    } as PlayerRecord,
    squadTier: 'senior',
    primaryBucketCode: 'ST',
    abilityReadinessTier: 'starter_level',
    abilityReadinessLabel: 'Starter',
    clubWidePositionRank: 1,
    verdict: 'Sell / Transfer List',
    priority: 'High',
    monthsLeft: 4,
    annualWage: 166_400,
    tags: [],
    headline: 'Sell now',
    rationale: 'Peak value window',
    recommendedMove: 'Cash in before Bosman window opens.',
  } as unknown as PlayerTransferAdvice;
}

function makeStaff(overrides: Partial<StaffRecord> = {}): StaffRecord {
  return {
    id: 's1',
    name: 'Dirk De Vries',
    role: 'Assistant Manager',
    age: 48,
    nation: 'Belgium',
    club: 'KVV Zelzate',
    wagePw: 1100,
    expires: '30/09/2026',
    attributes: {},
    ...overrides,
  } as StaffRecord;
}

describe('ContractExpiryCentre staff action controls (R331)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders Renew/Sell/Release in rem-scaled auto-fit grid for player rows and only Renew/Release in grid-cols-2 for staff rows', () => {
    const calls: Array<{ rowKey: string; decision: ContractDecision | null }> = [];
    const summary = buildContractExpiryCentre({
      players: [makePlayerAdvice()],
      staff: [makeStaff()],
      saveDate: '01/07/2026',
      decisions: { 'staff:s1': 'sell' },
    });

    render(
      <CurrencyProvider currencySymbol="£">
        <ContractExpiryCentre
          summary={summary}
          onSetDecision={(rowKey, decision) => {
            calls.push({ rowKey, decision });
          }}
          onClearAll={() => {}}
        />
      </CurrencyProvider>,
    );

    const playerGroup = screen.getByRole('group', { name: 'Plan for Sam Peeters' });
    const playerGroupTokens = playerGroup.className.split(/\s+/);
    assert.ok(
      playerGroupTokens.includes('grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))]'),
      `Expected rem-scaled auto-fit grid on player group, got: ${playerGroup.className}`,
    );
    assert.ok(playerGroupTokens.includes('desktop-shell:inline-flex'));
    assert.equal(playerGroupTokens.includes('grid-cols-3'), false);
    assert.equal(playerGroupTokens.includes('grid-cols-2'), false);
    const playerButtons = within(playerGroup).getAllByRole('button');
    assert.deepEqual(
      playerButtons.map((btn) => btn.textContent?.replace(/\s*•\s*$/, '').trim()),
      ['Renew', 'Sell', 'Release'],
    );
    for (const btn of playerButtons) {
      const tokens = btn.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-11'), 'Player decision button must keep 44px mobile height');
      assert.ok(tokens.includes('min-w-0'), 'Player decision button must include min-w-0');
      assert.equal(
        tokens.includes('whitespace-nowrap'),
        false,
        'Player decision button must allow mobile wrapping at 200% zoom',
      );
    }

    const staffGroup = screen.getByRole('group', { name: 'Plan for Dirk De Vries' });
    assert.ok(staffGroup.className.includes('grid-cols-2'));
    assert.equal(staffGroup.className.includes('grid-cols-3'), false);
    assert.equal(staffGroup.className.includes('auto-fit'), false);
    const staffButtons = within(staffGroup).getAllByRole('button');
    assert.deepEqual(
      staffButtons.map((btn) => btn.textContent?.trim()),
      ['Renew', 'Release'],
    );
    assert.equal(within(staffGroup).queryByRole('button', { name: 'Sell' }), null);

    // Clicking Renew and Release on a staff row emits valid decisions
    fireEvent.click(within(staffGroup).getByRole('button', { name: 'Renew' }));
    fireEvent.click(within(staffGroup).getByRole('button', { name: 'Release' }));
    assert.deepEqual(calls, [
      { rowKey: 'staff:s1', decision: 'renew' },
      { rowKey: 'staff:s1', decision: 'release' },
    ]);
  });

  test('toggles an active staff decision back to null on second click', () => {
    const calls: Array<{ rowKey: string; decision: ContractDecision | null }> = [];
    const summary = buildContractExpiryCentre({
      players: [],
      staff: [makeStaff()],
      saveDate: '01/07/2026',
      decisions: { 'staff:s1': 'renew' },
    });

    render(
      <CurrencyProvider currencySymbol="£">
        <ContractExpiryCentre
          summary={summary}
          onSetDecision={(rowKey, decision) => {
            calls.push({ rowKey, decision });
          }}
          onClearAll={() => {}}
        />
      </CurrencyProvider>,
    );

    const staffGroup = screen.getByRole('group', { name: 'Plan for Dirk De Vries' });
    const renewButton = within(staffGroup).getByRole('button', { name: 'Renew' });
    assert.equal(renewButton.getAttribute('aria-pressed'), 'true');
    fireEvent.click(renewButton);
    assert.deepEqual(calls, [{ rowKey: 'staff:s1', decision: null }]);
  });

  test('R703: renders summary KPI strip with type-kpi-value, canonical compact weekly wages, and exact tooltips', () => {
    const summary = buildContractExpiryCentre({
      players: [makePlayerAdvice({ wagePw: 3200 })],
      staff: [makeStaff({ wagePw: 1100 })],
      saveDate: '01/07/2026',
      decisions: {},
    });

    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <ContractExpiryCentre summary={summary} onSetDecision={() => {}} onClearAll={() => {}} />
      </CurrencyProvider>,
    );

    const metricValueDds = Array.from(container.querySelectorAll('dl > div')).map((item) =>
      item.querySelector('dd'),
    );
    assert.ok(metricValueDds.length >= 4, 'expected 4 summary KPI tiles');
    assert.ok(
      metricValueDds.every((dd) => dd !== null && dd.className.includes('type-kpi-value')),
      'ContractExpiryCentre summary KPIs must render with type-kpi-value scale',
    );

    const wageAtRisk = screen.getByText('£4.30K/wk');
    assert.equal(wageAtRisk.getAttribute('title'), 'Exact: £4,300/wk');
    assert.ok(screen.getAllByText('£0/wk').length >= 1, 'zero aggregate weekly KPI renders £0/wk');

    // Exercise audience filter chip to verify interactive filtering alongside R703 strip
    const playersChip = screen.getByRole('button', { name: /Players/i });
    fireEvent.click(playersChip);
    assert.ok(screen.getByText('Sam Peeters'));
    assert.equal(screen.queryByText('Dirk De Vries'), null);
  });

  test('supports two-step Clear plan confirmation, search empty-state reset, sort, Show all/fewer, and player actions', () => {
    const players = Array.from({ length: 7 }, (_, i) =>
      makePlayerAdvice({
        id: `p${i + 1}`,
        name: `Player ${i + 1}`,
        wagePw: 2000 + i * 500,
      }),
    );
    const summary = buildContractExpiryCentre({
      players,
      staff: [makeStaff({ id: 's1', name: 'Dirk De Vries' })],
      saveDate: '01/07/2026',
      decisions: { 'player:p1': 'sell' },
    });

    let clearAllCalls = 0;
    const selectedPlayers: string[] = [];
    const findSimilarCalls: string[] = [];

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <ContractExpiryCentre
          summary={summary}
          embedded
          onSetDecision={() => {}}
          onClearAll={() => {
            clearAllCalls += 1;
          }}
          onSelectPlayer={(id) => selectedPlayers.push(id)}
          onFindSimilar={(id) => findSimilarCalls.push(id)}
        />
      </CurrencyProvider>,
    );

    // Two-step Clear plan -> Cancel -> Clear plan -> Confirm clear
    fireEvent.click(screen.getByRole('button', { name: /^Clear plan/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(clearAllCalls, 0);

    fireEvent.click(screen.getByRole('button', { name: /^Clear plan/ }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm clear/i }));
    assert.equal(clearAllCalls, 1);

    // Show all (8 total rows > 6 collapsed) so Player 1 is guaranteed visible regardless of sort order
    const showAllBtn = screen.getByRole('button', { name: /Show all 8 expiring contracts/ });
    fireEvent.click(showAllBtn);

    // Player name click & Find Similar click on 'sell' row
    fireEvent.click(screen.getByRole('button', { name: 'Player 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find similar replacements for Player 1' }));
    assert.deepEqual(selectedPlayers, ['p1']);
    assert.deepEqual(findSimilarCalls, ['p1']);

    // Collapse back to Show fewer
    const showFewerBtn = screen.getByRole('button', { name: /Show fewer/ });
    fireEvent.click(showFewerBtn);

    // Sort select and direction toggle
    const sortSelect = screen.getByLabelText('Sort expiring contracts');
    fireEvent.change(sortSelect, { target: { value: 'wage' } });
    fireEvent.click(
      screen.getByRole('button', { name: /Sort direction|Toggle sort|Ascending|Descending/i }),
    );

    // Search producing empty state and reset
    const searchInput = screen.getByLabelText('Search expiring contracts');
    fireEvent.change(searchInput, { target: { value: 'NoSuchPersonXYZ' } });
    assert.ok(screen.getByText('No expiring contracts match your active filters'));
    fireEvent.click(screen.getByRole('button', { name: /Reset/i }));
    assert.ok(screen.getByText('Player 1'));

    // Empty summary state
    const emptySummary = buildContractExpiryCentre({
      players: [],
      staff: [],
      saveDate: '01/07/2026',
      decisions: {},
    });
    rerender(
      <CurrencyProvider currencySymbol="£">
        <ContractExpiryCentre
          summary={emptySummary}
          onSetDecision={() => {}}
          onClearAll={() => {}}
        />
      </CurrencyProvider>,
    );
    assert.ok(screen.getByText('Nobody is inside the warning window in this save.'));
  });

  test('R820: wraps desktop contract recommendation to two lines without truncate while preserving title tooltip', () => {
    const longRecommendation =
      'Cash in before Bosman window opens to bank £3.20K/wk in wage relief and fund a younger U23 striker succession target with higher upside.';
    const summary = buildContractExpiryCentre({
      players: [
        {
          ...makePlayerAdvice(),
          recommendedMove: longRecommendation,
        },
      ],
      staff: [],
      saveDate: '01/07/2026',
      decisions: {},
    });

    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <ContractExpiryCentre summary={summary} onSetDecision={() => {}} onClearAll={() => {}} />
      </CurrencyProvider>,
    );

    const paragraphs = Array.from(container.querySelectorAll('p'));
    const desktopRecommendation = paragraphs.find((p) =>
      p.className.split(/\s+/).includes('desktop-shell:block'),
    );
    assert.ok(desktopRecommendation, 'Expected desktop recommendation paragraph');
    const tokens = desktopRecommendation.className.split(/\s+/);
    assert.equal(
      tokens.includes('truncate'),
      false,
      'Desktop recommendation paragraph must omit single-line truncate',
    );
    assert.ok(
      tokens.includes('leading-relaxed'),
      'Desktop recommendation paragraph must include leading-relaxed',
    );
    assert.ok(
      tokens.includes('line-clamp-2'),
      'Desktop recommendation paragraph must include line-clamp-2',
    );
    assert.equal(
      desktopRecommendation.getAttribute('title'),
      summary.rows[0].recommendation,
      'Desktop recommendation paragraph must preserve full recommendation title tooltip',
    );
    assert.equal(desktopRecommendation.textContent, summary.rows[0].recommendation);
  });
});
