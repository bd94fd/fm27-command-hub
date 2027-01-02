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
import { makeComponentHydratedSave, makeComponentPlayer } from '../test/componentFixtures';
import type { DecodedFmSaveMatch, DecodedFmSavePlayer } from '../utils/fmSaveHydrator';
import type { RecruitmentTarget } from '../types/fmSave';
import { PLAYER_COPY } from '../utils/playerCopyCatalog';
import { LiveFmSaveProofCard } from './LiveFmSaveProofCard';

function makeDecodedPlayer(overrides: Partial<DecodedFmSavePlayer> = {}): DecodedFmSavePlayer {
  return {
    uid: 1001,
    name: 'Sam Peeters',
    position: 'ST (C)',
    age: 22,
    condition: 96,
    sharpness: 92,
    wagePw: 1200,
    expires: '30/06/2028',
    onLoan: false,
    teamSlot: 0,
    apps: '14',
    minutes: 1180,
    rating: 7.45,
    goals: 9,
    xG: 7.4,
    xGPer90: 0.56,
    assists: 4,
    xA: 3.1,
    xAPer90: 0.24,
    drbPer90: 2.1,
    prPassesPer90: 2.6,
    hdrPct: 52,
    intPer90: 0.5,
    tckPct: 58,
    distanceKm: 10.4,
    yellowCards: 2,
    redCards: 0,
    attributes: null,
    suspensionsCount: 0,
    ...overrides,
  };
}

function makeDecodedMatch(overrides: Partial<DecodedFmSaveMatch> = {}): DecodedFmSaveMatch {
  return {
    dateIso: '2027-03-14',
    dateDmy: '14/03/2027',
    opponent: 'RWDM',
    venue: 'H',
    competition: 'Challenger Pro League',
    score: '2-1',
    result: 'W',
    xGFor: 2.1,
    xGAgainst: 0.7,
    possession: 56,
    passCompletion: 84,
    shotsFor: '15 (7)',
    shotsAgainst: '6 (2)',
    cccFor: 3,
    cccAgainst: 1,
    distanceKm: 112.4,
    ...overrides,
  };
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9001,
    name: 'Target Striker',
    age: 20,
    nationality: 'Belgium',
    primaryPosition: 'ST (C)',
    currentClub: 'RFC Liege',
    isFreeAgent: false,
    contractExpiryMonths: 12,
    demandedWageEur: 1400,
    attributes: {},
    ...overrides,
  };
}

