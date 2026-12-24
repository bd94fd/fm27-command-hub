import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FORMATION_PRESETS,
  solveBestXi,
  type FormationPresetKey,
  type SolvedSlot,
} from './bestXiSolver.ts';
import { analyzeRestDefenseMatrix } from './restDefenseEngine.ts';
import { buildPitchTileLensBadge } from './pitchLensHelpers.ts';
import {
  applyGamePhaseToNodes,
  buildCombinedTransitionVectors,
  buildOpponentMarkers,
  computeContinuousPhaseShift,
  computeGamePhaseVerticalShift,
  computeHorizontalBallShift,
  countOpponentsInLane,
  DEFAULT_BALL_POSITION,
  ENGAGE_LINE_Y,
  GAME_PHASE_STAGES,
  getBallPresetYForStage,
  getOpponentBlockLabel,
  OPPONENT_BLOCK_HEIGHTS,
  OPPONENT_FORMATION_PRESETS,
  resolveHorizontalLaneForX,
  resolveLineOfEngagementFromInstructions,
  resolvePressingIntensityFromInstructions,
  resolveStageFromBallY,
  simulateBallPhaseScene,
} from './pitchOverlayEngine.ts';
import { RoleWeightEditorDrawer } from '../components/pitch/RoleWeightEditorDrawer.tsx';
import { DEFAULT_ROLE_WEIGHT_PROFILE_ID } from './roleWeightProfilesSchema.ts';
import { InteractivePitchBuilder } from '../components/InteractivePitchBuilder.tsx';
import { PitchInspectStrip } from '../components/PitchInspectStrip.tsx';
import type { PlayerRecord } from '../types/fm27.ts';

function makePlayer(id: string, name: string, position: string): PlayerRecord {
  return {
    id,
    name,
    number: 9,
    position,
    apps: '12',
    minutes: 1080,
    rating: 7.2,
    goals: 4,
    xG: 3.6,
    xGPer90: 0.3,
    assists: 3,
    xA: 2.5,
    xAPer90: 0.21,
    drbPer90: 1.4,
    prPassesPer90: 3.1,
    hdrPct: 58,
    intPer90: 1.3,
    tckPct: 72,
    personality: 'Resolute',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    wagePw: 1200,
    expires: '2028-06-30',
    nation: 'ENG',
    status: 'Starter',
    sharpness: 90,
    ipRole: 'Full-Back',
    oopRole: 'Holding Full-Back',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 13,
      strength: 13,
      passing: 14,
      finishing: 12,
      tackling: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 13,
      firstTouch: 13,
      determination: 14,
      positioning: 13,
    },
  };
}

const TEST_SQUAD: PlayerRecord[] = [
  makePlayer('1', 'Bart Verbruggen', 'GK'),
  makePlayer('2', 'Joel Veltman', 'D (R)'),
  makePlayer('3', 'Jan Paul van Hecke', 'D (C)'),
  makePlayer('4', 'Lewis Dunk', 'D (C)'),
  makePlayer('5', 'Pervis Estupinan', 'D/WB (L)'),
  makePlayer('6', 'Mats Wieffer', 'DM'),
  makePlayer('7', 'Carlos Baleba', 'M (C)'),
  makePlayer('8', 'Matt O Riley', 'M (C)'),
  makePlayer('9', 'Georginio Rutter', 'AM (R)'),
  makePlayer('10', 'Kaoru Mitoma', 'AM (L)'),
  makePlayer('11', 'Matteo Rossi', 'ST (C)'),
];

