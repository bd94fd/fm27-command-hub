/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord, ShortlistRecord } from '../types/fm27.ts';
import type { RecruitmentTarget } from '../types/fmSave.ts';
import { buildShareableShortlistOptions } from './shortlistShareBuilder.ts';

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 1001,
    name: 'Lucas Janssens',
    age: 22,
    nationality: 'Belgium',
    primaryPosition: 'MC',
    currentClub: 'KRC Genk',
    isFreeAgent: false,
    isLoanCandidate: false,
    contractExpiryMonths: 18,
    expires: '30/06/2029',
    demandedWageEur: 1200,
    transferValue: 1_500_000,
    currentWagePw: 1500,
    personality: 'Professional',
    attributes: {},
    ...overrides,
  };
}

function makeAttrs(val: number): PlayerRecord['attributes'] {
  return {
    pace: val,
    acceleration: val,
    stamina: val,
    jumpingReach: val,
    determination: val,
    passing: val,
    finishing: val,
    tackling: val,
    firstTouch: val,
    decisions: val,
    workRate: val,
    offTheBall: val,
  };
}

function makeSquadPlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'squad-1',
    uid: 5001,
    number: 8,
    name: 'Joren Peeters',
    age: 24,
    position: 'MC',
    ability: 3.5,
    potential: 4.0,
    wagePw: 850,
    expires: '30/06/2028',
    marketValue: 400_000,
    nation: 'Belgium',
    personality: 'Driven',
    status: 'Starter',
    ipRole: 'Box-to-Box Midfielder',
    oopRole: 'Central Midfielder',
    condition: 96,
    morale: 'Superb',
    apps: '18',
    minutes: 1500,
    goals: 4,
    xG: 3.2,
    xGPer90: 0.19,
    assists: 6,
    xA: 4.5,
    xAPer90: 0.27,
    drbPer90: 1.5,
    prPassesPer90: 4.1,
    hdrPct: 48,
    intPer90: 1.2,
    tckPct: 64,
    rating: 7.3,
    notes: 'Vice-captain engine',
    attributes: makeAttrs(15),
    ...overrides,
  };
}

