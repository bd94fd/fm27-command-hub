import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBinaryDiffSnapshot,
  buildCompactDivisionClubs,
  buildSaveHistoryPointDraft,
  countPromisesAtRisk,
  parseLeaguePosition,
} from './saveHistoryPoint.ts';
import type { ClubGovernanceState } from '../types/fmSave';
import type { DecodedFmSavePayload, HydratedSaveState } from './fmSaveHydrator';

const governance = (statuses: string[], seasonStatsAvailable = true) =>
  ({
    seasonStatsAvailable,
    playerPromiseAudits: statuses.map((status) => ({ status })),
  }) as unknown as ClubGovernanceState;

test('a league position is read from the label when the save has no table', () => {
  assert.equal(parseLeaguePosition('#3 · 12 GP'), 3);
  assert.equal(parseLeaguePosition('3'), 3);
  assert.equal(parseLeaguePosition('--'), null);
  assert.equal(parseLeaguePosition(''), null);
  assert.equal(parseLeaguePosition(null), null);
  assert.equal(parseLeaguePosition('#0'), null);
});

test('promises at risk count breaches and at-risk promises only, returning null when Fast Sync omits season stats', () => {
  assert.equal(countPromisesAtRisk(governance(['breached', 'at_risk', 'on_track'])), 2);
  assert.equal(countPromisesAtRisk(governance(['on_track'])), 0);
  assert.equal(countPromisesAtRisk(governance(['unverified'], false)), null);
  assert.equal(countPromisesAtRisk(governance(['breached'], false)), null);
  assert.equal(countPromisesAtRisk(null), null);
  assert.equal(countPromisesAtRisk(undefined), null);
});

test('a save with no tactics and no binary forensics carries no binary diff', () => {
  const hydrated = { saveDateLabel: '11/08/2027' } as HydratedSaveState;
  assert.equal(
    buildBinaryDiffSnapshot(hydrated, { meta: {}, tactics: [] } as unknown as DecodedFmSavePayload),
    null,
  );
});

test('a binary diff names the save and the in-game date', () => {
  const hydrated = { saveDateLabel: '11/08/2027' } as HydratedSaveState;
  const decoded = {
    meta: { fileName: 'auto_save_v03_.fm', clubName: 'KVV Zelzate' },
    tactics: [{ name: '433 Counter' }],
  } as unknown as DecodedFmSavePayload;
  const diff = buildBinaryDiffSnapshot(hydrated, decoded);
  assert.equal(diff?.label, '11/08/2027 · auto_save_v03_.fm');
  assert.equal(diff?.inGameDate, '11/08/2027');
  assert.equal(diff?.tactics.length, 1);
});

test('the history point prefers the decoded table over the printed label', () => {
  const hydrated = {
    saveDateLabel: '11/08/2027',
    leagueStandingLabel: '#9 · 12 GP',
    updatedSquad: [{ name: 'Keeper' }],
    updatedMatches: [],
    balanceLabel: '-£631K',
    canonicalBalanceNum: -631000,
    activeSuspensions: [],
    lastMatchTactic: null,
    financialRunway: null,
    governance: null,
  } as unknown as HydratedSaveState;
  const decoded = {
    meta: { clubName: 'KVV Zelzate' },
    leagueStanding: { position: 3, played: 12, points: 20 },
    finances: { balance: -600000, wagePayrollWeekly: 10604 },
    activeInjuries: [{ id: 'i1' }],
  } as unknown as DecodedFmSavePayload;

  const draft = buildSaveHistoryPointDraft(hydrated, decoded);
  assert.equal(draft.clubName, 'KVV Zelzate');
  assert.equal(draft.leaguePosition, 3);
  assert.equal(draft.played, 12);
  assert.equal(draft.points, 20);
  assert.equal(draft.balanceNum, -631000);
  assert.equal(draft.wagePayrollWeekly, 10604);
  assert.equal(draft.activeInjuriesCount, 1);
  assert.equal(draft.activeSuspensionsCount, 0);
  assert.equal(draft.promisesAtRiskCount, null);
});

test('the label position is the fallback when the save has no table', () => {
  const hydrated = {
    saveDateLabel: '11/08/2027',
    leagueStandingLabel: '#9 · 12 GP',
    updatedSquad: [],
    updatedMatches: [],
    activeSuspensions: [],
  } as unknown as HydratedSaveState;
  const decoded = { meta: {} } as unknown as DecodedFmSavePayload;
  assert.equal(buildSaveHistoryPointDraft(hydrated, decoded).leaguePosition, 9);
});

