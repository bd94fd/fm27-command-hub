/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import type { ActiveSuspensionRecord } from '../types/fmSave';
import { evaluatePlayerForSlot, type SolvedSlot } from './bestXiSolver';
import {
  abbreviatePitchRole,
  buildPitchTileLensBadge,
  findPositionCoverPlayers,
} from './pitchLensHelpers';

test('R682: abbreviatePitchRole maps canonical FM27 IP/OOP roles unambiguously', () => {
  assert.equal(abbreviatePitchRole('Inside Full-Back'), 'IFB');
  assert.equal(abbreviatePitchRole('Playmaking Wing-Back'), 'PWB');
  assert.equal(abbreviatePitchRole('Target Centre Forward'), 'TCF');
  assert.equal(abbreviatePitchRole('Tracking Centre Forward'), 'TrCF');
  assert.equal(abbreviatePitchRole('Central Outlet Attacking Midfielder'), 'COAM');
  assert.equal(abbreviatePitchRole('Screening Central Midfielder'), 'SCM');
  assert.equal(abbreviatePitchRole('False Nine'), 'F9');
});

test('R705: abbreviatePitchRole returns canonical FM27 codes without legacy BPD or IP/OOP collisions', () => {
  assert.equal(abbreviatePitchRole('Ball-Playing Centre-Back', 'ip'), 'BPCB');
  assert.equal(abbreviatePitchRole('Advanced Wing-Back', 'ip'), 'AWB');
  assert.equal(abbreviatePitchRole('Second Striker', 'ip'), 'SS');
  assert.equal(abbreviatePitchRole('Holding Full-Back', 'oop'), 'HFB');
  assert.equal(abbreviatePitchRole('Holding Wing-Back', 'oop'), 'HWB');
  assert.equal(abbreviatePitchRole('Pressing Wing-Back', 'oop'), 'PrWB');
  assert.equal(abbreviatePitchRole('Inside Outlet Winger', 'oop'), 'IOW');
  assert.equal(abbreviatePitchRole('Playmaking Winger', 'ip'), 'PW');
  assert.equal(abbreviatePitchRole('Wide Midfielder', 'ip'), 'WM');
  assert.equal(abbreviatePitchRole('Tracking Wide Midfielder', 'oop'), 'TWM');
  assert.equal(abbreviatePitchRole('Wide Outlet Wide Midfielder', 'oop'), 'WOWM');
  assert.equal(abbreviatePitchRole('Central Outlet Centre Forward', 'oop'), 'COCF');
  assert.equal(abbreviatePitchRole('Splitting Outlet Centre Forward', 'oop'), 'SOCF');
  // Fallback acronyms for custom/unknown role strings
  assert.equal(abbreviatePitchRole('Custom Box Runner'), 'CBR');
  assert.equal(abbreviatePitchRole('Sweeper'), 'SWEE');
});

test('R738: findPositionCoverPlayers excludes wrong-flank players without positionRatings', () => {
  const makeWideDefender = (id: string, name: string, position: string): PlayerRecord => ({
    id,
    number: 2,
    name,
    age: 24,
    position,
    nation: 'England',
    personality: 'Balanced',
    ipRole: 'Full-Back',
    oopRole: 'Full-Back',
    ability: 3.5,
    potential: 4.0,
    wagePw: 12_000,
    expires: '30/06/2029',
    status: 'Starter',
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 0,
    xG: 0.4,
    xGPer90: 0.04,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.15,
    drbPer90: 1.2,
    prPassesPer90: 4.0,
    hdrPct: 55,
    tckPct: 75,
    intPer90: 1.5,
    notes: '',
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      workRate: 15,
      tackling: 15,
      marking: 15,
      positioning: 14,
      anticipation: 14,
      concentration: 14,
      crossing: 15,
      dribbling: 14,
      passing: 14,
      firstTouch: 14,
      technique: 14,
      decisions: 14,
      offTheBall: 14,
    },
  });

  const starterRb = makeWideDefender('rb-starter', 'Starter RB', 'D (R)');
  const backupRb = makeWideDefender('rb-backup', 'Natural Backup RB', 'D (R)');
  const pureLb = makeWideDefender('lb-only', 'Pure Left Back', 'D (L)');

  const rbSlot: SolvedSlot = {
    slotId: 'DR',
    label: 'RB',
    positionGroup: 'Full-Back / Wing-Back',
    flank: 'R',
    x: 82,
    y: 72,
    ipRole: 'Full-Back',
    oopRole: 'Full-Back',
    player: starterRb,
    ipFitPct: 82,
    oopFitPct: 82,
    combinedFitPct: 82,
    isNaturalPosition: true,
    warnings: [],
  };

  const cover = findPositionCoverPlayers([starterRb, backupRb, pureLb], rbSlot);
  assert.deepEqual(
    cover.map((c) => c.player.id),
    ['rb-backup'],
    'Pure D (L) without positionRatings must be excluded from RB cover list',
  );
});

