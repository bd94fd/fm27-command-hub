/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R354: Narrow shortlist role-fit memoization, skip unused squad scoring on the
 * default In-Game Shortlist, O(1) Touchline role lookup, and direct attribute-fit scoring.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { CurrencyProvider } from '../context/CurrencyContext';
import { ShortlistView } from '../components/recruitment/ShortlistView';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { FM27_TOUCHLINE_ROLES, scoreTouchlineRole } from './dualPhaseRoleEngine';
import { resolveTouchlineRoleDefinition, scorePlayerRoleFit } from './playerFilterPredicates';
import {
  computeShortlistRoleFitMaps,
  matchesCustomPlayerFilters,
  matchesShortlistAdvancedFilters,
  type ShortlistAdvancedFilters,
  type ShortlistRoleFitFilters,
} from './shortlistFilterEngine';
import { evaluateInGameShortlist } from './shortlistAdviceEngine';
import { buildSquadTransferAudit } from './transferAudit';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'sq-1',
    uid: 9001,
    number: 8,
    name: 'Samir Kovac',
    position: 'M (C)',
    secondaryPositions: ['DM', 'AMC'],
    positionRatings: {
      gk: 1,
      dc: 10,
      dm: 18,
      mc: 20,
      amc: 15,
      st: 4,
    },
    apps: '18',
    minutes: 1440,
    rating: 7.2,
    goals: 4,
    xG: 3.1,
    xGPer90: 0.19,
    assists: 6,
    xA: 4.5,
    xAPer90: 0.28,
    drbPer90: 1.4,
    prPassesPer90: 6.2,
    hdrPct: 52,
    intPer90: 1.9,
    tckPct: 76,
    personality: 'Resolute',
    age: 22,
    ability: 3.5,
    potential: 4.5,
    expires: '30/06/2028',
    contractExpiryMonths: 14,
    nation: 'Croatia',
    wagePw: 8500,
    marketValue: 4_000_000,
    status: 'Starter',
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 15,
      passing: 16,
      vision: 16,
      firstTouch: 15,
      decisions: 15,
      technique: 15,
      composure: 14,
      workRate: 15,
      tackling: 13,
      marking: 12,
      positioning: 13,
      anticipation: 14,
      offTheBall: 14,
      dribbling: 14,
      finishing: 11,
      determination: 16,
      teamwork: 15,
      balance: 14,
      agility: 14,
      strength: 13,
      naturalFitness: 14,
      concentration: 14,
      bravery: 13,
      aggression: 12,
      crossing: 12,
      heading: 10,
      jumpingReach: 11,
      longShots: 13,
      flair: 13,
      leadership: 12,
      corners: 11,
      freeKicks: 11,
      penalties: 11,
      longThrows: 8,
      reflexes: 6,
      handling: 6,
      aerialReach: 6,
      commandOfArea: 6,
      oneOnOnes: 6,
      communication: 6,
      kicking: 6,
      throwing: 6,
      rushingOut: 6,
      punching: 6,
      eccentricity: 6,
    },
    ...overrides,
  };
}

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string },
): RecruitmentTarget {
  return {
    primaryPosition: 'M (C)',
    secondaryPositions: ['DM'],
    age: 22,
    nationality: 'England',
    currentClub: 'Bristol Rovers',
    currentWagePw: 5000,
    transferValue: 3_500_000,
    transferValueState: 'ok',
    demandedWageEur: 5000,
    contractExpiryMonths: 11,
    isFreeAgent: false,
    personality: 'Resolute',
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      passing: 16,
      vision: 16,
      firstTouch: 15,
      decisions: 15,
      technique: 15,
      composure: 14,
      workRate: 15,
      tackling: 13,
      marking: 12,
      positioning: 13,
      anticipation: 14,
      offTheBall: 14,
      teamwork: 15,
      determination: 16,
    },
    ...overrides,
  };
}