test('R411: buildShareableShortlistOptions formats free agents, loans, fees, currencies, and contract expiry variants', () => {
  const freeGem = makeTarget({
    uid: 101,
    name: 'Free Gem',
    isFreeAgent: true,
    currentClub: '',
    transferValue: 500_000,
    expires: null,
    contractExpiryMonths: 0,
    attributes: undefined as unknown as RecruitmentTarget['attributes'],
  });
  const loanTarget = makeTarget({
    uid: 102,
    name: 'Loan Winger',
    isLoanCandidate: true,
    transferValue: 2_000_000,
    expires: '   ',
    contractExpiryMonths: 5.6,
    attributes: {},
  });
  const pricedTarget = makeTarget({
    uid: 103,
    name: 'Priced Striker',
    transferValue: 2_500_000,
    expires: ' 30/06/2028 ',
    currentWagePw: 0,
    age: Number.NaN,
    nationality: '',
    personality: null,
    attributes: {},
  });
  const undisclosedTarget = makeTarget({
    uid: 104,
    name: 'Undisclosed Prospect',
    primaryPosition: '',
    currentClub: '   ',
    transferValue: 0,
    expires: null,
    contractExpiryMonths: 0,
    shortlistOrigin: 'manual_tracked',
    attributes: { pace: 0, finishing: 25, passing: Number.NaN },
  });
  const marketScanTarget = makeTarget({
    uid: 105,
    name: 'Expiring Defender',
    transferValue: null,
    expires: null,
    contractExpiryMonths: 4,
    shortlistOrigin: 'save_market_scan',
    attributes: {},
  });
  const genericShortlisted = makeTarget({
    uid: 106,
    name: 'Default Origin',
    shortlistOrigin: 'in_game_shortlist',
    attributes: {},
  });

  const options = buildShareableShortlistOptions({
    shortlists: [],
    recruitmentTargets: [
      freeGem,
      loanTarget,
      pricedTarget,
      undisclosedTarget,
      marketScanTarget,
      genericShortlisted,
    ],
    players: [],
    clubName: 'KVV Zelzate',
    currency: '€',
  });

  assert.equal(options.length, 1);
  assert.equal(options[0].id, '__in_game_targets__');

  const [tFree, tLoan, tPriced, tUndisc, tMarket, tGeneric] = options[0].targets;
  const [, , csvPriced, csvUndisc] = options[0].csvRows;

  assert.equal(tFree.feeLabel, 'Free');
  assert.equal(tFree.contractLabel, 'Free Agent');
  assert.equal(tFree.currentClub, 'Free Agent');
  assert.equal(tFree.tierLabel, 'Free Gem');

  assert.equal(tLoan.feeLabel, 'Loan');
  assert.equal(tLoan.contractLabel, '6m left');
  assert.equal(tLoan.tierLabel, 'Loan Option');

  assert.equal(tPriced.feeLabel, '€2.50M');
  assert.equal(tPriced.contractLabel, '30/06/2028');
  assert.equal(tPriced.age, null);
  assert.equal(csvPriced.expectedWagePw, null);
  assert.equal(csvPriced.nationality, '--');
  assert.equal(csvPriced.personality, '--');

  assert.equal(tUndisc.position, '--');
  assert.equal(tUndisc.currentClub, '--');
  assert.equal(tUndisc.feeLabel, 'Undisclosed');
  assert.equal(tUndisc.contractLabel, '--');
  assert.equal(tUndisc.bestIpRole, '--');
  assert.equal(tUndisc.ipRoleFitPct, null);
  assert.equal(tUndisc.tierLabel, 'Tracked');
  assert.equal(csvUndisc.headline, '-- · Tracked');

  assert.equal(tMarket.tierLabel, 'Expiring Market');
  assert.equal(tMarket.contractLabel, '4m left');
  assert.equal(tGeneric.tierLabel, 'Shortlisted');
});

test('R411: buildShareableShortlistOptions infers IP role fit and all verdict tiers from attributes', () => {
  const priorityTarget = makeTarget({ uid: 201, name: 'Elite Mid', attributes: makeAttrs(18) });
  const strongFitTarget = makeTarget({ uid: 202, name: 'Strong Mid', attributes: makeAttrs(14) });
  const watchlistTarget = makeTarget({
    uid: 203,
    name: 'Watchlist Mid',
    attributes: makeAttrs(13),
  });
  const depthTarget = makeTarget({ uid: 204, name: 'Depth Mid', attributes: makeAttrs(8) });
  const lowFitFreeAgent = makeTarget({
    uid: 205,
    name: 'Low Fit Free',
    isFreeAgent: true,
    attributes: makeAttrs(8),
  });
  const highFitFreeAgent = makeTarget({
    uid: 206,
    name: 'High Fit Free',
    isFreeAgent: true,
    attributes: makeAttrs(16),
  });

  const options = buildShareableShortlistOptions({
    shortlists: [],
    recruitmentTargets: [
      priorityTarget,
      strongFitTarget,
      watchlistTarget,
      depthTarget,
      lowFitFreeAgent,
      highFitFreeAgent,
    ],
    players: [],
    clubName: 'KVV Zelzate',
  });

  const byName = new Map(options[0].targets.map((t) => [t.name, t]));

  assert.equal(byName.get('Elite Mid')?.tierLabel, 'Priority');
  assert.ok((byName.get('Elite Mid')?.ipRoleFitPct ?? 0) >= 82);
  assert.notEqual(byName.get('Elite Mid')?.bestIpRole, 'MC');

  assert.equal(byName.get('Strong Mid')?.tierLabel, 'Strong Fit');
  assert.equal(byName.get('Watchlist Mid')?.tierLabel, 'Watchlist');
  assert.equal(byName.get('Depth Mid')?.tierLabel, 'Depth Option');
  assert.equal(
    byName.get('Low Fit Free')?.tierLabel,
    'Depth Option',
    'free agent below 75% fit falls through to numeric tier thresholds',
  );
  assert.equal(
    byName.get('High Fit Free')?.tierLabel,
    'Free Gem',
    'free agent with >=75% fit keeps Free Gem tier',
  );
});

