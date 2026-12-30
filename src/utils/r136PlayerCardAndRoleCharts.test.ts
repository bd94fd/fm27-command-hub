import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { PlayerRecord } from '../types/fm27';
import { buildPlayerCardSignals } from './mobilePlayerCardSignals';
import { buildPlayerRoleChartProfile, resolveRoleKeySliceKeys } from './playerRoleChartProfile';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: overrides.id ?? 'p-1',
    uid: overrides.uid ?? 101,
    name: overrides.name ?? 'J. De Vries',
    position: overrides.position ?? 'ST',
    age: overrides.age ?? 23,
    nationality: 'BEL',
    ability: overrides.ability ?? 3.5,
    potential: overrides.potential ?? 4.5,
    wagePw: overrides.wagePw ?? 850,
    marketValue: overrides.marketValue ?? 250000,
    expires: overrides.expires ?? '2028',
    status: overrides.status ?? 'First Team',
    apps: overrides.apps ?? '14',
    minutes: overrides.minutes ?? 1120,
    goals: overrides.goals ?? 9,
    assists: overrides.assists ?? 3,
    rating: overrides.rating ?? 7.35,
    xG: overrides.xG ?? 7.4,
    xA: overrides.xA ?? 2.6,
    prPassesPer90: overrides.prPassesPer90 ?? 4.2,
    drbPer90: overrides.drbPer90 ?? 2.1,
    intPer90: overrides.intPer90 ?? 0.9,
    tckPct: overrides.tckPct ?? 68,
    pressuresAttempted: overrides.pressuresAttempted ?? 180,
    pressuresCompleted: overrides.pressuresCompleted ?? 62,
    ipRole: overrides.ipRole ?? 'Advanced Forward',
    oopRole: overrides.oopRole ?? 'Pressing Forward',
    sharpness: overrides.sharpness ?? 92,
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 14,
      naturalFitness: 14,
      jumpingReach: 13,
      passing: 12,
      firstTouch: 14,
      finishing: 15,
      tackling: 8,
      decisions: 13,
      determination: 15,
      workRate: 14,
      offTheBall: 15,
      ...overrides.attributes,
    },
    ...overrides,
  } as PlayerRecord;
}

test('R136: buildPlayerCardSignals caps rail at 3 symbols, prioritises bans/injuries/expiry, and isolates trialists', () => {
  // High-urgency player with ban + injury + expiring + hot form -> strictly capped at 3
  const urgent = buildPlayerCardSignals({
    player: makePlayer({ status: 'Injured', rating: 7.4, apps: '10', sharpness: 55 }),
    isBanned: true,
    activeBanMatches: 2,
    isInjured: true,
    monthsLeft: 5,
  });
  assert.equal(urgent.length, 3);
  assert.equal(urgent[0].id, 'banned');
  assert.equal(urgent[1].id, 'injured');
  assert.equal(urgent[2].id, 'contract-critical');

  // Trialist never gets contract expiry urgency — gets crisp Trial badge instead
  const trialist = buildPlayerCardSignals({
    player: makePlayer({ onTrial: true, rating: 0, apps: '0', sharpness: 85 }),
    monthsLeft: 2,
  });
  assert.equal(
    trialist.some((s) => s.id.startsWith('contract')),
    false,
  );
  assert.equal(trialist[0].id, 'trial');

  // Hot form + sharpness warning
  const formPlayer = buildPlayerCardSignals({
    player: makePlayer({ rating: 7.38, apps: '8', sharpness: 62 }),
  });
  assert.ok(formPlayer.some((s) => s.id === 'sharpness'));
  assert.ok(formPlayer.some((s) => s.id === 'form-hot'));
  // Cup ban + 9m expiry + cold form + loan/surplus coverage
  const cupBanLoan = buildPlayerCardSignals({
    player: makePlayer({ onLoan: true, rating: 6.45, apps: '6', sharpness: 85 }),
    hasOtherCompBan: true,
    activeBanMatches: 1,
    monthsLeft: 9,
  });
  assert.deepEqual(
    cupBanLoan.map((s) => s.id),
    ['cup-ban', 'contract-warning', 'form-cold'],
  );

  const surplusOnly = buildPlayerCardSignals({
    player: makePlayer({ rating: 6.9, apps: '4', sharpness: 90 }),
    isSurplus: true,
  });
  assert.deepEqual(
    surplusOnly.map((s) => s.id),
    ['surplus'],
  );
});

