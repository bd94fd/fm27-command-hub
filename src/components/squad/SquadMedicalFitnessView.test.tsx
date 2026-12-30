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
import type { PlayerRecord } from '../../types/fm27';
import type { ActiveSuspensionRecord, UpcomingFixtureRecord } from '../../types/fmSave';
import type { DecodedActiveInjury } from '../../utils/squadMedicalFitness';
import { SquadMedicalFitnessView } from './SquadMedicalFitnessView';

function makePlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string; position: string },
): PlayerRecord {
  return {
    number: 1,
    apps: '15',
    minutes: 1200,
    rating: 7.2,
    goals: 2,
    xG: 1.8,
    xGPer90: 0.14,
    assists: 2,
    xA: 1.6,
    xAPer90: 0.12,
    drbPer90: 1.2,
    prPassesPer90: 4.5,
    hdrPct: 55,
    intPer90: 1.1,
    tckPct: 72,
    personality: 'Resolute',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    condition: 96,
    sharpness: 88,
    expires: '2029',
    nation: 'ENG',
    wagePw: 50_000,
    status: 'Starter',
    squadUnit: 'First Team',
    teamType: 0,
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 15,
      naturalFitness: 14,
      passing: 14,
      decisions: 14,
    },
    ...overrides,
  };
}

const FIXTURES: UpcomingFixtureRecord[] = [
  {
    dateIso: '2027-01-11',
    dateDmy: '11/01/2027',
    competition: 'Premier League',
    opponent: 'Everton',
    venue: 'A',
  },
  {
    dateIso: '2027-01-18',
    dateDmy: '18/01/2027',
    competition: 'Premier League',
    opponent: 'Brighton',
    venue: 'H',
  },
];