test('R372: computeGamePhaseVerticalShift returns deterministic role-aware shifts across all position groups', () => {
  const roleCases: Array<[string, string, string]> = [
    ['Goalkeeper', 'Ball-Playing Goalkeeper', 'Sweeper Keeper'],
    ['Goalkeeper', 'No-Nonsense Goalkeeper', 'Line-Holding Keeper'],
    ['Centre-Back', 'Ball-Playing Centre-Back', 'Covering Centre-Back'],
    ['Centre-Back', 'Centre-Back', 'Stopping Centre-Back'],
    ['Full-Back / Wing-Back', 'Wing-Back', 'Holding Full-Back'],
    ['Full-Back / Wing-Back', 'Inside Full-Back', 'Holding Full-Back'],
    ['Full-Back / Wing-Back', 'Full-Back', 'Pressing Full-Back'],
    ['Defensive Midfielder', 'Half-Back', 'Screening Defensive Midfielder'],
    ['Defensive Midfielder', 'Defensive Midfielder', 'Screening Defensive Midfielder'],
    ['Central Midfielder', 'Box-to-Box Midfielder', 'Pressing Central Midfielder'],
    ['Central Midfielder', 'Midfield Playmaker', 'Screening Central Midfielder'],
    ['Attacking Midfielder', 'Attacking Midfielder', 'Tracking Attacking Midfielder'],
    ['Attacking Midfielder', 'Second Striker', 'Pressing Attacking Midfielder'],
    ['Wide Midfielder / Winger', 'Inside Forward', 'Tracking Winger'],
    ['Wide Midfielder / Winger', 'Wide Playmaker', 'Wide Outlet Winger'],
    ['Striker', 'Deep-Lying Forward', 'Pressing Forward'],
    ['Striker', 'Channel Forward', 'Central Outlet Centre Forward'],
  ];

  for (const [positionGroup, ipRole, oopRole] of roleCases) {
    const buildUp = computeGamePhaseVerticalShift({ positionGroup, ipRole, oopRole }, 'build-up');
    const midfield = computeGamePhaseVerticalShift({ positionGroup, ipRole, oopRole }, 'midfield');
    const finalThird = computeGamePhaseVerticalShift(
      { positionGroup, ipRole, oopRole },
      'final-third',
    );
    assert.equal(midfield, 0, `${positionGroup} / ${ipRole} midfield must be 0`);
    assert.ok(buildUp > 0, `${positionGroup} / ${ipRole} build-up must shift deeper (> 0)`);
    assert.ok(finalThird < 0, `${positionGroup} / ${ipRole} final-third must push higher (< 0)`);
  }

  // Attacking wing-back pushes further in final third than inside full-back
  const wbFinal = computeGamePhaseVerticalShift(
    { positionGroup: 'Full-Back / Wing-Back', ipRole: 'Wing-Back', oopRole: 'Holding Full-Back' },
    'final-third',
  );
  const ifbFinal = computeGamePhaseVerticalShift(
    {
      positionGroup: 'Full-Back / Wing-Back',
      ipRole: 'Inside Full-Back',
      oopRole: 'Holding Full-Back',
    },
    'final-third',
  );
  assert.ok(
    wbFinal < ifbFinal,
    'Wing-Back should push higher in Final Third than Inside Full-Back',
  );

  // R393: OOP Sweeper Keeper with non-ball-playing IP role still receives sweeper shift
  const oopSweeperBuildUp = computeGamePhaseVerticalShift(
    {
      positionGroup: 'Goalkeeper',
      ipRole: 'No-Nonsense Goalkeeper',
      oopRole: 'Sweeper Keeper',
    },
    'build-up',
  );
  const oopSweeperFinal = computeGamePhaseVerticalShift(
    {
      positionGroup: 'Goalkeeper',
      ipRole: 'No-Nonsense Goalkeeper',
      oopRole: 'Sweeper Keeper',
    },
    'final-third',
  );
  const lineHolderBuildUp = computeGamePhaseVerticalShift(
    {
      positionGroup: 'Goalkeeper',
      ipRole: 'No-Nonsense Goalkeeper',
      oopRole: 'Line-Holding Keeper',
    },
    'build-up',
  );
  const lineHolderFinal = computeGamePhaseVerticalShift(
    {
      positionGroup: 'Goalkeeper',
      ipRole: 'No-Nonsense Goalkeeper',
      oopRole: 'Line-Holding Keeper',
    },
    'final-third',
  );
  assert.equal(oopSweeperBuildUp, 1);
  assert.equal(oopSweeperFinal, -6);
  assert.equal(lineHolderBuildUp, 2);
  assert.equal(lineHolderFinal, -3);
});

