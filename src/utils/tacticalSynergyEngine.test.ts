/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_PRESET_MENTALITY,
  EMPTY_PRESET_TEAM_INSTRUCTIONS,
  FM27_INSTRUCTION_GROUPS,
  enforceExclusiveInstructions,
  evaluateTacticalSynergy,
  extractPresetInstructionsFromSavedTactic,
  getInstructionGroupsForPhase,
  normalizeBlueprintStartersToSynergySlots,
  normalizeSolvedSlotsToSynergySlots,
  toggleTeamInstruction,
  type SynergySlotInput,
} from './tacticalSynergyEngine';
import type { DeepTacticRecord, TacticSlotAssignment } from '../types/fmSave';
import type { SolvedSlot } from './bestXiSolver';
import { RETIRED_FM24_ROLES } from './fm27AccuracyCheck';

function makeBalanced433Slots(
  overrides: Partial<Record<string, Partial<SynergySlotInput>>> = {},
): SynergySlotInput[] {
  const base: SynergySlotInput[] = [
    {
      slotId: 'GK',
      label: 'GK',
      positionGroup: 'Goalkeeper',
      flank: 'C',
      ipRole: 'Ball-Playing Goalkeeper',
      oopRole: 'Sweeper Keeper',
    },
    {
      slotId: 'DL',
      label: 'LB',
      positionGroup: 'Full-Back / Wing-Back',
      flank: 'L',
      ipRole: 'Wing-Back',
      oopRole: 'Holding Full-Back',
    },
    {
      slotId: 'DCL',
      label: 'LCB',
      positionGroup: 'Centre-Back',
      flank: 'C',
      ipRole: 'Ball-Playing Centre-Back',
      oopRole: 'Covering Centre-Back',
    },
    {
      slotId: 'DCR',
      label: 'RCB',
      positionGroup: 'Centre-Back',
      flank: 'C',
      ipRole: 'Centre-Back',
      oopRole: 'Stopping Centre-Back',
    },
    {
      slotId: 'DR',
      label: 'RB',
      positionGroup: 'Full-Back / Wing-Back',
      flank: 'R',
      ipRole: 'Wing-Back',
      oopRole: 'Holding Full-Back',
    },
    {
      slotId: 'DM',
      label: 'DM',
      positionGroup: 'Defensive Midfielder',
      flank: 'C',
      ipRole: 'Deep-Lying Playmaker',
      oopRole: 'Screening Defensive Midfielder',
    },
    {
      slotId: 'MCL',
      label: 'LCM',
      positionGroup: 'Central Midfielder',
      flank: 'C',
      ipRole: 'Channel Midfielder',
      oopRole: 'Pressing Central Midfielder',
    },
    {
      slotId: 'MCR',
      label: 'RCM',
      positionGroup: 'Central Midfielder',
      flank: 'C',
      ipRole: 'Box-to-Box Midfielder',
      oopRole: 'Screening Central Midfielder',
    },
    {
      slotId: 'AML',
      label: 'LW',
      positionGroup: 'Wide Midfielder / Winger',
      flank: 'L',
      ipRole: 'Inside Winger',
      oopRole: 'Tracking Winger',
    },
    {
      slotId: 'AMR',
      label: 'RW',
      positionGroup: 'Wide Midfielder / Winger',
      flank: 'R',
      ipRole: 'Inside Forward',
      oopRole: 'Tracking Winger',
    },
    {
      slotId: 'ST',
      label: 'ST',
      positionGroup: 'Striker',
      flank: 'C',
      ipRole: 'Centre Forward',
      oopRole: 'Central Outlet Centre Forward',
    },
  ];
  return base.map((slot) => ({
    ...slot,
    ...(overrides[slot.slotId] ?? {}),
  }));
}

