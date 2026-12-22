/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure multi-variant set-piece editor engine (R718, Fm-Match-Lab parity).
 * Kept free of runtime imports from `fmfSetPieceExporter.ts` so `SetPiecesAndTraining.tsx`
 * retains its lazy-loaded FMF codec boundary (R543).
 * Uses strictly visible FM27 1–20 attributes (zero raw CA/PA or hidden attributes).
 */

import type {
  CustomSetPieceRoutinesByCategory,
  SetPieceAssignment,
  SetPieceCategoryKey,
  SetPieceFmfExtension,
  SetPieceFrequencyWeight,
  SetPieceHubGroup,
  SetPiecePhase,
  SetPieceRoutine,
  SetPieceThrowInStyle,
  SetPieceThrowInThirdStyles,
} from '../types/fm27';

export const MIN_VARIANTS_PER_CATEGORY = 1;
export const MAX_VARIANTS_PER_CATEGORY = 3;
export const MAX_ROUTINE_NAME_LENGTH = 64;
export const REV60_GROUP_COUNT = 8;

export type SetPieceFkSubType = 'direct' | 'wide' | 'indirect';
export type SetPieceStrategyKind = 'corner_target' | 'free_kick_risk' | 'defensive_line';

export interface SetPieceCategoryEditorMeta {
  readonly category: SetPieceCategoryKey;
  readonly label: string;
  readonly hubGroup: Exclude<SetPieceHubGroup, 'penalties'>;
  readonly phase: SetPiecePhase;
  readonly fkSubType?: SetPieceFkSubType;
  readonly extension: SetPieceFmfExtension;
  readonly hasSwing: boolean;
  readonly hasStrategy: boolean;
  readonly strategyKind: SetPieceStrategyKind | null;
}

export const ALL_SET_PIECE_CATEGORIES: readonly SetPieceCategoryKey[] = [
  'attacking_corners',
  'defending_corners',
  'attacking_fk_direct',
  'attacking_fk_wide',
  'attacking_fk_indirect',
  'defending_fk_direct',
  'defending_fk_wide',
  'defending_fk_indirect',
  'attacking_throw_ins',
  'defending_throw_ins',
] as const;

export const SET_PIECE_CATEGORY_META: Readonly<
  Record<SetPieceCategoryKey, SetPieceCategoryEditorMeta>
> = {
  attacking_corners: {
    category: 'attacking_corners',
    label: 'Attacking Corners',
    hubGroup: 'corners',
    phase: 'attacking',
    extension: '.acspr',
    hasSwing: true,
    hasStrategy: true,
    strategyKind: 'corner_target',
  },
  defending_corners: {
    category: 'defending_corners',
    label: 'Defending Corners',
    hubGroup: 'corners',
    phase: 'defending',
    extension: '.dcspr',
    hasSwing: false,
    hasStrategy: false,
    strategyKind: null,
  },
  attacking_fk_direct: {
    category: 'attacking_fk_direct',
    label: 'Attacking Direct Free Kicks',
    hubGroup: 'free_kicks',
    phase: 'attacking',
    fkSubType: 'direct',
    extension: '.afkspr',
    hasSwing: false,
    hasStrategy: true,
    strategyKind: 'free_kick_risk',
  },
  attacking_fk_wide: {
    category: 'attacking_fk_wide',
    label: 'Attacking Wide Free Kicks',
    hubGroup: 'free_kicks',
    phase: 'attacking',
    fkSubType: 'wide',
    extension: '.afkspr',
    hasSwing: true,
    hasStrategy: true,
    strategyKind: 'free_kick_risk',
  },
  attacking_fk_indirect: {
    category: 'attacking_fk_indirect',
    label: 'Attacking Indirect Free Kicks',
    hubGroup: 'free_kicks',
    phase: 'attacking',
    fkSubType: 'indirect',
    extension: '.afkspr',
    hasSwing: false,
    hasStrategy: true,
    strategyKind: 'free_kick_risk',
  },
  defending_fk_direct: {
    category: 'defending_fk_direct',
    label: 'Defending Direct Free Kicks',
    hubGroup: 'free_kicks',
    phase: 'defending',
    fkSubType: 'direct',
    extension: '.dfkspr',
    hasSwing: false,
    hasStrategy: false,
    strategyKind: null,
  },
  defending_fk_wide: {
    category: 'defending_fk_wide',
    label: 'Defending Wide Free Kicks',
    hubGroup: 'free_kicks',
    phase: 'defending',
    fkSubType: 'wide',
    extension: '.dfkspr',
    hasSwing: false,
    hasStrategy: true,
    strategyKind: 'defensive_line',
  },
  defending_fk_indirect: {
    category: 'defending_fk_indirect',
    label: 'Defending Indirect Free Kicks',
    hubGroup: 'free_kicks',
    phase: 'defending',
    fkSubType: 'indirect',
    extension: '.dfkspr',
    hasSwing: false,
    hasStrategy: true,
    strategyKind: 'defensive_line',
  },
  attacking_throw_ins: {
    category: 'attacking_throw_ins',
    label: 'Attacking Throw-ins',
    hubGroup: 'throw_ins',
    phase: 'attacking',
    extension: '.tispr',
    hasSwing: false,
    hasStrategy: false,
    strategyKind: null,
  },
  defending_throw_ins: {
    category: 'defending_throw_ins',
    label: 'Defending Throw-ins',
    hubGroup: 'throw_ins',
    phase: 'defending',
    extension: '.tispr',
    hasSwing: false,
    hasStrategy: false,
    strategyKind: null,
  },
};