test('R372: applyGamePhaseToNodes keeps all 7 FORMATION_PRESETS within pitch bounds across all 3 game phases', () => {
  const shapes = Object.keys(FORMATION_PRESETS) as FormationPresetKey[];
  assert.equal(shapes.length, 7);
  assert.equal(GAME_PHASE_STAGES.length, 3);

  for (const shape of shapes) {
    const solved = solveBestXi(TEST_SQUAD, { shape });
    const matrix = analyzeRestDefenseMatrix(solved.startingXI, shape);
    const buildUp = applyGamePhaseToNodes(matrix.nodes, 'build-up');
    const midfield = applyGamePhaseToNodes(matrix.nodes, 'midfield');
    const finalThird = applyGamePhaseToNodes(matrix.nodes, 'final-third');

    assert.equal(buildUp.length, 11);
    assert.equal(midfield.length, 11);
    assert.equal(finalThird.length, 11);

    for (let i = 0; i < 11; i++) {
      for (const coords of [buildUp[i], midfield[i], finalThird[i]]) {
        assert.ok(
          coords.ipY >= 8 && coords.ipY <= 92,
          `${shape} ${coords.slotId} ipY out of bounds`,
        );
        assert.ok(
          coords.oopY >= 8 && coords.oopY <= 92,
          `${shape} ${coords.slotId} oopY out of bounds`,
        );
        assert.ok(
          coords.restY >= 8 && coords.restY <= 92,
          `${shape} ${coords.slotId} restY out of bounds`,
        );
      }
      assert.ok(
        finalThird[i].ipY <= midfield[i].ipY && midfield[i].ipY <= buildUp[i].ipY,
        `${shape} ${midfield[i].slotId} should progress monotonically from Build-Up to Final Third`,
      );
    }
  }
});

test('R372: buildCombinedTransitionVectors computes shift distance, severity, and OOP role codes', () => {
  const solved = solveBestXi(TEST_SQUAD, {
    shape: '4-3-3 DM Wide',
    customSlots: [
      { slotId: 'DL', ipRole: 'Wing-Back', oopRole: 'Holding Full-Back' },
      { slotId: 'AML', ipRole: 'Inside Forward', oopRole: 'Tracking Winger' },
      { slotId: 'DCL', ipRole: 'Centre-Back', oopRole: 'Stopping Centre-Back' },
    ],
  });
  const matrix = analyzeRestDefenseMatrix(solved.startingXI, '4-3-3 DM Wide');
  const adjusted = applyGamePhaseToNodes(matrix.nodes, 'midfield');
  const vectors = buildCombinedTransitionVectors(adjusted, matrix.nodes);

  const lb = vectors.find((v) => v.slotId === 'DL');
  const lw = vectors.find((v) => v.slotId === 'AML');
  const lcb = vectors.find((v) => v.slotId === 'DCL');

  assert.ok(lb && lw && lcb);
  assert.equal(lb.hasShift, true);
  assert.equal(lb.severity, 'High');
  assert.match(lb.shiftLabel, /^High \(\d+m recovery\)$/);
  assert.equal(lb.oopRoleCode, 'HFB');

  assert.equal(lw.hasShift, true);
  assert.equal(lw.severity, 'High');
  assert.equal(lw.oopRoleCode, 'TW');

  assert.equal(lcb.hasShift, false);
  assert.equal(lcb.severity, 'Minimal');
  assert.equal(lcb.shiftLabel, 'Minimal (0m hold)');

  // Test Moderate severity branch (distance between 6 and 14.9)
  const moderateVectors = buildCombinedTransitionVectors(
    [
      {
        slotId: 'TEST',
        ipX: 30,
        ipY: 40,
        oopX: 30,
        oopY: 50,
        restX: 30,
        restY: 45,
        shiftY: 0,
      },
    ],
    [],
  );
  assert.equal(moderateVectors[0]?.severity, 'Moderate');
  assert.equal(moderateVectors[0]?.hasShift, true);
  assert.match(moderateVectors[0]?.shiftLabel ?? '', /^Moderate \(11m recovery\)$/);
});