test('toggleTeamInstruction enforces mutual exclusivity across canonical FM27 groups and toggles off active chips', () => {
  let ti = toggleTeamInstruction(EMPTY_PRESET_TEAM_INSTRUCTIONS, 'inPossession', 'Shorter Passing');
  assert.deepEqual(ti.inPossession, ['Shorter Passing']);

  // Switching to another passing directness replaces Shorter Passing
  ti = toggleTeamInstruction(ti, 'inPossession', 'More Direct Passing');
  assert.deepEqual(ti.inPossession, ['More Direct Passing']);

  // Non-exclusive / distinct groups coexist
  ti = toggleTeamInstruction(ti, 'inPossession', 'Higher Tempo');
  assert.deepEqual(ti.inPossession, ['More Direct Passing', 'Higher Tempo']);

  // Tempo replaces Tempo
  ti = toggleTeamInstruction(ti, 'inPossession', 'Much Lower Tempo');
  assert.deepEqual(ti.inPossession, ['More Direct Passing', 'Much Lower Tempo']);

  // Clicking active chip toggles it off
  ti = toggleTeamInstruction(ti, 'inPossession', 'Much Lower Tempo');
  assert.deepEqual(ti.inPossession, ['More Direct Passing']);

  // Out of possession exclusive groups: Line of Engagement, Defensive Line, Trigger Press
  ti = toggleTeamInstruction(ti, 'outOfPossession', 'High Press');
  ti = toggleTeamInstruction(ti, 'outOfPossession', 'Low Block');
  ti = toggleTeamInstruction(ti, 'outOfPossession', 'Higher Defensive Line');
  ti = toggleTeamInstruction(ti, 'outOfPossession', 'Lower Defensive Line');
  ti = toggleTeamInstruction(ti, 'outOfPossession', 'Trigger Press More Often');
  ti = toggleTeamInstruction(ti, 'outOfPossession', 'Trigger Press Less Often');
  assert.deepEqual(ti.outOfPossession, [
    'Low Block',
    'Lower Defensive Line',
    'Trigger Press Less Often',
  ]);

  // Blank input is a no-op
  const unchanged = toggleTeamInstruction(ti, 'inTransition', '   ');
  assert.deepEqual(unchanged, ti);

  // Phase lookup covers all three phases
  assert.ok(getInstructionGroupsForPhase('inPossession').length >= 10);
  assert.ok(getInstructionGroupsForPhase('inTransition').length >= 4);
  assert.ok(getInstructionGroupsForPhase('outOfPossession').length >= 6);
  assert.ok(FM27_INSTRUCTION_GROUPS.length >= 25);
});

test('enforceExclusiveInstructions strips conflicting siblings and deduplicates values', () => {
  const cleaned = enforceExclusiveInstructions({
    inPossession: ['Shorter Passing', 'More Direct Passing', 'More Direct Passing', ''],
    inTransition: ['Counter-Press', 'Regroup'],
    outOfPossession: ['High Press', 'Mid Block'],
  });
  assert.deepEqual(cleaned, {
    inPossession: ['More Direct Passing'],
    inTransition: ['Regroup'],
    outOfPossession: ['Mid Block'],
  });
  assert.deepEqual(enforceExclusiveInstructions(null), EMPTY_PRESET_TEAM_INSTRUCTIONS);
});

test('extractPresetInstructionsFromSavedTactic copies mentality and sanitized instructions from decoded save tactic', () => {
  assert.equal(extractPresetInstructionsFromSavedTactic(null), null);
  assert.equal(extractPresetInstructionsFromSavedTactic({} as DeepTacticRecord), null);

  const tactic = {
    index: 0,
    name: '4-3-3 High Press',
    mentality: 'Positive',
    teamInstructions: {
      inPossession: ['Shorter Passing', 'Higher Tempo'],
      inTransition: ['Counter-Press', 'Counter-Attack'],
      outOfPossession: ['High Press', 'Higher Defensive Line'],
    },
  } as unknown as DeepTacticRecord;

  const extracted = extractPresetInstructionsFromSavedTactic(tactic);
  assert.ok(extracted);
  assert.equal(extracted.mentality, 'Positive');
  assert.deepEqual(extracted.teamInstructions.inPossession, ['Shorter Passing', 'Higher Tempo']);
  assert.deepEqual(extracted.teamInstructions.inTransition, ['Counter-Press', 'Counter-Attack']);
  assert.deepEqual(extracted.teamInstructions.outOfPossession, [
    'High Press',
    'Higher Defensive Line',
  ]);

  // Unknown mentality falls back to Balanced
  const fallback = extractPresetInstructionsFromSavedTactic({
    mentality: 'UnknownMentality',
    teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
  } as unknown as DeepTacticRecord);
  assert.equal(fallback?.mentality, DEFAULT_PRESET_MENTALITY);
});