export interface Rev60RoleGroupDef {
  readonly id: number;
  readonly label: string;
  readonly prefix: string;
}

export const REV60_ROLE_GROUPS: readonly Rev60RoleGroupDef[] = [
  { id: 0, label: 'Aerial Threats', prefix: 'A' },
  { id: 1, label: 'Box Threats', prefix: 'B' },
  { id: 2, label: 'Creators', prefix: 'C' },
  { id: 3, label: 'Recovery Defenders', prefix: 'D' },
  { id: 4, label: 'Set-Piece Markers', prefix: 'M' },
  { id: 5, label: 'Set-Piece Takers', prefix: 'T' },
  { id: 6, label: 'Wall Anchors', prefix: 'W' },
  { id: 7, label: 'Counter Outlets', prefix: 'O' },
] as const;

export const DEFAULT_ROLE_GROUP_PRIORITY: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7];

export interface Rev60TaskOption {
  readonly id: number;
  readonly label: string;
}

export const REV60_TASK_OPTIONS: readonly Rev60TaskOption[] = [
  { id: 0, label: 'Balanced Role Duty' },
  { id: 1, label: 'Attack Near Post' },
  { id: 2, label: 'Attack Far Post' },
  { id: 3, label: 'Mark Keeper' },
  { id: 4, label: 'Attack Ball from Edge of Area' },
  { id: 5, label: 'Lurk Outside Area' },
  { id: 6, label: 'Stay Back' },
  { id: 7, label: 'Stay Back If Needed' },
  { id: 8, label: 'Zonal Mark 6-Yd Box' },
  { id: 9, label: 'Man Mark Primary Runner' },
  { id: 10, label: 'Form Wall' },
  { id: 11, label: 'Stay Forward (Counter Outlet)' },
  { id: 12, label: 'Come Short / Recycle Option' },
  { id: 13, label: 'Disrupt Wall / Sightline' },
  { id: 14, label: 'Launch Long Throw' },
  { id: 15, label: 'Attack Penalty Spot' },
] as const;

export const BACKUP_TASK_OPTIONS: readonly Rev60TaskOption[] = [
  { id: 0, label: 'None' },
  ...REV60_TASK_OPTIONS.slice(1),
];

export const FREQUENCY_WEIGHT_OPTIONS: ReadonlyArray<{
  readonly weight: SetPieceFrequencyWeight;
  readonly label: string;
  readonly shortLabel: string;
}> = [
  { weight: 2, label: 'Less often (2)', shortLabel: 'Less often' },
  { weight: 5, label: 'Normal (5)', shortLabel: 'Normal' },
  { weight: 8, label: 'More often (8)', shortLabel: 'More often' },
];