test('R372: buildOpponentMarkers produces 11 inverted markers across all 5 formations and 3 block heights', () => {
  assert.equal(OPPONENT_FORMATION_PRESETS.length, 5);
  assert.equal(OPPONENT_BLOCK_HEIGHTS.length, 3);
  assert.equal(getOpponentBlockLabel('high-press'), 'High Press');
  assert.equal(getOpponentBlockLabel('mid-block'), 'Mid Block');
  assert.equal(getOpponentBlockLabel('low-block'), 'Low Block');

  for (const formation of OPPONENT_FORMATION_PRESETS) {
    const low = buildOpponentMarkers(formation, 'low-block');
    const mid = buildOpponentMarkers(formation, 'mid-block');
    const high = buildOpponentMarkers(formation, 'high-press');

    assert.equal(low.length, 11, `${formation} low-block must have 11 markers`);
    assert.equal(mid.length, 11, `${formation} mid-block must have 11 markers`);
    assert.equal(high.length, 11, `${formation} high-press must have 11 markers`);

    const midGk = mid.find((m) => m.line === 'GK');
    assert.ok(midGk && midGk.y <= 12, `${formation} inverted GK must be near top of pitch`);

    for (let i = 0; i < 11; i++) {
      assert.ok(low[i].y >= 6 && low[i].y <= 86);
      assert.ok(mid[i].y >= 6 && mid[i].y <= 86);
      assert.ok(high[i].y >= 6 && high[i].y <= 86);
      assert.ok(
        low[i].y <= mid[i].y && mid[i].y <= high[i].y,
        `${formation} ${mid[i].id} block heights must step downward monotonically`,
      );
    }
  }
});

test('R372: resolveHorizontalLaneForX and countOpponentsInLane map all 5 lanes accurately', () => {
  assert.equal(resolveHorizontalLaneForX(14), 'Left Flank');
  assert.equal(resolveHorizontalLaneForX(32), 'Left Half-Space');
  assert.equal(resolveHorizontalLaneForX(50), 'Central Zone 5');
  assert.equal(resolveHorizontalLaneForX(68), 'Right Half-Space');
  assert.equal(resolveHorizontalLaneForX(86), 'Right Flank');

  const markers442 = buildOpponentMarkers('4-4-2', 'mid-block');
  const leftFlank = countOpponentsInLane(markers442, 14, '4-4-2', 'mid-block');
  assert.equal(leftFlank.lane, 'Left Flank');
  assert.equal(leftFlank.opponentCount, 2);
  assert.equal(leftFlank.summaryLabel, '2 opponents (4-4-2 Mid Block)');

  const centerZone = countOpponentsInLane(markers442, 50, '4-4-2', 'mid-block');
  assert.equal(centerZone.lane, 'Central Zone 5');
  assert.equal(centerZone.opponentCount, 0);
  assert.equal(centerZone.summaryLabel, '0 opponents (4-4-2 Mid Block)');

  const markers532 = buildOpponentMarkers('5-3-2', 'mid-block');
  const rightFlank532 = countOpponentsInLane(markers532, 86, '5-3-2', 'mid-block');
  assert.equal(rightFlank532.opponentCount, 1);
  assert.equal(rightFlank532.summaryLabel, '1 opponent (5-3-2 Mid Block)');
});

test('R372: buildPitchTileLensBadge supports combined phase toggle', () => {
  const solved = solveBestXi(TEST_SQUAD, { shape: '4-3-3 DM Wide' });
  const slot = solved.startingXI[0];
  const badge = buildPitchTileLensBadge('roles', slot, 'combined');
  assert.ok(badge.text.length > 0);
  assert.match(badge.ariaLabel, /^Combined IP /);
});

