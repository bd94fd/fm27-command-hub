import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27.ts';
import type { DecodedLoanedOutPlayer } from '../types/fmSave.ts';
import { buildLoanWatchSummary, formatLoanWatchForAnalyst } from './loanWatch.ts';

function out(overrides: Partial<DecodedLoanedOutPlayer> = {}): DecodedLoanedOutPlayer {
  return {
    uid: 1,
    name: 'Out Player',
    position: 'ST',
    age: 20,
    abilityStars: 2,
    potentialStars: 3.5,
    loanClub: 'Loan FC',
    loanClubUid: 9,
    loanStart: '2027-08-01',
    loanEnd: '2028-06-30',
    loanMonthsLeft: 9,
    parentContractEnd: '2030-06-30',
    parentContractMonthsLeft: 33,
    parentWagePw: 1000,
    borrowerWagePw: 500,
    wageSharePct: 50,
    apps: '5',
    minutes: 450,
    rating: 7.1,
    goals: 2,
    assists: 1,
    ...overrides,
  };
}

function inPlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-in',
    name: 'In Player',
    position: 'AM',
    apps: '6',
    minutes: 500,
    rating: 7.0,
    goals: 1,
    assists: 2,
    age: 21,
    expires: '30/6/2028',
    wagePw: 900,
    onLoan: true,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 5,
      loanStart: '2027-08-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 9,
      parentWagePw: 1000,
      borrowerWagePw: 900,
      wageSharePct: 90,
    },
    ...overrides,
  } as PlayerRecord;
}

test('empty save gives honest empty summary', () => {
  const s = buildLoanWatchSummary({ players: [], loansOut: null, saveDate: '2027-10-01' });
  assert.equal(s.totalActive, 0);
  assert.equal(s.headline, 'No active loans in this save');
  assert.equal(formatLoanWatchForAnalyst(s), 'Loan Watch: No active loans in this save');
});

test('loans out verdicts cover every branch', () => {
  const s = buildLoanWatchSummary({
    players: [],
    saveDate: '2027-10-15',
    loansOut: [
      out({ uid: 1, name: 'Thrive' }),
      out({ uid: 2, name: 'Mid', rating: 6.7 }),
      out({ uid: 3, name: 'Poor', rating: 6.2 }),
      out({ uid: 4, name: 'Starved', minutes: 30, rating: null }),
    ],
  });
  const byName = Object.fromEntries(s.loansOut.map((i) => [i.name, i]));
  assert.equal(byName.Thrive.verdict, 'Thriving');
  assert.equal(byName.Mid.verdict, 'Getting Minutes');
  assert.equal(byName.Poor.verdict, 'Underused — Recall?');
  assert.equal(byName.Poor.tone, 'amber');
  assert.equal(byName.Starved.verdict, 'Underused — Recall?');
  assert.equal(byName.Starved.tone, 'rose');
  assert.equal(s.urgentCount, 2);
  // urgent first
  assert.deepEqual(
    s.loansOut.map((i) => i.name),
    ['Poor', 'Starved', 'Mid', 'Thrive'],
  );
  assert.match(byName.Thrive.wageSplitLabel, /Borrower pays 50%/);
});

test('early season low minutes is Early Days, Fast Sync is Stats Pending', () => {
  const early = buildLoanWatchSummary({
    players: [],
    saveDate: '2027-08-10',
    loansOut: [out({ minutes: 0, rating: null })],
  });
  assert.equal(early.loansOut[0].verdict, 'Early Days');
  const fast = buildLoanWatchSummary({
    players: [],
    saveDate: '2027-11-10',
    fastSync: true,
    loansOut: [out({ minutes: 0, rating: null })],
  });
  assert.equal(fast.loansOut[0].verdict, 'Stats Pending');
});

test('contract expiring with loan is flagged and missing wages stay unknown', () => {
  const s = buildLoanWatchSummary({
    players: [],
    saveDate: '2027-10-15',
    loansOut: [
      out({
        parentContractMonthsLeft: 9,
        wageSharePct: null,
        parentWagePw: null,
        borrowerWagePw: null,
      }),
      out({ uid: 2, name: 'Zero', wageSharePct: 0, borrowerWagePw: 0 }),
    ],
  });
  const risk = s.loansOut.find((i) => i.name === 'Out Player')!;
  assert.equal(risk.contractExpiresWithLoan, true);
  assert.equal(s.contractRiskCount, 1);
  assert.equal(risk.wageSplitLabel, 'Wage split unknown');
  assert.match(formatLoanWatchForAnalyst(s), /parent contract ends with loan/);
  const zero = s.loansOut.find((i) => i.name === 'Zero')!;
  assert.match(zero.wageSplitLabel, /Borrower pays 0%/);
});

