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
} from '../../test/domTestHarness';
import { CurrencyProvider } from '../../context/CurrencyContext';
import type { PlayerRecord } from '../../types/fm27';
import {
  MobilePlayerCard,
  areMobilePlayerCardPropsEqual,
  type MobilePlayerCardProps,
} from './MobilePlayerCard';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    number: 10,
    name: 'Sam Peeters',
    age: 24,
    position: 'ST (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 8500,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.3,
    apps: '12',
    minutes: 980,
    goals: 6,
    assists: 2,
    xG: 5.2,
    xGPer90: 0.48,
    xA: 1.8,
    xAPer90: 0.17,
    drbPer90: 1.4,
    prPassesPer90: 2.1,
    hdrPct: 55,
    intPer90: 0.4,
    tckPct: 62,
    attributes: {},
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

describe('MobilePlayerCard rendering, signals, interactions, and memo comparator', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('areMobilePlayerCardPropsEqual accurately compares props including activeSortBadge', () => {
    const player = makePlayer();
    const onSelect = () => {};
    const base: MobilePlayerCardProps = {
      player,
      verdictLabel: 'Keep',
      verdictTone: 'emerald',
      activeSortBadge: { label: 'Goals', value: '6' },
      onSelect,
    };

    assert.equal(areMobilePlayerCardPropsEqual(base, { ...base }), true);
    assert.equal(
      areMobilePlayerCardPropsEqual(base, {
        ...base,
        activeSortBadge: { label: 'Goals', value: '6' },
      }),
      true,
    );
    assert.equal(
      areMobilePlayerCardPropsEqual(base, {
        ...base,
        activeSortBadge: { label: 'Goals', value: '7' },
      }),
      false,
    );
    assert.equal(areMobilePlayerCardPropsEqual(base, { ...base, activeSortBadge: null }), false);
    assert.equal(
      areMobilePlayerCardPropsEqual(
        { ...base, activeSortBadge: null },
        { ...base, activeSortBadge: null },
      ),
      true,
    );
    assert.equal(areMobilePlayerCardPropsEqual(base, { ...base, selected: true }), false);
  });

  test('renders captain/vice-captain, signals, season summary variants, and invokes select, checkbox, find-similar, and compare callbacks', () => {
    const selectedCalls: string[] = [];
    const toggleCalls: string[] = [];
    const findSimilarCalls: string[] = [];
    const compareCalls: string[] = [];

    const captain = makePlayer({
      isCaptain: true,
      onLoan: true,
      onTrial: true,
      apps: '1',
      goals: 0,
      assists: 0,
    });

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <MobilePlayerCard
          player={captain}
          shirtNumber={10}
          verdictLabel="Starter"
          verdictTone="emerald"
          isBanned
          activeBanMatches={2}
          isInjured
          monthsLeft={4}
          isSurplus
          activeSortBadge={{ label: 'Avg', value: '7.30' }}
          selected={true}
          onSelect={(p) => selectedCalls.push(p.id)}
          onToggleSelect={(p) => toggleCalls.push(p.id)}
          onFindSimilar={(p) => findSimilarCalls.push(p.id)}
          onCompare={(p) => compareCalls.push(p.id)}
        />
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText('#10'));
    assert.ok(screen.getByText('C'));
    assert.ok(screen.getByText('Avg'));
    assert.ok(screen.getByText('7.30'));
    assert.ok(screen.getByText(/1 app/));

    // Checkbox toggle
    fireEvent.click(screen.getByLabelText('Select Sam Peeters'));
    assert.deepEqual(toggleCalls, ['p1']);

    // Top identity button & bottom metrics button both invoke onSelect
    fireEvent.click(screen.getByText('Sam Peeters').closest('button')!);
    fireEvent.click(screen.getByText('Avg').closest('button')!);
    assert.deepEqual(selectedCalls, ['p1', 'p1']);

    // Find Similar & VS buttons
    fireEvent.click(
      screen.getByRole('button', { name: 'Find similar replacements for Sam Peeters' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'VS — Compare Sam Peeters' }));
    assert.deepEqual(findSimilarCalls, ['p1']);
    assert.deepEqual(compareCalls, ['p1']);

    // Rerender with Vice-Captain, cup-ban, contract-warning (10 months), 0 apps, and custom metricSummary
    const viceCaptain = makePlayer({
      id: 'p2',
      name: 'Lukas De Vries',
      isCaptain: false,
      isViceCaptain: true,
      apps: '0',
      goals: 0,
      assists: 0,
      ipRole: '',
      oopRole: '',
    });

    rerender(
      <CurrencyProvider currencySymbol="£">
        <MobilePlayerCard
          player={viceCaptain}
          verdictLabel="Rotation"
          verdictTone="sky"
          hasOtherCompBan
          activeBanMatches={1}
          monthsLeft={10}
          metricSummary={<span>Custom Summary</span>}
          onSelect={(p) => selectedCalls.push(p.id)}
        />
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText('VC'));
    assert.ok(screen.getByText('Custom Summary'));
  });
});