test('R372: pitchOverlayEngine.ts contains zero retired FM24 role matchers and zero raw CA/PA', () => {
  const src = fs
    .readFileSync(path.resolve(process.cwd(), 'src/utils/pitchOverlayEngine.ts'), 'utf8')
    .toLowerCase();
  const forbidden = [
    'attacking wing-back',
    'overlapping full-back',
    'inverted full-back',
    'inverted wing-back',
    'holding midfielder',
    "'anchor'",
    'holding central midfielder',
    'currentability',
    'potentialability',
  ];
  for (const token of forbidden) {
    assert.equal(src.includes(token), false, `pitchOverlayEngine.ts must not contain "${token}"`);
  }
});

test('R372: InteractivePitchBuilder and PitchInspectStrip render Combined phase toggle, 3 game phases, Opposition button, and Transition & Matchup callout', () => {
  const html = renderToStaticMarkup(
    React.createElement(InteractivePitchBuilder, {
      players: TEST_SQUAD,
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      applyToAnalystOnly: false,
      onChangeShape: () => undefined,
      onChangeCustomSlots: () => undefined,
      onChangeApplyToAnalystOnly: () => undefined,
    }),
  );

  assert.match(html, />IP</);
  assert.match(html, />OOP</);
  assert.match(html, />Combined</);
  assert.match(html, />Opposition</);
  assert.match(html, />Build-Up</);
  assert.match(html, />Midfield</);
  assert.match(html, />Final Third</);
  assert.match(html, /Transition &amp; Matchup/);
  assert.match(html, /Opposing Lane:/);

  const slot: SolvedSlot = {
    slotId: 'DL',
    label: 'LB',
    positionGroup: 'Full-Back / Wing-Back',
    flank: 'L',
    x: 13,
    y: 74,
    ipRole: 'Wing-Back',
    oopRole: 'Holding Full-Back',
    player: TEST_SQUAD[4],
    ipFitPct: 89,
    oopFitPct: 85,
    combinedFitPct: 87,
    isNaturalPosition: true,
    warnings: [],
  };

  const stripHtml = renderToStaticMarkup(
    React.createElement(PitchInspectStrip, {
      slot,
      restNode: undefined,
      coverCount: 3,
      transitionShiftLabel: 'High (19m recovery)',
      opposingLaneLabel: '2 opponents (4-4-2 Mid Block)',
    }),
  );

  assert.match(stripHtml, /Transition &amp; Matchup/);
  assert.match(stripHtml, /High \(19m recovery\)/);
  assert.match(stripHtml, /2 opponents \(4-4-2 Mid Block\)/);
});

test('R717: continuous vertical shift, horizontal ball-side shifting, far-side winger hold, and 0.88 OOP compaction', () => {
  const solved = solveBestXi(TEST_SQUAD, { shape: '4-3-3 DM Wide' });
  const matrix = analyzeRestDefenseMatrix(solved.startingXI, '4-3-3 DM Wide');

  // Continuous interpolation matches discrete endpoints at y=20 (final-third), y=50 (midfield), y=80 (build-up)
  const st = matrix.nodes.find((n) => n.positionGroup === 'Striker')!;
  assert.ok(st);
  const sFinal = computeContinuousPhaseShift(st, 20);
  const sMid = computeContinuousPhaseShift(st, 50);
  const sBuild = computeContinuousPhaseShift(st, 80);
  const sBetween = computeContinuousPhaseShift(st, 35);
  assert.equal(sFinal, computeGamePhaseVerticalShift(st, 'final-third'));
  assert.equal(sMid, computeGamePhaseVerticalShift(st, 'midfield'));
  assert.equal(sBuild, computeGamePhaseVerticalShift(st, 'build-up'));
  assert.equal(sBetween, (sFinal + sMid) / 2);

  // Far-side winger holds width in possession when ball is on opposite touchline
  const rightWinger = matrix.nodes.find(
    (n) => n.positionGroup === 'Wide Midfielder / Winger' && n.ipX > 70,
  )!;
  assert.ok(rightWinger);
  const ipShiftFarBall = computeHorizontalBallShift(rightWinger.ipX, rightWinger, 10, false);
  const oopShiftFarBall = computeHorizontalBallShift(rightWinger.oopX, rightWinger, 10, true);
  assert.ok(
    ipShiftFarBall > oopShiftFarBall,
    `Far-side winger in IP (${ipShiftFarBall}) should hold wider than OOP compact (${oopShiftFarBall})`,
  );

  // Quick preset Y mapping & stage resolution round-trip
  assert.equal(resolveStageFromBallY(getBallPresetYForStage('build-up')), 'build-up');
  assert.equal(resolveStageFromBallY(getBallPresetYForStage('midfield')), 'midfield');
  assert.equal(resolveStageFromBallY(getBallPresetYForStage('final-third')), 'final-third');
});