test('R764: buildSaveHistoryPointDraft persists transferBudgetRemaining when decoded', () => {
  const hydrated = {
    saveDateLabel: '15/08/2027',
    updatedSquad: [],
    updatedMatches: [],
    activeSuspensions: [],
  } as unknown as HydratedSaveState;
  const decoded = {
    meta: { clubName: 'Arsenal', gameDateDmy: '15/08/2027' },
    finances: {
      balance: 25_000_000,
      wagePayrollWeekly: 1_200_000,
      transferBudgetRemaining: 14_500_000,
    },
  } as unknown as DecodedFmSavePayload;

  const draft = buildSaveHistoryPointDraft(hydrated, decoded);
  assert.equal(draft.transferBudgetRemaining, 14_500_000);
});

test('R859: buildCompactDivisionClubs keeps distinct club data for clubUid 0 and stores null clubUid', () => {
  const decoded = {
    meta: { clubName: 'Alpha FC', gameDateDmy: '15/08/2027' },
    leagueStanding: {
      competitionName: 'First Division',
      position: 1,
      totalTeams: 2,
      played: 10,
      points: 20,
      goalDiff: 5,
      rows: [
        {
          position: 1,
          clubUid: 0,
          clubName: 'Alpha FC',
          played: 10,
          won: 6,
          drawn: 2,
          lost: 2,
          goalsFor: 15,
          goalsAgainst: 10,
          goalDifference: 5,
          points: 20,
          form: [],
        },
        {
          position: 2,
          clubUid: 0,
          clubName: 'Beta United',
          played: 10,
          won: 5,
          drawn: 2,
          lost: 3,
          goalsFor: 12,
          goalsAgainst: 11,
          goalDifference: 1,
          points: 17,
          form: [],
        },
      ],
    },
    divisionBenchmarks: {
      competitionName: 'First Division',
      scope: 'division',
      clubCount: 2,
      byPositionGroup: {},
      clubSummaries: [
        {
          clubUid: 0,
          clubName: 'Alpha FC',
          reputation: 6500,
          weeklyWageBill: 80_000,
          roster: [{ uid: 10, name: 'Alpha Star', position: 'ST' }],
        },
        {
          clubUid: 0,
          clubName: 'Beta United',
          reputation: 4200,
          weeklyWageBill: 35_000,
          roster: [{ uid: 20, name: 'Beta Keeper', position: 'GK' }],
        },
      ],
    },
  } as unknown as DecodedFmSavePayload;

  const clubs = buildCompactDivisionClubs(decoded);
  assert.equal(clubs.length, 2);
  assert.equal(clubs[0].clubName, 'Alpha FC');
  assert.equal(clubs[0].clubUid, null);
  assert.equal(clubs[0].reputation, 6500);
  assert.equal(clubs[0].weeklyWageBill, 80_000);
  assert.equal(clubs[0].roster?.[0]?.name, 'Alpha Star');

  assert.equal(clubs[1].clubName, 'Beta United');
  assert.equal(clubs[1].clubUid, null);
  assert.equal(clubs[1].reputation, 4200);
  assert.equal(clubs[1].weeklyWageBill, 35_000);
  assert.equal(clubs[1].roster?.[0]?.name, 'Beta Keeper');
});

test('buildSaveHistoryPointDraft normalizes non-positive standing.position to null and falls back to leagueStandingLabel', () => {
  const baseHydrated = {
    saveDateLabel: '15/08/2027',
    updatedSquad: [],
    updatedMatches: [],
    activeSuspensions: [],
  } as unknown as HydratedSaveState;

  // Unranked 0 sentinel without a valid label normalizes to null
  const unrankedDraft = buildSaveHistoryPointDraft(baseHydrated, {
    meta: { clubName: 'Preseason FC' },
    leagueStanding: { position: 0, played: 0, points: 0 },
  } as unknown as DecodedFmSavePayload);
  assert.equal(unrankedDraft.leaguePosition, null);

  // Unranked 0 sentinel falls back to a valid leagueStandingLabel
  const fallbackDraft = buildSaveHistoryPointDraft(
    { ...baseHydrated, leagueStandingLabel: '#5 · 3 GP' } as unknown as HydratedSaveState,
    {
      meta: { clubName: 'Preseason FC' },
      leagueStanding: { position: 0, played: 3, points: 6 },
    } as unknown as DecodedFmSavePayload,
  );
  assert.equal(fallbackDraft.leaguePosition, 5);

  // Negative and non-finite positions also normalize to null when label is unranked
  for (const invalidPos of [-2, Number.NaN, Number.POSITIVE_INFINITY]) {
    const draft = buildSaveHistoryPointDraft(
      { ...baseHydrated, leagueStandingLabel: '#0' } as unknown as HydratedSaveState,
      {
        meta: { clubName: 'Preseason FC' },
        leagueStanding: { position: invalidPos, played: 0, points: 0 },
      } as unknown as DecodedFmSavePayload,
    );
    assert.equal(draft.leaguePosition, null);
  }
});
