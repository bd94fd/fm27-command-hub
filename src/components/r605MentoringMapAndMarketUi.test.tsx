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
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { CurrencyProvider } from '../context/CurrencyContext';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ClubFinancialInput } from '../utils/transferAudit';
import { MentoringOptimizerCard } from './MentoringOptimizerCard';
import { computeInfluenceMapLabelLayouts } from './MentoringInfluenceMap';
import { CaptaincyAuditPanel } from './CaptaincyAuditPanel';
import { buildCaptaincyAudit } from '../utils/captaincyAudit';
import { SquadTrainingView } from './squad/SquadTrainingView';

function makePlayer(
  overrides: Partial<PlayerRecord> & { id: string; uid: number; name: string },
): PlayerRecord {
  return {
    number: 8,
    position: 'MC',
    age: 24,
    ability: 3.0,
    potential: 4.0,
    wagePw: 12_000,
    expires: '2028-06-30',
    nation: 'England',
    personality: 'Balanced',
    status: 'Starter',
    squadUnit: 'First Team',
    rating: 7.0,
    apps: '14',
    minutes: 1120,
    goals: 2,
    assists: 2,
    xG: 1.3,
    xGPer90: 0.11,
    xA: 1.4,
    xAPer90: 0.12,
    drbPer90: 1.0,
    prPassesPer90: 4.4,
    hdrPct: 50,
    intPer90: 1.2,
    tckPct: 72,
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 13,
      jumpingReach: 12,
      determination: 12,
      passing: 13,
      finishing: 11,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 12,
      leadership: 12,
    },
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    ...overrides,
  };
}

function makeTarget(overrides: Partial<RecruitmentTarget> & { name: string }): RecruitmentTarget {
  return {
    uid: 8001,
    primaryPosition: 'MC',
    age: 30,
    currentClub: 'Mentor United',
    isFreeAgent: false,
    nationality: 'England',
    personality: 'Model Citizen',
    transferValue: 1_200_000,
    demandedWageEur: 14_000,
    currentWagePw: 14_000,
    expires: '2027-06-30',
    contractExpiryMonths: 12,
    attributes: {
      determination: 18,
      leadership: 17,
    },
    ...overrides,
  };
}

const SAMPLE_FINANCES: ClubFinancialInput = {
  transferBudgetRemaining: 2_500_000,
  wageBudgetWeekly: 120_000,
  wagePayrollWeekly: 80_000,
};

function makeTestSquad(): PlayerRecord[] {
  return [
    makePlayer({
      id: 'm-1',
      uid: 101,
      name: 'Captain Leader',
      position: 'DC',
      age: 31,
      ability: 4.0,
      potential: 4.0,
      status: 'Starter',
      isCaptain: true,
      personality: 'Model Citizen',
      attributes: { determination: 18, leadership: 18 },
    }),
    makePlayer({
      id: 'm-risk',
      uid: 102,
      name: 'Risky Veteran',
      position: 'ST',
      age: 29,
      ability: 4.0,
      potential: 4.0,
      status: 'Starter',
      isViceCaptain: true,
      personality: 'Slack',
      attributes: { determination: 6, leadership: 16 },
    }),
    makePlayer({
      id: 'y-1',
      uid: 103,
      name: 'Prospect One',
      position: 'DC',
      age: 18,
      ability: 2.0,
      potential: 4.5,
      status: 'Youth',
      personality: 'Balanced',
      attributes: { determination: 9, leadership: 6 },
    }),
    makePlayer({
      id: 'y-2',
      uid: 104,
      name: 'Prospect Two',
      position: 'MC',
      age: 19,
      ability: 2.0,
      potential: 4.5,
      status: 'Youth',
      personality: 'Fickle',
      attributes: { determination: 8, leadership: 6 },
    }),
    makePlayer({
      id: 'y-3',
      uid: 105,
      name: 'Prospect Three',
      position: 'MC',
      age: 18,
      ability: 2.0,
      potential: 4.5,
      status: 'Youth',
      personality: 'Balanced',
      attributes: { determination: 10, leadership: 5 },
    }),
  ];
}

