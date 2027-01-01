import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import { buildSaveDataQualityReport, formatSaveDataQualityForAnalyst } from './saveDataQuality';

function basePayload(): Record<string, unknown> {
  return {
    meta: {
      game: 'FM27',
      build: '27.1.0',
      knownBuild: true,
      saveName: 'kvv',
      gameDateIso: '2026-11-01',
      gameDateDmy: '01/11/2026',
      clubUid: 1,
      clubName: 'KVV Zelzate',
      managerName: 'Manager',
      balance: 1000,
      fmsaveVersion: '1.0',
      fileName: 'kvv.fm',
    },
    players: [
      {
        uid: 1,
        name: 'Player One',
        position: 'ST',
        wagePw: 1000,
        age: 25,
        expires: '30/06/2028',
        attributes: { finishing: 12 },
        marketValue: 500000,
      },
      {
        uid: 2,
        name: 'Player Two',
        position: 'CB',
        wagePw: null,
        age: null,
        expires: null,
        attributes: null,
        marketValue: 0,
      },
    ],
    staff: [
      {
        uid: 11,
        name: 'Staff One',
        role: null,
        wagePw: null,
        expires: null,
        jobRatings: null,
        secondaryJob: null,
      },
    ],
    playedMatches: [
      {
        dateIso: '2026-10-01',
        dateDmy: '01/10/2026',
        opponent: 'Opponent',
        xGFor: null,
        xGAgainst: null,
      },
    ],
    upcomingFixtures: [],
    tactics: [],
    monthlyFinances: [],
    sponsorships: [],
    recruitmentTargets: [
      {
        uid: 21,
        name: 'Target One',
        currentWagePw: null,
        demandedWageEur: null,
        transferValue: null,
      },
    ],
    activeInjuries: [],
    mentoring: [],
    warnings: ['Decoder note one'],
    extractionWarnings: ['Decoder note one', 'Decoder note two'],
  };
}

test('reports missing wages, ages, contracts, staff roles and sections', () => {
  const report = buildSaveDataQualityReport(basePayload() as unknown as DecodedFmSavePayload);

  const squad = report.sections.find((section) => section.id === 'squad');
  const staff = report.sections.find((section) => section.id === 'staff');
  const matches = report.sections.find((section) => section.id === 'matches');

  assert.equal(squad?.gaps.find((gap) => gap.key === 'player-wages')?.missing, 1);
  assert.equal(squad?.gaps.find((gap) => gap.key === 'player-ages')?.missing, 1);
  assert.equal(squad?.gaps.find((gap) => gap.key === 'player-contracts')?.missing, 1);
  assert.equal(staff?.gaps.find((gap) => gap.key === 'staff-roles')?.missing, 1);
  assert.equal(matches?.gaps.find((gap) => gap.key === 'match-xg')?.missing, 1);
  assert.ok(report.scorePct < 100);
  assert.ok(report.checks.missing > 0);
  assert.ok(report.coverage.total > 0);

  for (const section of [
    'League table',
    'Club finances',
    'Monthly finances',
    'Tactics',
    'Sponsorships',
    'Upcoming fixtures',
  ]) {
    assert.ok(report.missingSections.includes(section), `missing ${section}`);
  }

  assert.deepEqual(report.warnings, ['Decoder note one', 'Decoder note two']);
});

test('formats the shared report for the Analyst without leaking player names', () => {
  const report = buildSaveDataQualityReport(basePayload() as unknown as DecodedFmSavePayload);
  const block = formatSaveDataQualityForAnalyst(report);

  assert.match(block, /=== SAVE DATA QUALITY/);
  assert.match(block, /Player wages 1\/2 missing/);
  assert.match(block, /Staff roles 1\/1 missing/);
  assert.match(block, /Missing sections: League table/);
  assert.match(block, /Never invent a missing value/);
  assert.doesNotMatch(block, /Player Two|Staff One|Target One/);
});

