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
import type { LoanWatchItem, LoanWatchSummary } from '../../utils/loanWatch';
import { LoanWatchSection } from './LoanWatchSection';

function makeLoanWatchItem(overrides: Partial<LoanWatchItem> = {}): LoanWatchItem {
  return {
    key: 'loan-1',
    direction: 'out',
    name: 'Lucas Vermeulen',
    position: 'M (C)',
    age: 19,
    playerId: null,
    otherClub: 'KV Kortrijk',
    loanEnd: '30/06/2027',
    loanMonthsLeft: 4,
    wageSharePct: 100,
    wageSplitLabel: '100% paid by loan club',
    apps: '18',
    minutes: 1420,
    rating: 7.28,
    goals: 3,
    assists: 5,
    last5Ratings: [],
    minutesShare: 0.78,
    verdict: 'Thriving',
    tone: 'emerald',
    reason: 'Regular starter logging strong minutes and ratings.',
    contractExpiresWithLoan: false,
    urgent: false,
    statsPending: false,
    ...overrides,
  };
}

function makeLoanWatchSummary(overrides: Partial<LoanWatchSummary> = {}): LoanWatchSummary {
  return {
    loansOut: [],
    loansIn: [],
    totalActive: 0,
    urgentCount: 0,
    contractRiskCount: 0,
    headline: '0 active loans',
    ...overrides,
  };
}

