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
import { makeComponentMatch, makeComponentPlayer } from '../test/componentFixtures';
import type { LastMatchTacticBlueprint } from '../types/fmSave';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { setUsageSignalsEnabled } from '../utils/usageSignals';
import { PlayVsInstructionsCard } from './PlayVsInstructionsCard';

function makeTactic(overrides: Partial<LastMatchTacticBlueprint> = {}): LastMatchTacticBlueprint {
  return {
    source: 'active_save_tactic',
    matchDate: '14/03/2027',
    opponent: 'RWDM',
    competition: 'Challenger Pro League',
    venue: 'H',
    score: '2-1',
    result: 'W',
    xGFor: 2.1,
    xGAgainst: 0.7,
    possession: 58,
    tacticName: '4-3-3 Control Press',
    styleName: 'Control Possession',
    mentality: 'Positive',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-4-2',
    teamInstructions: {
      passingDirectness: 'Shorter',
      pressingIntensity: 'More Often',
      inPossession: ['Shorter Passing', 'Play Out of Defence'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['High Press'],
    },
    starters: [],
    substitutes: [],
    hasDecodedInstructions: true,
    tacticalEffectivenessScore: 82,
    tacticalEffectivenessNotes: [],
    ...overrides,
  };
}

describe('R591 PlayVsInstructionsCard behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders insufficient sample state (<3 competitive matches) and hides Ask Analyst and mobile toggle', () => {
    const kbCalls: Array<string | undefined> = [];
    const analystCalls: string[] = [];

    render(
      <PlayVsInstructionsCard
        matches={[makeComponentMatch({ id: 'm-1' }), makeComponentMatch({ id: 'm-2' })]}
        tactic={makeTactic()}
        onOpenKnowledgeBase={(q) => kbCalls.push(q)}
        onAskAnalyst={(prompt) => analystCalls.push(prompt)}
      />,
    );

    const statusPill = screen.getByText('Need 3+ Matches');
    assert.match(statusPill.className, /border-slate-700/);
    assert.equal(screen.queryByText(/competitive matches$/i), null);
    assert.equal(screen.queryByRole('button', { name: /Ask Analyst/i }), null);
    assert.equal(screen.queryByRole('button', { name: /Details|Hide/i }), null);

    fireEvent.click(screen.getByRole('button', { name: /FM27 Why/i }));
    assert.deepEqual(kbCalls, ['dual-phase pressing']);
    assert.equal(analystCalls.length, 0);
  });

  test('renders aligned status, fires Ask Analyst callback, and toggles mobile Details/Hide grid', () => {
    const analystCalls: string[] = [];
    const alignedMatches = [1, 2, 3, 4].map((idx) =>
      makeComponentMatch({
        id: `aligned-${idx}`,
        possession: 58,
        passCompletion: 86,
        xGFor: 2.0,
        xGAgainst: 0.7,
        shotsFor: '16 (7)',
        shotsAgainst: '6 (2)',
      }),
    );

    const { container } = render(
      <PlayVsInstructionsCard
        matches={alignedMatches}
        tactic={makeTactic()}
        players={[makeComponentPlayer({ pressuresAttempted: 24, pressuresPer90: 14.2 })]}
        onAskAnalyst={(prompt) => analystCalls.push(prompt)}
        onOpenKnowledgeBase={() => {}}
      />,
    );

    assert.ok(screen.getByText('4 competitive matches'));
    const alignedPills = screen.getAllByText('Aligned');
    assert.ok(alignedPills.length >= 2);
    assert.match(alignedPills[0].className, /border-emerald-500/);

    fireEvent.click(screen.getByRole('button', { name: /Ask Analyst/i }));
    assert.equal(analystCalls.length, 1);
    assert.match(analystCalls[0], /4-3-3 Control Press/);
    assert.match(analystCalls[0], /4 competitive matches/);

    const detailsBtn = screen.getByRole('button', { name: /Details/i });
    assert.equal(detailsBtn.getAttribute('aria-expanded'), 'false');
    const checksGrid = container.querySelector('.grid-cols-1.sm\\:grid-cols-2');
    assert.ok(checksGrid);
    assert.match(checksGrid.className, /\bhidden md:grid\b/);

    fireEvent.click(detailsBtn);
    const hideBtn = screen.getByRole('button', { name: /Hide/i });
    assert.equal(hideBtn.getAttribute('aria-expanded'), 'true');
    assert.doesNotMatch(checksGrid.className, /\bhidden\b/);

    fireEvent.click(hideBtn);
    assert.equal(
      screen.getByRole('button', { name: /Details/i }).getAttribute('aria-expanded'),
      'false',
    );
  });

  test('renders drifting and mismatch status pills when match metrics diverge from instructions', () => {
    const driftingMatches = [1, 2, 3].map((idx) =>
      makeComponentMatch({
        id: `drift-${idx}`,
        possession: 49,
        passCompletion: 79,
        xGFor: 1.25,
        xGAgainst: 0.9,
        shotsFor: '12 (4)',
        shotsAgainst: '9 (3)',
      }),
    );

    const { rerender } = render(
      <PlayVsInstructionsCard matches={driftingMatches} tactic={makeTactic()} />,
    );

    const driftingPills = screen.getAllByText('Drifting');
    assert.ok(driftingPills.length >= 1);
    assert.match(driftingPills[0].className, /border-amber-500/);

    const mismatchMatches = [1, 2, 3].map((idx) =>
      makeComponentMatch({
        id: `mismatch-${idx}`,
        possession: 38,
        passCompletion: 70,
        xGFor: 0.65,
        xGAgainst: 2.2,
        shotsFor: '6 (2)',
        shotsAgainst: '18 (8)',
      }),
    );

    rerender(<PlayVsInstructionsCard matches={mismatchMatches} tactic={makeTactic()} />);

    const mismatchPills = screen.getAllByText('Mismatch');
    assert.ok(mismatchPills.length >= 2);
    assert.match(mismatchPills[0].className, /border-rose-500/);
  });

  test('R868: renders Fast Sync badge and PartialSaveNotice wired to onRequestFullSync when isFastSync is true and matches are empty', () => {
    let fullSyncClicks = 0;

    render(
      <PlayVsInstructionsCard
        matches={[]}
        tactic={makeTactic()}
        isFastSync={true}
        onRequestFullSync={() => {
          fullSyncClicks += 1;
        }}
      />,
    );

    const fastSyncBadge = screen.getByText('Fast Sync');
    assert.match(fastSyncBadge.className, /border-amber-500/);
    assert.ok(screen.queryByText('Need 3+ Matches') === null);
    assert.ok(screen.queryByText(/0\/3 logged/i) === null);
    assert.ok(screen.getByTestId('play-vs-instructions-fast-sync-notice'));
    assert.ok(screen.getByText(/Match history skipped in Fast Sync/i));

    fireEvent.click(screen.getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncClicks, 1);
  });

  test('R868: preserves Need 3+ Matches and 0/3 logged headline when isFastSync is false and matches are empty', () => {
    render(
      <PlayVsInstructionsCard
        matches={[]}
        tactic={makeTactic()}
        isFastSync={false}
        onRequestFullSync={() => {}}
      />,
    );

    assert.ok(screen.getByText('Need 3+ Matches'));
    assert.ok(screen.getByText(/0\/3 logged/i));
    assert.ok(screen.queryByTestId('play-vs-instructions-fast-sync-notice') === null);
    assert.ok(screen.queryByRole('button', { name: /Run Full Sync/i }) === null);
  });

  test('emits full_sync_cta_clicked and play_vs_instructions_handoff without tactic names or prompt text, and respects opt-out', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_play_vs_instructions_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      let fullSyncClicks = 0;
      const kbCalls: Array<string | undefined> = [];
      const analystCalls: string[] = [];

      // 1. Fast Sync mode: Full Sync CTA + FM27 Why (status: fast_sync, check_count: 0)
      const { rerender } = render(
        <PlayVsInstructionsCard
          matches={[]}
          tactic={makeTactic({ tacticName: 'Secret Zelzate Press' })}
          isFastSync={true}
          onRequestFullSync={() => {
            fullSyncClicks += 1;
          }}
          onOpenKnowledgeBase={(q) => kbCalls.push(q)}
          onAskAnalyst={(prompt) => analystCalls.push(prompt)}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /Run Full Sync/i }));
      assert.equal(fullSyncClicks, 1);
      assert.deepEqual(
        captured.filter((e) => e.event === 'full_sync_cta_clicked').map((e) => e.properties),
        [{ app_version: '1.0.0', source: 'play_vs_instructions' }],
      );

      fireEvent.click(screen.getByRole('button', { name: /FM27 Why/i }));
      assert.deepEqual<Array<string | undefined>>(kbCalls, ['dual-phase pressing']);
      assert.deepEqual(
        captured.filter((e) => e.event === 'play_vs_instructions_handoff').map((e) => e.properties),
        [
          {
            app_version: '1.0.0',
            target: 'knowledge_base',
            status: 'fast_sync',
            check_count: 0,
          },
        ],
      );

      // 2. Aligned matches: Ask Analyst + FM27 Why emit status + check_count with zero tactic/prompt strings
      const alignedMatches = [1, 2, 3, 4].map((idx) =>
        makeComponentMatch({
          id: `tele-aligned-${idx}`,
          possession: 58,
          passCompletion: 86,
          xGFor: 2.0,
          xGAgainst: 0.7,
          shotsFor: '16 (7)',
          shotsAgainst: '6 (2)',
        }),
      );
      rerender(
        <PlayVsInstructionsCard
          matches={alignedMatches}
          tactic={makeTactic({ tacticName: 'Secret Zelzate Press' })}
          players={[makeComponentPlayer({ pressuresAttempted: 24, pressuresPer90: 14.2 })]}
          onOpenKnowledgeBase={(q) => kbCalls.push(q)}
          onAskAnalyst={(prompt) => analystCalls.push(prompt)}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst/i }));
      assert.equal(analystCalls.length, 1);
      const handoffEvents = captured.filter((e) => e.event === 'play_vs_instructions_handoff');
      assert.equal(handoffEvents.length, 2);
      const analystProps = handoffEvents[1]?.properties;
      assert.equal(analystProps?.target, 'analyst');
      assert.equal(analystProps?.status, 'aligned');
      assert.equal(typeof analystProps?.check_count, 'number');
      assert.ok((analystProps?.check_count as number) > 0);
      assert.equal(JSON.stringify(captured).includes('Secret Zelzate Press'), false);
      assert.equal(JSON.stringify(captured).includes('Review our Play vs Instructions'), false);

      // 3. Opt-out suppresses events while callbacks still execute
      const countBeforeOptOut = captured.length;
      setUsageSignalsEnabled(false);
      fireEvent.click(screen.getByRole('button', { name: /FM27 Why/i }));
      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst/i }));
      assert.equal(kbCalls.length, 2);
      assert.equal(analystCalls.length, 2);
      assert.equal(captured.length, countBeforeOptOut);
    } finally {
      setUsageSignalsEnabled(true);
      resetTelemetryStateForTests();
    }
  });
});
