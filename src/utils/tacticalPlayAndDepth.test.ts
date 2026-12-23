import assert from 'node:assert/strict';
import test from 'node:test';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { LastMatchTacticBlueprint } from '../types/fmSave';
import {
  buildPlayVsInstructionsReport,
  buildThreeTierSquadDepth,
  formatPlayVsInstructionsForAnalyst,
  formatThreeTierDepthForAnalyst,
} from './tacticalPlayAndDepth.ts';

function mkMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: `m-${Math.random().toString(36).slice(2, 7)}`,
    eventNumber: 1,
    date: '2026-09-12',
    competition: 'Eerste Nationale VV',
    opponent: 'KVK Tienen',
    venue: 'H',
    result: 'W',
    score: '2-0',
    xGFor: 1.85,
    xGAgainst: 0.72,
    possession: 57,
    shotsFor: '15 (7)',
    shotsAgainst: '7 (2)',
    cccFor: 3,
    cccAgainst: 1,
    passCompletion: 84,
    goalTimeline: '',
    potm: 'Test Player',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

function mkTactic(overrides: Partial<LastMatchTacticBlueprint> = {}): LastMatchTacticBlueprint {
  return {
    tacticName: '4-2-3-1 Control Press',
    inPossessionFormation: '4-2-3-1',
    outOfPossessionFormation: '4-4-2',
    mentality: 'Positive',
    teamInstructions: {
      inPossession: ['Play Out of Defence', 'Work Ball Into Box'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['High Press'],
      mentality: 'Positive',
      passingDirectness: 'Shorter',
      pressingIntensity: 'Much More Often',
    },
    slots: [],
    ...overrides,
  } as LastMatchTacticBlueprint;
}

function mkPlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: `p-${Math.random().toString(36).slice(2, 7)}`,
    number: 8,
    name: 'Test Player',
    position: 'MC',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    wagePw: 500,
    expires: '2028-06-30',
    nation: 'Belgium',
    personality: 'Balanced',
    status: 'Starter',
    rating: 7.1,
    apps: '12',
    minutes: 950,
    goals: 2,
    assists: 3,
    xG: 1.5,
    xGPer90: 0.14,
    xA: 2.2,
    xAPer90: 0.2,
    drbPer90: 1.0,
    prPassesPer90: 4.0,
    hdrPct: 50,
    intPer90: 1.5,
    tckPct: 75,
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 13,
      jumpingReach: 12,
      determination: 13,
      passing: 13,
      finishing: 12,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 13,
    },
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    ...overrides,
  };
}