describe('LiveFmSaveProofCard interactive disclosures and status branches', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when decodedPayload is absent', async () => {
    const hydrated = makeComponentHydratedSave({ decodedPayload: undefined });
    const { container } = render(<LiveFmSaveProofCard hydrated={hydrated} />);
    assert.equal(container.innerHTML, '');
    await harness.flushMicrotasks(5);
  });

  test('toggles Technical Details (showRawInspector) and Save Reader Info (showReaderNotes)', async () => {
    const base = makeComponentHydratedSave();
    const scoutedTargets = [makeTarget()];
    const hydrated = makeComponentHydratedSave({
      recruitmentTargets: scoutedTargets,
      extractionWarnings: ['Some youth wages were estimated', 'Match xG fallback applied'],
      stepTimingsMs: {
        stage_1_squad: 420,
        stage_4_player_stats: 6100,
        totalDecodeMs: 7400,
      },
      financialRunway: {
        status: 'Healthy',
        runwayMonths: 999,
        currentBalance: 2_400_000,
        monthlyBurnRate: -45_000,
      },
      decodedPayload: {
        ...base.decodedPayload!,
        meta: {
          ...base.decodedPayload!.meta,
          fileSizeMb: 42.5,
          mountMode: 'pyodide',
        },
        players: [
          makeDecodedPlayer({ uid: 1001, name: 'Sam Peeters', teamSlot: 0 }),
          makeDecodedPlayer({
            uid: 1002,
            name: 'Youth Prospect',
            position: 'M (C)',
            age: 17,
            wagePw: 100,
            minutes: 0,
            goals: 0,
            xG: 0,
            assists: 0,
            rating: 0,
            teamSlot: 1,
          }),
        ],
        playedMatches: [
          makeDecodedMatch({ dateDmy: '14/03/2027', opponent: 'RWDM', venue: 'H', result: 'W' }),
          makeDecodedMatch({
            dateIso: '2027-03-07',
            dateDmy: '07/03/2027',
            opponent: 'Deinze',
            venue: 'A',
            score: '1-1',
            result: 'D',
            xGFor: null,
            xGAgainst: null,
          }),
          makeDecodedMatch({
            dateIso: '2027-03-01',
            dateDmy: '01/03/2027',
            opponent: 'Lierse',
            venue: 'A',
            score: '0-2',
            result: 'L',
            xGFor: null,
            xGAgainst: null,
          }),
        ],
        leagueStanding: {
          competitionName: 'Challenger Pro League',
          position: 7,
          totalTeams: 16,
          played: 22,
          won: 10,
          drawn: 4,
          lost: 8,
          goalsFor: 31,
          goalsAgainst: 33,
          points: 34,
          goalDiff: -2,
          nextOpponentStanding: null,
          top5: [
            { pos: 1, club: 'Beveren', played: 22, pts: 52, gd: 24 },
            { pos: 2, club: 'RWDM', played: 22, pts: 48, gd: 18 },
            { pos: 3, club: 'Lommel SK', played: 22, pts: 44, gd: 12 },
            { pos: 4, club: 'Patro Eisden', played: 22, pts: 41, gd: 7 },
            { pos: 5, club: 'Deinze', played: 22, pts: 39, gd: -1 },
          ],
          homeSplit: {
            played: 11,
            won: 6,
            drawn: 3,
            lost: 2,
            goalsFor: 19,
            goalsAgainst: 10,
            points: 21,
          },
          awaySplit: {
            played: 11,
            won: 4,
            drawn: 1,
            lost: 6,
            goalsFor: 12,
            goalsAgainst: 19,
            points: 13,
          },
        },
        staff: [
          {
            uid: 5001,
            name: 'Pieter Van Dam',
            role: 'Assistant Manager',
            age: 42,
            nation: 'Belgium',
            wagePw: 600,
          },
        ],
        recruitmentTargets: scoutedTargets,
        facilities: {
          trainingFacilities: 14,
          youthFacilities: 12,
        },
        training: {
          activeScheduleName: 'High Intensity Pressing',
          coachAssignments: [{ category: 'Attacking', coachName: 'Pieter Van Dam', stars: 4 }],
        },
      },
    });

    render(<LiveFmSaveProofCard hydrated={hydrated} />);

    // Verify metadata and runway (Positive)
    assert.ok(screen.getByText(/42\.5 MB/));
    assert.ok(screen.getByText(/Runway: Healthy/));
    assert.ok(screen.getByText(/\(Positive\)/));
    assert.ok(screen.getByText(/1 First Team \+ 1 Youth/));
    assert.ok(screen.getByText(/1 staff/));
    assert.ok(screen.getByText(/1 scouted targets/));
    assert.ok(screen.getByText(/7\. KVV Zelzate/));
    assert.ok(screen.getByText(/420ms/));
    assert.ok(screen.getByText(/6\.1s/));

    // Toggle showRawInspector
    const techBtn = screen.getByRole('button', {
      name: PLAYER_COPY.saveProof.technicalDetailsLabel,
    });
    assert.equal(techBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByText(/Decoded save data \(loaded locally in your browser\):/), null);

    fireEvent.click(techBtn);
    assert.equal(techBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText(/Decoded save data \(loaded locally in your browser\):/));
    assert.ok(screen.getByText(/Decoder: 0\.18\.0 · pyodide/));

    fireEvent.click(techBtn);
    assert.equal(techBtn.getAttribute('aria-expanded'), 'false');

    // Toggle showReaderNotes
    const notesBtn = screen.getByRole('button', { name: /Save Reader Info \(2\)/ });
    assert.equal(notesBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByText('Some youth wages were estimated'), null);

    fireEvent.click(notesBtn);
    assert.equal(notesBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText('Some youth wages were estimated'));
    assert.ok(screen.getByText('Match xG fallback applied'));

    fireEvent.click(notesBtn);
    assert.equal(notesBtn.getAttribute('aria-expanded'), 'false');
    await harness.flushMicrotasks(5);
  });

  test('renders pre-season snapshot and empty-section branches cleanly', async () => {
    const base = makeComponentHydratedSave();
    const hydrated = makeComponentHydratedSave({
      fastSync: false,
      updatedSquad: [],
      financialRunway: null,
      decodedPayload: {
        ...base.decodedPayload!,
        players: [],
        playedMatches: [],
        upcomingFixtures: [],
        leagueStanding: null,
        staff: [],
        finances: {
          month: '2026-07',
          balance: 1_500_000,
          transferBudgetRemaining: 250_000,
          wageBudgetWeekly: 20_000,
          wagePayrollWeekly: 15_000,
        },
      },
    });

    render(<LiveFmSaveProofCard hydrated={hydrated} />);

    assert.ok(screen.getByText('Pre-season (0 GP)'));
    assert.ok(screen.getByText('0 GP'));
    assert.ok(screen.getByText('OK'));
    assert.ok(screen.getByText('No league table found in this save.'));
    assert.ok(screen.getByText('No completed fixtures decoded.'));
    assert.ok(screen.getByText('No upcoming fixtures decoded.'));
    assert.ok(screen.getByText('No squad players found for this club.'));
    await harness.flushMicrotasks(5);
  });

  test('renders fast-sync, removed-player diff (>6 departed), and Critical/Warning runway states', async () => {
    const base = makeComponentHydratedSave();
    const removedPlayers = Array.from({ length: 7 }, (_, i) =>
      makeComponentPlayer({
        id: `rem-${i + 1}`,
        uid: 8000 + i,
        name: `Departed Player ${i + 1}`,
        minutes: 0,
      }),
    );

    const fastSyncHydrated = makeComponentHydratedSave({
      fastSync: true,
      updatedSquad: [makeComponentPlayer({ minutes: 0, rating: 0 })],
      removedPlayers,
      stepTimingsMs: { stage_1_squad: 350 },
      financialRunway: {
        status: 'Critical',
        runwayMonths: 3,
        currentBalance: 360_000,
        monthlyBurnRate: 120_000,
      },
      decodedPayload: {
        ...base.decodedPayload!,
        playedMatches: [],
        leagueStanding: {
          competitionName: 'Challenger Pro League',
          position: 2,
          totalTeams: 16,
          played: 10,
          won: 7,
          drawn: 1,
          lost: 2,
          goalsFor: 20,
          goalsAgainst: 11,
          points: 22,
          goalDiff: 9,
          nextOpponentStanding: null,
          top5: [{ pos: 2, club: 'KVV Zelzate', played: 10, pts: 22, gd: 9 }],
        },
      },
    });

    const { rerender } = render(<LiveFmSaveProofCard hydrated={fastSyncHydrated} />);

    assert.ok(screen.getByText('Skipped (Fast Sync)'));
    assert.ok(screen.getByText(/Load timings \(Fast Sync\):/));
    assert.ok(screen.getByText(/Squad Sync Diff:/));
    assert.ok(screen.getByText(/7 departed players removed/));
    assert.ok(screen.getByText(/Departed Player 1/));
    assert.ok(screen.getByText(/\+1 more/));
    assert.ok(screen.getByText(/Runway: Critical/));
    assert.ok(screen.getByText(/\(3m\)/));

    // Switch to Warning runway and single removed player
    rerender(
      <LiveFmSaveProofCard
        hydrated={{
          ...fastSyncHydrated,
          removedPlayers: [removedPlayers[0]],
          financialRunway: {
            status: 'Warning',
            runwayMonths: 8,
            currentBalance: 320_000,
            monthlyBurnRate: 40_000,
          },
        }}
      />,
    );

    assert.ok(screen.getByText(/1 departed player removed/));
    assert.ok(screen.getByText(/Runway: Warning/));
    assert.ok(screen.getByText(/\(8m\)/));
    await harness.flushMicrotasks(5);
  });

  test('R988: renders cleanly without crashing when updatedSquad or decodedPayload arrays are malformed non-arrays', async () => {
    const base = makeComponentHydratedSave();
    const malformedHydrated = {
      ...base,
      updatedSquad: null,
      decodedPayload: {
        ...base.decodedPayload!,
        players: 'corrupt',
        playedMatches: { bad: true },
        upcomingFixtures: undefined,
        leagueStanding: null,
      },
    } as unknown as Parameters<typeof LiveFmSaveProofCard>[0]['hydrated'];

    render(<LiveFmSaveProofCard hydrated={malformedHydrated} />);

    assert.ok(screen.getByText('No completed fixtures decoded.'));
    assert.ok(screen.getByText('No upcoming fixtures decoded.'));
    assert.ok(screen.getByText('No squad players found for this club.'));

    const techBtn = screen.getByRole('button', {
      name: PLAYER_COPY.saveProof.technicalDetailsLabel,
    });
    fireEvent.click(techBtn);
    assert.equal(techBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText(/Decoded save data \(loaded locally in your browser\):/));
    await harness.flushMicrotasks(5);
  });
});