test('R354: scorePlayerRoleFit matches scoreTouchlineRole(roleDef, player)?.fit across all 79 FM27_TOUCHLINE_ROLES', () => {
  assert.equal(FM27_TOUCHLINE_ROLES.length, 79);

  const fullPlayer = makePlayer();
  const sparsePlayer = makePlayer({
    id: 'sq-sparse',
    attributes: { passing: 17, vision: 15, tackling: 12 },
  });
  const emptyAttrsPlayer = makePlayer({
    id: 'sq-empty',
    attributes: {} as PlayerRecord['attributes'],
  });

  for (const roleDef of FM27_TOUCHLINE_ROLES) {
    const resolved = resolveTouchlineRoleDefinition(roleDef.name, roleDef.phase);
    assert.ok(resolved, `Expected role ${roleDef.phase}:${roleDef.name} to resolve in O(1)`);
    assert.equal(resolved.name, roleDef.name);
    assert.equal(resolved.phase, roleDef.phase);

    for (const player of [fullPlayer, sparsePlayer, emptyAttrsPlayer]) {
      const expected = scoreTouchlineRole(roleDef, player)?.fit ?? null;
      const actual = scorePlayerRoleFit(player, roleDef.name, roleDef.phase);
      assert.equal(
        actual,
        expected,
        `Mismatch for ${player.id} on ${roleDef.phase}:${roleDef.name}`,
      );
    }
  }

  assert.equal(scorePlayerRoleFit(fullPlayer, 'Nonexistent Role', 'in'), null);
  assert.equal(scorePlayerRoleFit(fullPlayer, 'Nonexistent Role', 'out'), null);
  assert.equal(resolveTouchlineRoleDefinition('Nonexistent Role', 'in'), undefined);
});

test('R354: computeShortlistRoleFitMaps accepts narrowed role filters, skips squad when empty, and matches baseline scores', () => {
  const squadPlayer = makePlayer({ id: 'sq-custom-1' });
  const audit = buildSquadTransferAudit([squadPlayer], '01/07/2026');
  const shortlistAudit = evaluateInGameShortlist({
    shortlistTargets: [
      makeTarget({ uid: 701, name: 'Luka Petkovic' }),
      makeTarget({
        uid: 702,
        name: 'Marco Rossi',
        attributes: {
          passing: 9,
          vision: 9,
          decisions: 9,
          firstTouch: 9,
          stamina: 9,
          positioning: 9,
          workRate: 9,
        },
      }),
    ],
    squadPlayers: [squadPlayer],
    audit,
  });

  const fullFilters: ShortlistAdvancedFilters = {
    ranges: {
      age: { min: 18, max: 25 },
      wage: { min: null, max: null },
      fee: { min: null, max: null },
      expiryMonths: { min: null, max: null },
    },
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Central Midfielder',
    roleMatchMode: 'fit',
    roleFitMinPct: 60,
    attributeRules: [],
  };
  const narrowedFilters: ShortlistRoleFitFilters = {
    roleMatchMode: 'fit',
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Central Midfielder',
  };

  // Default shortlist path: empty customPlayers produces zero player:<id> entries
  const defaultMaps = computeShortlistRoleFitMaps(shortlistAudit.items, [], narrowedFilters);
  assert.equal(defaultMaps.ipRoleFitByKey.size, 2);
  assert.equal(defaultMaps.oopRoleFitByKey.size, 2);
  assert.equal(defaultMaps.ipRoleFitByKey.has(`player:${squadPlayer.id}`), false);
  assert.equal(defaultMaps.oopRoleFitByKey.has(`player:${squadPlayer.id}`), false);

  // Custom shortlist path: squad players are scored identically to full filters & scoreTouchlineRole
  const customMapsNarrow = computeShortlistRoleFitMaps(
    shortlistAudit.items,
    [squadPlayer],
    narrowedFilters,
  );
  const customMapsFull = computeShortlistRoleFitMaps(
    shortlistAudit.items,
    [squadPlayer],
    fullFilters,
  );

  assert.deepEqual(
    Array.from(customMapsNarrow.ipRoleFitByKey.entries()),
    Array.from(customMapsFull.ipRoleFitByKey.entries()),
  );
  assert.deepEqual(
    Array.from(customMapsNarrow.oopRoleFitByKey.entries()),
    Array.from(customMapsFull.oopRoleFitByKey.entries()),
  );

  const ipRoleDef = resolveTouchlineRoleDefinition('Deep-Lying Playmaker', 'in')!;
  const oopRoleDef = resolveTouchlineRoleDefinition('Central Midfielder', 'out')!;
  assert.equal(
    customMapsNarrow.ipRoleFitByKey.get(`player:${squadPlayer.id}`),
    scoreTouchlineRole(ipRoleDef, squadPlayer)?.fit,
  );
  assert.equal(
    customMapsNarrow.oopRoleFitByKey.get(`player:${squadPlayer.id}`),
    scoreTouchlineRole(oopRoleDef, squadPlayer)?.fit,
  );

  // Unknown role returns empty maps cleanly
  const unknownMaps = computeShortlistRoleFitMaps(shortlistAudit.items, [squadPlayer], {
    roleMatchMode: 'fit',
    ipRole: 'Unknown IP Role',
    oopRole: 'Unknown OOP Role',
  });
  assert.equal(unknownMaps.ipRoleFitByKey.size, 0);
  assert.equal(unknownMaps.oopRoleFitByKey.size, 0);

  // Filtering behaviour matches baseline for both targets and custom squad players
  const matchedTargets = shortlistAudit.items.filter((item) =>
    matchesShortlistAdvancedFilters(item, fullFilters, defaultMaps),
  );
  assert.deepEqual(
    matchedTargets.map((i) => i.target.name),
    ['Luka Petkovic'],
  );
  assert.equal(
    matchesCustomPlayerFilters(squadPlayer, {
      posFilter: 'CM',
      search: '',
      advancedFilters: fullFilters,
      fitMaps: customMapsNarrow,
    }),
    true,
  );
});