test('buildPlayVsInstructionsReport excludes friendlies and reports insufficient sample below 3 competitive matches', () => {
  const matches = [
    mkMatch({ competition: 'Friendly', possession: 65, xGFor: 3.0 }),
    mkMatch({ competition: 'Club Friendly', possession: 62, xGFor: 2.5 }),
    mkMatch({ competition: 'Eerste Nationale VV', possession: 50, xGFor: 1.4 }),
    mkMatch({ competition: 'Eerste Nationale VV', possession: 52, xGFor: 1.5 }),
  ];

  const report = buildPlayVsInstructionsReport(matches, mkTactic());
  assert.equal(report.hasEnoughData, false);
  assert.equal(report.sampleSize, 2);
  assert.equal(report.overallStatus, 'insufficient_sample');
  assert.match(
    formatPlayVsInstructionsForAnalyst(report),
    /Insufficient competitive sample \(2\/3/,
  );
});

test('buildPlayVsInstructionsReport marks aligned control press and flags mismatches when numbers contradict instructions', () => {
  const alignedMatches = [mkMatch(), mkMatch(), mkMatch()];
  const aligned = buildPlayVsInstructionsReport(alignedMatches, mkTactic());
  assert.equal(aligned.hasEnoughData, true);
  assert.equal(aligned.overallStatus, 'aligned');
  assert.equal(aligned.checks.length, 4);
  assert.match(formatPlayVsInstructionsForAnalyst(aligned), /PLAY VS INSTRUCTIONS/);

  const mismatchedMatches = [
    mkMatch({
      possession: 41,
      passCompletion: 72,
      xGFor: 0.7,
      xGAgainst: 1.9,
      shotsFor: '6 (2)',
      shotsAgainst: '16 (7)',
    }),
    mkMatch({
      possession: 43,
      passCompletion: 74,
      xGFor: 0.8,
      xGAgainst: 1.8,
      shotsFor: '7 (2)',
      shotsAgainst: '15 (6)',
    }),
    mkMatch({
      possession: 40,
      passCompletion: 71,
      xGFor: 0.6,
      xGAgainst: 2.1,
      shotsFor: '5 (1)',
      shotsAgainst: '18 (8)',
    }),
  ];
  const mismatch = buildPlayVsInstructionsReport(mismatchedMatches, mkTactic());
  assert.equal(mismatch.overallStatus, 'mismatch');
  assert.ok(mismatch.checks.some((c) => c.id === 'possession' && c.status === 'mismatch'));
  assert.ok(mismatch.checks.some((c) => c.id === 'attack' && c.status === 'mismatch'));
  assert.ok(mismatch.checks.some((c) => c.id === 'defence' && c.status === 'mismatch'));
  assert.ok(mismatch.checks.some((c) => c.id === 'balance' && c.status === 'mismatch'));
});

test('buildPlayVsInstructionsReport handles direct and cautious instructions cleanly', () => {
  const directTactic = mkTactic({
    mentality: 'Cautious',
    teamInstructions: {
      inPossession: ['Pass Into Space'],
      inTransition: [],
      outOfPossession: [],
      mentality: 'Cautious',
      passingDirectness: 'More Direct',
      pressingIntensity: 'Standard',
    },
  });
  const matches = [
    mkMatch({ possession: 60, shotsFor: '7 (2)', xGFor: 0.65, xGAgainst: 1.35 }),
    mkMatch({ possession: 61, shotsFor: '8 (3)', xGFor: 0.7, xGAgainst: 1.3 }),
    mkMatch({ possession: 59, shotsFor: '8 (2)', xGFor: 0.6, xGAgainst: 1.3 }),
  ];
  const report = buildPlayVsInstructionsReport(matches, directTactic);
  assert.equal(report.overallStatus, 'mismatch');
  assert.ok(report.checks.some((c) => c.id === 'possession' && c.status === 'drifting'));
});

test('buildThreeTierSquadDepth assigns First Choice, Backup, Development and formats Analyst summary', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'gk1',
      name: 'Starter GK',
      position: 'GK',
      age: 27,
      ability: 3.5,
      potential: 3.5,
    }),
    mkPlayer({
      id: 'gk2',
      name: 'Backup GK',
      position: 'GK',
      age: 25,
      ability: 2.5,
      potential: 2.5,
    }),
    mkPlayer({
      id: 'gk3',
      name: 'Youth GK',
      position: 'GK',
      age: 19,
      ability: 2.0,
      potential: 4.0,
    }),
    mkPlayer({ id: 'rb1', name: 'Only RB', position: 'DR', age: 26, ability: 3.0, potential: 3.0 }),
    mkPlayer({
      id: 'st1',
      name: 'Starter ST',
      position: 'STC',
      age: 28,
      ability: 4.0,
      potential: 4.0,
    }),
    mkPlayer({
      id: 'st2',
      name: 'Veteran ST',
      position: 'STC',
      age: 31,
      ability: 3.0,
      potential: 3.0,
    }),
  ];

  const depth = buildThreeTierSquadDepth(squad);
  assert.equal(depth.rows.length, 8);

  const gk = depth.rows.find((r) => r.code === 'GK')!;
  assert.equal(gk.verdict, 'strong');
  assert.equal(gk.firstChoice?.name, 'Starter GK');
  assert.equal(gk.backup?.name, 'Backup GK');
  assert.equal(gk.development?.name, 'Youth GK');

  const rb = depth.rows.find((r) => r.code === 'RB')!;
  assert.equal(rb.verdict, 'thin_backup');
  assert.equal(rb.totalOptions, 1);

  const st = depth.rows.find((r) => r.code === 'ST')!;
  assert.equal(st.verdict, 'no_youth');

  const lb = depth.rows.find((r) => r.code === 'LB')!;
  assert.equal(lb.verdict, 'gap');

  const analystText = formatThreeTierDepthForAnalyst(depth);
  assert.match(analystText, /3-TIER SQUAD DEPTH VERDICTS/);
  assert.match(analystText, /GK \[3-Tier Strong\]: 1st=Starter GK/);
  assert.match(analystText, /LB \[Priority Gap\]: 1st=NONE/);
});

