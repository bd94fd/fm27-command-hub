/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { FinanceScenarioPanel } from './FinanceScenarioPanel';

describe('R723 FinanceScenarioPanel interactions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders unavailable fallback when required financial inputs are missing', () => {
    render(
      <FinanceScenarioPanel
        balance={null}
        monthlyNet={null}
        monthlyBurnRate={null}
        wagePayrollWeekly={null}
        wageBudgetWeekly={null}
        currencySymbol="£"
        baselineRunwayMonths={null}
        baselineRunwayLabel="Unknown"
      />,
    );

    assert.equal(screen.queryByLabelText('Weekly wage change'), null);
    assert.equal(screen.queryByRole('button', { name: /Reset/i }), null);
    assert.ok(screen.getByText(/What if/i));
  });

  test('handles all four numeric inputs, sign-aware hints, runway tone shifts, and Reset', () => {
    render(
      <FinanceScenarioPanel
        balance={300_000}
        monthlyNet={-40_000}
        monthlyBurnRate={40_000}
        wagePayrollWeekly={20_000}
        wageBudgetWeekly={25_000}
        currencySymbol="£"
        baselineRunwayMonths={7.5}
        baselineRunwayLabel="7.5 mo"
      />,
    );

    const wageInput = screen.getByLabelText('Weekly wage change') as HTMLInputElement;
    const sponsorInput = screen.getByLabelText('Sponsorship change a year') as HTMLInputElement;
    const feeOutInput = screen.getByLabelText('Transfer fee paid') as HTMLInputElement;
    const feeInInput = screen.getByLabelText('Transfer fee received') as HTMLInputElement;

    assert.equal(screen.queryByRole('button', { name: /Reset/i }), null);

    // Invalid / partial inputs parse safely as 0
    fireEvent.change(wageInput, { target: { value: '-' } });
    assert.equal(screen.queryByRole('button', { name: /Reset/i }), null);
    fireEvent.change(wageInput, { target: { value: 'abc' } });
    assert.equal(screen.queryByRole('button', { name: /Reset/i }), null);

    // Positive wage signing + large transfer fee paid pushes balance negative & runway Critical
    fireEvent.change(wageInput, { target: { value: '5,000' } });
    fireEvent.change(feeOutInput, { target: { value: '450000' } });
    assert.ok(screen.getAllByText(/\+£5\.00K\/wk/i).length >= 1);
    assert.ok(screen.getAllByText(/£450K/i).length >= 1);
    assert.ok(screen.getByRole('button', { name: /Reset/i }));
    assert.ok(screen.getByRole('status'));

    // Warning runway tone: moderate fee out keeps balance positive with ~4 mo runway
    fireEvent.change(wageInput, { target: { value: '' } });
    fireEvent.change(feeOutInput, { target: { value: '140000' } });
    assert.ok(screen.getByText(/7\.5 mo →/));

    // Positive scenario: negative wage cut + positive sponsorship + fee received improves runway to healthy/emerald
    fireEvent.change(feeOutInput, { target: { value: '' } });
    fireEvent.change(wageInput, { target: { value: '-10000' } });
    fireEvent.change(sponsorInput, { target: { value: '120000' } });
    fireEvent.change(feeInInput, { target: { value: '200000' } });
    assert.ok(screen.getAllByText(/-£10\.0K\/wk/i).length >= 1);
    assert.ok(screen.getAllByText(/\+£120K\/yr/i).length >= 1);
    assert.ok(screen.getAllByText(/£200K/i).length >= 1);

    // Negative sponsorship hint branch
    fireEvent.change(sponsorInput, { target: { value: '-60000' } });
    assert.ok(screen.getByText(/-£60K\/yr/i));

    // Reset clears all 4 fields and hides Reset button
    fireEvent.click(screen.getByRole('button', { name: /Reset/i }));
    assert.equal(wageInput.value, '');
    assert.equal(sponsorInput.value, '');
    assert.equal(feeOutInput.value, '');
    assert.equal(feeInInput.value, '');
    assert.equal(screen.queryByRole('button', { name: /Reset/i }), null);
  });

  test('R905: emits finance_scenario_projected on blur and debounce without per-keystroke spam or raw currency amounts, and emits finance_scenario_reset', async (t) => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r905_finance_scenario' },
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
      const { unmount } = render(
        <FinanceScenarioPanel
          balance={300_000}
          monthlyNet={-40_000}
          monthlyBurnRate={40_000}
          wagePayrollWeekly={20_000}
          wageBudgetWeekly={25_000}
          currencySymbol="£"
          baselineRunwayMonths={7.5}
          baselineRunwayLabel="7.5 mo"
        />,
      );

      const wageInput = screen.getByLabelText('Weekly wage change') as HTMLInputElement;
      const feeOutInput = screen.getByLabelText('Transfer fee paid') as HTMLInputElement;

      // Rapid keystrokes must not emit immediately
      fireEvent.change(wageInput, { target: { value: '5' } });
      fireEvent.change(wageInput, { target: { value: '50' } });
      fireEvent.change(wageInput, { target: { value: '500' } });
      fireEvent.change(wageInput, { target: { value: '5000' } });
      assert.equal(
        captured.filter((entry) => entry.event === 'finance_scenario_projected').length,
        0,
        'Expected zero per-keystroke emissions before blur or debounce',
      );

      // Blur emits once
      fireEvent.blur(wageInput);
      // Duplicate blur with unchanged delta must NOT emit again
      fireEvent.blur(wageInput);
      const afterBlur = captured.filter((entry) => entry.event === 'finance_scenario_projected');
      assert.equal(afterBlur.length, 1);
      assert.deepEqual(afterBlur[0].properties, {
        app_version: '1.0.0',
        active_input_count: 1,
        has_wage_delta: true,
        has_sponsorship_delta: false,
        has_fee_out: false,
        has_fee_in: false,
        status_after: 'Warning',
      });

      // Second change committed via 600ms debounce (pushing runway critical)
      t.mock.timers.enable({ apis: ['setTimeout'] });
      fireEvent.change(feeOutInput, { target: { value: '450000' } });
      assert.equal(
        captured.filter((entry) => entry.event === 'finance_scenario_projected').length,
        1,
      );
      act(() => {
        t.mock.timers.tick(680);
      });
      t.mock.timers.reset();
      const afterDebounce = captured.filter(
        (entry) => entry.event === 'finance_scenario_projected',
      );
      assert.equal(afterDebounce.length, 2);
      assert.deepEqual(afterDebounce[1].properties, {
        app_version: '1.0.0',
        active_input_count: 2,
        has_wage_delta: true,
        has_sponsorship_delta: false,
        has_fee_out: true,
        has_fee_in: false,
        status_after: 'Critical',
      });

      // Zero raw currency amounts leaked
      const serialized = JSON.stringify(afterDebounce);
      assert.equal(serialized.includes('5000'), false);
      assert.equal(serialized.includes('450000'), false);
      assert.equal(serialized.includes('300000'), false);

      // Reset emits finance_scenario_reset once
      fireEvent.click(screen.getByRole('button', { name: /Reset/i }));
      const resetEvents = captured.filter((entry) => entry.event === 'finance_scenario_reset');
      assert.equal(resetEvents.length, 1);
      assert.deepEqual(resetEvents[0].properties, {
        app_version: '1.0.0',
        active_input_count: 2,
      });

      unmount();
    } finally {
      t.mock.timers.reset();
      resetTelemetryStateForTests();
    }
  });
});