test('R354: regression guards prevent linear FM27_TOUCHLINE_ROLES scans and broad roleFitMaps memo dependencies', () => {
  const predicatesSrc = fs.readFileSync(
    path.resolve('src/utils/playerFilterPredicates.ts'),
    'utf8',
  );
  assert.equal(
    predicatesSrc.includes('FM27_TOUCHLINE_ROLES.find('),
    false,
    'playerFilterPredicates must use constant-time role lookup map instead of FM27_TOUCHLINE_ROLES.find',
  );
  assert.equal(
    predicatesSrc.includes('scoreTouchlineRole('),
    false,
    'playerFilterPredicates must call computeTouchlineAttributeFit directly instead of scoreTouchlineRole',
  );

  const engineSrc = fs.readFileSync(path.resolve('src/utils/shortlistFilterEngine.ts'), 'utf8');
  assert.equal(
    engineSrc.includes('FM27_TOUCHLINE_ROLES.find('),
    false,
    'shortlistFilterEngine must not linearly scan FM27_TOUCHLINE_ROLES',
  );
  assert.equal(
    engineSrc.includes('scoreTouchlineRole('),
    false,
    'shortlistFilterEngine must not invoke scoreTouchlineRole',
  );

  const shortlistViewSrc = fs.readFileSync(
    path.resolve('src/components/recruitment/ShortlistView.tsx'),
    'utf8',
  );
  const memoMatch = shortlistViewSrc.match(
    /const roleFitMaps = useMemo\([\s\S]*?\[([^\]]+)\]\s*,?\s*\);/,
  );
  assert.ok(memoMatch, 'Expected roleFitMaps useMemo in ShortlistView.tsx');
  const deps = memoMatch[1];
  for (const forbidden of ['advancedFilters', 'roleFitMinPct', 'numericRanges', 'attributeRules']) {
    assert.equal(
      deps.includes(forbidden),
      false,
      `roleFitMaps useMemo must not depend on ${forbidden}`,
    );
  }
});

