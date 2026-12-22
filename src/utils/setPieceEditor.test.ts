import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_VARIANTS_PER_CATEGORY,
  MAX_VARIANTS_PER_CATEGORY,
  ALL_SET_PIECE_CATEGORIES,
  SET_PIECE_CATEGORY_META,
  REV60_ROLE_GROUPS,
  DEFAULT_ROLE_GROUP_PRIORITY,
  REV60_TASK_OPTIONS,
  BACKUP_TASK_OPTIONS,
  FREQUENCY_WEIGHT_OPTIONS,
  SWING_OPTIONS,
  STRATEGY_OPTIONS_BY_KIND,
  THROW_IN_STYLE_OPTIONS,
  DEFAULT_THROW_IN_STYLES,
  resolveActiveCategoryKey,
  isThrowInCategory,
  frequencyWeightToRev60Byte,
  rev60FrequencyByteToWeight,
  inferAssignmentGroupId,
  inferAssignmentTaskId,
  getTaskLabel,
  getBackupTaskLabel,
  normalizeRoleGroupPriority,
  formatRoutineDeliveryLabel,
  normalizeRoutineForEditor,
  getEffectiveVariantsForCategory,
  collectAllEffectiveRoutines,
  cloneRoutineVariant,
  deleteRoutineVariant,
  updateRoutineVariantInList,
  reorderRoleGroupPriority,
  updateRoutineSlotTask,
  updateCategoryThrowInStyles,
  loadDecodedFmfIntoCategoryVariants,
} from './setPieceEditor';
import type { SetPieceRoutine, CustomSetPieceRoutinesByCategory } from '../types/fm27';

function makeRoutine(overrides: Partial<SetPieceRoutine> = {}): SetPieceRoutine {
  return {
    id: 'attacking-corners-default',
    category: 'attacking_corners',
    phase: 'attacking',
    hubGroup: 'corners',
    name: 'Attacking Corners — Inswinger Near Post',
    delivery: 'Inswinging · Near Post',
    leftTaker: 'Steven Berghuis',
    rightTaker: 'Steven Berghuis',
    auditNote: 'Visible 1–20 aerial & delivery specialist assignments.',
    assignments: [
      {
        code: 'A1',
        role: 'Aerial Threat #1',
        player: 'Josip Sutalo',
        instruction: 'Attack Near Post',
        groupId: 0,
        taskId: 4,
        backupTaskId: 0,
        backupInstruction: 'None (use main)',
      },
      {
        code: 'B1',
        role: 'Box Threat #1',
        player: 'Brian Brobbey',
        instruction: 'Attack Far Post',
        groupId: 1,
        taskId: 5,
        backupTaskId: 0,
        backupInstruction: 'None (use main)',
      },
    ],
    ...overrides,
  };
}