test('R750: buildPitchTileLensBadge status lens surfaces active competition suspensions', () => {
  const starter: PlayerRecord = {
    id: 'sus-1',
    number: 6,
    name: 'Joren Peeters',
    age: 25,
    position: 'DM (C)',
    nation: 'BEL',
    personality: 'Resolute',
    ipRole: 'Defensive Midfielder',
    oopRole: 'Screening Defensive Midfielder',
    ability: 3.5,
    potential: 3.5,
    wagePw: 1200,
    expires: '2028-06-30',
    status: 'Starter',
    apps: '14',
    minutes: 1200,
    rating: 7.1,
    goals: 1,
    xG: 0.8,
    xGPer90: 0.06,
    assists: 2,
    xA: 1.5,
    xAPer90: 0.11,
    drbPer90: 0.8,
    prPassesPer90: 5.2,
    hdrPct: 62,
    tckPct: 79,
    intPer90: 2.3,
    notes: '',
    sharpness: 92,
    attributes: {},
  };
  const slot: SolvedSlot = {
    slotId: 'DM',
    label: 'DM',
    positionGroup: 'Defensive Midfielder',
    flank: 'C',
    x: 50,
    y: 62,
    ipRole: 'Defensive Midfielder',
    oopRole: 'Screening Defensive Midfielder',
    player: starter,
    ipFitPct: 84,
    oopFitPct: 82,
    combinedFitPct: 83,
    isNaturalPosition: true,
    warnings: [],
  };
  const suspensions: ActiveSuspensionRecord[] = [
    {
      playerUid: 6001,
      playerName: 'Joren Peeters',
      competitionName: 'Challenger Pro League',
      scope: 'league',
      matchesRemaining: 1,
      reason: 'Yellow card accumulation',
    },
  ];

  const badge = buildPitchTileLensBadge(
    'status',
    slot,
    'combined',
    undefined,
    suspensions,
    'Challenger Pro League',
  );
  assert.equal(badge.text, 'SUS');
  assert.equal(badge.tone, 'rose');
  assert.equal(badge.ariaLabel, 'Suspended for next match');
});