describe('R354: ShortlistView runtime memoization and conditional squad scoring', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('dragging roleFitMinPct or editing numeric ranges does not recompute roleFitMaps, and squad players are only scored when a custom shortlist is active', () => {
    const baseSquadPlayer = makePlayer({ id: 'sq-1', name: 'Samir Kovac' });
    const audit = buildSquadTransferAudit([baseSquadPlayer], '01/07/2026');
    const shortlistAudit = evaluateInGameShortlist({
      shortlistTargets: [
        makeTarget({ uid: 801, name: 'Luka Petkovic' }),
        makeTarget({
          uid: 802,
          name: 'Low Fit Target',
          attributes: {
            pace: 10,
            passing: 8,
            vision: 8,
            firstTouch: 8,
            decisions: 8,
            technique: 8,
            composure: 8,
            stamina: 8,
            workRate: 8,
            tackling: 8,
            positioning: 8,
            anticipation: 8,
            teamwork: 8,
          },
        }),
      ],
      squadPlayers: [baseSquadPlayer],
      audit,
    });

    // Instrument attributes getter on targets and squad player AFTER shortlistAudit creation
    // R908 defers `comparison` until card render; prime it first so this spy isolates roleFitMaps reads.
    let targetAttrReads = 0;
    for (const item of shortlistAudit.items) {
      void item.comparison;
      const realAttrs = item.syntheticPlayer.attributes;
      Object.defineProperty(item.syntheticPlayer, 'attributes', {
        configurable: true,
        enumerable: true,
        get() {
          targetAttrReads += 1;
          return realAttrs;
        },
      });
    }

    let squadAttrReads = 0;
    const instrumentedSquadPlayer = makePlayer({ id: 'sq-1', name: 'Samir Kovac' });
    const realSquadAttrs = instrumentedSquadPlayer.attributes;
    Object.defineProperty(instrumentedSquadPlayer, 'attributes', {
      configurable: true,
      enumerable: true,
      get() {
        squadAttrReads += 1;
        return realSquadAttrs;
      },
    });

    render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={shortlistAudit}
          players={[instrumentedSquadPlayer]}
          shortlists={[
            {
              id: 'custom-cm',
              name: 'Custom CMs',
              description: 'Squad + targets',
              playerIds: ['sq-1', '801'],
              createdAt: '2026-07-01T00:00:00.000Z',
            },
          ]}
          trackedTargets={[]}
          initialFiltersOpen={true}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CurrencyProvider>,
    );

    // Initial render with ALL roles: zero role-fit attribute reads
    assert.equal(targetAttrReads, 0);
    assert.equal(squadAttrReads, 0);

    // Activate IP and OOP role filters on default In-Game Shortlist
    const ipSelect = screen.getByLabelText('In-Possession Role');
    const oopSelect = screen.getByLabelText('Out-of-Possession Role');
    fireEvent.change(ipSelect, { target: { value: 'Deep-Lying Playmaker' } });
    fireEvent.change(oopSelect, { target: { value: 'Central Midfielder' } });

    const readsAfterRoleSelect = targetAttrReads;
    assert.ok(readsAfterRoleSelect > 0, 'Expected targets to be scored when roles are selected');
    assert.equal(
      squadAttrReads,
      0,
      'Squad players must NOT be scored when activeCustomShortlist is null',
    );

    // Drag roleFitMinPct multiple times -> zero recomputations of roleFitMaps
    const minFitInput = screen.getByLabelText('Minimum role fit percentage');
    fireEvent.change(minFitInput, { target: { value: '85' } });
    fireEvent.change(minFitInput, { target: { value: '95' } });
    fireEvent.change(minFitInput, { target: { value: '60' } });

    assert.equal(
      targetAttrReads,
      readsAfterRoleSelect,
      'Changing roleFitMinPct must not recompute roleFitMaps',
    );
    assert.equal(squadAttrReads, 0);

    // Edit a numeric range (Maximum Age) -> zero recomputations of roleFitMaps
    const ageMaxInput = screen.getByLabelText('Maximum Age');
    fireEvent.change(ageMaxInput, { target: { value: '24' } });
    assert.equal(
      targetAttrReads,
      readsAfterRoleSelect,
      'Editing numericRanges must not recompute roleFitMaps',
    );
    assert.equal(squadAttrReads, 0);

    // Add and edit an attribute rule -> zero recomputations of roleFitMaps
    fireEvent.click(screen.getByRole('button', { name: /Add Attribute/i }));
    const attrMinInput = screen.getByLabelText('Attribute minimum value');
    fireEvent.change(attrMinInput, { target: { value: '12' } });
    assert.equal(
      targetAttrReads,
      readsAfterRoleSelect,
      'Editing attributeRules must not recompute roleFitMaps',
    );
    assert.equal(squadAttrReads, 0);

    // Switch to custom shortlist -> squad player is now scored and filtered accurately
    const customListButton = screen.getByRole('button', { name: /Custom CMs/i });
    fireEvent.click(customListButton);

    const squadReadsAfterCustomSwitch = squadAttrReads;
    const targetReadsAfterCustomSwitch = targetAttrReads;
    assert.ok(
      squadReadsAfterCustomSwitch > 0,
      'Squad players must be scored when a custom shortlist is active',
    );
    assert.ok(
      screen.getByText('Samir Kovac'),
      'Matching squad player should render on active custom shortlist',
    );

    // Raising roleFitMinPct on custom shortlist filters out Samir Kovac without recomputing roleFitMaps
    fireEvent.change(minFitInput, { target: { value: '99' } });
    assert.equal(
      squadAttrReads,
      squadReadsAfterCustomSwitch,
      'Changing roleFitMinPct on custom shortlist must not recompute roleFitMaps',
    );
    assert.equal(
      targetAttrReads,
      targetReadsAfterCustomSwitch,
      'Changing roleFitMinPct on custom shortlist must not re-score targets',
    );
    assert.equal(
      screen.queryByText('Samir Kovac'),
      null,
      'Squad player below minFit 99% should be filtered out',
    );
  });
});
