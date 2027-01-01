import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DisclosureButton } from './DisclosureButton';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { LazyBoundary } from './LazyBoundary';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  GitCompare,
  Info,
  Shield,
  Sliders,
  Upload,
  X,
} from 'lucide-react';
import { DataTable, type DataTableColumn } from './DataTable';
import { StatusBanner } from './StatusBanner';
import { ToggleButton } from './ToggleButton';
import { PrimaryButton } from './ui/PrimaryButton';
import { SectionHeading } from './ui/SectionHeading';
import { DeepTacticRecord, RawTacticSettingUnit, TacticSlotAssignment } from '../types/fmSave';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import { MISSING_VALUE, formatDisplayDate } from '../utils/formatting';
import { VERIFIED_FM27_PATCH } from '../data/fm27GuidanceRegistry';
import {
  applyDictionaryMerge,
  buildRoleCoreKey,
  CompactBinaryDiffSnapshot,
  computeFmBinaryDiff,
  countDictionaryMappings,
  decodePlayerInstructionsFromDictionary,
  decodeRoleFromDictionary,
  decodeTeamInstructionsFromDictionary,
  DictionaryMergePreview,
  exportDictionaryJson,
  FM27_PLAYER_INSTRUCTION_CATALOG,
  FM27_PRESET_STYLES,
  FM27_TEAM_INSTRUCTION_CATALOG,
  Fm27BinaryDictionary,
  GovernanceTargetField,
  GovernanceValueEncoding,
  loadFm27BinaryDictionary,
  previewDictionaryMerge,
  TeamInstructionPhase,
  upsertGovernanceOffsetRule,
  upsertPlayerInstructionMapping,
  upsertRoleDictionaryMapping,
  upsertStyleCodeMapping,
  upsertTeamInstructionMapping,
} from '../utils/fm27BinaryDictionary';
import { getValidFm27RolesForSlot } from '../utils/fm27TacticRoleInference';
import { LabeledSelect } from './form/FormField';
import {
  decodeFm27RoleFromBinary,
  decodeFm27TeamInstructionsFromBytes,
} from '../utils/fm27NativeBinaryDecoder';
import { SaveHistoryPoint } from '../services/saveCache';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import { createSnapshotHistoryStorageAdapter } from '../services/snapshotHistoryStorage';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { decodeFmSaveFile } from '../services/fmSaveReader';
import {
  buildFm27AgentHandoff,
  buildPatchDiagnosticReport,
  describeFm27HandoffVerdict,
  describePatchLayout,
  formatFm27AgentHandoff,
  isNewFm27BuildDetected,
} from '../utils/fm27PatchDiagnostics';
import { getFm27BuildProfile } from '../utils/fm27BuildMemory';
import { useModalDialog } from '../hooks/useModalDialog';
import { useRovingTablist } from '../hooks/useRovingTablist';
import { trapTabKey } from '../utils/focusTrap';
import { copyTextToClipboard, downloadTextFile } from '../utils/reportDelivery';
import { PLAYER_COPY } from '../utils/playerCopyCatalog';
import { captureEvent, reportWorkflowFailure, runTrackedReportExport } from '../utils/telemetry';

const CalibrationGovernanceTab = createRetryableLazy(
  () =>
    import('./calibration/CalibrationGovernanceTab').then((m) => ({
      default: m.CalibrationGovernanceTab,
    })),
  'CalibrationGovernanceTab',
);

export type CalibrationLabTab = 'roles' | 'instructions' | 'diff' | 'governance';
const CALIBRATION_LAB_TABS: readonly CalibrationLabTab[] = [
  'roles',
  'instructions',
  'diff',
  'governance',
];

interface Fm27BinaryCalibrationLabProps {
  isOpen: boolean;
  initialTab?: CalibrationLabTab;
  decodedPayload: DecodedFmSavePayload | null;
  onClose: () => void;
  onDictionaryChanged: () => void;
}

type RoleBindingPhase = 'ip' | 'oop';

interface DecodedSlotPhaseRole {
  positionCode: string;
  coreKey: string | null;
  dictHit: ReturnType<typeof decodeRoleFromDictionary>;
  nativeHit: ReturnType<typeof decodeFm27RoleFromBinary>;
  unitCount: number;
  resolvedRoleName: string;
}

interface RolePhaseColumnConfig {
  coreColumnId: string;
  coreHeader: string;
  roleColumnId: string;
  roleHeader: string;
  phaseTag: 'IP' | 'OOP';
  selectFocusClassName: string;
}

const ROLE_PHASE_COLUMN_CONFIG: Record<RoleBindingPhase, RolePhaseColumnConfig> = {
  ip: {
    coreColumnId: 'ip-core',
    coreHeader: 'IP Core Signature',
    roleColumnId: 'ip-role',
    roleHeader: 'In-Possession Role',
    phaseTag: 'IP',
    selectFocusClassName: 'focus:border-emerald-500',
  },
  oop: {
    coreColumnId: 'oop-core',
    coreHeader: 'OOP Core Signature',
    roleColumnId: 'oop-role',
    roleHeader: 'Out-of-Possession Role',
    phaseTag: 'OOP',
    selectFocusClassName: 'focus:border-sky-500',
  },
};

function decodeSlotPhaseRole(
  slot: TacticSlotAssignment,
  idx: number,
  phase: RoleBindingPhase,
  dict: Fm27BinaryDictionary,
): DecodedSlotPhaseRole {
  const ipPos = slot.position || `Slot ${idx + 1}`;
  const positionCode = phase === 'ip' ? ipPos : slot.outOfPossessionPosition || ipPos;
  const roleBits = phase === 'ip' ? slot.ipRoleBits : slot.oopRoleBits;
  const trailBits = phase === 'ip' ? slot.ipTrailBits : slot.oopTrailBits;
  const roleCoreSignature = phase === 'ip' ? slot.ipRoleCoreSignature : slot.oopRoleCoreSignature;
  const settingUnits = phase === 'ip' ? slot.ipSettingUnits : slot.oopSettingUnits;
  const settingCount = phase === 'ip' ? slot.settingCountIp : slot.settingCountOop;
  const fallbackRole = phase === 'ip' ? slot.inPossessionRole : slot.outOfPossessionRole;

  const coreKey = buildRoleCoreKey({ roleBits, trailBits, roleCoreSignature });
  const dictHit = decodeRoleFromDictionary(dict, {
    positionCode,
    phase,
    roleBits,
    trailBits,
    roleCoreSignature,
  });
  const nativeHit = decodeFm27RoleFromBinary({
    phase,
    settingUnits,
    trailBits,
    roleBits,
  });
  const unitCount = settingUnits?.length ?? settingCount ?? 0;
  const resolvedRoleName = dictHit?.roleName || nativeHit?.roleName || fallbackRole || '';

  return {
    positionCode,
    coreKey,
    dictHit,
    nativeHit,
    unitCount,
    resolvedRoleName,
  };
}

function buildPhaseRoleColumns(params: {
  phase: RoleBindingPhase;
  showTechnicalDetails: boolean;
  dict: Fm27BinaryDictionary;
  onBindRole: (slot: TacticSlotAssignment, phase: RoleBindingPhase, roleName: string) => void;
}): DataTableColumn<TacticSlotAssignment>[] {
  const { phase, showTechnicalDetails, dict, onBindRole } = params;
  const config = ROLE_PHASE_COLUMN_CONFIG[phase];
  const columns: DataTableColumn<TacticSlotAssignment>[] = [];

  if (showTechnicalDetails) {
    columns.push({
      id: config.coreColumnId,
      header: config.coreHeader,
      align: 'left',
      numeric: true,
      cellClassName: 'align-top text-xs',
      render: (sl, idx) => {
        const { coreKey, dictHit, nativeHit, unitCount } = decodeSlotPhaseRole(
          sl,
          idx,
          phase,
          dict,
        );
        return (
          <>
            <div className="text-slate-200">{coreKey || 'No bits'}</div>
            <div className={dictHit || nativeHit ? 'text-emerald-400' : 'text-slate-500'}>
              {unitCount} units
              {dictHit
                ? ' · Custom Override'
                : nativeHit
                  ? ` · Auto-Decoded (bit ${nativeHit.bitIndex})`
                  : ' · Unmapped'}
            </div>
          </>
        );
      },
    });
  }

  columns.push({
    id: config.roleColumnId,
    header: config.roleHeader,
    align: 'left',
    cellClassName: 'align-top',
    render: (sl, idx) => {
      const { positionCode, coreKey, resolvedRoleName } = decodeSlotPhaseRole(sl, idx, phase, dict);
      const validRoles = getValidFm27RolesForSlot(positionCode, phase);
      return (
        <select
          aria-label={`Bind ${config.phaseTag} Role for ${sl.playerName || positionCode}`}
          value={resolvedRoleName}
          onChange={(e) => onBindRole(sl, phase, e.target.value)}
          disabled={!coreKey}
          className={`w-full min-h-[44px] desktop-shell:min-h-[34px] rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100 ${config.selectFocusClassName} focus:outline-none disabled:opacity-40`}
        >
          <option value="">
            {resolvedRoleName ? resolvedRoleName : `Select FM27 ${config.phaseTag} Role…`}
          </option>
          {resolvedRoleName && !validRoles.some((r) => r.name === resolvedRoleName) && (
            <option value={resolvedRoleName}>{resolvedRoleName}</option>
          )}
          {validRoles.map((r) => (
            <option key={r.name} value={r.name}>
              {r.name}
            </option>
          ))}
        </select>
      );
    },
  });

  return columns;
}