test('evaluateTacticalSynergy detects instruction contradictions with zero matches logged', () => {
  const slots = makeBalanced433Slots();

  // 1. Shorter Passing + Much Higher Tempo + Pass Into Space + Work Ball Into Box + Shoot On Sight
  const report1 = evaluateTacticalSynergy({
    slots,
    mentality: 'Positive',
    teamInstructions: {
      inPossession: [
        'Shorter Passing',
        'Much Higher Tempo',
        'Pass Into Space',
        'Work Ball Into Box',
        'Shoot On Sight',
      ],
      inTransition: ['Counter-Press'],
      outOfPossession: ['Low Block', 'Much Higher Defensive Line', 'Trigger Press Less Often'],
    },
    shape: '4-3-3 DM Wide',
  });

  const ids1 = new Set(report1.alerts.map((a) => a.id));
  assert.ok(ids1.has('contradiction-short-tempo-space'));
  assert.ok(ids1.has('contradiction-box-vs-shoot'));
  assert.ok(ids1.has('contradiction-low-block-high-line'));
  assert.ok(ids1.has('contradiction-counterpress-passive'));
  assert.equal(report1.summary.verdict, 'Tactical Conflicts');
  assert.ok(report1.summary.contradictionCount >= 4);

  // 2. High Press + Lower Defensive Line + Regroup + Trigger Press Much More Often + Shorter Passing + Higher Tempo
  const report2 = evaluateTacticalSynergy({
    slots,
    mentality: 'Balanced',
    teamInstructions: {
      inPossession: ['Shorter Passing', 'Higher Tempo'],
      inTransition: ['Regroup'],
      outOfPossession: ['High Press', 'Lower Defensive Line', 'Trigger Press Much More Often'],
    },
  });
  const ids2 = new Set(report2.alerts.map((a) => a.id));
  assert.ok(ids2.has('contradiction-short-high-tempo'));
  assert.ok(ids2.has('contradiction-high-press-low-line'));
  assert.ok(ids2.has('contradiction-regroup-high-press'));

  // 3. Slow Tempo + Counter-Attack + Distribute Quickly AND Direct Passing + Play Through Press + Short Goal Kicks
  const report3 = evaluateTacticalSynergy({
    slots,
    teamInstructions: {
      inPossession: ['Lower Tempo', 'More Direct Passing', 'Play Through Press'],
      inTransition: ['Counter-Attack', 'Distribute Quickly', 'Short Goal Kicks'],
      outOfPossession: [],
    },
  });
  const ids3 = new Set(report3.alerts.map((a) => a.id));
  assert.ok(ids3.has('contradiction-slow-tempo-fast-counter'));
  assert.ok(ids3.has('contradiction-direct-vs-short-buildup'));
});

