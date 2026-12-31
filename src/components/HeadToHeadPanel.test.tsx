/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createComponentTestHarness, fireEvent, render, screen } from '../test/domTestHarness';
import type { HeadToHeadComparisonModel } from '../utils/headToHeadComparison';
import type { AnalystPromptSourceValue } from '../utils/telemetry';
import { HeadToHeadPanel } from './HeadToHeadPanel';

function makeModel(overrides: Partial<HeadToHeadComparisonModel> = {}): HeadToHeadComparisonModel {
  return {
    mode: 'squad_vs_squad',
    isGoalkeeperMatchup: false,
    hasPer90Comparison: true,
    left: {
      id: 'p-bram',
      source: 'squad',
      name: 'Bram De Vries',
      position: 'ST',
      age: 23,
      starsLabel: '4.0★ / 4.5★',
      wagePw: 12_000,
      wageLabel: '£12k/wk',
      minutes: 2100,
      bestIpRole: 'AF',
      bestIpFit: 86,
      bestOopRole: 'Pressing Forward',
      bestOopFit: 81,
    },
    right: {
      id: 'p-niels',
      source: 'squad',
      name: 'Niels Verheyen',
      position: 'ST',
      age: 26,
      starsLabel: '3.5★ / 3.5★',
      wagePw: 18_000,
      wageLabel: '£18k/wk',
      minutes: 1950,
      bestIpRole: 'PF',
      bestIpFit: 79,
      bestOopRole: 'Pressing Forward',
      bestOopFit: 84,
    },
    verdict: 'Bram De Vries offers higher attacking ceiling and lower wage cost.',
    edges: [
      {
        category: 'In-Possession Fit',
        winner: 'left',
        winnerName: 'Bram De Vries',
        detail: 'Bram leads AF fit by +7%.',
      },
      {
        category: 'Out-of-Possession Fit',
        winner: 'right',
        winnerName: 'Niels Verheyen',
        detail: 'Niels leads OOP fit by +3%.',
      },
      {
        category: 'Contract Security',
        winner: 'even',
        winnerName: 'Even',
        detail: 'Both signed through 2029.',
      },
    ],
    profileRows: [
      {
        key: 'ip_fit',
        label: 'Best IP Role Fit',
        group: 'Role & Profile',
        leftValue: 86,
        rightValue: 79,
        leftFormatted: '86%',
        rightFormatted: '79%',
        leftBarPct: 86,
        rightBarPct: 79,
        edge: 'left',
      },
      {
        key: 'oop_fit',
        label: 'Best OOP Role Fit',
        group: 'Role & Profile',
        leftValue: 81,
        rightValue: 84,
        leftFormatted: '81%',
        rightFormatted: '84%',
        leftBarPct: 81,
        rightBarPct: 84,
        edge: 'right',
      },
    ],
    outputRows: [
      {
        key: 'goals_90',
        label: 'Goals / 90',
        group: 'Per-90 Output',
        leftValue: 0.72,
        rightValue: 0.54,
        leftFormatted: '0.72',
        rightFormatted: '0.54',
        leftBarPct: 90,
        rightBarPct: 68,
        edge: 'left',
      },
    ],
    ...overrides,
  };
}

test('HeadToHeadPanel toggles edge details, renders snapshot cards, and invokes onAskAnalyst across sources', () => {
  const harness = createComponentTestHarness();
  try {
    const analystCalls: Array<{ prompt: string; source?: AnalystPromptSourceValue }> = [];

    const { rerender } = render(
      <HeadToHeadPanel
        model={makeModel()}
        headingLevel={2}
        analystSource="compare_tray"
        handoffPlayerCount={3}
        onAskAnalyst={(prompt, source) => analystCalls.push({ prompt, source })}
      />,
    );

    // Snapshot cards rendered
    assert.ok(screen.getByText('Bram De Vries'));
    assert.ok(screen.getByText('Niels Verheyen'));
    assert.ok(screen.getByText('Real Season Per-90 Output'));

    // Edge details collapsed initially, expanded on Why click, collapsed on second click
    const whyBtn = screen.getByRole('button', { name: /Why/i });
    assert.equal(whyBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByText(/Bram leads AF fit by \+7%/), null);

    fireEvent.click(whyBtn);
    assert.equal(whyBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText(/Bram leads AF fit by \+7%/));
    assert.ok(screen.getByText(/Niels leads OOP fit by \+3%/));
    assert.ok(screen.getByText(/Both signed through 2029/));

    fireEvent.click(whyBtn);
    assert.equal(whyBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByText(/Bram leads AF fit by \+7%/), null);

    // Ask Analyst click forwards prompt and source
    fireEvent.click(screen.getByRole('button', { name: /Ask Analyst Who Should Start/i }));
    assert.equal(analystCalls.length, 1);
    assert.equal(analystCalls[0].source, 'compare_tray');
    assert.match(analystCalls[0].prompt, /Bram De Vries/);

    // Test quick_compare and squad_compare sources + hideSnapshotCards + GK empty output
    rerender(
      <HeadToHeadPanel
        model={makeModel({
          isGoalkeeperMatchup: true,
          outputRows: [],
        })}
        hideSnapshotCards
        analystSource="quick_compare"
        onAskAnalyst={(prompt, source) => analystCalls.push({ prompt, source })}
      />,
    );
    assert.equal(screen.queryByText('Bram De Vries'), null);
    assert.ok(screen.getByText('Real Season Goalkeeping Output'));
    assert.ok(screen.getByText(/at least 90 decoded minutes/i));

    fireEvent.click(screen.getByRole('button', { name: /Ask Analyst Who Should Start/i }));
    assert.equal(analystCalls[1].source, 'quick_compare');

    rerender(
      <HeadToHeadPanel
        model={makeModel({
          mode: 'squad_vs_shortlist',
          outputRows: [],
        })}
        analystSource="squad_compare"
        onAskAnalyst={(prompt, source) => analystCalls.push({ prompt, source })}
      />,
    );
    assert.ok(
      screen.getByText(/Scouted shortlist targets do not include club per-90 match stats/i),
    );
    fireEvent.click(screen.getByRole('button', { name: /Ask Analyst Who Should Start/i }));
    assert.equal(analystCalls[2].source, 'squad_compare');
  } finally {
    harness.cleanup();
  }
});

test('R952: HeadToHeadPanel compactDesktop applies compact desktop layout classes without altering default callers', () => {
  const harness = createComponentTestHarness();
  try {
    const { container, rerender } = render(<HeadToHeadPanel model={makeModel()} />);
    const defaultRoot = container.firstElementChild as HTMLElement;
    assert.doesNotMatch(defaultRoot.className, /\blg:space-y-2\b/);

    rerender(<HeadToHeadPanel model={makeModel()} compactDesktop />);
    const compactRoot = container.firstElementChild as HTMLElement;
    assert.match(compactRoot.className, /\blg:space-y-2\b/);
    assert.ok(
      container.querySelector('.lg\\:py-2'),
      'Expected compact desktop vertical padding on snapshot and metric cards',
    );
    assert.ok(
      container.querySelector('.lg\\:flex-row'),
      'Expected compact horizontal desktop layout for Who Has the Edge banner',
    );

    // Expanding Why details still works in compactDesktop mode
    const whyBtn = screen.getByRole('button', { name: /Why/i });
    fireEvent.click(whyBtn);
    assert.equal(whyBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText(/Bram leads AF fit by \+7%/));
  } finally {
    harness.cleanup();
  }
});
