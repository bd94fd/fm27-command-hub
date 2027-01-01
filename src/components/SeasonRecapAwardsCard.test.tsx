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
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { DecodedLoanedOutPlayer } from '../types/fmSave';
import { subscribeFeedback, type FeedbackMessage } from '../utils/feedbackBus';
import {
  initTelemetry,
  resetTelemetryStateForTests,
  type SentryCaptureContext,
} from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { SeasonRecapAwardsCard } from './SeasonRecapAwardsCard';
import { SeasonTurningPointsPanel } from './SeasonTurningPointsPanel';

function makePlayer(uid: number, overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: `p-${uid}`,
    uid,
    number: uid,
    name: `Player ${uid}`,
    age: 24,
    position: 'M (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 5000,
    expires: '30/06/2029',
    nation: 'England',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.15,
    apps: '30',
    minutes: 2400,
    goals: 4,
    assists: 5,
    xG: 3.2,
    xGPer90: 0.12,
    xA: 4.1,
    xAPer90: 0.15,
    drbPer90: 1.1,
    prPassesPer90: 4.2,
    hdrPct: 55,
    intPer90: 1.3,
    tckPct: 72,
    attributes: {},
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    ...overrides,
  };
}

function makeFullSquad(): PlayerRecord[] {
  return [
    makePlayer(1, {
      name: 'Thierry Zoreaux',
      position: 'GK',
      rating: 7.12,
      minutes: 3240,
      goals: 0,
      assists: 0,
    }),
    makePlayer(2, {
      name: 'Isaac McAdoo',
      position: 'D (C)',
      rating: 7.22,
      minutes: 3150,
      goals: 3,
      assists: 1,
    }),
    makePlayer(3, {
      name: 'Jan Maas',
      position: 'D (C)',
      rating: 6.72,
      minutes: 1450,
      goals: 0,
      assists: 1,
    }),
    makePlayer(4, {
      name: 'Sam Obisanya',
      position: 'D/WB (R), AM (R)',
      rating: 7.32,
      minutes: 2840,
      goals: 11,
      assists: 12,
    }),
    makePlayer(5, {
      name: 'Benny Leftback',
      position: 'D (L)',
      rating: 7.05,
      minutes: 2600,
      goals: 1,
      assists: 5,
    }),
    makePlayer(6, {
      name: 'Roy Kent',
      position: 'DM',
      rating: 7.42,
      minutes: 2980,
      goals: 4,
      assists: 7,
      ability: 4.5,
    }),
    makePlayer(7, {
      name: 'Richard Montlaur',
      position: 'M (C)',
      rating: 6.95,
      minutes: 2100,
      goals: 3,
      assists: 6,
    }),
    makePlayer(8, {
      name: 'Colin Hughes',
      position: 'AM (L)',
      rating: 6.89,
      minutes: 1650,
      goals: 5,
      assists: 6,
    }),
    makePlayer(9, {
      name: 'Jamie Tartt',
      position: 'ST (C)',
      rating: 7.55,
      minutes: 3120,
      goals: 24,
      assists: 9,
      xG: 18.5,
      ability: 4.5,
    }),
    makePlayer(10, {
      name: 'Dani Rojas',
      position: 'ST (C)',
      rating: 7.02,
      minutes: 1920,
      goals: 12,
      assists: 4,
    }),
    makePlayer(11, {
      name: 'Playmaker Ten',
      position: 'AM (C)',
      rating: 7.28,
      minutes: 2500,
      goals: 8,
      assists: 11,
    }),
  ];
}

function makeMatches(): MatchLogEntry[] {
  return [
    {
      id: 'm1',
      eventNumber: 1,
      date: '2027-04-10',
      competition: 'Premier League',
      opponent: 'West Ham',
      venue: 'H',
      result: 'W',
      score: '3-0',
      xGFor: 2.4,
      xGAgainst: 0.6,
      possession: 58,
      shotsFor: '16 (7)',
      shotsAgainst: '7 (2)',
      cccFor: 3,
      cccAgainst: 0,
      passCompletion: 86,
      goalTimeline: '',
      potm: 'Jamie Tartt',
      defensiveWatchpoints: '',
      tacticalAudit: '',
    },
  ];
}

function makeLoansOut(): DecodedLoanedOutPlayer[] {
  return [
    {
      uid: 901,
      name: 'Moe Bumbercatch',
      position: 'M (C)',
      primaryPosition: 'CM',
      age: 20,
      abilityStars: 3.5,
      potentialStars: 4.5,
      loanClub: 'Watford',
      loanClubUid: 101,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 1,
      parentContractEnd: '30/06/2029',
      parentContractMonthsLeft: 25,
      parentWagePw: 5000,
      borrowerWagePw: 5000,
      wageSharePct: 100,
      apps: '28',
      minutes: 2400,
      rating: 7.28,
      goals: 5,
      assists: 8,
    },
  ];
}

