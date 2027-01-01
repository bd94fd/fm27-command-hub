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
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import type { SeasonDataGraphics } from '../utils/seasonDataGraphics';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { SeasonDataGraphicsPanel } from './SeasonDataGraphicsPanel';

function makeEmptyGraphics(): SeasonDataGraphics {
  return {
    clubName: 'KVV Zelzate',
    competitiveCount: 0,
    goalMargins: [],
    maxAbsMargin: 0,
    monthlyPoints: [],
    rollingPpg: [],
    rollingWindowSize: 6,
    rollingPeakPpg: null,
    rollingLowPpg: null,
    leagueAvgPpg: null,
    leagueLeaderPpg: null,
    leagueLeaderName: null,
    attackDefenceScatter: [],
    medianGoalsFor: null,
    medianGoalsAgainst: null,
  };
}

function makeOverlappingScatterGraphics(): SeasonDataGraphics {
  return {
    ...makeEmptyGraphics(),
    attackDefenceScatter: [
      {
        id: 'club-managed',
        clubName: 'KVV Zelzate',
        clubUid: 1,
        position: 1,
        played: 20,
        goalsFor: 40,
        goalsAgainst: 18,
        points: 45,
        isManagedClub: true,
      },
      {
        id: 'club-overlap',
        clubName: 'RWDM',
        clubUid: 2,
        position: 2,
        played: 20,
        goalsFor: 40,
        goalsAgainst: 18,
        points: 43,
        isManagedClub: false,
      },
      {
        id: 'club-rival-b',
        clubName: 'Deinze',
        clubUid: 3,
        position: 3,
        played: 20,
        goalsFor: 32,
        goalsAgainst: 25,
        points: 35,
        isManagedClub: false,
      },
    ],
    medianGoalsFor: 40,
    medianGoalsAgainst: 18,
  };
}

