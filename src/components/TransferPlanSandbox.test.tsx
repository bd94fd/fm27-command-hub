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
import { makeComponentPlayer } from '../test/componentFixtures';
import { CurrencyProvider } from '../context/CurrencyContext';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { createMemoryStorage } from '../utils/browserStorage';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from '../utils/usageSignals';
import { __resetFeedbackBusForTests, subscribeFeedback } from '../utils/feedbackBus';
import { PLAN_MAX_MOVES, savePlanMoves } from '../services/transferPlan';
import type { PlanMove } from '../utils/transferPlan';
import { parseAmount, TransferPlanSandbox } from './TransferPlanSandbox';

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

  test('R975: parseAmount accepts k/m shorthand and rejects negatives, repeated suffixes, and trailing junk', () => {
    assert.equal(parseAmount('2.5m'), 2_500_000);
    assert.equal(parseAmount('500k'), 500_000);
    assert.equal(parseAmount('12k'), 12_000);
    assert.equal(parseAmount('£1.25M'), 1_250_000);
    assert.equal(parseAmount('€ 250,000'), 250_000);
    assert.equal(parseAmount('0'), 0);
    assert.equal(parseAmount('.5m'), 500_000);
    assert.equal(parseAmount(''), null);
    assert.equal(parseAmount('   '), null);
    assert.equal(parseAmount('-500'), null);
    assert.equal(parseAmount('-2.5m'), null);
    assert.equal(parseAmount('5kk'), null);
    assert.equal(parseAmount('2.5mx'), null);
    assert.equal(parseAmount('abc'), null);
  });

  test('R975: TransferPlanSandbox accepts shorthand amounts, validates invalid wage/fee inline, and enforces PLAN_MAX_MOVES', () => {
    __resetFeedbackBusForTests();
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
    const finance = {
      balance: 5_000_000,
      monthlyNet: 0,
      monthlyBurnRate: null,
      wagePayrollWeekly: 30_000,
      wageBudgetWeekly: 50_000,
      currencySymbol: '£' as const,
      baselineRunwayMonths: null,
      baselineRunwayLabel: 'Stable',
    };

    const renderSandbox = (clubKey: string) =>
      render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey={clubKey}
          sessionResetNonce={1}
          storage={memoryStorage}
        >
          <CurrencyProvider currencySymbol="£">
            <TransferPlanSandbox squad={squad} finance={finance} />
          </CurrencyProvider>
        </WorkspaceSessionProvider>,
      );

    const { unmount } = renderSandbox('club:r975-shorthand');
    const wageInput = screen.getByLabelText(/Weekly wage/i) as HTMLInputElement;
    const feeInput = screen.getByLabelText(/Transfer fee/i) as HTMLInputElement;
    const addBtn = screen.getByRole('button', { name: /Add to plan/i }) as HTMLButtonElement;

    // Touch keyboards can type k/m shorthand
    assert.equal(wageInput.getAttribute('inputmode'), 'text');
    assert.equal(feeInput.getAttribute('inputmode'), 'text');

    // Fresh empty form has no inline errors
    assert.equal(screen.queryByRole('alert'), null);
    assert.equal(wageInput.getAttribute('aria-invalid'), 'false');
    assert.equal(feeInput.getAttribute('aria-invalid'), 'false');

    // Invalid wage shows inline alert and disables submission
    fireEvent.change(screen.getByLabelText(/Player name/i), { target: { value: 'Wonderkid' } });
    fireEvent.change(wageInput, { target: { value: '12kx' } });
    assert.equal(wageInput.getAttribute('aria-invalid'), 'true');
    assert.match(wageInput.getAttribute('aria-describedby') ?? '', /plan-wage-error/);
    assert.ok(screen.getByRole('alert'));
    assert.equal(addBtn.disabled, true);

    // Fix wage to shorthand 12k, enter invalid fee -> fee error blocks submit (no silent 0 coercion)
    fireEvent.change(wageInput, { target: { value: '12k' } });
    fireEvent.change(feeInput, { target: { value: '2.5mm' } });
    assert.equal(wageInput.getAttribute('aria-invalid'), 'false');
    assert.equal(feeInput.getAttribute('aria-invalid'), 'true');
    assert.match(feeInput.getAttribute('aria-describedby') ?? '', /plan-fee-error/);
    assert.equal(addBtn.disabled, true);

    // Fix fee to £2.5m shorthand -> submits cleanly and shows 1/40 counter
    fireEvent.change(feeInput, { target: { value: '£2.5m' } });
    assert.equal(feeInput.getAttribute('aria-invalid'), 'false');
    assert.equal(addBtn.disabled, false);
    fireEvent.click(addBtn);

    assert.ok(screen.getByText(`Planned moves (1/${PLAN_MAX_MOVES})`));
    assert.ok(screen.getByText(/£2\.50m out/i));

    // Blank fee defaults to 0 for a free transfer
    fireEvent.change(screen.getByLabelText(/Player name/i), { target: { value: 'Free Agent' } });
    fireEvent.change(wageInput, { target: { value: '500k' } });
    fireEvent.click(addBtn);
    assert.ok(screen.getByText(`Planned moves (2/${PLAN_MAX_MOVES})`));

    unmount();

    // Seed 40 moves to verify PLAN_MAX_MOVES cap, warning banner, and undo cap
    const fullClubKey = 'club:r975-full-cap';
    const fullMoves: PlanMove[] = Array.from({ length: PLAN_MAX_MOVES }, (_, i) => ({
      id: `m-${i + 1}`,
      kind: 'sign',
      playerId: null,
      playerName: `Target ${i + 1}`,
      position: 'FWD',
      age: null,
      wagePw: 1_000,
      fee: 0,
      note: null,
    }));
    savePlanMoves(fullMoves, fullClubKey, memoryStorage);

    const undoCallbacks: Array<() => void> = [];
    const unsubscribe = subscribeFeedback((msg) => {
      if (msg.isUndo && msg.action) {
        undoCallbacks.push(() => {
          void msg.action!.run();
        });
      }
    });

    try {
      renderSandbox(fullClubKey);
      assert.ok(screen.getByText(`Planned moves (${PLAN_MAX_MOVES}/${PLAN_MAX_MOVES})`));
      assert.ok(
        screen.getByText(
          new RegExp(`Transfer plan is full \\(${PLAN_MAX_MOVES}/${PLAN_MAX_MOVES} moves\\)`),
        ),
      );
      fireEvent.change(screen.getByLabelText(/Player name/i), {
        target: { value: 'Move 41' },
      });
      fireEvent.change(screen.getByLabelText(/Weekly wage/i), { target: { value: '10k' } });
      const cappedAddBtn = screen.getByRole('button', {
        name: /Add to plan/i,
      }) as HTMLButtonElement;
      assert.equal(cappedAddBtn.disabled, true);

      // Remove 1 move (now 39/40), add a new move (back to 40/40), then trigger Undo -> stays capped at 40
      const removeBtns = screen.getAllByRole('button', { name: /Remove .* from the plan/i });
      fireEvent.click(removeBtns[0]);
      assert.ok(screen.getByText(`Planned moves (${PLAN_MAX_MOVES - 1}/${PLAN_MAX_MOVES})`));
      assert.equal(cappedAddBtn.disabled, false);
      fireEvent.click(cappedAddBtn);
      assert.ok(screen.getByText(`Planned moves (${PLAN_MAX_MOVES}/${PLAN_MAX_MOVES})`));

      assert.equal(undoCallbacks.length, 1);
      act(() => {
        undoCallbacks[0]();
      });
      assert.ok(screen.getByText(`Planned moves (${PLAN_MAX_MOVES}/${PLAN_MAX_MOVES})`));
    } finally {
      unsubscribe();
      __resetFeedbackBusForTests();
    }
  });
});
