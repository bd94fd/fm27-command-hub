/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import {
  VISIBLE_TRAIT_RULES,
  auditPlayerIndividualTraining,
  auditSquadIndividualTraining,
  evaluateVisibleTraitRules,
  selectRecommendedFocusAttributes,
} from './individualTrainingAudit';
import { evaluateIntensityAudit } from './individualTrainingAuditSummary';
import { analyzePlayerCard, evaluateDevelopmentAdvice } from './playerCardAnalysis';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  const { attributes: attrOverrides, ...rest } = overrides;
  return {
    id: 'p-audit-1',
    uid: 1001,
    number: 9,
    name: 'Marcus Rashford',
    position: 'STC',
    apps: '20 (2)',
    minutes: 1750,
    rating: 7.2,
    goals: 12,
    xG: 10.5,
    xGPer90: 0.54,
    assists: 4,
    xA: 3.2,
    xAPer90: 0.16,
    drbPer90: 2.1,
    prPassesPer90: 3.4,
    hdrPct: 45,
    intPer90: 0.6,
    tckPct: 60,
    personality: 'Resolute',
    age: 26,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2028',
    nation: 'ENG',
    wagePw: 50000,
    status: 'Starter',
    squadUnit: 'First Team',
    traits: [],
    ipRole: 'Inside Forward',
    oopRole: 'Pressing Forward',
    individualTrainingIntensity: 'normal',
    weakerFootTraining: false,
    notes: '',
    attributes: {
      pace: 16,
      acceleration: 16,
      stamina: 14,
      naturalFitness: 15,
      jumpingReach: 12,
      strength: 12,
      agility: 14,
      balance: 13,
      determination: 14,
      passing: 13,
      finishing: 14,
      tackling: 8,
      firstTouch: 11,
      decisions: 12,
      workRate: 13,
      offTheBall: 15,
      composure: 12,
      anticipation: 14,
      dribbling: 15,
      technique: 14,
      vision: 13,
      longShots: 11,
      crossing: 12,
      heading: 11,
      marking: 7,
      positioning: 9,
      concentration: 12,
      ...attrOverrides,
    },
    ...rest,
  };
}