describe('LoanWatchSection', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders empty state and hides Ask Analyst button when there are no active loans', () => {
    let askedPrompt: string | null = null;
    render(
      <LoanWatchSection
        summary={makeLoanWatchSummary({ headline: 'No active loans' })}
        onAskAnalyst={(prompt) => {
          askedPrompt = prompt;
        }}
      />,
    );

    assert.ok(screen.getByText(/Loan Watch · No active loans/));
    assert.ok(
      screen.getByText('This save has no players out on loan and no borrowed players right now.'),
    );
    assert.equal(screen.queryByText('Ask Analyst about Loans') === null, true);
    assert.equal(askedPrompt, null);
  });

  test('renders Loans Out and Loans In cards, date/club/rating fallbacks, contract-risk badge, and callbacks', () => {
    const outThriving = makeLoanWatchItem({
      key: 'out-1',
      direction: 'out',
      name: 'Lucas Vermeulen',
      position: 'M (C)',
      playerId: 'p-out-1',
      otherClub: 'KV Kortrijk',
      loanMonthsLeft: 4,
      loanEnd: '30/06/2027',
      rating: 7.28,
      goals: 3,
      assists: 5,
      verdict: 'Thriving',
      tone: 'emerald',
      contractExpiresWithLoan: true,
    });
    const outFallback = makeLoanWatchItem({
      key: 'out-2',
      direction: 'out',
      name: 'Wout De Smet',
      position: 'D (C)',
      otherClub: null,
      loanMonthsLeft: null,
      loanEnd: '31/05/2027',
      rating: null,
      verdict: 'Underused — Recall?',
      tone: 'rose',
      reason: 'Barely playing; consider recalling.',
    });
    const inClickable = makeLoanWatchItem({
      key: 'in-1',
      direction: 'in',
      name: 'Mateo Silva',
      position: 'AM (R)',
      playerId: 'p-in-1',
      otherClub: 'Club Brugge',
      loanMonthsLeft: null,
      loanEnd: null,
      rating: 7.41,
      goals: 6,
      assists: 4,
      verdict: 'Key Contributor',
      tone: 'sky',
      reason: 'Driving wing output every week.',
    });
    const inNoId = makeLoanWatchItem({
      key: 'in-2',
      direction: 'in',
      name: 'Noa Peeters',
      position: 'ST (C)',
      playerId: null,
      otherClub: 'Genk',
      loanMonthsLeft: 2,
      rating: 6.8,
      verdict: 'Early Days',
      tone: 'slate',
      reason: 'Recently joined on loan.',
    });

    const selectedIds: string[] = [];
    const analystPrompts: string[] = [];

    render(
      <LoanWatchSection
        summary={makeLoanWatchSummary({
          loansOut: [outThriving, outFallback],
          loansIn: [inClickable, inNoId],
          totalActive: 4,
          urgentCount: 1,
          contractRiskCount: 1,
          headline: '2 out · 2 in',
        })}
        onSelectPlayerById={(id) => selectedIds.push(id)}
        onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
      />,
    );

    assert.ok(screen.getByText(/Loan Watch · 2 out · 2 in/));
    assert.ok(screen.getByText('Loans Out (2)'));
    assert.ok(screen.getByText('Loans In (2)'));

    // Date and club fallbacks
    assert.ok(screen.getByText(/At KV Kortrijk · 4 mo left/));
    assert.ok(screen.getByText(/At -- · Ends 2027-05-31/));
    assert.ok(screen.getByText(/From Club Brugge · End date --/));
    assert.ok(screen.getByText(/rating 7\.28/));
    assert.ok(screen.getByText(/rating --/));
    assert.ok(screen.getByText('Contract ends with loan'));

    // Loans Out does not receive onSelectPlayerById, so its name is not a button
    const outNameEl = screen.getByText(/Lucas Vermeulen/);
    assert.equal(outNameEl.closest('button') === null, true);

    // Loans In with playerId renders an interactive button
    const inButton = screen.getByText(/Mateo Silva/).closest('button');
    assert.equal(inButton !== null, true);
    fireEvent.click(inButton!);
    assert.deepEqual(selectedIds, ['p-in-1']);

    // Loans In without playerId renders a non-interactive span
    const inNoIdEl = screen.getByText(/Noa Peeters/);
    assert.equal(inNoIdEl.closest('button') === null, true);

    // Ask Analyst CTA fires expected prompt
    const askBtn = screen.getByText('Ask Analyst about Loans').closest('button');
    assert.equal(askBtn !== null, true);
    fireEvent.click(askBtn!);
    assert.equal(analystPrompts.length, 1);
    assert.match(analystPrompts[0], /Review every active loan in Loan Watch/);
  });

  test('omits Ask Analyst button when onAskAnalyst prop is undefined', () => {
    render(
      <LoanWatchSection
        summary={makeLoanWatchSummary({
          loansIn: [
            makeLoanWatchItem({
              key: 'in-only',
              direction: 'in',
              playerId: 'p-1',
              verdict: 'Useful Rotation',
              tone: 'amber',
            }),
          ],
          totalActive: 1,
          headline: '1 active',
        })}
      />,
    );

    assert.equal(screen.queryByText('Ask Analyst about Loans') === null, true);
    assert.ok(screen.getByText('Loans In (1)'));
    assert.equal(screen.queryByText(/Loans Out/) === null, true);
  });

  test('R759: omits zeroed counters when statsPending is true and renders one inline PartialSaveNotice with Run Full Sync CTA', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r759_loan_watch' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      let fullSyncClicks = 0;
      render(
        <LoanWatchSection
          summary={makeLoanWatchSummary({
            loansOut: [
              makeLoanWatchItem({
                key: 'out-pending',
                direction: 'out',
                name: 'Pending Loanee',
                apps: '0',
                minutes: 0,
                rating: null,
                goals: 0,
                assists: 0,
                verdict: 'Stats Pending',
                tone: 'slate',
                reason: 'Fast Sync loaded this loan without season match stats.',
                statsPending: true,
              }),
            ],
            totalActive: 1,
            headline: '1 out',
          })}
          onRequestFullSync={() => {
            fullSyncClicks += 1;
          }}
        />,
      );

      assert.ok(screen.getByText('Pending Loanee'));
      assert.equal(screen.queryByText(/0 apps · 0m/), null);
      assert.ok(screen.getByTestId('loan-watch-fast-sync-notice'));

      fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
      assert.equal(fullSyncClicks, 1);
      assert.deepEqual(captured, [
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'loan_watch' },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R940: emits analyst_handoff_clicked with surface loan_watch before onAskAnalyst', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');

    const callOrder: string[] = [];
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r940_loan_watch_handoff_test' },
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
        <LoanWatchSection
          summary={makeLoanWatchSummary({
            loansOut: [makeLoanWatchItem()],
            totalActive: 1,
            headline: '1 out',
          })}
          onAskAnalyst={() => {
            callOrder.push('onAskAnalyst');
          }}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst about Loans/i }));
      assert.deepEqual(callOrder, ['telemetry:analyst_handoff_clicked', 'onAskAnalyst']);
      assert.deepEqual(captured, [
        {
          event: 'analyst_handoff_clicked',
          properties: {
            app_version: '1.0.0',
            surface: 'loan_watch',
          },
        },
      ]);
      assert.equal(JSON.stringify(captured).includes('Lucas Vermeulen'), false);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