export const Fm27BinaryCalibrationLab: React.FC<Fm27BinaryCalibrationLabProps> = ({
  isOpen,
  initialTab = 'roles',
  decodedPayload,
  onClose,
  onDictionaryChanged,
}) => {
  const { isDemoMode, sessionResetNonce, storage: sessionStorage } = useWorkspaceSession();
  const snapshotStorage = useMemo(
    () =>
      createSnapshotHistoryStorageAdapter({
        isDemoMode,
        storage: sessionStorage,
        sessionResetNonce,
      }),
    [isDemoMode, sessionStorage, sessionResetNonce],
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  useModalDialog({ isOpen, onClose, surfaceRef, rootRef });

  const [activeTab, setActiveTab] = useState<CalibrationLabTab>(initialTab);
  const calibrationTablist = useRovingTablist<CalibrationLabTab>({
    items: CALIBRATION_LAB_TABS,
    activeId: activeTab,
    onChange: (nextTab) => {
      if (nextTab === activeTab) return;
      setActiveTab(nextTab);
      captureEvent('calibration_tab_viewed', {
        tab: nextTab,
        has_decoded_save: Boolean(decodedPayload),
      });
    },
    ariaLabel: 'Calibration sections',
    idPrefix: 'calibration-lab',
  });
  const [dict, setDict] = useState<Fm27BinaryDictionary>(() =>
    loadFm27BinaryDictionary(sessionStorage),
  );
  const [selectedTacticIdx, setSelectedTacticIdx] = useState(0);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const technicalDetailsPanelId = useId();

  // Team instruction byte binder state
  const [selectedTiByteIdx, setSelectedTiByteIdx] = useState<number | null>(null);
  const [tiBindPhase, setTiBindPhase] = useState<TeamInstructionPhase>('in_possession');
  const [tiBindCategory, setTiBindCategory] = useState<string>('Passing Directness');
  const [tiBindLabel, setTiBindLabel] = useState<string>('Shorter Passing');
  const [tiBindMatchType, setTiBindMatchType] = useState<'exact_value' | 'bitmask'>('exact_value');

  // Player instruction unit binder state
  const [selectedPiSlotIdx, setSelectedPiSlotIdx] = useState(0);
  const [selectedPiPhase, setSelectedPiPhase] = useState<'ip' | 'oop'>('ip');

  // Diff Lab state
  const [historySnapshots, setHistorySnapshots] = useState<SaveHistoryPoint[]>([]);
  const historyLoadRequestIdRef = useRef(0);
  const [diffSourceAKey, setDiffSourceAKey] = useState<string>('current');
  const [diffSourceBKey, setDiffSourceBKey] = useState<string>('uploaded_b');
  const [uploadedDiffSnap, setUploadedDiffSnap] = useState<CompactBinaryDiffSnapshot | null>(null);
  const [diffLoadingMsg, setDiffLoadingMsg] = useState<string | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const diffFileInputRef = useRef<HTMLInputElement | null>(null);

  // Governance offset quick-bind state (in Diff Lab & Probes)
  const [govBindTarget, setGovBindTarget] = useState<GovernanceTargetField>('board_confidence');
  const [govBindEncoding, setGovBindEncoding] =
    useState<GovernanceValueEncoding>('u8_percent_0_100');

  // JSON Import / Merge state
  const [importJsonText, setImportJsonText] = useState('');
  const [mergePreview, setMergePreview] = useState<DictionaryMergePreview | null>(null);
  const [overwriteConflicts, setOverwriteConflicts] = useState(false);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const requestId = ++historyLoadRequestIdRef.current;
    setActiveTab(initialTab);
    setDict(loadFm27BinaryDictionary(sessionStorage));
    snapshotStorage
      .listSaveHistoryPoints()
      .then((pts) => {
        if (cancelled || requestId !== historyLoadRequestIdRef.current) return;
        setHistorySnapshots(pts.filter((p) => Boolean(p.binaryDiffSnapshot)));
      })
      .catch(() => {
        if (cancelled || requestId !== historyLoadRequestIdRef.current) return;
        setHistorySnapshots([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, initialTab, sessionStorage, snapshotStorage]);

  useEffect(() => {
    if (!isOpen || isDemoMode) return;
    let cancelled = false;
    const unsubDict = subscribeCrossTabStore('binaryDictionary', () => {
      if (cancelled) return;
      setDict(loadFm27BinaryDictionary(sessionStorage));
    });
    const unsubSnapshots = subscribeCrossTabStore('snapshotHistory', () => {
      if (cancelled) return;
      const requestId = ++historyLoadRequestIdRef.current;
      snapshotStorage
        .listSaveHistoryPoints()
        .then((pts) => {
          if (cancelled || requestId !== historyLoadRequestIdRef.current) return;
          setHistorySnapshots(pts.filter((p) => Boolean(p.binaryDiffSnapshot)));
        })
        .catch(() => {
          if (cancelled || requestId !== historyLoadRequestIdRef.current) return;
          setHistorySnapshots([]);
        });
    });
    return () => {
      cancelled = true;
      unsubDict();
      unsubSnapshots();
    };
  }, [isOpen, isDemoMode, sessionStorage, snapshotStorage]);

  useEffect(() => {
    if (!statusNotice) return;
    const t = setTimeout(() => setStatusNotice(null), 4000);
    return () => clearTimeout(t);
  }, [statusNotice]);

  const tactics: DeepTacticRecord[] = decodedPayload?.tactics || [];
  const activeTactic = tactics[selectedTacticIdx] || tactics[0] || null;
  const mappingCounts = useMemo(() => countDictionaryMappings(dict), [dict]);
  const patchCompat = decodedPayload?.meta?.patchCompatibility ?? null;
  const buildProfile = useMemo(() => {
    if (!decodedPayload) return null;
    return getFm27BuildProfile(decodedPayload.meta.build, decodedPayload.meta.fmsaveVersion);
  }, [decodedPayload]);
  const priorBuildRuns = Math.max(0, (buildProfile?.seenCount ?? 0) - 1);
  const newBuildDetected = isNewFm27BuildDetected(patchCompat) && priorBuildRuns === 0;
  const handoffVerdict = useMemo(
    () => describeFm27HandoffVerdict(patchCompat, buildProfile),
    [patchCompat, buildProfile],
  );

  const notifySaved = (nextDict: Fm27BinaryDictionary, msg: string) => {
    setDict(nextDict);
    setStatusNotice(msg);
    onDictionaryChanged();
  };

  const handleCopyPatchDiagnosticReport = () => {
    void copyTextToClipboard(buildPatchDiagnosticReport(decodedPayload)).then((copied) => {
      captureEvent('calibration_diagnostic_copied', {
        kind: 'patch_report',
        succeeded: Boolean(copied),
      });
      setStatusNotice(
        copied
          ? 'Patch diagnostic report copied to clipboard.'
          : 'Could not copy the patch diagnostic report automatically.',
      );
    });
  };

  const handleCopyAgentHandoff = () => {
    void copyTextToClipboard(
      formatFm27AgentHandoff(buildFm27AgentHandoff(decodedPayload, buildProfile)),
    ).then((copied) => {
      captureEvent('calibration_diagnostic_copied', {
        kind: 'agent_handoff',
        succeeded: Boolean(copied),
      });
      setStatusNotice(
        copied
          ? 'Agent handoff packet copied to clipboard.'
          : 'Could not copy the agent handoff packet automatically.',
      );
    });
  };

  // Current active save as a CompactBinaryDiffSnapshot
  const currentBinarySnapshot = useMemo<CompactBinaryDiffSnapshot | null>(() => {
    if (!decodedPayload) return null;
    return {
      label: `Current Save (${decodedPayload.meta.gameDateDmy || decodedPayload.meta.saveName})`,
      inGameDate: decodedPayload.meta.gameDateDmy || 'Current',
      fmBuild: decodedPayload.meta.build,
      tactics: decodedPayload.tactics || [],
      binaryForensics: decodedPayload.binaryForensics ?? null,
    };
  }, [decodedPayload]);

  const availableDiffSnapshots = useMemo(() => {
    const list: Array<{ key: string; label: string; snap: CompactBinaryDiffSnapshot }> = [];
    if (currentBinarySnapshot) {
      list.push({
        key: 'current',
        label: currentBinarySnapshot.label,
        snap: currentBinarySnapshot,
      });
    }
    if (uploadedDiffSnap) {
      list.push({
        key: 'uploaded_b',
        label: `Loaded Compare: ${uploadedDiffSnap.label}`,
        snap: uploadedDiffSnap,
      });
    }
    for (const pt of historySnapshots) {
      if (pt.binaryDiffSnapshot) {
        list.push({
          key: pt.cacheKey,
          label: `${formatDisplayDate(pt.inGameDate)} · ${pt.saveName}`,
          snap: pt.binaryDiffSnapshot,
        });
      }
    }
    return list;
  }, [currentBinarySnapshot, uploadedDiffSnap, historySnapshots]);

  const snapA =
    availableDiffSnapshots.find((item) => item.key === diffSourceAKey)?.snap ??
    availableDiffSnapshots[0]?.snap ??
    null;
  const snapB =
    availableDiffSnapshots.find((item) => item.key === diffSourceBKey)?.snap ??
    (availableDiffSnapshots.length > 1 ? availableDiffSnapshots[1].snap : null);

  const diffReport = useMemo(() => {
    if (!snapA || !snapB || snapA === snapB) return null;
    return computeFmBinaryDiff(snapA, snapB);
  }, [snapA, snapB]);

  const nativeTi = useMemo(() => {
    if (!activeTactic) return null;
    return decodeFm27TeamInstructionsFromBytes(
      activeTactic.teamInstructions?.rawTeamInstructionBytes,
      activeTactic.teamInstructions?.styleCode,
    );
  }, [activeTactic]);

  const decodedTi = useMemo(() => {
    if (!activeTactic) return null;
    const base = decodeTeamInstructionsFromDictionary(dict, {
      rawBytes: activeTactic.teamInstructions?.rawTeamInstructionBytes,
      styleCode: activeTactic.teamInstructions?.styleCode,
    });
    if (!nativeTi) return base;
    return {
      ...base,
      styleName: base.styleName || nativeTi.styleName,
      byteDetails: base.byteDetails.map((bd) => {
        const nativeLabels = nativeTi.labelsByByteIndex[bd.index] || [];
        return {
          ...bd,
          decodedLabels: Array.from(new Set([...nativeLabels, ...bd.decodedLabels])),
        };
      }),
    };
  }, [dict, activeTactic, nativeTi]);

  if (!isOpen) return null;

  const handleLoadComparisonFmSave = async (file: File) => {
    setDiffError(null);
    setDiffLoadingMsg(`Reading ${file.name} locally (fast binary scan — active career untouched)…`);
    try {
      const parsed = await decodeFmSaveFile(file, (prog) => setDiffLoadingMsg(prog.label), {
        clubHint: decodedPayload?.meta?.clubName || '',
        fastSync: true,
        includeDeepForensics: true,
        forceBrowserWorker: true,
      });
      const snap: CompactBinaryDiffSnapshot = {
        label: `${parsed.meta.gameDateDmy || 'Compare'} · ${file.name}`,
        inGameDate: parsed.meta.gameDateDmy || MISSING_VALUE,
        fmBuild: parsed.meta.build,
        tactics: parsed.tactics || [],
        binaryForensics: parsed.binaryForensics ?? null,
      };
      setUploadedDiffSnap(snap);
      setDiffSourceBKey('uploaded_b');
      setDiffLoadingMsg(null);
      setStatusNotice(`Loaded ${file.name} for side-by-side binary diffing.`);
      captureEvent('calibration_comparison_save_loaded', {
        tactic_count: snap.tactics.length,
        has_forensics: Boolean(snap.binaryForensics),
      });
    } catch (err) {
      setDiffLoadingMsg(null);
      setDiffError(err instanceof Error ? err.message : 'Could not decode comparison .fm file.');
      reportWorkflowFailure({
        scope: 'calibration.comparison_save',
        stage: 'decode',
        error: err,
        message: 'Calibration comparison .fm save decode failed',
      });
    }
  };

  const handleBindRole = (
    slot: TacticSlotAssignment,
    phase: 'ip' | 'oop',
    roleName: string,
    provenance: 'user_confirmed' | 'diff_calibrated' = 'user_confirmed',
  ) => {
    if (!roleName) return;
    const pos = phase === 'ip' ? slot.position : slot.outOfPossessionPosition || slot.position;
    const roleBits = phase === 'ip' ? slot.ipRoleBits : slot.oopRoleBits;
    const trailBits = phase === 'ip' ? slot.ipTrailBits : slot.oopTrailBits;
    const coreSig = phase === 'ip' ? slot.ipRoleCoreSignature : slot.oopRoleCoreSignature;
    const next = upsertRoleDictionaryMapping(
      dict,
      {
        positionCode: pos,
        phase,
        roleBits,
        trailBits,
        roleCoreSignature: coreSig,
        roleName,
        provenance,
      },
      sessionStorage,
    );
    notifySaved(
      next,
      `Bound ${pos} ${phase.toUpperCase()} (${coreSig || roleBits || 'bits'}) → ${roleName}`,
    );
    captureEvent('calibration_rule_bound', { kind: 'role', provenance });
  };

  const handleBindTiByte = (
    byteIndex: number,
    byteVal: number,
    matchType: 'exact_value' | 'bitmask',
    phase: TeamInstructionPhase,
    category: string,
    label: string,
  ) => {
    const next = upsertTeamInstructionMapping(
      dict,
      {
        byteIndex,
        matchType,
        matchValue: byteVal,
        phase,
        category,
        label,
        provenance: 'diff_calibrated',
      },
      sessionStorage,
    );
    notifySaved(
      next,
      `Bound TI[${String(byteIndex).padStart(2, '0')}] = 0x${(byteVal & 0xff).toString(16).padStart(2, '0')} → ${label}`,
    );
    captureEvent('calibration_rule_bound', {
      kind: 'team_instruction',
      provenance: 'diff_calibrated',
    });
  };

  const handleBindPiUnit = (phase: 'ip' | 'oop', unit: RawTacticSettingUnit, label: string) => {
    if (!label) return;
    const next = upsertPlayerInstructionMapping(
      dict,
      {
        phase,
        unitSignature: unit.signature,
        label,
        provenance: 'diff_calibrated',
      },
      sessionStorage,
    );
    notifySaved(next, `Bound ${phase.toUpperCase()} unit ${unit.signature} → ${label}`);
    captureEvent('calibration_rule_bound', {
      kind: 'player_instruction',
      provenance: 'diff_calibrated',
    });
  };

  const handleBindGovOffset = (
    section: string,
    anchorLabel: string,
    relOffset: number,
    targetField: GovernanceTargetField,
    encoding: GovernanceValueEncoding,
  ) => {
    const next = upsertGovernanceOffsetRule(
      dict,
      {
        targetField,
        section,
        anchorLabel,
        relOffset,
        encoding,
        provenance: 'diff_calibrated',
      },
      sessionStorage,
    );
    notifySaved(next, `Bound ${section}.${anchorLabel} +${relOffset} → ${targetField}`);
    captureEvent('calibration_rule_bound', {
      kind: 'governance_offset',
      provenance: 'diff_calibrated',
    });
  };

  const handleImportJsonPreview = (rawText: string) => {
    setImportJsonText(rawText);
    if (!rawText.trim()) {
      setMergePreview(null);
      return;
    }
    const preview = previewDictionaryMerge(dict, rawText);
    setMergePreview(preview);
    if (!preview.valid) {
      captureEvent('calibration_dictionary_imported', { outcome: 'invalid_json' });
    }
  };

  const handleApplyImportMerge = () => {
    if (!mergePreview?.valid || !mergePreview.incoming) return;
    const next = applyDictionaryMerge(
      dict,
      mergePreview.incoming,
      overwriteConflicts,
      sessionStorage,
    );
    const newRuleCount =
      mergePreview.stats.newRoles +
      mergePreview.stats.newTeamInstructions +
      mergePreview.stats.newPlayerInstructions +
      mergePreview.stats.newStyleCodes +
      mergePreview.stats.newGovernanceRules;
    setImportJsonText('');
    setMergePreview(null);
    notifySaved(next, `Merged dictionary rules (${newRuleCount} new).`);
    captureEvent('calibration_dictionary_imported', {
      outcome: 'merged',
      new_rule_count: newRuleCount,
      conflict_count: mergePreview.stats.conflicts,
      overwrite_conflicts: overwriteConflicts,
    });
  };

  const categoryItemsForPhase = FM27_TEAM_INSTRUCTION_CATALOG.filter(
    (c) => c.phase === tiBindPhase,
  );
  const activeCatalogOptions =
    categoryItemsForPhase.find((c) => c.category === tiBindCategory)?.options ||
    categoryItemsForPhase[0]?.options ||
    [];

  const activePiSlot = activeTactic?.slots?.[selectedPiSlotIdx] || activeTactic?.slots?.[0] || null;
  const activePiUnits =
    selectedPiPhase === 'ip'
      ? activePiSlot?.ipSettingUnits || []
      : activePiSlot?.oopSettingUnits || [];

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-2 sm:p-4 short-viewport:py-2"
      role="dialog"
      aria-modal="true"
      aria-label={PLAYER_COPY.calibration.title}
    >
      <div
        ref={surfaceRef}
        tabIndex={-1}
        onKeyDown={(e) => trapTabKey(e, surfaceRef.current, document.activeElement)}
        className="flex flex-col w-full max-w-5xl max-h-[92dvh] short-viewport:max-h-full rounded-2xl border border-slate-800/90 bg-slate-900 text-slate-100 overflow-y-auto overscroll-contain shadow-2xl focus:outline-none"
      >
        {/* Top Header */}
        <header className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 pt-5 pb-4 short-viewport:py-2 border-b border-slate-800/80 bg-slate-900/70">
          <div className="min-w-0">
            <SectionHeading level={2} scale="section" className="text-white">
              {PLAYER_COPY.calibration.title}
            </SectionHeading>
            <p className="mt-0.5 text-xs text-slate-400">
              <span>FM27 Build {decodedPayload?.meta?.build || dict.fmBuild}</span>
              <span aria-hidden="true"> · </span>
              <span className="tabular-nums">{mappingCounts.total} saved role rules</span>
              <span aria-hidden="true"> · </span>
              <span>{PLAYER_COPY.calibration.readPrivately}</span>
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                runTrackedReportExport(
                  {
                    reportKind: 'calibration_dictionary',
                    format: 'json',
                    scope: 'calibration.dictionary_export',
                    failureStage: 'download',
                    message: 'Calibration dictionary JSON download failed',
                  },
                  () =>
                    downloadTextFile(
                      `fm27-role-rules-${(decodedPayload?.meta?.build || VERIFIED_FM27_PATCH).replace(/[^a-z0-9.+-]/gi, '_')}.json`,
                      exportDictionaryJson(dict),
                      'application/json',
                    ),
                )
              }
              className="min-h-[44px] desktop-shell:min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/95 px-3 text-xs font-medium text-slate-200 hover:border-emerald-500/50 hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-emerald-400" />{' '}
              {PLAYER_COPY.calibration.exportRules}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={PLAYER_COPY.calibration.closeAriaLabel}
              className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[38px] desktop-shell:min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-800 bg-slate-900/70 text-slate-400 hover:text-white hover:border-slate-700 hover:bg-slate-800 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Main Scrollable Content (includes segmented tab strip & notices on mobile/short viewports) */}
        <div
          data-scrollable-sheet-body="true"
          className="flex-1 min-h-[11rem] desktop-shell:min-h-0 short-viewport:min-h-[11rem] overflow-y-auto overscroll-contain"
        >
          {/* Segmented Tab Strip */}
          <div className="sm:sticky sm:top-0 sm:z-10 short-viewport:static flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3 short-viewport:py-2 border-b border-slate-800/80 bg-slate-900/95 surface-strip">
            <div
              {...calibrationTablist.getTablistProps()}
              className="inline-flex flex-wrap items-center gap-1 p-1.5 rounded-xl bg-slate-900/70 border border-slate-800/80"
            >
              {(
                [
                  {
                    id: 'roles',
                    label: PLAYER_COPY.calibration.tabs.roles,
                    icon: Shield,
                    count: mappingCounts.roles,
                  },
                  {
                    id: 'instructions',
                    label: PLAYER_COPY.calibration.tabs.instructions,
                    icon: Sliders,
                    count: mappingCounts.teamInstructions + mappingCounts.playerInstructions,
                  },
                  {
                    id: 'diff',
                    label: PLAYER_COPY.calibration.tabs.diff,
                    icon: GitCompare,
                    count: null,
                  },
                  {
                    id: 'governance',
                    label: PLAYER_COPY.calibration.tabs.governance,
                    icon: FileCode2,
                    count: mappingCounts.governanceRules,
                  },
                ] as const
              ).map((t, index) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    {...calibrationTablist.getTabProps(t.id, index)}
                    className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-2 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap border ${
                      active
                        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                        : 'text-slate-400 hover:text-slate-100 border-transparent hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.label}</span>
                    {t.count !== null && (
                      <span className="tabular-nums type-meta text-slate-400">({t.count})</span>
                    )}
                  </button>
                );
              })}
            </div>

            {tactics.length > 1 && (activeTab === 'roles' || activeTab === 'instructions') && (
              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-900 border border-slate-800 text-xs">
                {tactics.slice(0, 3).map((tac, idx) => (
                  <ToggleButton
                    key={`${tac.name}-${idx}`}
                    pressed={selectedTacticIdx === idx}
                    onClick={() => setSelectedTacticIdx(idx)}
                    className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                      selectedTacticIdx === idx
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Slot {idx + 1}: {tac.name}
                  </ToggleButton>
                ))}
              </div>
            )}
          </div>

          {/* Live Feedback Strip — persistent live region so 4000ms notices announce reliably */}
          <StatusBanner
            severity="success"
            persistent
            className="px-4 sm:px-6 py-2 bg-emerald-500/10 border-b border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2"
            icon={<Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
            message={statusNotice ? <span>{statusNotice}</span> : null}
          />

          {/* Calm future-patch notice — informational, never blocks extraction */}
          {newBuildDetected && patchCompat && (
            <div className="px-4 sm:px-6 py-2 bg-sky-500/10 border-b border-sky-500/30 text-xs text-sky-200 flex flex-wrap items-center gap-x-2 gap-y-1">
              <Info className="h-3.5 w-3.5 shrink-0 text-sky-300" />
              <span className="font-semibold text-sky-100">New FM27 Build Detected</span>
              <span className="text-sky-200">
                {patchCompat.detectedBuild} · {describePatchLayout(patchCompat)} · extraction
                continued with dynamic layout inheritance
              </span>
              <button
                type="button"
                onClick={handleCopyPatchDiagnosticReport}
                className="min-h-[44px] desktop-shell:min-h-[26px] inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/10 px-2 type-meta font-medium text-sky-100 hover:border-sky-400/60 hover:bg-sky-500/20"
              >
                <Copy className="h-3 w-3" /> Copy Patch Diagnostic Report
              </button>
            </div>
          )}

          <div className="px-4 sm:px-6 py-5 space-y-6">
            {/* TAB 1: ROLE MAPPING */}
            {activeTab === 'roles' && (
              <section
                {...calibrationTablist.getPanelProps('roles')}
                className="rounded-xl bg-slate-900/50 border border-slate-800/80 p-5 sm:p-6 space-y-5"
              >
                <div className="max-w-3xl space-y-1.5">
                  <SectionHeading level={3} scale="card" className="text-white">
                    {PLAYER_COPY.calibration.rolesHeading}
                  </SectionHeading>
                  <p className="text-xs leading-relaxed text-slate-400">
                    {PLAYER_COPY.calibration.rolesDescription}
                  </p>
                </div>

                {!activeTactic || !activeTactic.slots?.length ? (
                  <div className="rounded-xl border border-slate-800/90 surface-recessed px-6 py-10 text-center text-xs text-slate-400">
                    {PLAYER_COPY.calibration.rolesEmptyState}
                  </div>
                ) : (
                  <DataTable
                    label="Tactic role bindings"
                    rows={activeTactic.slots}
                    getRowKey={(sl, idx) => `${sl.slotIndex}-${idx}`}
                    containerClassName="overflow-x-auto overflow-y-auto max-h-[70vh] rounded-lg border border-slate-800"
                    rowClassName="hover:bg-slate-900/50"
                    columns={
                      [
                        {
                          id: 'slot',
                          header: 'Slot / Starter',
                          align: 'left',
                          rowHeader: true,
                          cellClassName: 'align-top',
                          render: (sl, idx) => {
                            const ipPos = sl.position || `Slot ${idx + 1}`;
                            const oopPos = sl.outOfPossessionPosition || ipPos;
                            return (
                              <>
                                <div className="font-semibold text-white">
                                  {sl.playerName || `Slot ${idx + 1}`}
                                </div>
                                <div className="type-meta text-slate-400 font-mono tabular-nums">
                                  IP {ipPos}
                                  {oopPos !== ipPos ? ` → OOP ${oopPos}` : ''}
                                </div>
                              </>
                            );
                          },
                        },
                        ...buildPhaseRoleColumns({
                          phase: 'ip',
                          showTechnicalDetails,
                          dict,
                          onBindRole: handleBindRole,
                        }),
                        ...buildPhaseRoleColumns({
                          phase: 'oop',
                          showTechnicalDetails,
                          dict,
                          onBindRole: handleBindRole,
                        }),
                      ] satisfies DataTableColumn<TacticSlotAssignment>[]
                    }
                  />
                )}
              </section>
            )}

            {/* TAB 2: TEAM & PLAYER INSTRUCTIONS */}
            {activeTab === 'instructions' && (
              <div {...calibrationTablist.getPanelProps('instructions')} className="space-y-6">
                {/* Style Code Binder */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
                  <div className="min-w-0">
                    <SectionHeading level={3} scale="card" className="text-white">
                      Tactical Preset Style Code &amp; 19-Byte Team Instruction Matrix
                    </SectionHeading>
                    <p className="text-xs text-slate-400">
                      Click any byte in <span className="font-mono text-slate-300">TI[00..18]</span>{' '}
                      below to bind its exact value or bitmask to an FM27 Team Instruction.
                    </p>
                  </div>

                  {activeTactic?.teamInstructions?.styleCode != null && (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-xs w-full sm:w-auto max-w-full min-w-0">
                      <span className="text-slate-400 font-mono tabular-nums sm:shrink-0">
                        styleCode {activeTactic.teamInstructions.styleCode}:
                      </span>
                      <select
                        aria-label="Map tactical preset styleCode"
                        value={decodedTi?.styleName || activeTactic.styleName || ''}
                        onChange={(e) => {
                          if (!e.target.value) return;
                          const next = upsertStyleCodeMapping(
                            dict,
                            activeTactic.teamInstructions!.styleCode!,
                            e.target.value,
                            'user_confirmed',
                            sessionStorage,
                          );
                          notifySaved(
                            next,
                            `Mapped styleCode ${activeTactic.teamInstructions!.styleCode} → ${e.target.value}`,
                          );
                          captureEvent('calibration_rule_bound', {
                            kind: 'style_code',
                            provenance: 'user_confirmed',
                          });
                        }}
                        className="min-h-[44px] desktop-shell:min-h-[34px] w-full sm:w-auto max-w-full min-w-0 rounded-md border border-slate-700 bg-slate-900 px-3 text-xs text-slate-100"
                      >
                        <option value="">Select FM27 Style…</option>
                        {FM27_PRESET_STYLES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* 19-Byte Grid */}
                {decodedTi && decodedTi.byteDetails.length > 0 ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2">
                      {decodedTi.byteDetails.map((b) => {
                        const isSelected = selectedTiByteIdx === b.index;
                        const isDecoded = b.decodedLabels.length > 0;
                        const isNonZero = b.value !== 0;
                        return (
                          <ToggleButton
                            key={b.index}
                            pressed={isSelected}
                            onClick={() => setSelectedTiByteIdx(b.index)}
                            className={`min-w-0 w-full text-left rounded-lg border p-3 transition-colors ${
                              isSelected
                                ? 'border-emerald-500 bg-emerald-500/10'
                                : isDecoded
                                  ? 'border-emerald-500/40 bg-slate-900/95 hover:border-emerald-400'
                                  : isNonZero
                                    ? 'border-slate-700 bg-slate-900/70 hover:border-slate-500'
                                    : 'border-slate-800/80 surface-recessed hover:border-slate-700'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-x-1 font-mono type-meta tabular-nums">
                              <span className="text-slate-400">
                                TI[{String(b.index).padStart(2, '0')}]
                              </span>
                              <span
                                className={
                                  isNonZero ? 'text-white font-semibold' : 'text-slate-400'
                                }
                              >
                                {b.hex}
                              </span>
                            </div>
                            <div className="font-mono type-meta text-slate-500 tabular-nums mt-0.5 break-words">
                              dec {b.value} · {b.value.toString(2).padStart(8, '0')}
                            </div>
                            <div
                              className={`type-meta mt-1 truncate ${
                                isDecoded ? 'text-emerald-300 font-medium' : 'text-slate-500'
                              }`}
                            >
                              {isDecoded ? b.decodedLabels[0] : isNonZero ? 'Unmapped' : 'Zero'}
                            </div>
                          </ToggleButton>
                        );
                      })}
                    </div>

                    {/* Inline Byte Binder */}
                    {selectedTiByteIdx !== null && decodedTi.byteDetails[selectedTiByteIdx] && (
                      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="font-semibold text-white">
                            Bind{' '}
                            <span className="font-mono text-emerald-300">
                              TI[{String(selectedTiByteIdx).padStart(2, '0')}] ={' '}
                              {decodedTi.byteDetails[selectedTiByteIdx].hex} (dec{' '}
                              {decodedTi.byteDetails[selectedTiByteIdx].value})
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedTiByteIdx(null)}
                            className="min-h-[44px] desktop-shell:min-h-[28px] inline-flex items-center px-2 text-slate-400 hover:text-white"
                          >
                            Close editor
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs items-end">
                          <LabeledSelect
                            label="Phase"
                            value={tiBindPhase}
                            onChange={(e) => {
                              const nextPhase = e.target.value as TeamInstructionPhase;
                              setTiBindPhase(nextPhase);
                              const firstCat = FM27_TEAM_INSTRUCTION_CATALOG.find(
                                (c) => c.phase === nextPhase,
                              );
                              if (firstCat) {
                                setTiBindCategory(firstCat.category);
                                setTiBindLabel(firstCat.options[0] || '');
                              }
                            }}
                            className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-recessed px-3 text-slate-100"
                          >
                            <option value="in_possession">In Possession</option>
                            <option value="in_transition">In Transition</option>
                            <option value="out_of_possession">Out of Possession</option>
                          </LabeledSelect>

                          <LabeledSelect
                            label="Category"
                            value={tiBindCategory}
                            onChange={(e) => {
                              const nextCat = e.target.value;
                              setTiBindCategory(nextCat);
                              const found = categoryItemsForPhase.find(
                                (c) => c.category === nextCat,
                              );
                              if (found) setTiBindLabel(found.options[0] || '');
                            }}
                            className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-recessed px-3 text-slate-100"
                          >
                            {categoryItemsForPhase.map((c) => (
                              <option key={c.category} value={c.category}>
                                {c.category}
                              </option>
                            ))}
                          </LabeledSelect>

                          <LabeledSelect
                            label="Instruction"
                            value={tiBindLabel}
                            onChange={(e) => setTiBindLabel(e.target.value)}
                            className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-recessed px-3 text-slate-100"
                          >
                            {activeCatalogOptions.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </LabeledSelect>

                          <div className="flex items-end gap-2">
                            <LabeledSelect
                              label="Match type"
                              containerClassName="flex-1 min-w-0 space-y-1"
                              value={tiBindMatchType}
                              onChange={(e) =>
                                setTiBindMatchType(e.target.value as 'exact_value' | 'bitmask')
                              }
                              className="w-full min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-700 surface-recessed px-2 text-slate-200"
                            >
                              <option value="exact_value">Exact value</option>
                              <option value="bitmask">Bitmask</option>
                            </LabeledSelect>
                            <PrimaryButton
                              size="sm"
                              onClick={() =>
                                handleBindTiByte(
                                  selectedTiByteIdx,
                                  decodedTi.byteDetails[selectedTiByteIdx].value,
                                  tiBindMatchType,
                                  tiBindPhase,
                                  tiBindCategory,
                                  tiBindLabel,
                                )
                              }
                              className="whitespace-nowrap"
                            >
                              Save Rule
                            </PrimaryButton>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-5 text-xs text-slate-400">
                    No raw 19-byte Team Instruction vector present in the current save payload.
                    Re-import your <span className="font-mono">.fm</span> save to capture raw bytes.
                  </div>
                )}

                {/* Per-Slot Decomposed SettingUnit Inspector */}
                <div className="pt-4 border-t border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <SectionHeading level={4} scale="eyebrow" className="text-white">
                        Decomposed Slot Player Instructions (TacticSettingUnits)
                      </SectionHeading>
                      <p className="text-xs text-slate-400">
                        Each slot&apos;s raw binary setting units are exposed separately—bind any
                        unit signature to its exact FM27 Player Instruction.
                      </p>
                    </div>
                    {activeTactic?.slots && activeTactic.slots.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <LabeledSelect
                          label="Player slot for setting units"
                          srOnlyLabel
                          value={selectedPiSlotIdx}
                          onChange={(e) => setSelectedPiSlotIdx(Number(e.target.value))}
                          className="min-h-[44px] desktop-shell:min-h-[34px] rounded-md border border-slate-700 bg-slate-900 px-3 text-slate-100"
                        >
                          {activeTactic.slots.map((sl, idx) => (
                            <option key={idx} value={idx}>
                              {sl.position} · {sl.playerName || `Slot ${idx + 1}`}
                            </option>
                          ))}
                        </LabeledSelect>
                        <div className="inline-flex rounded-md border border-slate-800 bg-slate-900 p-0.5">
                          <ToggleButton
                            pressed={selectedPiPhase === 'ip'}
                            onClick={() => setSelectedPiPhase('ip')}
                            className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-md text-xs font-medium ${
                              selectedPiPhase === 'ip'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'text-slate-400'
                            }`}
                          >
                            IP Units
                          </ToggleButton>
                          <ToggleButton
                            pressed={selectedPiPhase === 'oop'}
                            onClick={() => setSelectedPiPhase('oop')}
                            className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-md text-xs font-medium ${
                              selectedPiPhase === 'oop'
                                ? 'bg-sky-500/20 text-sky-300'
                                : 'text-slate-400'
                            }`}
                          >
                            OOP Units
                          </ToggleButton>
                        </div>
                      </div>
                    )}
                  </div>

                  {activePiUnits.length === 0 ? (
                    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-400">
                      No raw <span className="font-mono">TacticSettingUnit</span> entries captured
                      for this slot/phase. Re-import your <span className="font-mono">.fm</span>{' '}
                      save with the updated v19 decoder to populate decomposed units.
                    </div>
                  ) : (
                    <DataTable
                      label="Decomposed player instruction units"
                      rows={activePiUnits}
                      getRowKey={(u) => `${u.index}-${u.signature}`}
                      dense
                      containerClassName="overflow-x-auto overflow-y-auto max-h-[70vh] rounded-lg border border-slate-800"
                      rowClassName="hover:bg-slate-900/50"
                      columns={
                        [
                          {
                            id: 'index',
                            header: '#',
                            align: 'right',
                            cellClassName: 'text-slate-400',
                            render: (u) => u.index + 1,
                          },
                          {
                            id: 'signature',
                            header: 'Unit Signature',
                            align: 'left',
                            rowHeader: true,
                            numeric: true,
                            cellClassName: 'text-slate-100',
                            render: (u) => u.signature,
                          },
                          {
                            id: 'fields',
                            header: 'Fields (head / b1 / b2)',
                            align: 'left',
                            numeric: true,
                            cellClassName: 'text-slate-400',
                            render: (u) =>
                              `${u.headHex} · b1=${u.firstBits} · (${u.secondLow},${u.secondMid},${u.secondHigh})`,
                          },
                          {
                            id: 'mapped',
                            header: 'Mapped FM27 Player Instruction',
                            align: 'left',
                            render: (u) => {
                              const decodedPi = decodePlayerInstructionsFromDictionary(
                                dict,
                                [u],
                                selectedPiPhase,
                              );
                              const currentLabel = decodedPi.decodedLabels[0] || '';
                              const catalogOptions =
                                FM27_PLAYER_INSTRUCTION_CATALOG[selectedPiPhase];
                              const hasLegacyCurrentLabel =
                                Boolean(currentLabel) && !catalogOptions.includes(currentLabel);
                              return (
                                <LabeledSelect
                                  label={`Mapped FM27 ${selectedPiPhase.toUpperCase()} player instruction for unit ${u.signature}`}
                                  srOnlyLabel
                                  value={currentLabel}
                                  onChange={(e) =>
                                    handleBindPiUnit(selectedPiPhase, u, e.target.value)
                                  }
                                  className="w-full max-w-xs min-h-[44px] desktop-shell:min-h-[32px] rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100"
                                >
                                  <option value="">Unmapped — select FM27 PI…</option>
                                  {hasLegacyCurrentLabel && (
                                    <option value={currentLabel} disabled>
                                      {currentLabel}
                                    </option>
                                  )}
                                  {catalogOptions.map((pi) => (
                                    <option key={pi} value={pi}>
                                      {pi}
                                    </option>
                                  ))}
                                </LabeledSelect>
                              );
                            },
                          },
                        ] satisfies DataTableColumn<RawTacticSettingUnit>[]
                      }
                    />
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: SAVE-TO-SAVE BINARY DIFF LAB (.fm vs .fm) */}
            {activeTab === 'diff' && (
              <div {...calibrationTablist.getPanelProps('diff')} className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-800">
                  <div className="space-y-1 max-w-2xl">
                    <SectionHeading level={3} scale="card" className="text-white">
                      Pure .fm-to-.fm Binary Diff Engine
                    </SectionHeading>
                    <p className="text-xs text-slate-400">
                      Compare any two <span className="font-mono">.fm</span> saves (e.g., before and
                      after changing one role, team instruction, player instruction, or after a
                      board rating change). The diff isolates only the exact bytes that changed so
                      you can lock them into the dictionary once and auto-decode forever.
                    </p>
                  </div>

                  <div>
                    <input
                      ref={diffFileInputRef}
                      id="calibration-diff-fm-upload"
                      name="comparisonFmSave"
                      aria-label="Load comparison .fm save"
                      type="file"
                      accept=".fm"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleLoadComparisonFmSave(f);
                        e.target.value = '';
                      }}
                    />
                    <PrimaryButton
                      size="sm"
                      onClick={() => diffFileInputRef.current?.click()}
                      disabled={Boolean(diffLoadingMsg)}
                      className="whitespace-nowrap"
                    >
                      <Upload className="h-3.5 w-3.5" /> Load Comparison .fm Save
                    </PrimaryButton>
                  </div>
                </div>

                {diffLoadingMsg && (
                  <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-200">
                    {diffLoadingMsg}
                  </div>
                )}
                <StatusBanner
                  severity="error"
                  message={diffError}
                  className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-300"
                />

                {/* Save A / Save B Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="text-slate-400 font-medium">Save A (Baseline / Before)</span>
                    <select
                      value={diffSourceAKey}
                      onChange={(e) => setDiffSourceAKey(e.target.value)}
                      className="w-full min-h-[44px] desktop-shell:min-h-[38px] rounded-lg border border-slate-700 bg-slate-900 px-3 text-slate-100"
                    >
                      {availableDiffSnapshots.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-slate-400 font-medium">Save B (Modified / After)</span>
                    <select
                      value={diffSourceBKey}
                      onChange={(e) => setDiffSourceBKey(e.target.value)}
                      className="w-full min-h-[44px] desktop-shell:min-h-[38px] rounded-lg border border-slate-700 bg-slate-900 px-3 text-slate-100"
                    >
                      {availableDiffSnapshots.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {!diffReport ? (
                  <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-6 text-center space-y-2">
                    <p className="text-xs text-slate-300">
                      Load a second <span className="font-mono">.fm</span> save above (or upload two
                      saves in your Career Journey) to run a binary diff.
                    </p>
                    <p className="type-body text-slate-500">
                      Tip: Change one IP/OOP role or one Team Instruction in FM27, save to a test
                      slot, and drop it here—your active career stays untouched.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Diff Summary Bar */}
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono tabular-nums text-slate-300 pb-3 border-b border-slate-800">
                      <span>Role Bit Changes: {diffReport.roleBitDiffs.length}</span>
                      <span>SettingUnit Deltas: {diffReport.settingUnitDiffs.length}</span>
                      <span>TI Byte Changes: {diffReport.teamInstructionByteDiffs.length}</span>
                      <span>Governance Byte Changes: {diffReport.governanceByteDiffs.length}</span>
                      <span>New Promise Hits: {diffReport.newPromiseCandidates.length}</span>
                    </div>

                    {/* 1. Changed Role Bitfields */}
                    {diffReport.roleBitDiffs.length > 0 && (
                      <div className="space-y-2">
                        <SectionHeading level={4} scale="eyebrow" className="text-emerald-300">
                          Changed Slot Role Bitfields ({diffReport.roleBitDiffs.length})
                        </SectionHeading>
                        <div className="divide-y divide-slate-800 rounded-lg border border-slate-800">
                          {diffReport.roleBitDiffs.map((d, i) => (
                            <div
                              key={`${d.slotIndex}-${d.phase}-${i}`}
                              className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                            >
                              <div className="space-y-0.5">
                                <div className="font-semibold text-white">
                                  {d.position} · {d.playerName || `Slot ${d.slotIndex + 1}`} ·{' '}
                                  {d.phase.toUpperCase()}
                                </div>
                                <div className="font-mono type-meta text-slate-400 tabular-nums">
                                  {d.beforeCoreSig || 'none'} →{' '}
                                  <span className="text-emerald-300">
                                    {d.afterCoreSig || 'none'}
                                  </span>
                                  {' · '}+{d.addedUnits.length}/-{d.removedUnits.length} units
                                </div>
                              </div>
                              <LabeledSelect
                                label={`Bind FM27 ${d.phase.toUpperCase()} role for ${d.position} ${d.playerName || `Slot ${d.slotIndex + 1}`}`}
                                srOnlyLabel
                                defaultValue=""
                                onChange={(e) => {
                                  if (!e.target.value) return;
                                  const next = upsertRoleDictionaryMapping(dict, {
                                    positionCode: d.position,
                                    phase: d.phase,
                                    roleBits: d.afterRoleBits,
                                    trailBits: d.afterTrailBits,
                                    roleCoreSignature: d.afterCoreSig,
                                    roleName: e.target.value,
                                    provenance: 'diff_calibrated',
                                  });
                                  notifySaved(
                                    next,
                                    `Diff-calibrated ${d.position} ${d.phase.toUpperCase()} (${d.afterCoreSig}) → ${e.target.value}`,
                                  );
                                }}
                                className="min-h-[44px] desktop-shell:min-h-[34px] rounded-md border border-slate-700 bg-slate-900 px-3 text-xs text-slate-100"
                              >
                                <option value="">
                                  Bind new FM27 {d.phase.toUpperCase()} role…
                                </option>
                                {getValidFm27RolesForSlot(d.position, d.phase).map((r) => (
                                  <option key={r.name} value={r.name}>
                                    {r.name}
                                  </option>
                                ))}
                              </LabeledSelect>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 2. Pure Player Instruction SettingUnit Deltas */}
                    {diffReport.settingUnitDiffs.length > 0 && (
                      <div className="space-y-2">
                        <SectionHeading level={4} scale="eyebrow" className="text-sky-300">
                          Changed TacticSettingUnits ({diffReport.settingUnitDiffs.length})
                        </SectionHeading>
                        <div className="divide-y divide-slate-800 rounded-lg border border-slate-800 max-h-60 overflow-y-auto">
                          {diffReport.settingUnitDiffs.map((uDiff, i) => (
                            <div
                              key={`${uDiff.slotIndex}-${uDiff.unit.signature}-${i}`}
                              className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                            >
                              <div>
                                <div className="font-medium text-white">
                                  {uDiff.change === 'added' ? '+ Added' : '− Removed'}{' '}
                                  <span className="font-mono text-sky-300">
                                    {uDiff.unit.signature}
                                  </span>{' '}
                                  ({uDiff.position} · {uDiff.phase.toUpperCase()})
                                </div>
                                <div className="type-meta text-slate-400">
                                  {uDiff.roleBitsChanged
                                    ? 'Changed alongside role bits (role default unit)'
                                    : 'Pure Player Instruction toggle (role bits unchanged)'}
                                </div>
                              </div>
                              <LabeledSelect
                                label={`Bind ${uDiff.phase.toUpperCase()} player instruction for ${uDiff.position} unit ${uDiff.unit.signature}`}
                                srOnlyLabel
                                defaultValue=""
                                onChange={(e) =>
                                  handleBindPiUnit(uDiff.phase, uDiff.unit, e.target.value)
                                }
                                className="min-h-[44px] desktop-shell:min-h-[34px] rounded-md border border-slate-700 bg-slate-900 px-3 text-xs text-slate-100"
                              >
                                <option value="">Bind Player Instruction…</option>
                                {FM27_PLAYER_INSTRUCTION_CATALOG[uDiff.phase].map((pi) => (
                                  <option key={pi} value={pi}>
                                    {pi}
                                  </option>
                                ))}
                              </LabeledSelect>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 3. Changed Team Instruction Bytes */}
                    {diffReport.teamInstructionByteDiffs.length > 0 && (
                      <div className="space-y-2">
                        <SectionHeading level={4} scale="eyebrow" className="text-amber-300">
                          Changed Team Instruction Bytes (
                          {diffReport.teamInstructionByteDiffs.length})
                        </SectionHeading>
                        <div className="divide-y divide-slate-800 rounded-lg border border-slate-800">
                          {diffReport.teamInstructionByteDiffs.map((td, i) => (
                            <div
                              key={`${td.tacticIndex}-${td.byteIndex}-${i}`}
                              className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                            >
                              <div className="font-mono tabular-nums">
                                <span className="text-white font-semibold">
                                  TI[{String(td.byteIndex).padStart(2, '0')}]
                                </span>
                                <span className="text-slate-400">
                                  {' '}
                                  · {td.beforeHex} →{' '}
                                  <span className="text-amber-300">{td.afterHex}</span> · XOR{' '}
                                  {td.xorHex}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedTiByteIdx(td.byteIndex);
                                  setActiveTab('instructions');
                                }}
                                className="min-h-[44px] desktop-shell:min-h-[32px] rounded-md border border-slate-700 bg-slate-900 px-3 text-xs text-emerald-300 hover:border-emerald-500/50"
                              >
                                Bind TI[{String(td.byteIndex).padStart(2, '0')}] →
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* 4. Changed Governance Probe Offsets */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <SectionHeading level={4} scale="eyebrow" className="text-slate-300">
                          Changed Governance Binary Probe Offsets (
                          {diffReport.governanceByteDiffs.length})
                        </SectionHeading>
                        <div className="flex items-center gap-2 text-xs">
                          <LabeledSelect
                            label="Governance probe target field"
                            srOnlyLabel
                            value={govBindTarget}
                            onChange={(e) =>
                              setGovBindTarget(e.target.value as GovernanceTargetField)
                            }
                            className="min-h-[44px] desktop-shell:min-h-[30px] rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-200"
                          >
                            <option value="board_confidence">Board Confidence</option>
                            <option value="supporter_confidence">Supporter Confidence</option>
                            <option value="job_security">Job Security</option>
                            <option value="manager_wage_pw">Manager Weekly Wage</option>
                          </LabeledSelect>
                          <LabeledSelect
                            label="Governance probe value encoding"
                            srOnlyLabel
                            value={govBindEncoding}
                            onChange={(e) =>
                              setGovBindEncoding(e.target.value as GovernanceValueEncoding)
                            }
                            className="min-h-[44px] desktop-shell:min-h-[30px] rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-200"
                          >
                            <option value="u8_percent_0_100">u8 (0–100%)</option>
                            <option value="u8_grade_0_12">u8 (F..A+ grade)</option>
                            <option value="u8_scale_0_20">u8 (0–20)</option>
                            <option value="u16_le">u16 LE</option>
                            <option value="u32_le">u32 LE</option>
                          </LabeledSelect>
                        </div>
                      </div>

                      {diffReport.governanceByteDiffs.length === 0 ? (
                        <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-xs text-slate-400">
                          No anchored governance bytes moved between these two saves.
                        </div>
                      ) : (
                        <DataTable
                          label="Governance byte diffs"
                          rows={diffReport.governanceByteDiffs.slice(0, 25)}
                          getRowKey={(g, i) => `${g.section}-${g.anchorLabel}-${g.relOffset}-${i}`}
                          dense
                          containerClassName="overflow-x-auto overflow-y-auto max-h-64 rounded-lg border border-slate-800"
                          columns={
                            [
                              {
                                id: 'anchor',
                                header: 'Anchor',
                                align: 'left',
                                rowHeader: true,
                                numeric: true,
                                cellClassName: 'text-xs text-slate-200',
                                render: (g) => `${g.section}.${g.anchorLabel}`,
                              },
                              {
                                id: 'offset',
                                header: 'Offset',
                                align: 'right',
                                cellClassName: 'text-xs text-slate-400',
                                render: (g) => `+${g.relOffset}`,
                              },
                              {
                                id: 'delta',
                                header: 'Before → After',
                                align: 'right',
                                cellClassName: 'text-xs text-slate-200',
                                render: (g) =>
                                  `${g.beforeU8} → ${g.afterU8} (${g.delta >= 0 ? `+${g.delta}` : g.delta})`,
                              },
                              {
                                id: 'signal',
                                header: 'Signal',
                                align: 'left',
                                cellClassName: 'text-xs text-slate-400',
                                render: (g) =>
                                  g.plausibleRatingCandidate
                                    ? 'Rating 0–100 candidate'
                                    : g.plausibleGradeCandidate
                                      ? 'Grade enum candidate'
                                      : 'Raw byte delta',
                              },
                              {
                                id: 'action',
                                header: 'Action',
                                align: 'right',
                                numeric: false,
                                render: (g) => (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleBindGovOffset(
                                        g.section,
                                        g.anchorLabel,
                                        g.relOffset,
                                        govBindTarget,
                                        govBindEncoding,
                                      )
                                    }
                                    className="min-h-[44px] desktop-shell:min-h-[28px] rounded-md border border-slate-700 bg-slate-900 px-3 type-meta font-medium text-emerald-300 hover:border-emerald-500/50"
                                  >
                                    Bind Offset
                                  </button>
                                ),
                              },
                            ] satisfies DataTableColumn<
                              (typeof diffReport.governanceByteDiffs)[number]
                            >[]
                          }
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: GOVERNANCE PROBES, .FM SECTION INVENTORY & SHAREABLE JSON DICTIONARY */}
            {activeTab === 'governance' && (
              <div {...calibrationTablist.getPanelProps('governance')}>
                <LazyBoundary
                  scopeLabel="Calibration Governance & Dictionary"
                  fallback={
                    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-400">
                      Loading Governance &amp; Dictionary tools…
                    </div>
                  }
                >
                  <CalibrationGovernanceTab
                    decodedPayload={decodedPayload}
                    dict={dict}
                    patchCompat={patchCompat}
                    handoffVerdict={handoffVerdict}
                    buildProfile={buildProfile}
                    priorBuildRuns={priorBuildRuns}
                    mappingCounts={mappingCounts}
                    jsonFileInputRef={jsonFileInputRef}
                    importJsonText={importJsonText}
                    mergePreview={mergePreview}
                    overwriteConflicts={overwriteConflicts}
                    onChangeOverwriteConflicts={setOverwriteConflicts}
                    onCopyPatchDiagnosticReport={handleCopyPatchDiagnosticReport}
                    onCopyAgentHandoff={handleCopyAgentHandoff}
                    onImportJsonPreview={handleImportJsonPreview}
                    onApplyImportMerge={handleApplyImportMerge}
                    onDownloadTextFile={(filename, content) => {
                      runTrackedReportExport(
                        {
                          reportKind: 'calibration_probe',
                          format: 'json',
                          scope: 'calibration.probe_export',
                          failureStage: 'download',
                          message: 'Calibration probe JSON download failed',
                        },
                        () => downloadTextFile(filename, content, 'application/json'),
                      );
                    }}
                    onNotifySaved={notifySaved}
                    onSetStatusNotice={setStatusNotice}
                  />
                </LazyBoundary>
              </div>
            )}
            {/* Collapsed Technical Details Disclosure Footer */}
            <div className="pt-1">
              <DisclosureButton
                expanded={showTechnicalDetails}
                controlsId={technicalDetailsPanelId}
                onClick={() => setShowTechnicalDetails((prev) => !prev)}
                className="w-full min-h-[44px] desktop-shell:min-h-[40px] flex items-center justify-between gap-4 px-4 py-2 rounded-lg border border-slate-800/80 bg-slate-900/50 hover:bg-slate-900/70 hover:border-slate-700/80 transition-colors text-left focus:outline-none focus:ring-2 focus:ring-slate-600/40 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-300">
                  {showTechnicalDetails ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <span>{PLAYER_COPY.calibration.technicalDetailsLabel}</span>
                </span>
                <span className="text-xs text-slate-500">
                  {PLAYER_COPY.calibration.technicalDetailsHint}
                </span>
              </DisclosureButton>

              {showTechnicalDetails && (
                <div
                  id={technicalDetailsPanelId}
                  className="mt-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3 text-xs"
                >
                  <p className="text-slate-400 leading-relaxed">
                    Role matching uses each slot&apos;s position bucket, tactical phase, and
                    decoupled <span className="font-mono text-slate-300">roleBits + trailBits</span>{' '}
                    bitfield signatures.
                    {decodedPayload?.meta?.fmsaveVersion
                      ? ` Save decoder: ${decodedPayload.meta.fmsaveVersion}.`
                      : ''}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyPatchDiagnosticReport}
                      disabled={!decodedPayload}
                      title="Copy a compact patch diagnostic summary for adapting the layout to a new FM27 build"
                      aria-label={PLAYER_COPY.calibration.copyPatchReport}
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 surface-recessed px-3 text-xs font-medium text-slate-200 hover:border-sky-500/50 hover:text-white transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5 text-sky-400" />
                      <span>{PLAYER_COPY.calibration.copyPatchReport}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        runTrackedReportExport(
                          {
                            reportKind: 'calibration_dictionary',
                            format: 'json',
                            scope: 'calibration.dictionary_raw_export',
                            failureStage: 'download',
                            message: 'Calibration raw dictionary JSON download failed',
                          },
                          () =>
                            downloadTextFile(
                              `fm27-binary-dictionary-${(decodedPayload?.meta?.build || VERIFIED_FM27_PATCH).replace(/[^a-z0-9.+-]/gi, '_')}.json`,
                              exportDictionaryJson(dict),
                              'application/json',
                            ),
                        )
                      }
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 surface-recessed px-3 text-xs font-medium text-slate-200 hover:border-emerald-500/50 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{PLAYER_COPY.calibration.exportRawJson}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