describe('individualTrainingAudit rule engine (R519)', () => {
  test('selects up to 3 weakest key visible attributes strictly below 20 for primary role', () => {
    const striker = makePlayer({
      position: 'STC',
      ipRole: 'Centre Forward',
      attributes: {
        finishing: 20,
        offTheBall: 20,
        composure: 11,
        firstTouch: 10,
        decisions: 12,
        anticipation: 16,
        pace: 17,
        acceleration: 17,
        dribbling: 15,
        technique: 15,
        strength: 14,
        stamina: 14,
        naturalFitness: 15,
      },
    });

    const audit = auditPlayerIndividualTraining(striker);
    assert.equal(audit.recommendedFocus.length, 3);
    assert.ok(
      audit.recommendedFocus.every((attr) => attr.value < 20),
      'Must never recommend attributes already at 20',
    );
    assert.ok(
      audit.recommendedFocus[0].value <= audit.recommendedFocus[1].value &&
        audit.recommendedFocus[1].value <= audit.recommendedFocus[2].value,
      'Must sort recommended focus attributes ascending by value',
    );
    assert.ok(
      audit.recommendedFocus.some((attr) => attr.key === 'firstTouch' && attr.value === 10),
    );
  });

  test('falls back to position core attributes when role is unrecognized', () => {
    const gk = makePlayer({
      position: 'GK',
      ipRole: 'Unknown Custom Role',
      attributes: {
        reflexes: 10,
        handling: 11,
        oneOnOnes: 12,
        commandOfArea: 14,
        aerialReach: 15,
        positioning: 16,
        naturalFitness: 14,
      },
    });

    const focus = selectRecommendedFocusAttributes(gk, null);
    assert.equal(focus.length, 3);
    assert.deepEqual(
      focus.map((f) => f.key),
      ['reflexes', 'handling', 'oneOnOnes'],
    );
  });

  test('flags double intensity mismatch for veteran age >= 32', () => {
    const veteran = makePlayer({
      name: 'Virgil van Dijk',
      position: 'DC',
      ipRole: 'Ball-Playing Centre-Back',
      age: 32,
      individualTrainingIntensity: 'double',
      attributes: { naturalFitness: 14 },
    });

    const audit = auditPlayerIndividualTraining(veteran);
    assert.equal(audit.intensity.isMismatch, true);
    assert.equal(audit.intensity.severity, 'warning');
    assert.equal(audit.intensity.recommendedIntensity, 'normal');
    assert.equal(audit.intensity.statusLabel, 'Lower to Normal · Age 32');
    assert.equal(audit.isFlagged, true);
  });

  test('flags double intensity mismatch for low naturalFitness < 11', () => {
    const lowFit = makePlayer({
      name: 'Thiago Alcantara',
      position: 'MC',
      age: 31,
      individualTrainingIntensity: 'double',
      attributes: { naturalFitness: 9 },
    });

    const audit = auditPlayerIndividualTraining(lowFit);
    assert.equal(audit.intensity.isMismatch, true);
    assert.equal(audit.intensity.severity, 'warning');
    assert.equal(audit.intensity.recommendedIntensity, 'normal');
    assert.equal(audit.intensity.statusLabel, 'Lower to Normal · Nat Fit 9');
    assert.equal(audit.intensity.isLowNaturalFitness, true);
  });

  test('flags critical mismatch (Lower to Half) for double intensity with active injury status or activeInjuries match', () => {
    const injuredByStatus = makePlayer({
      name: 'Marcus Rashford',
      age: 27,
      status: 'Injured',
      individualTrainingIntensity: 'double',
      weakerFootTraining: true,
      attributes: { naturalFitness: 9 },
    });

    const statusAudit = auditPlayerIndividualTraining(injuredByStatus);
    assert.equal(statusAudit.intensity.isMismatch, true);
    assert.equal(statusAudit.intensity.severity, 'critical');
    assert.equal(statusAudit.intensity.recommendedIntensity, 'half');
    assert.equal(statusAudit.intensity.statusLabel, 'Lower to Half · Injured');
    assert.equal(statusAudit.intensity.livePlanLabel, 'Double intensity · Weaker foot');
    assert.equal(statusAudit.intensity.weakerFootTraining, true);

    const injuredByList = makePlayer({
      uid: 777,
      name: 'Luke Shaw',
      age: 28,
      status: 'Starter',
      individualTrainingIntensity: 'double',
      attributes: { naturalFitness: 14 },
    });
    const listAudit = auditPlayerIndividualTraining(injuredByList, {
      activeInjuries: [{ playerUid: 777, playerName: 'Luke Shaw', typeName: 'Hamstring strain' }],
    });
    assert.equal(listAudit.intensity.isMismatch, true);
    assert.equal(listAudit.intensity.hasActiveInjury, true);
    assert.equal(listAudit.intensity.severity, 'critical');
    assert.equal(listAudit.intensity.recommendedIntensity, 'half');
  });

  test('flags recurring injuries by count >= 2 or recurring keyword', () => {
    const recurringPlayer = makePlayer({
      uid: 888,
      name: 'Reece James',
      age: 25,
      status: 'Starter',
      individualTrainingIntensity: 'double',
      attributes: { naturalFitness: 13 },
    });

    const audit = auditPlayerIndividualTraining(recurringPlayer, {
      activeInjuries: [
        { playerUid: 888, playerName: 'Reece James', typeName: 'Recurring hamstring tightness' },
      ],
    });
    assert.equal(audit.intensity.hasRecurringInjury, true);
    assert.equal(audit.intensity.isMismatch, true);

    const byNameCount = auditPlayerIndividualTraining(
      makePlayer({
        uid: undefined,
        name: 'Mason Mount',
        age: 26,
        status: 'Starter',
        individualTrainingIntensity: 'double',
        attributes: { naturalFitness: 14 },
      }),
      {
        activeInjuries: [
          { playerName: 'Mason Mount', typeName: 'Calf strain' },
          { playerName: 'mason mount', typeName: 'Groin strain' },
        ],
      },
    );
    assert.equal(byNameCount.intensity.hasRecurringInjury, true);
    assert.equal(byNameCount.intensity.isMismatch, true);
  });

  test('handles missing/null individualTrainingIntensity and empty traits with neutral fallback', () => {
    const player = makePlayer({
      age: 34,
      status: 'Injured',
      individualTrainingIntensity: null,
      weakerFootTraining: null,
      traits: [],
      attributes: {
        naturalFitness: 8,
        finishing: 12,
        composure: 12,
        passing: 12,
        vision: 12,
        decisions: 12,
        technique: 12,
        longShots: 12,
        offTheBall: 12,
        anticipation: 12,
        stamina: 12,
        dribbling: 12,
        agility: 12,
        firstTouch: 12,
      },
    });

    const audit = auditPlayerIndividualTraining(player);
    assert.equal(audit.intensity.liveIntensity, null);
    assert.equal(audit.intensity.isMismatch, false);
    assert.equal(audit.intensity.severity, 'neutral');
    assert.equal(audit.intensity.statusLabel, 'Not set');
    assert.equal(audit.intensity.livePlanLabel, null);
    assert.deepEqual(audit.traitsToLearn, []);
    assert.deepEqual(audit.traitsToUnlearn, []);
  });

  test('marks safe double/normal intensity as Optimal when no risk factors apply', () => {
    const youngFit = makePlayer({
      name: 'Jude Bellingham',
      age: 21,
      status: 'Starter',
      individualTrainingIntensity: 'double',
      attributes: { naturalFitness: 17 },
    });

    const audit = auditPlayerIndividualTraining(youngFit);
    assert.equal(audit.intensity.isMismatch, false);
    assert.equal(audit.intensity.severity, 'optimal');
    assert.equal(audit.intensity.statusLabel, 'Optimal');
  });

  test('evaluates all 8 visible-attribute trait rules for learn (>= 15) and unlearn (< 13)', () => {
    assert.equal(VISIBLE_TRAIT_RULES.length, 8);

    const eliteOutfield = makePlayer({
      position: 'MC',
      traits: [],
      attributes: {
        finishing: 16,
        composure: 15,
        longShots: 15,
        technique: 16,
        vision: 16,
        passing: 17,
        decisions: 15,
        offTheBall: 15,
        anticipation: 15,
        stamina: 16,
        dribbling: 15,
        agility: 15,
        firstTouch: 16,
      },
    });

    const allLearn = evaluateVisibleTraitRules(eliteOutfield);
    assert.equal(allLearn.traitsToLearn.length, 8);
    assert.equal(allLearn.traitsToUnlearn.length, 0);
    assert.ok(
      allLearn.traitsToLearn.some(
        (t) => t.trait === 'Places Shots' && t.reason.includes('Finishing 16'),
      ),
    );

    const unlearnPlayer = makePlayer({
      position: 'STC',
      traits: ['Places Shots', 'Shoots From Distance', 'Tries Killer Balls Often'],
      attributes: {
        finishing: 16,
        composure: 16,
        longShots: 10,
        technique: 12,
        vision: 11,
        passing: 12,
        decisions: 13,
        offTheBall: 13,
        anticipation: 13,
        stamina: 13,
        dribbling: 13,
        agility: 13,
        firstTouch: 13,
      },
    });

    const mixed = evaluateVisibleTraitRules(unlearnPlayer);
    assert.equal(
      mixed.traitsToLearn.some((t) => t.trait === 'Places Shots'),
      false,
      'Must not suggest learning an already-owned trait',
    );
    assert.deepEqual(
      mixed.traitsToUnlearn.map((t) => t.trait),
      ['Shoots From Distance', 'Tries Killer Balls Often'],
    );
    assert.ok(mixed.traitsToUnlearn[0].reason.includes('Long Shots 10'));
  });

  test('does not recommend outfield traits to learn for goalkeepers', () => {
    const sweeperGk = makePlayer({
      position: 'GK',
      traits: [],
      attributes: {
        finishing: 16,
        composure: 16,
        passing: 16,
        vision: 16,
        firstTouch: 16,
        decisions: 16,
        technique: 16,
      },
    });

    const gkTraits = evaluateVisibleTraitRules(sweeperGk);
    assert.deepEqual(gkTraits.traitsToLearn, []);
  });

  test('auditSquadIndividualTraining sorts flagged critical alerts first and aggregates counts', () => {
    const injured = makePlayer({
      id: 'p1',
      name: 'Zed Injured',
      status: 'Injured',
      individualTrainingIntensity: 'double',
      traits: ['Shoots From Distance'],
      attributes: { finishing: 16, composure: 16, longShots: 9, technique: 14 },
    });
    const veteran = makePlayer({
      id: 'p2',
      name: 'Aaron Veteran',
      age: 34,
      individualTrainingIntensity: 'double',
      attributes: { naturalFitness: 12 },
    });
    const optimal = makePlayer({
      id: 'p3',
      name: 'Ben Optimal',
      age: 22,
      individualTrainingIntensity: 'normal',
      attributes: { naturalFitness: 16 },
    });

    const result = auditSquadIndividualTraining([optimal, veteran, injured]);
    assert.equal(result.summary.totalAudited, 3);
    assert.equal(result.summary.intensityAlertCount, 2);
    assert.equal(result.summary.flaggedCount, 2);
    assert.ok(result.summary.traitActionCount >= 2);
    assert.deepEqual(
      result.rows.map((r) => r.player.id),
      ['p1', 'p2', 'p3'],
    );
  });

  test('evaluateDevelopmentAdvice and analyzePlayerCard stay synced with auditPlayerIndividualTraining', () => {
    const player = makePlayer({
      uid: 501,
      name: 'Sync Striker',
      age: 33,
      individualTrainingIntensity: 'double',
      traits: ['Shoots From Distance'],
      attributes: {
        finishing: 16,
        composure: 15,
        longShots: 10,
        technique: 14,
        naturalFitness: 10,
      },
    });
    const activeInjuries = [{ playerUid: 501, playerName: 'Sync Striker', typeName: 'Knee knock' }];

    const card = analyzePlayerCard(player, [player], null, undefined, '15/02/2027', activeInjuries);
    const direct = evaluateDevelopmentAdvice(player, card.bestIpRole, activeInjuries);

    assert.equal(card.development.audit.intensity.isMismatch, true);
    assert.equal(card.development.audit.intensity.severity, 'critical');
    assert.deepEqual(card.development.trainingFocus, direct.trainingFocus);
    assert.deepEqual(
      card.development.audit.traitsToLearn.map((t) => t.trait),
      direct.audit.traitsToLearn.map((t) => t.trait),
    );
    assert.deepEqual(
      card.development.audit.traitsToUnlearn.map((t) => t.trait),
      direct.audit.traitsToUnlearn.map((t) => t.trait),
    );
  });

  test('R613: auditPlayerIndividualTraining resolves striker primary role identically for all-1 and omitted positionRatings', () => {
    const allOnes: Record<string, number> = {
      GK: 1,
      DC: 1,
      DL: 1,
      DR: 1,
      DM: 1,
      MC: 1,
      ML: 1,
      MR: 1,
      AMC: 1,
      AML: 1,
      AMR: 1,
      ST: 1,
      STC: 1,
    };

    const baseStriker = {
      position: 'ST (C)',
      ipRole: '',
      attributes: {
        finishing: 16,
        offTheBall: 16,
        composure: 15,
        anticipation: 15,
        acceleration: 15,
        pace: 15,
        firstTouch: 14,
        decisions: 14,
        tackling: 19,
        marking: 19,
        positioning: 19,
        jumpingReach: 19,
        heading: 19,
      },
    };

    const auditAllOnes = auditPlayerIndividualTraining(
      makePlayer({ ...baseStriker, id: 'st-all-1', positionRatings: allOnes }),
    );
    const auditOmitted = auditPlayerIndividualTraining(
      makePlayer({ ...baseStriker, id: 'st-omitted', positionRatings: undefined }),
    );

    assert.equal(auditAllOnes.primaryRoleName, auditOmitted.primaryRoleName);
    assert.ok(
      [
        'Centre Forward',
        'Channel Forward',
        'Deep-Lying Forward',
        'Poacher',
        'Target Forward',
      ].includes(auditAllOnes.primaryRoleName),
      `Expected striker primary role, got "${auditAllOnes.primaryRoleName}"`,
    );
  });

  test('R613: auditSquadIndividualTraining and summarizeSquadTrainingAudit exclude trialists, keep incoming loanees, and match counts identically', async () => {
    const { summarizeSquadTrainingAudit } = await import('./individualTrainingAuditSummary.ts');

    const permanent = makePlayer({
      id: 'perm-1',
      name: 'Perm Midfielder',
      age: 34,
      onTrial: false,
      onLoan: false,
      individualTrainingIntensity: 'double',
      attributes: { naturalFitness: 10 },
    });
    const incomingLoanee = makePlayer({
      id: 'loan-1',
      name: 'Incoming Loanee',
      age: 22,
      onTrial: false,
      onLoan: true,
      individualTrainingIntensity: 'normal',
      attributes: { naturalFitness: 15 },
    });
    const trialist = makePlayer({
      id: 'trial-1',
      name: 'Trialist Guest',
      status: 'Injured',
      onTrial: true,
      onLoan: false,
      individualTrainingIntensity: 'double',
      traits: ['Shoots From Distance'],
      attributes: { finishing: 16, composure: 16, longShots: 8, technique: 14 },
    });

    const squad = [permanent, incomingLoanee, trialist];
    const fullAudit = auditSquadIndividualTraining(squad);
    const summaryOnly = summarizeSquadTrainingAudit(squad);

    assert.equal(fullAudit.rows.length, 2);
    assert.equal(
      fullAudit.rows.some((r) => r.player.id === 'trial-1'),
      false,
    );
    assert.equal(
      fullAudit.rows.some((r) => r.player.id === 'loan-1'),
      true,
    );
    assert.deepEqual(summaryOnly, fullAudit.summary);
    assert.equal(summaryOnly.totalAudited, 2);
    assert.equal(summaryOnly.intensityAlertCount, 1);
  });

  test('R615: evaluateIntensityAudit flags injured players on normal, double, or heavy load as critical mismatch while keeping half Optimal and null Not set', async () => {
    const { evaluateIntensityAudit } = await import('./individualTrainingAuditSummary.ts');

    const injuredNormal = evaluateIntensityAudit(
      makePlayer({
        id: 'inj-normal',
        status: 'Injured',
        individualTrainingIntensity: 'normal',
      }),
      14,
    );
    assert.equal(injuredNormal.isMismatch, true);
    assert.equal(injuredNormal.severity, 'critical');
    assert.equal(injuredNormal.recommendedIntensity, 'half');
    assert.equal(injuredNormal.statusLabel, 'Lower to Half · Injured');

    const injuredDouble = evaluateIntensityAudit(
      makePlayer({
        id: 'inj-double',
        status: 'Injured',
        individualTrainingIntensity: 'double',
      }),
      14,
    );
    assert.equal(injuredDouble.isMismatch, true);
    assert.equal(injuredDouble.severity, 'critical');

    const injuredHeavy = evaluateIntensityAudit(
      makePlayer({
        id: 'inj-heavy',
        status: 'Injured',
        individualTrainingIntensity:
          'heavy' as unknown as PlayerRecord['individualTrainingIntensity'],
      }),
      14,
    );
    assert.equal(injuredHeavy.isMismatch, true);
    assert.equal(injuredHeavy.severity, 'critical');

    const injuredHalf = evaluateIntensityAudit(
      makePlayer({
        id: 'inj-half',
        status: 'Injured',
        individualTrainingIntensity: 'half',
      }),
      14,
    );
    assert.equal(injuredHalf.isMismatch, false);
    assert.equal(injuredHalf.severity, 'optimal');
    assert.equal(injuredHalf.statusLabel, 'Optimal');

    const injuredUnset = evaluateIntensityAudit(
      makePlayer({
        id: 'inj-null',
        status: 'Injured',
        individualTrainingIntensity: null,
      }),
      14,
    );
    assert.equal(injuredUnset.isMismatch, false);
    assert.equal(injuredUnset.severity, 'neutral');
    assert.equal(injuredUnset.statusLabel, 'Not set');
  });

  test('R729: preserves trimmed ipRole, canonical out-of-pool fallback, and firstPoolRole null-score fallback', () => {
    const paddedInPool = makePlayer({
      id: 'r729-audit-padded',
      position: 'M (C)',
      positionRatings: { MC: 20 },
      ipRole: '  Deep-Lying Playmaker  ',
    });
    assert.equal(
      auditPlayerIndividualTraining(paddedInPool).primaryRoleName,
      'Deep-Lying Playmaker',
    );

    // Unlike getBestIpRoleFitForPlayer, individualTrainingAudit preserves canonical fallback for out-of-pool preset ipRole
    const canonicalOutOfPool = makePlayer({
      id: 'r729-audit-canonical',
      position: 'D (C)',
      positionRatings: { DC: 20 },
      ipRole: '  Centre Forward  ',
    });
    assert.equal(
      auditPlayerIndividualTraining(canonicalOutOfPool).primaryRoleName,
      'Centre Forward',
    );

    // Empty attributes with blank ipRole falls back deterministically to pool[0]
    const emptyAttrs = makePlayer({
      id: 'r729-audit-empty',
      position: 'D (C)',
      positionRatings: { DC: 20 },
      ipRole: '   ',
      attributes: {} as PlayerRecord['attributes'],
    });
    const emptyAudit = auditPlayerIndividualTraining(emptyAttrs);
    assert.ok(emptyAudit.primaryRoleName.length > 0);
    assert.notEqual(emptyAudit.primaryRoleName, 'Unassigned');
  });

  test('R859: ignores uid 0 collisions in injury matching and falls back to normalized playerName', () => {
    const healthyYouth = makePlayer({
      id: 'healthy-zero',
      uid: 0,
      name: 'Healthy Youth',
      age: 19,
      status: 'Youth',
      individualTrainingIntensity: 'double',
    });

    const unrelatedInjury = {
      playerUid: 0,
      playerName: 'Injured Striker',
      typeName: 'Hamstring Strain',
      severity: 'Major',
    };

    const healthyAudit = evaluateIntensityAudit(healthyYouth, 15, [unrelatedInjury]);
    assert.equal(healthyAudit.hasActiveInjury, false);
    assert.notEqual(healthyAudit.severity, 'critical');

    const matchingNameInjury = {
      playerUid: 0,
      playerName: '  healthy youth  ',
      typeName: 'Ankle Sprain',
      severity: 'Moderate',
    };
    const injuredAudit = evaluateIntensityAudit(healthyYouth, 15, [
      unrelatedInjury,
      matchingNameInjury,
    ]);
    assert.equal(injuredAudit.hasActiveInjury, true);
    assert.equal(injuredAudit.severity, 'critical');
  });

  test('evaluateVisibleTraitRules uses canonical isGoalkeeperPlayer for outfieldOnly gating', () => {
    const highOutfieldAttrs = {
      finishing: 18,
      composure: 18,
      technique: 18,
      passing: 18,
      vision: 18,
      decisions: 18,
      dribbling: 18,
      offTheBall: 18,
      pace: 18,
      acceleration: 18,
      longShots: 18,
      firstTouch: 18,
      agility: 18,
      anticipation: 18,
    };

    // Keeper with stale outfield position text must receive 0 outfieldOnly trait suggestions
    const mislabeledKeeper = makePlayer({
      id: 'gk-stale-dc',
      position: 'D (C)',
      positionRatings: { GK: 20, DC: 1 },
      traits: [],
      attributes: highOutfieldAttrs,
    });
    const keeperResult = evaluateVisibleTraitRules(mislabeledKeeper);
    assert.equal(keeperResult.traitsToLearn.length, 0);

    // Outfielder with stale GK position text must receive qualifying outfieldOnly trait suggestions
    const mislabeledOutfielder = makePlayer({
      id: 'outfield-stale-gk',
      position: 'GK',
      positionRatings: { GK: 1, DC: 20 },
      traits: [],
      attributes: highOutfieldAttrs,
    });
    const outfieldResult = evaluateVisibleTraitRules(mislabeledOutfielder);
    assert.ok(outfieldResult.traitsToLearn.length > 0);

    // Fallback when positionRatings is absent or all-1 preserves player.position behavior
    const allOneKeeper = makePlayer({
      id: 'gk-all-one',
      position: 'GK',
      positionRatings: { GK: 1, DC: 1 },
      traits: [],
      attributes: highOutfieldAttrs,
    });
    assert.equal(evaluateVisibleTraitRules(allOneKeeper).traitsToLearn.length, 0);

    const noRatingsOutfielder = makePlayer({
      id: 'outfield-no-ratings',
      position: 'D (C)',
      positionRatings: undefined,
      traits: [],
      attributes: highOutfieldAttrs,
    });
    assert.ok(evaluateVisibleTraitRules(noRatingsOutfielder).traitsToLearn.length > 0);
  });
});