test('evaluateTacticalSynergy detects role-vs-instruction conflicts across all phases', () => {
  const slots = makeBalanced433Slots({
    GK: { ipRole: 'No-Nonsense Goalkeeper', oopRole: 'Line-Holding Keeper' },
    DL: { ipRole: 'Inside Full-Back', oopRole: 'Full-Back' },
    DR: { ipRole: 'Full-Back', oopRole: 'Holding Full-Back' },
    ST: { ipRole: 'Target Forward' },
  });

  const report = evaluateTacticalSynergy({
    slots,
    teamInstructions: {
      inPossession: ['Play Through Press', 'Low Crosses', 'Overlap Both Flanks'],
      inTransition: ['Short Goal Kicks'],
      outOfPossession: ['Higher Defensive Line'],
    },
  });

  const ids = new Set(report.alerts.map((a) => a.id));
  assert.ok(ids.has('role-conflict-high-line-gk'));
  assert.ok(ids.has('role-conflict-short-buildup-nononsense'));
  assert.ok(ids.has('role-conflict-low-crosses-tf'));
  assert.ok(ids.has('role-conflict-overlap-left-fb'));
  assert.ok(ids.has('role-conflict-overlap-right-fb'));

  const leftOverlap = report.alerts.find((a) => a.id === 'role-conflict-overlap-left-fb');
  const rightOverlap = report.alerts.find((a) => a.id === 'role-conflict-overlap-right-fb');
  assert.match(leftOverlap?.detail ?? '', /in possession and tucks inside/i);
  assert.match(rightOverlap?.title ?? '', /Holding Full-Back \(OOP\)/);
  assert.match(rightOverlap?.detail ?? '', /out of possession/i);

  // R705: Verify OOP Holding Wing-Back on Left + IP Inside Wing-Back on Right both fire with phase-accurate copy
  const wbSlots = makeBalanced433Slots({
    DL: { ipRole: 'Wing-Back', oopRole: 'Holding Wing-Back' },
    DR: { ipRole: 'Inside Wing-Back', oopRole: 'Holding Full-Back' },
  });
  const wbReport = evaluateTacticalSynergy({
    slots: wbSlots,
    teamInstructions: {
      inPossession: ['Overlap Both Flanks'],
      inTransition: [],
      outOfPossession: [],
    },
  });
  const wbLeft = wbReport.alerts.find((a) => a.id === 'role-conflict-overlap-left-fb');
  const wbRight = wbReport.alerts.find((a) => a.id === 'role-conflict-overlap-right-fb');
  assert.ok(wbLeft && wbRight);
  assert.match(wbLeft.title, /Holding Wing-Back \(OOP\)/);
  assert.match(wbRight.title, /Inside Wing-Back \(IP\) \/ Holding Full-Back \(OOP\)/);

  // Floated Crosses with agile non-aerial striker + Focus Play Through Middle with thin midfield
  const agileSlots = makeBalanced433Slots({
    ST: { ipRole: 'False Nine' },
  }).filter((s) => s.slotId !== 'MCL' && s.slotId !== 'MCR');

  const report2 = evaluateTacticalSynergy({
    slots: agileSlots,
    teamInstructions: {
      inPossession: ['Floated Crosses', 'Focus Play Through Middle'],
      inTransition: [],
      outOfPossession: [],
    },
  });
  const ids2 = new Set(report2.alerts.map((a) => a.id));
  assert.ok(ids2.has('role-conflict-floated-crosses-agile-st'));
  assert.ok(ids2.has('role-conflict-focus-middle-thin'));

  const thinMidfieldAlert = report2.alerts.find((a) => a.id === 'role-conflict-focus-middle-thin');
  assert.ok(thinMidfieldAlert);
  assert.match(thinMidfieldAlert.recommendation, /Inside Full-Back/);
  const combinedText = `${thinMidfieldAlert.title} ${thinMidfieldAlert.detail} ${thinMidfieldAlert.recommendation}`;
  for (const retiredRole of RETIRED_FM24_ROLES) {
    assert.equal(
      combinedText.toLowerCase().includes(retiredRole.toLowerCase()),
      false,
      `Thin-midfield alert must not mention retired FM24 role "${retiredRole}"`,
    );
  }
});

test('evaluateTacticalSynergy evaluates Left, Center, and Right channel partnerships accurately', () => {
  // Balanced 4-3-3 with overlapping wing-backs on both flanks -> all channels Healthy, zero alerts
  const healthyReport = evaluateTacticalSynergy({
    slots: makeBalanced433Slots(),
    mentality: 'Balanced',
    teamInstructions: EMPTY_PRESET_TEAM_INSTRUCTIONS,
    shape: '4-3-3 DM Wide',
  });
  assert.equal(healthyReport.summary.verdict, 'Balanced');
  assert.equal(healthyReport.alerts.length, 0);
  for (const ch of healthyReport.channels) {
    assert.equal(ch.penetration, 'Healthy', `${ch.channel} penetration`);
    assert.equal(ch.solidity, 'Healthy', `${ch.channel} solidity`);
    assert.equal(ch.support, 'Healthy', `${ch.channel} support`);
  }

  // Left flank IW with holding Full-Back -> Left channel Watch + partnership alert (matches Stitch mockup)
  const leftGapReport = evaluateTacticalSynergy({
    slots: makeBalanced433Slots({
      DL: { ipRole: 'Full-Back', oopRole: 'Holding Full-Back' },
    }),
    mentality: 'Positive',
    teamInstructions: EMPTY_PRESET_TEAM_INSTRUCTIONS,
  });
  const leftChannel = leftGapReport.channels.find((c) => c.channel === 'Left');
  assert.equal(leftChannel?.penetration, 'Watch');
  assert.equal(leftChannel?.solidity, 'Healthy');
  assert.equal(leftChannel?.support, 'Watch');
  assert.ok(leftGapReport.alerts.some((a) => a.id === 'partnership-left-width'));
  assert.equal(leftGapReport.summary.verdict, 'Minor Tensions');

  // Dual central playmakers + no central penetration + empty right flank
  const centralIssueSlots = makeBalanced433Slots({
    MCL: { ipRole: 'Advanced Playmaker' },
    MCR: { ipRole: 'Midfield Playmaker' },
    ST: { ipRole: 'False Nine' },
  }).filter((s) => s.flank !== 'R');

  const issueReport = evaluateTacticalSynergy({
    slots: centralIssueSlots,
  });
  const issueIds = new Set(issueReport.alerts.map((a) => a.id));
  assert.ok(issueIds.has('partnership-center-dual-playmakers'));
  assert.ok(issueIds.has('partnership-center-no-penetration'));
  assert.ok(issueIds.has('partnership-right-empty'));
});