export const SWING_OPTIONS: ReadonlyArray<{ readonly value: number; readonly label: string }> = [
  { value: 0, label: 'Inswinger' },
  { value: 1, label: 'Outswinger' },
];

export const STRATEGY_OPTIONS_BY_KIND: Readonly<
  Record<SetPieceStrategyKind, ReadonlyArray<{ readonly value: number; readonly label: string }>>
> = {
  corner_target: [
    { value: 0, label: 'Near Post' },
    { value: 1, label: 'Centre' },
    { value: 2, label: 'Far Post' },
    { value: 3, label: 'Short' },
  ],
  free_kick_risk: [
    { value: 0, label: 'Direct Shot' },
    { value: 1, label: 'Balanced' },
    { value: 2, label: 'Far Overload' },
  ],
  defensive_line: [
    { value: 0, label: 'High Line' },
    { value: 1, label: 'Balanced' },
    { value: 2, label: 'Deep Line' },
  ],
};

export const THROW_IN_STYLE_OPTIONS: ReadonlyArray<{
  readonly value: SetPieceThrowInStyle;
  readonly label: string;
}> = [
  { value: 'short', label: 'Short' },
  { value: 'mixed', label: 'Mixed' },
  { value: 'long', label: 'Long' },
];

export const DEFAULT_THROW_IN_STYLES: Readonly<SetPieceThrowInThirdStyles> = {
  defensiveThird: 'short',
  middleThird: 'mixed',
  attackingThird: 'long',
};

export function resolveActiveCategoryKey(
  hubGroup: Exclude<SetPieceHubGroup, 'penalties'>,
  phase: SetPiecePhase,
  fkSubType: SetPieceFkSubType = 'direct',
): SetPieceCategoryKey {
  if (hubGroup === 'corners') {
    return phase === 'attacking' ? 'attacking_corners' : 'defending_corners';
  }
  if (hubGroup === 'throw_ins') {
    return phase === 'attacking' ? 'attacking_throw_ins' : 'defending_throw_ins';
  }
  return `${phase}_fk_${fkSubType}` as SetPieceCategoryKey;
}

export function isThrowInCategory(category: SetPieceCategoryKey): boolean {
  return category === 'attacking_throw_ins' || category === 'defending_throw_ins';
}

export function frequencyWeightToRev60Byte(weight: SetPieceFrequencyWeight | undefined): number {
  if (weight === 2) return 0;
  if (weight === 8) return 2;
  return 1;
}

export function rev60FrequencyByteToWeight(byte: number | undefined): SetPieceFrequencyWeight {
  if (byte === 0) return 2;
  if (byte === 2 || byte === 8) return 8;
  return 5;
}

export function inferAssignmentGroupId(code: string, role: string, instruction: string): number {
  const c = code.trim().toUpperCase();
  const r = role.toLowerCase();
  const inst = instruction.toLowerCase();
  if (c.startsWith('T') || r.includes('taker')) return 5;
  if (c.startsWith('W') || r.includes('wall') || inst.includes('wall')) return 6;
  if (c.startsWith('M') || r.includes('marker') || r.includes('tracker')) return 4;
  if (c.startsWith('O') || r.includes('counter') || inst.includes('stay forward')) return 7;
  if (
    c.startsWith('D') ||
    r.includes('recovery') ||
    r.includes('rest defence') ||
    inst.includes('stay back')
  ) {
    return 3;
  }
  if (c.startsWith('C') || c.startsWith('E') || r.includes('creator') || r.includes('short')) {
    return 2;
  }
  if (c.startsWith('B') || r.includes('box') || r.includes('edge') || r.includes('decoy')) {
    return 1;
  }
  return 0;
}