test('R782: findPositionCoverPlayers excludes loaned-out players, keeps loaned-in players, and matches evaluatePlayerForSlot under customRoleWeights', () => {
  const makeStriker = (
    id: string,
    name: string,
    attrs: Record<string, number>,
    overrides: Partial<PlayerRecord> = {},
  ): PlayerRecord => ({
    id,
    number: 9,
    name,
    age: 23,
    position: 'ST (C)',
    positionRatings: { ST: 20 },
    nation: 'BEL',
    personality: 'Balanced',
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Centre Forward',
    ability: 3.5,
    potential: 4.0,
    wagePw: 2000,
    expires: '2029-06-30',
    status: 'Rotation',
    apps: '8',
    minutes: 500,
    rating: 7.0,
    goals: 3,
    xG: 2.5,
    xGPer90: 0.45,
    assists: 1,
    xA: 0.8,
    xAPer90: 0.14,
    drbPer90: 1.0,
    prPassesPer90: 2.0,
    hdrPct: 55,
    tckPct: 50,
    intPer90: 0.5,
    notes: '',
    attributes: attrs,
    ...overrides,
  });

  const starter = makeStriker('st-starter', 'Starter ST', {
    pace: 15,
    acceleration: 15,
    finishing: 15,
    offTheBall: 15,
    composure: 14,
  });
  const loanedOutFlagged: PlayerRecord = Object.assign(
    makeStriker(
      'st-loan-out-1',
      'Loaned Out Flagged',
      { pace: 18, acceleration: 18, finishing: 18, offTheBall: 18 },
      { onLoan: true },
    ),
    { isLoanedOut: true },
  );
  const loanedOutInferred = makeStriker(
    'st-loan-out-2',
    'Loaned Out Inferred',
    { pace: 18, acceleration: 18, finishing: 18, offTheBall: 18 },
    { onLoan: true, ownerTeamType: 0, teamType: 5 },
  );
  const loanedIn = makeStriker(
    'st-loan-in',
    'Incoming Loanee',
    {
      pace: 11,
      acceleration: 11,
      finishing: 11,
      offTheBall: 11,
      jumpingReach: 20,
      strength: 20,
      heading: 20,
    },
    {
      onLoan: true,
      loanDetails: {
        parentClub: 'Parent FC',
        parentClubUid: 77,
        loanStart: null,
        loanEnd: null,
        loanMonthsLeft: 8,
        parentWagePw: 2000,
        borrowerWagePw: 1000,
        wageSharePct: 50,
      },
    },
  );
  const permanentBackup = makeStriker('st-perm', 'Permanent Backup', {
    pace: 18,
    acceleration: 18,
    finishing: 18,
    offTheBall: 18,
    jumpingReach: 6,
    strength: 6,
    heading: 6,
  });

  const slot: SolvedSlot = {
    slotId: 'ST',
    label: 'ST',
    positionGroup: 'Striker',
    flank: 'C',
    x: 50,
    y: 16,
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Centre Forward',
    player: starter,
    ipFitPct: 80,
    oopFitPct: 80,
    combinedFitPct: 80,
    isNaturalPosition: true,
    warnings: [],
  };

  const customRoleWeights = {
    'in::Channel Forward': {
      jumpingReach: 5,
      strength: 5,
      heading: 5,
      pace: 0,
      acceleration: 0,
      finishing: 0,
      offTheBall: 0,
    },
    'out::Pressing Centre Forward': {
      jumpingReach: 5,
      strength: 5,
      heading: 5,
      pace: 0,
      acceleration: 0,
      workRate: 0,
      stamina: 0,
      aggression: 0,
    },
  };

  const cover = findPositionCoverPlayers(
    [starter, loanedOutFlagged, loanedOutInferred, loanedIn, permanentBackup],
    slot,
    customRoleWeights,
  );

  assert.deepEqual(
    cover.map((c) => c.player.id),
    ['st-loan-in', 'st-perm'],
    'Outgoing loaned-out players must be excluded while incoming loaned-in and permanent backups remain eligible',
  );

  const expectedLoanedIn = evaluatePlayerForSlot(
    loanedIn,
    slot.positionGroup,
    slot.ipRole,
    slot.oopRole,
    slot.flank,
    customRoleWeights,
  );
  assert.equal(cover[0]?.combinedFitPct, expectedLoanedIn.combinedFitPct);
});

test('R860: buildPitchTileLensBadge uses combinedFitPct for combined phase tone while preserving ip, oop, and unassigned tones', () => {
  const player: PlayerRecord = {
    id: 'p-fit',
    number: 10,
    name: 'Split Fit Midfielder',
    age: 24,
    position: 'M (C)',
    nation: 'ENG',
    personality: 'Balanced',
    ipRole: 'Advanced Playmaker',
    oopRole: 'Pressing Central Midfielder',
    ability: 3.5,
    potential: 4.0,
    wagePw: 5000,
    expires: '2029-06-30',
    status: 'Starter',
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 2,
    xG: 1.2,
    xGPer90: 0.12,
    assists: 4,
    xA: 2.5,
    xAPer90: 0.25,
    drbPer90: 1.5,
    prPassesPer90: 6.0,
    hdrPct: 50,
    tckPct: 65,
    intPer90: 1.2,
    notes: '',
    attributes: {},
  };
  const slot: SolvedSlot = {
    slotId: 'MC',
    label: 'CM',
    positionGroup: 'Central Midfielder',
    flank: 'C',
    x: 50,
    y: 50,
    ipRole: 'Advanced Playmaker',
    oopRole: 'Pressing Central Midfielder',
    player,
    ipFitPct: 86,
    oopFitPct: 70,
    combinedFitPct: 58,
    isNaturalPosition: true,
    warnings: [],
  };

  assert.equal(buildPitchTileLensBadge('roles', slot, 'combined').tone, 'amber');
  assert.equal(buildPitchTileLensBadge('roles', slot, 'ip').tone, 'emerald');
  assert.equal(buildPitchTileLensBadge('roles', slot, 'oop').tone, 'sky');
  assert.equal(
    buildPitchTileLensBadge('roles', { ...slot, player: null }, 'combined').tone,
    'slate',
  );
});
