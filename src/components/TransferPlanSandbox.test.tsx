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
import { makeComponentPlayer } from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { createMemoryStorage } from '../utils/browserStorage';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from '../utils/usageSignals';
import { TransferPlanSandbox } from './TransferPlanSandbox';

describe('R797 TransferPlanSandbox telemetry', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('emits PII-free transfer_plan_move_added, transfer_plan_move_removed, and transfer_plan_cleared events and respects opt-out', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r797_sandbox_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const memoryStorage = createMemoryStorage();
    const squad = [
      makeComponentPlayer({
        id: 'p-1',
        name: 'Joris Midfielder',
        position: 'M (C)',
        age: 26,
        wagePw: 5_000,
      }),
    ];

    render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="club:sandbox-r797"
        sessionResetNonce={1}
        storage={memoryStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <TransferPlanSandbox
            squad={squad}
            finance={{
              balance: 2_000_000,
              monthlyNet: 0,
              monthlyBurnRate: null,
              wagePayrollWeekly: 30_000,
              wageBudgetWeekly: 50_000,
              currencySymbol: '£',
              baselineRunwayMonths: null,
              baselineRunwayLabel: 'Stable',
            }}
          />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    // 1. Add a signing move
    fireEvent.change(screen.getByLabelText(/Player name/i), {
      target: { value: 'Secret Target Name' },
    });
    fireEvent.change(screen.getByLabelText(/Weekly wage/i), { target: { value: '4500' } });
    fireEvent.change(screen.getByLabelText(/Transfer fee/i), { target: { value: '250000' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to plan/i }));

    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'transfer_plan_move_added');
    assert.equal(captured[0].properties?.kind, 'sign');
    assert.equal(captured[0].properties?.position_group, 'FWD');
    assert.equal(captured[0].properties?.total_move_count, 1);
    assert.doesNotMatch(JSON.stringify(captured), /Secret Target Name/);

    // 2. Add a second move, then remove one move
    fireEvent.change(screen.getByLabelText(/Player name/i), {
      target: { value: 'Second Target' },
    });
    fireEvent.change(screen.getByLabelText(/Weekly wage/i), { target: { value: '3000' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to plan/i }));
    assert.equal(captured.length, 2);
    assert.equal(captured[1].properties?.total_move_count, 2);

    const removeButtons = screen.getAllByRole('button', { name: /Remove .* from the plan/i });
    fireEvent.click(removeButtons[0]);
    assert.equal(captured.length, 3);
    assert.equal(captured[2].event, 'transfer_plan_move_removed');
    assert.equal(captured[2].properties?.kind, 'sign');
    assert.equal(captured[2].properties?.remaining_move_count, 1);

    // 3. Clear remaining plan (armed confirm button: click twice) and verify focus handoff
    fireEvent.click(screen.getByRole('button', { name: /Clear plan/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm clear/i }));
    assert.equal(captured.length, 4);
    assert.equal(captured[3].event, 'transfer_plan_cleared');
    assert.equal(captured[3].properties?.cleared_count, 1);
    const moveTypeGroup = screen.getByRole('group', { name: 'Type of planned move' });
    const firstMoveTypeBtn = moveTypeGroup.querySelector('button');
    assert.ok(firstMoveTypeBtn, 'Expected first move-type button in group');
    assert.equal(
      document.activeElement,
      firstMoveTypeBtn,
      'Confirming Clear plan must move focus to the first move-type button when the control unmounts',
    );

    // 4. Opt-out suppresses subsequent sandbox events
    setUsageSignalsEnabled(false);
    fireEvent.change(screen.getByLabelText(/Player name/i), {
      target: { value: 'Opted Out Target' },
    });
    fireEvent.change(screen.getByLabelText(/Weekly wage/i), { target: { value: '2000' } });
    fireEvent.click(screen.getByRole('button', { name: /Add to plan/i }));
    assert.equal(captured.length, 4);
  });
});