export function inferAssignmentTaskId(instruction: string): number {
  const inst = instruction.toLowerCase();
  if (inst.includes('long throw')) return 14;
  if (inst.includes('zonal') || inst.includes('6-yd') || inst.includes('18-yd')) return 8;
  if (inst.includes('man mark') || inst.includes('player mark') || inst.includes('mark short')) {
    return 9;
  }
  if (inst.includes('form wall') || inst.includes('2-man wall')) return 10;
  if (inst.includes('disrupt') || inst.includes('sightline')) return 13;
  if (inst.includes('mark keeper') || inst.includes('keeper')) return 3;
  if (inst.includes('near post')) return 1;
  if (inst.includes('far post')) return 2;
  if (inst.includes('attack ball from edge')) return 4;
  if (inst.includes('lurk outside') || inst.includes('edge of area')) return 5;
  if (inst.includes('stay back if needed')) return 7;
  if (inst.includes('stay back')) return 6;
  if (inst.includes('stay forward')) return 11;
  if (inst.includes('short') || inst.includes('recycle') || inst.includes('lay-off')) return 12;
  if (inst.includes('penalty spot')) return 15;
  return 0;
}

export function getTaskLabel(taskId: number): string {
  return REV60_TASK_OPTIONS.find((t) => t.id === taskId)?.label ?? `FM27 Task #${taskId}`;
}

export function getBackupTaskLabel(taskId: number): string {
  if (!taskId) return 'None';
  return getTaskLabel(taskId);
}

export function normalizeRoleGroupPriority(
  priority: readonly number[] | undefined,
  assignments: readonly SetPieceAssignment[],
): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  const pushValid = (id: number) => {
    if (Number.isInteger(id) && id >= 0 && id < REV60_GROUP_COUNT && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };
  if (Array.isArray(priority)) {
    for (const id of priority) pushValid(id);
  }
  for (const a of assignments) {
    const gid =
      typeof a.groupId === 'number'
        ? a.groupId
        : inferAssignmentGroupId(a.code, a.role, a.instruction);
    pushValid(gid);
  }
  for (const id of DEFAULT_ROLE_GROUP_PRIORITY) {
    pushValid(id);
  }
  return out;
}

export function formatRoutineDeliveryLabel(
  category: SetPieceCategoryKey,
  swing: number,
  strategy: number,
  fallbackDelivery: string,
  throwInStyles?: SetPieceThrowInThirdStyles,
): string {
  const meta = SET_PIECE_CATEGORY_META[category];
  if (isThrowInCategory(category) && throwInStyles) {
    const cap = (s: SetPieceThrowInStyle) => s.charAt(0).toUpperCase() + s.slice(1);
    return `Def ${cap(throwInStyles.defensiveThird)} · Mid ${cap(throwInStyles.middleThird)} · Att ${cap(throwInStyles.attackingThird)}`;
  }
  const swingText = meta.hasSwing ? (swing === 1 ? 'Outswinger' : 'Inswinger') : '';
  let strategyText = '';
  if (meta.hasStrategy && meta.strategyKind) {
    const opts = STRATEGY_OPTIONS_BY_KIND[meta.strategyKind];
    const match = opts.find((o) => o.value === strategy) ?? opts[1] ?? opts[0];
    if (meta.strategyKind === 'corner_target') {
      strategyText = match.value === 3 ? 'Play Short' : `Aim For ${match.label}`;
    } else {
      strategyText = match.label;
    }
  }
  if (swingText && strategyText) return `${swingText} · ${strategyText}`;
  if (swingText) return swingText;
  if (strategyText) return strategyText;
  return fallbackDelivery || meta.label;
}