test('R718: category resolution, frequency weight mapping, and task/group inference work across all 10 categories', () => {
  assert.equal(ALL_SET_PIECE_CATEGORIES.length, 10);
  assert.equal(Object.keys(SET_PIECE_CATEGORY_META).length, 10);
  assert.equal(REV60_ROLE_GROUPS.length, 8);
  assert.equal(FREQUENCY_WEIGHT_OPTIONS.length, 3);
  assert.equal(SWING_OPTIONS.length, 2);
  assert.equal(THROW_IN_STYLE_OPTIONS.length, 3);
  assert.ok(REV60_TASK_OPTIONS.length >= 10);
  assert.ok(BACKUP_TASK_OPTIONS.length >= 10);
  assert.ok(STRATEGY_OPTIONS_BY_KIND.corner_target.length >= 3);

  assert.equal(resolveActiveCategoryKey('corners', 'attacking'), 'attacking_corners');
  assert.equal(resolveActiveCategoryKey('corners', 'defending'), 'defending_corners');
  assert.equal(
    resolveActiveCategoryKey('free_kicks', 'attacking', 'direct'),
    'attacking_fk_direct',
  );
  assert.equal(resolveActiveCategoryKey('free_kicks', 'attacking', 'wide'), 'attacking_fk_wide');
  assert.equal(
    resolveActiveCategoryKey('free_kicks', 'attacking', 'indirect'),
    'attacking_fk_indirect',
  );
  assert.equal(
    resolveActiveCategoryKey('free_kicks', 'defending', 'direct'),
    'defending_fk_direct',
  );
  assert.equal(resolveActiveCategoryKey('free_kicks', 'defending', 'wide'), 'defending_fk_wide');
  assert.equal(
    resolveActiveCategoryKey('free_kicks', 'defending', 'indirect'),
    'defending_fk_indirect',
  );
  assert.equal(resolveActiveCategoryKey('throw_ins', 'attacking'), 'attacking_throw_ins');
  assert.equal(resolveActiveCategoryKey('throw_ins', 'defending'), 'defending_throw_ins');

  assert.equal(isThrowInCategory('attacking_throw_ins'), true);
  assert.equal(isThrowInCategory('defending_throw_ins'), true);
  assert.equal(isThrowInCategory('attacking_corners'), false);

  // Frequency weight <-> Rev-60 byte mapping
  assert.equal(frequencyWeightToRev60Byte(2), 0);
  assert.equal(frequencyWeightToRev60Byte(5), 1);
  assert.equal(frequencyWeightToRev60Byte(8), 2);
  assert.equal(frequencyWeightToRev60Byte(undefined), 1);

  assert.equal(rev60FrequencyByteToWeight(0), 2);
  assert.equal(rev60FrequencyByteToWeight(1), 5);
  assert.equal(rev60FrequencyByteToWeight(2), 8);
  assert.equal(rev60FrequencyByteToWeight(undefined), 5);

  // Task & backup labels
  assert.equal(getTaskLabel(1), 'Attack Near Post');
  assert.equal(getTaskLabel(77), 'FM27 Task #77');
  assert.equal(getBackupTaskLabel(0), 'None');
  assert.equal(getBackupTaskLabel(15), 'Attack Penalty Spot');

  // Role group & task inference
  assert.equal(inferAssignmentGroupId('A1', 'Aerial Threat #1', 'Attack Near Post'), 0);
  assert.equal(inferAssignmentGroupId('B1', 'Box Threat #1', 'Attack Far Post'), 1);
  assert.equal(inferAssignmentGroupId('R1', 'Recovery Defender', 'Stay Back'), 3);
  assert.equal(inferAssignmentGroupId('C1', 'Creator', 'Lurk Outside Area'), 2);
  assert.equal(inferAssignmentGroupId('M1', 'Zonal Marker', 'Mark Zonal 6-Yard'), 4);
  assert.equal(inferAssignmentGroupId('T1', 'Corner Taker', 'Take Corner'), 5);
  assert.equal(inferAssignmentGroupId('W1', 'Wall Player', 'Form Wall'), 6);

  assert.equal(inferAssignmentTaskId('Attack Near Post'), 1);
  assert.equal(inferAssignmentTaskId('Attack Far Post'), 2);
  assert.equal(inferAssignmentTaskId('Lurk Outside Area'), 5);
  assert.equal(inferAssignmentTaskId('Stay Back'), 6);
  assert.equal(inferAssignmentTaskId('Come Short'), 12);
  assert.equal(inferAssignmentTaskId('Unknown custom instruction'), 0);
});

test('R718: normalizeRoleGroupPriority, formatRoutineDeliveryLabel, and normalizeRoutineForEditor handle defaults and custom values', () => {
  assert.deepEqual(normalizeRoleGroupPriority(undefined, []), [...DEFAULT_ROLE_GROUP_PRIORITY]);
  assert.deepEqual(normalizeRoleGroupPriority([2, 0, 2, 99, -1], []), [2, 0, 1, 3, 4, 5, 6, 7]);

  assert.equal(
    formatRoutineDeliveryLabel('attacking_corners', 0, 0, 'Fallback'),
    'Inswinger · Aim For Near Post',
  );
  assert.equal(
    formatRoutineDeliveryLabel('attacking_fk_wide', 1, 2, 'Fallback'),
    'Outswinger · Far Overload',
  );
  assert.equal(
    formatRoutineDeliveryLabel('defending_corners', 255, 0, 'Zonal Setup'),
    'Zonal Setup',
  );
  assert.equal(formatRoutineDeliveryLabel('defending_fk_wide', 255, 1, 'Fallback'), 'Balanced');

  const rawCorner = makeRoutine({
    name: 'Attacking Corners — Outswinger Far Post',
    delivery: 'Outswinger · Far Post',
    assignments: [
      { code: 'A1', role: 'Aerial Threat #1', player: 'Sutalo', instruction: 'Attack Near Post' },
      { code: 'B1', role: 'Box Threat #1', player: 'Brobbey', instruction: 'Attack Far Post' },
    ],
  });
  const normalized = normalizeRoutineForEditor(rawCorner);
  assert.equal(normalized.frequencyWeight, 5);
  assert.equal(normalized.swing, 1);
  assert.equal(normalized.strategy, 2);
  assert.deepEqual(normalized.roleGroupPriority, [...DEFAULT_ROLE_GROUP_PRIORITY]);
  assert.equal(normalized.assignments[0].groupId, 0);
  assert.equal(normalized.assignments[0].taskId, 1);
  assert.equal(normalized.throwInStyles, undefined);

  const rawThrow = makeRoutine({
    category: 'attacking_throw_ins',
    hubGroup: 'throw_ins',
    delivery: 'Long Throw',
  });
  const normalizedThrow = normalizeRoutineForEditor(rawThrow);
  assert.deepEqual(normalizedThrow.throwInStyles, { ...DEFAULT_THROW_IN_STYLES });
});