describe('SquadMedicalFitnessView', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders all five readiness sections, toggles scope ephemerally without localStorage writes, and wires row clicks to onSelectPlayer', () => {
    const saka = makePlayer({
      id: 'p-saka',
      uid: 101,
      name: 'Bukayo Saka',
      position: 'RW',
      status: 'Injured',
    });
    const rice = makePlayer({
      id: 'p-rice',
      uid: 102,
      name: 'Declan Rice',
      position: 'DM',
      status: 'Starter',
    });
    const tomiyasu = makePlayer({
      id: 'p-tomiyasu',
      uid: 103,
      name: 'Takehiro Tomiyasu',
      position: 'RB',
      status: 'Starter',
      scoutBadges: ['Injury-Prone'],
      attributes: { stamina: 9, naturalFitness: 8 },
    });
    const odegaard = makePlayer({
      id: 'p-odegaard',
      uid: 104,
      name: 'Martin Odegaard',
      position: 'CM',
      status: 'Starter',
      condition: 82,
      sharpness: 90,
    });
    const trossard = makePlayer({
      id: 'p-trossard',
      uid: 105,
      name: 'Leandro Trossard',
      position: 'LW',
      status: 'Rotation',
      condition: 94,
      sharpness: 54,
    });
    const youthReserve = makePlayer({
      id: 'p-u21',
      uid: 106,
      name: 'Myles Lewis-Skelly',
      position: 'LB',
      status: 'Youth',
      squadUnit: 'U21',
      teamType: 10,
      condition: 74,
      sharpness: 50,
    });

    const activeInjuries: DecodedActiveInjury[] = [
      {
        playerUid: 101,
        playerName: 'Bukayo Saka',
        typeName: 'Hamstring Strain',
        date: '05/01/2027',
        expectedReturn: '2027-01-18',
        severity: 'Moderate',
        cause: 'Match',
        kind: 'injury',
      },
    ];
    const activeSuspensions: ActiveSuspensionRecord[] = [
      {
        playerUid: 102,
        playerName: 'Declan Rice',
        matchesRemaining: 1,
        competitionName: 'Premier League',
        scope: 'league',
        reason: 'Yellow Card Accumulation',
      },
    ];

    const selected: PlayerRecord[] = [];
    const beforeStorageCount = window.localStorage.length;

    render(
      <SquadMedicalFitnessView
        players={[saka, rice, tomiyasu, odegaard, trossard, youthReserve]}
        activeInjuries={activeInjuries}
        activeSuspensions={activeSuspensions}
        upcomingFixtures={FIXTURES}
        onSelectPlayer={(player) => selected.push(player)}
      />,
    );

    // Summary line reflects First Team scope by default
    assert.ok(
      screen.getByText('1 Injured · 1 Banned · 1 Load Risk · 1 Low Condition · 1 Low Sharpness'),
    );

    // All 5 section headings present
    assert.ok(screen.getByRole('heading', { name: 'Active Injuries & Return Timeline' }));
    assert.ok(screen.getByRole('heading', { name: 'Active Suspensions' }));
    assert.ok(screen.getByRole('heading', { name: 'Injury-Prone Starters' }));
    assert.ok(screen.getByRole('heading', { name: 'Low Condition (< 90%)' }));
    assert.ok(screen.getByRole('heading', { name: 'Low Match Sharpness (< 70%)' }));

    // Injury return fixture chip & suspension badge
    assert.ok(screen.getByText('vs Brighton (H)'));
    assert.ok(screen.getByText('Banned (1m)'));

    // Youth player hidden in First Team scope
    assert.equal(screen.queryByText('Myles Lewis-Skelly'), null);

    // Switch to Full Pool via ToggleButton
    const fullPoolBtn = screen.getByRole('button', { name: 'Full Pool' });
    assert.equal(fullPoolBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(fullPoolBtn);
    assert.equal(fullPoolBtn.getAttribute('aria-pressed'), 'true');
    assert.ok(
      screen.getByText('1 Injured · 1 Banned · 1 Load Risk · 2 Low Condition · 2 Low Sharpness'),
    );
    assert.ok(screen.getAllByText('Myles Lewis-Skelly').length >= 1);

    // Zero new localStorage keys written
    assert.equal(window.localStorage.length, beforeStorageCount);

    // Clicking player rows across sections invokes onSelectPlayer
    fireEvent.click(screen.getByText('Bukayo Saka').closest('button')!);
    fireEvent.click(screen.getByText('Declan Rice').closest('button')!);
    fireEvent.click(screen.getByText('Takehiro Tomiyasu').closest('button')!);
    fireEvent.click(screen.getByText('Martin Odegaard').closest('button')!);
    fireEvent.click(screen.getByText('Leandro Trossard').closest('button')!);

    assert.deepEqual(
      selected.map((p) => p.id),
      ['p-saka', 'p-rice', 'p-tomiyasu', 'p-odegaard', 'p-trossard'],
    );
  });

  test('renders clean empty states when squad is fully fit and handles missing optional props', () => {
    const healthy = makePlayer({
      id: 'p-healthy',
      uid: 201,
      name: 'William Saliba',
      position: 'CB',
      condition: 98,
      sharpness: 92,
    });

    render(<SquadMedicalFitnessView players={[healthy]} />);

    assert.ok(screen.getByText('No active injuries in this scope.'));
    assert.ok(screen.getByText('No active suspensions in this scope.'));
    assert.ok(screen.getByText('No starters or rotation players flagged for injury load risk.'));
    assert.ok(screen.getByText('No available players below 90% condition.'));
    assert.ok(screen.getByText('No available players below 70% match sharpness.'));
  });

  test('renders major/minor/null injury severities, cup/continental/all-comps suspension scopes, and read-only rows when onSelectPlayer is omitted', () => {
    const p1 = makePlayer({
      id: 'p-1',
      uid: 301,
      name: 'Gabriel Magalhaes',
      position: 'CB',
      status: 'Injured',
    });
    const p2 = makePlayer({
      id: 'p-2',
      uid: 302,
      name: 'Jurrien Timber',
      position: 'RB',
      status: 'Injured',
    });
    const p3 = makePlayer({
      id: 'p-3',
      uid: 303,
      name: 'Kai Havertz',
      position: 'ST',
      status: 'Injured',
    });
    const p4 = makePlayer({
      id: 'p-4',
      uid: 304,
      name: 'Ben White',
      position: 'RB',
      status: 'Starter',
    });
    const p5 = makePlayer({
      id: 'p-5',
      uid: 305,
      name: 'David Raya',
      position: 'GK',
      status: 'Starter',
    });
    const p6 = makePlayer({
      id: 'p-6',
      uid: 306,
      name: 'Mikel Merino',
      position: 'CM',
      status: 'Starter',
    });

    const injuries: DecodedActiveInjury[] = [
      {
        playerUid: 301,
        playerName: 'Gabriel Magalhaes',
        typeName: 'ACL Tear',
        date: '01/01/2027',
        expectedReturn: '2027-02-15',
        severity: 'Major',
        cause: 'Training',
        kind: 'injury',
      },
      {
        playerUid: 302,
        playerName: 'Jurrien Timber',
        typeName: 'Dead Leg',
        date: '08/01/2027',
        expectedReturn: null,
        severity: 'Minor',
        cause: null,
        kind: 'injury',
      },
      {
        playerUid: 303,
        playerName: 'Kai Havertz',
        typeName: 'Knock',
        date: '09/01/2027',
        expectedReturn: null,
        severity: null,
        cause: null,
        kind: 'injury',
      },
    ];

    const suspensions: ActiveSuspensionRecord[] = [
      {
        playerUid: 304,
        playerName: 'Ben White',
        matchesRemaining: 2,
        competitionName: 'FA Cup',
        scope: 'cup',
        reason: 'Straight Red Card',
      },
      {
        playerUid: 305,
        playerName: 'David Raya',
        matchesRemaining: 3,
        competitionName: 'Champions League',
        scope: 'continental',
        reason: '',
      },
      {
        playerUid: 306,
        playerName: 'Mikel Merino',
        matchesRemaining: 4,
        competitionName: 'All Competitions',
        scope: 'all',
        reason: '',
      },
    ];

    render(
      <SquadMedicalFitnessView
        players={[p1, p2, p3, p4, p5, p6]}
        activeInjuries={injuries}
        activeSuspensions={suspensions}
        upcomingFixtures={FIXTURES}
      />,
    );

    assert.ok(screen.getByText('Major'));
    assert.ok(screen.getByText('Minor'));
    assert.ok(screen.getByText('Cup'));
    assert.ok(screen.getByText('Continental'));
    assert.ok(screen.getByText('All Comps'));
    assert.ok(screen.getByText('2 matches remaining'));
    assert.ok(screen.getByText('3 matches remaining'));
    // Rows render as read-only divs when onSelectPlayer is omitted
    assert.equal(screen.getByText('Gabriel Magalhaes').closest('button'), null);
    assert.equal(screen.getByText('Ben White').closest('button'), null);
  });
});