export function normalizeRoutineForEditor(
  routine: SetPieceRoutine,
  categoryOverride?: SetPieceCategoryKey,
): SetPieceRoutine {
  const category = categoryOverride ?? routine.category ?? 'attacking_corners';
  const meta = SET_PIECE_CATEGORY_META[category];
  const assignments: SetPieceAssignment[] = routine.assignments.map((a) => {
    const groupId =
      typeof a.groupId === 'number' && a.groupId >= 0 && a.groupId < REV60_GROUP_COUNT
        ? a.groupId
        : inferAssignmentGroupId(a.code, a.role, a.instruction);
    const taskId =
      typeof a.taskId === 'number' && a.taskId >= 0 && a.taskId <= 255
        ? a.taskId
        : inferAssignmentTaskId(a.instruction);
    const backupTaskId =
      typeof a.backupTaskId === 'number' && a.backupTaskId >= 0 && a.backupTaskId <= 255
        ? a.backupTaskId
        : 0;
    return {
      ...a,
      groupId,
      taskId,
      backupTaskId,
      backupInstruction: a.backupInstruction ?? getBackupTaskLabel(backupTaskId),
    };
  });

  const swing = meta.hasSwing
    ? routine.swing === 0 || routine.swing === 1
      ? routine.swing
      : /outswing/i.test(routine.delivery)
        ? 1
        : 0
    : 255;

  let strategy = 255;
  if (meta.hasStrategy && meta.strategyKind) {
    const validMax = STRATEGY_OPTIONS_BY_KIND[meta.strategyKind].length - 1;
    if (
      typeof routine.strategy === 'number' &&
      Number.isInteger(routine.strategy) &&
      routine.strategy >= 0 &&
      routine.strategy <= validMax
    ) {
      strategy = routine.strategy;
    } else {
      const text = `${routine.delivery} ${routine.subType ?? ''} ${routine.name}`.toLowerCase();
      if (meta.strategyKind === 'corner_target') {
        strategy = text.includes('near post')
          ? 0
          : text.includes('far post')
            ? 2
            : text.includes('short')
              ? 3
              : 1;
      } else if (meta.strategyKind === 'defensive_line') {
        strategy = text.includes('high')
          ? 0
          : text.includes('deep') || text.includes('low')
            ? 2
            : 1;
      } else {
        strategy =
          text.includes('direct') || text.includes('shot')
            ? 0
            : text.includes('far') || text.includes('overload')
              ? 2
              : 1;
      }
    }
  }

  const frequencyWeight: SetPieceFrequencyWeight =
    routine.frequencyWeight === 2 || routine.frequencyWeight === 5 || routine.frequencyWeight === 8
      ? routine.frequencyWeight
      : 5;

  const roleGroupPriority = normalizeRoleGroupPriority(routine.roleGroupPriority, assignments);

  const throwInStyles: SetPieceThrowInThirdStyles | undefined = isThrowInCategory(category)
    ? {
        defensiveThird:
          routine.throwInStyles?.defensiveThird ?? DEFAULT_THROW_IN_STYLES.defensiveThird,
        middleThird: routine.throwInStyles?.middleThird ?? DEFAULT_THROW_IN_STYLES.middleThird,
        attackingThird:
          routine.throwInStyles?.attackingThird ??
          (/long throw/i.test(routine.delivery) ? 'long' : 'short'),
      }
    : undefined;

  return {
    ...routine,
    category,
    hubGroup: meta.hubGroup,
    phase: meta.phase,
    fmfExtension: meta.extension,
    frequencyWeight,
    swing,
    strategy,
    roleGroupPriority,
    ...(throwInStyles ? { throwInStyles } : {}),
    assignments,
  };
}

export function getEffectiveVariantsForCategory(
  category: SetPieceCategoryKey,
  defaultRoutines: readonly SetPieceRoutine[],
  customByCategory?: CustomSetPieceRoutinesByCategory | null,
): SetPieceRoutine[] {
  const customList = customByCategory?.[category];
  if (Array.isArray(customList) && customList.length >= MIN_VARIANTS_PER_CATEGORY) {
    return customList
      .slice(0, MAX_VARIANTS_PER_CATEGORY)
      .map((r) => normalizeRoutineForEditor(r, category));
  }
  const defaults = defaultRoutines
    .filter((r) => r.category === category)
    .slice(0, MAX_VARIANTS_PER_CATEGORY)
    .map((r) => normalizeRoutineForEditor(r, category));
  return defaults;
}

export function collectAllEffectiveRoutines(
  defaultRoutines: readonly SetPieceRoutine[],
  customByCategory?: CustomSetPieceRoutinesByCategory | null,
): SetPieceRoutine[] {
  const all: SetPieceRoutine[] = [];
  for (const category of ALL_SET_PIECE_CATEGORIES) {
    all.push(...getEffectiveVariantsForCategory(category, defaultRoutines, customByCategory));
  }
  return all;
}