describe('SeasonDataGraphicsPanel (R834)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders Fast Sync pending states without 0 logged so far while keeping Full Sync zero-match copy unchanged', () => {
    const { rerender } = render(
      <SeasonDataGraphicsPanel graphics={makeEmptyGraphics()} statsPending={true} />,
    );

    assert.equal(screen.queryByText(/0 logged so far/i), null);
    assert.equal(screen.queryByText(/No competitive match scores recorded/i), null);
    assert.ok(screen.getByText(/Match-by-match goal margins await a Full Sync\./i));
    assert.ok(screen.getByText(/Monthly points totals await a Full Sync\./i));
    assert.ok(screen.getByText(/6-match rolling PPG awaits match records from a Full Sync\./i));

    // Full Sync zero-match preseason copy stays unchanged
    rerender(<SeasonDataGraphicsPanel graphics={makeEmptyGraphics()} statsPending={false} />);
    assert.ok(
      screen.getByText(/No competitive match scores recorded for the active season yet\./i),
    );
    assert.ok(screen.getByText(/0 logged so far/i));
  });

  test('renders GA (fewer ↑) label, compact legend, draws managed club last on top of overlapping rivals, and preserves index mapping', () => {
    render(<SeasonDataGraphicsPanel graphics={makeOverlappingScatterGraphics()} />);

    const scatterSvg = screen.getByRole('img', { name: /league attack versus defence scatter/i });
    const texts = Array.from(scatterSvg.querySelectorAll('text')).map((el) =>
      el instanceof Element ? (el.textContent ?? '') : '',
    );
    assert.ok(
      texts.includes('GA (fewer ↑)'),
      `Expected GA (fewer ↑) label, got: ${texts.join(', ')}`,
    );

    const legend = screen.getByTestId('attack-defence-scatter-legend');
    assert.ok(within(legend).getByText('Managed club'));
    assert.ok(within(legend).getByText('Active selection'));
    assert.ok(within(legend).getByText('Rival club'));
    assert.ok(within(legend).getByText('Median lines'));

    // Managed club is at index 0 in the array but MUST render last in SVG DOM so it stays visible above RWDM
    const circles = Array.from(scatterSvg.querySelectorAll('circle')).filter(
      (node): node is Element => node instanceof Element,
    );
    assert.equal(circles.length, 3);
    assert.equal(circles[circles.length - 1].getAttribute('data-club-id'), 'club-managed');
    assert.equal(circles[circles.length - 1].getAttribute('data-managed-club'), 'true');

    // Clicking the Deinze circle (DOM index 1, original array index 2) selects Deinze in status banner and stepper
    const deinzeCircle = circles.find((c) => c.getAttribute('data-club-id') === 'club-rival-b');
    assert.ok(deinzeCircle);
    fireEvent.click(deinzeCircle);
    assert.ok(screen.getByText('#3 Deinze'));
    const stepper = screen.getByRole('group', {
      name: 'Step through league attack and defence clubs',
    });
    assert.ok(within(stepper).getByText('Club 3 of 3'));

    // Hovering the RWDM circle (original array index 1) selects RWDM
    const rwdmCircle = circles.find((c) => c.getAttribute('data-club-id') === 'club-overlap');
    assert.ok(rwdmCircle);
    fireEvent.mouseEnter(rwdmCircle);
    assert.ok(screen.getByText('#2 RWDM'));
    assert.ok(within(stepper).getByText('Club 2 of 3'));

    // Clicking the managed club circle (DOM last, original array index 0) selects KVV Zelzate
    fireEvent.click(circles[circles.length - 1]);
    assert.ok(screen.getByText('#1 KVV Zelzate (You)'));
    assert.ok(within(stepper).getByText('Club 1 of 3'));
  });

  test('R839: thins monthly X-axis labels on narrow mobile widths while keeping 1-6 month and wide layouts intact', () => {
    const months = [
      { monthKey: '2026-08', label: "Aug '26" },
      { monthKey: '2026-09', label: "Sep '26" },
      { monthKey: '2026-10', label: "Oct '26" },
      { monthKey: '2026-11', label: "Nov '26" },
      { monthKey: '2026-12', label: "Dec '26" },
      { monthKey: '2027-01', label: "Jan '27" },
      { monthKey: '2027-02', label: "Feb '27" },
      { monthKey: '2027-03', label: "Mar '27" },
      { monthKey: '2027-04', label: "Apr '27" },
      { monthKey: '2027-05', label: "May '27" },
      { monthKey: '2027-06', label: "Jun '27" },
      { monthKey: '2027-07', label: "Jul '27" },
    ].map((m, idx) => ({
      ...m,
      played: 4,
      wins: 2,
      draws: 1,
      losses: 1,
      points: 6 + (idx % 5),
      goalsFor: 7,
      goalsAgainst: 4,
      ppg: 1.75,
    }));

    const makeGraphics = (count: number): SeasonDataGraphics => ({
      ...makeEmptyGraphics(),
      monthlyPoints: months.slice(0, count),
    });

    const getMonthTickTexts = () => {
      const svg = screen.getByRole('img', { name: /monthly points bars across/i });
      return Array.from(svg.querySelectorAll('text'))
        .filter((el): el is Element => el instanceof Element && el.getAttribute('y') === '184')
        .map((el) => el.textContent ?? '');
    };

    // Desktop fallback width (460px): all 12 months render without thinning
    const { rerender, unmount } = render(<SeasonDataGraphicsPanel graphics={makeGraphics(12)} />);
    assert.deepEqual(getMonthTickTexts(), [
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
    ]);
    unmount();

    // Narrow 320px-class width (240px chart container)
    const proto = harness.window.HTMLElement.prototype;
    const origGetRect = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function mockNarrowRect() {
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        bottom: 190,
        right: 240,
        width: 240,
        height: 190,
        toJSON() {
          return this;
        },
      } as DOMRect;
    };

    try {
      // 6 months at narrow width: keeps every tick (labelStride === 1)
      const narrow = render(<SeasonDataGraphicsPanel graphics={makeGraphics(6)} />);
      assert.deepEqual(getMonthTickTexts(), ['Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan']);

      // 10 months at narrow width (step = 19.4px -> stride = 2): skips colliding final label
      narrow.rerender(<SeasonDataGraphicsPanel graphics={makeGraphics(10)} />);
      assert.deepEqual(getMonthTickTexts(), ['Aug', 'Oct', 'Dec', 'Feb', 'Apr']);

      // 12 months at narrow width (step = 16.17px -> stride = 3): includes final bar label because 2 * 16.17 >= 32
      narrow.rerender(<SeasonDataGraphicsPanel graphics={makeGraphics(12)} />);
      assert.deepEqual(getMonthTickTexts(), ['Aug', 'Nov', 'Feb', 'May', 'Jul']);
    } finally {
      proto.getBoundingClientRect = origGetRect;
    }

    // Keep rerender referenced cleanly
    void rerender;
  });

  test('R846: renders months, matches, and clubs count pills with consistent neutral tone', () => {
    const graphics: SeasonDataGraphics = {
      ...makeEmptyGraphics(),
      goalMargins: [
        {
          id: 'match-1',
          matchNumber: 1,
          date: '2026-08-15',
          opponent: 'Gent',
          competition: 'League',
          venue: 'H',
          goalsFor: 2,
          goalsAgainst: 1,
          margin: 1,
          points: 3,
          result: 'W',
          score: '2-1',
        },
      ],
      monthlyPoints: [
        {
          monthKey: '2026-08',
          label: "Aug '26",
          played: 1,
          wins: 1,
          draws: 0,
          losses: 0,
          points: 3,
          goalsFor: 2,
          goalsAgainst: 1,
          ppg: 3,
        },
      ],
      attackDefenceScatter: [
        {
          id: 'club-managed',
          clubUid: 1001,
          clubName: 'KVV Zelzate',
          isManagedClub: true,
          position: 1,
          played: 1,
          points: 3,
          goalsFor: 2,
          goalsAgainst: 1,
        },
      ],
    };

    render(<SeasonDataGraphicsPanel graphics={graphics} />);

    const matchesPill = screen.getByText('1 matches');
    const monthsPill = screen.getByText('1 months');
    const clubsPill = screen.getByText('1 clubs');

    for (const pill of [matchesPill, monthsPill, clubsPill]) {
      assert.match(pill.className, /\bbg-slate-/);
      assert.doesNotMatch(pill.className, /\bbg-sky-/);
    }
  });

  test('R859: omits non-finite PPG benchmark lines, badges, and legend labels without rendering NaN', () => {
    const graphics: SeasonDataGraphics = {
      ...makeEmptyGraphics(),
      competitiveCount: 6,
      rollingPpg: [
        {
          id: 'm6',
          matchNumber: 6,
          date: '15/09/2026',
          opponent: 'Rival FC',
          score: '2-1',
          windowPoints: 12,
          rollingPpg: 2.0,
        },
      ],
      rollingPeakPpg: Number.NaN,
      rollingLowPpg: Number.NaN,
      leagueAvgPpg: Number.NaN,
      leagueLeaderPpg: Number.NaN,
    };

    const { container } = render(<SeasonDataGraphicsPanel graphics={graphics} />);
    const html = container.innerHTML;
    assert.doesNotMatch(html, /\bNaN\b/);
    assert.ok(screen.queryByText(/League Avg/i) === null);
    assert.ok(screen.queryByText(/Leader \(/i) === null);
    assert.ok(screen.queryByText(/Peak .* PPG/i) === null);
  });

  test('R981: emits season_recap_chart_interacted on SVG clicks and steppers across all 4 charts, never on hover', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_season_graphics_test' },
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
      const graphics: SeasonDataGraphics = {
        ...makeOverlappingScatterGraphics(),
        competitiveCount: 3,
        maxAbsMargin: 3,
        goalMargins: [
          {
            id: 'gm-1',
            matchNumber: 1,
            date: '01/08/2026',
            opponent: 'Club A',
            competition: 'Belgian First National',
            venue: 'H',
            score: '2-0',
            goalsFor: 2,
            goalsAgainst: 0,
            margin: 2,
            result: 'W',
            points: 3,
          },
          {
            id: 'gm-2',
            matchNumber: 2,
            date: '08/08/2026',
            opponent: 'Club B',
            competition: 'Belgian First National',
            venue: 'A',
            score: '1-2',
            goalsFor: 1,
            goalsAgainst: 2,
            margin: -1,
            result: 'L',
            points: 0,
          },
        ],
        monthlyPoints: [
          {
            monthKey: '2026-08',
            label: 'Aug 26',
            played: 3,
            wins: 2,
            draws: 1,
            losses: 0,
            points: 7,
            ppg: 2.33,
            goalsFor: 6,
            goalsAgainst: 2,
          },
          {
            monthKey: '2026-09',
            label: 'Sep 26',
            played: 3,
            wins: 1,
            draws: 1,
            losses: 1,
            points: 4,
            ppg: 1.33,
            goalsFor: 3,
            goalsAgainst: 3,
          },
        ],
        rollingPpg: [
          {
            id: 'r1',
            matchNumber: 6,
            date: '15/09/2026',
            opponent: 'Club C',
            score: '2-1',
            windowPoints: 12,
            rollingPpg: 2.0,
          },
          {
            id: 'r2',
            matchNumber: 7,
            date: '22/09/2026',
            opponent: 'Club D',
            score: '3-0',
            windowPoints: 15,
            rollingPpg: 2.5,
          },
        ],
      };

      const { container } = render(<SeasonDataGraphicsPanel graphics={graphics} />);
      const svgs = Array.from(container.querySelectorAll('svg[role="img"]'));
      assert.equal(svgs.length, 4, 'Expected 4 season graphics SVGs');

      const expectedCharts = [
        'goal_margins',
        'monthly_points',
        'rolling_ppg',
        'attack_defence_scatter',
      ] as const;

      for (let i = 0; i < svgs.length; i++) {
        const clickable = svgs[i].querySelector('.cursor-pointer');
        assert.ok(clickable, `Expected clickable SVG target in chart ${expectedCharts[i]}`);
        const countBefore = captured.length;

        // Hover must remain silent
        fireEvent.mouseEnter(clickable);
        assert.equal(captured.length, countBefore);

        // Clicking even after hover set activeIndex must still emit select
        fireEvent.click(clickable);
        assert.equal(captured.length, countBefore + 1);
        assert.equal(captured[countBefore].event, 'season_recap_chart_interacted');
        assert.equal(captured[countBefore].properties?.chart_kind, expectedCharts[i]);
        assert.equal(captured[countBefore].properties?.action, 'select');
        assert.equal(captured[countBefore].properties?.input_method, 'chart_click');
      }

      // Clicking a ChartPointInspector stepper emits step/stepper
      const nextMatchBtn = screen.getByRole('button', { name: /Next match/i });
      fireEvent.click(nextMatchBtn);
      const last = captured[captured.length - 1];
      assert.equal(last.event, 'season_recap_chart_interacted');
      assert.equal(last.properties?.chart_kind, 'goal_margins');
      assert.equal(last.properties?.action, 'step');
      assert.equal(last.properties?.input_method, 'stepper');
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
