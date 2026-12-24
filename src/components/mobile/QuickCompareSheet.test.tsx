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
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import { buildTargetVsStarterComparison } from '../../utils/recruitmentHelpers';
import { QuickCompareSheet, ShortlistComparisonContextCard } from './QuickCompareSheet';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    number: 9,
    name: 'Sam Peeters',
    age: 25,
    position: 'ST (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 8500,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.2,
    apps: '22',
    minutes: 1850,
    goals: 12,
    assists: 4,
    xG: 10.2,
    xGPer90: 0.5,
    xA: 3.1,
    xAPer90: 0.15,
    drbPer90: 1.4,
    prPassesPer90: 2.1,
    hdrPct: 62,
    intPer90: 0.4,
    tckPct: 60,
    attributes: {
      finishing: 14,
      composure: 14,
      offTheBall: 15,
      pace: 15,
      acceleration: 15,
      stamina: 14,
      passing: 12,
      vision: 12,
      tackling: 8,
      marking: 7,
      jumpingReach: 13,
      heading: 13,
    },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 901,
    name: 'Luca Vermeulen',
    age: 22,
    club: 'KV Kortrijk',
    nationality: 'Belgium',
    primaryPosition: 'ST (C)',
    positions: ['ST (C)'],
    wagePerWeek: 6500,
    contractExpiry: '30/06/2028',
    transferValue: '€1.2M',
    attributes: {
      finishing: 16,
      composure: 15,
      offTheBall: 16,
      pace: 16,
      acceleration: 16,
      stamina: 14,
      passing: 13,
      vision: 12,
      tackling: 6,
      marking: 6,
      jumpingReach: 14,
      heading: 14,
    },
    ...overrides,
  } as RecruitmentTarget;
}

describe('QuickCompareSheet squad and shortlist modes', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when closed or missing required comparison subjects', () => {
    const p1 = makePlayer();
    const { container, rerender } = render(
      <QuickCompareSheet
        mode="squad"
        isOpen={false}
        onClose={() => {}}
        leftPlayer={p1}
        rightPlayer={makePlayer({ id: 'p2', uid: 102, name: 'Ben Janssens' })}
      />,
    );
    assert.equal(container.innerHTML, '');

    rerender(
      <QuickCompareSheet
        mode="squad"
        isOpen
        onClose={() => {}}
        leftPlayer={p1}
        rightPlayer={null}
      />,
    );
    assert.equal(container.innerHTML, '');

    rerender(
      <QuickCompareSheet mode="shortlist" isOpen onClose={() => {}} activeComparison={null} />,
    );
    assert.equal(container.innerHTML, '');
  });

  test('renders squad head-to-head mode and invokes onClose + onAskAnalyst', () => {
    const left = makePlayer();
    const right = makePlayer({ id: 'p2', uid: 102, name: 'Ben Janssens', age: 28, wagePw: 11000 });
    let closed = 0;
    const prompts: string[] = [];

    render(
      <QuickCompareSheet
        mode="squad"
        isOpen
        onClose={() => {
          closed += 1;
        }}
        leftPlayer={left}
        rightPlayer={right}
        onAskAnalyst={(prompt) => prompts.push(prompt)}
      />,
    );

    const dialog = screen.getByRole('dialog', {
      name: 'Compare Sam Peeters versus Ben Janssens',
    });
    assert.ok(within(dialog).getByText('Head-to-Head Compare'));

    fireEvent.click(within(dialog).getByRole('button', { name: /Ask Analyst Who Should Start/i }));
    assert.equal(closed, 1);
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0]!.includes('Sam Peeters'));
  });

  test('renders shortlist mode with starter comparison, advice, and footer actions, plus empty-starter fallback', () => {
    const starter = makePlayer();
    const target = makeTarget();
    const comparison = buildTargetVsStarterComparison(target, starter);
    const advice = {
      budget: {
        passesBudgetGate: false,
        feeLabel: '€1.2M (stretch)',
      },
      whyUpgradeOrHold: 'Younger profile with sharper finishing.',
    } as unknown as ShortlistTargetAdvice;

    let closed = 0;
    const prompts: string[] = [];
    const openedCards: RecruitmentTarget[] = [];
    const toggledTracks: RecruitmentTarget[] = [];

    const { rerender } = render(
      <QuickCompareSheet
        mode="shortlist"
        isOpen
        onClose={() => {
          closed += 1;
        }}
        activeComparison={{ target, starter, comparison }}
        shortlistAdvice={advice}
        trackedTargets={[]}
        onAskAnalyst={(p) => prompts.push(p)}
        onOpenTargetCard={(t) => openedCards.push(t)}
        onToggleTrack={(t) => toggledTracks.push(t)}
      />,
    );

    const dialog = screen.getByRole('dialog', {
      name: 'Compare Luca Vermeulen against current senior starter',
    });
    assert.ok(within(dialog).getByText('Deal / Budget Gate'));
    assert.ok(within(dialog).getByText('€1.2M (stretch)'));
    assert.ok(within(dialog).getByText('Younger profile with sharper finishing.'));

    fireEvent.click(within(dialog).getByRole('button', { name: '+ Track' }));
    assert.equal(toggledTracks.length, 1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Open Full Card' }));
    assert.equal(openedCards.length, 1);
    assert.equal(closed, 1);

    fireEvent.click(within(dialog).getByRole('button', { name: /Ask Analyst/i }));
    assert.equal(prompts.length, 1);
    assert.equal(closed, 2);

    // Rerender with tracked target & no starter fallback
    rerender(
      <QuickCompareSheet
        mode="shortlist"
        isOpen
        onClose={() => {}}
        activeComparison={{ target, starter: null, comparison: null }}
        trackedTargets={[target]}
        onToggleTrack={() => {}}
      />,
    );
    assert.ok(screen.getByText(/No senior starter found in the squad for/));
    assert.ok(screen.getByRole('button', { name: '✓ Tracked' }));
  });

  test('ShortlistComparisonContextCard renders unknown age/wage gap fallbacks', () => {
    const starter = makePlayer({ wagePw: 0 });
    const target = makeTarget({ age: 0, currentWagePw: 0 });
    const comparison = {
      ...buildTargetVsStarterComparison(target, starter),
      ageDelta: null,
    };

    render(
      <ShortlistComparisonContextCard
        target={target}
        starter={starter}
        comparison={comparison}
        shortlistAdvice={
          {
            budget: { passesBudgetGate: true, feeLabel: 'Free' },
            whyUpgradeOrHold: 'Zero-fee squad addition.',
          } as unknown as ShortlistTargetAdvice
        }
        currencySymbol="€"
      />,
    );

    assert.ok(screen.getByText('Age gap unknown'));
    assert.ok(screen.getByText('Wage gap unknown'));
    assert.ok(screen.getByText('Free'));
  });
});