export function cloneRoutineVariant(
  variants: readonly SetPieceRoutine[],
  sourceRoutineId: string,
): { variants: SetPieceRoutine[]; cloned: SetPieceRoutine | null } {
  if (variants.length >= MAX_VARIANTS_PER_CATEGORY || variants.length === 0) {
    return { variants: [...variants], cloned: null };
  }
  const source = variants.find((v) => v.id === sourceRoutineId) ?? variants[0];
  const existingIds = new Set(variants.map((v) => v.id));
  let suffix = variants.length + 1;
  let nextId = `${source.id}-v${suffix}`;
  while (existingIds.has(nextId)) {
    suffix += 1;
    nextId = `${source.id}-v${suffix}`;
  }
  const baseName = (source.name.split('—')[1]?.trim() || source.name).slice(
    0,
    MAX_ROUTINE_NAME_LENGTH - 12,
  );
  const cloned: SetPieceRoutine = {
    ...source,
    id: nextId,
    name: `${baseName} (Variant ${variants.length + 1})`,
    subType: `Variant ${variants.length + 1}`,
    isCustom: true,
    roleGroupPriority: source.roleGroupPriority ? [...source.roleGroupPriority] : undefined,
    throwInStyles: source.throwInStyles ? { ...source.throwInStyles } : undefined,
    assignments: source.assignments.map((a) => ({ ...a })),
  };
  return { variants: [...variants, cloned], cloned };
}

export function deleteRoutineVariant(
  variants: readonly SetPieceRoutine[],
  targetId: string,
): { variants: SetPieceRoutine[]; nextActiveId: string | null } {
  if (variants.length <= MIN_VARIANTS_PER_CATEGORY) {
    return { variants: [...variants], nextActiveId: variants[0]?.id ?? null };
  }
  const idx = variants.findIndex((v) => v.id === targetId);
  if (idx === -1) {
    return { variants: [...variants], nextActiveId: variants[0]?.id ?? null };
  }
  const next = variants.filter((v) => v.id !== targetId);
  const nextActive = next[Math.min(idx, next.length - 1)] ?? next[0];
  return { variants: next, nextActiveId: nextActive?.id ?? null };
}

export function updateRoutineVariantInList(
  variants: readonly SetPieceRoutine[],
  targetId: string,
  updater: (routine: SetPieceRoutine) => SetPieceRoutine,
): SetPieceRoutine[] {
  return variants.map((v) => (v.id === targetId ? { ...updater(v), isCustom: true } : v));
}

export function reorderRoleGroupPriority(
  priority: readonly number[],
  fromIndex: number,
  toIndex: number,
): number[] {
  const list = [...priority];
  if (
    fromIndex < 0 ||
    fromIndex >= list.length ||
    toIndex < 0 ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return list;
  }
  const [moved] = list.splice(fromIndex, 1);
  list.splice(toIndex, 0, moved);
  return list;
}

export function updateRoutineSlotTask(
  routine: SetPieceRoutine,
  slotIndex: number,
  kind: 'main' | 'backup',
  taskId: number,
): SetPieceRoutine {
  if (slotIndex < 0 || slotIndex >= routine.assignments.length) return routine;
  const assignments = routine.assignments.map((a, idx) => {
    if (idx !== slotIndex) return a;
    if (kind === 'main') {
      return {
        ...a,
        taskId,
        instruction: getTaskLabel(taskId),
      };
    }
    return {
      ...a,
      backupTaskId: taskId,
      backupInstruction: getBackupTaskLabel(taskId),
    };
  });
  return {
    ...routine,
    isCustom: true,
    assignments,
  };
}

export function updateCategoryThrowInStyles(
  variants: readonly SetPieceRoutine[],
  third: keyof SetPieceThrowInThirdStyles,
  style: SetPieceThrowInStyle,
): SetPieceRoutine[] {
  return variants.map((v) => {
    const category = v.category ?? 'attacking_throw_ins';
    const nextStyles: SetPieceThrowInThirdStyles = {
      ...(v.throwInStyles ?? DEFAULT_THROW_IN_STYLES),
      [third]: style,
    };
    return {
      ...v,
      isCustom: true,
      throwInStyles: nextStyles,
      delivery: formatRoutineDeliveryLabel(
        category,
        v.swing ?? 255,
        v.strategy ?? 255,
        v.delivery,
        nextStyles,
      ),
    };
  });
}

