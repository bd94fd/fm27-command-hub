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
});