test('buildThreeTierSquadDepth maps AM (C) to AMW without colliding with CM and parses compound FM strings', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({ id: 'amc1', name: 'Number Ten', position: 'AM (C)', ability: 4.0 }),
    mkPlayer({ id: 'mc1', name: 'Central Mid', position: 'M (C)', ability: 3.5 }),
    mkPlayer({ id: 'wbl1', name: 'Left Wing-Back', position: 'D/WB (L)', ability: 3.5 }),
    mkPlayer({ id: 'cb1', name: 'Centre Back', position: 'D (C)', ability: 3.5 }),
    mkPlayer({ id: 'st1', name: 'Striker', position: 'ST (C)', ability: 3.5 }),
  ];

  const depth = buildThreeTierSquadDepth(squad);
  const cm = depth.rows.find((r) => r.code === 'CM')!;
  const amw = depth.rows.find((r) => r.code === 'AMW')!;
  const lb = depth.rows.find((r) => r.code === 'LB')!;
  const cb = depth.rows.find((r) => r.code === 'CB')!;
  const st = depth.rows.find((r) => r.code === 'ST')!;

  assert.equal(amw.totalOptions, 1);
  assert.equal(amw.firstChoice?.name, 'Number Ten');
  assert.equal(cm.totalOptions, 1);
  assert.equal(cm.firstChoice?.name, 'Central Mid');
  assert.equal(lb.firstChoice?.name, 'Left Wing-Back');
  assert.equal(cb.firstChoice?.name, 'Centre Back');
  assert.equal(st.firstChoice?.name, 'Striker');
});

test('R335: buildThreeTierSquadDepth classifies multi-position players by primary position order and ignores empty/unknown positions', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({ id: 'havertz', name: 'Kai Havertz', position: 'ST (C), AM (C)', ability: 4.0 }),
    mkPlayer({
      id: 'martinelli',
      name: 'Gabriel Martinelli',
      position: 'AM (L), ST (C)',
      ability: 4.0,
    }),
    mkPlayer({ id: 'nwaneri', name: 'Ethan Nwaneri', position: 'AM (RC), M (C)', ability: 3.5 }),
    mkPlayer({ id: 'empty', name: 'Empty Position', position: '', ability: 3.0 }),
    mkPlayer({ id: 'unknown', name: 'Unknown Position', position: 'UNKNOWN', ability: 3.0 }),
  ];

  const depth = buildThreeTierSquadDepth(squad);
  const st = depth.rows.find((r) => r.code === 'ST')!;
  const amw = depth.rows.find((r) => r.code === 'AMW')!;
  const cm = depth.rows.find((r) => r.code === 'CM')!;

  assert.equal(st.totalOptions, 1);
  assert.equal(st.firstChoice?.name, 'Kai Havertz');
  assert.equal(amw.totalOptions, 2);
  assert.equal(amw.firstChoice?.name, 'Gabriel Martinelli');
  assert.equal(amw.backup?.name, 'Ethan Nwaneri');
  assert.equal(cm.totalOptions, 0);
  assert.equal(
    depth.rows.reduce((sum, row) => sum + row.totalOptions, 0),
    3,
  );
});

test('R332: buildPlayVsInstructionsReport parses numeric shotsFor and shotsAgainst (including 0 and NaN) without throwing', () => {
  const matches = [
    mkMatch({
      shotsFor: 16 as unknown as string,
      shotsAgainst: 6 as unknown as string,
    }),
    mkMatch({
      shotsFor: 14 as unknown as string,
      shotsAgainst: 0 as unknown as string,
    }),
    mkMatch({
      shotsFor: 12 as unknown as string,
      shotsAgainst: Number.NaN as unknown as string,
    }),
  ];

  const report = buildPlayVsInstructionsReport(matches, mkTactic());
  assert.equal(report.hasEnoughData, true);
  assert.equal(report.sampleSize, 3);
  assert.equal(report.avgShotsFor, 14);
  assert.equal(report.avgShotsAgainst, 3);
});