test('slot normalizers map SolvedSlot and LastMatchTacticBlueprint starters cleanly', () => {
  const solvedSlots = [
    {
      slotId: 'ST',
      label: 'ST',
      positionGroup: 'Striker',
      flank: 'C',
      ipRole: 'Centre Forward',
      oopRole: 'Central Outlet Centre Forward',
    },
  ] as unknown as SolvedSlot[];
  const normalizedSolved = normalizeSolvedSlotsToSynergySlots(solvedSlots);
  assert.equal(normalizedSolved.length, 1);
  assert.equal(normalizedSolved[0].ipRole, 'Centre Forward');

  const blueprintStarters: TacticSlotAssignment[] = [
    {
      slotIndex: 0,
      position: 'GK',
      inPossessionRole: 'Goalkeeper',
      outOfPossessionRole: 'Sweeper Keeper',
    },
    {
      slotIndex: 1,
      position: 'DL',
      inPossessionRole: 'Full-Back',
      outOfPossessionRole: 'Holding Full-Back',
    },
    {
      slotIndex: 2,
      position: 'DC',
      inPossessionRole: 'Centre-Back',
      outOfPossessionRole: 'Covering Centre-Back',
    },
    {
      slotIndex: 3,
      position: 'DR',
      inPossessionRole: 'Wing-Back',
      outOfPossessionRole: 'Holding Wing-Back',
    },
    {
      slotIndex: 4,
      position: 'DM',
      inPossessionRole: 'Deep-Lying Playmaker',
      outOfPossessionRole: 'Screening Defensive Midfielder',
    },
    {
      slotIndex: 5,
      position: 'MC',
      inPossessionRole: 'Box-to-Box Midfielder',
      outOfPossessionRole: 'Pressing Central Midfielder',
    },
    {
      slotIndex: 6,
      position: 'AMC',
      inPossessionRole: 'Attacking Midfielder',
      outOfPossessionRole: 'Tracking Attacking Midfielder',
    },
    {
      slotIndex: 7,
      position: 'AML',
      inPossessionRole: 'Inside Winger',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 8,
      position: 'AMR',
      inPossessionRole: 'Inside Forward',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 9,
      position: 'STC',
      inPossessionRole: 'Channel Forward',
      outOfPossessionRole: 'Central Outlet Centre Forward',
    },
    { slotIndex: 10, position: 'WBR', ipRole: 'Wing-Back' },
  ];

  const normalizedBlueprint = normalizeBlueprintStartersToSynergySlots(blueprintStarters);
  assert.equal(normalizedBlueprint.length, 11);
  assert.equal(normalizedBlueprint[0].positionGroup, 'Goalkeeper');
  assert.equal(normalizedBlueprint[1].flank, 'L');
  assert.equal(normalizedBlueprint[3].flank, 'R');
  assert.equal(normalizedBlueprint[7].positionGroup, 'Wide Midfielder / Winger');
  assert.equal(normalizedBlueprint[9].positionGroup, 'Striker');
});

