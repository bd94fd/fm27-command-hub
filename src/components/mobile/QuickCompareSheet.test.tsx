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

  test('emits compare_sheet_opened and compare_analyst_handoff with quick_compare source in squad and shortlist modes', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const analystCalls: Array<{ prompt: string; source?: string }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_quick_compare_sheet' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const left = makePlayer();
      const right = makePlayer({ id: 'p2', uid: 102, name: 'Ben Janssens' });
      const target = makeTarget();
      const comparison = buildTargetVsStarterComparison(target, left);

      // Squad mode: closed -> open emits compare_sheet_opened once
      const { rerender } = render(
        <QuickCompareSheet
          mode="squad"
          isOpen={false}
          onClose={() => {}}
          leftPlayer={left}
          rightPlayer={right}
          onAskAnalyst={(prompt, source) => analystCalls.push({ prompt, source })}
        />,
      );
      assert.equal(captured.length, 0);

      rerender(
        <QuickCompareSheet
          mode="squad"
          isOpen
          onClose={() => {}}
          leftPlayer={left}
          rightPlayer={right}
          onAskAnalyst={(prompt, source) => analystCalls.push({ prompt, source })}
        />,
      );
      assert.equal(captured.length, 1);
      assert.equal(captured[0]?.event, 'compare_sheet_opened');
      assert.equal(captured[0]?.properties?.surface, 'quick_compare_squad');
      assert.equal(captured[0]?.properties?.player_count, 2);

      // Re-rendering while open does not duplicate
      rerender(
        <QuickCompareSheet
          mode="squad"
          isOpen
          onClose={() => {}}
          leftPlayer={left}
          rightPlayer={right}
          onAskAnalyst={(prompt, source) => analystCalls.push({ prompt, source })}
        />,
      );
      assert.equal(captured.length, 1);

      // Click Ask Analyst in squad mode
      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst Who Should Start/i }));
      assert.equal(captured.length, 2);
      assert.equal(captured[1]?.event, 'compare_analyst_handoff');
      assert.equal(captured[1]?.properties?.surface, 'quick_compare_squad');
      assert.equal(captured[1]?.properties?.player_count, 2);
      assert.equal(analystCalls[0]?.source, 'quick_compare');

      // Shortlist mode: closed -> open emits compare_sheet_opened with quick_compare_shortlist
      rerender(
        <QuickCompareSheet
          mode="shortlist"
          isOpen={false}
          onClose={() => {}}
          activeComparison={{ target, starter: left, comparison }}
          onAskAnalyst={(prompt, source) => analystCalls.push({ prompt, source })}
        />,
      );
      rerender(
        <QuickCompareSheet
          mode="shortlist"
          isOpen
          onClose={() => {}}
          activeComparison={{ target, starter: left, comparison }}
          onAskAnalyst={(prompt, source) => analystCalls.push({ prompt, source })}
        />,
      );
      assert.equal(captured.length, 3);
      assert.equal(captured[2]?.event, 'compare_sheet_opened');
      assert.equal(captured[2]?.properties?.surface, 'quick_compare_shortlist');
      assert.equal(captured[2]?.properties?.player_count, 2);

      // Click Ask Analyst in shortlist mode
      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst/i }));
      assert.equal(captured.length, 4);
      assert.equal(captured[3]?.event, 'compare_analyst_handoff');
      assert.equal(captured[3]?.properties?.surface, 'quick_compare_shortlist');
      assert.equal(captured[3]?.properties?.player_count, 2);
      assert.equal(analystCalls[1]?.source, 'quick_compare');
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('SquadCompareView and HeadToHeadPanel emit compare_view_tab_changed, compare_third_slot_changed, and compare_analyst_handoff with squad_compare source', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    const { SquadCompareView } = await import('../squad/SquadCompareView');
    const { CompareTrayProvider } = await import('../../context/CompareTrayContext');
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const analystCalls: Array<{ prompt: string; source?: string }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_squad_compare_view' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const p1 = makePlayer({ id: 'p1', uid: 101, name: 'Sam Peeters' });
      const p2 = makePlayer({ id: 'p2', uid: 102, name: 'Ben Janssens' });
      const p3 = makePlayer({ id: 'p3', uid: 103, name: 'Kobe Wouters' });

      render(
        <CompareTrayProvider>
          <SquadCompareView
            players={[p1, p2, p3]}
            onAskAnalyst={(prompt, source) => analystCalls.push({ prompt, source })}
          />
        </CompareTrayProvider>,
      );

      // Zero events on initial mount
      assert.equal(captured.length, 0);

      // Switch tab to Charts and click Charts again (no-op)
      const chartsTab = screen.getByRole('tab', { name: /Charts/i, hidden: true });
      fireEvent.click(chartsTab);
      fireEvent.click(chartsTab);

      const tabEvents = captured.filter((e) => e.event === 'compare_view_tab_changed');
      assert.equal(tabEvents.length, 1);
      assert.equal(tabEvents[0]?.properties?.surface, 'squad_compare');
      assert.equal(tabEvents[0]?.properties?.tab, 'charts');

      // Add 3rd player slot then remove it
      fireEvent.click(screen.getByRole('button', { name: /Add 3rd player to comparison/i }));
      const thirdAdded = captured.filter(
        (e) => e.event === 'compare_third_slot_changed' && e.properties?.action === 'added',
      );
      assert.equal(thirdAdded.length, 1);

      fireEvent.click(screen.getByRole('button', { name: /Remove third player/i }));
      const thirdRemoved = captured.filter(
        (e) => e.event === 'compare_third_slot_changed' && e.properties?.action === 'removed',
      );
      assert.equal(thirdRemoved.length, 1);

      // Switch back to Head-to-Head and trigger Ask Analyst handoff
      fireEvent.click(screen.getByRole('tab', { name: /Head-to-Head/i, hidden: true }));
      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst Who Should Start/i }));

      const handoffs = captured.filter((e) => e.event === 'compare_analyst_handoff');
      assert.equal(handoffs.length, 1);
      assert.equal(handoffs[0]?.properties?.surface, 'squad_compare');
      assert.equal(handoffs[0]?.properties?.player_count, 2);
      assert.equal(analystCalls.length, 1);
      assert.equal(analystCalls[0]?.source, 'squad_compare');
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('uses rem-based auto-fit grids instead of fixed grid-cols-2 across squad and shortlist compare layouts', () => {
    const starter = makePlayer({ id: 'p1', uid: 101, name: 'Sam Peeters' });
    const teammate = makePlayer({ id: 'p2', uid: 102, name: 'Ben Janssens' });
    const target = makeTarget({ uid: 901, name: 'Luca Vermeulen' });
    const comparison = buildTargetVsStarterComparison(target, starter);

    // 1. Squad mode sticky VS header uses 9.5rem auto-fit
    const { rerender } = render(
      <QuickCompareSheet
        mode="squad"
        isOpen
        onClose={() => {}}
        leftPlayer={starter}
        rightPlayer={teammate}
      />,
    );
    const squadDialog = screen.getByRole('dialog', {
      name: 'Compare Sam Peeters versus Ben Janssens',
    });
    const squadHeaderCard = within(squadDialog).getAllByText('Sam Peeters')[1]?.parentElement;
    const squadHeaderGrid = squadHeaderCard?.parentElement;
    assert.ok(
      squadHeaderGrid?.className.includes(
        'grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))]',
      ) && !squadHeaderGrid.className.includes('grid-cols-2'),
      `Expected squad VS header grid to use 9.5rem auto-fit, got: ${squadHeaderGrid?.className}`,
    );

    // 2. Shortlist mode VS header, context cards, and 6-axis delta tiles use rem auto-fit
    rerender(
      <QuickCompareSheet
        mode="shortlist"
        isOpen
        onClose={() => {}}
        activeComparison={{ target, starter, comparison }}
      />,
    );
    const shortlistDialog = screen.getByRole('dialog', {
      name: 'Compare Luca Vermeulen against current senior starter',
    });

    const targetLabel = within(shortlistDialog).getByText('Target');
    const shortlistHeaderGrid = targetLabel.parentElement?.parentElement;
    assert.ok(
      shortlistHeaderGrid?.className.includes(
        'grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))]',
      ) && !shortlistHeaderGrid.className.includes('grid-cols-2'),
      `Expected shortlist VS header grid to use 9.5rem auto-fit, got: ${shortlistHeaderGrid?.className}`,
    );

    const ageCard = within(shortlistDialog).getByText('Age Comparison').parentElement;
    const wageCard = within(shortlistDialog).getByText('Weekly Wage').parentElement;
    assert.ok(
      ageCard?.className.includes('min-w-0') && ageCard.className.includes('break-words'),
      `Expected Age Comparison card to include min-w-0 break-words, got: ${ageCard?.className}`,
    );
    assert.ok(
      wageCard?.className.includes('min-w-0') && wageCard.className.includes('break-words'),
      `Expected Weekly Wage card to include min-w-0 break-words, got: ${wageCard?.className}`,
    );
    const contextGrid = ageCard?.parentElement;
    assert.ok(
      contextGrid?.className.includes(
        'grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))]',
      ) && !contextGrid.className.includes('grid-cols-2'),
      `Expected ShortlistComparisonContextCard grid to use 9.5rem auto-fit, got: ${contextGrid?.className}`,
    );

    const firstAxisLabel = comparison.radarAxes[0]?.label;
    assert.ok(firstAxisLabel, 'Expected at least one radar axis');
    const axisTile = within(shortlistDialog).getByText(firstAxisLabel).parentElement;
    assert.ok(
      axisTile?.className.includes('min-w-0') &&
        axisTile.className.includes('flex-wrap') &&
        axisTile.className.includes('gap-x-2') &&
        axisTile.className.includes('gap-y-1'),
      `Expected 6-axis delta tile to include min-w-0 and flex-wrap gap spacing, got: ${axisTile?.className}`,
    );
    const axisGrid = axisTile?.parentElement;
    assert.ok(
      axisGrid?.className.includes('grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))]') &&
        !axisGrid.className.includes('grid-cols-2'),
      `Expected 6-axis delta grid to use 9rem auto-fit, got: ${axisGrid?.className}`,
    );
  });
});