export interface DecodedFmfRoutineForImport {
  readonly category: SetPieceCategoryKey;
  readonly name: string;
  readonly swing: number;
  readonly strategy: number;
  readonly priority: readonly number[];
  readonly frequency: number;
  readonly deliveryLabel: string;
  readonly slots: ReadonlyArray<{
    readonly slotCode: string;
    readonly groupId: number;
    readonly groupLabel: string;
    readonly taskId: number;
    readonly instruction: string;
    readonly backupTaskId: number;
  }>;
  readonly auditRows: ReadonlyArray<{
    readonly slotCode: string;
    readonly specialistName: string;
    readonly visibleMetrics: string;
  }>;
}

/**
 * Converts a decoded FM27 Rev-60 `.fmf` routine (plus visible-attribute specialist audit matches)
 * into an editable `SetPieceRoutine` and merges it into the category's 1..3 variant list.
 * Adds a new variant if fewer than 3 exist, or replaces the active variant if already at 3/3.
 */
export function loadDecodedFmfIntoCategoryVariants(
  imported: DecodedFmfRoutineForImport,
  existingVariants: readonly SetPieceRoutine[],
  activeVariantId: string | null,
  fallbackTakers: { leftTaker: string; rightTaker: string },
): { variants: SetPieceRoutine[]; loaded: SetPieceRoutine; mode: 'added' | 'replaced' } {
  const meta = SET_PIECE_CATEGORY_META[imported.category];
  const frequencyWeight = rev60FrequencyByteToWeight(imported.frequency);
  const existingIds = new Set(existingVariants.map((v) => v.id));
  let seq = existingVariants.length + 1;
  let nextId = `imported-${imported.category}-${seq}`;
  while (existingIds.has(nextId)) {
    seq += 1;
    nextId = `imported-${imported.category}-${seq}`;
  }

  const assignments: SetPieceAssignment[] = imported.slots.map((slot, idx) => {
    const auditRow = imported.auditRows[idx];
    const playerLabel =
      auditRow && auditRow.specialistName && auditRow.specialistName !== 'Unassigned'
        ? auditRow.visibleMetrics
          ? `${auditRow.specialistName} (${auditRow.visibleMetrics})`
          : auditRow.specialistName
        : 'Unassigned';
    return {
      code: slot.slotCode,
      role: slot.groupLabel,
      player: playerLabel,
      instruction: slot.instruction || getTaskLabel(slot.taskId),
      groupId: slot.groupId,
      taskId: slot.taskId,
      backupTaskId: slot.backupTaskId,
      backupInstruction: getBackupTaskLabel(slot.backupTaskId),
    };
  });

  const cleanName = (imported.name || meta.label).trim().slice(0, MAX_ROUTINE_NAME_LENGTH);
  const loaded = normalizeRoutineForEditor(
    {
      id: nextId,
      name: cleanName || meta.label,
      delivery: imported.deliveryLabel || meta.label,
      leftTaker: fallbackTakers.leftTaker,
      rightTaker: fallbackTakers.rightTaker,
      category: imported.category,
      hubGroup: meta.hubGroup,
      phase: meta.phase,
      subType: cleanName || meta.label,
      fmfExtension: meta.extension,
      frequencyWeight,
      swing: imported.swing,
      strategy: imported.strategy,
      roleGroupPriority: [...imported.priority],
      isCustom: true,
      assignments,
      auditNote: `Loaded from imported ${meta.extension} routine using visible 1–20 squad attributes.`,
    },
    imported.category,
  );

  if (existingVariants.length < MAX_VARIANTS_PER_CATEGORY) {
    return {
      variants: [...existingVariants, loaded],
      loaded,
      mode: 'added',
    };
  }

  const replaceIdx = existingVariants.findIndex((v) => v.id === activeVariantId);
  const targetIdx = replaceIdx >= 0 ? replaceIdx : existingVariants.length - 1;
  const nextVariants = existingVariants.map((v, idx) => (idx === targetIdx ? loaded : v));
  return {
    variants: nextVariants,
    loaded,
    mode: 'replaced',
  };
}