test('R482: paired central slot codes normalize to flank C and 4-3-3 blueprint reports 2/6/2 channels with central alerts', () => {
  const centralCodes = [
    'GK',
    'SW',
    'DC',
    'DCL',
    'DCR',
    'CB',
    'LCB',
    'RCB',
    'DM',
    'DML',
    'DMR',
    'DMC',
    'DMCL',
    'DMCR',
    'LDM',
    'RDM',
    'MC',
    'MCL',
    'MCR',
    'CM',
    'LCM',
    'RCM',
    'AMC',
    'AMCL',
    'AMCR',
    'AM',
    'LAM',
    'RAM',
    'ST',
    'STC',
    'STCL',
    'STCR',
    'CF',
    'DC (L)',
    'MC (R)',
    ' dcl ',
  ];
  const normalizedCentral = normalizeBlueprintStartersToSynergySlots(
    centralCodes.map((position, slotIndex) => ({
      slotIndex,
      position,
      inPossessionRole: 'Standard',
    })),
  );
  for (let i = 0; i < centralCodes.length; i += 1) {
    assert.equal(
      normalizedCentral[i]?.flank,
      'C',
      `Expected ${centralCodes[i]} to normalize to flank C`,
    );
  }

  const wideLeftCodes = [
    'DL',
    'WBL',
    'LB',
    'LWB',
    'ML',
    'LM',
    'AML',
    'LW',
    'LWF',
    'D (L)',
    'AM (L)',
  ];
  const wideRightCodes = [
    'DR',
    'WBR',
    'RB',
    'RWB',
    'MR',
    'RM',
    'AMR',
    'RW',
    'RWF',
    'D (R)',
    'AM (R)',
  ];
  const normalizedLeft = normalizeBlueprintStartersToSynergySlots(
    wideLeftCodes.map((position, slotIndex) => ({
      slotIndex,
      position,
      inPossessionRole: 'Standard',
    })),
  );
  const normalizedRight = normalizeBlueprintStartersToSynergySlots(
    wideRightCodes.map((position, slotIndex) => ({
      slotIndex,
      position,
      inPossessionRole: 'Standard',
    })),
  );
  for (let i = 0; i < wideLeftCodes.length; i += 1) {
    assert.equal(
      normalizedLeft[i]?.flank,
      'L',
      `Expected ${wideLeftCodes[i]} to normalize to flank L`,
    );
  }
  for (let i = 0; i < wideRightCodes.length; i += 1) {
    assert.equal(
      normalizedRight[i]?.flank,
      'R',
      `Expected ${wideRightCodes[i]} to normalize to flank R`,
    );
  }

  const blueprint433: TacticSlotAssignment[] = [
    {
      slotIndex: 0,
      position: 'GK',
      inPossessionRole: 'Goalkeeper',
      outOfPossessionRole: 'Goalkeeper',
    },
    {
      slotIndex: 1,
      position: 'DL',
      inPossessionRole: 'Full-Back',
      outOfPossessionRole: 'Holding Full-Back',
    },
    {
      slotIndex: 2,
      position: 'DCL',
      inPossessionRole: 'Ball-Playing Centre-Back',
      outOfPossessionRole: 'Covering Centre-Back',
    },
    {
      slotIndex: 3,
      position: 'DCR',
      inPossessionRole: 'Centre-Back',
      outOfPossessionRole: 'Stopping Centre-Back',
    },
    {
      slotIndex: 4,
      position: 'DR',
      inPossessionRole: 'Wing-Back',
      outOfPossessionRole: 'Holding Wing-Back',
    },
    {
      slotIndex: 5,
      position: 'DM',
      inPossessionRole: 'Defensive Midfielder',
      outOfPossessionRole: 'Screening Defensive Midfielder',
    },
    {
      slotIndex: 6,
      position: 'MCL',
      inPossessionRole: 'Advanced Playmaker',
      outOfPossessionRole: 'Pressing Central Midfielder',
    },
    {
      slotIndex: 7,
      position: 'MCR',
      inPossessionRole: 'Midfield Playmaker',
      outOfPossessionRole: 'Pressing Central Midfielder',
    },
    {
      slotIndex: 8,
      position: 'AML',
      inPossessionRole: 'Inside Forward',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 9,
      position: 'AMR',
      inPossessionRole: 'Winger',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 10,
      position: 'STC',
      inPossessionRole: 'False Nine',
      outOfPossessionRole: 'Central Outlet Centre Forward',
    },
  ];

  const synergySlots = normalizeBlueprintStartersToSynergySlots(blueprint433);
  const outfieldSlots = synergySlots.filter((s) => s.positionGroup !== 'Goalkeeper');
  assert.equal(outfieldSlots.filter((s) => s.flank === 'L').length, 2);
  assert.equal(outfieldSlots.filter((s) => s.flank === 'C').length, 6);
  assert.equal(outfieldSlots.filter((s) => s.flank === 'R').length, 2);

  const report = evaluateTacticalSynergy({ slots: synergySlots });
  const centerRow = report.channels.find((c) => c.channel === 'Center');
  assert.equal(centerRow?.solidity, 'Healthy');

  const alertIds = new Set(report.alerts.map((a) => a.id));
  assert.ok(alertIds.has('partnership-center-dual-playmakers'));
  assert.ok(alertIds.has('partnership-center-no-penetration'));
});

