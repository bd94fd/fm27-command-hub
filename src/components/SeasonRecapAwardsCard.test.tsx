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
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { DecodedLoanedOutPlayer } from '../types/fmSave';
import { SeasonRecapAwardsCard } from './SeasonRecapAwardsCard';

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
    assert.equal(tabs.length, 4);
    assert.equal(tabs[0].textContent, 'Overview & Awards');
    assert.equal(tabs[1].textContent, 'Best XI Lab (7)');
    assert.equal(tabs[2].textContent, 'Squad Grades (11)');
    assert.equal(tabs[3].textContent, 'Loaned Out (1)');
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true');

    // Keyboard navigation via ArrowRight -> Best XI Lab
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true');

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
    fireEvent.click(tabs[2]);
    assert.equal(tabs[2].getAttribute('aria-selected'), 'true');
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
    assert.equal(tabs[3].getAttribute('aria-selected'), 'true');
    assert.ok(screen.getByText('Moe Bumbercatch'));
    assert.ok(screen.getByText('Watford'));
    assert.ok(screen.getByText('Ends 30/06/2027'));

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
});