test('a complete payload scores 100 and has no blocking gaps', () => {
  const payload = basePayload();
  payload.players = [
    {
      uid: 1,
      name: 'Player One',
      position: 'ST',
      wagePw: 1000,
      age: 25,
      expires: '30/06/2028',
      attributes: { finishing: 12 },
      marketValue: 500000,
    },
  ];
  payload.staff = [
    {
      uid: 11,
      name: 'Staff One',
      role: 'Coach',
      wagePw: 500,
      expires: '30/06/2028',
      jobRatings: { fitness_coach: 10 },
      secondaryJob: 'Fitness Coach',
    },
  ];
  payload.playedMatches = [
    {
      dateIso: '2026-10-01',
      dateDmy: '01/10/2026',
      opponent: 'Opponent',
      xGFor: 1.2,
      xGAgainst: 0.8,
    },
  ];
  payload.upcomingFixtures = [
    { dateIso: '2026-11-05', dateDmy: '05/11/2026', opponent: 'Next', venue: 'H' },
  ];
  payload.tactics = [{ index: 0, name: '4-3-3', styleName: 'Counter', mentality: 'Positive' }];
  payload.monthlyFinances = [{ month: 'October', balance: 1000, wageSpend: 500, netCashflow: 10 }];
  payload.sponsorships = [
    { name: 'Sponsor', type: 'Main', annualValue: 1000, expires: '30/06/2027' },
  ];
  payload.recruitmentTargets = [
    {
      uid: 21,
      name: 'Target One',
      currentWagePw: 900,
      demandedWageEur: 900,
      transferValue: 100000,
    },
  ];
  payload.finances = {
    month: 'October',
    balance: 1000,
    wagePayrollWeekly: 1000,
    wageBudgetWeekly: 1200,
    transferBudgetRemaining: 5000,
  };
  payload.leagueStanding = {
    competitionName: 'League',
    position: 1,
    totalTeams: 16,
    played: 10,
    won: 7,
    drawn: 2,
    lost: 1,
    goalsFor: 20,
    goalsAgainst: 8,
    goalDiff: 12,
    points: 23,
    nextOpponentStanding: null,
    top5: [],
  };

  const report = buildSaveDataQualityReport(payload as unknown as DecodedFmSavePayload);
  assert.equal(report.scorePct, 100);
  assert.equal(report.checks.missing, 0);
  assert.deepEqual(report.missingSections, []);
  const blocking = report.sections
    .flatMap((section) => section.gaps)
    .filter((gap) => gap.missing > 0 && gap.severity !== 'info');
  assert.deepEqual(blocking, []);
});

test('the Hub exposes the shared report in a Data Quality surface', () => {
  const hub = readFileSync(new URL('../components/AutoSyncWorkspace.tsx', import.meta.url), 'utf8');
  const panel = readFileSync(
    new URL('../components/DataQualityPanel.tsx', import.meta.url),
    'utf8',
  );
  assert.match(hub, /mobileHubView === 'data'/);
  assert.match(hub, /<DataQualityPanel decodedSave=\{decodedSavePayload\} \/>/);
  assert.match(panel, /buildSaveDataQualityReport/);
  assert.match(panel, /CANONICAL_LABELS\.diagnostics/);
  assert.match(panel, /focus-visible:ring-2/);
});