test('loans in use squad players and minutes share', () => {
  const s = buildLoanWatchSummary({
    saveDate: '2027-11-01',
    clubMatchesPlayed: 12,
    players: [
      inPlayer(),
      inPlayer({ id: 'b', name: 'Bench', minutes: 60, rating: 6.5 }),
      inPlayer({ id: 'c', name: 'Rot', minutes: 400, rating: 6.6, loanDetails: null }),
      inPlayer({ id: 'd', name: 'Weak', minutes: 600, rating: 6.1 }),
      inPlayer({ id: 'e', name: 'Trial', onTrial: true }),
      inPlayer({ id: 'f', name: 'Owned', onLoan: false }),
    ],
  });
  const byName = Object.fromEntries(s.loansIn.map((i) => [i.name, i]));
  assert.equal(s.loansIn.length, 4);
  assert.equal(byName['In Player'].verdict, 'Key Contributor');
  assert.equal(byName['In Player'].otherClub, 'Parent FC');
  assert.equal(byName.Bench.verdict, 'Underused — Cut?');
  assert.equal(byName.Rot.verdict, 'Useful Rotation');
  assert.equal(byName.Rot.wageSplitLabel, 'Wage split unknown');
  assert.equal(byName.Weak.tone, 'amber');
  const text = formatLoanWatchForAnalyst(s);
  assert.match(text, /Loans In/);
  assert.match(text, /from Parent FC/);
  assert.doesNotMatch(text, /\bCA\b|\bPA\b/);
});

test('loans in without club match count are not starved by share', () => {
  const s = buildLoanWatchSummary({
    saveDate: 'bad-date',
    players: [inPlayer({ minutes: 10, rating: null })],
  });
  assert.equal(s.loansIn[0].verdict, 'Early Days');
  assert.equal(s.loansIn[0].minutesShare, null);
});

test('R258: buildLoanWatchSummary flags 0-minute loanee as underused across ISO, UK, and text save dates', () => {
  for (const saveDate of ['2027-02-15', '15/02/2027', '15 Feb 2027']) {
    const summary = buildLoanWatchSummary({
      saveDate,
      players: [],
      loansOut: [
        out({
          uid: 9001,
          name: 'Benched Prospect',
          apps: '0',
          minutes: 0,
          rating: null,
          goals: 0,
          assists: 0,
        }),
      ],
    });
    assert.equal(
      summary.loansOut[0]?.verdict,
      'Underused — Recall?',
      `Expected recall verdict for saveDate "${saveDate}"`,
    );
  }
});

test('R759: buildLoanWatchSummary marks Fast Sync loans as statsPending and omits zeroed counters in analyst copy', () => {
  const summary = buildLoanWatchSummary({
    saveDate: '2027-02-15',
    fastSync: true,
    players: [
      inPlayer({
        name: 'Fast Borrowed',
        apps: '0',
        minutes: 0,
        rating: null,
        goals: 0,
        assists: 0,
      }),
    ],
    loansOut: [
      out({
        uid: 9099,
        name: 'Fast Loanee',
        apps: '0',
        minutes: 0,
        rating: null,
        goals: 0,
        assists: 0,
      }),
    ],
  });

  assert.equal(summary.loansOut[0]?.statsPending, true);
  assert.equal(summary.loansIn[0]?.statsPending, true);
  assert.equal(summary.loansOut[0]?.verdict, 'Stats Pending');

  const analystText = formatLoanWatchForAnalyst(summary);
  assert.match(analystText, /Fast Loanee/);
  assert.match(analystText, /stats pending \(Fast Sync\)/);
  assert.doesNotMatch(analystText, /0 apps, 0m, avg --, 0G\/0A/);
});