describe('SeasonRecapAwardsCard (R767)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders 4 keyboard-accessible tabs with counts, switches Best XI formations, filters/sorts Squad Grades, and renders Loaned Out', async () => {
    const askedPrompts: string[] = [];
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
        onAskAnalyst={(p) => askedPrompts.push(p)}
      />,
    );

    const tablist = screen.getByRole('tablist', { name: 'Season recap sections' });
    const tabs = within(tablist).getAllByRole('tab');
    assert.equal(tabs.length, 8);
    assert.equal(tabs[0].textContent, 'Overview & Awards');
    assert.match(tabs[1].textContent ?? '', /^Manager Card/);
    assert.equal(tabs[2].textContent, 'Data Graphics');
    assert.equal(tabs[3].textContent, 'Turning Points');
    assert.equal(tabs[4].textContent, 'Best XI Lab (7)');
    assert.equal(tabs[5].textContent, 'Squad Grades (11)');
    assert.equal(tabs[6].textContent, 'Loaned Out (1)');
    assert.equal(tabs[7].textContent, 'Player Spotlight');
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true');

    // Keyboard navigation via ArrowRight -> Manager Card, then click Best XI Lab
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
    fireEvent.click(tabs[4]);
    assert.equal(tabs[4].getAttribute('aria-selected'), 'true');

    const formationStrip = await screen.findByTestId('season-recap-best-xi-pitch-formation-strip');
    const formationButtons = within(formationStrip).getAllByRole('button');
    assert.equal(formationButtons.length, 7);

    // Clicking a different formation updates the rendered SVG pitch immediately
    const pitchBtn = screen.getByRole('button', { name: 'Pitch' });
    fireEvent.click(pitchBtn);
    const targetFormationBtn = formationButtons.find((b) => b.textContent?.includes('3-5-2'));
    assert.ok(targetFormationBtn);
    fireEvent.click(targetFormationBtn);
    assert.equal(targetFormationBtn.getAttribute('aria-pressed'), 'true');
    const svg = screen.getByRole('img', { name: /Season Best XI \(3-5-2\)/ });
    assert.ok(svg);

    // Switch to Squad Grades tab
    fireEvent.click(tabs[5]);
    assert.equal(tabs[5].getAttribute('aria-selected'), 'true');
    assert.ok(screen.getByText('Jamie Tartt'));
    assert.ok(screen.getByText('Best XI Formation Leader'));
    assert.ok(screen.getByText('Loaned-Out Top Performer'));

    // Filter by position group = GK
    const posGroup = screen.getByRole('group', { name: 'Filter by position group' });
    fireEvent.click(within(posGroup).getByRole('button', { name: 'GK' }));
    assert.ok(screen.getByText('Thierry Zoreaux'));
    assert.equal(screen.queryByText('Jamie Tartt'), null);

    // Reset position filter back to All Positions and sort by Mins
    fireEvent.click(within(posGroup).getByRole('button', { name: 'All Positions' }));
    const sortSelect = screen.getByLabelText('Sort squad grades by') as HTMLSelectElement;
    fireEvent.change(sortSelect, { target: { value: 'minutes' } });
    assert.equal(sortSelect.value, 'minutes');

    // Click column sort header for G / A
    fireEvent.click(screen.getByRole('button', { name: 'G / A' }));
    assert.equal(sortSelect.value, 'ga');

    // Jump to Loaned Out tab via side card button
    fireEvent.click(screen.getByRole('button', { name: /View in Loaned Out \(1\)/ }));
    assert.equal(tabs[6].getAttribute('aria-selected'), 'true');
    assert.ok(screen.getByText('Moe Bumbercatch'));
    assert.ok(screen.getByText('Watford'));
    assert.ok(screen.getByText('Ends 2027-06-30'));

    // Trigger AI Season Story
    fireEvent.click(screen.getByRole('button', { name: /AI Season Story/ }));
    assert.equal(askedPrompts.length, 1);
    assert.match(askedPrompts[0], /Best XI Formation Leader/);
    assert.match(askedPrompts[0], /Moe Bumbercatch/);
  });

  test('renders explicit empty state in Loaned Out tab when loansOut is empty', () => {
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={[]}
      />,
    );

    const loanTab = screen.getByRole('tab', { name: 'Loaned Out (0)' });
    fireEvent.click(loanTab);
    assert.ok(screen.getByTestId('season-recap-loans-empty'));
    assert.ok(screen.getByText(/No loaned-out players recorded in this save/));
  });

  test('R787: Best XI Lab uses a 12-column desktop split and Squad Grades renders full-width with uppercase single-line headers and 2-column bottom highlights', async () => {
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
      />,
    );

    // 1. Best XI Lab uses 12-column desktop split (lg:col-span-5 formation list + lg:col-span-7 pitch)
    fireEvent.click(screen.getByRole('tab', { name: 'Best XI Lab (7)' }));
    const splitLayout = await screen.findByTestId('season-recap-best-xi-pitch-layout');
    assert.ok(splitLayout.className.split(/\s+/).includes('lg:grid-cols-12'));

    const formationStrip = screen.getByTestId('season-recap-best-xi-pitch-formation-strip');
    const stripClasses = formationStrip.className.split(/\s+/);
    assert.ok(stripClasses.includes('lg:col-span-5'));
    assert.ok(!stripClasses.includes('lg:grid-cols-4'));
    assert.equal(within(formationStrip).getAllByRole('button').length, 7);

    const pitchCol = splitLayout.children[1] as HTMLElement;
    assert.ok(pitchCol.className.split(/\s+/).includes('lg:col-span-7'));

    // 2. Squad Grades is full-width (no lg:grid-cols-12 9/3 sidebar split)
    fireEvent.click(screen.getByRole('tab', { name: 'Squad Grades (11)' }));
    const squadPanel = screen.getByRole('tabpanel');
    assert.ok(!squadPanel.className.split(/\s+/).includes('lg:grid-cols-12'));

    // 3. All 4 sortable header buttons have uppercase, whitespace-nowrap, and touch-target classes
    for (const label of ['Score', 'Avg Rating', 'Mins', 'G / A']) {
      const sortBtn = screen.getByRole('button', { name: label });
      const btnClasses = sortBtn.className.split(/\s+/);
      assert.ok(btnClasses.includes('uppercase'), `Expected uppercase on ${label} sort button`);
      assert.ok(
        btnClasses.includes('whitespace-nowrap'),
        `Expected whitespace-nowrap on ${label} sort button`,
      );
      assert.ok(
        btnClasses.includes('min-h-[44px]'),
        `Expected 44px mobile touch target on ${label}`,
      );
    }

    // 4. Highlight cards render in a 2-column horizontal strip below the table
    const highlightsAside = screen.getByRole('complementary', { name: 'Season recap highlights' });
    const asideClasses = highlightsAside.className.split(/\s+/);
    assert.ok(asideClasses.includes('grid'));
    assert.ok(asideClasses.includes('grid-cols-1'));
    assert.ok(asideClasses.includes('sm:grid-cols-2'));

    const table = screen.getByRole('table');
    assert.ok(
      Boolean(table.compareDocumentPosition(highlightsAside) & Node.DOCUMENT_POSITION_FOLLOWING),
      'Expected highlights strip to render below the Squad Grades table',
    );
  });

  test('R798: emits export parity telemetry, Sentry failure reports, and Season Recap / Best XI / Squad Grades interaction events with no-op suppression', async () => {
    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const sentryCalls: Array<{ exception: unknown; context?: SentryCaptureContext }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    await initTelemetry(
      {
        posthogKey: 'phc_r798_season_recap',
        sentryDsn: 'https://public@example.ingest.sentry.io/1',
      },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
        loadSentry: async () => ({
          init: () => {},
          captureException: (exception, context) => {
            sentryCalls.push({ exception, context });
          },
        }),
      },
    );

    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:season-recap-test';
    URL.revokeObjectURL = () => {};

    try {
      render(
        <SeasonRecapAwardsCard
          clubName="AFC Richmond"
          saveDate="2027-05-24"
          players={makeFullSquad()}
          matches={makeMatches()}
          loansOut={makeLoansOut()}
          tacticFormation="4-3-3 DM Wide"
          onAskAnalyst={() => {}}
        />,
      );

      // Initial render emits zero events
      assert.equal(posthogEvents.length, 0);

      // 1. Direct HTML & Markdown export success emits report_exported
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(posthogEvents.length, 1);
      });
      assert.deepEqual(posthogEvents[0], {
        event: 'report_exported',
        properties: { app_version: '1.0.0', report_kind: 'season_recap', format: 'html' },
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(posthogEvents.length, 2);
      });
      assert.deepEqual(posthogEvents[1], {
        event: 'report_exported',
        properties: { app_version: '1.0.0', report_kind: 'season_recap', format: 'markdown' },
      });

      // 2. Simulated download failure reports to Sentry and emits report_export_failed
      URL.createObjectURL = () => {
        throw new Error('Blob URL blocked');
      };
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(posthogEvents.length, 3);
      });
      assert.deepEqual(posthogEvents[2], {
        event: 'report_export_failed',
        properties: {
          app_version: '1.0.0',
          report_kind: 'season_recap',
          format: 'html',
          stage: 'download',
        },
      });
      assert.equal(sentryCalls.length, 1);
      assert.equal(sentryCalls[0].context?.tags?.scope, 'season_recap.export');
      assert.equal(sentryCalls[0].context?.tags?.stage, 'download');

      // 3. AI Season Story button emits exactly one analyst_handoff_clicked event (R940)
      const beforeStoryCount = posthogEvents.length;
      fireEvent.click(screen.getByRole('button', { name: /AI Season Story/i }));
      assert.equal(posthogEvents.length, beforeStoryCount + 1);
      assert.deepEqual(posthogEvents[posthogEvents.length - 1], {
        event: 'analyst_handoff_clicked',
        properties: { app_version: '1.0.0', surface: 'season_recap' },
      });

      // 4. Tablist switch & no-op guard
      const afterStoryCount = posthogEvents.length;
      const tablist = screen.getByRole('tablist', { name: 'Season recap sections' });
      const tabs = within(tablist).getAllByRole('tab');
      fireEvent.click(tabs[0]); // already active Overview -> no-op
      assert.equal(posthogEvents.length, afterStoryCount);

      fireEvent.click(tabs[4]); // Best XI Lab via tablist
      assert.deepEqual(posthogEvents[posthogEvents.length - 1], {
        event: 'season_recap_tab_changed',
        properties: { app_version: '1.0.0', tab: 'best_xi', source: 'tablist' },
      });

      // 5. Best XI Lab interactions (view mode toggle + formation selection + no-op guards)
      const formationStrip = await screen.findByTestId(
        'season-recap-best-xi-pitch-formation-strip',
      );
      const formationButtons = within(formationStrip).getAllByRole('button');
      const pitchBtn = screen.getByRole('button', { name: 'Pitch' });
      const listBtn = screen.getByRole('button', { name: 'List' });
      const targetViewBtn = pitchBtn.getAttribute('aria-pressed') === 'true' ? listBtn : pitchBtn;
      const expectedViewMode = targetViewBtn === listBtn ? 'list' : 'pitch';

      const beforeViewCount = posthogEvents.length;
      fireEvent.click(targetViewBtn);
      fireEvent.click(targetViewBtn); // repeat click -> no-op
      assert.equal(posthogEvents.length, beforeViewCount + 1);
      assert.equal(posthogEvents[posthogEvents.length - 1].event, 'best_xi_lab_interacted');
      assert.equal(posthogEvents[posthogEvents.length - 1].properties?.action, 'view_mode_changed');
      assert.equal(posthogEvents[posthogEvents.length - 1].properties?.view_mode, expectedViewMode);

      const inactiveFormationBtn = formationButtons.find(
        (b) => b.getAttribute('aria-pressed') !== 'true',
      );
      assert.ok(inactiveFormationBtn);
      const beforeFormationCount = posthogEvents.length;
      fireEvent.click(inactiveFormationBtn);
      fireEvent.click(inactiveFormationBtn); // repeat click -> no-op
      assert.equal(posthogEvents.length, beforeFormationCount + 1);
      assert.equal(posthogEvents[posthogEvents.length - 1].event, 'best_xi_lab_interacted');
      assert.equal(
        posthogEvents[posthogEvents.length - 1].properties?.action,
        'formation_selected',
      );
      assert.equal(posthogEvents[posthogEvents.length - 1].properties?.view_mode, expectedViewMode);
      assert.equal(
        typeof posthogEvents[posthogEvents.length - 1].properties?.is_optimal,
        'boolean',
      );
      assert.equal(
        typeof posthogEvents[posthogEvents.length - 1].properties?.is_active_tactic,
        'boolean',
      );

      // 6. Squad Grades toolbar filters, sort, reset, and no-op suppression
      fireEvent.click(tabs[5]); // Squad Grades
      const gradeGroup = screen.getByRole('group', { name: 'Filter by grade tier' });
      const posGroup = screen.getByRole('group', { name: 'Filter by position group' });
      const sortSelect = screen.getByLabelText('Sort squad grades by') as HTMLSelectElement;

      const beforeNoOpGrades = posthogEvents.length;
      fireEvent.click(within(gradeGroup).getByRole('button', { name: 'All' }));
      fireEvent.click(within(posGroup).getByRole('button', { name: 'All Positions' }));
      fireEvent.change(sortSelect, { target: { value: 'score' } });
      assert.equal(posthogEvents.length, beforeNoOpGrades);

      fireEvent.click(within(gradeGroup).getByRole('button', { name: /^D-F/ }));
      assert.deepEqual(posthogEvents[posthogEvents.length - 1], {
        event: 'season_recap_grades_filtered',
        properties: {
          app_version: '1.0.0',
          control: 'grade',
          grade_filter: 'D-F',
          position_filter: 'ALL',
          sort_key: 'score',
        },
      });

      fireEvent.click(within(posGroup).getByRole('button', { name: 'GK' }));
      assert.deepEqual(posthogEvents[posthogEvents.length - 1], {
        event: 'season_recap_grades_filtered',
        properties: {
          app_version: '1.0.0',
          control: 'position',
          grade_filter: 'D-F',
          position_filter: 'GK',
          sort_key: 'score',
        },
      });

      fireEvent.change(sortSelect, { target: { value: 'minutes' } });
      assert.deepEqual(posthogEvents[posthogEvents.length - 1], {
        event: 'season_recap_grades_filtered',
        properties: {
          app_version: '1.0.0',
          control: 'sort',
          grade_filter: 'D-F',
          position_filter: 'GK',
          sort_key: 'minutes',
        },
      });

      // Empty filter state renders "Reset filters" button
      fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
      assert.deepEqual(posthogEvents[posthogEvents.length - 1], {
        event: 'season_recap_grades_filtered',
        properties: {
          app_version: '1.0.0',
          control: 'reset',
          grade_filter: 'ALL',
          position_filter: 'ALL',
          sort_key: 'minutes',
        },
      });

      // 7. Side-card deep link emits season_recap_tab_changed with source: 'side_card'
      fireEvent.click(screen.getByRole('button', { name: /View in Loaned Out \(1\)/ }));
      assert.deepEqual(posthogEvents[posthogEvents.length - 1], {
        event: 'season_recap_tab_changed',
        properties: { app_version: '1.0.0', tab: 'loaned_out', source: 'side_card' },
      });

      // Strictly zero PII or formation strings in captured telemetry
      const serialized = JSON.stringify(posthogEvents);
      assert.doesNotMatch(
        serialized,
        /AFC Richmond|Jamie Tartt|Thierry Zoreaux|Moe Bumbercatch|4-3-3|3-5-2|2027-05-24/,
      );
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('renders 6-tab roving tablist, Manager Card tab with 6 subjects and Style Fingerprint, and Data Graphics tab with 4 charts and fallbacks (R799)', async () => {
    const baseMatch = makeMatches()[0];
    const eightMatches: MatchLogEntry[] = [
      {
        ...baseMatch,
        id: 'm-1',
        eventNumber: 1,
        date: '15/08/2026',
        opponent: 'Luton',
        venue: 'H',
        score: '3-0',
        result: 'W',
      },
      {
        ...baseMatch,
        id: 'm-2',
        eventNumber: 2,
        date: '22/08/2026',
        opponent: 'West Ham',
        venue: 'A',
        score: '1-1',
        result: 'D',
      },
      {
        ...baseMatch,
        id: 'm-3',
        eventNumber: 3,
        date: '12/09/2026',
        opponent: 'Arsenal',
        venue: 'H',
        score: '0-2',
        result: 'L',
      },
      {
        ...baseMatch,
        id: 'm-4',
        eventNumber: 4,
        date: '19/09/2026',
        opponent: 'Everton',
        venue: 'A',
        score: '2-1',
        result: 'W',
      },
      {
        ...baseMatch,
        id: 'm-5',
        eventNumber: 5,
        date: '26/09/2026',
        opponent: 'Fulham',
        venue: 'H',
        score: '4-1',
        result: 'W',
      },
      {
        ...baseMatch,
        id: 'm-6',
        eventNumber: 6,
        date: '03/10/2026',
        opponent: 'Brentford',
        venue: 'A',
        score: '2-0',
        result: 'W',
      },
      {
        ...baseMatch,
        id: 'm-7',
        eventNumber: 7,
        date: '17/10/2026',
        opponent: 'Wolves',
        venue: 'H',
        score: '1-0',
        result: 'W',
      },
      {
        ...baseMatch,
        id: 'm-8',
        eventNumber: 8,
        date: '24/10/2026',
        opponent: 'Chelsea',
        venue: 'A',
        score: '2-2',
        result: 'D',
      },
    ];

    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="30/10/2026"
        players={makeFullSquad()}
        matches={eightMatches}
        leagueStanding={{
          competitionName: 'Premier League',
          position: 1,
          totalTeams: 20,
          played: 8,
          points: 17,
          goalDiff: 8,
          rows: [
            {
              position: 1,
              clubUid: 1,
              clubName: 'AFC Richmond',
              played: 8,
              won: 5,
              drawn: 2,
              lost: 1,
              goalsFor: 15,
              goalsAgainst: 7,
              goalDifference: 8,
              points: 17,
              form: ['W', 'W', 'W', 'W', 'D'],
            },
            {
              position: 2,
              clubUid: 2,
              clubName: 'Arsenal',
              played: 8,
              won: 5,
              drawn: 1,
              lost: 2,
              goalsFor: 14,
              goalsAgainst: 8,
              goalDifference: 6,
              points: 16,
              form: ['W', 'L', 'W', 'W', 'D'],
            },
            {
              position: 3,
              clubUid: 3,
              clubName: 'Chelsea',
              played: 8,
              won: 4,
              drawn: 2,
              lost: 2,
              goalsFor: 12,
              goalsAgainst: 10,
              goalDifference: 2,
              points: 14,
              form: ['D', 'W', 'L', 'W', 'D'],
            },
          ],
        }}
        finances={{ balance: 35_000_000, wagePayrollWeekly: 120_000, wageBudgetWeekly: 180_000 }}
        governance={{ boardConfidence: { available: true, grade: 'A', summary: 'Delighted' } }}
      />,
    );

    const tabs = screen.getAllByRole('tab');
    assert.equal(tabs.length, 8);

    // Switch to Manager Card tab
    fireEvent.click(screen.getByRole('tab', { name: /Manager Card/ }));
    assert.ok(await screen.findByText(/Overall Manager Grade/));
    assert.ok(screen.getByText('Results vs Expectation'));
    assert.ok(screen.getByText('Youth Pathway'));
    assert.ok(screen.getByText('Loanees'));
    assert.ok(screen.getByText('Squad Rotation'));
    assert.ok(screen.getByText('Finances & Wages'));
    assert.ok(screen.getByText('Recruitment Efficiency'));
    assert.ok(screen.getByText('Style Fingerprint'));
    // Loanees subject has no loanees => canonical '--' badge (R845)
    assert.ok(screen.getByText('--'));

    // Inspect a fingerprint axis via ChartPointInspector
    const axisGroup = screen.getByRole('group', { name: 'Inspect manager style fingerprint axes' });
    const axisButtons = within(axisGroup).getAllByRole('button');
    assert.equal(axisButtons.length, 6);
    fireEvent.click(axisButtons[0]);
    assert.equal(axisButtons[0].getAttribute('aria-pressed'), 'true');

    // Switch to Data Graphics tab
    fireEvent.click(screen.getByRole('tab', { name: 'Data Graphics' }));
    assert.ok(await screen.findByText('Match-by-Match Goal Margin'));
    assert.ok(screen.getByText('Monthly Points Breakdown'));
    assert.ok(screen.getByText('6-Match Rolling PPG Wave'));
    assert.ok(screen.getByText('League Attack vs Defence (GF vs GA)'));

    // Step through goal margin inspector
    const prevMatchBtn = screen.getByRole('button', { name: 'Previous match' });
    fireEvent.click(prevMatchBtn);
    assert.ok(screen.getByText(/Match 7 of 8/));

    // Step through monthly points via stepper inspector
    const monthGroup = screen.getByRole('group', { name: 'Step through monthly points totals' });
    const prevMonthBtn = within(monthGroup).getByRole('button', { name: 'Previous month' });
    fireEvent.click(prevMonthBtn);
    assert.ok(within(monthGroup).getByText(/Month 2 of 3/));
  });

  test('renders clean Data Graphics fallbacks when fewer than 6 matches and no league rows exist', async () => {
    const baseMatch = makeMatches()[0];
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="30/08/2026"
        players={makeFullSquad()}
        matches={[
          {
            ...baseMatch,
            id: 'm-1',
            eventNumber: 1,
            date: '15/08/2026',
            opponent: 'Luton',
            venue: 'H',
            score: '2-0',
            result: 'W',
          },
        ]}
        leagueStanding={null}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Data Graphics' }));
    assert.ok(await screen.findByText(/Play at least 6 competitive matches/));
    assert.ok(screen.getByText(/Load a save with full league table rows/));
  });

  test('R800: renders compact Opponent Conquest & Nemesis summary on Overview tab with and without a Nemesis', () => {
    const baseMatch = makeMatches()[0];
    const matchesWithNemesis: MatchLogEntry[] = [
      {
        ...baseMatch,
        id: 'r800-1',
        eventNumber: 1,
        date: '10/08/2026',
        opponent: 'West Ham',
        venue: 'H',
        result: 'L',
        score: '0-2',
      },
      {
        ...baseMatch,
        id: 'r800-2',
        eventNumber: 2,
        date: '20/12/2026',
        opponent: 'West Ham',
        venue: 'A',
        result: 'D',
        score: '1-1',
      },
      {
        ...baseMatch,
        id: 'r800-3',
        eventNumber: 3,
        date: '10/01/2027',
        opponent: 'Brentford',
        venue: 'A',
        result: 'W',
        score: '3-1',
      },
    ];

    const { rerender } = render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="30/05/2027"
        players={makeFullSquad()}
        matches={matchesWithNemesis}
        leagueStanding={null}
      />,
    );

    const summaryBlock = harness.document.querySelector(
      '[data-purpose="season-recap-conquest-summary"]',
    );
    assert.ok(summaryBlock, 'Expected compact Opponent Conquest & Nemesis block on Overview tab');
    assert.match(summaryBlock.textContent ?? '', /Opponent Conquest & Nemesis/);
    assert.match(summaryBlock.textContent ?? '', /1 \/ 2/);
    assert.match(summaryBlock.textContent ?? '', /West Ham \(0W-1D-1L\)/);
    assert.match(summaryBlock.textContent ?? '', /2 unbeaten/);
    assert.match(summaryBlock.textContent ?? '', /2 winless/);

    // Re-render without any Nemesis (single win)
    rerender(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="30/05/2027"
        players={makeFullSquad()}
        matches={[matchesWithNemesis[2]]}
        leagueStanding={null}
      />,
    );

    const updatedBlock = harness.document.querySelector(
      '[data-purpose="season-recap-conquest-summary"]',
    );
    assert.ok(updatedBlock);
    assert.match(updatedBlock.textContent ?? '', /None/);
    assert.match(updatedBlock.textContent ?? '', /1 \/ 1/);
  });

  test('R806: renders PartialSaveNotice on Fast Sync across Overview, Squad Grades, and Loaned Out tabs with Full Sync CTA while preserving Full Sync preseason copy', () => {
    const zeroSquad = makeFullSquad().map((p) => ({
      ...p,
      minutes: 0,
      rating: null,
      goals: 0,
      assists: 0,
    }));
    const zeroLoans = makeLoansOut().map((l) => ({
      ...l,
      minutes: 0,
      rating: null,
      goals: 0,
      assists: 0,
    }));
    let fullSyncCalls = 0;

    const { rerender } = render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-08-01"
        players={zeroSquad}
        matches={[]}
        loansOut={zeroLoans}
        isFastSync
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );

    // Overview tab shows PartialSaveNotice
    assert.ok(screen.getByTestId('season-recap-overview-fast-sync-notice'));
    fireEvent.click(screen.getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 1);

    // Squad Grades tab shows PartialSaveNotice instead of bogus D/F grades
    fireEvent.click(screen.getByRole('tab', { name: 'Squad Grades (0)' }));
    assert.ok(screen.getByTestId('season-recap-grades-fast-sync-notice'));
    fireEvent.click(screen.getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 2);

    // Loaned Out tab shows PartialSaveNotice
    fireEvent.click(screen.getByRole('tab', { name: 'Loaned Out (0)' }));
    assert.ok(screen.getByTestId('season-recap-loans-fast-sync-notice'));

    // Full Sync preseason 0-match preserves standard empty state without Fast Sync notice
    rerender(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-08-01"
        players={zeroSquad}
        matches={[]}
        loansOut={[]}
        isFastSync={false}
      />,
    );
    assert.ok(screen.getByTestId('season-recap-loans-empty'));
    assert.ok(screen.getByText(/No loaned-out players recorded in this save/i));
  });

  test('R806: makes player-linked awards, Squad Grades rows, and Best XI Pitch/List players clickable and keyboard-accessible while keeping biggest_win static', async () => {
    const selected: PlayerRecord[] = [];
    const squad = makeFullSquad();

    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={squad}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
        onSelectPlayer={(p) => selected.push(p)}
      />,
    );

    // 1. Player-linked award card is a native button that opens Player Spotlight; biggest_win stays static
    const potsBtn = screen.getByRole('button', {
      name: /Player of the Season.*Jamie Tartt/i,
    });
    fireEvent.click(potsBtn);
    const spotlightPanel = await screen.findByTestId('season-recap-player-spotlight');
    assert.ok(within(spotlightPanel).getByRole('heading', { name: 'Jamie Tartt' }));
    fireEvent.click(within(spotlightPanel).getByRole('button', { name: /Open Full Profile/i }));
    assert.equal(selected.length, 1);
    assert.equal(selected[0].uid, 9);

    fireEvent.click(screen.getByRole('tab', { name: 'Overview & Awards' }));
    assert.ok(screen.queryByRole('button', { name: /3-0 vs West Ham/i }) === null);
    assert.ok(screen.getByText(/3-0 vs West Ham/i));

    // 2. Squad Grades row keeps native <tr> semantics and uses a native <button> in the player cell to open Player Spotlight
    fireEvent.click(screen.getByRole('tab', { name: 'Squad Grades (11)' }));
    const squadFilterStatus = screen.getByTestId('season-recap-squad-filter-status');
    assert.equal(squadFilterStatus.getAttribute('role'), 'status');
    assert.equal(squadFilterStatus.getAttribute('aria-live'), 'polite');
    assert.equal(squadFilterStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(squadFilterStatus.textContent, '');

    const royBtn = screen.getByRole('button', { name: 'Roy Kent' });
    assert.equal(royBtn.tagName, 'BUTTON');
    const royTr = royBtn.closest('tr');
    assert.ok(royTr, 'Expected native <tr> ancestor');
    assert.equal(royTr.getAttribute('role'), null);
    assert.equal(royTr.getAttribute('tabindex'), null);

    fireEvent.click(royBtn);
    const roySpotlight = await screen.findByTestId('season-recap-player-spotlight');
    assert.ok(within(roySpotlight).getByRole('heading', { name: 'Roy Kent' }));
    fireEvent.click(within(roySpotlight).getByRole('button', { name: /Open Full Profile/i }));
    assert.equal(selected.length, 2, 'Clicking Open Full Profile must invoke onSelectPlayer once');
    assert.equal(selected[1].uid, 6);

    // Pointer click on another cell in the row also opens the player in Spotlight
    fireEvent.click(screen.getByRole('tab', { name: 'Squad Grades (11)' }));
    const royTrAgain = screen.getByRole('button', { name: 'Roy Kent' }).closest('tr');
    assert.ok(royTrAgain);
    const cells = royTrAgain.querySelectorAll('td');
    assert.ok(cells.length >= 2);
    fireEvent.click(cells[1]!);
    const roySpotlightAgain = await screen.findByTestId('season-recap-player-spotlight');
    assert.ok(within(roySpotlightAgain).getByRole('heading', { name: 'Roy Kent' }));

    // Filter change announces count via FilterResultsStatus (Reset filters stays outside)
    fireEvent.click(screen.getByRole('tab', { name: 'Squad Grades (11)' }));
    const squadFilterStatusAgain = screen.getByTestId('season-recap-squad-filter-status');
    fireEvent.click(screen.getByRole('button', { name: 'GK' }));
    assert.match(
      squadFilterStatusAgain.textContent ?? '',
      /Showing \d+ of 11 active squad players\./,
    );
    assert.equal(squadFilterStatusAgain.querySelector('button'), null);
    fireEvent.click(screen.getByRole('button', { name: 'All Positions' }));

    // 3. Best XI Lab List view & Pitch view nodes forward player selection
    fireEvent.click(screen.getByRole('tab', { name: 'Best XI Lab (7)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'List' }));
    const listBtn = screen.getByRole('button', { name: /Jamie Tartt/i });
    fireEvent.click(listBtn);
    assert.equal(selected.length, 3);
    assert.equal(selected[2].uid, 9);

    fireEvent.click(screen.getByRole('button', { name: 'Pitch' }));
    const pitchNode = screen.getByRole('button', { name: /Tartt/i });
    fireEvent.keyDown(pitchNode, { key: ' ' });
    assert.equal(selected.length, 4);
    assert.equal(selected[3].uid, 9);
  });

  test('R806: forwards selected Best XI Lab formation into HTML and Markdown exports', async () => {
    const exportedBlobs: string[] = [];
    const OriginalBlob = globalThis.Blob;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;

    class CapturingBlob extends OriginalBlob {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        if (parts) {
          exportedBlobs.push(parts.map((p) => String(p)).join(''));
        }
      }
    }

    globalThis.Blob = CapturingBlob as unknown as typeof Blob;
    URL.createObjectURL = () => 'blob:r806-export';
    URL.revokeObjectURL = () => {};

    try {
      render(
        <SeasonRecapAwardsCard
          clubName="AFC Richmond"
          saveDate="2027-05-24"
          players={makeFullSquad()}
          matches={makeMatches()}
          loansOut={makeLoansOut()}
          tacticFormation="4-3-3 DM Wide"
        />,
      );

      fireEvent.click(screen.getByRole('tab', { name: 'Best XI Lab (7)' }));
      const formationStrip = await screen.findByTestId(
        'season-recap-best-xi-pitch-formation-strip',
      );
      const targetBtn = within(formationStrip)
        .getAllByRole('button')
        .find((b) => b.textContent?.includes('3-5-2'));
      assert.ok(targetBtn);
      fireEvent.click(targetBtn);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export HTML/i }));
        await harness.flushMicrotasks(8);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));
        await harness.flushMicrotasks(8);
      });

      assert.equal(exportedBlobs.length, 2);
      assert.ok(exportedBlobs[0].includes('Season Best XI (3-5-2)'));
      assert.ok(exportedBlobs[1].includes('## Season Best XI (3-5-2)'));
    } finally {
      globalThis.Blob = OriginalBlob;
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  test('R812: wraps award winners cleanly without truncate and enforces 44x44px mobile touch targets in Squad Grades', () => {
    const squad = makeFullSquad();
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={squad}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
        onSelectPlayer={() => {}}
      />,
    );

    // Overview & Awards: winner rows wrap without truncate and cards include min-w-0
    const winnerNameEl = screen.getAllByText('Jamie Tartt')[0];
    assert.ok(winnerNameEl);
    assert.match(winnerNameEl.className, /\bbreak-words\b/);
    const winnerRow = winnerNameEl.parentElement;
    assert.ok(winnerRow);
    assert.doesNotMatch(winnerRow.className, /\btruncate\b/);
    assert.match(winnerRow.className, /\bflex-wrap\b/);
    assert.match(winnerRow.className, /\bmin-w-0\b/);
    const awardCard = winnerRow.closest('button, div.rounded-lg');
    assert.ok(awardCard);
    assert.match(awardCard.className, /\bmin-w-0\b/);

    // Switch to Squad Grades tab
    fireEvent.click(screen.getByRole('tab', { name: 'Squad Grades (11)' }));

    const gradeGroup = screen.getByRole('group', { name: 'Filter by grade tier' });
    for (const chip of within(gradeGroup).getAllByRole('button')) {
      assert.ok(chip.classList.contains('min-h-[44px]'));
      assert.ok(chip.classList.contains('min-w-[44px]'));
      assert.ok(chip.classList.contains('desktop-shell:min-w-0'));
    }

    const posGroup = screen.getByRole('group', { name: 'Filter by position group' });
    const posChips = within(posGroup).getAllByRole('button');
    assert.equal(posChips.length, 5);
    for (const chip of posChips) {
      assert.ok(chip.classList.contains('min-h-[44px]'));
      assert.ok(chip.classList.contains('min-w-[44px]'));
      assert.ok(chip.classList.contains('desktop-shell:min-w-0'));
    }

    const table = screen.getByRole('table');
    for (const label of ['Score', 'Avg Rating', 'Mins', 'G / A']) {
      const sortBtn = within(table).getByRole('button', { name: label });
      assert.ok(sortBtn.classList.contains('min-h-[44px]'));
      assert.ok(sortBtn.classList.contains('min-w-[44px]'));
      assert.ok(sortBtn.classList.contains('desktop-shell:min-h-[32px]'));
      assert.ok(sortBtn.classList.contains('desktop-shell:min-w-0'));
      assert.ok(sortBtn.classList.contains('whitespace-nowrap'));
    }
  });

  test('R814: overview shortcut buttons move keyboard focus to the newly selected tab without dropping to document.body', () => {
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
      />,
    );

    const openBestXiBtn = screen.getByRole('button', { name: /Open Best XI Lab/i });
    openBestXiBtn.focus();
    assert.equal(document.activeElement, openBestXiBtn);

    fireEvent.click(openBestXiBtn);

    const bestXiTab = screen.getByRole('tab', { name: /Best XI Lab/i });
    assert.equal(bestXiTab.getAttribute('aria-selected'), 'true');
    assert.equal(bestXiTab.tabIndex, 0);
    assert.equal(document.activeElement, bestXiTab);

    // Return to Overview and test View Loaned Out shortcut
    fireEvent.click(screen.getByRole('tab', { name: 'Overview & Awards' }));
    const viewLoanedOutBtn = screen.getByRole('button', { name: /View Loaned Out \(1\)/i });
    viewLoanedOutBtn.focus();
    assert.equal(document.activeElement, viewLoanedOutBtn);

    fireEvent.click(viewLoanedOutBtn);

    const loanedOutTab = screen.getByRole('tab', { name: /Loaned Out \(1\)/i });
    assert.equal(loanedOutTab.getAttribute('aria-selected'), 'true');
    assert.equal(loanedOutTab.tabIndex, 0);
    assert.equal(document.activeElement, loanedOutTab);
  });

  test('R822: Manager Report Card uses interactive axis rows without pill cluster and stretches desktop columns', async () => {
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Manager Card/ }));

    const aside = await screen.findByRole('complementary', { name: 'Manager Style Fingerprint' });
    const rootGrid = aside.parentElement;
    assert.ok(rootGrid);
    assert.ok(rootGrid.classList.contains('lg:items-stretch'));

    const axisGroup = screen.getByRole('group', { name: 'Inspect manager style fingerprint axes' });
    const axisButtons = within(axisGroup).getAllByRole('button');
    assert.equal(axisButtons.length, 6);

    for (const btn of axisButtons) {
      assert.equal(btn.getAttribute('aria-pressed'), 'false');
      assert.ok(btn.classList.contains('min-h-[44px]'));
      assert.ok(btn.classList.contains('desktop-shell:min-h-[36px]'));
      assert.ok(btn.classList.contains('focus-visible:ring-2'));
    }

    // Focus highlights axis and renders aria-live status readout
    fireEvent.focus(axisButtons[1]);
    const statusBanner = within(aside).getByRole('status');
    assert.equal(statusBanner.getAttribute('aria-live'), 'polite');
    assert.match(statusBanner.textContent ?? '', /100/);

    // Click pins and toggles aria-pressed; Escape clears pin and hover
    fireEvent.click(axisButtons[1]);
    assert.equal(axisButtons[1].getAttribute('aria-pressed'), 'true');
    fireEvent.keyDown(axisButtons[1], { key: 'Escape' });
    assert.equal(axisButtons[1].getAttribute('aria-pressed'), 'false');
    assert.equal(within(aside).getByRole('status').textContent, '');
  });

  test('R822: Season Data Graphics unifies steppers, deduplicates single-window PPG tick, and labels scatter GA axis', async () => {
    const baseMatch = makeMatches()[0];
    const sixMatches: MatchLogEntry[] = [
      {
        ...baseMatch,
        id: 's-1',
        eventNumber: 1,
        date: '15/08/2026',
        opponent: 'Luton',
        score: '2-0',
        result: 'W',
      },
      {
        ...baseMatch,
        id: 's-2',
        eventNumber: 2,
        date: '22/08/2026',
        opponent: 'West Ham',
        score: '1-1',
        result: 'D',
      },
      {
        ...baseMatch,
        id: 's-3',
        eventNumber: 3,
        date: '12/09/2026',
        opponent: 'Arsenal',
        score: '0-2',
        result: 'L',
      },
      {
        ...baseMatch,
        id: 's-4',
        eventNumber: 4,
        date: '19/09/2026',
        opponent: 'Everton',
        score: '2-1',
        result: 'W',
      },
      {
        ...baseMatch,
        id: 's-5',
        eventNumber: 5,
        date: '26/09/2026',
        opponent: 'Fulham',
        score: '3-0',
        result: 'W',
      },
      {
        ...baseMatch,
        id: 's-6',
        eventNumber: 6,
        date: '03/10/2026',
        opponent: 'Brentford',
        score: '1-0',
        result: 'W',
      },
    ];

    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="10/10/2026"
        players={makeFullSquad()}
        matches={sixMatches}
        leagueStanding={{
          competitionName: 'Premier League',
          position: 1,
          totalTeams: 20,
          played: 6,
          points: 13,
          goalDiff: 5,
          rows: [
            {
              position: 1,
              clubUid: 1,
              clubName: 'AFC Richmond',
              played: 6,
              won: 4,
              drawn: 1,
              lost: 1,
              goalsFor: 9,
              goalsAgainst: 4,
              goalDifference: 5,
              points: 13,
              form: ['D', 'L', 'W', 'W', 'W'],
            },
            {
              position: 2,
              clubUid: 2,
              clubName: 'Arsenal',
              played: 6,
              won: 4,
              drawn: 0,
              lost: 2,
              goalsFor: 11,
              goalsAgainst: 7,
              goalDifference: 4,
              points: 12,
              form: ['W', 'L', 'W', 'W', 'L'],
            },
          ],
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Data Graphics' }));

    // 1. Monthly Points Breakdown uses stepper controls and bar click selects month
    const monthStepper = await screen.findByRole('group', {
      name: 'Step through monthly points totals',
    });
    assert.ok(within(monthStepper).getByText('Month 3 of 3'));
    const monthlySvg = screen.getByRole('img', { name: /monthly points bars/i });
    const monthBarGroups = monthlySvg.querySelectorAll('g');
    assert.equal(monthBarGroups.length, 3);
    fireEvent.click(monthBarGroups[0]);
    assert.ok(within(monthStepper).getByText('Month 1 of 3'));

    // 2. Single-window 6-Match Rolling PPG Wave renders one centered M6 tick
    const rollingSvg = screen.getByRole('img', { name: /6-match rolling points per game wave/i });
    const m6Ticks = Array.from(rollingSvg.querySelectorAll('text')).filter(
      (el): el is SVGTextElement => el instanceof Element && el.textContent === 'M6',
    );
    assert.equal(m6Ticks.length, 1);
    assert.equal(m6Ticks[0].getAttribute('text-anchor'), 'middle');

    // 3. Scatter chart labels Y-axis with GA prefix and shows lower-is-better direction cue
    const scatterSvg = screen.getByRole('img', { name: /league attack versus defence scatter/i });
    const scatterTexts = Array.from(scatterSvg.querySelectorAll('text')).map((el) =>
      el instanceof Element ? (el.textContent ?? '') : '',
    );
    assert.ok(scatterTexts.includes('GA 2'), `Expected GA 2 tick, got: ${scatterTexts.join(', ')}`);
    assert.ok(scatterTexts.includes('GA 9'), `Expected GA 9 tick, got: ${scatterTexts.join(', ')}`);
    assert.ok(screen.getByText(/Top-right = high GF, low GA \(lower GA is better\)/i));
  });

  test('R822: Best XI pitch nodes include SVG title tooltips, Current Nemesis sets title, and shortcut strip collapses to 1 column when no loanees exist', async () => {
    const baseMatch = makeMatches()[0];
    const nemesisMatches: MatchLogEntry[] = [
      {
        ...baseMatch,
        id: 'n-1',
        eventNumber: 1,
        date: '10/08/2026',
        opponent: 'Wolverhampton Wanderers',
        venue: 'H',
        result: 'L',
        score: '0-2',
      },
      {
        ...baseMatch,
        id: 'n-2',
        eventNumber: 2,
        date: '14/12/2026',
        opponent: 'Wolverhampton Wanderers',
        venue: 'A',
        result: 'D',
        score: '1-1',
      },
    ];

    const { rerender } = render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={nemesisMatches}
        loansOut={[]}
        tacticFormation="4-3-3 DM Wide"
      />,
    );

    // 1. Current Nemesis span has native title attribute with full opponent name and W-D-L record
    const nemesisSpan = screen.getByText('Wolverhampton Wanderers (0W-1D-1L)');
    assert.equal(nemesisSpan.getAttribute('title'), 'Wolverhampton Wanderers (0W-1D-1L)');

    // 2. Shortcut strip collapses to single column when loansOut is empty
    const singleShortcuts = screen.getByTestId('season-recap-overview-shortcuts');
    assert.ok(singleShortcuts.classList.contains('grid-cols-1'));
    assert.ok(!singleShortcuts.classList.contains('sm:grid-cols-2'));

    // 3. Re-rendering with loanees restores sm:grid-cols-2
    rerender(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={nemesisMatches}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
      />,
    );
    const dualShortcuts = screen.getByTestId('season-recap-overview-shortcuts');
    assert.ok(dualShortcuts.classList.contains('sm:grid-cols-2'));

    // 4. Best XI Pitch SVG player nodes each contain a <title> with full name, slot label, and rating
    fireEvent.click(screen.getByRole('tab', { name: 'Best XI Lab (7)' }));
    const pitchBtn = await screen.findByRole('button', { name: 'Pitch' });
    fireEvent.click(pitchBtn);
    const pitchSvg = screen.getByRole('img', { name: /Season Best XI/i });
    const playerTitles = Array.from(pitchSvg.querySelectorAll('g > title')).map((el) =>
      el instanceof Element ? (el.textContent ?? '') : '',
    );
    assert.equal(playerTitles.length, 11);
    assert.ok(
      playerTitles.some((t) => t.includes('Jamie Tartt') && t.includes('7.55')),
      `Expected Jamie Tartt title with rating, got: ${playerTitles.join(' | ')}`,
    );
    assert.ok(
      playerTitles.some((t) => t.includes('Thierry Zoreaux (GK) — 7.12')),
      `Expected Thierry Zoreaux (GK) — 7.12, got: ${playerTitles.join(' | ')}`,
    );
  });

  test('R823: lazily loads ManagerReportCardPanel and SeasonDataGraphicsPanel only when their tabs are selected', async () => {
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
      />,
    );

    // Default overview tab does not mount either lazy panel
    assert.ok(screen.queryByRole('complementary', { name: 'Manager Style Fingerprint' }) === null);
    assert.ok(screen.queryByText('Match-by-Match Goal Margin') === null);

    // Switching to Manager Card resolves the lazy ManagerReportCardPanel inside LazyBoundary
    fireEvent.click(screen.getByRole('tab', { name: /Manager Card/ }));
    assert.ok(await screen.findByText(/Overall Manager Grade/));
    assert.ok(screen.getByRole('complementary', { name: 'Manager Style Fingerprint' }));

    // Switching to Data Graphics resolves the lazy SeasonDataGraphicsPanel inside LazyBoundary
    fireEvent.click(screen.getByRole('tab', { name: 'Data Graphics' }));
    assert.ok(await screen.findByText('Match-by-Match Goal Margin'));
    assert.ok(screen.getByText('Monthly Points Breakdown'));
  });

  test('R833: renders Open Conquest Dex button when onOpenConquestDex is provided, omits it when absent, and includes Conquest metrics in AI Season Story prompt', () => {
    const baseMatch = makeMatches()[0];
    const nemesisMatches: MatchLogEntry[] = [
      {
        ...baseMatch,
        id: 'r833-1',
        eventNumber: 1,
        date: '10/08/2026',
        opponent: 'West Ham',
        venue: 'A',
        result: 'W',
        score: '2-0',
      },
      {
        ...baseMatch,
        id: 'r833-2',
        eventNumber: 2,
        date: '17/08/2026',
        opponent: 'Arsenal',
        venue: 'H',
        result: 'L',
        score: '0-2',
      },
      {
        ...baseMatch,
        id: 'r833-3',
        eventNumber: 3,
        date: '24/08/2026',
        opponent: 'Arsenal',
        venue: 'A',
        result: 'D',
        score: '1-1',
      },
    ];

    const prompts: string[] = [];
    let openDexCalls = 0;

    // 1. Omitted onOpenConquestDex renders Conquest card cleanly without the button
    const view = render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={nemesisMatches}
        loansOut={[]}
        onAskAnalyst={(prompt) => prompts.push(prompt)}
      />,
    );

    const conquestCard = harness.document.querySelector(
      '[data-purpose="season-recap-conquest-summary"]',
    );
    assert.ok(conquestCard, 'Expected Opponent Conquest & Nemesis summary card');
    assert.ok(
      screen.queryByRole('button', { name: /Open Conquest Dex/i }) === null,
      'Open Conquest Dex button must not render when callback is omitted',
    );

    // 2. Provided onOpenConquestDex renders button with mobile/desktop touch targets and fires callback
    view.rerender(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={nemesisMatches}
        loansOut={[]}
        onAskAnalyst={(prompt) => prompts.push(prompt)}
        onOpenConquestDex={() => {
          openDexCalls += 1;
        }}
      />,
    );

    const openDexBtn = screen.getByRole('button', { name: /Open Conquest Dex/i });
    const btnClasses = openDexBtn.className.split(/\s+/);
    assert.ok(btnClasses.includes('min-h-[44px]'));
    assert.ok(btnClasses.includes('desktop-shell:min-h-[32px]'));
    fireEvent.click(openDexBtn);
    assert.equal(openDexCalls, 1);

    // 3. AI Season Story prompt includes Conquest & Nemesis details
    fireEvent.click(screen.getByRole('button', { name: /AI Season Story/i }));
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /Opponent Conquest & Nemesis: 1\/2 clubs beaten/);
    assert.match(prompts[0], /1 away grounds conquered/);
    assert.match(prompts[0], /Current Nemesis: Arsenal \(0W-1D-1L, 2 meetings\)/);
  });

  test('R834: Fast Sync renders PartialSaveNotice wired to onRequestFullSync on Manager Card and Data Graphics tabs without false loan or 0-logged copy', async () => {
    let fullSyncClicks = 0;
    const zeroStatSquad = makeFullSquad().map((p) => ({
      ...p,
      minutes: 0,
      rating: null,
      goals: 0,
      assists: 0,
    }));

    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={zeroStatSquad}
        matches={[]}
        loansOut={[]}
        bankBalance={1_200_000}
        isFastSync
        onRequestFullSync={() => {
          fullSyncClicks += 1;
        }}
      />,
    );

    // Manager Card tab shows PartialSaveNotice + honest pending states
    fireEvent.click(screen.getByRole('tab', { name: 'Manager Card' }));
    const mgrNotice = await screen.findByTestId('season-recap-manager-card-fast-sync-notice');
    assert.ok(within(mgrNotice).getByText(/Manager grades pending \(Fast Sync\)/i));
    fireEvent.click(within(mgrNotice).getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncClicks, 1);
    await waitFor(() => {
      assert.ok(screen.getByTestId('manager-fingerprint-fast-sync-pending'));
    });
    assert.equal(screen.queryByText(/No club-owned players currently out on loan\./i), null);

    // Data Graphics tab shows PartialSaveNotice + Fast Sync pending chart copy (no '0 logged so far')
    fireEvent.click(screen.getByRole('tab', { name: 'Data Graphics' }));
    const graphicsNotice = await screen.findByTestId('season-recap-data-graphics-fast-sync-notice');
    assert.ok(within(graphicsNotice).getByText(/Match charts pending \(Fast Sync\)/i));
    fireEvent.click(within(graphicsNotice).getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncClicks, 2);
    await waitFor(() => {
      assert.ok(screen.getByText(/6-match rolling PPG awaits match records from a Full Sync\./i));
    });
    assert.equal(screen.queryByText(/0 logged so far/i), null);
  });

  test('R836: SeasonRecapAwardsCard maps export module load failures to PostHog stage prepare while keeping download failures as stage download', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const sentryCalls: Array<{ exception: unknown; context?: SentryCaptureContext }> = [];
    await initTelemetry(
      {
        sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        posthogKey: 'phc_r836_season_recap_export',
      },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (exception, context) => {
            sentryCalls.push({ exception, context });
          },
        }),
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const origCreateObjectURL = URL.createObjectURL;
    const origPromiseAll = Promise.all;
    try {
      render(
        <SeasonRecapAwardsCard
          clubName="AFC Richmond"
          saveDate="2027-05-24"
          players={makeFullSquad()}
          matches={makeMatches()}
          loansOut={[]}
          bankBalance={1_200_000}
        />,
      );

      // 1. Export module load failure -> Sentry stage 'load_export_module', PostHog stage 'prepare'
      await act(async () => {
        Promise.all = (() =>
          Promise.reject(new Error('ChunkLoadError: chronicleExport'))) as typeof Promise.all;
        try {
          fireEvent.click(screen.getByRole('button', { name: /Export HTML/i }));
        } finally {
          Promise.all = origPromiseAll;
        }
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(posthogEvents.filter((e) => e.event === 'report_export_failed').length, 1);
      });
      assert.deepEqual(posthogEvents[0], {
        event: 'report_export_failed',
        properties: {
          app_version: '1.0.0',
          report_kind: 'season_recap',
          format: 'html',
          stage: 'prepare',
        },
      });
      assert.equal(sentryCalls[0]?.context?.tags?.scope, 'season_recap.export');
      assert.equal(sentryCalls[0]?.context?.tags?.stage, 'load_export_module');

      // 2. Download adapter failure -> Sentry stage 'download', PostHog stage 'download'
      URL.createObjectURL = () => {
        throw new Error('Blob URL blocked');
      };
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Export Markdown/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(posthogEvents.filter((e) => e.event === 'report_export_failed').length, 2);
      });
      assert.deepEqual(posthogEvents[1], {
        event: 'report_export_failed',
        properties: {
          app_version: '1.0.0',
          report_kind: 'season_recap',
          format: 'markdown',
          stage: 'download',
        },
      });
      assert.equal(sentryCalls[1]?.context?.tags?.scope, 'season_recap.export');
      assert.equal(sentryCalls[1]?.context?.tags?.stage, 'download');
    } finally {
      Promise.all = origPromiseAll;
      URL.createObjectURL = origCreateObjectURL;
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R841: hands focus to All grade filter when Reset filters unmounts', () => {
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-20"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={[]}
        bankBalance={1_200_000}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Squad Grades/i }));
    const gradeGroup = screen.getByRole('group', { name: 'Filter by grade tier' });
    const posGroup = screen.getByRole('group', { name: 'Filter by position group' });
    fireEvent.click(within(gradeGroup).getByRole('button', { name: /^D-F/ }));
    fireEvent.click(within(posGroup).getByRole('button', { name: 'GK' }));

    const resetBtn = screen.getByRole('button', { name: 'Reset filters' });
    activateAndAssertFocusPreserved(resetBtn, {
      label: 'SeasonRecapAwardsCard Reset filters',
      expectTarget: (el) => el.textContent?.trim() === 'All',
      expectedDescription: 'All grade filter button',
    });
  });

  test('R875: allows highlight action links to wrap and uses fluid auto-fit grid on competitive KPI strip', () => {
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-20"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        bankBalance={1_200_000}
      />,
    );

    const recordLabel = screen.getByText('Record');
    const kpiTile = recordLabel.parentElement as HTMLElement;
    const kpiStrip = kpiTile.parentElement as HTMLElement;
    assert.match(kpiTile.className, /\bmin-w-0\b/);
    assert.match(
      kpiStrip.className,
      /grid-cols-\[repeat\(auto-fit,minmax\(min\(100%,7\.5rem\),1fr\)\)\]/,
    );
    assert.match(kpiStrip.className, /\bsm:grid-cols-4\b/);
    assert.doesNotMatch(kpiStrip.className, /\bgrid-cols-2\b/);

    fireEvent.click(screen.getByRole('tab', { name: /Squad Grades/i }));

    const compareBtn = screen.getByRole('button', { name: /Compare all \d+ formations/i });
    assert.match(compareBtn.className, /\bmax-w-full\b/);
    assert.doesNotMatch(compareBtn.className, /\bwhitespace-nowrap\b/);

    const loanBtn = screen.getByRole('button', { name: /View in Loaned Out/i });
    assert.match(loanBtn.className, /\bmax-w-full\b/);
    assert.doesNotMatch(loanBtn.className, /\bwhitespace-nowrap\b/);
  });

  test('R884: supports View One by One, filtered/sorted stepping, arrow keys, picker, Loaned Out scope without Open Full Profile, and PNG export toast fallback', async () => {
    const selected: PlayerRecord[] = [];
    const toasts: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((toast) => toasts.push(toast));

    const twoLoans: DecodedLoanedOutPlayer[] = [
      ...makeLoansOut(),
      {
        ...makeLoansOut()[0],
        uid: 902,
        name: 'Will Kitman',
        position: 'D (R)',
        loanClub: 'Bristol City',
        loanEnd: '31/05/2027',
        rating: 6.95,
        minutes: 1800,
        goals: 1,
        assists: 3,
      },
    ];

    try {
      render(
        <SeasonRecapAwardsCard
          clubName="AFC Richmond"
          saveDate="2027-05-24"
          players={makeFullSquad()}
          matches={makeMatches()}
          loansOut={twoLoans}
          tacticFormation="4-3-3 DM Wide"
          onSelectPlayer={(p) => selected.push(p)}
        />,
      );

      // 1. Squad Grades: filter to FWD, click View One by One, verify filtered order (2 forwards)
      fireEvent.click(screen.getByRole('tab', { name: 'Squad Grades (11)' }));
      const posGroup = screen.getByRole('group', { name: 'Filter by position group' });
      fireEvent.click(within(posGroup).getByRole('button', { name: 'FWD' }));
      fireEvent.click(screen.getByRole('button', { name: /View One by One/i }));

      const spotlight = await screen.findByTestId('season-recap-player-spotlight');
      assert.equal(
        within(spotlight).getByTestId('season-recap-spotlight-counter').textContent,
        '1 of 2',
      );
      const filterNotice = within(spotlight).getByTestId('season-recap-spotlight-filter-notice');
      assert.match(filterNotice.textContent ?? '', /2 of 11/);
      assert.ok(within(filterNotice).getByRole('button', { name: /Reset squad filters/i }));
      assert.ok(within(spotlight).getByRole('heading', { name: 'Jamie Tartt' }));
      assert.ok(within(spotlight).getByText('Player of the Season'));
      assert.ok(within(spotlight).getByText(/Best XI/i));
      assert.ok(within(spotlight).getByText('18.50')); // xG for active squad
      assert.doesNotMatch(spotlight.textContent ?? '', /\b(?:CA|PA)\b/);

      // Previous disabled at start; Next steps to Dani Rojas
      const prevBtn = within(spotlight).getByRole('button', { name: 'Previous' });
      const nextBtn = within(spotlight).getByRole('button', { name: 'Next' });
      assert.equal(prevBtn.hasAttribute('disabled'), true);
      fireEvent.click(nextBtn);
      assert.equal(
        within(spotlight).getByTestId('season-recap-spotlight-counter').textContent,
        '2 of 2',
      );
      assert.ok(within(spotlight).getByRole('heading', { name: 'Dani Rojas' }));
      assert.equal(nextBtn.hasAttribute('disabled'), true);

      // Keyboard ArrowLeft steps back to Jamie Tartt; ArrowRight steps forward
      fireEvent.keyDown(spotlight, { key: 'ArrowLeft' });
      assert.ok(within(spotlight).getByRole('heading', { name: 'Jamie Tartt' }));
      fireEvent.keyDown(spotlight, { key: 'ArrowRight' });
      assert.ok(within(spotlight).getByRole('heading', { name: 'Dani Rojas' }));

      // Picker select changes player directly
      const picker = within(spotlight).getByLabelText(
        'Select player in spotlight',
      ) as HTMLSelectElement;
      fireEvent.change(picker, { target: { value: 'p-9' } });
      assert.ok(within(spotlight).getByRole('heading', { name: 'Jamie Tartt' }));

      // Open Full Profile invokes onSelectPlayer for active squad player
      fireEvent.click(within(spotlight).getByRole('button', { name: /Open Full Profile/i }));
      assert.equal(selected.length, 1);
      assert.equal(selected[0].uid, 9);

      // Save Season Card PNG shows toast error when canvas 2D context is unavailable (happy-dom)
      await act(async () => {
        fireEvent.click(within(spotlight).getByRole('button', { name: /Save Season Card PNG/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.ok(toasts.some((t) => t.tone === 'error' && /PNG card/i.test(t.text)));
      });

      // 2. Loaned Out tab: View One by One and row click open Loaned Out scope without Open Full Profile
      fireEvent.click(screen.getByRole('tab', { name: 'Loaned Out (2)' }));
      fireEvent.click(screen.getByRole('button', { name: 'Will Kitman' }));
      const loaneeSpotlight = await screen.findByTestId('season-recap-player-spotlight');
      assert.ok(within(loaneeSpotlight).getByRole('heading', { name: 'Will Kitman' }));
      assert.ok(
        within(loaneeSpotlight).queryByTestId('season-recap-spotlight-filter-notice') === null,
      );
      assert.ok(within(loaneeSpotlight).getByTestId('season-recap-spotlight-loan-info'));
      assert.ok(within(loaneeSpotlight).getByText('Bristol City'));
      assert.ok(within(loaneeSpotlight).getByText(/Loan ends 2027-05-31/));
      assert.equal(
        within(loaneeSpotlight).queryByRole('button', { name: /Open Full Profile/i }),
        null,
      );

      // Step Previous to Moe Bumbercatch
      fireEvent.click(within(loaneeSpotlight).getByRole('button', { name: 'Previous' }));
      assert.ok(within(loaneeSpotlight).getByRole('heading', { name: 'Moe Bumbercatch' }));
      assert.ok(within(loaneeSpotlight).getByText('Watford'));

      // Scope toggle switches back to Active Squad and Reset squad filters clears the inline notice
      const scopeGroup = within(loaneeSpotlight).getByRole('group', {
        name: 'Spotlight player scope',
      });
      fireEvent.click(within(scopeGroup).getByRole('button', { name: /Active Squad/i }));
      assert.ok(within(loaneeSpotlight).getByRole('heading', { name: 'Jamie Tartt' }));
      const activeNotice = within(loaneeSpotlight).getByTestId(
        'season-recap-spotlight-filter-notice',
      );
      fireEvent.click(within(activeNotice).getByRole('button', { name: /Reset squad filters/i }));
      assert.equal(
        within(loaneeSpotlight).getByTestId('season-recap-spotlight-counter').textContent,
        '1 of 11',
      );
      assert.ok(
        within(loaneeSpotlight).queryByTestId('season-recap-spotlight-filter-notice') === null,
      );
    } finally {
      unsubscribe();
    }
  });

  test('R884: renders Fast Sync pending notice and empty-state recovery in Player Spotlight', async () => {
    const zeroSquad = makeFullSquad().map((p) => ({
      ...p,
      minutes: 0,
      rating: null,
      goals: 0,
      assists: 0,
    }));
    let fullSyncCalls = 0;

    const { rerender } = render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-08-01"
        players={zeroSquad}
        matches={[]}
        loansOut={[]}
        isFastSync
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Player Spotlight' }));
    const fastSyncNotice = await screen.findByTestId('season-recap-spotlight-fast-sync-notice');
    fireEvent.click(within(fastSyncNotice).getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 1);

    // Full Sync with active squad but 0 loaned-out players -> Loaned Out scope shows empty state with switch CTA
    rerender(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={[]}
        isFastSync={false}
      />,
    );

    const spotlight = await screen.findByTestId('season-recap-player-spotlight');
    const scopeGroup = within(spotlight).getByRole('group', { name: 'Spotlight player scope' });
    fireEvent.click(within(scopeGroup).getByRole('button', { name: /Loaned Out \(0\)/i }));
    const emptyState = within(spotlight).getByTestId('season-recap-spotlight-empty');
    assert.ok(within(emptyState).getByText(/No graded loaned-out players/i));
    fireEvent.click(within(emptyState).getByRole('button', { name: /View Active Squad/i }));
    assert.ok(within(spotlight).getByRole('heading', { name: 'Jamie Tartt' }));

    // Fast Sync with active squad populated but 0 loaned-out players -> Loaned Out scope shows per-scope Fast Sync notice
    rerender(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-08-01"
        players={makeFullSquad()}
        matches={[]}
        loansOut={[]}
        isFastSync
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    fireEvent.click(within(scopeGroup).getByRole('button', { name: /Loaned Out \(0\)/i }));
    const loaneeFastSync = await screen.findByTestId('season-recap-spotlight-fast-sync-notice');
    fireEvent.click(within(loaneeFastSync).getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 2);

    // Fast Sync with 0 active squad players but 1 graded loanee -> Active Squad scope shows per-scope Fast Sync notice
    rerender(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-08-01"
        players={zeroSquad}
        matches={[]}
        loansOut={makeLoansOut()}
        isFastSync
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    fireEvent.click(within(scopeGroup).getByRole('button', { name: /Active Squad \(0\)/i }));
    const squadFastSync = await screen.findByTestId('season-recap-spotlight-fast-sync-notice');
    fireEvent.click(within(squadFastSync).getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 3);
  });

  test('R888: SeasonRecapAwardsCard BestXiPitchCard chunk rejection triggers Season Best XI LazyBoundary and recovers on Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'SeasonRecapAwardsCard:BestXiPitchCard',
        error: new Error('Simulated SeasonRecapAwardsCard BestXiPitchCard chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      render(
        <SeasonRecapAwardsCard
          clubName="AFC Richmond"
          saveDate="2027-05-24"
          players={makeFullSquad()}
          matches={makeMatches()}
          loansOut={[]}
        />,
      );

      fireEvent.click(screen.getByRole('tab', { name: /Best XI/i }));

      await waitFor(() => {
        assert.ok(screen.getByText(/Season Best XI encountered an unexpected data issue/i));
      });

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(() => {
        assert.equal(
          screen.queryByText(/Season Best XI encountered an unexpected data issue/i),
          null,
        );
        assert.equal(screen.queryByRole('button', { name: 'Reload View' }), null);
      });
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('R905: Player Spotlight emits report_exported, reportWorkflowFailure/report_export_failed, and season_recap_spotlight_interacted without PII', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const sentryCalls: Array<{ exception: unknown; context?: SentryCaptureContext }> = [];
    await initTelemetry(
      {
        sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        posthogKey: 'phc_r905_player_spotlight',
      },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (exception, context) => {
            sentryCalls.push({ exception, context });
          },
        }),
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const origCreateElement = harness.document.createElement.bind(harness.document);
    const twoLoans: DecodedLoanedOutPlayer[] = [
      ...makeLoansOut(),
      {
        ...makeLoansOut()[0],
        uid: 902,
        name: 'Will Kitman',
        position: 'D (R)',
        loanClub: 'Bristol City',
        loanEnd: '31/05/2027',
        rating: 6.95,
        minutes: 1800,
        goals: 1,
        assists: 3,
      },
    ];

    try {
      render(
        <SeasonRecapAwardsCard
          clubName="AFC Richmond"
          saveDate="2027-05-24"
          players={makeFullSquad()}
          matches={makeMatches()}
          loansOut={twoLoans}
          onSelectPlayer={() => {}}
        />,
      );

      fireEvent.click(screen.getByRole('tab', { name: /Player Spotlight/i }));
      const spotlight = await screen.findByTestId('season-recap-player-spotlight');

      // Clicking already-active Active Squad toggle does NOT emit scope_changed
      const scopeGroup = within(spotlight).getByRole('group', { name: 'Spotlight player scope' });
      fireEvent.click(within(scopeGroup).getByRole('button', { name: /Active Squad/i }));
      assert.equal(
        posthogEvents.filter((e) => e.event === 'season_recap_spotlight_interacted').length,
        0,
      );

      // Next button -> player_stepped (button)
      fireEvent.click(within(spotlight).getByRole('button', { name: 'Next' }));
      // ArrowLeft key -> player_stepped (keyboard)
      fireEvent.keyDown(spotlight, { key: 'ArrowLeft' });
      // Picker select -> player_picked (select)
      const picker = within(spotlight).getByLabelText(
        'Select player in spotlight',
      ) as HTMLSelectElement;
      const secondOption = picker.options[1]?.value ?? '';
      fireEvent.change(picker, { target: { value: secondOption } });
      // Open Full Profile -> profile_opened
      fireEvent.click(within(spotlight).getByRole('button', { name: /Open Full Profile/i }));
      // Scope toggle to Loaned Out -> scope_changed (toggle)
      fireEvent.click(within(scopeGroup).getByRole('button', { name: /Loaned Out/i }));

      const interactionEvents = posthogEvents.filter(
        (e) => e.event === 'season_recap_spotlight_interacted',
      );
      assert.deepEqual(
        interactionEvents.map((e) => e.properties),
        [
          {
            app_version: '1.0.0',
            action: 'player_stepped',
            scope: 'squad',
            input_method: 'button',
          },
          {
            app_version: '1.0.0',
            action: 'player_stepped',
            scope: 'squad',
            input_method: 'keyboard',
          },
          {
            app_version: '1.0.0',
            action: 'player_picked',
            scope: 'squad',
            input_method: 'select',
          },
          {
            app_version: '1.0.0',
            action: 'profile_opened',
            scope: 'squad',
          },
          {
            app_version: '1.0.0',
            action: 'scope_changed',
            scope: 'loaned_out',
            input_method: 'toggle',
          },
        ],
      );

      // PNG export false return (canvas 2D context unavailable in Happy-DOM) -> stage 'render'
      await act(async () => {
        fireEvent.click(within(spotlight).getByRole('button', { name: /Save Season Card PNG/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(posthogEvents.filter((e) => e.event === 'report_export_failed').length, 1);
      });
      assert.deepEqual(
        posthogEvents.find((e) => e.event === 'report_export_failed'),
        {
          event: 'report_export_failed',
          properties: {
            app_version: '1.0.0',
            report_kind: 'season_recap',
            format: 'png',
            stage: 'render',
          },
        },
      );
      assert.equal(sentryCalls[0]?.context?.tags?.scope, 'season_recap.player_spotlight_export');
      assert.equal(sentryCalls[0]?.context?.tags?.stage, 'render');

      // PNG export success (mocked canvas context + anchor click) -> report_exported
      const fakeCtx = new Proxy(
        {
          measureText: () => ({ width: 40 }),
          createLinearGradient: () => ({ addColorStop: () => {} }),
        },
        {
          get(target, prop) {
            if (prop in target) return target[prop as keyof typeof target];
            return () => {};
          },
        },
      );
      harness.document.createElement = ((tag: string) => {
        const el = origCreateElement(tag);
        if (tag.toLowerCase() === 'canvas') {
          (el as unknown as { getContext: () => unknown }).getContext = () => fakeCtx;
          (el as unknown as { toDataURL: () => string }).toDataURL = () =>
            'data:image/png;base64,iVBORw0KGgo=';
        }
        return el;
      }) as typeof harness.document.createElement;

      await act(async () => {
        fireEvent.click(within(spotlight).getByRole('button', { name: /Save Season Card PNG/i }));
        await harness.flushMicrotasks(8);
      });
      await waitFor(() => {
        assert.equal(posthogEvents.filter((e) => e.event === 'report_exported').length, 1);
      });
      assert.deepEqual(
        posthogEvents.find((e) => e.event === 'report_exported'),
        {
          event: 'report_exported',
          properties: {
            app_version: '1.0.0',
            report_kind: 'season_recap',
            format: 'png',
          },
        },
      );

      // Zero PII leaked
      const serialized = JSON.stringify(posthogEvents);
      assert.doesNotMatch(serialized, /Jamie Tartt|AFC Richmond|Will Kitman/i);
    } finally {
      harness.document.createElement = origCreateElement;
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('Player Spotlight wraps scope toggle, stepper controls, and grade header row cleanly at 200% text scale while preserving navigation', async () => {
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Player Spotlight/i }));
    const spotlight = await screen.findByTestId('season-recap-player-spotlight');

    // 1. Scope toggle outer wrapper, group, and buttons wrap within max-w-full
    const scopeGroup = within(spotlight).getByRole('group', { name: 'Spotlight player scope' });
    const scopeOuter = scopeGroup.parentElement;
    assert.ok(scopeOuter, 'Expected scope toggle outer wrapper');
    assert.ok(scopeOuter.classList.contains('max-w-full'));
    assert.ok(scopeGroup.classList.contains('flex-wrap'));
    assert.ok(scopeGroup.classList.contains('max-w-full'));

    const scopeButtons = within(scopeGroup).getAllByRole('button');
    assert.equal(scopeButtons.length, 2);
    for (const btn of scopeButtons) {
      assert.ok(btn.classList.contains('max-w-full'));
      assert.ok(btn.classList.contains('min-h-[44px]'));
    }

    // 2. Stepper wrapper, counter, and Previous/Next button container wrap within max-w-full
    const counter = within(spotlight).getByTestId('season-recap-spotlight-counter');
    assert.ok(counter.classList.contains('whitespace-nowrap'));
    const stepperWrapper = counter.parentElement;
    assert.ok(stepperWrapper, 'Expected stepper wrapper');
    assert.ok(stepperWrapper.classList.contains('flex-wrap'));
    assert.ok(stepperWrapper.classList.contains('min-w-0'));
    assert.ok(stepperWrapper.classList.contains('max-w-full'));
    assert.ok(stepperWrapper.classList.contains('sm:ml-auto'));
    assert.ok(!stepperWrapper.classList.contains('ml-auto'));

    const nextBtn = within(spotlight).getByRole('button', { name: /^Next$/i });
    const prevNextContainer = nextBtn.parentElement;
    assert.ok(prevNextContainer, 'Expected Previous/Next button container');
    assert.ok(prevNextContainer.classList.contains('flex-wrap'));
    assert.ok(prevNextContainer.classList.contains('max-w-full'));

    // 3. Grade header row and Season Performance Index label wrap inside card bounds
    const indexLabel = within(spotlight).getByText('Season Performance Index');
    assert.ok(indexLabel.classList.contains('min-w-0'));
    assert.ok(indexLabel.classList.contains('break-words'));
    const gradeRow = indexLabel.parentElement;
    assert.ok(gradeRow, 'Expected grade header row');
    assert.ok(gradeRow.classList.contains('flex-wrap'));
    assert.ok(gradeRow.classList.contains('min-w-0'));
    assert.ok(gradeRow.classList.contains('max-w-full'));

    // 4. Click and keyboard navigation continue to work
    assert.match(counter.textContent ?? '', /^1 of /);
    fireEvent.click(nextBtn);
    assert.match(counter.textContent ?? '', /^2 of /);
    fireEvent.keyDown(spotlight, { key: 'ArrowLeft' });
    assert.match(counter.textContent ?? '', /^1 of /);

    // 5. WCAG 2.2 SC 4.1.3: persistent FilterResultsStatus announces spotlight player changes
    const spotlightStatus = within(spotlight).getByTestId('season-recap-spotlight-status');
    assert.equal(spotlightStatus.getAttribute('role'), 'status');
    assert.equal(spotlightStatus.getAttribute('aria-live'), 'polite');
    assert.equal(spotlightStatus.getAttribute('aria-atomic'), 'true');
    assert.match(spotlightStatus.textContent ?? '', /^Player 1 of /);
    assert.equal(spotlightStatus.contains(nextBtn), false);

    fireEvent.click(nextBtn);
    assert.match(spotlightStatus.textContent ?? '', /^Player 2 of /);
  });

  test('WCAG 2.2 SC 2.4.3: SeasonPlayerSpotlightPanel preserves focus on boundary-disabled steppers, inline/empty Reset squad filters, and empty-state scope switch', async () => {
    const twoPlayers = [
      makePlayer(1, {
        name: 'Alpha Striker',
        position: 'STC',
        rating: 7.8,
        goals: 20,
        minutes: 2400,
      }),
      makePlayer(2, { name: 'Beta Keeper', position: 'GK', rating: 7.2, goals: 0, minutes: 2200 }),
    ];
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={twoPlayers}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
      />,
    );

    // 1. Open Player Spotlight tab and test boundary-disabled Next / Previous steppers
    fireEvent.click(screen.getByRole('tab', { name: /Player Spotlight/i }));
    const spotlight = await screen.findByTestId('season-recap-player-spotlight');
    const prevBtn = within(spotlight).getByRole('button', { name: /^Previous$/i });
    const nextBtn = within(spotlight).getByRole('button', { name: /^Next$/i });

    // Stepping Next to the last player disables Next and hands focus to Previous
    activateAndAssertFocusPreserved(nextBtn, {
      label: 'Spotlight Next reaching final player',
      expectTarget: (el) => el === prevBtn && !(el as HTMLButtonElement).disabled,
      expectedDescription: 'enabled Previous stepper button',
    });
    assert.equal((nextBtn as HTMLButtonElement).disabled, true);

    // Stepping Previous back to the first player disables Previous and hands focus to Next
    activateAndAssertFocusPreserved(prevBtn, {
      label: 'Spotlight Previous reaching first player',
      expectTarget: (el) => el === nextBtn && !(el as HTMLButtonElement).disabled,
      expectedDescription: 'enabled Next stepper button',
    });
    assert.equal((prevBtn as HTMLButtonElement).disabled, true);

    // 2. Inline notice Reset squad filters: filter Squad Grades to GK (1 match), then return to Spotlight
    fireEvent.click(screen.getByRole('tab', { name: /Squad Grades/i }));
    const posGroup = screen.getByRole('group', { name: 'Filter by position group' });
    fireEvent.click(within(posGroup).getByRole('button', { name: 'GK' }));
    fireEvent.click(screen.getByRole('tab', { name: /Player Spotlight/i }));

    const spotlightAfterFilter = await screen.findByTestId('season-recap-player-spotlight');
    const inlineResetBtn = within(spotlightAfterFilter).getByRole('button', {
      name: /Reset squad filters/i,
    });
    activateAndAssertFocusPreserved(inlineResetBtn, {
      label: 'Spotlight inline notice Reset squad filters',
      expectTarget: (el) =>
        spotlightAfterFilter.contains(el) && (el.tagName === 'SELECT' || el.tagName === 'BUTTON'),
      expectedDescription: 'mounted Spotlight control (player selector or scope toggle)',
    });

    // 3. Empty-state scope switch & Reset squad filters: filter Squad Grades to zero matches (DEF)
    fireEvent.click(screen.getByRole('tab', { name: /Squad Grades/i }));
    const posGroup2 = screen.getByRole('group', { name: 'Filter by position group' });
    fireEvent.click(within(posGroup2).getByRole('button', { name: 'DEF' }));
    fireEvent.click(screen.getByRole('tab', { name: /Player Spotlight/i }));

    const spotlightEmpty = await screen.findByTestId('season-recap-player-spotlight');
    const emptySwitchBtn = within(spotlightEmpty).getByRole('button', {
      name: /View Loaned Out/i,
    });
    activateAndAssertFocusPreserved(emptySwitchBtn, {
      label: 'Spotlight empty-state View Loaned Out',
      expectTarget: (el) =>
        spotlightEmpty.contains(el) && (el.tagName === 'SELECT' || el.tagName === 'BUTTON'),
      expectedDescription: 'mounted Spotlight control after empty-state scope switch',
    });

    // Switch back to Active Squad (still empty under DEF filter) and click empty-state Reset squad filters
    const scopeGroup = within(spotlightEmpty).getByRole('group', {
      name: 'Spotlight player scope',
    });
    fireEvent.click(within(scopeGroup).getByRole('button', { name: /Active Squad/i }));
    const emptyResetBtn = within(spotlightEmpty).getByRole('button', {
      name: /Reset squad filters/i,
    });
    activateAndAssertFocusPreserved(emptyResetBtn, {
      label: 'Spotlight empty-state Reset squad filters',
      expectTarget: (el) =>
        spotlightEmpty.contains(el) && (el.tagName === 'SELECT' || el.tagName === 'BUTTON'),
      expectedDescription: 'mounted Spotlight control after empty-state Reset squad filters',
    });
  });

  test('R910: applies balanced desktop grid classes to Overview & Awards cards based on visible award count', () => {
    // 4-award squad: Player of the Season, Golden Boot, Most Clinical Finisher, Best Wage Value (no U21, no matches)
    const fourAwardSquad: PlayerRecord[] = [
      makePlayer(1, {
        name: 'Clinical Striker',
        age: 28,
        position: 'ST (C)',
        rating: 7.45,
        minutes: 2500,
        goals: 15,
        assists: 4,
        xG: 10.0,
      }),
      makePlayer(2, {
        name: 'Older Keeper',
        age: 29,
        position: 'GK',
        rating: 7.1,
        minutes: 2700,
        goals: 0,
        assists: 0,
        xG: 0,
      }),
    ];
    const r4 = render(
      <SeasonRecapAwardsCard
        clubName="Arsenal"
        saveDate="15/05/2027"
        players={fourAwardSquad}
        matches={[]}
      />,
    );
    const poty4 = screen.getByText('Player of the Season');
    const grid4 = poty4.closest('.grid');
    assert.ok(grid4);
    assert.equal(grid4.children.length, 4);
    assert.ok(grid4.classList.contains('lg:grid-cols-4'));
    assert.equal(grid4.classList.contains('lg:grid-cols-3'), false);
    r4.unmount();

    // 5-award squad: adds Young Player of the Season (age <= 21) -> 6-track desktop grid (3x2 + 2x3)
    const fiveAwardSquad: PlayerRecord[] = [
      ...fourAwardSquad,
      makePlayer(3, {
        name: 'Wonderkid Mid',
        age: 19,
        position: 'M (C)',
        rating: 7.25,
        minutes: 1500,
        goals: 4,
        assists: 6,
        xG: 3.5,
      }),
    ];
    const r5 = render(
      <SeasonRecapAwardsCard
        clubName="Arsenal"
        saveDate="15/05/2027"
        players={fiveAwardSquad}
        matches={[]}
      />,
    );
    const poty5 = screen.getByText('Player of the Season');
    const grid5 = poty5.closest('.grid');
    assert.ok(grid5);
    assert.equal(grid5.children.length, 5);
    assert.ok(grid5.classList.contains('lg:grid-cols-6'));
    assert.ok(grid5.children[0].classList.contains('lg:col-span-2'));
    assert.ok(grid5.children[2].classList.contains('lg:col-span-2'));
    assert.ok(grid5.children[3].classList.contains('lg:col-span-3'));
    assert.ok(grid5.children[4].classList.contains('sm:col-span-2'));
    assert.ok(grid5.children[4].classList.contains('lg:col-span-3'));
    r5.unmount();

    // 6-award squad: adds Statement Result via won matches -> 3-column desktop grid (2 full rows of 3)
    render(
      <SeasonRecapAwardsCard
        clubName="Arsenal"
        saveDate="15/05/2027"
        players={fiveAwardSquad}
        matches={makeMatches()}
      />,
    );
    const poty6 = screen.getByText('Player of the Season');
    const grid6 = poty6.closest('.grid');
    assert.ok(grid6);
    assert.equal(grid6.children.length, 6);
    assert.ok(grid6.classList.contains('lg:grid-cols-3'));
  });

  test('Turning Points tab renders top 3 decisive fixtures, recalculates standings on flip, resets cleanly, and handles Fast Sync / missing fixtures', async () => {
    const rows = [
      {
        position: 1,
        clubUid: 101,
        clubName: 'Arsenal',
        played: 38,
        won: 25,
        drawn: 5,
        lost: 8,
        goalsFor: 74,
        goalsAgainst: 35,
        goalDifference: 39,
        points: 80,
        form: ['W', 'W', 'D', 'W', 'L'],
      },
      {
        position: 2,
        clubUid: 100,
        clubName: 'FC Tactical',
        played: 38,
        won: 24,
        drawn: 6,
        lost: 8,
        goalsFor: 70,
        goalsAgainst: 34,
        goalDifference: 36,
        points: 78,
        form: ['W', 'D', 'W', 'W', 'L'],
      },
      {
        position: 3,
        clubUid: 102,
        clubName: 'Man City',
        played: 38,
        won: 22,
        drawn: 8,
        lost: 8,
        goalsFor: 68,
        goalsAgainst: 37,
        goalDifference: 31,
        points: 74,
        form: ['W', 'L', 'W', 'W', 'D'],
      },
      {
        position: 4,
        clubUid: 103,
        clubName: 'Liverpool',
        played: 38,
        won: 21,
        drawn: 8,
        lost: 9,
        goalsFor: 64,
        goalsAgainst: 36,
        goalDifference: 28,
        points: 71,
        form: ['D', 'W', 'W', 'L', 'W'],
      },
    ];

    const fixtures = [
      {
        homeClubUid: 101,
        awayClubUid: 100,
        homeGoals: 2,
        awayGoals: 1,
        dateIso: '2027-03-14',
        played: true,
      },
      {
        homeClubUid: 100,
        awayClubUid: 103,
        homeGoals: 1,
        awayGoals: 1,
        dateIso: '2027-02-02',
        played: true,
      },
      {
        homeClubUid: 102,
        awayClubUid: 100,
        homeGoals: 1,
        awayGoals: 0,
        dateIso: '2027-04-19',
        played: true,
      },
    ];

    const { unmount } = render(
      <SeasonRecapAwardsCard
        clubName="FC Tactical"
        saveDate="18/05/2027"
        players={makeFullSquad()}
        matches={makeMatches()}
        leagueStanding={{
          competitionName: 'Premier League',
          position: 2,
          totalTeams: 4,
          played: 38,
          points: 78,
          goalDiff: 36,
          rows,
          fixtures,
        }}
        competitionRules={{
          competitionName: 'Premier League',
          maxSquadSize: 25,
          minHomegrownClub: null,
          minHomegrownNation: 8,
          maxForeignPlayers: null,
          u21Exempt: true,
          matchdaySubsLimit: 5,
          promotionPlaces: 1,
          playoffPlaces: 2,
          relegationPlaces: 1,
        }}
      />,
    );

    // Open Turning Points tab
    fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));

    const panel = await screen.findByTestId('season-recap-turning-points-panel');
    assert.ok(panel);

    // Verify 3 ranked cards rendered and #1 is Arsenal
    const card1 = screen.getByTestId('turning-point-card-1');
    assert.ok(screen.getByTestId('turning-point-card-2'));
    assert.ok(screen.getByTestId('turning-point-card-3'));
    assert.match(card1.textContent ?? '', /vs Arsenal \(A\)/);

    // R946 / R979: Card header stacks rank badge on mobile, text container spans full width, and metadata spans wrap cleanly without middots
    const matchupHeading = card1.querySelector('.heading-card');
    assert.ok(matchupHeading, 'Expected separate .heading-card matchup heading');
    assert.equal(matchupHeading.textContent?.trim(), 'vs Arsenal (A)');
    assert.ok(!matchupHeading.textContent?.includes('·'));
    const textContainer = matchupHeading.parentElement;
    assert.ok(textContainer, 'Expected text container wrapping matchup heading');
    const textContainerTokens = textContainer.className.split(/\s+/);
    assert.ok(textContainerTokens.includes('w-full'));
    assert.ok(textContainerTokens.includes('min-w-0'));
    const infoContainer = textContainer.parentElement;
    assert.ok(infoContainer, 'Expected card info container wrapping badge and text');
    const infoTokens = infoContainer.className.split(/\s+/);
    assert.ok(infoTokens.includes('flex'));
    assert.ok(infoTokens.includes('flex-col'));
    assert.ok(infoTokens.includes('sm:flex-row'));
    assert.ok(infoTokens.includes('items-start'));
    assert.ok(infoTokens.includes('gap-2'));
    assert.ok(infoTokens.includes('sm:gap-3'));
    assert.ok(infoTokens.includes('min-w-0'));
    const metaRow = matchupHeading.nextElementSibling;
    assert.ok(metaRow, 'Expected metadata row immediately below matchup heading');
    const metaTokens = metaRow.className.split(/\s+/);
    assert.ok(metaTokens.includes('flex'));
    assert.ok(metaTokens.includes('flex-wrap'));
    assert.ok(metaTokens.includes('items-center'));
    assert.ok(metaTokens.includes('gap-x-2'));
    assert.ok(metaTokens.includes('gap-y-1'));
    assert.ok(metaTokens.includes('type-meta'));
    assert.ok(!metaRow.textContent?.includes('·'), 'Metadata row must omit raw middot separators');
    const metaSpans = Array.from(metaRow.querySelectorAll('span')) as HTMLElement[];
    assert.equal(metaSpans.length, 2, 'Expected separate date and Actual spans');
    for (const span of metaSpans) {
      const spanTokens = span.className.split(/\s+/);
      assert.ok(
        !spanTokens.includes('whitespace-nowrap'),
        'Date and Actual spans must not apply whitespace-nowrap',
      );
      assert.ok(
        spanTokens.includes('whitespace-normal'),
        'Date and Actual spans must include whitespace-normal',
      );
      assert.ok(
        spanTokens.includes('break-words'),
        'Date and Actual spans must include break-words',
      );
      assert.ok(spanTokens.includes('max-w-full'), 'Date and Actual spans must include max-w-full');
    }
    assert.match(metaSpans[1].textContent ?? '', /^Actual:\s+/);

    const resetBtn = screen.getByRole('button', { name: /Reset flips/i }) as HTMLButtonElement;
    assert.equal(resetBtn.disabled, true);

    // Baseline summary shows Actual 2nd (78 pts) -> Simulated 2nd (78 pts)
    const summaryEl = screen.getByTestId('turning-points-counterfactual-summary');
    assert.match(summaryEl.textContent ?? '', /Actual\s*2nd\s*78 pts/);
    assert.match(summaryEl.textContent ?? '', /Simulated\s*2nd\s*78 pts/);

    // Flip Match #1 (vs Arsenal) from Loss to Win
    const winToggle = within(card1).getByRole('button', { name: 'Win' });
    fireEvent.click(winToggle);

    assert.equal(winToggle.getAttribute('aria-pressed'), 'true');
    assert.equal(resetBtn.disabled, false);

    // Summary immediately reflects 1st (81 pts · +1 place · +2 GD · Title / Promotion)
    assert.match(summaryEl.textContent ?? '', /Simulated\s*1st\s*81 pts · \+1 place · \+2 GD/);

    // Standings table updates BOTH FC Tactical (1st, 81 pts, +1) and Arsenal (2nd, 77 pts, -1)
    const table = screen.getByTestId('turning-points-standings-table');
    const bodyRows = within(table).getAllByRole('row').slice(1);
    assert.match(bodyRows[0].textContent ?? '', /1.*FC Tactical.*\+38.*81.*↑ \+1.*\+3 pts/);
    assert.match(bodyRows[1].textContent ?? '', /2.*Arsenal.*\+37.*77.*↓ -1.*-3 pts/);

    // Clicking Reset flips restores actual standings with zero residual overrides
    fireEvent.click(resetBtn);
    assert.equal(resetBtn.disabled, true);
    assert.match(summaryEl.textContent ?? '', /Simulated\s*2nd\s*78 pts · 0 places/);
    const restoredRows = within(table).getAllByRole('row').slice(1);
    assert.match(restoredRows[0].textContent ?? '', /1.*Arsenal.*80/);
    assert.match(restoredRows[1].textContent ?? '', /2.*FC Tactical.*78/);

    unmount();

    // Fast Sync fallback renders PartialSaveNotice cleanly
    let fullSyncRequested = 0;
    const fastSyncRender = render(
      <SeasonRecapAwardsCard
        clubName="FC Tactical"
        saveDate="18/05/2027"
        players={makeFullSquad()}
        matches={makeMatches()}
        leagueStanding={{
          competitionName: 'Premier League',
          position: 2,
          totalTeams: 4,
          played: 38,
          points: 78,
          goalDiff: 36,
          rows,
          fixtures,
        }}
        isFastSync={true}
        onRequestFullSync={() => {
          fullSyncRequested += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));
    const fastNotice = await screen.findByTestId('season-recap-turning-points-notice');
    assert.match(fastNotice.textContent ?? '', /Full Sync/);
    fireEvent.click(within(fastNotice).getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncRequested, 1);
    fastSyncRender.unmount();

    // Missing fixtures fallback renders PartialSaveNotice cleanly
    const noFixturesRender = render(
      <SeasonRecapAwardsCard
        clubName="FC Tactical"
        saveDate="18/05/2027"
        players={makeFullSquad()}
        matches={makeMatches()}
        leagueStanding={{
          competitionName: 'Premier League',
          position: 2,
          totalTeams: 4,
          played: 38,
          points: 78,
          goalDiff: 36,
          rows,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));
    const missingNotice = await screen.findByTestId('season-recap-turning-points-notice');
    assert.match(missingNotice.textContent ?? '', /Full Sync/);
    noFixturesRender.unmount();
  });

  test('Turning Points routes Demo Mode no_standings, non-demo no_standings, club_not_found, and no_played_matches to distinct recovery states', async () => {
    const baseRows = [
      {
        position: 1,
        clubUid: 101,
        clubName: 'Arsenal',
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        goalDifference: 0,
        points: 0,
        form: [],
      },
      {
        position: 2,
        clubUid: 100,
        clubName: 'FC Tactical',
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        goalDifference: 0,
        points: 0,
        form: [],
      },
    ];

    // 1. Demo Mode + no_standings -> sky PartialSaveNotice with Import .fm Save CTA (never preseason copy)
    let demoImports = 0;
    const demoRender = render(
      <SeasonRecapAwardsCard
        clubName="FC Tactical"
        saveDate="18/05/2027"
        players={makeFullSquad()}
        matches={makeMatches()}
        leagueStanding={null}
        isDemoMode
        onRequestImport={() => {
          demoImports += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));
    const demoNotice = await screen.findByTestId('season-recap-turning-points-notice');
    assert.ok(demoNotice.className.includes('border-sky-500/35'));
    assert.match(demoNotice.textContent ?? '', /real \.fm save/i);
    assert.equal(screen.queryByTestId('season-recap-turning-points-empty'), null);
    assert.doesNotMatch(demoNotice.textContent ?? '', /No played league turning points yet/i);
    fireEvent.click(within(demoNotice).getByRole('button', { name: /Import \.fm Save/i }));
    assert.equal(demoImports, 1);
    demoRender.unmount();

    // 2. Non-demo no_standings -> amber PartialSaveNotice with Full Sync or Import recovery CTA
    let fullSyncCalls = 0;
    const noStandingsRender = render(
      <SeasonRecapAwardsCard
        clubName="FC Tactical"
        saveDate="18/05/2027"
        players={makeFullSquad()}
        matches={makeMatches()}
        leagueStanding={null}
        isDemoMode={false}
        onRequestFullSync={() => {
          fullSyncCalls += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));
    const noStandingsNotice = await screen.findByTestId('season-recap-turning-points-notice');
    assert.ok(noStandingsNotice.className.includes('border-amber-500/35'));
    assert.match(noStandingsNotice.textContent ?? '', /Division standings unavailable/i);
    assert.equal(screen.queryByTestId('season-recap-turning-points-empty'), null);
    fireEvent.click(within(noStandingsNotice).getByRole('button', { name: /Run Full Sync/i }));
    assert.equal(fullSyncCalls, 1);
    noStandingsRender.unmount();

    // 3. club_not_found -> amber PartialSaveNotice explaining unmatched club with Import fallback
    let importFallbackCalls = 0;
    const clubNotFoundRender = render(
      <SeasonRecapAwardsCard
        clubName="Unknown Rovers"
        saveDate="18/05/2027"
        players={makeFullSquad()}
        matches={makeMatches()}
        leagueStanding={{
          competitionName: 'Premier League',
          position: 1,
          totalTeams: 2,
          played: 1,
          points: 3,
          goalDiff: 1,
          rows: baseRows,
          fixtures: [
            {
              homeClubUid: 101,
              awayClubUid: 100,
              homeGoals: 1,
              awayGoals: 0,
              dateIso: '2027-03-14',
              played: true,
            },
          ],
        }}
        onRequestImport={() => {
          importFallbackCalls += 1;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));
    const clubNotFoundNotice = await screen.findByTestId('season-recap-turning-points-notice');
    assert.ok(clubNotFoundNotice.className.includes('border-amber-500/35'));
    assert.match(clubNotFoundNotice.textContent ?? '', /Managed club not matched/i);
    assert.match(clubNotFoundNotice.textContent ?? '', /Unknown Rovers/);
    assert.equal(screen.queryByTestId('season-recap-turning-points-empty'), null);
    fireEvent.click(within(clubNotFoundNotice).getByRole('button', { name: /Import \.fm Save/i }));
    assert.equal(importFallbackCalls, 1);
    clubNotFoundRender.unmount();

    // 4. no_played_matches -> preseason empty state with active competition name
    const preseasonRender = render(
      <SeasonRecapAwardsCard
        clubName="FC Tactical"
        saveDate="01/08/2027"
        players={makeFullSquad()}
        matches={[]}
        leagueStanding={{
          competitionName: 'Premier League',
          position: 2,
          totalTeams: 2,
          played: 0,
          points: 0,
          goalDiff: 0,
          rows: baseRows,
          fixtures: [
            {
              homeClubUid: 101,
              awayClubUid: 100,
              homeGoals: null,
              awayGoals: null,
              dateIso: '2027-08-14',
              played: false,
            },
          ],
        }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));
    const emptyState = await screen.findByTestId('season-recap-turning-points-empty');
    assert.match(emptyState.textContent ?? '', /No played league turning points yet/i);
    assert.match(emptyState.textContent ?? '', /Premier League/);
    assert.equal(screen.queryByTestId('season-recap-turning-points-notice'), null);
    preseasonRender.unmount();
  });

  test('Turning Points renders zone-exit StatusBadges and summary labels for relegation -> Safety, promotion -> Mid-table, and playoff -> Mid-table', async () => {
    const makeRow = (
      position: number,
      clubUid: number,
      clubName: string,
      points: number,
      gd: number,
    ) => ({
      position,
      clubUid,
      clubName,
      played: 30,
      won: Math.floor(points / 3),
      drawn: points % 3,
      lost: 30 - Math.floor(points / 3) - (points % 3),
      goalsFor: 40 + gd,
      goalsAgainst: 40,
      goalDifference: gd,
      points,
      form: ['W', 'D', 'L', 'W', 'L'],
    });

    const baseRules = {
      competitionName: 'Championship',
      maxSquadSize: 25,
      minHomegrownClub: null,
      minHomegrownNation: 8,
      maxForeignPlayers: null,
      u21Exempt: true,
      matchdaySubsLimit: 5,
    };

    // 1. Relegation Zone -> Safety (positive tone)
    const relegationRender = render(
      <SeasonRecapAwardsCard
        clubName="FC Tactical"
        saveDate="18/05/2027"
        players={makeFullSquad()}
        matches={makeMatches()}
        leagueStanding={{
          competitionName: 'Championship',
          position: 6,
          totalTeams: 6,
          played: 30,
          points: 28,
          goalDiff: -10,
          rows: [
            makeRow(1, 201, 'Leader FC', 68, 30),
            makeRow(2, 202, 'Runner Up', 64, 24),
            makeRow(3, 203, 'Playoff Utd', 55, 12),
            makeRow(4, 204, 'Midtable City', 42, 0),
            makeRow(5, 205, 'Rival Rovers', 30, -8),
            makeRow(6, 100, 'FC Tactical', 28, -10),
          ],
          fixtures: [
            {
              homeClubUid: 205,
              awayClubUid: 100,
              homeGoals: 1,
              awayGoals: 0,
              dateIso: '2027-04-05',
              played: true,
            },
          ],
        }}
        competitionRules={{
          ...baseRules,
          promotionPlaces: 2,
          playoffPlaces: 1,
          relegationPlaces: 1,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));
    const relCard = await screen.findByTestId('turning-point-card-1');
    fireEvent.click(within(relCard).getByRole('button', { name: 'Win' }));
    const relBadge = screen.getByTestId('turning-points-zone-change-badge');
    assert.equal(relBadge.textContent, 'Relegation Zone → Safety');
    assert.ok(relBadge.className.includes('emerald'));
    assert.match(
      screen.getByTestId('turning-points-counterfactual-summary').textContent ?? '',
      /· Safety(?:\b|$)/,
    );
    relegationRender.unmount();

    // 2. Promotion Zone -> Mid-table (warning tone)
    const promotionRender = render(
      <SeasonRecapAwardsCard
        clubName="FC Tactical"
        saveDate="18/05/2027"
        players={makeFullSquad()}
        matches={makeMatches()}
        leagueStanding={{
          competitionName: 'Championship',
          position: 2,
          totalTeams: 6,
          played: 30,
          points: 62,
          goalDiff: 22,
          rows: [
            makeRow(1, 201, 'Leader FC', 72, 32),
            makeRow(2, 100, 'FC Tactical', 62, 22),
            makeRow(3, 203, 'Chaser FC', 60, 18),
            makeRow(4, 204, 'Midtable City', 48, 4),
            makeRow(5, 205, 'Rival Rovers', 38, -6),
            makeRow(6, 206, 'Bottom Utd', 24, -18),
          ],
          fixtures: [
            {
              homeClubUid: 100,
              awayClubUid: 203,
              homeGoals: 2,
              awayGoals: 1,
              dateIso: '2027-04-05',
              played: true,
            },
          ],
        }}
        competitionRules={{
          ...baseRules,
          promotionPlaces: 2,
          playoffPlaces: 0,
          relegationPlaces: 1,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));
    const promCard = await screen.findByTestId('turning-point-card-1');
    fireEvent.click(within(promCard).getByRole('button', { name: 'Loss' }));
    const promBadge = screen.getByTestId('turning-points-zone-change-badge');
    assert.equal(promBadge.textContent, 'Promotion Zone → Mid-table');
    assert.ok(promBadge.className.includes('amber'));
    assert.match(
      screen.getByTestId('turning-points-counterfactual-summary').textContent ?? '',
      /· Mid-table(?:\b|$)/,
    );
    promotionRender.unmount();

    // 3. Playoff Zone -> Mid-table (warning tone)
    const playoffRender = render(
      <SeasonRecapAwardsCard
        clubName="FC Tactical"
        saveDate="18/05/2027"
        players={makeFullSquad()}
        matches={makeMatches()}
        leagueStanding={{
          competitionName: 'Championship',
          position: 3,
          totalTeams: 6,
          played: 30,
          points: 54,
          goalDiff: 12,
          rows: [
            makeRow(1, 201, 'Leader FC', 72, 32),
            makeRow(2, 202, 'Runner Up', 62, 20),
            makeRow(3, 100, 'FC Tactical', 54, 12),
            makeRow(4, 204, 'Midtable City', 52, 8),
            makeRow(5, 205, 'Rival Rovers', 38, -6),
            makeRow(6, 206, 'Bottom Utd', 24, -18),
          ],
          fixtures: [
            {
              homeClubUid: 100,
              awayClubUid: 204,
              homeGoals: 1,
              awayGoals: 0,
              dateIso: '2027-04-05',
              played: true,
            },
          ],
        }}
        competitionRules={{
          ...baseRules,
          promotionPlaces: 1,
          playoffPlaces: 2,
          relegationPlaces: 1,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));
    const playoffCard = await screen.findByTestId('turning-point-card-1');
    fireEvent.click(within(playoffCard).getByRole('button', { name: 'Loss' }));
    const playoffBadge = screen.getByTestId('turning-points-zone-change-badge');
    assert.equal(playoffBadge.textContent, 'Playoff Zone → Mid-table');
    assert.ok(playoffBadge.className.includes('amber'));
    assert.match(
      screen.getByTestId('turning-points-counterfactual-summary').textContent ?? '',
      /· Mid-table(?:\b|$)/,
    );
    playoffRender.unmount();
  });

  test('WCAG 2.2 SC 2.4.3: SeasonTurningPointsPanel Reset flips hands focus to first turning-point card active outcome button', () => {
    render(
      <SeasonTurningPointsPanel
        clubName="FC Tactical"
        leagueStanding={{
          competitionName: 'Premier League',
          position: 2,
          totalTeams: 6,
          played: 30,
          points: 78,
          goalDiff: 36,
          rows: [
            {
              position: 1,
              clubUid: 201,
              clubName: 'Arsenal',
              played: 30,
              won: 25,
              drawn: 5,
              lost: 0,
              goalsFor: 68,
              goalsAgainst: 30,
              goalDifference: 38,
              points: 80,
              form: ['W', 'W', 'W', 'W', 'W'],
            },
            {
              position: 2,
              clubUid: 100,
              clubName: 'FC Tactical',
              played: 30,
              won: 24,
              drawn: 6,
              lost: 0,
              goalsFor: 64,
              goalsAgainst: 28,
              goalDifference: 36,
              points: 78,
              form: ['W', 'W', 'W', 'D', 'W'],
            },
            {
              position: 3,
              clubUid: 203,
              clubName: 'Chelsea',
              played: 30,
              won: 20,
              drawn: 5,
              lost: 5,
              goalsFor: 55,
              goalsAgainst: 30,
              goalDifference: 25,
              points: 65,
              form: ['W', 'L', 'D', 'W', 'W'],
            },
          ],
          fixtures: [
            {
              homeClubUid: 201,
              awayClubUid: 100,
              homeGoals: 2,
              awayGoals: 1,
              dateIso: '2027-04-05',
              played: true,
            },
          ],
        }}
      />,
    );

    const card1 = screen.getByTestId('turning-point-card-1');
    const winToggle = within(card1).getByRole('button', { name: 'Win' });
    const actualLossToggle = within(card1).getByRole('button', { name: 'Loss' });
    const resetBtn = screen.getByRole('button', { name: /Reset flips/i }) as HTMLButtonElement;

    assert.equal(actualLossToggle.getAttribute('aria-pressed'), 'true');
    assert.equal(resetBtn.disabled, true);

    fireEvent.click(winToggle);
    assert.equal(winToggle.getAttribute('aria-pressed'), 'true');
    assert.equal(resetBtn.disabled, false);

    activateAndAssertFocusPreserved(resetBtn, {
      label: 'Reset flips in SeasonTurningPointsPanel',
      expectTarget: (active) =>
        active === actualLossToggle && active.getAttribute('aria-pressed') === 'true',
      expectedDescription: 'first turning-point card active outcome ToggleButton',
    });

    assert.equal(resetBtn.disabled, true);

    const standingsTable = screen.getByTestId('turning-points-standings-table');
    const bodyRows = Array.from(standingsTable.querySelectorAll('tbody tr')) as HTMLElement[];
    assert.ok(bodyRows.length > 0);
    for (const tr of bodyRows) {
      const rowHeaders = tr.querySelectorAll('th[scope="row"]');
      assert.equal(rowHeaders.length, 1);
      assert.match(rowHeaders[0]!.className, /\bfont-normal\b/);
      assert.match(rowHeaders[0]!.className, /\btext-left\b/);
    }
  });

  test('SeasonTurningPointsPanel wraps outcome toggles on mobile and pins the Club column in Neighbor Standings', () => {
    render(
      <SeasonTurningPointsPanel
        clubName="FC Tactical"
        leagueStanding={{
          competitionName: 'Premier League',
          position: 2,
          totalTeams: 6,
          played: 30,
          points: 78,
          goalDiff: 36,
          rows: [
            {
              position: 1,
              clubUid: 201,
              clubName: 'Arsenal',
              played: 30,
              won: 25,
              drawn: 5,
              lost: 0,
              goalsFor: 68,
              goalsAgainst: 30,
              goalDifference: 38,
              points: 80,
              form: ['W', 'W', 'W', 'W', 'W'],
            },
            {
              position: 2,
              clubUid: 100,
              clubName: 'FC Tactical Sporting Club',
              played: 30,
              won: 24,
              drawn: 6,
              lost: 0,
              goalsFor: 64,
              goalsAgainst: 28,
              goalDifference: 36,
              points: 78,
              form: ['W', 'W', 'W', 'D', 'W'],
            },
          ],
          fixtures: [
            {
              homeClubUid: 201,
              awayClubUid: 100,
              homeGoals: 2,
              awayGoals: 1,
              dateIso: '2027-04-05',
              played: true,
            },
          ],
        }}
      />,
    );

    const card1 = screen.getByTestId('turning-point-card-1');
    const toggleGroup = within(card1).getByRole('group', {
      name: /Simulate outcome vs Arsenal/i,
    });
    for (const cls of [
      'flex',
      'flex-wrap',
      'max-w-full',
      'gap-1',
      'sm:inline-flex',
      'sm:shrink-0',
    ]) {
      assert.ok(toggleGroup.classList.contains(cls), `Expected toggleGroup to have class ${cls}`);
    }

    for (const label of ['Win', 'Draw', 'Loss']) {
      const btn = within(toggleGroup).getByRole('button', { name: label });
      for (const cls of ['min-h-[44px]', 'min-w-[44px]', 'desktop-shell:min-h-[30px]']) {
        assert.ok(btn.classList.contains(cls), `Expected ${label} button to have class ${cls}`);
      }
    }

    const standingsTable = screen.getByTestId('turning-points-standings-table');
    const clubHeader = within(standingsTable).getByRole('columnheader', { name: 'Club' });
    for (const cls of [
      'sticky',
      'left-0',
      'z-20',
      'bg-slate-900',
      'border-r',
      'border-slate-800',
      'sm:border-r-0',
      'max-w-[140px]',
      'sm:max-w-none',
    ]) {
      assert.ok(clubHeader.classList.contains(cls), `Expected Club header to have class ${cls}`);
    }

    const bodyRows = Array.from(standingsTable.querySelectorAll('tbody tr')) as HTMLElement[];
    assert.ok(bodyRows.length >= 2);
    for (const tr of bodyRows) {
      const clubCell = tr.querySelector('th[scope="row"]') as HTMLElement | null;
      assert.ok(clubCell !== null);
      for (const cls of [
        'sticky',
        'left-0',
        'z-10',
        'bg-slate-900',
        'border-r',
        'border-slate-800',
        'sm:border-r-0',
        'max-w-[140px]',
        'sm:max-w-none',
      ]) {
        assert.ok(clubCell.classList.contains(cls), `Expected Club cell to have class ${cls}`);
      }
      const nameSpan = clubCell.querySelector('span.truncate');
      assert.ok(nameSpan !== null);
      assert.ok((nameSpan.getAttribute('title') ?? '').length > 0);
    }
  });

  test('Squad Grades pins Player & Position as a sticky left column on mobile without breaking spotlight navigation', async () => {
    const players = makeFullSquad();
    players[0] = makePlayer(1, {
      name: 'Thierry Zoreaux-Van-Der-Berg',
      position: 'GK',
      rating: 7.45,
      minutes: 3240,
      goals: 0,
      assists: 0,
      onLoan: true,
    });

    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={players}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        tacticFormation="4-3-3 DM Wide"
      />,
    );

    const tablist = screen.getByRole('tablist', { name: 'Season recap sections' });
    const gradesTab = within(tablist).getByRole('tab', { name: /Squad Grades/i });
    fireEvent.click(gradesTab);

    const gradesTable = await screen.findByRole('table', {
      name: /Active squad season grades/i,
    });
    const playerHeader = within(gradesTable).getByRole('columnheader', {
      name: /Player & Position/i,
    });
    for (const cls of [
      'sticky',
      'left-0',
      'z-20',
      'bg-slate-900',
      'border-r',
      'border-slate-800',
      'min-w-[128px]',
      'max-w-[144px]',
      'sm:min-w-[170px]',
      'sm:max-w-[240px]',
      'desktop-shell:max-w-none',
    ]) {
      assert.ok(
        playerHeader.classList.contains(cls),
        `Expected Player & Position header to have class ${cls}`,
      );
    }

    const bodyRows = Array.from(gradesTable.querySelectorAll('tbody tr')) as HTMLElement[];
    assert.ok(bodyRows.length > 0);
    for (const tr of bodyRows) {
      assert.ok(tr.classList.contains('group'), 'Expected Squad Grades row to have class group');
      const rowHeader = tr.querySelector('th[scope="row"]') as HTMLElement | null;
      assert.ok(rowHeader !== null);
      for (const cls of [
        'sticky',
        'left-0',
        'z-10',
        'bg-slate-900',
        'group-hover:bg-slate-800',
        'border-r',
        'border-slate-800',
        'min-w-[128px]',
        'max-w-[144px]',
        'sm:min-w-[170px]',
        'sm:max-w-[240px]',
        'desktop-shell:max-w-none',
        'font-normal',
        'text-left',
      ]) {
        assert.ok(
          rowHeader.classList.contains(cls),
          `Expected Player & Position row header to have class ${cls}`,
        );
      }
    }

    const longNameBtn = within(gradesTable).getByRole('button', {
      name: 'Thierry Zoreaux-Van-Der-Berg',
    });
    assert.equal(longNameBtn.getAttribute('title'), 'Thierry Zoreaux-Van-Der-Berg');
    assert.ok(longNameBtn.classList.contains('min-h-[44px]'));
    assert.ok(longNameBtn.classList.contains('desktop-shell:min-h-[32px]'));
    assert.ok(longNameBtn.querySelector('span.truncate') !== null);

    fireEvent.click(longNameBtn);
    await waitFor(() => {
      const spotlightHeading = screen.getByRole('heading', {
        name: /Thierry Zoreaux-Van-Der-Berg/i,
      });
      assert.ok(spotlightHeading !== null);
    });
  });

  test('R940: emits analyst_handoff_clicked with surface season_recap before onAskAnalyst without club or prompt PII', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const callOrder: string[] = [];
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_r940_season_recap_handoff_test' },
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
        <SeasonRecapAwardsCard
          clubName="AFC Richmond"
          saveDate="2027-05-24"
          players={makeFullSquad()}
          matches={makeMatches()}
          onAskAnalyst={() => {
            callOrder.push('onAskAnalyst');
          }}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /AI Season Story/i }));
      assert.deepEqual(callOrder, ['telemetry:analyst_handoff_clicked', 'onAskAnalyst']);
      assert.deepEqual(captured, [
        {
          event: 'analyst_handoff_clicked',
          properties: {
            app_version: '1.0.0',
            surface: 'season_recap',
          },
        },
      ]);
      assert.equal(JSON.stringify(captured).includes('Richmond'), false);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R941: emits season_recap_turning_points_interacted on flips, reverts, and resets while skipping no-ops and PII', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_r941_turning_points_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const rows = [
        {
          position: 1,
          clubUid: 201,
          clubName: 'Arsenal',
          played: 38,
          won: 25,
          drawn: 5,
          lost: 8,
          goalsFor: 75,
          goalsAgainst: 36,
          goalDifference: 39,
          points: 80,
          form: ['W', 'W', 'W', 'D', 'W'],
        },
        {
          position: 2,
          clubUid: 100,
          clubName: 'FC Tactical',
          played: 38,
          won: 24,
          drawn: 6,
          lost: 8,
          goalsFor: 72,
          goalsAgainst: 36,
          goalDifference: 36,
          points: 78,
          form: ['W', 'L', 'W', 'W', 'W'],
        },
        {
          position: 3,
          clubUid: 202,
          clubName: 'Chelsea',
          played: 38,
          won: 21,
          drawn: 8,
          lost: 9,
          goalsFor: 66,
          goalsAgainst: 42,
          goalDifference: 24,
          points: 71,
          form: ['W', 'D', 'W', 'L', 'W'],
        },
        {
          position: 4,
          clubUid: 203,
          clubName: 'Everton',
          played: 38,
          won: 14,
          drawn: 10,
          lost: 14,
          goalsFor: 48,
          goalsAgainst: 52,
          goalDifference: -4,
          points: 52,
          form: ['L', 'D', 'W', 'L', 'D'],
        },
      ];

      const fixtures = [
        {
          homeClubUid: 201,
          awayClubUid: 100,
          homeGoals: 2,
          awayGoals: 1,
          dateIso: '2027-04-12',
          played: true,
        },
        {
          homeClubUid: 100,
          awayClubUid: 202,
          homeGoals: 1,
          awayGoals: 1,
          dateIso: '2027-03-08',
          played: true,
        },
        {
          homeClubUid: 203,
          awayClubUid: 100,
          homeGoals: 1,
          awayGoals: 0,
          dateIso: '2027-02-14',
          played: true,
        },
      ];

      render(
        <SeasonRecapAwardsCard
          clubName="FC Tactical"
          saveDate="2027-05-18"
          players={makeFullSquad()}
          matches={makeMatches()}
          leagueStanding={{
            competitionName: 'Premier League',
            position: 2,
            totalTeams: 4,
            played: 38,
            points: 78,
            goalDiff: 36,
            rows,
            fixtures,
          }}
          competitionRules={{
            competitionName: 'Premier League',
            maxSquadSize: 25,
            minHomegrownNation: 8,
            minHomegrownClub: 0,
            maxForeignPlayers: null,
            u21Exempt: true,
            matchdaySubsLimit: 5,
            promotionPlaces: 1,
            playoffPlaces: 2,
            relegationPlaces: 1,
          }}
        />,
      );

      fireEvent.click(screen.getByRole('tab', { name: 'Turning Points' }));
      await screen.findByTestId('season-recap-turning-points-panel');

      const tpEvents = () =>
        captured.filter((entry) => entry.event === 'season_recap_turning_points_interacted');

      const card1 = screen.getByTestId('turning-point-card-1');
      const card2 = screen.getByTestId('turning-point-card-2');
      const resetBtn = screen.getByRole('button', { name: /Reset flips/i }) as HTMLButtonElement;

      // No-op clicks: clicking already-active actual outcome or disabled reset emits nothing
      fireEvent.click(within(card1).getByRole('button', { name: 'Loss' }));
      fireEvent.click(resetBtn);
      assert.equal(tpEvents().length, 0);

      // Flip Match #1 (vs Arsenal, Loss -> Win) moves FC Tactical into Promotion Zone (zone_changed: true)
      fireEvent.click(within(card1).getByRole('button', { name: 'Win' }));
      // Clicking already-selected Win again is a no-op
      fireEvent.click(within(card1).getByRole('button', { name: 'Win' }));

      // Flip Match #2 (vs Chelsea, Draw -> Win) keeps active_flip_count = 2
      fireEvent.click(within(card2).getByRole('button', { name: 'Win' }));

      // Revert Match #1 back to actual outcome (Loss) -> active_flip_count = 1
      fireEvent.click(within(card1).getByRole('button', { name: 'Loss' }));

      // Reset remaining flips -> active_flip_count = 0, zone_changed = false, no match_rank
      fireEvent.click(resetBtn);

      assert.deepEqual(
        tpEvents().map((entry) => entry.properties),
        [
          {
            app_version: '1.0.0',
            action: 'outcome_flipped',
            active_flip_count: 1,
            match_rank: 1,
            zone_changed: true,
          },
          {
            app_version: '1.0.0',
            action: 'outcome_flipped',
            active_flip_count: 2,
            match_rank: 2,
            zone_changed: true,
          },
          {
            app_version: '1.0.0',
            action: 'outcome_reverted',
            active_flip_count: 1,
            match_rank: 1,
            zone_changed: true,
          },
          {
            app_version: '1.0.0',
            action: 'flips_reset',
            active_flip_count: 0,
            zone_changed: false,
          },
        ],
      );

      // Zero club names, opponent names, or scorelines in telemetry payloads
      const serialized = JSON.stringify(tpEvents());
      assert.equal(serialized.includes('FC Tactical'), false);
      assert.equal(serialized.includes('Arsenal'), false);
      assert.equal(serialized.includes('Chelsea'), false);
      assert.equal(serialized.includes('Everton'), false);
      assert.equal(serialized.includes('2-1'), false);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R949: Overview tab renders Match of the Season spotlight card when pinned and omits it cleanly when unpinned', () => {
    const baseMatches = makeMatches();
    const pinnedMatches = baseMatches.map((m, idx) =>
      idx === 0
        ? {
            ...m,
            opponent: 'Arsenal',
            score: '3 - 2',
            venue: 'A' as const,
            competition: 'FA Cup Final',
            date: '16/05/2027',
            xGFor: 2.41,
            xGAgainst: 1.88,
            isMatchOfTheSeason: true,
            managerNote: 'Switched to 4-2-3-1 at 65 minutes and stole the winner in stoppage time.',
          }
        : m,
    );

    const { rerender } = render(
      <SeasonRecapAwardsCard
        clubName="Brighton & Hove Albion"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={pinnedMatches}
      />,
    );

    const spotlight = harness.document.querySelector(
      '[data-purpose="season-recap-match-of-the-season"]',
    ) as HTMLElement | null;
    assert.ok(spotlight, 'Expected Match of the Season spotlight section when pinned');
    assert.ok(within(spotlight).getByText('Match of the Season'));
    assert.ok(within(spotlight).getByText('Pinned from Match Log'));
    assert.ok(within(spotlight).getByText(/3 - 2 vs Arsenal \(A\)/));
    assert.ok(within(spotlight).getByText(/FA Cup Final/));
    assert.ok(within(spotlight).getByText(/2\.41 xG vs 1\.88 xGA/));
    assert.ok(
      within(spotlight).getByText(
        /Switched to 4-2-3-1 at 65 minutes and stole the winner in stoppage time\./,
      ),
    );
    // Statement Result card still renders in the awards grid
    assert.ok(screen.getByText('Statement Result'));

    // Re-render without any pinned match -> spotlight omitted, Statement Result preserved
    rerender(
      <SeasonRecapAwardsCard
        clubName="Brighton & Hove Albion"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={baseMatches}
      />,
    );
    assert.equal(
      harness.document.querySelector('[data-purpose="season-recap-match-of-the-season"]'),
      null,
    );
    assert.ok(screen.getByText('Statement Result'));
  });

  test('R953: scopes headline, finance line, and 4-tile KPI strip to Overview, renders compact inline telemetry on secondary tabs, and unifies the Squad Grades toolbar', () => {
    render(
      <SeasonRecapAwardsCard
        clubName="AFC Richmond"
        saveDate="2027-05-24"
        players={makeFullSquad()}
        matches={makeMatches()}
        loansOut={makeLoansOut()}
        finances={{ balance: 35_000_000, wagePayrollWeekly: 120_000, wageBudgetWeekly: 180_000 }}
      />,
    );

    // Overview tab keeps the full 4-tile KPI strip and omits compact secondary telemetry
    assert.equal(screen.queryByTestId('season-recap-compact-telemetry'), null);
    assert.ok(screen.getByText('Record'));
    assert.ok(screen.getByText('PPG'));
    assert.ok(screen.getByText('Goals'));
    assert.ok(screen.getByText('Clean Sheets'));

    // Secondary tabs (e.g., Squad Grades & Manager Card) replace the 4-tile strip with compact inline telemetry
    fireEvent.click(screen.getByRole('tab', { name: 'Squad Grades (11)' }));
    const compactTelemetry = screen.getByTestId('season-recap-compact-telemetry');
    assert.ok(compactTelemetry);
    assert.match(compactTelemetry.textContent ?? '', /\d+-\d+-\d+/);
    assert.match(compactTelemetry.textContent ?? '', /PPG/);
    assert.match(compactTelemetry.textContent ?? '', /CS/);
    assert.equal(screen.queryByText('Record'), null);
    assert.equal(screen.queryByText('Clean Sheets'), null);

    // Squad Grades merges grade filter, position filter, sort select, player count, and View One by One in one toolbar
    const unifiedToolbar = screen.getByTestId('season-recap-squad-grades-toolbar');
    assert.ok(within(unifiedToolbar).getByRole('group', { name: 'Filter by grade tier' }));
    assert.ok(within(unifiedToolbar).getByRole('group', { name: 'Filter by position group' }));
    assert.ok(within(unifiedToolbar).getByLabelText('Sort squad grades by'));
    assert.ok(within(unifiedToolbar).getByText('11/11'));
    assert.ok(within(unifiedToolbar).getByRole('button', { name: /View One by One/i }));

    // Tightened table cell padding uses py-2 while keeping 44px mobile touch targets on player buttons
    const table = screen.getByRole('table');
    const firstHeaderCell = table.querySelector('thead th');
    assert.ok(firstHeaderCell?.className.includes('py-2'));
    assert.ok(!firstHeaderCell?.className.includes('py-3'));

    // Switching back to Overview restores the 4-tile KPI strip and hides compact telemetry
    fireEvent.click(screen.getByRole('tab', { name: 'Overview & Awards' }));
    assert.equal(screen.queryByTestId('season-recap-compact-telemetry'), null);
    assert.ok(screen.getByText('Clean Sheets'));
  });

  test('R959: injectLazyModuleFault covers ManagerReportCardPanel, SeasonDataGraphicsPanel, SeasonTurningPointsPanel, and SeasonPlayerSpotlightPanel with Reload View recovery', async () => {
    const origError = console.error;
    console.error = () => {};

    const cases: Array<{ key: string; tabName: RegExp; scopeLabel: string }> = [
      {
        key: 'SeasonRecapAwardsCard:ManagerReportCardPanel',
        tabName: /^Manager Card/i,
        scopeLabel: 'Manager Report Card',
      },
      {
        key: 'SeasonRecapAwardsCard:SeasonDataGraphicsPanel',
        tabName: /^Data Graphics$/i,
        scopeLabel: 'Season Data Graphics',
      },
      {
        key: 'SeasonRecapAwardsCard:SeasonTurningPointsPanel',
        tabName: /^Turning Points$/i,
        scopeLabel: 'Turning Points Simulator',
      },
      {
        key: 'SeasonRecapAwardsCard:SeasonPlayerSpotlightPanel',
        tabName: /^Player Spotlight$/i,
        scopeLabel: 'Player Spotlight',
      },
    ];

    try {
      for (const spec of cases) {
        const clearFault = injectLazyModuleFault({
          kind: 'component',
          key: spec.key,
          error: new Error(`Simulated ${spec.key} chunk failure`),
          times: Number.POSITIVE_INFINITY,
        });

        const view = render(
          <SeasonRecapAwardsCard
            clubName="AFC Richmond"
            saveDate="2027-05-24"
            players={makeFullSquad()}
            matches={makeMatches()}
            loansOut={makeLoansOut()}
            tacticFormation="4-3-3 DM Wide"
          />,
        );

        fireEvent.click(screen.getByRole('tab', { name: spec.tabName }));

        const fallbackPattern = new RegExp(
          `${spec.scopeLabel} encountered an unexpected data issue`,
          'i',
        );
        await screen.findByText(fallbackPattern, undefined, { timeout: 5000 });

        clearFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(
          () => {
            assert.equal(
              screen.queryByText(fallbackPattern),
              null,
              `Expected ${spec.key} to recover cleanly after Reload View`,
            );
          },
          { timeout: 5000 },
        );

        view.unmount();
      }
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });
});