test('R705: buildPlayVsInstructionsReport classifies Trigger Press Less/Much Less Often as low press without false high-press mismatches', () => {
  const matches = [mkMatch(), mkMatch(), mkMatch()];
  const lowPressSquad = [
    mkPlayer({
      id: 'lp1',
      name: 'Low Presser 1',
      minutes: 540,
      pressuresAttempted: 10,
      pressuresCompleted: 4,
      pressuresPer90: 1.6,
      pressureSuccessPct: 40,
    }),
    mkPlayer({
      id: 'lp2',
      name: 'Low Presser 2',
      minutes: 540,
      pressuresAttempted: 10,
      pressuresCompleted: 4,
      pressuresPer90: 1.6,
      pressureSuccessPct: 40,
    }),
    mkPlayer({
      id: 'lp3',
      name: 'Low Presser 3',
      minutes: 540,
      pressuresAttempted: 10,
      pressuresCompleted: 4,
      pressuresPer90: 1.6,
      pressureSuccessPct: 40,
    }),
  ];

  for (const pressingIntensity of ['Trigger Press Less Often', 'Trigger Press Much Less Often']) {
    const tactic = mkTactic({
      mentality: 'Balanced',
      teamInstructions: {
        inPossession: [],
        inTransition: [],
        outOfPossession: [pressingIntensity],
        mentality: 'Balanced',
        passingDirectness: '',
        pressingIntensity,
      },
    });
    const report = buildPlayVsInstructionsReport(matches, tactic, lowPressSquad);
    const pressingCheck = report.checks.find((c) => c.id === 'pressing');
    assert.ok(pressingCheck, `Expected pressing check for ${pressingIntensity}`);
    assert.equal(
      pressingCheck.status,
      'aligned',
      `Expected aligned (not mismatch) for ${pressingIntensity} with 1.6/90 squad pressing`,
    );
    assert.doesNotMatch(pressingCheck.verdict, /asked for a high press/i);
  }
});

test('R705: buildPlayVsInstructionsReport reads inTransition Counter-Press/Regroup and inPossession Play Through Press', () => {
  const lowPressSquad = [
    mkPlayer({
      id: 't1',
      name: 'Trans 1',
      minutes: 540,
      pressuresAttempted: 10,
      pressuresCompleted: 4,
      pressuresPer90: 1.6,
      pressureSuccessPct: 40,
    }),
    mkPlayer({
      id: 't2',
      name: 'Trans 2',
      minutes: 540,
      pressuresAttempted: 10,
      pressuresCompleted: 4,
      pressuresPer90: 1.6,
      pressureSuccessPct: 40,
    }),
    mkPlayer({
      id: 't3',
      name: 'Trans 3',
      minutes: 540,
      pressuresAttempted: 10,
      pressuresCompleted: 4,
      pressuresPer90: 1.6,
      pressureSuccessPct: 40,
    }),
  ];
  const highPressSquad = lowPressSquad.map((p) => ({
    ...p,
    pressuresAttempted: 45,
    pressuresCompleted: 20,
    pressuresPer90: 7.5,
    pressureSuccessPct: 44,
  }));

  const matches = [mkMatch(), mkMatch(), mkMatch()];

  // Counter-Press in inTransition activates high-press check even without pressingIntensity
  const cpTactic = mkTactic({
    mentality: 'Balanced',
    teamInstructions: {
      inPossession: [],
      inTransition: ['Counter-Press'],
      outOfPossession: [],
      mentality: 'Balanced',
      passingDirectness: '',
      pressingIntensity: '',
    },
  });
  const cpReport = buildPlayVsInstructionsReport(matches, cpTactic, lowPressSquad);
  const cpPressCheck = cpReport.checks.find((c) => c.id === 'pressing');
  assert.ok(cpPressCheck);
  assert.equal(cpPressCheck.status, 'mismatch');
  assert.match(cpPressCheck.verdict, /asked for a high press/i);

  // Regroup in inTransition activates low-press check
  const regroupTactic = mkTactic({
    mentality: 'Balanced',
    teamInstructions: {
      inPossession: [],
      inTransition: ['Regroup'],
      outOfPossession: [],
      mentality: 'Balanced',
      passingDirectness: '',
      pressingIntensity: '',
    },
  });
  const regroupReport = buildPlayVsInstructionsReport(matches, regroupTactic, highPressSquad);
  const regroupPressCheck = regroupReport.checks.find((c) => c.id === 'pressing');
  assert.ok(regroupPressCheck);
  assert.equal(regroupPressCheck.status, 'drifting');
  assert.match(regroupPressCheck.verdict, /conservative press/i);

  // Play Through Press in inPossession activates short build-up control check
  const ptpTactic = mkTactic({
    mentality: 'Balanced',
    teamInstructions: {
      inPossession: ['Play Through Press'],
      inTransition: [],
      outOfPossession: [],
      mentality: 'Balanced',
      passingDirectness: '',
      pressingIntensity: '',
    },
  });
  const lowPossMatches = [
    mkMatch({ possession: 42, passCompletion: 74 }),
    mkMatch({ possession: 43, passCompletion: 75 }),
    mkMatch({ possession: 41, passCompletion: 73 }),
  ];
  const ptpReport = buildPlayVsInstructionsReport(lowPossMatches, ptpTactic);
  const possCheck = ptpReport.checks.find((c) => c.id === 'possession');
  assert.ok(possCheck);
  assert.equal(possCheck.instructionLabel, 'Control / Short build-up');
  assert.equal(possCheck.status, 'mismatch');
  assert.match(possCheck.verdict, /shorter control/i);
});