test('buildPlayerCardSignals counts substitute appearances and ignores non-finite ratings', () => {
  const subOnlyHot = buildPlayerCardSignals({
    player: makePlayer({ apps: '0 (15)', rating: 7.45, sharpness: 90 }),
  });
  assert.ok(subOnlyHot.some((s) => s.id === 'form-hot' && s.shortLabel === '▲ 7.45'));

  const mixedCold = buildPlayerCardSignals({
    player: makePlayer({ apps: '2 (5)', rating: 6.4, sharpness: 90 }),
  });
  assert.ok(mixedCold.some((s) => s.id === 'form-cold' && s.shortLabel === '▼ 6.40'));

  const heavyMixedHot = buildPlayerCardSignals({
    player: makePlayer({ apps: '5 (12)', rating: 7.3, sharpness: 90 }),
  });
  assert.ok(heavyMixedHot.some((s) => s.id === 'form-hot' && s.shortLabel === '▲ 7.30'));

  const underThreshold = buildPlayerCardSignals({
    player: makePlayer({ apps: '0 (2)', rating: 7.8, sharpness: 90 }),
  });
  assert.equal(
    underThreshold.some((s) => s.id === 'form-hot' || s.id === 'form-cold'),
    false,
  );

  for (const badRating of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]) {
    const badSignals = buildPlayerCardSignals({
      player: makePlayer({ apps: '0 (15)', rating: badRating, sharpness: 90 }),
    });
    assert.equal(
      badSignals.some((s) => s.id === 'form-hot' || s.id === 'form-cold'),
      false,
      `Expected no form badge for non-finite rating ${String(badRating)}`,
    );
  }
});

test('R136: buildPlayerRoleChartProfile tailors verdict & key slices to position/role and falls back honestly under 90 mins', () => {
  const striker = makePlayer({
    id: 'st-1',
    name: 'Striker A',
    position: 'ST',
    minutes: 900,
    xG: 8.5,
    goals: 10,
    rating: 7.4,
  });
  const peerSt1 = makePlayer({
    id: 'st-2',
    name: 'Striker B',
    position: 'ST',
    minutes: 900,
    xG: 3.0,
    goals: 3,
    rating: 6.7,
  });
  const peerSt2 = makePlayer({
    id: 'st-3',
    name: 'Striker C',
    position: 'ST',
    minutes: 900,
    xG: 4.5,
    goals: 4,
    rating: 6.9,
  });
  const squad = [striker, peerSt1, peerSt2];

  const profile = buildPlayerRoleChartProfile(
    striker,
    squad,
    null,
    'Advanced Forward',
    'Pressing Forward',
  );
  assert.equal(profile.mode, 'match_output');
  assert.equal(profile.positionGroup, 'FWD');
  assert.ok(profile.keySliceKeys.length >= 3);
  assert.match(profile.headline, /Advanced Forward/i);
  assert.ok(profile.strengths.length >= 1);

  // GK, DEF, and MID fallback branches
  const gk = makePlayer({
    id: 'gk-1',
    position: 'GK',
    minutes: 0,
    apps: '0',
    attributes: { reflexes: 15, handling: 14, aerialReach: 13, oneOnOnes: 12 } as never,
  });
  const def = makePlayer({ id: 'cb-1', position: 'DC', minutes: 0, apps: '0' });
  const mid = makePlayer({ id: 'cm-1', position: 'MC', minutes: 0, apps: '0' });
  assert.equal(
    buildPlayerRoleChartProfile(gk, [gk], null, 'Goalkeeper', 'Goalkeeper').positionGroup,
    'GK',
  );
  assert.equal(
    buildPlayerRoleChartProfile(def, [def], null, 'Wing-Back', 'Full-Back').positionGroup,
    'DEF',
  );
  assert.equal(
    buildPlayerRoleChartProfile(mid, [mid], null, 'Deep-Lying Playmaker', 'Screening DM')
      .positionGroup,
    'MID',
  );

  // Under 90 minutes -> honest attribute fallback, zero fake match percentiles
  const unplayed = makePlayer({
    id: 'st-new',
    name: 'New Signing',
    position: 'ST',
    minutes: 35,
    apps: '1',
  });
  const fallback = buildPlayerRoleChartProfile(
    unplayed,
    [unplayed, striker, peerSt1],
    null,
    'Channel Forward',
    'Pressing Forward',
  );
  assert.equal(fallback.mode, 'attributes_fallback');
  assert.match(fallback.headline, /Channel Forward/i);
  assert.match(fallback.headline, /attribute/i);
});

