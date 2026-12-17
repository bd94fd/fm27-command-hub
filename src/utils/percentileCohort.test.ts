import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyPlayerPositionGroup,
  filterBroadCohort,
  isSameBroadCohort,
  selectPositionPeerCohort,
  type CohortPlayerLike,
} from './percentileCohort.ts';

interface MockPeer extends CohortPlayerLike {
  id: string;
}

function makePeer(
  id: string,
  position: string,
  positionRatings?: Record<string, number>,
): MockPeer {
  return { id, position, positionRatings };
}

test('classifyPlayerPositionGroup honors canonical goalkeeper detection over raw position string', () => {
  assert.equal(classifyPlayerPositionGroup(makePeer('gk1', 'GK')), 'GK');
  assert.equal(classifyPlayerPositionGroup(makePeer('gk2', 'DC', { GK: 18, DC: 10 })), 'GK');
  assert.equal(classifyPlayerPositionGroup(makePeer('out1', 'GK', { DC: 18, GK: 10 })), 'MID');
  assert.equal(classifyPlayerPositionGroup(makePeer('out2', 'DC', { DC: 18, GK: 14 })), 'DEF');
  assert.equal(
    classifyPlayerPositionGroup(makePeer('w1', 'AMR'), { wingersAsForward: true }),
    'FWD',
  );
  assert.equal(
    classifyPlayerPositionGroup(makePeer('w2', 'AMR'), { wingersAsForward: false }),
    'MID',
  );
});

test('isSameBroadCohort and filterBroadCohort strictly separate goalkeepers from outfielders', () => {
  const pool: MockPeer[] = [
    makePeer('gk1', 'GK'),
    makePeer('gk2', 'GK (C)'),
    makePeer('gk3', 'DC', { GK: 16, DC: 5 }),
    makePeer('dc1', 'DC'),
    makePeer('mc1', 'MC'),
    makePeer('st1', 'ST'),
    makePeer('out-gk-pos', 'GK', { DC: 19, GK: 10 }),
  ];

  assert.equal(isSameBroadCohort(pool[0], true), true);
  assert.equal(isSameBroadCohort(pool[0], false), false);
  assert.equal(isSameBroadCohort(pool[3], true), false);
  assert.equal(isSameBroadCohort(pool[3], false), true);
  assert.equal(isSameBroadCohort(pool[6], true), false);
  assert.equal(isSameBroadCohort(pool[6], false), true);

  assert.deepEqual(
    filterBroadCohort(pool, true).map((p) => p.id),
    ['gk1', 'gk2', 'gk3'],
  );
  assert.deepEqual(
    filterBroadCohort(pool, false).map((p) => p.id),
    ['dc1', 'mc1', 'st1', 'out-gk-pos'],
  );
});

test('selectPositionPeerCohort keeps goalkeepers strictly in GK cohort for 0, 1, 2, and 3+ GKs', () => {
  const outfielders = [
    makePeer('d1', 'DC'),
    makePeer('d2', 'DC'),
    makePeer('m1', 'MC'),
    makePeer('s1', 'ST'),
  ];
  const gk1 = makePeer('gk1', 'GK');
  const gk2 = makePeer('gk2', 'GK');
  const gk3 = makePeer('gk3', 'GK');

  // 0-GK squad
  const zeroGk = selectPositionPeerCohort(gk1, outfielders);
  assert.equal(zeroGk.isGoalkeeper, true);
  assert.equal(zeroGk.positionGroup, 'GK');
  assert.deepEqual(zeroGk.peers, []);

  // 1-GK squad
  const oneGk = selectPositionPeerCohort(gk1, [gk1, ...outfielders]);
  assert.deepEqual(
    oneGk.peers.map((p) => p.id),
    ['gk1'],
  );

  // 2-GK squad
  const twoGk = selectPositionPeerCohort(gk1, [gk1, gk2, ...outfielders]);
  assert.deepEqual(
    twoGk.peers.map((p) => p.id),
    ['gk1', 'gk2'],
  );

  // 3-GK squad
  const threeGk = selectPositionPeerCohort(gk1, [gk1, gk2, gk3, ...outfielders]);
  assert.deepEqual(
    threeGk.peers.map((p) => p.id),
    ['gk1', 'gk2', 'gk3'],
  );
});

test('selectPositionPeerCohort falls back thin outfield groups to outfield-only peers excluding GKs', () => {
  const gk1 = makePeer('gk1', 'GK');
  const gk2 = makePeer('gk2', 'GK');
  const st1 = makePeer('st1', 'ST');
  const st2 = makePeer('st2', 'ST');
  const mc1 = makePeer('mc1', 'MC');
  const mc2 = makePeer('mc2', 'MC');
  const mc3 = makePeer('mc3', 'MC');
  const squad = [gk1, gk2, st1, st2, mc1, mc2, mc3];

  // Thin FWD group (2 < 3) widens to outfield-only (excludes gk1, gk2)
  const thinFwd = selectPositionPeerCohort(st1, squad, {
    minGroupSize: 3,
    wingersAsForward: true,
  });
  assert.equal(thinFwd.isGoalkeeper, false);
  assert.equal(thinFwd.positionGroup, 'FWD');
  assert.deepEqual(
    thinFwd.sameGroupCohort.map((p) => p.id),
    ['st1', 'st2'],
  );
  assert.deepEqual(
    thinFwd.peers.map((p) => p.id),
    ['st1', 'st2', 'mc1', 'mc2', 'mc3'],
  );

  // Populated MID group (3 >= 3) stays scoped to MID
  const populatedMid = selectPositionPeerCohort(mc1, squad, {
    minGroupSize: 3,
    wingersAsForward: true,
  });
  assert.deepEqual(
    populatedMid.peers.map((p) => p.id),
    ['mc1', 'mc2', 'mc3'],
  );
});