test('R737: buildThreeTierSquadDepth and formatThreeTierDepthForAnalyst guard U22 slots against invalid/zero ages', () => {
  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'st1',
      name: 'Starter ST',
      position: 'STC',
      age: 27,
      ability: 4.0,
      potential: 4.0,
    }),
    mkPlayer({
      id: 'st2',
      name: 'Backup ST',
      position: 'STC',
      age: 29,
      ability: 3.0,
      potential: 3.0,
    }),
    mkPlayer({
      id: 'st3',
      name: 'Zero Age ST',
      position: 'STC',
      age: 0,
      ability: 2.5,
      potential: 4.5,
    }),
    mkPlayer({
      id: 'st4',
      name: 'Neg Age ST',
      position: 'STC',
      age: -2,
      ability: 2.0,
      potential: 4.5,
    }),
    mkPlayer({
      id: 'st5',
      name: 'NaN Age ST',
      position: 'STC',
      age: Number.NaN,
      ability: 1.5,
      potential: 4.5,
    }),
    mkPlayer({
      id: 'gk1',
      name: 'Starter GK',
      position: 'GK',
      age: 28,
      ability: 4.0,
      potential: 4.0,
    }),
    mkPlayer({
      id: 'gk2',
      name: 'Zero Age Backup GK',
      position: 'GK',
      age: 0,
      ability: 3.0,
      potential: 4.0,
    }),
    mkPlayer({
      id: 'rb1',
      name: 'Starter RB',
      position: 'DR',
      age: 27,
      ability: 4.0,
      potential: 4.0,
    }),
    mkPlayer({
      id: 'rb2',
      name: 'Backup RB',
      position: 'DR',
      age: 25,
      ability: 3.0,
      potential: 3.0,
    }),
    mkPlayer({
      id: 'rb3',
      name: 'Zero Age RB',
      position: 'DR',
      age: 0,
      ability: 2.5,
      potential: 4.0,
    }),
    mkPlayer({
      id: 'rb4',
      name: 'Youth RB',
      position: 'DR',
      age: 19,
      ability: 2.0,
      potential: 4.0,
    }),
  ];

  const depth = buildThreeTierSquadDepth(squad);
  const st = depth.rows.find((r) => r.code === 'ST')!;
  assert.equal(st.verdict, 'no_youth');
  assert.equal(st.development, null);

  const gk = depth.rows.find((r) => r.code === 'GK')!;
  assert.equal(gk.verdict, 'no_youth');
  assert.equal(gk.backup?.name, 'Zero Age Backup GK');
  assert.equal(gk.development, null);

  const rb = depth.rows.find((r) => r.code === 'RB')!;
  assert.equal(rb.verdict, 'strong');
  assert.equal(rb.development?.name, 'Youth RB');
  assert.equal(rb.development?.age, 19);

  const analystText = formatThreeTierDepthForAnalyst(depth);
  assert.doesNotMatch(analystText, /\b0y\b/);
  assert.match(analystText, /Youth RB \(DR, 19y, 4\.0★ pot\)/);

  // Even if a pre-built summary manually carries a 0-age development slot, formatter omits 0y
  const syntheticSummary = {
    ...depth,
    rows: depth.rows.map((r) =>
      r.code === 'ST'
        ? {
            ...r,
            development: {
              playerId: 'synthetic-zero',
              name: 'Unknown Dev',
              position: 'STC',
              age: 0,
              ability: 2.0,
              potential: 4.0,
            },
          }
        : r,
    ),
  };
  const syntheticAnalystText = formatThreeTierDepthForAnalyst(syntheticSummary);
  assert.doesNotMatch(syntheticAnalystText, /\b0y\b/);
  assert.match(syntheticAnalystText, /Unknown Dev \(STC, 4\.0★ pot\)/);
});