test('R717: simulateBallPhaseScene computes carrier, OOP presser step-out by LoE & pressingIntensity, passing lanes, 15-zone grid, and free opponents', () => {
  const solved = solveBestXi(TEST_SQUAD, { shape: '4-3-3 DM Wide' });
  const matrix = analyzeRestDefenseMatrix(solved.startingXI, '4-3-3 DM Wide');
  const opps = buildOpponentMarkers('4-4-2', 'mid-block');

  // IP mode assigns nearest outfield carrier and produces 15 zones + passing lanes
  const ipScene = simulateBallPhaseScene(matrix.nodes, opps, {
    ball: DEFAULT_BALL_POSITION,
    mode: 'ip',
  });
  assert.ok(ipScene.ballCarrierSlotId, 'Expected nearest outfield ball carrier in IP mode');
  assert.equal(ipScene.presserStepOut, null);
  assert.equal(ipScene.zoneOverloads.length, 15);
  assert.ok(ipScene.passingLanes.length > 0, 'Expected passing lanes from carrier');
  assert.ok(
    ipScene.passingLanes.every((l) => l.fromSlotId === ipScene.ballCarrierSlotId),
    'All passing lanes originate from ball carrier',
  );
  // Sum of outfield counts across all 15 zones equals 10 outfield players per side (GK excluded)
  const totalTeam = ipScene.zoneOverloads.reduce((acc, z) => acc + z.teamCount, 0);
  const totalOpp = ipScene.zoneOverloads.reduce((acc, z) => acc + z.oppCount, 0);
  assert.equal(totalTeam, 10);
  assert.equal(totalOpp, 10);

  // OOP mode: High Press engages at y >= 32; Low Block does NOT engage at y = 40
  assert.equal(
    resolveLineOfEngagementFromInstructions({
      inPossession: [],
      inTransition: [],
      outOfPossession: ['High Press'],
    }),
    'high-press',
  );
  assert.equal(
    resolvePressingIntensityFromInstructions({
      inPossession: [],
      inTransition: [],
      outOfPossession: ['Trigger Press: Much More Often'],
    }),
    'much-more',
  );

  const highPressScene = simulateBallPhaseScene(matrix.nodes, opps, {
    ball: { x: 50, y: 40 },
    mode: 'oop',
    lineOfEngagement: 'high-press',
    pressingIntensity: 'much-more',
  });
  const lowBlockScene = simulateBallPhaseScene(matrix.nodes, opps, {
    ball: { x: 50, y: 40 },
    mode: 'oop',
    lineOfEngagement: 'low-block',
    pressingIntensity: 'less',
  });
  assert.equal(highPressScene.engageLineY, ENGAGE_LINE_Y['high-press']);
  assert.equal(highPressScene.presserStepOut?.active, true);
  assert.equal(lowBlockScene.presserStepOut?.active, false);

  // Free opponent (>10m) detection fires when an opponent is isolated far from all defenders
  const isolatedOpps = [
    ...opps.slice(0, 10),
    { id: 'opp-free-test', label: 'RW', line: 'ATT' as const, x: 94, y: 8 },
  ];
  const freeScene = simulateBallPhaseScene(matrix.nodes, isolatedOpps, {
    ball: { x: 15, y: 82 },
    mode: 'oop',
  });
  assert.ok(
    freeScene.freeOpponents.some((fo) => fo.opponentId === 'opp-free-test'),
    'Expected isolated opponent >10m from nearest defender to trigger freeOpponent alert',
  );
});