test('R453: reader-rejected and fallback patchCompatibility sections reduce scorePct, populate missingSections, and appear in Analyst report', () => {
  const payload = basePayload();
  payload.players = [
    {
      uid: 1,
      name: 'Player One',
      position: 'ST',
      wagePw: 1000,
      age: 25,
      expires: '30/06/2028',
      attributes: { finishing: 12 },
      marketValue: 500000,
    },
  ];
  payload.staff = [
    {
      uid: 11,
      name: 'Staff One',
      role: 'Coach',
      wagePw: 500,
      expires: '30/06/2028',
      jobRatings: { fitness_coach: 10 },
      secondaryJob: 'Fitness Coach',
    },
  ];
  payload.playedMatches = [
    {
      dateIso: '2026-10-01',
      dateDmy: '01/10/2026',
      opponent: 'Opponent',
      xGFor: 1.2,
      xGAgainst: 0.8,
    },
  ];
  payload.upcomingFixtures = [
    { dateIso: '2026-11-05', dateDmy: '05/11/2026', opponent: 'Next', venue: 'H' },
  ];
  payload.tactics = [{ index: 0, name: '4-3-3', styleName: 'Counter', mentality: 'Positive' }];
  payload.monthlyFinances = [{ month: 'October', balance: 1000, wageSpend: 500, netCashflow: 10 }];
  payload.sponsorships = [
    { name: 'Sponsor', type: 'Main', annualValue: 1000, expires: '30/06/2027' },
  ];
  payload.recruitmentTargets = [
    {
      uid: 21,
      name: 'Target One',
      currentWagePw: 900,
      demandedWageEur: 900,
      transferValue: 100000,
    },
  ];
  payload.finances = {
    month: 'October',
    balance: 1000,
    wagePayrollWeekly: 1000,
    wageBudgetWeekly: 1200,
    transferBudgetRemaining: 5000,
  };
  payload.leagueStanding = {
    competitionName: 'League',
    position: 1,
    totalTeams: 16,
    played: 10,
    won: 7,
    drawn: 2,
    lost: 1,
    goalsFor: 20,
    goalsAgainst: 8,
    goalDiff: 12,
    points: 23,
    nextOpponentStanding: null,
    top5: [],
  };

  // Optional empty sections and binary_forensics must NOT lower scorePct
  (payload.meta as Record<string, unknown>).patchCompatibility = {
    detectedBuild: '27.2.1+2536568',
    isFm27: true,
    layoutStatus: 'known',
    layoutBase: '27.2',
    isUntestedBuild: false,
    runtimePatchesApplied: false,
    dynamicBuildRegistered: false,
    summary: '27.2.1',
    sections: [
      { id: 'players', label: 'Squad & player attributes', status: 'clean', detail: 'Extracted' },
      {
        id: 'binary_forensics',
        label: 'Binary forensics',
        status: 'unavailable',
        detail: 'Reader rejected this section (ReaderCheckError)',
      },
      {
        id: 'governance',
        label: 'Board & governance',
        status: 'unavailable',
        detail: 'No rows decoded for this save',
      },
    ],
  };

  const cleanReport = buildSaveDataQualityReport(payload as unknown as DecodedFmSavePayload);
  assert.equal(cleanReport.scorePct, 100);
  assert.equal(cleanReport.checks.missing, 0);
  assert.deepEqual(cleanReport.missingSections, []);
  assert.deepEqual(cleanReport.degradedSections, []);

  // Reader-rejected competition_objectives & pending_contract_renewals + fallback tactics_set_piece
  (payload.meta as Record<string, unknown>).patchCompatibility = {
    detectedBuild: '27.2.1+2536568',
    isFm27: true,
    layoutStatus: 'known',
    layoutBase: '27.2',
    isUntestedBuild: false,
    runtimePatchesApplied: true,
    dynamicBuildRegistered: false,
    summary: '27.2.1',
    sections: [
      {
        id: 'tactics_set_piece',
        label: 'Tactics & set-piece takers',
        status: 'fallback',
        fallbacks: 1,
        detail: '1 bounded structural fallback(s) used',
      },
      {
        id: 'competition_objectives',
        label: 'Board competition objectives',
        status: 'unavailable',
        detail: 'Reader rejected this section (ReaderCheckError)',
      },
      {
        id: 'pending_contract_renewals',
        label: 'Pending contract renewals',
        status: 'unavailable',
        detail: 'Reader rejected this section (UnsupportedGameError)',
      },
    ],
  };

  const degradedReport = buildSaveDataQualityReport(payload as unknown as DecodedFmSavePayload);
  assert.ok(
    degradedReport.scorePct < 100,
    `expected scorePct < 100, got ${degradedReport.scorePct}`,
  );
  assert.equal(degradedReport.checks.missing, 3);
  assert.ok(degradedReport.missingSections.includes('Board competition objectives'));
  assert.ok(degradedReport.missingSections.includes('Pending contract renewals'));
  assert.ok(!degradedReport.missingSections.includes('Tactics & set-piece takers'));
  assert.deepEqual(degradedReport.degradedSections, [
    'Tactics & set-piece takers',
    'Board competition objectives',
    'Pending contract renewals',
  ]);

  const analystBlock = formatSaveDataQualityForAnalyst(degradedReport);
  assert.match(analystBlock, /Missing sections:.*Board competition objectives/);
  assert.match(analystBlock, /Pending contract renewals/);
  assert.match(
    analystBlock,
    /Degraded save sections \(did not decode cleanly\): Tactics & set-piece takers, Board competition objectives, Pending contract renewals/,
  );
  assert.doesNotMatch(analystBlock, /ReaderCheckError|UnsupportedGameError/);
});