test('R411: buildShareableShortlistOptions resolves squad player fallbacks, deduplicates targets/players, and omits empty in-game list', () => {
  const zeroUidTarget = makeTarget({
    uid: 0,
    name: 'Zero UID Scout',
    attributes: {},
  });
  const uidTarget = makeTarget({
    uid: 301,
    name: 'UID Scout',
    attributes: {},
  });
  const squadWithRole = makeSquadPlayer({
    id: 'p-1',
    uid: 901,
    name: 'Joren Peeters',
  });
  const squadMinimal = makeSquadPlayer({
    id: 'p-2',
    uid: undefined,
    name: 'Youth Trialist',
    position: '',
    age: Number.NaN,
    ipRole: '',
    status: '' as PlayerRecord['status'],
    expires: '',
    nation: '',
    personality: '',
    wagePw: 0,
    notes: '',
    attributes: {} as PlayerRecord['attributes'],
  });

  const shortlists: ShortlistRecord[] = [
    {
      id: 'sl-1',
      name: '',
      description: '',
      playerIds: [
        '301',
        'uid scout', // duplicate by name of uidTarget
        'Zero UID Scout',
        'zero uid scout', // duplicate of zero-uid target
        'p-1',
        '901', // duplicate of squadWithRole via uid
        'joren peeters', // duplicate of squadWithRole via name
        'p-2',
        'non-existent-id',
      ],
      createdAt: '2027-08-01T00:00:00.000Z',
    },
  ];

  const withTargets = buildShareableShortlistOptions({
    shortlists,
    recruitmentTargets: [uidTarget, zeroUidTarget],
    players: [squadWithRole, squadMinimal],
    clubName: '',
  });

  assert.equal(withTargets.length, 2);
  const customList = withTargets[0];
  assert.equal(customList.name, 'Saved Shortlist');
  assert.equal(customList.description, '');
  assert.deepEqual(
    customList.targets.map((t) => t.name),
    ['UID Scout', 'Zero UID Scout', 'Joren Peeters', 'Youth Trialist'],
  );

  const squadRow1 = customList.targets[2];
  const squadCsv1 = customList.csvRows[2];
  assert.equal(squadRow1.feeLabel, 'In-Squad');
  assert.equal(squadRow1.currentClub, 'Managed Squad');
  assert.equal(squadRow1.bestIpRole, 'Box-to-Box Midfielder');
  assert.equal(squadCsv1.expectedWagePw, 850);
  assert.equal(squadCsv1.headline, 'Vice-captain engine');

  const squadRow2 = customList.targets[3];
  const squadCsv2 = customList.csvRows[3];
  assert.equal(squadRow2.position, '--');
  assert.equal(squadRow2.age, null);
  assert.equal(squadRow2.tierLabel, 'Squad');
  assert.equal(squadRow2.contractLabel, '--');
  assert.equal(squadRow2.bestIpRole, '--');
  assert.equal(squadRow2.ipRoleFitPct, null);
  assert.equal(squadCsv2.nationality, '--');
  assert.equal(squadCsv2.personality, '--');
  assert.equal(squadCsv2.expectedWagePw, null);
  assert.equal(squadCsv2.headline, '-- · --');

  // When recruitmentTargets is empty, __in_game_targets__ option is not appended
  const withoutTargets = buildShareableShortlistOptions({
    shortlists,
    recruitmentTargets: [],
    players: [squadWithRole],
    clubName: 'KVV Zelzate',
  });
  assert.equal(withoutTargets.length, 1);
  assert.equal(withoutTargets[0].targets[0].currentClub, 'KVV Zelzate');
});