test('R717: InteractivePitchBuilder renders Ball Sim toggle and RoleWeightEditorDrawer renders tabs and live Top-3 preview', () => {
  const html = renderToStaticMarkup(
    React.createElement(InteractivePitchBuilder, {
      players: TEST_SQUAD,
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      applyToAnalystOnly: false,
      onChangeShape: () => undefined,
      onChangeCustomSlots: () => undefined,
      onChangeApplyToAnalystOnly: () => undefined,
    }),
  );
  assert.match(html, /Ball Sim/);
  assert.match(html, /Role Weights/);

  const drawerHtml = renderToStaticMarkup(
    React.createElement(RoleWeightEditorDrawer, {
      isOpen: true,
      onClose: () => undefined,
      slotLabel: 'ST',
      ipRoleName: 'Centre Forward',
      oopRoleName: 'Pressing Forward',
      players: TEST_SQUAD,
      profiles: [],
      activeProfileId: DEFAULT_ROLE_WEIGHT_PROFILE_ID,
      activeProfile: null,
      activeRoleWeights: {},
      onSelectProfile: () => undefined,
      onCreateProfile: () => ({
        id: 'p1',
        name: 'Custom',
        updatedAt: '2027-02-14T12:00:00.000Z',
        roles: {},
      }),
      onDeleteProfile: () => undefined,
      onSaveRoleWeights: () => undefined,
      onResetRoleWeights: () => undefined,
      onResetAllWeights: () => undefined,
      onImportProfileJson: () => ({ ok: false as const, error: 'noop' }),
    }),
  );
  assert.match(drawerHtml, /Role Weight Editor/);
  assert.match(drawerHtml, /Live Impact Preview \(Top 3 Squad Fits\)/);
  assert.match(drawerHtml, /Physical/);
  assert.match(drawerHtml, /Mental/);
  assert.match(drawerHtml, /Technical/);
  assert.match(drawerHtml, /Goalkeeping/);
  assert.match(drawerHtml, /Visible 1-20 attributes only/);
});

test('R745: DEFAULT_BALL_POSITION spawns in Midfield Centre clear of DM and carrier nudge preserves token clearance', () => {
  assert.deepEqual(DEFAULT_BALL_POSITION, { x: 50, y: 42 });

  const solved = solveBestXi(TEST_SQUAD, { shape: '4-3-3 DM Wide' });
  const matrix = analyzeRestDefenseMatrix(solved.startingXI, '4-3-3 DM Wide');
  const opps = buildOpponentMarkers('4-4-2', 'mid-block');

  const scene = simulateBallPhaseScene(matrix.nodes, opps, {
    ball: DEFAULT_BALL_POSITION,
    mode: 'ip',
  });
  assert.equal(scene.activeZoneLabel, 'Midfield Centre');
  assert.equal(resolveStageFromBallY(DEFAULT_BALL_POSITION.y), 'midfield');

  const dmCoords = scene.adjustedCoords.find((c) => c.slotId === 'DM');
  assert.ok(dmCoords, 'Expected DM slot coordinates');
  const distToDm = Math.hypot(
    dmCoords.ipX - DEFAULT_BALL_POSITION.x,
    dmCoords.ipY - DEFAULT_BALL_POSITION.y,
  );
  assert.ok(
    distToDm >= 12.5,
    `Expected DM tile to remain clear of default ball token (distance=${distToDm.toFixed(1)})`,
  );
});