test('flags sentinel zero/negative ages, negative wages, empty/all-zero attributes, and non-positive target wages/values', () => {
  const payload = basePayload();
  payload.players = [
    {
      uid: 1,
      name: 'Zero Age & Empty Attrs',
      position: 'ST',
      wagePw: -1,
      age: 0,
      expires: '30/06/2028',
      attributes: {},
      marketValue: 500_000,
    },
    {
      uid: 2,
      name: 'Neg Age & Zero Attrs',
      position: 'CB',
      wagePw: -100,
      age: -5,
      expires: '30/06/2028',
      attributes: { finishing: 0, pace: 0, note: 'unencoded' },
      marketValue: 400_000,
    },
  ];
  payload.staff = [
    {
      uid: 11,
      name: 'Negative Wage Coach',
      role: 'Coach',
      wagePw: -50,
      expires: '30/06/2028',
      jobRatings: { fitness_coach: 10 },
      secondaryJob: 'Fitness Coach',
    },
  ];
  payload.playedMatches = [
    {
      dateIso: '2026-10-01',
      dateDmy: '01/10/2026',
      opponent: 'Opponent',
      xGFor: 1.2,
      xGAgainst: 0.8,
    },
  ];
  payload.upcomingFixtures = [
    { dateIso: '2026-11-05', dateDmy: '05/11/2026', opponent: 'Next', venue: 'H' },
  ];
  payload.tactics = [{ index: 0, name: '4-3-3', styleName: 'Counter', mentality: 'Positive' }];
  payload.monthlyFinances = [{ month: 'October', balance: 1000, wageSpend: 500, netCashflow: 10 }];
  payload.sponsorships = [
    { name: 'Sponsor', type: 'Main', annualValue: 1000, expires: '30/06/2027' },
  ];
  payload.recruitmentTargets = [
    {
      uid: 21,
      name: 'Zero Sentinel Target',
      currentWagePw: 0,
      demandedWageEur: 0,
      transferValue: 0,
    },
    {
      uid: 22,
      name: 'Negative Sentinel Target',
      currentWagePw: -10,
      demandedWageEur: -25,
      transferValue: -500,
    },
  ];
  payload.finances = {
    month: 'October',
    balance: 1000,
    wagePayrollWeekly: 1000,
    wageBudgetWeekly: 1200,
    transferBudgetRemaining: 5000,
  };
  payload.leagueStanding = {
    competitionName: 'League',
    position: 1,
    totalTeams: 16,
    played: 10,
    won: 7,
    drawn: 2,
    lost: 1,
    goalsFor: 20,
    goalsAgainst: 8,
    goalDiff: 12,
    points: 23,
    nextOpponentStanding: null,
    top5: [],
  };

  const report = buildSaveDataQualityReport(payload as unknown as DecodedFmSavePayload);
  const squad = report.sections.find((section) => section.id === 'squad');
  const staff = report.sections.find((section) => section.id === 'staff');
  const recruitment = report.sections.find((section) => section.id === 'recruitment');

  assert.equal(squad?.gaps.find((g) => g.key === 'player-wages')?.missing, 2);
  assert.equal(squad?.gaps.find((g) => g.key === 'player-ages')?.missing, 2);
  assert.equal(squad?.gaps.find((g) => g.key === 'player-attributes')?.missing, 2);
  assert.equal(staff?.gaps.find((g) => g.key === 'staff-wages')?.missing, 1);
  assert.equal(recruitment?.gaps.find((g) => g.key === 'target-wages')?.missing, 2);
  assert.equal(recruitment?.gaps.find((g) => g.key === 'target-values')?.missing, 2);
  assert.ok(report.scorePct < 100);
});

