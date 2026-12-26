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
});