describe('R605: Influence vs Personality Map & Sign a Mentor UI', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    window.localStorage.clear();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders Influence vs Personality Map with zones, group chips, player inspector, and Ranked List toggle', () => {
    const squad = makeTestSquad();
    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={[]}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText('Influence vs Personality Map'));
    assert.ok(screen.getAllByText('Good Mentors').length >= 1);
    assert.ok(screen.getAllByText('High-Influence Risk').length >= 1);

    // Mentee-to-mentor SVG link exists
    const linkLines = container.querySelectorAll('[data-link-group]');
    assert.ok(linkLines.length >= 1);

    // Persistent sr-only polite live region is mounted before any interaction
    const liveStatus = screen.getByTestId('influence-map-status');
    assert.equal(liveStatus.getAttribute('role'), 'status');
    assert.equal(liveStatus.getAttribute('aria-live'), 'polite');
    assert.equal(liveStatus.getAttribute('aria-atomic'), 'true');
    assert.ok(liveStatus.className.includes('sr-only'));
    assert.equal(liveStatus.textContent, '');

    // Pointer hover updates the visual inspector strip without spamming the live region
    const riskDot = container.querySelector('[data-player-dot="m-risk"]');
    assert.ok(riskDot);
    act(() => {
      fireEvent.mouseEnter(riskDot);
    });
    assert.ok(screen.getByTestId('influence-map-inspector').textContent?.includes('Risky Veteran'));
    assert.equal(liveStatus.textContent, '');

    // Focus updates both visual inspector and polite live region
    const captainDot = container.querySelector('[data-player-dot="m-1"]');
    assert.ok(captainDot);
    act(() => {
      fireEvent.focus(captainDot);
    });
    assert.ok(liveStatus.textContent?.includes('Captain Leader'));
    assert.match(liveStatus.textContent ?? '', /Influence \d+/);

    // Click a player dot to inspect and announce
    act(() => {
      fireEvent.click(riskDot);
    });
    const inspector = screen.getByTestId('influence-map-inspector');
    assert.ok(inspector.textContent?.includes('Risky Veteran'));
    assert.ok(inspector.textContent?.includes('Slack'));
    assert.ok(liveStatus.textContent?.includes('Risky Veteran'));
    assert.ok(liveStatus.textContent?.includes('High-Influence Risk'));

    // Keyboard activation on another dot updates visual inspector and live region
    act(() => {
      fireEvent.keyDown(captainDot, { key: 'Enter' });
    });
    assert.ok(
      screen.getByTestId('influence-map-inspector').textContent?.includes('Captain Leader'),
    );
    assert.ok(liveStatus.textContent?.includes('Captain Leader'));
    assert.ok(liveStatus.textContent?.includes('Good Mentor'));

    // Click a group filter chip to isolate that group
    const groupBar = screen.getByRole('group', {
      name: /Filter influence map by mentoring group/i,
    });
    const groupButtons = Array.from(groupBar.querySelectorAll('button')) as HTMLButtonElement[];
    assert.ok(groupButtons.length >= 2);
    const firstGroupBtn = groupButtons[1]!;
    act(() => {
      fireEvent.click(firstGroupBtn);
    });
    assert.equal(firstGroupBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(riskDot.getAttribute('data-dimmed'), 'true');

    // Toggle back to All groups
    act(() => {
      fireEvent.click(groupButtons[0]!);
    });
    assert.equal(riskDot.getAttribute('data-dimmed'), 'false');

    // Switch to accessible Ranked List table view
    const rankedBtn = screen.getByRole('tab', { name: /Ranked List/i });
    act(() => {
      fireEvent.click(rankedBtn);
    });
    const table = screen.getByRole('table');
    assert.ok(table.textContent?.includes('Captain Leader'));
    assert.ok(table.textContent?.includes('Risky Veteran'));
  });

  test('renders Sign a Mentor panel with budget filters, Best Value badge, Track Target, Ask Analyst, and empty states', () => {
    const squad = makeTestSquad();
    const targets: RecruitmentTarget[] = [
      makeTarget({
        uid: 8001,
        name: 'Top Paid Mentor',
        primaryPosition: 'MC',
        age: 29,
        personality: 'Model Citizen',
        transferValue: 2_000_000,
        demandedWageEur: 20_000,
        attributes: { determination: 19, leadership: 18 },
      }),
      makeTarget({
        uid: 8002,
        name: 'Free Agent Mentor',
        primaryPosition: 'MC',
        age: 31,
        currentClub: 'Free Agent',
        isFreeAgent: true,
        personality: 'Model Professional',
        transferValue: 0,
        demandedWageEur: 7_000,
        attributes: { determination: 18, leadership: 17 },
      }),
    ];

    const trackedCalls: RecruitmentTarget[] = [];
    const analystPrompts: string[] = [];

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={targets}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
            onToggleTrackTarget={(t) => trackedCalls.push(t)}
            onAskAnalyst={(p) => analystPrompts.push(p)}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText('Sign a Mentor'));

    // Filters initialized from finances (2.5M transfer budget, 40k wage headroom, default age 34)
    const maxFeeInput = screen.getByLabelText(/^Max Fee/i) as HTMLInputElement;
    const maxWageInput = screen.getByLabelText(/^Max Wage/i) as HTMLInputElement;
    const maxAgeInput = screen.getByLabelText(/^Max Age/i) as HTMLInputElement;
    assert.equal(maxFeeInput.hasAttribute('aria-label'), false);
    assert.equal(maxWageInput.hasAttribute('aria-label'), false);
    assert.equal(maxAgeInput.hasAttribute('aria-label'), false);
    assert.equal(maxFeeInput.value, '2500000');
    assert.equal(maxWageInput.value, '40000');
    assert.equal(maxAgeInput.value, '34');

    // Candidate cards + Best Value badge rendered
    const cards = screen.getAllByTestId('mentor-market-card');
    assert.equal(cards.length, 2);
    assert.ok(screen.getByText('Best Value'));
    assert.ok(screen.getByText('Free Agent Mentor'));

    // Track Target triggers callback
    const trackButtons = screen.getAllByRole('button', { name: /Track Target/i });
    act(() => {
      fireEvent.click(trackButtons[0]!);
    });
    assert.equal(trackedCalls.length, 1);

    // Rerender with target tracked -> shows Tracking state
    rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={targets}
            finances={SAMPLE_FINANCES}
            trackedTargets={[trackedCalls[0]!]}
            onToggleTrackTarget={(t) => trackedCalls.push(t)}
            onAskAnalyst={(p) => analystPrompts.push(p)}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );
    assert.ok(screen.getAllByRole('button', { name: /Tracking/i }).length >= 1);

    // Ask Analyst on candidate card
    const firstCard = screen.getAllByTestId('mentor-market-card')[0]!;
    const cardButtons = Array.from(firstCard.querySelectorAll('button')) as HTMLButtonElement[];
    const cardAskBtn = cardButtons.find((b) => b.textContent?.includes('Ask Analyst'));
    assert.ok(cardAskBtn);
    act(() => {
      fireEvent.click(cardAskBtn);
    });
    assert.equal(analystPrompts.length, 1);
    assert.ok(analystPrompts[0]?.includes('mentoring'));

    // Tightening maxAge to 25 triggers filtered empty state + Clear filters restores results
    act(() => {
      fireEvent.change(maxAgeInput, { target: { value: '25' } });
      fireEvent.blur(maxAgeInput);
    });
    assert.ok(
      screen.getByText(/No external mentors improve the current plan within these filters/i),
    );

    const clearBtns = screen.getAllByRole('button', { name: /Clear filters|Reset filters/i });
    act(() => {
      fireEvent.click(clearBtns[0]!);
    });
    assert.equal(screen.getAllByTestId('mentor-market-card').length, 2);

    // Empty state when all targets lack personality & Determination
    rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={[
              makeTarget({
                uid: 8099,
                name: 'Unscouted Target',
                personality: '',
                attributes: {},
              }),
            ]}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );
    assert.ok(screen.getByText(/Imported targets lack visible personality & Determination/i));

    // Empty state when no targets loaded at all
    rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={[]}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );
    assert.ok(screen.getByText(/No external targets loaded/i));
  });

  test('SquadTrainingView threads recruitmentTargets, finances, trackedTargets, and onToggleTrackTarget into MentoringOptimizerCard', () => {
    const squad = makeTestSquad();
    const target = makeTarget({
      uid: 8100,
      name: 'Threaded Mentor',
      primaryPosition: 'MC',
      age: 30,
      transferValue: 500_000,
      demandedWageEur: 12_000,
      personality: 'Model Citizen',
      attributes: { determination: 18, leadership: 17 },
    });
    const tracked: RecruitmentTarget[] = [];

    render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <SquadTrainingView
            players={squad}
            upcomingFixtures={[]}
            saveDate="2026-09-01"
            recruitmentTargets={[target]}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
            onToggleTrackTarget={(t) => tracked.push(t)}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    assert.ok(screen.getByText('Influence vs Personality Map'));
    assert.ok(screen.getByText('Threaded Mentor'));

    const trackBtn = screen.getByRole('button', { name: /Track Target/i });
    act(() => {
      fireEvent.click(trackBtn);
    });
    assert.equal(tracked.length, 1);
    assert.equal(tracked[0]?.name, 'Threaded Mentor');
  });

  test('Influence Map SVG avoids nested-interactive and keeps player dot visible text inside aria-label (WCAG 2.5.3)', () => {
    const squad = makeTestSquad();
    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={[]}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    // Interactive SVG must not use role="img" with focusable descendants
    const imgSvgsWithFocusable = Array.from(container.querySelectorAll('svg[role="img"]')).filter(
      (svg) => svg.querySelector('[tabindex], [role="button"], button') !== null,
    );
    assert.equal(imgSvgsWithFocusable.length, 0);

    // Interactive player dot buttons must not contain inline <text> nodes;
    // inline labels render in a separate aria-hidden="true" layer above all dots
    // and still match the leading prefix of the dot's aria-label.
    const dots = Array.from(container.querySelectorAll('[data-player-dot]'));
    assert.ok(dots.length >= 1);
    for (const dot of dots) {
      assert.equal(dot.querySelector('text'), null);
    }

    const inlineLabels = Array.from(
      container.querySelectorAll('g[aria-hidden="true"] text[data-player-label]'),
    );
    assert.ok(inlineLabels.length >= 1);
    for (const labelEl of inlineLabels) {
      const playerId = labelEl.getAttribute('data-player-label');
      const dot = container.querySelector(`[data-player-dot="${playerId}"]`);
      assert.ok(dot, `Expected matching player dot for label ${playerId}`);
      const visible = (labelEl.textContent ?? '').trim();
      const ariaLabel = dot.getAttribute('aria-label') ?? '';
      assert.ok(visible.length > 0);
      assert.ok(
        ariaLabel.startsWith(visible),
        `Expected aria-label "${ariaLabel}" to start with visible label "${visible}"`,
      );
    }
  });

  test('Influence Map player dots omit outline-none and render a dedicated focus-visible SVG ring decoupled from hover', () => {
    const squad = makeTestSquad();
    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={[]}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    const dots = Array.from(container.querySelectorAll('[data-player-dot]')) as SVGGElement[];
    assert.ok(dots.length >= 2, 'Expected at least two player dots on Influence Map');

    for (const dot of dots) {
      const cls = dot.getAttribute('class') ?? '';
      assert.equal(cls.includes('outline-none'), false, 'Player dot must not set outline-none');
      assert.ok(cls.includes('group'), 'Player dot must include group class');
      assert.ok(
        cls.includes('focus-visible:opacity-100'),
        'Player dot must keep full opacity on focus-visible',
      );
      const focusRing = dot.querySelector('[data-focus-ring="true"]');
      assert.ok(focusRing, 'Expected dedicated [data-focus-ring="true"] inside player dot');
      const ringCls = focusRing.getAttribute('class') ?? '';
      assert.ok(ringCls.includes('pointer-events-none'));
      assert.ok(ringCls.includes('opacity-0'));
      assert.ok(ringCls.includes('group-focus-visible:opacity-100'));
      assert.equal(focusRing.querySelectorAll('circle').length, 2);
    }

    // Focus first dot, then hover a different dot; first dot's focus ring stays mounted & driven by CSS
    act(() => {
      fireEvent.focus(dots[0]!);
    });
    act(() => {
      fireEvent.mouseEnter(dots[1]!);
    });
    const firstDotRing = dots[0]!.querySelector('[data-focus-ring="true"]');
    assert.ok(
      firstDotRing,
      'Expected focused dot ring to remain mounted when another dot is hovered',
    );
    assert.ok(
      (firstDotRing.getAttribute('class') ?? '').includes('group-focus-visible:opacity-100'),
    );
  });

  test('R672: emits mentoring_map_interacted and mentoring_market_action with zero PII and guards no-op clicks', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r671_mentoring_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const squad = makeTestSquad();
      const mentorTarget: RecruitmentTarget = makeTarget({
        uid: 9901,
        name: 'Veteran Mentor Target',
        age: 31,
        primaryPosition: 'MC',
        personality: 'Model Citizen',
        transferValue: 150_000,
        transferValueState: 'ok',
        currentWagePw: 2_500,
        isFreeAgent: false,
      });

      const analystPrompts: string[] = [];
      let tracked: RecruitmentTarget[] = [];

      const { rerender } = render(
        <CurrencyProvider currencySymbol="£">
          <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
            <MentoringOptimizerCard
              players={squad}
              recruitmentTargets={[mentorTarget]}
              finances={SAMPLE_FINANCES}
              trackedTargets={tracked}
              onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
              onToggleTrackTarget={(target) => {
                tracked = tracked.some((t) => t.uid === target.uid) ? [] : [target];
              }}
            />
          </WorkspaceSessionProvider>
        </CurrencyProvider>,
      );

      // Initial mount emits zero events
      assert.equal(captured.length, 0);

      // Map group filter: clicking already-active "All Groups" is a no-op
      const groupBar = screen.getByRole('group', {
        name: /Filter influence map by mentoring group/i,
      });
      const groupButtons = Array.from(groupBar.querySelectorAll('button')) as HTMLButtonElement[];
      act(() => {
        fireEvent.click(groupButtons[0]!);
      });
      assert.equal(captured.length, 0);

      // Clicking Group 1 emits group_filter_changed with group_scope: 'group'; re-clicking is no-op
      act(() => {
        fireEvent.click(groupButtons[1]!);
      });
      act(() => {
        fireEvent.click(groupButtons[1]!);
      });

      // Switching to Ranked List emits view_mode_changed with group_scope: 'group'
      const rankedBtn = screen.getByRole('tab', { name: /Ranked List/i });
      act(() => {
        fireEvent.click(rankedBtn);
      });

      // Switching back to All Groups emits group_filter_changed with view_mode: 'list', group_scope: 'all'
      act(() => {
        fireEvent.click(groupButtons[0]!);
      });

      // Market Finder: switch to Sign a Mentor panel or interact with candidate buttons if visible
      const marketCard = screen.queryByTestId('mentor-market-card');
      if (marketCard) {
        const cardButtons = Array.from(
          marketCard.querySelectorAll('button'),
        ) as HTMLButtonElement[];
        const askBtn = cardButtons.find((b) => /Ask Analyst/i.test(b.textContent ?? ''));
        const trackBtn = cardButtons.find((b) => /Track Target/i.test(b.textContent ?? ''));
        assert.ok(askBtn, 'Expected Ask Analyst button inside mentor-market-card');
        assert.ok(trackBtn, 'Expected Track Target button inside mentor-market-card');
        act(() => {
          fireEvent.click(askBtn);
          fireEvent.click(trackBtn);
        });
        assert.equal(analystPrompts.length, 1);

        // Re-render with tracked target and toggle off
        rerender(
          <CurrencyProvider currencySymbol="£">
            <WorkspaceSessionProvider
              clubKey="club:test-fc"
              isDemoMode={false}
              sessionResetNonce={0}
            >
              <MentoringOptimizerCard
                players={squad}
                recruitmentTargets={[mentorTarget]}
                finances={SAMPLE_FINANCES}
                trackedTargets={[mentorTarget]}
                onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
                onToggleTrackTarget={() => {}}
              />
            </WorkspaceSessionProvider>
          </CurrencyProvider>,
        );
        const updatedCard = screen.getByTestId('mentor-market-card');
        const untrackBtn = (
          Array.from(updatedCard.querySelectorAll('button')) as HTMLButtonElement[]
        ).find((b) => /Tracking/i.test(b.textContent ?? ''));
        assert.ok(untrackBtn, 'Expected Tracking button inside mentor-market-card');
        act(() => {
          fireEvent.click(untrackBtn);
        });
      }

      assert.deepEqual(captured.slice(0, 3), [
        {
          event: 'mentoring_map_interacted',
          properties: {
            app_version: '1.0.0',
            action: 'group_filter_changed',
            view_mode: 'chart',
            group_scope: 'group',
          },
        },
        {
          event: 'mentoring_map_interacted',
          properties: {
            app_version: '1.0.0',
            action: 'view_mode_changed',
            view_mode: 'list',
            group_scope: 'group',
          },
        },
        {
          event: 'mentoring_map_interacted',
          properties: {
            app_version: '1.0.0',
            action: 'group_filter_changed',
            view_mode: 'list',
            group_scope: 'all',
          },
        },
      ]);
      if (marketCard) {
        assert.deepEqual(captured.slice(3), [
          {
            event: 'mentoring_market_action',
            properties: { app_version: '1.0.0', action: 'analyst_handoff' },
          },
          {
            event: 'mentoring_market_action',
            properties: { app_version: '1.0.0', action: 'track_toggled', tracked: true },
          },
          {
            event: 'mentoring_market_action',
            properties: { app_version: '1.0.0', action: 'track_toggled', tracked: false },
          },
        ]);
      }
      assert.doesNotMatch(
        JSON.stringify(captured),
        /Captain Leader|Veteran Mentor Target|Prospect One/,
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('skips mounting MentoringMarketFinder while collapsed on mobile until Details is clicked', () => {
    harness.matchMedia.setMatches(() => true);
    const squad = makeTestSquad();
    const targets: RecruitmentTarget[] = [
      makeTarget({
        uid: 8201,
        name: 'Mobile Deferred Mentor',
        primaryPosition: 'MC',
        age: 30,
        personality: 'Model Citizen',
        transferValue: 500_000,
        demandedWageEur: 10_000,
        attributes: { determination: 18, leadership: 17 },
      }),
    ];

    render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={targets}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    // Collapsed on mobile: MentoringMarketFinder must not be mounted
    assert.equal(screen.queryByText('Sign a Mentor'), null);
    assert.equal(screen.queryByTestId('mentor-market-card'), null);

    // Expanding mobile details mounts MentoringMarketFinder
    const detailsBtn = screen.getByRole('button', { name: /Details/i });
    act(() => {
      fireEvent.click(detailsBtn);
    });

    assert.ok(screen.getByText('Sign a Mentor'));
    assert.equal(screen.getAllByTestId('mentor-market-card').length, 1);
  });

  test('debounces rapid multi-keystroke filter edits and flushes cleanly on reset', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const squad = makeTestSquad();
      const targets: RecruitmentTarget[] = [
        makeTarget({
          uid: 8301,
          name: 'Paid Mentor',
          primaryPosition: 'MC',
          age: 29,
          personality: 'Model Citizen',
          transferValue: 2_000_000,
          demandedWageEur: 18_000,
          attributes: { determination: 19, leadership: 18 },
        }),
        makeTarget({
          uid: 8302,
          name: 'Budget Mentor',
          primaryPosition: 'MC',
          age: 31,
          personality: 'Model Professional',
          transferValue: 400_000,
          demandedWageEur: 8_000,
          attributes: { determination: 18, leadership: 17 },
        }),
      ];

      render(
        <CurrencyProvider currencySymbol="£">
          <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
            <MentoringOptimizerCard
              players={squad}
              recruitmentTargets={targets}
              finances={SAMPLE_FINANCES}
              trackedTargets={[]}
            />
          </WorkspaceSessionProvider>
        </CurrencyProvider>,
      );

      const maxFeeInput = screen.getByLabelText(/^Max Fee/i) as HTMLInputElement;
      assert.equal(screen.getAllByTestId('mentor-market-card').length, 2);

      // Simulate rapid multi-keystroke typing into Max Fee ('5', '50', '500', '5000', '50000', '500000')
      for (const val of ['5', '50', '500', '5000', '50000', '500000']) {
        act(() => {
          fireEvent.change(maxFeeInput, { target: { value: val } });
        });
      }

      // Input updates immediately, while debounced query has not yet dropped Paid Mentor
      assert.equal(maxFeeInput.value, '500000');
      assert.equal(screen.getAllByTestId('mentor-market-card').length, 2);

      // Advance mock timer past debounce window -> single coalesced filter update applies
      act(() => {
        t.mock.timers.tick(220);
      });
      assert.equal(screen.getAllByTestId('mentor-market-card').length, 1);
      assert.ok(screen.getByText('Budget Mentor'));
      assert.equal(screen.queryByText('Paid Mentor'), null);

      // Typing a new restrictive value then immediately clicking Clear filters cancels pending timer
      act(() => {
        fireEvent.change(maxFeeInput, { target: { value: '100' } });
      });
      const clearBtn = screen.getByRole('button', { name: /Clear filters/i });
      act(() => {
        fireEvent.click(clearBtn);
      });
      assert.equal(maxFeeInput.value, '');
      assert.equal(screen.getAllByTestId('mentor-market-card').length, 2);

      // Ensure no stale debounce timer overwrites the cleared filters
      act(() => {
        t.mock.timers.tick(220);
      });
      assert.equal(screen.getAllByTestId('mentor-market-card').length, 2);
    } finally {
      t.mock.timers.reset();
    }
  });

  test('R688: computeInfluenceMapLabelLayouts avoids bounding-box overlaps for clustered players', () => {
    const clusteredPoints = [
      {
        playerId: 'p1',
        name: 'Alpha Mentor',
        age: 30,
        position: 'DC',
        status: 'Starter' as const,
        personality: 'Model Citizen',
        personalityTier: 'elite' as const,
        ability: 4.0,
        influence: 60,
        influenceTier: 'Highly Influential' as const,
        personalityScore: 70,
        determination: 18,
        leadership: 16,
        quadrant: 'good_mentor' as const,
        groupId: 'g1',
        groupLabel: 'Group 1',
        groupRole: 'mentor' as const,
        isCaptain: true,
        isViceCaptain: false,
      },
      {
        playerId: 'p2',
        name: 'Beta Prospect',
        age: 18,
        position: 'DC',
        status: 'Youth' as const,
        personality: 'Driven',
        personalityTier: 'solid' as const,
        ability: 2.5,
        influence: 61,
        influenceTier: 'Influential' as const,
        personalityScore: 70,
        determination: 14,
        leadership: 8,
        quadrant: 'good_mentor' as const,
        groupId: 'g1',
        groupLabel: 'Group 1',
        groupRole: 'mentee' as const,
        isCaptain: false,
        isViceCaptain: false,
      },
      {
        playerId: 'p3',
        name: 'Gamma Prospect',
        age: 19,
        position: 'MC',
        status: 'Youth' as const,
        personality: 'Resolute',
        personalityTier: 'solid' as const,
        ability: 2.5,
        influence: 60,
        influenceTier: 'Influential' as const,
        personalityScore: 69,
        determination: 13,
        leadership: 7,
        quadrant: 'good_mentor' as const,
        groupId: 'g1',
        groupLabel: 'Group 1',
        groupRole: 'mentee' as const,
        isCaptain: false,
        isViceCaptain: false,
      },
    ];

    const layouts = computeInfluenceMapLabelLayouts(clusteredPoints, clusteredPoints);
    assert.equal(layouts.length, 3);
    for (let i = 0; i < layouts.length; i++) {
      for (let j = i + 1; j < layouts.length; j++) {
        const a = layouts[i]!.box;
        const b = layouts[j]!.box;
        const overlaps = !(
          a.right <= b.left ||
          a.left >= b.right ||
          a.bottom <= b.top ||
          a.top >= b.bottom
        );
        assert.equal(
          overlaps,
          false,
          `Labels ${layouts[i]!.playerId} and ${layouts[j]!.playerId} should not overlap`,
        );
      }
    }

    // R876: custom measured dimensions scale label placement cleanly within the wider plot bounds
    const wideLayouts = computeInfluenceMapLabelLayouts(clusteredPoints, clusteredPoints, {
      width: 900,
      height: 320,
    });
    assert.equal(wideLayouts.length, 3);
    assert.ok(
      wideLayouts.some((l) => l.box.right > 560) &&
        wideLayouts.every((l) => l.box.left >= 54 && l.box.right <= 878 && l.box.bottom <= 272),
      `Expected wide-container labels to scale into 900x320 plot bounds, got ${JSON.stringify(wideLayouts)}`,
    );
  });

  test('R688: explorer panel collapses/expands, market finder paginates top-3 candidates without nested scroll, and SVG labels render paint-order halos', () => {
    const squad = makeTestSquad();
    const targets = [
      makeTarget({ uid: 9101, name: 'Mentor One', transferValue: 200_000, demandedWageEur: 8_000 }),
      makeTarget({ uid: 9102, name: 'Mentor Two', transferValue: 300_000, demandedWageEur: 9_000 }),
      makeTarget({
        uid: 9103,
        name: 'Mentor Three',
        transferValue: 400_000,
        demandedWageEur: 10_000,
      }),
      makeTarget({
        uid: 9104,
        name: 'Mentor Four',
        transferValue: 500_000,
        demandedWageEur: 11_000,
      }),
    ];

    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={targets}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    // SVG inline labels include paint-order halo styling
    const inlineLabel = container.querySelector('[data-player-label]') as SVGTextElement | null;
    assert.ok(inlineLabel, 'Expected at least one inline SVG player label');
    assert.equal(inlineLabel.style.paintOrder, 'stroke');

    // Market finder shows top 3 candidates initially without a nested max-h scroll box
    assert.equal(container.querySelector('.max-h-\\[430px\\]'), null);
    assert.equal(screen.getAllByTestId('mentor-market-card').length, 3);
    const showAllBtn = screen.getByRole('button', { name: 'Show all (4)' });
    fireEvent.click(showAllBtn);
    assert.equal(screen.getAllByTestId('mentor-market-card').length, 4);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    assert.equal(screen.getAllByTestId('mentor-market-card').length, 3);

    // Explorer panel collapses and expands cleanly
    const collapseBtn = screen.getByLabelText('Collapse influence map and mentor market explorer');
    fireEvent.click(collapseBtn);
    assert.equal(screen.queryByText('Influence vs Personality Map'), null);
    fireEvent.click(screen.getByLabelText('Expand influence map and mentor market explorer'));
    assert.ok(screen.getByText('Influence vs Personality Map'));
  });

  test('R695: remounts MentoringMarketFinder on snapshotResetNonce so fee and wage ceilings re-sync to the new club finances', () => {
    const squad = makeTestSquad();
    const expensiveMentor = makeTarget({
      uid: 9201,
      name: 'Wealthy Club Mentor',
      transferValue: 1_500_000,
      demandedWageEur: 25_000,
    });
    const budgetMentor = makeTarget({
      uid: 9202,
      name: 'Budget Club Mentor',
      transferValue: 80_000,
      demandedWageEur: 1_500,
    });

    const wealthyFinances: ClubFinancialInput = {
      transferBudgetRemaining: 2_500_000,
      wageBudgetWeekly: 120_000,
      wagePayrollWeekly: 80_000,
    };
    const lowerBudgetFinances: ClubFinancialInput = {
      transferBudgetRemaining: 150_000,
      wageBudgetWeekly: 12_000,
      wagePayrollWeekly: 9_000,
    };

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider
          clubKey="club:wealthy-fc"
          isDemoMode={false}
          sessionResetNonce={0}
        >
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={[expensiveMentor, budgetMentor]}
            finances={wealthyFinances}
            trackedTargets={[]}
            snapshotResetNonce={0}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    const feeInput = screen.getByLabelText(/Max Fee/i) as HTMLInputElement;
    const wageInput = screen.getByLabelText(/Max Wage/i) as HTMLInputElement;
    assert.equal(feeInput.value, '2500000');
    assert.equal(wageInput.value, '40000');
    assert.ok(screen.getByText('Wealthy Club Mentor'));

    // Switch to lower-budget club with incremented snapshotResetNonce
    rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:budget-fc" isDemoMode={false} sessionResetNonce={1}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={[expensiveMentor, budgetMentor]}
            finances={lowerBudgetFinances}
            trackedTargets={[]}
            snapshotResetNonce={1}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    const updatedFeeInput = screen.getByLabelText(/Max Fee/i) as HTMLInputElement;
    const updatedWageInput = screen.getByLabelText(/Max Wage/i) as HTMLInputElement;
    assert.equal(updatedFeeInput.value, '150000');
    assert.equal(updatedWageInput.value, '3000');
    assert.equal(screen.queryByText('Wealthy Club Mentor'), null);
    assert.ok(screen.getByText('Budget Club Mentor'));
  });

  test('R711: MentoringMarketFinder stays quiet on initial mount, announces settled filter counts/empty/missing-attribute states, and exposes DisclosureButton aria-expanded + aria-controls', () => {
    const squad = makeTestSquad();
    const targets: RecruitmentTarget[] = [1, 2, 3, 4].map((idx) =>
      makeTarget({
        uid: 9300 + idx,
        name: `Live Mentor ${idx}`,
        age: 30,
        isFreeAgent: true,
        transferValue: 0,
        demandedWageEur: 4_000,
        attributes: { determination: 19, leadership: 18 },
      }),
    );

    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={targets}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    const statusRegion = screen.getByTestId('mentor-market-filter-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(statusRegion.textContent, '');

    // Show all / Show fewer uses DisclosureButton with valid mounted aria-controls target
    const showAllBtn = screen.getByRole('button', { name: 'Show all (4)' });
    assert.equal(showAllBtn.getAttribute('aria-expanded'), 'false');
    const controlsId = showAllBtn.getAttribute('aria-controls');
    assert.ok(controlsId, 'Expected Show all DisclosureButton to expose aria-controls');
    assert.ok(
      document.getElementById(controlsId),
      'Expected aria-controls target element to remain mounted while collapsed',
    );
    act(() => {
      fireEvent.click(showAllBtn);
    });
    const showFewerBtn = screen.getByRole('button', { name: 'Show fewer' });
    assert.equal(showFewerBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(showFewerBtn.getAttribute('aria-controls'), controlsId);
    act(() => {
      fireEvent.click(showFewerBtn);
    });
    assert.equal(
      screen.getByRole('button', { name: 'Show all (4)' }).getAttribute('aria-expanded'),
      'false',
    );

    // Narrowing Max Age to 25 announces zero-results state without wrapping Reset filters inside status region
    const maxAgeInput = screen.getByLabelText(/^Max Age/i) as HTMLInputElement;
    act(() => {
      fireEvent.change(maxAgeInput, { target: { value: '25' } });
      fireEvent.blur(maxAgeInput);
    });
    assert.equal(statusRegion.textContent, '0 external mentors match the current filters.');
    const resetBtn = screen.getByRole('button', { name: /Reset filters/i });
    assert.equal(statusRegion.contains(resetBtn), false);

    // Resetting filters announces the restored candidate count
    act(() => {
      fireEvent.click(resetBtn);
    });
    assert.equal(statusRegion.textContent, '4 external mentors match the current filters.');

    // Missing-attribute targets announce the missing-attribute notice
    rerender(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={[
              makeTarget({
                uid: 9399,
                name: 'Unscouted Mentor',
                personality: '',
                attributes: {},
              }),
            ]}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );
    assert.equal(
      statusRegion.textContent,
      'Imported targets are missing visible personality and Determination.',
    );
  });

  test('R716: CaptaincyAuditPanel renders holders, top 3, concerns, excluded disclosure toggle, empty state, and Analyst CTA', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'cap-1',
        uid: 9401,
        name: 'Aging Captain',
        position: 'D (C)',
        age: 34,
        isCaptain: true,
        expires: '30/06/2027',
        contractExpiryMonths: 4,
        personality: 'Temperamental',
        status: 'Starter',
        attributes: { leadership: 16, determination: 14, teamwork: 13 },
      }),
      makePlayer({
        id: 'vc-1',
        uid: 9402,
        name: 'Loanee Vice',
        position: 'M (C)',
        age: 26,
        isViceCaptain: true,
        onLoan: true,
        personality: 'Resolute',
        status: 'Starter',
        attributes: { leadership: 14, determination: 15, teamwork: 14 },
      }),
      makePlayer({
        id: 'succ-1',
        uid: 9403,
        name: 'Future Captain',
        position: 'M (C)',
        age: 25,
        expires: '30/06/2030',
        contractExpiryMonths: 36,
        personality: 'Model Professional',
        status: 'Starter',
        attributes: { leadership: 18, determination: 17, teamwork: 16 },
      }),
      makePlayer({
        id: 'youth-1',
        uid: 9404,
        name: 'Young Prospect',
        position: 'ST (C)',
        age: 19,
        expires: '30/06/2030',
        contractExpiryMonths: 36,
        personality: 'Model Citizen',
        status: 'Rotation',
        attributes: { leadership: 15, determination: 17, teamwork: 15 },
      }),
    ];

    const report = buildCaptaincyAudit(players, '15/02/2027');
    const prompts: string[] = [];

    const { rerender } = render(
      <CaptaincyAuditPanel report={report} onAskAnalyst={(p) => prompts.push(p)} />,
    );

    assert.ok(screen.getByTestId('captaincy-audit-panel'));
    assert.ok(screen.getAllByText('Aging Captain').length >= 1);
    assert.ok(screen.getAllByText('Loanee Vice').length >= 1);
    assert.ok(screen.getAllByText('Future Captain').length >= 1);
    assert.ok(screen.getAllByText(/On Loan/).length >= 1);
    assert.ok(screen.getByText(/5m left/));

    fireEvent.click(screen.getByRole('button', { name: /Audit Captaincy in Analyst/i }));
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /Audit our FM27 club captaincy/);

    const excludedBtn = screen.getByRole('button', { name: /Excluded Players/i });
    fireEvent.click(excludedBtn);
    assert.ok(screen.getByText('Young Prospect'));
    fireEvent.click(excludedBtn);
    assert.equal(screen.queryByText('Young Prospect'), null);

    // Empty state
    const emptyReport = buildCaptaincyAudit([], '15/02/2027');
    rerender(<CaptaincyAuditPanel report={emptyReport} />);
    assert.equal(screen.getAllByText('Not assigned in save').length, 2);
    assert.ok(screen.getByText(/No permanent senior players meet the 23\+ age/i));
  });

  test('R740: CaptaincyAuditPanel emits captaincy_audit_analyst_handoff with has_concerns and candidate_count and zero PII', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r740_captaincy_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const players: PlayerRecord[] = [
        makePlayer({
          id: 'cap-1',
          uid: 9501,
          name: 'Aging Captain',
          position: 'D (C)',
          age: 34,
          isCaptain: true,
          expires: '30/06/2027',
          contractExpiryMonths: 4,
          personality: 'Temperamental',
          status: 'Starter',
          attributes: { leadership: 16, determination: 14, teamwork: 13 },
        }),
        makePlayer({
          id: 'succ-1',
          uid: 9502,
          name: 'Future Captain',
          position: 'M (C)',
          age: 25,
          expires: '30/06/2030',
          contractExpiryMonths: 36,
          personality: 'Model Professional',
          status: 'Starter',
          attributes: { leadership: 18, determination: 17, teamwork: 16 },
        }),
      ];

      const report = buildCaptaincyAudit(players, '15/02/2027');
      const prompts: string[] = [];

      render(<CaptaincyAuditPanel report={report} onAskAnalyst={(p) => prompts.push(p)} />);

      fireEvent.click(screen.getByRole('button', { name: /Audit Captaincy in Analyst/i }));
      assert.equal(prompts.length, 1);
      assert.deepEqual(captured, [
        {
          event: 'captaincy_audit_analyst_handoff',
          properties: {
            app_version: '1.0.0',
            has_concerns: true,
            candidate_count: report.topCandidates.length,
          },
        },
      ]);
      assert.doesNotMatch(JSON.stringify(captured), /Aging Captain|Future Captain/);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R747: CaptaincyAuditPanel stacks header vertically on mobile, wraps candidate header and StatusBadge pills, and tightens mobile padding', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'cap-1',
        uid: 9601,
        name: 'Aging Captain',
        position: 'D (C)',
        age: 34,
        isCaptain: true,
        expires: '30/06/2027',
        contractExpiryMonths: 4,
        personality: 'Model Professional',
        status: 'Starter',
        attributes: { leadership: 17, determination: 16, teamwork: 16 },
      }),
      makePlayer({
        id: 'succ-1',
        uid: 9602,
        name: 'Future Captain',
        position: 'M (C)',
        age: 25,
        expires: '30/06/2030',
        contractExpiryMonths: 36,
        personality: 'Model Professional',
        status: 'Starter',
        attributes: { leadership: 18, determination: 17, teamwork: 16 },
      }),
    ];
    const report = buildCaptaincyAudit(players, '15/02/2027');
    render(<CaptaincyAuditPanel report={report} onAskAnalyst={() => {}} />);

    const panel = screen.getByTestId('captaincy-audit-panel');
    assert.match(panel.className, /\bp-3 sm:p-4\b/);

    const headerRow = panel.firstElementChild as HTMLElement;
    assert.match(headerRow.className, /\bflex-col sm:flex-row\b/);

    const analystBtn = screen.getByRole('button', { name: /Audit Captaincy in Analyst/i });
    assert.match(analystBtn.className, /\bw-full sm:w-auto\b/);
    assert.ok(analystBtn.className.split(/\s+/).includes('min-h-[44px]'));

    const candidatesLabel = screen.getByText('Top 3 Permanent Candidates');
    const candidatesHeaderRow = candidatesLabel.parentElement?.parentElement;
    assert.ok(candidatesHeaderRow && /\bflex-wrap\b/.test(candidatesHeaderRow.className));

    // All StatusBadge pills inside CaptaincyAuditPanel allow wrapping (whitespace-normal)
    const personalityBadges = screen.getAllByText('Model Professional');
    assert.ok(personalityBadges.length >= 1);
    for (const badge of personalityBadges) {
      assert.match(badge.className, /\bwhitespace-normal\b/);
    }
  });

  test('R759: CaptaincyAuditPanel makes captains, candidates, concerns, and excluded players interactive when onSelectPlayer is provided, expands >5 concerns, and MentoringOptimizerCard maps playerId to PlayerRecord', () => {
    const selectedIds: string[] = [];
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'cap-1',
        uid: 9701,
        name: 'Captain Skipper',
        position: 'D (C)',
        age: 34,
        isCaptain: true,
        expires: '30/06/2027',
        contractExpiryMonths: 4,
        personality: 'Model Professional',
        status: 'Starter',
        attributes: { leadership: 17, determination: 16, teamwork: 15 },
      }),
      makePlayer({
        id: 'vc-1',
        uid: 9702,
        name: 'Vice Skipper',
        position: 'M (C)',
        age: 29,
        isViceCaptain: true,
        expires: '30/06/2029',
        contractExpiryMonths: 24,
        personality: 'Professional',
        status: 'Starter',
        attributes: { leadership: 15, determination: 15, teamwork: 15 },
      }),
      makePlayer({
        id: 'cand-1',
        uid: 9703,
        name: 'Candidate One',
        position: 'D (C)',
        age: 25,
        expires: '30/06/2030',
        contractExpiryMonths: 36,
        personality: 'Model Citizen',
        status: 'Starter',
        attributes: { leadership: 18, determination: 17, teamwork: 16 },
      }),
      makePlayer({
        id: 'exc-1',
        uid: 9704,
        name: 'Loaned Star',
        position: 'ST',
        age: 20,
        expires: '30/06/2027',
        contractExpiryMonths: 4,
        personality: 'Professional',
        status: 'Starter',
        attributes: { leadership: 15, determination: 15, teamwork: 14 },
      }),
    ];
    const baseReport = buildCaptaincyAudit(players, '15/02/2027');
    const report = {
      ...baseReport,
      concerns: Array.from({ length: 7 }, (_, i) => ({
        id: `concern-${i + 1}`,
        severity: 'high' as const,
        title: `Leadership Concern ${i + 1}`,
        detail: `Concern detail ${i + 1}`,
        playerId: i === 0 ? 'cap-1' : null,
        playerName: i === 0 ? 'Concerned Skipper' : `Squad Risk ${i + 1}`,
      })),
    };

    const { rerender } = render(
      <CaptaincyAuditPanel report={report} onSelectPlayer={(id) => selectedIds.push(id)} />,
    );

    // Interactive buttons with 44px mobile touch target
    const capBtns = screen.getAllByRole('button', { name: 'Captain Skipper' });
    assert.ok(capBtns[0]!.className.includes('min-h-[44px]'));
    fireEvent.click(capBtns[0]!);
    fireEvent.click(screen.getAllByRole('button', { name: 'Vice Skipper' })[0]!);
    fireEvent.click(screen.getAllByRole('button', { name: 'Candidate One' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Concerned Skipper' }));

    // Expand excluded players section and click excluded player
    fireEvent.click(screen.getByRole('button', { name: /Show Excluded Players/i }));
    fireEvent.click(screen.getByRole('button', { name: /Loaned Star/i }));

    assert.deepEqual(selectedIds, ['cap-1', 'vc-1', 'cand-1', 'cap-1', 'exc-1']);

    // Concerns: 5 visible initially, DisclosureButton reveals all 7
    assert.ok(screen.getByText('Leadership Concern 5'));
    assert.equal(screen.queryByText('Leadership Concern 6'), null);
    fireEvent.click(screen.getByRole('button', { name: /Show all concerns \(7\)/i }));
    assert.ok(screen.getByText('Leadership Concern 7'));
    fireEvent.click(screen.getByRole('button', { name: /Show fewer concerns/i }));
    assert.equal(screen.queryByText('Leadership Concern 7'), null);

    // Without onSelectPlayer, names render as plain text rather than buttons
    rerender(<CaptaincyAuditPanel report={report} />);
    assert.equal(screen.queryByRole('button', { name: 'Captain Skipper' }), null);
    assert.ok(screen.getAllByText('Captain Skipper').length >= 1);
  });

  test('R843: MentoringMarketFinder renders formatted Max Fee and Max Wage ceilings on dedicated type-meta helper lines below inputs with title tooltips', () => {
    const squad = makeTestSquad();
    render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={[makeTarget({ name: 'Veteran Mentor' })]}
            finances={{
              transferBudgetRemaining: 6_200_000,
              wageBudgetWeekly: 120_000,
              wagePayrollWeekly: 83_000,
            }}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    const maxFeeInput = screen.getByLabelText(/^Max Fee/i) as HTMLInputElement;
    const maxWageInput = screen.getByLabelText(/^Max Wage/i) as HTMLInputElement;
    const maxAgeInput = screen.getByLabelText(/^Max Age/i) as HTMLInputElement;

    const filterBar = maxFeeInput.closest('.grid');
    assert.ok(filterBar, 'Expected 3-column filter grid');
    assert.ok(
      filterBar.className.includes('items-start'),
      'Filter grid should use items-start so all 3 columns align at the top',
    );
    assert.equal(maxAgeInput.closest('.grid'), filterBar);

    const feeLabel = maxFeeInput.closest('label');
    const wageLabel = maxWageInput.closest('label');
    assert.ok(feeLabel && wageLabel);

    const feeHelper = feeLabel.querySelector('span[title]') as HTMLSpanElement | null;
    const wageHelper = wageLabel.querySelector('span[title]') as HTMLSpanElement | null;
    assert.ok(feeHelper, 'Expected formatted Max Fee helper span with title attribute');
    assert.ok(wageHelper, 'Expected formatted Max Wage helper span with title attribute');

    // Helper spans must follow the <input> element in DOM order (below input, not inline in label header)
    assert.ok(
      Boolean(maxFeeInput.compareDocumentPosition(feeHelper) & Node.DOCUMENT_POSITION_FOLLOWING),
      'Formatted Max Fee readout must appear below the input',
    );
    assert.ok(
      Boolean(maxWageInput.compareDocumentPosition(wageHelper) & Node.DOCUMENT_POSITION_FOLLOWING),
      'Formatted Max Wage readout must appear below the input',
    );

    assert.ok(feeHelper.className.includes('type-meta'));
    assert.ok(feeHelper.className.includes('font-mono'));
    assert.equal(feeHelper.getAttribute('title'), feeHelper.textContent);
    assert.ok(feeHelper.textContent?.includes('£6.20M'));

    assert.ok(wageHelper.className.includes('type-meta'));
    assert.ok(wageHelper.className.includes('font-mono'));
    assert.equal(wageHelper.getAttribute('title'), wageHelper.textContent);
    assert.ok(wageHelper.textContent?.includes('£37.0K/wk'));
  });

  test('R945: MentoringMarketFinder runs >4 uncached candidates via cancellable async path and serves warmed filters synchronously', async () => {
    const squad = makeTestSquad();
    const targets: RecruitmentTarget[] = Array.from({ length: 8 }, (_, idx) =>
      makeTarget({
        uid: 9900 + idx,
        name: `Sliced Mentor ${idx + 1}`,
        age: 28 + (idx % 5),
        isFreeAgent: idx % 2 === 0,
        transferValue: idx % 2 === 0 ? 0 : 200_000 + idx * 100_000,
        demandedWageEur: 4_000 + idx * 1_000,
        personality: 'Model Citizen',
        attributes: { determination: 18, leadership: 17 },
      }),
    );

    render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={targets}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    // Filter controls remain immediately interactive while async ranking runs
    const maxAgeInput = screen.getByLabelText(/^Max Age/i) as HTMLInputElement;
    assert.equal(maxAgeInput.value, '34');

    // Async query settles and renders ranked cards + Best Value badge
    await waitFor(() => {
      assert.ok(screen.getAllByTestId('mentor-market-card').length >= 1);
    });
    assert.ok(screen.getByText('Best Value'));

    // Rapid filter change to empty then back to warmed ceiling serves cached results immediately
    act(() => {
      fireEvent.change(maxAgeInput, { target: { value: '24' } });
      fireEvent.blur(maxAgeInput);
    });
    assert.equal(screen.queryAllByTestId('mentor-market-card').length, 0);

    act(() => {
      fireEvent.change(maxAgeInput, { target: { value: '34' } });
      fireEvent.blur(maxAgeInput);
    });
    assert.equal(screen.queryByTestId('mentor-market-loading'), null);
    assert.ok(screen.getAllByTestId('mentor-market-card').length >= 1);
  });

  test('R947/R952: pairs MentoringInfluenceMap and MentoringMarketFinder in the top row with CaptaincyAuditPanel in a full-width multi-column band below and inline header Collapse toggle', () => {
    const squad = makeTestSquad();
    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <WorkspaceSessionProvider clubKey="club:test-fc" isDemoMode={false} sessionResetNonce={0}>
          <MentoringOptimizerCard
            players={squad}
            recruitmentTargets={[]}
            finances={SAMPLE_FINANCES}
            trackedTargets={[]}
          />
        </WorkspaceSessionProvider>
      </CurrencyProvider>,
    );

    // Collapse DisclosureButton lives inline in the card header without the standalone wrapper bar
    assert.equal(screen.queryByText('Influence Map & Mentor Market'), null);
    const collapseBtn = screen.getByLabelText('Collapse influence map and mentor market explorer');
    assert.equal(collapseBtn.getAttribute('aria-controls'), 'mentoring-explorer-panel');
    assert.equal(collapseBtn.getAttribute('aria-expanded'), 'true');

    const explorerPanel = container.querySelector('#mentoring-explorer-panel');
    assert.ok(explorerPanel, 'Expected #mentoring-explorer-panel to render expanded by default');

    const rows = Array.from(explorerPanel.children) as HTMLElement[];
    assert.equal(
      rows.length,
      2,
      'Expected top map+market row and bottom full-width captaincy band',
    );

    const [topRow, captaincyBand] = rows;
    assert.match(topRow.className, /\bxl:grid-cols-12\b/);
    assert.match(captaincyBand.className, /\bborder-t\b/);

    const columns = Array.from(topRow.children) as HTMLElement[];
    assert.equal(columns.length, 2, 'Expected left and right top-row explorer columns');
    const [leftCol, rightCol] = columns;
    assert.match(leftCol.className, /\bxl:col-span-7\b/);
    assert.match(rightCol.className, /\bxl:col-span-5\b/);

    const influenceMapHeading = screen.getByText('Influence vs Personality Map');
    const marketHeading = screen.getByText('Sign a Mentor');
    const captaincyPanel = screen.getByTestId('captaincy-audit-panel');

    // Top row holds MentoringInfluenceMap (left) and MentoringMarketFinder (right) alone
    assert.equal(leftCol.contains(influenceMapHeading), true);
    assert.equal(leftCol.contains(captaincyPanel), false);
    assert.equal(rightCol.contains(marketHeading), true);
    assert.equal(rightCol.contains(captaincyPanel), false);

    // Bottom band spans full width and holds CaptaincyAuditPanel with multi-column xl grid
    assert.equal(captaincyBand.contains(captaincyPanel), true);
    assert.ok(
      Boolean(
        marketHeading.compareDocumentPosition(captaincyPanel) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
      'CaptaincyAuditPanel should render in the full-width band beneath the map-and-market row',
    );
    const captaincyGrid = captaincyPanel.children[1] as HTMLElement;
    assert.match(captaincyGrid.className, /\bxl:grid-cols-12\b/);
  });
});