test('accepts legitimate zero amateur wages, mixed attribute metadata with valid ratings, and either positive target wage', () => {
  const payload = basePayload();
  payload.players = [
    {
      uid: 1,
      name: 'Amateur Player',
      position: 'ST',
      wagePw: 0,
      age: 19,
      expires: '30/06/2028',
      attributes: { finishing: 0, pace: 14, note: 'valid-with-metadata' },
      marketValue: 50_000,
    },
  ];
  payload.staff = [
    {
      uid: 11,
      name: 'Unpaid Volunteer Coach',
      role: 'Coach',
      wagePw: 0,
      expires: '30/06/2028',
      jobRatings: { fitness_coach: 10 },
      secondaryJob: 'Fitness Coach',
    },
  ];
  payload.playedMatches = [
    {
      dateIso: '2026-10-01',
      dateDmy: '01/10/2026',
      opponent: 'Opponent',
      xGFor: 1.2,
      xGAgainst: 0.8,
    },
  ];
  payload.upcomingFixtures = [
    { dateIso: '2026-11-05', dateDmy: '05/11/2026', opponent: 'Next', venue: 'H' },
  ];
  payload.tactics = [{ index: 0, name: '4-3-3', styleName: 'Counter', mentality: 'Positive' }];
  payload.monthlyFinances = [{ month: 'October', balance: 1000, wageSpend: 500, netCashflow: 10 }];
  payload.sponsorships = [
    { name: 'Sponsor', type: 'Main', annualValue: 1000, expires: '30/06/2027' },
  ];
  payload.recruitmentTargets = [
    {
      uid: 21,
      name: 'Demanded Wage Target',
      currentWagePw: 0,
      demandedWageEur: 600,
      transferValue: 100_000,
    },
    {
      uid: 22,
      name: 'Current Wage Target',
      currentWagePw: 450,
      demandedWageEur: 0,
      transferValue: 75_000,
    },
  ];
  payload.finances = {
    month: 'October',
    balance: 1000,
    wagePayrollWeekly: 0,
    wageBudgetWeekly: 1200,
    transferBudgetRemaining: 5000,
  };
  payload.leagueStanding = {
    competitionName: 'League',
    position: 1,
    totalTeams: 16,
    played: 10,
    won: 7,
    drawn: 2,
    lost: 1,
    goalsFor: 20,
    goalsAgainst: 8,
    goalDiff: 12,
    points: 23,
    nextOpponentStanding: null,
    top5: [],
  };

  const report = buildSaveDataQualityReport(payload as unknown as DecodedFmSavePayload);
  const squad = report.sections.find((section) => section.id === 'squad');
  const staff = report.sections.find((section) => section.id === 'staff');
  const recruitment = report.sections.find((section) => section.id === 'recruitment');

  assert.equal(squad?.gaps.find((g) => g.key === 'player-wages')?.missing, 0);
  assert.equal(squad?.gaps.find((g) => g.key === 'player-ages')?.missing, 0);
  assert.equal(squad?.gaps.find((g) => g.key === 'player-attributes')?.missing, 0);
  assert.equal(staff?.gaps.find((g) => g.key === 'staff-wages')?.missing, 0);
  assert.equal(recruitment?.gaps.find((g) => g.key === 'target-wages')?.missing, 0);
  assert.equal(recruitment?.gaps.find((g) => g.key === 'target-values')?.missing, 0);
  assert.equal(report.scorePct, 100);
  assert.equal(report.checks.missing, 0);
});