test('R718: clone, delete, update, reorder, slot task, and 3-third throw-in helpers enforce 1..3 bounds', () => {
  const base = normalizeRoutineForEditor(makeRoutine());
  const defaultRoutines = [base];

  const effectiveDefault = getEffectiveVariantsForCategory(
    'attacking_corners',
    defaultRoutines,
    {},
  );
  assert.equal(effectiveDefault.length, 1);

  // Clone up to 3, block 4th
  const c2 = cloneRoutineVariant(effectiveDefault, effectiveDefault[0].id);
  assert.ok(c2.cloned);
  assert.equal(c2.variants.length, 2);
  assert.equal(c2.cloned.isCustom, true);

  const c3 = cloneRoutineVariant(c2.variants, c2.cloned.id);
  assert.ok(c3.cloned);
  assert.equal(c3.variants.length, MAX_VARIANTS_PER_CATEGORY);

  const c4 = cloneRoutineVariant(c3.variants, c3.cloned.id);
  assert.equal(c4.cloned, null);
  assert.equal(c4.variants.length, MAX_VARIANTS_PER_CATEGORY);

  // Delete down to 1, block deleting last
  const d1 = deleteRoutineVariant(c3.variants, c3.variants[1].id);
  assert.equal(d1.variants.length, 2);
  assert.ok(d1.nextActiveId);

  const d2 = deleteRoutineVariant(d1.variants, d1.variants[1].id);
  assert.equal(d2.variants.length, MIN_VARIANTS_PER_CATEGORY);

  const d3 = deleteRoutineVariant(d2.variants, d2.variants[0].id);
  assert.equal(d3.variants.length, MIN_VARIANTS_PER_CATEGORY);

  // Update variant in list
  const updatedList = updateRoutineVariantInList(c2.variants, c2.variants[1].id, (r) => ({
    ...r,
    name: 'Near Post Overload',
    frequencyWeight: 8,
    swing: 1,
    strategy: 2,
  }));
  assert.equal(updatedList[1].name, 'Near Post Overload');
  assert.equal(updatedList[1].frequencyWeight, 8);
  assert.equal(updatedList[1].isCustom, true);

  // Reorder role-group priority
  const reordered = reorderRoleGroupPriority(DEFAULT_ROLE_GROUP_PRIORITY, 0, 2);
  assert.deepEqual(reordered.slice(0, 3), [1, 2, 0]);
  assert.deepEqual(reorderRoleGroupPriority(DEFAULT_ROLE_GROUP_PRIORITY, 0, 0), [
    ...DEFAULT_ROLE_GROUP_PRIORITY,
  ]);
  assert.deepEqual(reorderRoleGroupPriority(DEFAULT_ROLE_GROUP_PRIORITY, -1, 2), [
    ...DEFAULT_ROLE_GROUP_PRIORITY,
  ]);

  // Update main and backup task on a slot
  const withMain = updateRoutineSlotTask(base, 0, 'main', 6);
  assert.equal(withMain.assignments[0].taskId, 6);
  assert.equal(withMain.assignments[0].instruction, 'Stay Back');

  const withBackup = updateRoutineSlotTask(withMain, 0, 'backup', 8);
  assert.equal(withBackup.assignments[0].backupTaskId, 8);
  assert.equal(withBackup.assignments[0].backupInstruction, 'Zonal Mark 6-Yd Box');

  // 3-third throw-in styles apply across all variants in category
  const throwBase = normalizeRoutineForEditor(
    makeRoutine({ category: 'attacking_throw_ins', hubGroup: 'throw_ins' }),
  );
  const throwPair = cloneRoutineVariant([throwBase], throwBase.id).variants;
  const updatedThrows = updateCategoryThrowInStyles(throwPair, 'attackingThird', 'long');
  assert.equal(updatedThrows[0].throwInStyles?.attackingThird, 'long');
  assert.equal(updatedThrows[1].throwInStyles?.attackingThird, 'long');

  // collectAllEffectiveRoutines merges custom overrides with defaults
  const customMap: CustomSetPieceRoutinesByCategory = {
    attacking_corners: updatedList,
  };
  const collected = collectAllEffectiveRoutines(defaultRoutines, customMap);
  assert.equal(collected.length, 2);
  assert.equal(collected[1].name, 'Near Post Overload');
});

