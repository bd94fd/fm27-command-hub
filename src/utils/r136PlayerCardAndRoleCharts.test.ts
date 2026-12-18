import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { PlayerRecord } from '../types/fm27';
import { buildPlayerCardSignals } from './mobilePlayerCardSignals';
import { buildPlayerRoleChartProfile } from './playerRoleChartProfile';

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