test('R968: flags placeholder tokens, empty jobRatings, and negative xG sentinels while keeping 0 xG valid', () => {
  const payload = basePayload();
  payload.players = [
    {
      uid: 1,
      name: 'Placeholder Player',
      position: 'Unknown',
      wagePw: 1000,
      age: 24,
      expires: '--',
      attributes: { finishing: 12 },
      marketValue: 500_000,
    },
  ];
  payload.staff = [
    {
      uid: 11,
      name: 'Placeholder Staff',
      role: 'N/A',
      wagePw: 500,
      expires: 'None',
      jobRatings: {},
      secondaryJob: 'Unknown',
    },
  ];
  payload.playedMatches = [
    {
      dateIso: '--',
      dateDmy: 'Unknown',
      opponent: 'N/A',
      xGFor: -1,
      xGAgainst: 0.5,
    },
    {
      dateIso: '2026-10-08',
      dateDmy: '08/10/2026',
      opponent: 'Valid Opponent',
      xGFor: 0,
      xGAgainst: 0,
    },
  ];
  payload.upcomingFixtures = [
    { dateIso: '2026-11-05', dateDmy: '05/11/2026', opponent: 'Next', venue: 'H' },
  ];
  payload.tactics = [{ index: 0, name: '4-3-3', styleName: 'Counter', mentality: 'Positive' }];
  payload.monthlyFinances = [{ month: 'October', balance: 1000, wageSpend: 500, netCashflow: 10 }];
  payload.sponsorships = [
    { name: 'Sponsor', type: 'Main', annualValue: 1000, expires: '30/06/2027' },
  ];
  payload.recruitmentTargets = [
    {
      uid: 21,
      name: 'Target One',
      currentWagePw: 900,
      demandedWageEur: 900,
      transferValue: 100_000,
    },
  ];
  payload.finances = {
    month: 'October',
    balance: 1000,
    wagePayrollWeekly: 1000,
    wageBudgetWeekly: 1200,
    transferBudgetRemaining: 5000,
  };
  payload.leagueStanding = {
    competitionName: 'League',
    position: 1,
    totalTeams: 16,
    played: 10,
    won: 7,
    drawn: 2,
    lost: 1,
    goalsFor: 20,
    goalsAgainst: 8,
    goalDiff: 12,
    points: 23,
    nextOpponentStanding: null,
    top5: [],
  };
  payload.warnings = ['--', 'Unknown', 'Real decoder warning'];
  payload.extractionWarnings = ['N/A', 'None'];

  const report = buildSaveDataQualityReport(payload as unknown as DecodedFmSavePayload);
  const squad = report.sections.find((s) => s.id === 'squad');
  const staff = report.sections.find((s) => s.id === 'staff');
  const matches = report.sections.find((s) => s.id === 'matches');

  assert.equal(squad?.gaps.find((g) => g.key === 'player-contracts')?.missing, 1);
  assert.equal(squad?.gaps.find((g) => g.key === 'player-positions')?.missing, 1);
  assert.equal(staff?.gaps.find((g) => g.key === 'staff-roles')?.missing, 1);
  assert.equal(staff?.gaps.find((g) => g.key === 'staff-contracts')?.missing, 1);
  assert.equal(staff?.gaps.find((g) => g.key === 'staff-affinity')?.missing, 1);
  assert.equal(staff?.gaps.find((g) => g.key === 'staff-secondary-job')?.missing, 1);
  assert.equal(matches?.gaps.find((g) => g.key === 'match-dates')?.missing, 1);
  assert.equal(matches?.gaps.find((g) => g.key === 'match-opponents')?.missing, 1);
  // First match (-1 xG) is missing; second match (0 xG) remains valid
  assert.equal(matches?.gaps.find((g) => g.key === 'match-xg')?.missing, 1);
  assert.deepEqual(report.warnings, ['Real decoder warning']);
  assert.ok(report.scorePct < 100);
  assert.ok(report.checks.missing > 0);

  const analystBlock = formatSaveDataQualityForAnalyst(report);
  assert.doesNotMatch(analystBlock, /Gaps: none/);
  assert.match(analystBlock, /Player contracts 1\/1 missing/);
  assert.match(analystBlock, /Staff roles 1\/1 missing/);
});
