import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Crosshair,
  Download,
  GripVertical,
  Pencil,
  RotateCcw,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import { EmptyStatePanel } from './EmptyStatePanel';
import { DataTable } from './DataTable';
import { OverlayBoundary } from './LazyBoundary';
import { MobileViewLensPicker, type MobileViewLensOption } from './mobile/MobileViewLensPicker';
import type {
  ImportedRoutineErrorState,
  SetPieceOverwriteTarget,
} from './SetPieceImportAuditDrawer';
import { useInlineConfirm } from '../hooks/useInlineConfirm';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { ActionButton, PrimaryButton } from './ui/PrimaryButton';
import { EMPTY_STATES } from '../utils/emptyStateCopy';
import {
  CustomSetPieceRoutinesByCategory,
  PlayerRecord,
  SetPieceCategoryKey,
  SetPieceHubGroup,
  SetPiecePhase,
  SetPieceRoutine,
  SetPieceThrowInStyle,
  SetPieceThrowInThirdStyles,
} from '../types/fm27';
import { buildDynamicSetPieceRoutines } from '../utils/fmSyncEngine';
import { MISSING_VALUE } from '../utils/formatting';
import {
  decodeSetPiecesByCategory,
  formatDecodedSetPiecesForCategory,
  formatDecodedSetPiecesSummary,
} from '../utils/trainingPlanner';
import {
  BACKUP_TASK_OPTIONS,
  cloneRoutineVariant,
  collectAllEffectiveRoutines,
  DEFAULT_THROW_IN_STYLES,
  deleteRoutineVariant,
  formatRoutineDeliveryLabel,
  FREQUENCY_WEIGHT_OPTIONS,
  getEffectiveVariantsForCategory,
  isThrowInCategory,
  loadDecodedFmfIntoCategoryVariants,
  MAX_ROUTINE_NAME_LENGTH,
  MAX_VARIANTS_PER_CATEGORY,
  MIN_VARIANTS_PER_CATEGORY,
  reorderRoleGroupPriority,
  resolveActiveCategoryKey,
  REV60_ROLE_GROUPS,
  REV60_TASK_OPTIONS,
  SET_PIECE_CATEGORY_META,
  STRATEGY_OPTIONS_BY_KIND,
  SWING_OPTIONS,
  THROW_IN_STYLE_OPTIONS,
  updateCategoryThrowInStyles,
  updateRoutineSlotTask,
  updateRoutineVariantInList,
  type SetPieceFkSubType,
} from '../utils/setPieceEditor';
import type { ImportedRoutineAuditResult } from '../utils/fmfSetPieceExporter';
import { feedback } from '../utils/feedbackBus';
import {
  captureEvent,
  reportWorkflowFailure,
  type SetPieceFmfImportFailureReasonValue,
  type SetPieceRoutineFieldGroupValue,
} from '../utils/telemetry';

const MAX_FMF_ARCHIVE_BYTES = 2 * 1024 * 1024;

const SetPieceImportAuditDrawer = createRetryableLazy(() =>
  import('./SetPieceImportAuditDrawer').then((m) => ({ default: m.SetPieceImportAuditDrawer })),
);

interface SetPiecesAndTrainingProps {
  players: PlayerRecord[];
  setPieces?: Record<string, unknown> | null;
  customSetPieceRoutines?: CustomSetPieceRoutinesByCategory;
  onChangeCustomSetPieceRoutines?: (next: CustomSetPieceRoutinesByCategory | undefined) => void;
  clubName: string;
  onRequestImport?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  isColdStartHydrated?: boolean;
}

const CATEGORY_OPTIONS: readonly MobileViewLensOption<SetPieceHubGroup>[] = [
  {
    id: 'corners',
    label: 'Corners',
    detail: 'Attacking & defending corner routines',
  },
  {
    id: 'free_kicks',
    label: 'Free Kicks',
    detail: 'Direct, wide, and indirect routines',
  },
  {
    id: 'throw_ins',
    label: 'Throw-ins',
    detail: 'Attacking & defending throw-in routines',
  },
  { id: 'penalties', label: 'Penalties', detail: 'Penalty taker ladder synced with Matchday' },
];

interface SpecialistRow {
  rankLabel: string;
  name: string;
  metrics: string;
}

interface SpecialistCardSpec {
  title: string;
  badge: string;
  tone: 'positive' | 'info' | 'neutral';
  rows: SpecialistRow[];
}

const toRows = <T extends { name: string }>(
  items: T[],
  limit: number,
  rankFn: (item: T, idx: number) => string,
  metricsFn: (item: T) => string,
): SpecialistRow[] =>
  items.slice(0, limit).map((item, idx) => ({
    rankLabel: rankFn(item, idx),
    name: item.name,
    metrics: metricsFn(item),
  }));