test('R660: wide, side-suffixed, padded, and parenthesized blueprint codes trigger flank and thin midfield alerts', () => {
  // 1. LWB set to Inside Full-Back + Overlap Left triggers role-conflict-overlap-left-fb
  const lwbOverlapSlots = normalizeBlueprintStartersToSynergySlots([
    {
      slotIndex: 0,
      position: 'GK',
      inPossessionRole: 'Goalkeeper',
      outOfPossessionRole: 'Line-Holding Keeper',
    },
    {
      slotIndex: 1,
      position: ' LWB ',
      inPossessionRole: 'Inside Full-Back',
      outOfPossessionRole: 'Holding Full-Back',
    },
    {
      slotIndex: 2,
      position: 'LCB',
      inPossessionRole: 'Centre-Back',
      outOfPossessionRole: 'Covering Centre-Back',
    },
    {
      slotIndex: 3,
      position: 'RCB',
      inPossessionRole: 'Centre-Back',
      outOfPossessionRole: 'Covering Centre-Back',
    },
    {
      slotIndex: 4,
      position: 'RWB',
      inPossessionRole: 'Wing-Back',
      outOfPossessionRole: 'Holding Wing-Back',
    },
    {
      slotIndex: 5,
      position: 'LDM',
      inPossessionRole: 'Defensive Midfielder',
      outOfPossessionRole: 'Screening Defensive Midfielder',
    },
    {
      slotIndex: 6,
      position: 'RDM',
      inPossessionRole: 'Deep-Lying Playmaker',
      outOfPossessionRole: 'Screening Defensive Midfielder',
    },
    {
      slotIndex: 7,
      position: 'LAM',
      inPossessionRole: 'Attacking Midfielder',
      outOfPossessionRole: 'Pressing Attacking Midfielder',
    },
    {
      slotIndex: 8,
      position: 'LWF',
      inPossessionRole: 'Winger',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 9,
      position: 'RWF',
      inPossessionRole: 'Winger',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 10,
      position: 'ST',
      inPossessionRole: 'Centre Forward',
      outOfPossessionRole: 'Central Outlet Centre Forward',
    },
  ]);
  const lwbSlot = lwbOverlapSlots.find((s) => s.slotId === ' LWB -1');
  assert.equal(lwbSlot?.positionGroup, 'Full-Back / Wing-Back');
  assert.equal(lwbSlot?.flank, 'L');
  assert.equal(
    lwbOverlapSlots.find((s) => s.label === 'LDM')?.positionGroup,
    'Defensive Midfielder',
  );
  assert.equal(
    lwbOverlapSlots.find((s) => s.label === 'LAM')?.positionGroup,
    'Attacking Midfielder',
  );
  assert.equal(
    lwbOverlapSlots.find((s) => s.label === 'LWF')?.positionGroup,
    'Wide Midfielder / Winger',
  );

  const overlapReport = evaluateTacticalSynergy({
    slots: lwbOverlapSlots,
    teamInstructions: {
      inPossession: ['Overlap Left'],
      inTransition: [],
      outOfPossession: [],
    },
  });
  assert.ok(
    overlapReport.alerts.some((a) => a.id === 'role-conflict-overlap-left-fb'),
    'LWB Inside Full-Back + Overlap Left must trigger role-conflict-overlap-left-fb',
  );

  // 2. D (L) holding back + AM (L) Inside Forward triggers partnership-left-width
  const parenFlankSlots = normalizeBlueprintStartersToSynergySlots([
    {
      slotIndex: 0,
      position: 'GK',
      inPossessionRole: 'Goalkeeper',
      outOfPossessionRole: 'Line-Holding Keeper',
    },
    {
      slotIndex: 1,
      position: 'D (L)',
      inPossessionRole: 'Full-Back',
      outOfPossessionRole: 'Holding Full-Back',
    },
    {
      slotIndex: 2,
      position: 'D (C)',
      inPossessionRole: 'Centre-Back',
      outOfPossessionRole: 'Covering Centre-Back',
    },
    {
      slotIndex: 3,
      position: 'D (C)',
      inPossessionRole: 'Centre-Back',
      outOfPossessionRole: 'Covering Centre-Back',
    },
    {
      slotIndex: 4,
      position: 'D (R)',
      inPossessionRole: 'Wing-Back',
      outOfPossessionRole: 'Holding Wing-Back',
    },
    {
      slotIndex: 5,
      position: 'DM (C)',
      inPossessionRole: 'Defensive Midfielder',
      outOfPossessionRole: 'Screening Defensive Midfielder',
    },
    {
      slotIndex: 6,
      position: 'M (C)',
      inPossessionRole: 'Central Midfielder',
      outOfPossessionRole: 'Pressing Central Midfielder',
    },
    {
      slotIndex: 7,
      position: 'M (C)',
      inPossessionRole: 'Box-to-Box Midfielder',
      outOfPossessionRole: 'Pressing Central Midfielder',
    },
    {
      slotIndex: 8,
      position: 'AM (L)',
      inPossessionRole: 'Inside Forward',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 9,
      position: 'AM (R)',
      inPossessionRole: 'Winger',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 10,
      position: 'ST (C)',
      inPossessionRole: 'Centre Forward',
      outOfPossessionRole: 'Central Outlet Centre Forward',
    },
  ]);
  assert.equal(parenFlankSlots[1].positionGroup, 'Full-Back / Wing-Back');
  assert.equal(parenFlankSlots[1].flank, 'L');
  assert.equal(parenFlankSlots[8].positionGroup, 'Wide Midfielder / Winger');
  assert.equal(parenFlankSlots[8].flank, 'L');

  const parenReport = evaluateTacticalSynergy({ slots: parenFlankSlots });
  assert.ok(
    parenReport.alerts.some((a) => a.id === 'partnership-left-width'),
    'D (L) holding back + AM (L) Inside Forward must trigger partnership-left-width',
  );

  // 3. LWB, RWB, LM, RM, one MC + Focus Play Through Middle triggers role-conflict-focus-middle-thin
  const thinMidSlots = normalizeBlueprintStartersToSynergySlots([
    {
      slotIndex: 0,
      position: 'GK',
      inPossessionRole: 'Goalkeeper',
      outOfPossessionRole: 'Line-Holding Keeper',
    },
    {
      slotIndex: 1,
      position: 'LWB',
      inPossessionRole: 'Wing-Back',
      outOfPossessionRole: 'Holding Wing-Back',
    },
    {
      slotIndex: 2,
      position: 'DC',
      inPossessionRole: 'Centre-Back',
      outOfPossessionRole: 'Covering Centre-Back',
    },
    {
      slotIndex: 3,
      position: 'DC',
      inPossessionRole: 'Centre-Back',
      outOfPossessionRole: 'Covering Centre-Back',
    },
    {
      slotIndex: 4,
      position: 'DC',
      inPossessionRole: 'Centre-Back',
      outOfPossessionRole: 'Covering Centre-Back',
    },
    {
      slotIndex: 5,
      position: 'RWB',
      inPossessionRole: 'Wing-Back',
      outOfPossessionRole: 'Holding Wing-Back',
    },
    {
      slotIndex: 6,
      position: 'LM',
      inPossessionRole: 'Wide Midfielder',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 7,
      position: 'MC',
      inPossessionRole: 'Central Midfielder',
      outOfPossessionRole: 'Pressing Central Midfielder',
    },
    {
      slotIndex: 8,
      position: 'RM',
      inPossessionRole: 'Wide Midfielder',
      outOfPossessionRole: 'Tracking Winger',
    },
    {
      slotIndex: 9,
      position: 'ST',
      inPossessionRole: 'Centre Forward',
      outOfPossessionRole: 'Central Outlet Centre Forward',
    },
    {
      slotIndex: 10,
      position: 'ST',
      inPossessionRole: 'Poacher',
      outOfPossessionRole: 'Central Outlet Centre Forward',
    },
  ]);
  const thinMidReport = evaluateTacticalSynergy({
    slots: thinMidSlots,
    teamInstructions: {
      inPossession: ['Focus Play Through Middle'],
      inTransition: [],
      outOfPossession: [],
    },
  });
  assert.ok(
    thinMidReport.alerts.some((a) => a.id === 'role-conflict-focus-middle-thin'),
    'LWB/RWB/LM/RM + single MC + Focus Play Through Middle must trigger role-conflict-focus-middle-thin',
  );
});

test('tacticalSynergyEngine obeys Zero Raw CA/PA and zero UI import guardrails', () => {
  const source = readFileSync(new URL('./tacticalSynergyEngine.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\b(currentAbility|potentialAbility|rawCa|rawPa)\b/i);
  assert.doesNotMatch(source, /from ['"]react['"]/);
  assert.doesNotMatch(source, /from ['"]lucide-react['"]/);
});
