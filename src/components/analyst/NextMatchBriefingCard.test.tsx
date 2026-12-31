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
import { NextMatchBriefingCard } from './NextMatchBriefingCard';

describe('R877 NextMatchBriefingCard CTA hierarchy', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders Build Match Plan with sky info ActionButton styling rather than solid emerald', () => {
    const prompts: string[] = [];
    render(
      <NextMatchBriefingCard
        briefing={{
          opponentName: 'Arsenal',
          venueLabel: 'Home',
          competition: 'Premier League',
          dateLabel: '2027-04-24',
          opponentStandingLabel: '2nd (68 pts)',
          suggestedPrompt: 'Build a match plan vs Arsenal',
        }}
        onAskAnalyst={(prompt) => prompts.push(prompt)}
      />,
    );

    const btn = screen.getByRole('button', { name: /Build Match Plan/i });
    assert.match(btn.className, /(?:^|\s)bg-sky-500(?:\s|$)/);
    assert.doesNotMatch(btn.className, /(?:^|\s)bg-emerald-500(?:\s|$)/);
    assert.match(btn.className, /\bmin-h-\[44px\]/);

    fireEvent.click(btn);
    assert.deepEqual(prompts, ['Build a match plan vs Arsenal']);
  });

  test('R940: emits analyst_handoff_clicked with surface next_match_briefing before onAskAnalyst without prompt PII', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');

    const callOrder: string[] = [];
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r940_next_match_briefing_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              callOrder.push(`telemetry:${event}`);
              captured.push({ event, properties });
            },
          }),
        },
      );

      render(
        <NextMatchBriefingCard
          briefing={{
            opponentName: 'Arsenal',
            venueLabel: 'Home',
            competition: 'Premier League',
            dateLabel: '2027-04-24',
            opponentStandingLabel: '2nd (68 pts)',
            suggestedPrompt: 'Build a match plan vs Arsenal',
          }}
          onAskAnalyst={() => {
            callOrder.push('onAskAnalyst');
          }}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /Build Match Plan/i }));
      assert.deepEqual(callOrder, ['telemetry:analyst_handoff_clicked', 'onAskAnalyst']);
      assert.deepEqual(captured, [
        {
          event: 'analyst_handoff_clicked',
          properties: {
            app_version: '1.0.0',
            surface: 'next_match_briefing',
          },
        },
      ]);
      assert.equal(JSON.stringify(captured).includes('Arsenal'), false);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