export const SetPiecesAndTraining: React.FC<SetPiecesAndTrainingProps> = ({
  players,
  setPieces = null,
  customSetPieceRoutines: controlledCustomRoutines,
  onChangeCustomSetPieceRoutines,
  clubName,
  onRequestImport,
  onTrySampleClub,
  isLoadingSampleClub = false,
  isColdStartHydrated = true,
}) => {
  const decodedSetPiecesLine = useMemo(() => formatDecodedSetPiecesSummary(setPieces), [setPieces]);
  const decodedByCategory = useMemo(() => decodeSetPiecesByCategory(setPieces), [setPieces]);
  const setPieceSummary = useMemo(() => buildDynamicSetPieceRoutines(players), [players]);

  const [localCustomRoutines, setLocalCustomRoutines] = useState<CustomSetPieceRoutinesByCategory>(
    {},
  );
  const effectiveCustomRoutines = onChangeCustomSetPieceRoutines
    ? (controlledCustomRoutines ?? {})
    : localCustomRoutines;

  const commitCustomRoutines = (next: CustomSetPieceRoutinesByCategory) => {
    const cleaned: CustomSetPieceRoutinesByCategory = {};
    for (const [k, v] of Object.entries(next)) {
      if (Array.isArray(v) && v.length > 0) {
        cleaned[k as SetPieceCategoryKey] = v;
      }
    }
    const hasEntries = Object.keys(cleaned).length > 0;
    if (onChangeCustomSetPieceRoutines) {
      onChangeCustomSetPieceRoutines(hasEntries ? cleaned : undefined);
    } else {
      setLocalCustomRoutines(cleaned);
    }
  };

  const [activeCategory, setActiveCategory] = useState<SetPieceHubGroup>('corners');
  const [activePhase, setActivePhase] = useState<SetPiecePhase>('attacking');
  const [activeFkSubType, setActiveFkSubType] = useState<SetPieceFkSubType>('direct');
  const [selectedRoutineByKey, setSelectedRoutineByKey] = useState<Record<string, string>>({});
  const [draggedPriorityIndex, setDraggedPriorityIndex] = useState<number | null>(null);
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [importedAudit, setImportedAudit] = useState<ImportedRoutineAuditResult | null>(null);
  const [importError, setImportError] = useState<ImportedRoutineErrorState | null>(null);
  useEffect(() => {
    setAuditDrawerOpen(false);
    setImportedAudit(null);
    setImportError(null);
  }, [clubName]);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const variantNameInputRef = useRef<HTMLInputElement | null>(null);
  const variantNameDirtyRef = useRef(false);

  const activeCategoryKey: SetPieceCategoryKey | null =
    activeCategory === 'penalties'
      ? null
      : resolveActiveCategoryKey(activeCategory, activePhase, activeFkSubType);

  const activeCategoryMeta = activeCategoryKey ? SET_PIECE_CATEGORY_META[activeCategoryKey] : null;

  const categoryVariants: SetPieceRoutine[] =
    players.length > 0 && activeCategoryKey
      ? getEffectiveVariantsForCategory(
          activeCategoryKey,
          setPieceSummary.routines,
          effectiveCustomRoutines,
        )
      : [];

  const isCategoryCustomized = Boolean(
    activeCategoryKey && effectiveCustomRoutines[activeCategoryKey]?.length,
  );

  const selectionKey = activeCategoryKey ?? 'penalties';
  const preferredId = selectedRoutineByKey[selectionKey];
  const activeRoutine =
    categoryVariants.find((r) => r.id === preferredId) || categoryVariants[0] || null;
  const activeRoutineId = activeRoutine?.id ?? null;
  const activeRoutineName = activeRoutine?.name ?? '';

  const [variantNameDraft, setVariantNameDraft] = useState<{
    id: string | null;
    value: string;
  } | null>(null);

  const deleteVariantConfirm = useInlineConfirm<string>({
    armedMessage: `Confirm deleting variant "${activeRoutineName}". Activate Confirm Delete to remove it, or press Escape or Cancel.`,
    cancelledMessage: 'Delete variant cancelled.',
    confirmedMessage: 'Set-piece variant deleted.',
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });

  const resetDefaultsConfirm = useInlineConfirm<SetPieceCategoryKey>({
    armedMessage: `Confirm resetting ${activeCategoryMeta?.label ?? 'this category'} to auto-generated defaults. Activate Confirm Reset to proceed, or press Escape or Cancel.`,
    cancelledMessage: 'Reset defaults cancelled.',
    confirmedMessage: `Reset ${activeCategoryMeta?.label ?? 'category'} to auto-generated defaults.`,
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });

  const cancelDeleteVariantConfirm = deleteVariantConfirm.cancel;
  const cancelResetDefaultsConfirm = resetDefaultsConfirm.cancel;
  const prevDeleteStatusRef = useRef(deleteVariantConfirm.statusMessage);
  const prevResetStatusRef = useRef(resetDefaultsConfirm.statusMessage);
  const liveStatusMessageRef = useRef('');

  if (deleteVariantConfirm.statusMessage !== prevDeleteStatusRef.current) {
    prevDeleteStatusRef.current = deleteVariantConfirm.statusMessage;
    if (deleteVariantConfirm.statusMessage) {
      liveStatusMessageRef.current = deleteVariantConfirm.statusMessage;
    }
  }
  if (resetDefaultsConfirm.statusMessage !== prevResetStatusRef.current) {
    prevResetStatusRef.current = resetDefaultsConfirm.statusMessage;
    if (resetDefaultsConfirm.statusMessage) {
      liveStatusMessageRef.current = resetDefaultsConfirm.statusMessage;
    }
  }

  useEffect(() => {
    variantNameDirtyRef.current = false;
  }, [activeRoutineId]);

  useEffect(() => {
    setVariantNameDraft(null);
  }, [activeRoutineId, activeRoutineName]);

  useEffect(() => {
    cancelDeleteVariantConfirm({ restoreFocus: false, silent: true });
    cancelResetDefaultsConfirm({ restoreFocus: false, silent: true });
  }, [
    activeCategory,
    activePhase,
    activeFkSubType,
    activeRoutineId,
    cancelDeleteVariantConfirm,
    cancelResetDefaultsConfirm,
  ]);

  const auditOverwriteTargetByCategory = useMemo<
    Partial<Record<SetPieceCategoryKey, SetPieceOverwriteTarget>>
  >(() => {
    if (!importedAudit || players.length === 0) return {};
    const categories = new Set<SetPieceCategoryKey>();
    categories.add(importedAudit.archive.category);
    for (const entry of importedAudit.routines) {
      categories.add(entry.category);
    }
    const map: Partial<Record<SetPieceCategoryKey, SetPieceOverwriteTarget>> = {};
    for (const category of categories) {
      const existing = getEffectiveVariantsForCategory(
        category,
        setPieceSummary.routines,
        effectiveCustomRoutines,
      );
      if (existing.length >= MAX_VARIANTS_PER_CATEGORY) {
        const activeTargetId = selectedRoutineByKey[category] ?? existing[0]?.id ?? null;
        const replaceIdx = existing.findIndex((v) => v.id === activeTargetId);
        const target = existing[replaceIdx >= 0 ? replaceIdx : existing.length - 1];
        if (target) {
          map[category] = {
            variantCount: existing.length,
            replacedVariantName: target.name,
          };
        }
      }
    }
    return map;
  }, [
    importedAudit,
    players.length,
    setPieceSummary.routines,
    effectiveCustomRoutines,
    selectedRoutineByKey,
  ]);

  if (players.length === 0) {
    return (
      <EmptyStatePanel
        copy={EMPTY_STATES.setpieces}
        onRequestImport={onRequestImport}
        onTrySampleClub={onTrySampleClub}
        isLoadingSampleClub={isLoadingSampleClub}
        isColdStartHydrated={isColdStartHydrated}
        icon={<Crosshair className="h-5 w-5" />}
      />
    );
  }

  const displayClub =
    clubName && clubName !== '--' && clubName !== 'Awaiting .fm Save' ? clubName : 'Managed Club';

  const displayedVariantName =
    variantNameDraft && variantNameDraft.id === activeRoutineId
      ? variantNameDraft.value
      : activeRoutineName;

  const updateActiveCategoryVariants = (nextVariants: SetPieceRoutine[]) => {
    if (!activeCategoryKey) return;
    commitCustomRoutines({
      ...effectiveCustomRoutines,
      [activeCategoryKey]: nextVariants.slice(0, MAX_VARIANTS_PER_CATEGORY),
    });
  };

  const handleCloneVariant = () => {
    if (!activeCategoryKey || !activeRoutine) return;
    const { variants, cloned } = cloneRoutineVariant(categoryVariants, activeRoutine.id);
    if (!cloned) return;
    updateActiveCategoryVariants(variants);
    setSelectedRoutineByKey((prev) => ({ ...prev, [activeCategoryKey]: cloned.id }));
    captureEvent('set_piece_variant_cloned', {
      category: activeCategoryKey,
      variant_count: variants.length,
    });
    feedback.success(
      `Cloned variant "${cloned.name}" (${variants.length}/${MAX_VARIANTS_PER_CATEGORY}).`,
    );
  };

  const handleDeleteVariant = () => {
    if (!activeCategoryKey || !activeRoutine) return;
    if (categoryVariants.length <= MIN_VARIANTS_PER_CATEGORY) return;
    const deletedName = activeRoutine.name;
    const { variants, nextActiveId } = deleteRoutineVariant(categoryVariants, activeRoutine.id);
    updateActiveCategoryVariants(variants);
    if (nextActiveId) {
      setSelectedRoutineByKey((prev) => ({ ...prev, [activeCategoryKey]: nextActiveId }));
    }
    deleteVariantConfirm.complete(`Deleted variant "${deletedName}".`);
    captureEvent('set_piece_variant_deleted', {
      category: activeCategoryKey,
      variant_count: variants.length,
    });
    feedback.success(
      `Deleted variant (${variants.length}/${MAX_VARIANTS_PER_CATEGORY} remaining).`,
    );
  };

  const handleResetCategoryDefaults = () => {
    if (!activeCategoryKey) return;
    const next = { ...effectiveCustomRoutines };
    delete next[activeCategoryKey];
    commitCustomRoutines(next);
    setSelectedRoutineByKey((prev) => {
      const copy = { ...prev };
      delete copy[activeCategoryKey];
      return copy;
    });
    resetDefaultsConfirm.complete(
      `Reset ${activeCategoryMeta?.label ?? 'category'} to auto-generated defaults.`,
    );
    captureEvent('set_piece_category_reset', { category: activeCategoryKey });
    feedback.success(
      `Reset ${activeCategoryMeta?.label ?? 'category'} to auto-generated defaults.`,
    );
  };

  const handleUpdateActiveRoutine = (
    updater: (routine: SetPieceRoutine) => SetPieceRoutine,
    fieldGroup?: SetPieceRoutineFieldGroupValue,
  ) => {
    if (!activeCategoryKey || !activeRoutine) return;
    updateActiveCategoryVariants(
      updateRoutineVariantInList(categoryVariants, activeRoutine.id, updater),
    );
    if (fieldGroup) {
      captureEvent('set_piece_routine_edited', {
        category: activeCategoryKey,
        field_group: fieldGroup,
      });
    }
  };

  const handleThrowInStyleChange = (
    third: keyof SetPieceThrowInThirdStyles,
    style: SetPieceThrowInStyle,
  ) => {
    if (!activeCategoryKey) return;
    updateActiveCategoryVariants(updateCategoryThrowInStyles(categoryVariants, third, style));
    captureEvent('set_piece_throw_in_style_changed', { third, style });
  };

  const handleLoadImportedIntoEditor = (entryIndex: number) => {
    if (!importedAudit) return;
    const archiveEntries =
      importedAudit.archive.routines && importedAudit.archive.routines.length > 0
        ? importedAudit.archive.routines
        : [
            {
              entryName: importedAudit.archive.title || importedAudit.archive.categoryLabel,
              category: importedAudit.archive.category,
              categoryLabel: importedAudit.archive.categoryLabel,
              extension: importedAudit.archive.extension,
              title: importedAudit.archive.title,
              deliveryLabel: importedAudit.archive.deliveryLabel,
              takerFootLabel: importedAudit.archive.takerFootLabel,
              frequency: importedAudit.archive.frequency,
              frequencyLabel: importedAudit.archive.frequencyLabel,
              routine: importedAudit.archive.routine,
              slots: importedAudit.archive.slots,
            },
          ];
    const sourceEntry = archiveEntries[entryIndex] ?? archiveEntries[0];
    if (!sourceEntry) return;

    const auditEntry = importedAudit.routines[entryIndex] ?? importedAudit.routines[0];
    const targetCategory = sourceEntry.category;
    const targetMeta = SET_PIECE_CATEGORY_META[targetCategory];
    const existingVariants = getEffectiveVariantsForCategory(
      targetCategory,
      setPieceSummary.routines,
      effectiveCustomRoutines,
    );
    const activeTargetId = selectedRoutineByKey[targetCategory] ?? existingVariants[0]?.id ?? null;
    const defaultForCategory = setPieceSummary.routines.find((r) => r.category === targetCategory);

    const { variants, loaded, mode } = loadDecodedFmfIntoCategoryVariants(
      {
        category: targetCategory,
        name: sourceEntry.routine.name || sourceEntry.title || targetMeta.label,
        swing: sourceEntry.routine.swing,
        strategy: sourceEntry.routine.strategy,
        priority: sourceEntry.routine.priority,
        frequency: sourceEntry.routine.frequency,
        deliveryLabel: sourceEntry.deliveryLabel,
        slots: sourceEntry.slots,
        auditRows: auditEntry?.rows ?? [],
      },
      existingVariants,
      activeTargetId,
      {
        leftTaker: defaultForCategory?.leftTaker ?? 'Squad Specialist',
        rightTaker: defaultForCategory?.rightTaker ?? 'Squad Specialist',
      },
    );

    commitCustomRoutines({
      ...effectiveCustomRoutines,
      [targetCategory]: variants,
    });
    setActiveCategory(targetMeta.hubGroup);
    setActivePhase(targetMeta.phase);
    if (targetMeta.fkSubType) {
      setActiveFkSubType(targetMeta.fkSubType);
    }
    setSelectedRoutineByKey((prev) => ({
      ...prev,
      [targetCategory]: loaded.id,
    }));
    setAuditDrawerOpen(false);
    captureEvent('set_piece_audit_loaded', {
      category: targetCategory,
      mode,
      from_pack: Boolean(importedAudit.archive.isPack || importedAudit.routines.length > 1),
    });
    feedback.success(
      mode === 'added'
        ? `Loaded "${loaded.name}" into ${targetMeta.label} as Variant ${variants.length}/${MAX_VARIANTS_PER_CATEGORY}.`
        : `Replaced active ${targetMeta.label} variant with "${loaded.name}".`,
    );
  };

  const categoryDecodedLine =
    formatDecodedSetPiecesForCategory(decodedByCategory, activeCategory) || decodedSetPiecesLine;

  const activeCategoryLabel =
    CATEGORY_OPTIONS.find((o) => o.id === activeCategory)?.label ?? 'Corners';

  const specialistCards: SpecialistCardSpec[] = (() => {
    const s = setPieceSummary;
    const fmt = (value: number | null) => (value !== null ? String(value) : MISSING_VALUE);
    const rankNum = (i: { rank: number }) => String(i.rank);
    const penMetrics = (i: (typeof s.penaltyTakers)[number]) =>
      `Pen ${fmt(i.penalties)} · Cmp ${fmt(i.composure)} · Fin ${fmt(i.finishing)}`;
    const aerialRows = (n: number) =>
      toRows(
        s.aerialThreats,
        n,
        rankNum,
        (i) => `JR ${fmt(i.jumpingReach)} · Hdr ${fmt(i.heading)} · Brv ${fmt(i.bravery)}`,
      );
    const markerRows = () =>
      toRows(
        s.defensiveMarkers,
        3,
        rankNum,
        (i) => `Mrk ${fmt(i.marking)} · Pos ${fmt(i.positioning)} · JR ${fmt(i.jumpingReach)}`,
      );
    const recoveryRows = (n: number) =>
      toRows(
        s.recoveryDefenders,
        n,
        (_, idx) => `D${idx + 1}`,
        (i) => `Pac ${fmt(i.pace)} · Acc ${fmt(i.acceleration)} · Tck ${fmt(i.tackling)}`,
      );

    if (activeCategory === 'corners') {
      return [
        {
          title: 'Aerial Box Targets',
          badge: 'JR + HDR',
          tone: 'positive',
          rows: toRows(
            s.aerialThreats,
            4,
            (i) => `A${i.rank}`,
            (i) => `JR ${fmt(i.jumpingReach)} · Hdr ${fmt(i.heading)}`,
          ),
        },
        {
          title: 'Corner Takers (L / R)',
          badge: 'INSWING',
          tone: 'info',
          rows: [
            ...toRows(
              s.leftFootTakers,
              2,
              () => 'L',
              (i) => `Cor ${fmt(i.corners)} · Cro ${fmt(i.crossing)} · Tec ${fmt(i.technique)}`,
            ),
            ...toRows(
              s.rightFootTakers,
              2,
              () => 'R',
              (i) => `Cor ${fmt(i.corners)} · Cro ${fmt(i.crossing)} · Tec ${fmt(i.technique)}`,
            ),
          ],
        },
        {
          title: 'Fast Recovery Defenders',
          badge: 'REST DEF',
          tone: 'neutral',
          rows: recoveryRows(4),
        },
      ];
    }

    if (activeCategory === 'free_kicks') {
      return [
        {
          title: 'Direct Free Kick Takers',
          badge: 'TOP 3',
          tone: 'positive',
          rows: toRows(
            s.directFreeKickTakers,
            3,
            rankNum,
            (i) => `FK ${fmt(i.freeKicks)} · Tec ${fmt(i.technique)} · LSh ${fmt(i.longShots)}`,
          ),
        },
        {
          title: 'Wide Delivery Takers',
          badge: 'IN / OUT',
          tone: 'info',
          rows: toRows(
            s.wideFreeKickTakers,
            3,
            rankNum,
            (i) => `FK ${fmt(i.freeKicks)} · Cro ${fmt(i.crossing)} · Pas ${fmt(i.passing)}`,
          ),
        },
        {
          title: activePhase === 'defending' ? 'Set-Piece Markers' : 'Aerial Box Targets',
          badge: activePhase === 'defending' ? 'MARKING' : 'FAR POST',
          tone: 'neutral',
          rows: activePhase === 'defending' ? markerRows() : aerialRows(3),
        },
      ];
    }

    if (activeCategory === 'throw_ins') {
      return [
        {
          title: 'Long Throw Specialists',
          badge: 'LONG THROW',
          tone: 'positive',
          rows: toRows(
            s.longThrowTakers,
            3,
            rankNum,
            (i) => `LTh ${fmt(i.longThrows)} · Str ${fmt(i.strength)} · Bal ${fmt(i.balance)}`,
          ),
        },
        {
          title: 'Aerial Box Targets',
          badge: 'FLICK-ON',
          tone: 'info',
          rows: aerialRows(3),
        },
        {
          title: activePhase === 'defending' ? 'Touchline Markers' : 'Rest Defence Cover',
          badge: activePhase === 'defending' ? 'LOCKDOWN' : 'RECOVERY',
          tone: 'neutral',
          rows: activePhase === 'defending' ? markerRows() : recoveryRows(3),
        },
      ];
    }

    const topPen = s.penaltyTakers.slice(0, 3);
    const backupPen = s.penaltyTakers.slice(3, 6);
    const composureSorted = [...s.penaltyTakers].sort(
      (a, b) =>
        (b.composure ?? -1) - (a.composure ?? -1) || (b.penalties ?? -1) - (a.penalties ?? -1),
    );

    return [
      {
        title: 'Primary Penalty Takers',
        badge: 'TOP 3',
        tone: 'positive',
        rows: toRows(topPen, 3, rankNum, penMetrics),
      },
      {
        title: 'Shootout Backups',
        badge: '4TH - 6TH',
        tone: 'info',
        rows: toRows(backupPen.length > 0 ? backupPen : topPen, 3, rankNum, penMetrics),
      },
      {
        title: 'Highest Composure',
        badge: 'PRESSURE',
        tone: 'neutral',
        rows: toRows(
          composureSorted,
          3,
          (_, idx) => String(idx + 1),
          (i) => `Cmp ${fmt(i.composure)} · Pen ${fmt(i.penalties)} · Fin ${fmt(i.finishing)}`,
        ),
      },
    ];
  })();

  const reportFmfExportFailure = (
    scope: 'routine' | 'pack',
    stage: 'load_module' | 'serialize_routine' | 'serialize_pack',
    error: unknown,
  ) => {
    reportWorkflowFailure({
      scope: 'set_pieces.fmf_export',
      stage,
      error,
      event: {
        name: 'set_piece_fmf_export_failed',
        properties: { scope, stage },
      },
    });
    feedback.error(
      'Could not load the set-piece export module. Check your connection and try again.',
    );
  };

  const loadFmfExportCodec = async (scope: 'routine' | 'pack') => {
    try {
      return await import('../utils/fmfSetPieceExporter');
    } catch (error) {
      reportFmfExportFailure(scope, 'load_module', error);
      return null;
    }
  };

  const handleExportRoutine = async (routine: SetPieceRoutine) => {
    const codec = await loadFmfExportCodec('routine');
    if (!codec) return;

    try {
      const file = codec.serializeSetPieceRoutineFmf(routine, displayClub);
      codec.triggerFmfDownload(file.filename, file.bytes);
      captureEvent('set_piece_fmf_exported', {
        scope: 'routine',
        category: routine.category,
        routine_count: 1,
      });
      feedback.success(
        `Exported ${file.filename} (${file.extension}) — copy it into your Football Manager set pieces folder to load in-game.`,
      );
    } catch (error) {
      reportFmfExportFailure('routine', 'serialize_routine', error);
    }
  };

  const handleExportAllPack = async () => {
    const codec = await loadFmfExportCodec('pack');
    if (!codec) return;

    try {
      const allRoutines = collectAllEffectiveRoutines(
        setPieceSummary.routines,
        effectiveCustomRoutines,
      );
      const pack = codec.serializeSetPiecePackFmf(allRoutines, displayClub);
      codec.triggerFmfDownload(pack.filename, pack.bytes);
      captureEvent('set_piece_fmf_exported', {
        scope: 'pack',
        routine_count: pack.entries.length,
      });
      feedback.success(
        `Exported ${pack.filename} (${pack.entries.length} calibrated routines across all 10 categories) — copy it into your Football Manager set pieces folder to load in-game.`,
      );
    } catch (error) {
      reportFmfExportFailure('pack', 'serialize_pack', error);
    }
  };

  const handleRequestRoutineImport = () => {
    importFileInputRef.current?.click();
  };

  const handleImportRoutineFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (file.size > MAX_FMF_ARCHIVE_BYTES) {
      captureEvent('set_piece_fmf_import_failed', { reason: 'file_too_large' });
      setImportedAudit(null);
      setImportError({
        filename: file.name,
        message: `This file is larger than the ${Math.round(MAX_FMF_ARCHIVE_BYTES / (1024 * 1024))} MB set-piece import limit. Choose a standard FM27 routine or pack file.`,
      });
      setAuditDrawerOpen(true);
      return;
    }

    const reportFmfImportFailure = (
      stage: string,
      reason: SetPieceFmfImportFailureReasonValue,
      error: unknown,
    ) => {
      reportWorkflowFailure({
        scope: 'set_pieces.fmf_import',
        stage,
        error,
        event: {
          name: 'set_piece_fmf_import_failed',
          properties: { reason },
        },
      });
    };

    let codec: typeof import('../utils/fmfSetPieceExporter');
    try {
      codec = await import('../utils/fmfSetPieceExporter');
    } catch (error) {
      reportFmfImportFailure('load_module', 'module_load_failed', error);
      feedback.error(
        'Could not load the set-piece import module. Check your connection and try again.',
      );
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const decoded = codec.parseFmfV8Archive(new Uint8Array(buffer));
      const auditResult = codec.auditImportedFmfRoutine(decoded, players, file.name);
      setImportError(null);
      setImportedAudit(auditResult);
      setAuditDrawerOpen(true);
      const isPackImport = auditResult.archive.isPack || auditResult.routines.length > 1;
      captureEvent('set_piece_fmf_imported', {
        scope: isPackImport ? 'pack' : 'routine',
        routine_count: isPackImport ? auditResult.routines.length : 1,
        matched_slot_count: isPackImport ? auditResult.totalMatchedCount : auditResult.matchedCount,
        total_slot_count: isPackImport ? auditResult.totalPackSlots : auditResult.totalSlots,
        entry_error_count: auditResult.entryErrors.length,
      });
      if (isPackImport) {
        const routineCount = auditResult.routines.length;
        const routineWord = routineCount === 1 ? 'routine' : 'routines';
        const errorSuffix =
          auditResult.entryErrors.length > 0
            ? `; ${auditResult.entryErrors.length} could not be read`
            : '';
        feedback.success(
          `Audited ${routineCount} ${routineWord} from ${file.name} (${auditResult.totalMatchedCount}/${auditResult.totalPackSlots} slots matched${errorSuffix})`,
        );
      } else {
        feedback.success(
          `Audited ${file.name} (${auditResult.matchedCount}/${auditResult.totalSlots} slots matched)`,
        );
      }
    } catch (error) {
      reportFmfImportFailure('parse_archive', codec.classifyFmfImportError(error), error);
      const message = codec.formatFmfImportError(error);
      setImportedAudit(null);
      setImportError({
        filename: file.name,
        message,
      });
      setAuditDrawerOpen(true);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* 1. Category Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {/* Mobile (< md): Lens picker so there is at most one visible tablist on mobile */}
          <MobileViewLensPicker
            options={CATEGORY_OPTIONS}
            activeId={activeCategory}
            onChange={setActiveCategory}
            prefix="Category"
            dialogTitle="Set Piece Category"
            dialogSubtitle="Switch between Corners, Free Kicks, Throw-ins, and Penalties"
            className="md:hidden"
          />

          {/* Desktop (md+): Compact category filter group */}
          <div
            role="group"
            aria-label="Set Piece Categories"
            className="hidden md:inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800"
          >
            {CATEGORY_OPTIONS.map((opt) => {
              const isActive = opt.id === activeCategory;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setActiveCategory(opt.id)}
                  className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center px-3 py-1 rounded-md border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    isActive
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeCategory !== 'penalties' && (
            <div
              role="group"
              aria-label="Phase toggle"
              className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800"
            >
              {(['attacking', 'defending'] as const).map((phase) => {
                const isActive = activePhase === phase;
                return (
                  <button
                    key={phase}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setActivePhase(phase)}
                    className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      isActive
                        ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 border border-slate-200 dark:border-slate-700 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {phase === 'attacking' ? 'Attacking' : 'Defending'}
                  </button>
                );
              })}
            </div>
          )}

          <input
            ref={importFileInputRef}
            type="file"
            accept=".acspr,.dcspr,.afkspr,.dfkspr,.tispr,.fmf"
            onChange={handleImportRoutineFile}
            aria-label="Import FM27 set-piece routine file"
            className="sr-only"
          />

          <button
            type="button"
            onClick={handleRequestRoutineImport}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Upload
              className="h-4 w-4 text-slate-600 dark:text-slate-300 shrink-0"
              aria-hidden="true"
            />
            <span>Import Routine (.fmf)</span>
          </button>

          <button
            type="button"
            onClick={handleExportAllPack}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-2 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Download
              className="h-4 w-4 text-slate-600 dark:text-slate-300 shrink-0"
              aria-hidden="true"
            />
            <span>Export All Pack (.fmf)</span>
          </button>
        </div>
      </div>

      {/* 2. Compact Decoded Save Banner */}
      {categoryDecodedLine && (
        <div className="w-full rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 border-l-4 border-l-sky-500 px-4 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Shield
              className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0"
              aria-hidden="true"
            />
            <span className="font-semibold text-sky-700 dark:text-sky-400">
              Saved Set Pieces · {activeCategoryLabel}
            </span>
            <span className="text-slate-400 dark:text-slate-400" aria-hidden="true">
              ·
            </span>
            <span className="font-mono text-slate-700 dark:text-slate-200 break-words">
              {categoryDecodedLine}
            </span>
          </div>
          {decodedByCategory && (
            <span className="font-mono type-meta text-slate-600 dark:text-slate-400">
              {decodedByCategory.totalRoutines} routines · {decodedByCategory.totalSlots} active
              slots
            </span>
          )}
        </div>
      )}

      {/* 3. Contextual Specialist Cards */}
      <div className="space-y-4 sm:space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {specialistCards.map((card) => (
            <article
              key={card.title}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SectionHeading
                  level={2}
                  scale="section"
                  className="text-slate-900 dark:text-slate-100"
                >
                  {card.title}
                </SectionHeading>
                <StatusBadge tone={card.tone} size="xs" wrap>
                  {card.badge}
                </StatusBadge>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {card.rows.map((row, idx) => (
                  <div
                    key={`${row.rankLabel}-${row.name}-${idx}`}
                    className="py-2 first:pt-1 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`font-mono font-bold w-6 shrink-0 tabular-nums ${
                          idx === 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {row.rankLabel}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {row.name}
                      </span>
                    </div>
                    <span className="font-mono type-meta text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/70 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 max-w-full whitespace-normal break-words tabular-nums">
                      {row.metrics}
                    </span>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </div>

        {/* 4. Main Routine Card or Penalty Taker Ladder */}
        {activeCategory === 'penalties' ? (
          <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900/70">
              <div>
                <SectionHeading
                  level={2}
                  scale="section"
                  className="text-slate-900 dark:text-slate-100"
                >
                  {displayClub} · Penalty Taker Ladder (Synced with Matchday)
                </SectionHeading>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Ranked strictly from visible FM27 attributes (Penalties, Composure, Finishing,
                  Technique) and shared directly with the Matchday Companion checklist.
                </p>
              </div>
              <StatusBadge tone="positive" size="sm">
                #1 {setPieceSummary.penaltyTakers[0]?.name ?? 'Unassigned'}
              </StatusBadge>
            </div>

            <div className="p-4">
              <div
                className="md:hidden space-y-2.5"
                role="region"
                aria-label="Penalty taker ladder"
              >
                {setPieceSummary.penaltyTakers.map((taker) => (
                  <article
                    key={taker.playerId}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        #{taker.rank}
                      </span>
                      <span className="text-xs text-slate-600 dark:text-slate-400">
                        {taker.position}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      {taker.name}
                    </div>
                    <div className="font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                      Pen {taker.penalties} · Cmp {taker.composure} · Fin {taker.finishing}
                    </div>
                  </article>
                ))}
              </div>

              <div className="hidden md:block">
                <DataTable
                  label="Penalty taker ladder"
                  containerClassName="overflow-x-auto overflow-y-auto max-h-96 rounded-lg border border-slate-200 dark:border-slate-800"
                  rows={setPieceSummary.penaltyTakers}
                  getRowKey={(t) => t.playerId}
                  rowClassName="hover:bg-slate-50 dark:hover:bg-slate-800/70"
                  columns={[
                    {
                      id: 'rank',
                      header: 'Order',
                      align: 'left',
                      numeric: true,
                      cellClassName:
                        'font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap',
                      render: (t) => `#${t.rank}`,
                    },
                    {
                      id: 'player',
                      header: 'Penalty Taker',
                      align: 'left',
                      cellClassName:
                        'font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap',
                      render: (t) => t.name,
                    },
                    {
                      id: 'position',
                      header: 'Position',
                      align: 'left',
                      cellClassName: 'text-slate-600 dark:text-slate-400 whitespace-nowrap',
                      render: (t) => t.position,
                    },
                    {
                      id: 'penalties',
                      header: 'Penalties',
                      align: 'right',
                      numeric: true,
                      cellClassName: 'font-mono font-semibold text-slate-900 dark:text-slate-100',
                      render: (t) => t.penalties,
                    },
                    {
                      id: 'composure',
                      header: 'Composure',
                      align: 'right',
                      numeric: true,
                      cellClassName: 'font-mono text-slate-700 dark:text-slate-300',
                      render: (t) => t.composure,
                    },
                    {
                      id: 'finishing',
                      header: 'Finishing',
                      align: 'right',
                      numeric: true,
                      cellClassName: 'font-mono text-slate-700 dark:text-slate-300',
                      render: (t) => t.finishing,
                    },
                  ]}
                />
              </div>
            </div>
          </section>
        ) : (
          activeRoutine &&
          activeCategoryKey &&
          activeCategoryMeta && (
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              {/* Card Header */}
              <div className="px-4 pt-4 pb-0 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 min-w-0">
                    <SectionHeading
                      level={2}
                      scale="section"
                      className="text-slate-900 dark:text-slate-100"
                    >
                      {displayClub} · {activeCategoryMeta.label}
                    </SectionHeading>

                    {activeCategory === 'free_kicks' && (
                      <div
                        role="group"
                        aria-label="Free kick sub-category"
                        className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/80 dark:bg-slate-800 border border-slate-300 dark:border-slate-700"
                      >
                        {(
                          [
                            { id: 'direct', label: 'Direct' },
                            { id: 'wide', label: 'Wide' },
                            { id: 'indirect', label: 'Indirect' },
                          ] as const
                        ).map((opt) => {
                          const isSelected = activeFkSubType === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => setActiveFkSubType(opt.id)}
                              className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center px-3 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                isSelected
                                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                                  : 'border-transparent text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <PrimaryButton
                    onClick={() => handleExportRoutine(activeRoutine)}
                    className="gap-2 flex-wrap max-w-full whitespace-normal sm:whitespace-nowrap text-center"
                  >
                    <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Export Routine</span>
                    {activeRoutine.fmfExtension && (
                      <span className="font-mono type-meta bg-slate-900/95 text-emerald-300 px-1.5 py-0.5 rounded-md">
                        {activeRoutine.fmfExtension}
                      </span>
                    )}
                  </PrimaryButton>
                </div>

                {/* Variant Tab Strip (1 to 3 variants per category) */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                  <div
                    role="group"
                    aria-label="Routine variants"
                    className="flex flex-wrap items-center gap-1 min-w-0 max-w-full"
                  >
                    {categoryVariants.map((variant, idx) => {
                      const isActive = activeRoutine.id === variant.id;
                      const shortName =
                        variant.name.split('—')[1]?.trim() || variant.name || `Variant ${idx + 1}`;
                      const weight = variant.frequencyWeight ?? 5;
                      return (
                        <button
                          key={variant.id}
                          type="button"
                          aria-pressed={isActive}
                          title={variant.name}
                          onClick={() =>
                            setSelectedRoutineByKey((prev) => ({
                              ...prev,
                              [activeCategoryKey]: variant.id,
                            }))
                          }
                          className={`min-h-[44px] desktop-shell:min-h-[36px] max-w-full min-w-0 text-left inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                            isActive
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                              : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          <span className="min-w-0 break-words lg:truncate lg:max-w-60">
                            {shortName}
                          </span>
                          <span aria-hidden="true" className="shrink-0">
                            ·
                          </span>
                          <span className="font-mono type-meta tabular-nums shrink-0">
                            {weight}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                    <button
                      type="button"
                      onClick={handleCloneVariant}
                      disabled={categoryVariants.length >= MAX_VARIANTS_PER_CATEGORY}
                      title={
                        categoryVariants.length >= MAX_VARIANTS_PER_CATEGORY
                          ? `Maximum ${MAX_VARIANTS_PER_CATEGORY}/${MAX_VARIANTS_PER_CATEGORY} variants reached`
                          : 'Clone active variant'
                      }
                      className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                        categoryVariants.length >= MAX_VARIANTS_PER_CATEGORY
                          ? 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-400 dark:text-slate-400 cursor-not-allowed'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer'
                      }`}
                    >
                      <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        + Clone ({categoryVariants.length}/{MAX_VARIANTS_PER_CATEGORY})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => variantNameInputRef.current?.focus()}
                      aria-label="Rename variant"
                      title="Rename Variant"
                      className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    <button
                      ref={deleteVariantConfirm.triggerRef}
                      type="button"
                      onClick={() => {
                        if (categoryVariants.length <= MIN_VARIANTS_PER_CATEGORY) return;
                        cancelResetDefaultsConfirm({ restoreFocus: false, silent: true });
                        deleteVariantConfirm.arm(activeRoutine.id);
                      }}
                      disabled={categoryVariants.length <= MIN_VARIANTS_PER_CATEGORY}
                      aria-label="Delete variant"
                      title={
                        categoryVariants.length <= MIN_VARIANTS_PER_CATEGORY
                          ? 'At least 1 variant is required per category'
                          : 'Delete active variant'
                      }
                      className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] inline-flex items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                        categoryVariants.length <= MIN_VARIANTS_PER_CATEGORY
                          ? 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-400 dark:text-slate-400 cursor-not-allowed'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer'
                      }`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    {isCategoryCustomized && (
                      <button
                        ref={resetDefaultsConfirm.triggerRef}
                        type="button"
                        onClick={() => {
                          cancelDeleteVariantConfirm({ restoreFocus: false, silent: true });
                          resetDefaultsConfirm.arm(activeCategoryKey);
                        }}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Reset Defaults</span>
                      </button>
                    )}
                  </div>
                </div>

                {deleteVariantConfirm.isArmed(activeRoutine.id) && (
                  <div
                    data-testid="set-piece-delete-variant-confirm"
                    className="mb-2 rounded-xl border border-rose-500/45 bg-rose-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="text-xs font-medium text-rose-900 dark:text-rose-200 min-w-0">
                      Delete variant &ldquo;{activeRoutine.name}&rdquo;?
                    </span>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <ActionButton
                        ref={deleteVariantConfirm.confirmRef}
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={handleDeleteVariant}
                        className="min-h-[44px] desktop-shell:min-h-[36px]"
                      >
                        Confirm Delete
                      </ActionButton>
                      <button
                        type="button"
                        onClick={() => deleteVariantConfirm.cancel()}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {resetDefaultsConfirm.isArmed(activeCategoryKey) && (
                  <div
                    data-testid="set-piece-reset-defaults-confirm"
                    className="mb-2 rounded-xl border border-rose-500/45 bg-rose-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="text-xs font-medium text-rose-900 dark:text-rose-200 min-w-0">
                      Reset {activeCategoryMeta.label} to auto-generated defaults?
                    </span>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <ActionButton
                        ref={resetDefaultsConfirm.confirmRef}
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={handleResetCategoryDefaults}
                        className="min-h-[44px] desktop-shell:min-h-[36px]"
                      >
                        Confirm Reset
                      </ActionButton>
                      <button
                        type="button"
                        onClick={() => resetDefaultsConfirm.cancel()}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div {...deleteVariantConfirm.statusRegionProps} className="sr-only">
                  {liveStatusMessageRef.current}
                </div>
              </div>

              {/* 5. 12-Column Split Editor Body */}
              <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left Configuration Rail (4 cols) */}
                <aside className="lg:col-span-4 p-4 bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-lg space-y-4">
                  {/* 1. Variant Name */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="set-piece-variant-name"
                      className="block type-meta uppercase tracking-wider text-slate-600 dark:text-slate-400"
                    >
                      Variant Name
                    </label>
                    <input
                      ref={variantNameInputRef}
                      id="set-piece-variant-name"
                      type="text"
                      maxLength={MAX_ROUTINE_NAME_LENGTH}
                      value={displayedVariantName}
                      onChange={(e) => {
                        const nextName = e.target.value.slice(0, MAX_ROUTINE_NAME_LENGTH);
                        if (nextName.trim().length > 0) {
                          variantNameDirtyRef.current = true;
                          setVariantNameDraft(null);
                          handleUpdateActiveRoutine((r) => ({
                            ...r,
                            name: nextName,
                            subType: nextName || r.subType,
                          }));
                        } else {
                          setVariantNameDraft({ id: activeRoutine.id, value: nextName });
                        }
                      }}
                      onBlur={() => {
                        setVariantNameDraft(null);
                        if (variantNameDirtyRef.current && activeCategoryKey) {
                          variantNameDirtyRef.current = false;
                          captureEvent('set_piece_routine_edited', {
                            category: activeCategoryKey,
                            field_group: 'name',
                          });
                        }
                      }}
                      className="w-full min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs font-semibold focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                    />
                  </div>

                  {/* 2. Frequency Weight */}
                  <div className="space-y-1.5">
                    <span className="block type-meta uppercase tracking-wider text-slate-600 dark:text-slate-400">
                      Frequency Weight
                    </span>
                    <div
                      role="group"
                      aria-label="Frequency weight"
                      className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,4.75rem),1fr))] gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    >
                      {FREQUENCY_WEIGHT_OPTIONS.map((opt) => {
                        const isSelected = (activeRoutine.frequencyWeight ?? 5) === opt.weight;
                        return (
                          <button
                            key={opt.weight}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() =>
                              handleUpdateActiveRoutine(
                                (r) => ({
                                  ...r,
                                  frequencyWeight: opt.weight,
                                }),
                                'frequency',
                              )
                            }
                            className={`min-h-[44px] desktop-shell:min-h-[36px] min-w-0 break-words px-2 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                              isSelected
                                ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 3. Delivery Swing (categories with hasSwing) */}
                  {activeCategoryMeta.hasSwing && (
                    <div className="space-y-1.5">
                      <span className="block type-meta uppercase tracking-wider text-slate-600 dark:text-slate-400">
                        Delivery Swing
                      </span>
                      <div
                        role="group"
                        aria-label="Delivery swing"
                        className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))] gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                      >
                        {SWING_OPTIONS.map((opt) => {
                          const isSelected = (activeRoutine.swing ?? 0) === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() =>
                                handleUpdateActiveRoutine(
                                  (r) => ({
                                    ...r,
                                    swing: opt.value,
                                    delivery: formatRoutineDeliveryLabel(
                                      activeCategoryKey,
                                      opt.value,
                                      r.strategy ?? 1,
                                      r.delivery,
                                    ),
                                  }),
                                  'swing',
                                )
                              }
                              className={`min-h-[44px] desktop-shell:min-h-[36px] min-w-0 break-words px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                isSelected
                                  ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 4. Target / Risk / Defensive Line Strategy */}
                  {activeCategoryMeta.hasStrategy && activeCategoryMeta.strategyKind && (
                    <div className="space-y-1.5">
                      <span className="block type-meta uppercase tracking-wider text-slate-600 dark:text-slate-400">
                        {activeCategoryMeta.strategyKind === 'corner_target'
                          ? 'Target Strategy'
                          : activeCategoryMeta.strategyKind === 'defensive_line'
                            ? 'Defensive Line Strategy'
                            : 'Delivery Strategy'}
                      </span>
                      <div
                        role="group"
                        aria-label="Routine strategy"
                        className={`grid gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 ${
                          STRATEGY_OPTIONS_BY_KIND[activeCategoryMeta.strategyKind].length === 4
                            ? 'grid-cols-[repeat(auto-fit,minmax(min(100%,6.25rem),1fr))]'
                            : 'grid-cols-[repeat(auto-fit,minmax(min(100%,4.75rem),1fr))]'
                        }`}
                      >
                        {STRATEGY_OPTIONS_BY_KIND[activeCategoryMeta.strategyKind].map((opt) => {
                          const isSelected = (activeRoutine.strategy ?? 1) === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() =>
                                handleUpdateActiveRoutine(
                                  (r) => ({
                                    ...r,
                                    strategy: opt.value,
                                    delivery: formatRoutineDeliveryLabel(
                                      activeCategoryKey,
                                      r.swing ?? 255,
                                      opt.value,
                                      r.delivery,
                                    ),
                                  }),
                                  'strategy',
                                )
                              }
                              className={`min-h-[44px] desktop-shell:min-h-[36px] min-w-0 break-words px-2 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                isSelected
                                  ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 5. 3-Third Throw-In Style Controls */}
                  {isThrowInCategory(activeCategoryKey) && (
                    <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <span className="block type-meta uppercase tracking-wider text-slate-600 dark:text-slate-400">
                        3-Third Throw-In Styles
                      </span>
                      {(
                        [
                          { key: 'defensiveThird', label: 'Defensive Third' },
                          { key: 'middleThird', label: 'Middle Third' },
                          { key: 'attackingThird', label: 'Attacking Third' },
                        ] as const
                      ).map((third) => {
                        const currentVal =
                          activeRoutine.throwInStyles?.[third.key] ??
                          DEFAULT_THROW_IN_STYLES[third.key];
                        return (
                          <div key={third.key} className="space-y-1">
                            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              {third.label}
                            </span>
                            <div
                              role="group"
                              aria-label={`${third.label} throw-in style`}
                              className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,4.75rem),1fr))] gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                            >
                              {THROW_IN_STYLE_OPTIONS.map((opt) => {
                                const isSelected = currentVal === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={() => handleThrowInStyleChange(third.key, opt.value)}
                                    className={`min-h-[44px] desktop-shell:min-h-[36px] min-w-0 break-words px-2 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                                      isSelected
                                        ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 6. Role Group Priority (8 Rev-60 groups) */}
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between gap-2">
                      <span className="type-meta uppercase tracking-wider text-slate-600 dark:text-slate-400">
                        Role Group Priority
                      </span>
                      <span className="type-meta text-slate-500 dark:text-slate-400">
                        Drag or use arrows
                      </span>
                    </div>
                    <ul aria-label="Role group priority order" className="space-y-1">
                      {(activeRoutine.roleGroupPriority ?? [0, 1, 2, 3, 4, 5, 6, 7]).map(
                        (groupId, idx, list) => {
                          const def = REV60_ROLE_GROUPS[groupId] ?? {
                            id: groupId,
                            label: `Group ${groupId}`,
                            prefix: 'R',
                          };
                          const groupSlotCount = activeRoutine.assignments.filter(
                            (a) => a.groupId === groupId,
                          ).length;
                          const slotTag =
                            groupSlotCount === 0
                              ? MISSING_VALUE
                              : groupSlotCount === 1
                                ? `${def.prefix}1`
                                : `${def.prefix}1–${def.prefix}${groupSlotCount}`;
                          return (
                            <li
                              key={groupId}
                              draggable
                              onDragStart={() => setDraggedPriorityIndex(idx)}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={() => {
                                if (draggedPriorityIndex !== null && draggedPriorityIndex !== idx) {
                                  handleUpdateActiveRoutine(
                                    (r) => ({
                                      ...r,
                                      roleGroupPriority: reorderRoleGroupPriority(
                                        list,
                                        draggedPriorityIndex,
                                        idx,
                                      ),
                                    }),
                                    'priority',
                                  );
                                }
                                setDraggedPriorityIndex(null);
                              }}
                              onDragEnd={() => setDraggedPriorityIndex(null)}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <GripVertical
                                  className="h-3.5 w-3.5 text-slate-400 shrink-0 cursor-grab"
                                  aria-hidden="true"
                                />
                                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums w-4 shrink-0">
                                  {idx + 1}.
                                </span>
                                <span className="font-medium text-slate-800 dark:text-slate-100 leading-snug break-words">
                                  {def.label}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 ml-auto desktop-shell:shrink-0">
                                <span className="font-mono type-meta text-slate-500 dark:text-slate-400 tabular-nums mr-1">
                                  {slotTag}
                                </span>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  aria-label={`Move ${def.label} up`}
                                  onClick={() =>
                                    handleUpdateActiveRoutine(
                                      (r) => ({
                                        ...r,
                                        roleGroupPriority: reorderRoleGroupPriority(
                                          list,
                                          idx,
                                          idx - 1,
                                        ),
                                      }),
                                      'priority',
                                    )
                                  }
                                  className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[28px] desktop-shell:min-w-[28px] inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                                >
                                  <ArrowUp className="h-3 w-3" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === list.length - 1}
                                  aria-label={`Move ${def.label} down`}
                                  onClick={() =>
                                    handleUpdateActiveRoutine(
                                      (r) => ({
                                        ...r,
                                        roleGroupPriority: reorderRoleGroupPriority(
                                          list,
                                          idx,
                                          idx + 1,
                                        ),
                                      }),
                                      'priority',
                                    )
                                  }
                                  className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[28px] desktop-shell:min-w-[28px] inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                                >
                                  <ArrowDown className="h-3 w-3" aria-hidden="true" />
                                </button>
                              </div>
                            </li>
                          );
                        },
                      )}
                    </ul>
                  </div>

                  {/* 7. Takers & Calibration Note */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs space-y-2">
                    <div>
                      <span className="text-slate-600 dark:text-slate-400">Left Flank Taker:</span>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 break-words">
                        {activeRoutine.leftTaker}
                      </div>
                    </div>
                    <div>
                      <span className="text-slate-600 dark:text-slate-400">Right Flank Taker:</span>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 break-words">
                        {activeRoutine.rightTaker}
                      </div>
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-white dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1">
                    <div className="flex items-center gap-1.5 text-sky-700 dark:text-sky-400">
                      <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="text-xs font-semibold">Calibration Note</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {activeRoutine.auditNote}
                    </p>
                  </div>
                </aside>

                {/* Right Slot & Backup Assignment Workspace (8 cols) */}
                <div className="lg:col-span-8 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <SectionHeading
                        level={3}
                        scale="section"
                        className="text-slate-900 dark:text-slate-100"
                      >
                        Slot &amp; Backup Assignment
                      </SectionHeading>
                      <span className="type-meta text-slate-600 dark:text-slate-400">
                        {activeRoutine.assignments.length} active tactical slots · 1–20 attribute
                        scale
                      </span>
                    </div>

                    {/* Mobile Stacked Slot Editor Cards */}
                    <div className="md:hidden space-y-2.5">
                      <div role="region" aria-label="Set-piece assignments" className="space-y-2.5">
                        {activeRoutine.assignments.map((a, idx) => (
                          <article
                            key={`${a.code}-${idx}`}
                            className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
                                {a.code}
                              </span>
                              <span className="text-xs text-slate-600 dark:text-slate-400 text-right">
                                {a.role}
                              </span>
                            </div>
                            <div className="text-sm font-bold text-slate-900 dark:text-slate-100 break-words">
                              {a.player}
                            </div>
                            <div className="grid grid-cols-1 gap-2">
                              <label className="space-y-1 text-xs">
                                <span className="text-slate-600 dark:text-slate-400">
                                  Main Task
                                </span>
                                <select
                                  aria-label={`Main task for ${a.code} (mobile)`}
                                  value={a.taskId ?? 0}
                                  onChange={(e) =>
                                    handleUpdateActiveRoutine(
                                      (r) =>
                                        updateRoutineSlotTask(
                                          r,
                                          idx,
                                          'main',
                                          Number(e.target.value),
                                        ),
                                      'main_task',
                                    )
                                  }
                                  className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                                >
                                  {REV60_TASK_OPTIONS.map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="space-y-1 text-xs">
                                <span className="text-slate-600 dark:text-slate-400">
                                  Backup Task
                                </span>
                                <select
                                  aria-label={`Backup task for ${a.code} (mobile)`}
                                  value={a.backupTaskId ?? 0}
                                  onChange={(e) =>
                                    handleUpdateActiveRoutine(
                                      (r) =>
                                        updateRoutineSlotTask(
                                          r,
                                          idx,
                                          'backup',
                                          Number(e.target.value),
                                        ),
                                      'backup_task',
                                    )
                                  }
                                  className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                                >
                                  {BACKUP_TASK_OPTIONS.map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>
                          </article>
                        ))}
                      </div>
                    </div>

                    {/* Desktop 5-Column Slot & Backup Table */}
                    <div className="hidden md:block lg:col-span-8">
                      <DataTable
                        label="Set-piece assignments"
                        containerClassName="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800"
                        rows={activeRoutine.assignments.map((a, idx) => ({
                          ...a,
                          _rowIndex: idx,
                        }))}
                        getRowKey={(a) => `${a.code}-${a._rowIndex}`}
                        rowClassName="hover:bg-slate-50 dark:hover:bg-slate-800/70"
                        columns={[
                          {
                            id: 'slot',
                            header: 'Slot',
                            align: 'left',
                            numeric: true,
                            cellClassName:
                              'font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap',
                            render: (a) => a.code,
                          },
                          {
                            id: 'bucket',
                            header: 'Role Group',
                            align: 'left',
                            cellClassName:
                              'text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums',
                            render: (a) => a.role,
                          },
                          {
                            id: 'specialist',
                            header: 'Assigned Specialist',
                            align: 'left',
                            cellClassName:
                              'font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums',
                            render: (a) => a.player,
                          },
                          {
                            id: 'mainTask',
                            header: 'Main Task',
                            align: 'left',
                            cellClassName: 'text-slate-700 dark:text-slate-300 min-w-56',
                            render: (a) => {
                              const selectedMainLabel =
                                REV60_TASK_OPTIONS.find((opt) => opt.id === (a.taskId ?? 0))
                                  ?.label ?? a.instruction;
                              return (
                                <select
                                  aria-label={`Main task for ${a.code}`}
                                  title={selectedMainLabel}
                                  value={a.taskId ?? 0}
                                  onChange={(e) =>
                                    handleUpdateActiveRoutine(
                                      (r) =>
                                        updateRoutineSlotTask(
                                          r,
                                          a._rowIndex,
                                          'main',
                                          Number(e.target.value),
                                        ),
                                      'main_task',
                                    )
                                  }
                                  className="w-full min-h-[44px] desktop-shell:min-h-[36px] px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                                >
                                  {REV60_TASK_OPTIONS.map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              );
                            },
                          },
                          {
                            id: 'backupTask',
                            header: 'Backup Task',
                            align: 'left',
                            cellClassName: 'text-slate-700 dark:text-slate-300 min-w-36',
                            render: (a) => {
                              const selectedBackupLabel =
                                BACKUP_TASK_OPTIONS.find((opt) => opt.id === (a.backupTaskId ?? 0))
                                  ?.label ?? a.backupInstruction;
                              return (
                                <select
                                  aria-label={`Backup task for ${a.code}`}
                                  title={selectedBackupLabel}
                                  value={a.backupTaskId ?? 0}
                                  onChange={(e) =>
                                    handleUpdateActiveRoutine(
                                      (r) =>
                                        updateRoutineSlotTask(
                                          r,
                                          a._rowIndex,
                                          'backup',
                                          Number(e.target.value),
                                        ),
                                      'backup_task',
                                    )
                                  }
                                  className="w-full min-h-[44px] desktop-shell:min-h-[36px] px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                                >
                                  {BACKUP_TASK_OPTIONS.map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              );
                            },
                          },
                        ]}
                      />
                    </div>
                  </div>

                  {/* Footer Telemetry Strip */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <span>
                      Delivery:{' '}
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        {activeRoutine.delivery}
                      </span>
                    </span>
                    <span className="font-mono type-meta">
                      {isCategoryCustomized
                        ? `${categoryVariants.length} custom ${categoryVariants.length === 1 ? 'variant' : 'variants'} · Saved locally`
                        : 'Auto-generated defaults · Edit to customise'}
                    </span>
                  </div>
                </div>
              </div>
            </section>
          )
        )}
      </div>
      {auditDrawerOpen && (
        <OverlayBoundary
          scopeLabel="Imported Routine Audit"
          size="drawer"
          onClose={() => setAuditDrawerOpen(false)}
        >
          <SetPieceImportAuditDrawer
            open={auditDrawerOpen}
            audit={importedAudit}
            error={importError}
            clubName={displayClub}
            onClose={() => setAuditDrawerOpen(false)}
            onImportAnother={handleRequestRoutineImport}
            onLoadIntoEditor={handleLoadImportedIntoEditor}
            overwriteTargetByCategory={auditOverwriteTargetByCategory}
          />
        </OverlayBoundary>
      )}
    </div>
  );
};