test('R136/R187: MobilePlayerCard, SquadCardsList, EngineTab & SelectionCompareDock wire 1-tap VS, compact mobile compare dock, virtualized mobile cards, and personalise charts', () => {
  const card = readSrc('src/components/mobile/MobilePlayerCard.tsx');
  assert.match(card, /export const MobilePlayerCard|export function MobilePlayerCard/);
  assert.match(card, /buildPlayerCardSignals/);
  assert.match(card, /aria-label=\{`VS — Compare \$\{/);

  const squadCards = readSrc('src/components/squad/SquadCardsList.tsx');
  assert.match(squadCards, /MobilePlayerCard/);
  assert.match(squadCards, /WindowVirtualizer/);
  assert.match(squadCards, /useIsMobileViewport/);

  const dock = readSrc('src/components/recruitment/SelectionCompareDock.tsx');
  assert.match(dock, /hidden desktop-shell:block/);
  assert.match(dock, /desktop-shell:hidden/);
  assert.match(dock, /formatCompactPlayerSurname/);

  const engineTab = readSrc('src/components/player-detail/EngineTab.tsx');
  assert.match(engineTab, /buildPlayerRoleChartProfile/);
  assert.match(engineTab, /More visuals/);
});

test('R887: resolveRoleKeySliceKeys and buildPlayerRoleChartProfile cover all role keywords, attribute fallbacks, steady output, and watch-outs', () => {
  // Position group and role keyword matrix
  assert.deepEqual(resolveRoleKeySliceKeys('GK', 'Sweeper Keeper', 'Goalkeeper'), [
    'xGPreventedPer90',
    'savesPer90',
    'rating',
    'prPassesPer90',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('FWD', 'Centre Forward', 'Pressing Forward'), [
    'xGPer90',
    'goalsPer90',
    'pressuresPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('FWD', 'Inside Forward', 'Wide Outlet'), [
    'xGPer90',
    'xAPer90',
    'drbPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('FWD', 'Winger', 'Tracking Winger'), [
    'xGPer90',
    'xAPer90',
    'drbPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('FWD', 'Wide Creator', 'Tracking Forward'), [
    'xGPer90',
    'xAPer90',
    'drbPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('FWD', 'Poacher', 'Central Outlet'), [
    'xGPer90',
    'goalsPer90',
    'xAPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('DEF', 'Wing-Back', 'Full-Back'), [
    'tckPct',
    'intPer90',
    'xAPer90',
    'pressuresPer90',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('DEF', 'Ball-Playing CB', 'Centre-Back'), [
    'tckPct',
    'intPer90',
    'prPassesPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('MID', 'Deep-Lying Playmaker', 'Screening DM'), [
    'xAPer90',
    'prPassesPer90',
    'drbPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('MID', 'Channel Midfielder', 'Central Midfielder'), [
    'xAPer90',
    'prPassesPer90',
    'drbPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('MID', 'Attacking Midfielder', 'Central Midfielder'), [
    'xAPer90',
    'prPassesPer90',
    'drbPer90',
    'rating',
  ]);
  assert.deepEqual(resolveRoleKeySliceKeys('MID', 'Box-to-Box Midfielder', 'Screening DM'), [
    'prPassesPer90',
    'pressuresPer90',
    'intPer90',
    'tckPct',
  ]);

  // Attributes fallback with zeroed attributes produces empty strengths and blank role fallbacks
  const bareDef = makePlayer({
    id: 'def-bare',
    position: 'DC',
    minutes: 0,
    apps: '0',
    ipRole: '',
    oopRole: '',
    attributes: {} as PlayerRecord['attributes'],
  });
  const bareDefProfile = buildPlayerRoleChartProfile(bareDef, [bareDef], null, '   ', '   ');
  assert.equal(bareDefProfile.mode, 'attributes_fallback');
  assert.equal(bareDefProfile.roleLabel, 'DC');
  assert.deepEqual(bareDefProfile.strengths, []);

  // Same IP and OOP role collapses roleLabel to single role
  const bareGk = makePlayer({
    id: 'gk-bare',
    position: 'GK',
    minutes: 0,
    apps: '0',
    attributes: {} as PlayerRecord['attributes'],
  });
  const gkSameRole = buildPlayerRoleChartProfile(
    bareGk,
    [bareGk],
    null,
    'Goalkeeper',
    'Goalkeeper',
  );
  assert.equal(gkSameRole.roleLabel, 'Goalkeeper');
  assert.deepEqual(gkSameRole.strengths, []);

  const bareFwd = makePlayer({
    id: 'fwd-bare',
    position: 'ST',
    minutes: 0,
    apps: '0',
    attributes: {} as PlayerRecord['attributes'],
  });
  assert.deepEqual(
    buildPlayerRoleChartProfile(bareFwd, [bareFwd], null, 'Poacher', '').strengths,
    [],
  );

  const bareMid = makePlayer({
    id: 'mid-bare',
    position: 'MC',
    minutes: 0,
    apps: '0',
    attributes: {} as PlayerRecord['attributes'],
  });
  assert.deepEqual(
    buildPlayerRoleChartProfile(bareMid, [bareMid], null, 'Midfielder', '').strengths,
    [],
  );

  // Steady-output headline (no >= 65th pct slice) + watch-out message (<= 40th pct slice)
  const lowMid = makePlayer({
    id: 'm-low',
    name: 'Steady Mid',
    position: 'MC',
    minutes: 900,
    rating: 6.4,
    prPassesPer90: 1.0,
    pressuresAttempted: 40,
    pressuresCompleted: 10,
    intPer90: 0.2,
    tckPct: 45,
    xG: 0.2,
    xA: 0.2,
    drbPer90: 0.2,
  });
  const highMid1 = makePlayer({
    id: 'm-hi-1',
    name: 'Elite Mid 1',
    position: 'MC',
    minutes: 900,
    rating: 7.6,
    prPassesPer90: 8.0,
    pressuresAttempted: 260,
    pressuresCompleted: 110,
    intPer90: 2.5,
    tckPct: 88,
    xG: 3.0,
    xA: 5.0,
    drbPer90: 2.5,
  });
  const highMid2 = makePlayer({
    id: 'm-hi-2',
    name: 'Elite Mid 2',
    position: 'MC',
    minutes: 900,
    rating: 7.4,
    prPassesPer90: 7.0,
    pressuresAttempted: 220,
    pressuresCompleted: 90,
    intPer90: 2.1,
    tckPct: 82,
    xG: 2.5,
    xA: 4.0,
    drbPer90: 2.0,
  });
  const steadyAndWatchOut = buildPlayerRoleChartProfile(
    lowMid,
    [lowMid, highMid1, highMid2],
    null,
    'Box-to-Box Midfielder',
    'Screening DM',
  );
  assert.equal(steadyAndWatchOut.mode, 'match_output');
  assert.match(steadyAndWatchOut.headline, /^Steady Box-to-Box Midfielder output/);
  assert.deepEqual(steadyAndWatchOut.strengths, []);
  assert.ok(steadyAndWatchOut.watchOut);
  assert.match(steadyAndWatchOut.watchOut, /^Watch-out for Box-to-Box Midfielder:/);
});