test('R783: normalizes zero rating and age sentinels on loansOut and loansIn', () => {
  const unratedSummary = buildLoanWatchSummary({
    saveDate: '2027-11-15',
    clubMatchesPlayed: 12,
    loansOut: [
      out({
        uid: 9101,
        name: 'Unrated Out',
        age: 0,
        minutes: 360,
        rating: 0,
      }),
      out({
        uid: 9102,
        name: 'Negative Out',
        age: -2,
        minutes: 300,
        rating: -1,
      }),
    ],
    players: [
      inPlayer({
        id: 'in-unrated',
        name: 'Unrated In',
        age: 0,
        minutes: 450,
        rating: 0,
      }),
      inPlayer({
        id: 'in-negative',
        name: 'Negative In',
        age: -1,
        minutes: 270,
        rating: -0.5,
      }),
    ],
  });

  const outByName = Object.fromEntries(unratedSummary.loansOut.map((i) => [i.name, i]));
  const inByName = Object.fromEntries(unratedSummary.loansIn.map((i) => [i.name, i]));

  assert.equal(outByName['Unrated Out'].rating, null);
  assert.equal(outByName['Unrated Out'].age, null);
  assert.equal(outByName['Unrated Out'].verdict, 'Getting Minutes');
  assert.equal(outByName['Unrated Out'].tone, 'sky');
  assert.equal(outByName['Unrated Out'].urgent, false);
  assert.match(outByName['Unrated Out'].reason, /no rating yet/);
  assert.doesNotMatch(outByName['Unrated Out'].reason, /0\.00 avg/);

  assert.equal(outByName['Negative Out'].rating, null);
  assert.equal(outByName['Negative Out'].age, null);
  assert.equal(outByName['Negative Out'].verdict, 'Getting Minutes');

  assert.equal(inByName['Unrated In'].rating, null);
  assert.equal(inByName['Unrated In'].age, null);
  assert.equal(inByName['Unrated In'].verdict, 'Useful Rotation');
  assert.equal(inByName['Unrated In'].tone, 'sky');
  assert.equal(inByName['Unrated In'].urgent, false);
  assert.match(inByName['Unrated In'].reason, /no rating yet/);
  assert.doesNotMatch(inByName['Unrated In'].reason, /0\.00 avg/);

  assert.equal(inByName['Negative In'].rating, null);
  assert.equal(inByName['Negative In'].age, null);
  assert.equal(inByName['Negative In'].verdict, 'Useful Rotation');
  assert.equal(unratedSummary.urgentCount, 0);

  const analystText = formatLoanWatchForAnalyst(unratedSummary);
  assert.match(analystText, /Unrated Out.*rating --/);
  assert.match(analystText, /Unrated In.*rating --/);
  assert.doesNotMatch(analystText, /rating 0\.00/);

  const fastSyncSummary = buildLoanWatchSummary({
    saveDate: '2027-08-10',
    fastSync: true,
    loansOut: [
      out({
        uid: 9103,
        name: 'Fast Zero Out',
        age: 0,
        minutes: 0,
        rating: 0,
      }),
    ],
    players: [
      inPlayer({
        id: 'in-fast-zero',
        name: 'Fast Zero In',
        age: 0,
        minutes: 0,
        rating: 0,
      }),
    ],
  });

  assert.equal(fastSyncSummary.loansOut[0]?.rating, null);
  assert.equal(fastSyncSummary.loansOut[0]?.age, null);
  assert.equal(fastSyncSummary.loansOut[0]?.verdict, 'Stats Pending');
  assert.equal(fastSyncSummary.loansOut[0]?.statsPending, true);

  assert.equal(fastSyncSummary.loansIn[0]?.rating, null);
  assert.equal(fastSyncSummary.loansIn[0]?.age, null);
  assert.equal(fastSyncSummary.loansIn[0]?.verdict, 'Stats Pending');
  assert.equal(fastSyncSummary.loansIn[0]?.statsPending, true);
});

test('R817: buildLoanWatchSummary rejects undecoded parentContractMonthsLeft <= 0 and negative loanMonthsLeft sentinels', () => {
  const s = buildLoanWatchSummary({
    players: [],
    saveDate: '2027-10-15',
    loansOut: [
      out({ uid: 9201, name: 'Zero Parent', parentContractMonthsLeft: 0, loanMonthsLeft: 6 }),
      out({ uid: 9202, name: 'Negative Parent', parentContractMonthsLeft: -2, loanMonthsLeft: 6 }),
      out({ uid: 9203, name: 'Negative Loan', parentContractMonthsLeft: 1, loanMonthsLeft: -1 }),
      out({
        uid: 9204,
        name: 'Imminent Real Risk',
        parentContractMonthsLeft: 1,
        loanMonthsLeft: 0,
      }),
    ],
  });

  const byName = Object.fromEntries(s.loansOut.map((i) => [i.name, i]));
  assert.equal(byName['Zero Parent'].contractExpiresWithLoan, false);
  assert.equal(byName['Negative Parent'].contractExpiresWithLoan, false);
  assert.equal(byName['Negative Loan'].contractExpiresWithLoan, false);
  assert.equal(byName['Imminent Real Risk'].contractExpiresWithLoan, true);
});