test('R718: loadDecodedFmfIntoCategoryVariants adds when <3 variants and replaces active when 3/3', () => {
  const base = normalizeRoutineForEditor(makeRoutine());
  const decoded = {
    category: 'attacking_corners' as const,
    name: 'Imported Near Post Blitz',
    frequency: 2, // More Often -> weight 8
    swing: 1,
    strategy: 2,
    priority: [1, 0, 2, 3, 4, 5, 6, 7],
    deliveryLabel: 'Outswinger · Far Post',
    slots: [
      {
        slotCode: 'B1',
        groupId: 1,
        groupLabel: 'Box Threat',
        taskId: 2,
        instruction: 'Attack Far Post',
        backupTaskId: 8,
      },
      {
        slotCode: 'A1',
        groupId: 0,
        groupLabel: 'Aerial Threat',
        taskId: 1,
        instruction: 'Attack Near Post',
        backupTaskId: 0,
      },
    ],
    auditRows: [
      { slotCode: 'B1', specialistName: 'Brian Brobbey', visibleMetrics: 'JR 15 · Hdr 15' },
      { slotCode: 'A1', specialistName: 'Josip Sutalo', visibleMetrics: 'JR 16 · Hdr 16' },
    ],
  };

  // With 1 existing variant -> adds as 2nd variant
  const added = loadDecodedFmfIntoCategoryVariants(decoded, [base], base.id, {
    leftTaker: 'Steven Berghuis',
    rightTaker: 'Steven Berghuis',
  });
  assert.equal(added.mode, 'added');
  assert.equal(added.variants.length, 2);
  assert.equal(added.loaded.name, 'Imported Near Post Blitz');
  assert.equal(added.loaded.frequencyWeight, 8);
  assert.equal(added.loaded.swing, 1);
  assert.equal(added.loaded.strategy, 2);
  assert.deepEqual(added.loaded.roleGroupPriority, [1, 0, 2, 3, 4, 5, 6, 7]);
  assert.equal(added.loaded.assignments[0].backupTaskId, 8);
  assert.equal(added.loaded.assignments[1].backupTaskId, 0);

  // With 3 existing variants -> replaces active variant
  const threeVariants = cloneRoutineVariant(added.variants, base.id).variants;
  assert.equal(threeVariants.length, 3);
  const replaced = loadDecodedFmfIntoCategoryVariants(
    { ...decoded, name: 'Replaced Slot 2 Routine', frequency: 0 },
    threeVariants,
    threeVariants[1].id,
    { leftTaker: 'Steven Berghuis', rightTaker: 'Steven Berghuis' },
  );
  assert.equal(replaced.mode, 'replaced');
  assert.equal(replaced.variants.length, 3);
  assert.equal(replaced.variants[1].name, 'Replaced Slot 2 Routine');
  assert.equal(replaced.variants[1].frequencyWeight, 2);

  // Ensure zero CA/PA or hidden attributes leak into routine state
  const json = JSON.stringify(replaced.variants);
  assert.doesNotMatch(json, /currentAbility|potentialAbility|\brawCA\b|\brawPA\b/i);
});
