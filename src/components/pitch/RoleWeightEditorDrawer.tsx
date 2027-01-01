/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Per-role custom attribute weight editor drawer (R717).
 * Allows managers to customize visible 1-20 attribute weights (0.0-5.0, step 0.5)
 * per FM27 role and phase, manage saved profiles, import/export JSON, and preview
 * live Top-3 squad fit impact against the default 3:1 weighting.
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Download,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import { FM27_ATTRIBUTE_LABELS, type PlayerAttributeKey } from '../../utils/fm27AttributeRegistry';
import {
  IN_POSSESSION_ROLES,
  OUT_OF_POSSESSION_ROLES,
  scorePlayerForFm27Role,
  type Fm27RoleItem,
} from '../../utils/fm27RoleMatcher';
import {
  ROLE_WEIGHT_MAX,
  ROLE_WEIGHT_MIN,
  ROLE_WEIGHT_STEP,
  buildDefaultRoleWeightMap,
  buildRoleWeightKey,
  clampRoleAttributeWeight,
  type RoleAttributeWeightMap,
  type RoleWeightOverridesMap,
  type RoleWeightPhaseKey,
} from '../../utils/roleAttributeFit';
import {
  DEFAULT_ROLE_WEIGHT_PROFILE_ID,
  exportRoleWeightProfileJson,
  type RoleWeightImportResult,
  type RoleWeightProfile,
} from '../../utils/roleWeightProfilesSchema';
import { StatusBanner } from '../StatusBanner';
import {
  captureEvent,
  reportWorkflowFailure,
  type RoleWeightImportSourceValue,
} from '../../utils/telemetry';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import { useInlineConfirm } from '../../hooks/useInlineConfirm';
import { useInlineFocusHandoff } from '../../hooks/useInlineFocusHandoff';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { ActionButton, PrimaryButton } from '../ui/PrimaryButton';
import { DisclosureButton } from '../DisclosureButton';
import { ToggleButton } from '../ToggleButton';

type PendingRoleWeightDiscardAction =
  | { type: 'close' }
  | { type: 'phase'; phase: RoleWeightPhaseKey }
  | { type: 'profile'; profileId: string };

type PendingRoleWeightDiscardKey = PendingRoleWeightDiscardAction['type'];

export type WeightCategoryTab = 'physical' | 'mental' | 'technical' | 'goalkeeping';

const WEIGHT_CATEGORY_TABS: readonly { id: WeightCategoryTab; label: string }[] = [
  { id: 'physical', label: 'Physical' },
  { id: 'mental', label: 'Mental' },
  { id: 'technical', label: 'Technical' },
  { id: 'goalkeeping', label: 'Goalkeeping' },
];

const WEIGHT_CATEGORY_TAB_IDS: readonly WeightCategoryTab[] = WEIGHT_CATEGORY_TABS.map((t) => t.id);

const CATEGORY_ATTRIBUTE_KEYS: Readonly<Record<WeightCategoryTab, readonly PlayerAttributeKey[]>> =
  {
    physical: [
      'acceleration',
      'agility',
      'balance',
      'jumpingReach',
      'naturalFitness',
      'pace',
      'stamina',
      'strength',
    ],
    mental: [
      'aggression',
      'anticipation',
      'bravery',
      'composure',
      'concentration',
      'decisions',
      'determination',
      'flair',
      'leadership',
      'offTheBall',
      'positioning',
      'teamwork',
      'vision',
      'workRate',
    ],
    technical: [
      'corners',
      'crossing',
      'dribbling',
      'finishing',
      'firstTouch',
      'freeKicks',
      'heading',
      'longShots',
      'longThrows',
      'marking',
      'passing',
      'penalties',
      'tackling',
      'technique',
    ],
    goalkeeping: [
      'aerialReach',
      'commandOfArea',
      'communication',
      'eccentricity',
      'handling',
      'kicking',
      'oneOnOnes',
      'punching',
      'reflexes',
      'rushingOut',
      'throwing',
    ],
  };

function findFm27RoleItem(roleName: string, phase: RoleWeightPhaseKey): Fm27RoleItem | undefined {
  const catalog = phase === 'in' ? IN_POSSESSION_ROLES : OUT_OF_POSSESSION_ROLES;
  const exact = catalog.find((r) => r.name === roleName);
  if (exact) return exact;
  const lower = roleName.trim().toLowerCase();
  return catalog.find((r) => r.name.toLowerCase() === lower);
}

function isGoalkeeperRole(roleItem: Fm27RoleItem | undefined, roleName: string): boolean {
  if (roleItem?.positionGroup === 'Goalkeeper') return true;
  return /goalkeeper|keeper/i.test(roleName);
}

export interface RoleWeightEditorDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  slotLabel: string;
  ipRoleName: string;
  oopRoleName: string;
  initialPhase?: RoleWeightPhaseKey;
  players: PlayerRecord[];
  profiles: readonly RoleWeightProfile[];
  activeProfileId: string;
  activeProfile: RoleWeightProfile | null;
  activeRoleWeights: RoleWeightOverridesMap;
  onSelectProfile: (profileId: string) => void;
  onCreateProfile: (name: string) => RoleWeightProfile;
  onDeleteProfile: (profileId: string) => void;
  onSaveRoleWeights: (
    phase: RoleWeightPhaseKey,
    roleName: string,
    weights: RoleAttributeWeightMap,
  ) => void;
  onResetRoleWeights: (phase: RoleWeightPhaseKey, roleName: string) => void;
  onResetAllWeights: () => void;
  onImportProfileJson: (
    rawJson: string,
    source?: RoleWeightImportSourceValue,
  ) => RoleWeightImportResult;
}

export const RoleWeightEditorDrawer: React.FC<RoleWeightEditorDrawerProps> = ({
  isOpen,
  onClose,
  slotLabel,
  ipRoleName,
  oopRoleName,
  initialPhase = 'in',
  players,
  profiles,
  activeProfileId,
  activeProfile,
  activeRoleWeights,
  onSelectProfile,
  onCreateProfile,
  onDeleteProfile,
  onSaveRoleWeights,
  onResetRoleWeights,
  onResetAllWeights,
  onImportProfileJson,
}) => {
  const [selectedPhase, setSelectedPhase] = useState<RoleWeightPhaseKey>(initialPhase);
  const activeRoleName = selectedPhase === 'in' ? ipRoleName : oopRoleName;
  const activeRoleItem = useMemo(
    () => findFm27RoleItem(activeRoleName, selectedPhase),
    [activeRoleName, selectedPhase],
  );
  const activeRoleKey = buildRoleWeightKey(selectedPhase, activeRoleName);

  const defaultWeights = useMemo<RoleAttributeWeightMap>(() => {
    if (!activeRoleItem?.attributes) return {};
    return buildDefaultRoleWeightMap(activeRoleItem.attributes);
  }, [activeRoleItem]);

  const persistedWeights = activeRoleWeights[activeRoleKey];
  const [draftWeights, setDraftWeights] = useState<RoleAttributeWeightMap>(() => ({
    ...defaultWeights,
    ...(persistedWeights ?? {}),
  }));

  const [activeCategory, setActiveCategory] = useState<WeightCategoryTab>(() =>
    isGoalkeeperRole(activeRoleItem, activeRoleName) ? 'goalkeeping' : 'physical',
  );
  const [showNewProfileForm, setShowNewProfileForm] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [showImportPanel, setShowImportPanel] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [importStatus, setImportStatus] = useState<{
    tone: 'positive' | 'critical';
    message: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const newProfileFormId = useId();
  const importPanelId = useId();
  const importErrorId = useId();
  const isImportError = importStatus?.tone === 'critical';
  const pendingDiscardActionRef = useRef<PendingRoleWeightDiscardAction | null>(null);

  const resetScopeLabel = activeProfile ? `"${activeProfile.name}"` : 'all custom role weights';

  const discardConfirm = useInlineConfirm<PendingRoleWeightDiscardKey>({
    armedMessage:
      'You have unsaved role weight edits. Activate Discard Changes to continue, or press Escape or Keep Editing.',
    cancelledMessage: 'Discard cancelled. Keeping your role weight edits.',
    confirmedMessage: 'Unsaved role weight changes discarded.',
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });

  const resetAllConfirm = useInlineConfirm<true>({
    armedMessage: `Confirm resetting all weights in ${resetScopeLabel} to default 3:1. Activate Confirm Reset All to proceed, or press Escape or Cancel.`,
    cancelledMessage: 'Reset all weights cancelled.',
    confirmedMessage: `Reset all weights in ${resetScopeLabel} to default 3:1.`,
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });

  const resetRoleConfirm = useInlineConfirm<true>({
    armedMessage: `Confirm resetting ${activeRoleName} weights to default 3:1. Activate Confirm Reset Role to proceed, or press Escape or Cancel.`,
    cancelledMessage: 'Reset role weights cancelled.',
    confirmedMessage: `Reset ${activeRoleName} weights to default 3:1.`,
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });

  const deleteProfileConfirm = useInlineConfirm<string>({
    armedMessage: `Confirm deleting profile ${activeProfile ? `"${activeProfile.name}"` : ''}. Activate Confirm Delete to remove it, or press Escape or Cancel.`,
    cancelledMessage: 'Delete profile cancelled.',
    confirmedMessage: 'Custom role weight profile deleted.',
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });

  const prevDiscardStatusRef = useRef(discardConfirm.statusMessage);
  const prevResetAllStatusRef = useRef(resetAllConfirm.statusMessage);
  const prevResetRoleStatusRef = useRef(resetRoleConfirm.statusMessage);
  const prevDeleteStatusRef = useRef(deleteProfileConfirm.statusMessage);
  const liveStatusMessageRef = useRef('');
  const focusHandoff = useInlineFocusHandoff({ enabled: isOpen });

  if (discardConfirm.statusMessage !== prevDiscardStatusRef.current) {
    prevDiscardStatusRef.current = discardConfirm.statusMessage;
    if (discardConfirm.statusMessage) {
      liveStatusMessageRef.current = discardConfirm.statusMessage;
    }
  }
  if (resetAllConfirm.statusMessage !== prevResetAllStatusRef.current) {
    prevResetAllStatusRef.current = resetAllConfirm.statusMessage;
    if (resetAllConfirm.statusMessage) {
      liveStatusMessageRef.current = resetAllConfirm.statusMessage;
    }
  }
  if (resetRoleConfirm.statusMessage !== prevResetRoleStatusRef.current) {
    prevResetRoleStatusRef.current = resetRoleConfirm.statusMessage;
    if (resetRoleConfirm.statusMessage) {
      liveStatusMessageRef.current = resetRoleConfirm.statusMessage;
    }
  }
  if (deleteProfileConfirm.statusMessage !== prevDeleteStatusRef.current) {
    prevDeleteStatusRef.current = deleteProfileConfirm.statusMessage;
    if (deleteProfileConfirm.statusMessage) {
      liveStatusMessageRef.current = deleteProfileConfirm.statusMessage;
    }
  }

  const cancelDiscardConfirm = discardConfirm.cancel;
  const cancelResetAllConfirm = resetAllConfirm.cancel;
  const cancelResetRoleConfirm = resetRoleConfirm.cancel;
  const cancelDeleteProfileConfirm = deleteProfileConfirm.cancel;

  useEffect(() => {
    if (!isOpen) {
      pendingDiscardActionRef.current = null;
      cancelDiscardConfirm({ restoreFocus: false, silent: true });
      cancelResetAllConfirm({ restoreFocus: false, silent: true });
      cancelResetRoleConfirm({ restoreFocus: false, silent: true });
      cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
      return;
    }
    setSelectedPhase(initialPhase);
  }, [
    isOpen,
    initialPhase,
    cancelDiscardConfirm,
    cancelResetAllConfirm,
    cancelResetRoleConfirm,
    cancelDeleteProfileConfirm,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    setDraftWeights({
      ...defaultWeights,
      ...(persistedWeights ?? {}),
    });
    setActiveCategory(
      isGoalkeeperRole(activeRoleItem, activeRoleName) ? 'goalkeeping' : 'physical',
    );
  }, [
    isOpen,
    activeProfileId,
    activeRoleKey,
    defaultWeights,
    persistedWeights,
    activeRoleItem,
    activeRoleName,
  ]);

  const categoryTablist = useRovingTablist<WeightCategoryTab>({
    items: WEIGHT_CATEGORY_TAB_IDS,
    activeId: activeCategory,
    onChange: setActiveCategory,
    ariaLabel: 'Attribute categories',
  });

  const modifiedKeys = useMemo(() => {
    const changed = new Set<PlayerAttributeKey>();
    const allKeys = Object.keys(FM27_ATTRIBUTE_LABELS) as PlayerAttributeKey[];
    for (const key of allKeys) {
      const defVal = defaultWeights[key] ?? 0;
      const curVal = draftWeights[key] ?? 0;
      if (Math.abs(curVal - defVal) > 1e-6) {
        changed.add(key);
      }
    }
    return changed;
  }, [defaultWeights, draftWeights]);

  const hasUnsavedChanges = useMemo(() => {
    const baseline = persistedWeights ?? defaultWeights;
    const allKeys = Object.keys(FM27_ATTRIBUTE_LABELS) as PlayerAttributeKey[];
    for (const key of allKeys) {
      const baseVal = baseline[key] ?? 0;
      const curVal = draftWeights[key] ?? 0;
      if (Math.abs(curVal - baseVal) > 1e-6) {
        return true;
      }
    }
    return false;
  }, [persistedWeights, defaultWeights, draftWeights]);

  useEffect(() => {
    if (!hasUnsavedChanges && discardConfirm.armed) {
      pendingDiscardActionRef.current = null;
      cancelDiscardConfirm({ restoreFocus: false, silent: true });
    }
  }, [hasUnsavedChanges, discardConfirm.armed, cancelDiscardConfirm]);

  useEffect(() => {
    cancelResetAllConfirm({ restoreFocus: false, silent: true });
    cancelResetRoleConfirm({ restoreFocus: false, silent: true });
    cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
  }, [
    activeProfileId,
    selectedPhase,
    cancelResetAllConfirm,
    cancelResetRoleConfirm,
    cancelDeleteProfileConfirm,
  ]);

  const categoryModifiedCounts = useMemo(() => {
    const counts: Record<WeightCategoryTab, number> = {
      physical: 0,
      mental: 0,
      technical: 0,
      goalkeeping: 0,
    };
    for (const tab of WEIGHT_CATEGORY_TAB_IDS) {
      for (const key of CATEGORY_ATTRIBUTE_KEYS[tab]) {
        if (modifiedKeys.has(key)) counts[tab] += 1;
      }
    }
    return counts;
  }, [modifiedKeys]);

  // Live Top-3 squad impact preview against default 3:1 formula
  const topSquadFits = useMemo(() => {
    if (!isOpen || players.length === 0 || !activeRoleItem) return [];
    const previewOverride: RoleWeightOverridesMap = {
      ...activeRoleWeights,
      [activeRoleKey]: draftWeights,
    };
    const isGk = isGoalkeeperRole(activeRoleItem, activeRoleName);
    const pool = players.filter((p) => {
      const posIsGk = /\bGK\b/i.test(p.position);
      return isGk ? posIsGk : !posIsGk;
    });
    const candidates = pool.length > 0 ? pool : players;

    return candidates
      .map((player) => {
        const customFit =
          scorePlayerForFm27Role(player, activeRoleItem, {
            customRoleWeights: previewOverride,
          }) ?? 0;
        const baselineFit = scorePlayerForFm27Role(player, activeRoleItem) ?? 0;
        return {
          player,
          fitPct: customFit,
          baselineFitPct: baselineFit,
          delta: customFit - baselineFit,
        };
      })
      .sort((a, b) => b.fitPct - a.fitPct || b.delta - a.delta)
      .slice(0, 3);
  }, [
    isOpen,
    players,
    activeRoleItem,
    activeRoleWeights,
    activeRoleKey,
    draftWeights,
    activeRoleName,
  ]);

  const handleSliderChange = (key: PlayerAttributeKey, rawValue: number) => {
    const next = clampRoleAttributeWeight(rawValue);
    setDraftWeights((prev) => ({
      ...prev,
      [key]: next,
    }));
  };

  const handleConfirmResetRole = () => {
    pendingDiscardActionRef.current = null;
    cancelDiscardConfirm({ restoreFocus: false, silent: true });
    setDraftWeights({ ...defaultWeights });
    onResetRoleWeights(selectedPhase, activeRoleName);
    resetRoleConfirm.complete(`Reset ${activeRoleName} weights to default 3:1.`);
    focusHandoff.requestFocus('save-role-weights');
  };

  const handleSave = () => {
    pendingDiscardActionRef.current = null;
    cancelDiscardConfirm({ restoreFocus: false, silent: true });
    cancelResetAllConfirm({ restoreFocus: false, silent: true });
    cancelResetRoleConfirm({ restoreFocus: false, silent: true });
    cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
    if (modifiedKeys.size === 0) {
      onResetRoleWeights(selectedPhase, activeRoleName);
    } else {
      const pruned: RoleAttributeWeightMap = {};
      for (const key of Object.keys(FM27_ATTRIBUTE_LABELS) as PlayerAttributeKey[]) {
        const val = draftWeights[key] ?? 0;
        if (val > 0 || (defaultWeights[key] ?? 0) > 0) {
          pruned[key] = clampRoleAttributeWeight(val);
        }
      }
      onSaveRoleWeights(selectedPhase, activeRoleName, pruned);
    }
    onClose();
  };

  const handleRequestClose = () => {
    if (hasUnsavedChanges) {
      cancelResetAllConfirm({ restoreFocus: false, silent: true });
      cancelResetRoleConfirm({ restoreFocus: false, silent: true });
      cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
      pendingDiscardActionRef.current = { type: 'close' };
      discardConfirm.arm('close');
      return;
    }
    cancelResetAllConfirm({ restoreFocus: false, silent: true });
    cancelResetRoleConfirm({ restoreFocus: false, silent: true });
    cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
    onClose();
  };

  const handleRequestPhaseChange = (nextPhase: RoleWeightPhaseKey) => {
    if (nextPhase === selectedPhase) return;
    if (hasUnsavedChanges) {
      cancelResetAllConfirm({ restoreFocus: false, silent: true });
      cancelResetRoleConfirm({ restoreFocus: false, silent: true });
      cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
      pendingDiscardActionRef.current = { type: 'phase', phase: nextPhase };
      discardConfirm.arm('phase');
      return;
    }
    cancelResetAllConfirm({ restoreFocus: false, silent: true });
    cancelResetRoleConfirm({ restoreFocus: false, silent: true });
    cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
    setSelectedPhase(nextPhase);
  };

  const handleRequestProfileChange = (nextProfileId: string) => {
    if (nextProfileId === activeProfileId) return;
    if (hasUnsavedChanges) {
      cancelResetAllConfirm({ restoreFocus: false, silent: true });
      cancelResetRoleConfirm({ restoreFocus: false, silent: true });
      cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
      pendingDiscardActionRef.current = { type: 'profile', profileId: nextProfileId };
      discardConfirm.arm('profile');
      return;
    }
    cancelResetAllConfirm({ restoreFocus: false, silent: true });
    cancelResetRoleConfirm({ restoreFocus: false, silent: true });
    cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
    onSelectProfile(nextProfileId);
  };

  const handleConfirmDiscard = () => {
    const action = pendingDiscardActionRef.current;
    pendingDiscardActionRef.current = null;
    discardConfirm.complete('Unsaved role weight changes discarded.');
    setDraftWeights({
      ...defaultWeights,
      ...(persistedWeights ?? {}),
    });
    if (!action) return;
    if (action.type === 'close') {
      onClose();
    } else if (action.type === 'phase') {
      setSelectedPhase(action.phase);
    } else if (action.type === 'profile') {
      onSelectProfile(action.profileId);
    }
  };

  const handleKeepEditing = () => {
    pendingDiscardActionRef.current = null;
    discardConfirm.cancel();
  };

  const handleConfirmResetAll = () => {
    pendingDiscardActionRef.current = null;
    cancelDiscardConfirm({ restoreFocus: false, silent: true });
    onResetAllWeights();
    setDraftWeights({ ...defaultWeights });
    resetAllConfirm.complete(`Reset all weights in ${resetScopeLabel} to default 3:1.`);
  };

  const handleConfirmDeleteProfile = () => {
    if (!activeProfile) return;
    const deletedName = activeProfile.name;
    pendingDiscardActionRef.current = null;
    cancelDiscardConfirm({ restoreFocus: false, silent: true });
    onDeleteProfile(activeProfile.id);
    deleteProfileConfirm.complete(`Deleted profile "${deletedName}".`);
  };

  const handleCreateProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProfileName.trim();
    if (!trimmed) return;
    onCreateProfile(trimmed);
    setNewProfileName('');
    setShowNewProfileForm(false);
  };

  const handleExportJson = () => {
    const exportTarget: RoleWeightProfile = activeProfile ?? {
      id: DEFAULT_ROLE_WEIGHT_PROFILE_ID,
      name: 'FM27 Default 3:1',
      updatedAt: new Date().toISOString(),
      roles: {},
    };
    let url: string | null = null;
    try {
      const json = exportRoleWeightProfileJson(exportTarget);
      const blob = new Blob([json], { type: 'application/json' });
      url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const safeName = exportTarget.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      link.download = `fm27-role-weights-${safeName || 'profile'}.json`;
      link.click();
      captureEvent('role_weight_profile_exported', {
        is_default: !activeProfile,
        role_count: Object.keys(exportTarget.roles).length,
      });
    } catch (error) {
      setImportStatus({
        tone: 'critical',
        message: 'Could not export the role weight profile. Please try again.',
      });
      reportWorkflowFailure({
        scope: 'role_weight_profiles.export',
        stage: 'download_json',
        error,
        event: {
          name: 'role_weight_profile_export_failed',
          properties: {},
        },
      });
    } finally {
      if (url) {
        URL.revokeObjectURL(url);
      }
    }
  };

  const applyImportResult = (res: RoleWeightImportResult, clearText: boolean) => {
    if (res.ok) {
      setImportStatus({
        tone: 'positive',
        message: `Imported profile "${res.profile.name}".`,
      });
      if (clearText) setImportJsonText('');
      setShowImportPanel(false);
    } else {
      setImportStatus({
        tone: 'critical',
        message: res.error,
      });
    }
  };

  const handleImportSubmit = () => {
    applyImportResult(onImportProfileJson(importJsonText, 'paste'), true);
  };

  const handleImportFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      applyImportResult(onImportProfileJson(text, 'file'), false);
    };
    reader.onerror = () => {
      setImportStatus({
        tone: 'critical',
        message: 'Could not read the selected role weight profile file.',
      });
      reportWorkflowFailure({
        scope: 'role_weight_profiles.import',
        stage: 'read_file',
        error: reader.error ?? new Error('Failed to read role weight profile file'),
        event: {
          name: 'role_weight_profile_import_failed',
          properties: { source: 'file', reason: 'file_read_error' },
        },
      });
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  if (!isOpen) return null;

  const activeCategoryKeys = CATEGORY_ATTRIBUTE_KEYS[activeCategory];

  return (
    <MobileSheetFrame
      isOpen={isOpen}
      onClose={handleRequestClose}
      ariaLabel={`Role weight editor for ${activeRoleName}`}
      closeAriaLabel="Close role weight editor"
      maxWidthClass="sm:max-w-2xl lg:max-w-4xl"
      hideMobileDoneFooter
      bodyClassName="p-4 space-y-3"
      header={
        <div className="min-w-0">
          <div className="type-label text-emerald-400 flex items-center gap-1.5">
            <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>Role Weight Editor · {slotLabel}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <SectionHeading level={2} scale="section" className="text-white truncate">
              {activeRoleName}
            </SectionHeading>
            <StatusBadge tone={selectedPhase === 'in' ? 'positive' : 'info'}>
              {selectedPhase === 'in' ? 'In Possession' : 'Out of Possession'}
            </StatusBadge>
            {modifiedKeys.size > 0 && (
              <StatusBadge tone="warning">{modifiedKeys.size} Modified</StatusBadge>
            )}
          </div>
        </div>
      }
      subHeader={
        <div className="border-b border-slate-800 bg-slate-900/95 px-4 py-2 short-viewport:py-1">
          <div
            data-testid="role-weight-live-preview"
            className="rounded-xl border border-emerald-500/30 bg-slate-800 px-3 py-2 short-viewport:py-1 space-y-1.5 short-viewport:space-y-1"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="type-label text-emerald-400 flex items-center gap-1.5">
                <Sparkles aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span>Live Impact Preview (Top 3 Squad Fits)</span>
              </div>
              <span className="type-meta text-slate-400">vs Default 3:1</span>
            </div>

            {topSquadFits.length === 0 ? (
              <p className="text-xs text-slate-400">No squad players loaded for preview.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {topSquadFits.map((item, idx) => {
                  const deltaLabel =
                    item.delta > 0 ? `+${item.delta}%` : item.delta < 0 ? `${item.delta}%` : '0%';
                  const deltaTone =
                    item.delta > 0
                      ? 'text-emerald-300'
                      : item.delta < 0
                        ? 'text-rose-300'
                        : 'text-slate-400';
                  return (
                    <div
                      key={item.player.id}
                      className="rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1 flex flex-col justify-between gap-0.5"
                    >
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <span className="text-xs font-semibold text-white truncate">
                          {idx + 1}. {item.player.name}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                        <span className="text-sm font-bold text-emerald-300">{item.fitPct}%</span>
                        <span className={`type-meta font-semibold ${deltaTone}`}>{deltaLabel}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {discardConfirm.armed && (
            <div
              data-testid="role-weight-discard-confirm"
              className="mt-2 rounded-xl border border-amber-500/45 bg-amber-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="text-xs font-medium text-amber-200 min-w-0">
                Unsaved weight changes for {activeRoleName}. Discard edits?
              </span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <ActionButton
                  ref={discardConfirm.confirmRef}
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={handleConfirmDiscard}
                  className="min-h-[44px] desktop-shell:min-h-[36px]"
                >
                  Discard Changes
                </ActionButton>
                <button
                  type="button"
                  onClick={handleKeepEditing}
                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  Keep Editing
                </button>
              </div>
            </div>
          )}

          <div {...discardConfirm.statusRegionProps} className="sr-only">
            {liveStatusMessageRef.current}
          </div>
        </div>
      }
      footer={
        <div className="space-y-2">
          {resetAllConfirm.armed && (
            <div
              data-testid="role-weight-reset-all-confirm"
              className="rounded-xl border border-rose-500/45 bg-rose-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="text-xs font-medium text-rose-200 min-w-0">
                Reset all custom role weights in {resetScopeLabel} to default 3:1?
              </span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <ActionButton
                  ref={resetAllConfirm.confirmRef}
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={handleConfirmResetAll}
                  className="min-h-[44px] desktop-shell:min-h-[36px]"
                >
                  Confirm Reset All
                </ActionButton>
                <button
                  type="button"
                  onClick={() => resetAllConfirm.cancel()}
                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {resetRoleConfirm.armed && (
            <div
              data-testid="role-weight-reset-role-confirm"
              className="rounded-xl border border-rose-500/45 bg-rose-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="text-xs font-medium text-rose-200 min-w-0">
                Reset {activeRoleName} weights to default 3:1?
              </span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <ActionButton
                  ref={resetRoleConfirm.confirmRef}
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={handleConfirmResetRole}
                  className="min-h-[44px] desktop-shell:min-h-[36px]"
                >
                  Confirm Reset Role
                </ActionButton>
                <button
                  type="button"
                  onClick={() => resetRoleConfirm.cancel()}
                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              ref={resetAllConfirm.triggerRef}
              type="button"
              onClick={() => {
                cancelDiscardConfirm({ restoreFocus: false, silent: true });
                cancelResetRoleConfirm({ restoreFocus: false, silent: true });
                cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
                resetAllConfirm.arm();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 min-h-[44px] desktop-shell:min-h-[36px] text-xs font-semibold text-slate-200 transition cursor-pointer"
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>Reset All</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                ref={resetRoleConfirm.triggerRef}
                type="button"
                onClick={() => {
                  cancelDiscardConfirm({ restoreFocus: false, silent: true });
                  cancelResetAllConfirm({ restoreFocus: false, silent: true });
                  cancelDeleteProfileConfirm({ restoreFocus: false, silent: true });
                  resetRoleConfirm.arm();
                }}
                disabled={modifiedKeys.size === 0 && !persistedWeights}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed px-3 min-h-[44px] desktop-shell:min-h-[36px] text-xs font-semibold text-slate-200 transition cursor-pointer"
              >
                <span>Reset Role</span>
              </button>
              <PrimaryButton
                ref={focusHandoff.registerTarget('save-role-weights')}
                type="button"
                variant="primary"
                onClick={handleSave}
                data-testid="save-role-weights-btn"
              >
                <span>{hasUnsavedChanges ? 'Save Role Weights' : 'Done'}</span>
              </PrimaryButton>
            </div>
          </div>
        </div>
      }
    >
      {/* Phase Switcher (IP / OOP) + Profile Management Bar */}
      <div
        data-testid="role-weight-controls-row"
        className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch"
      >
        {/* Phase Switcher (IP / OOP) */}
        <div className="lg:col-span-5 flex flex-col justify-center gap-2 rounded-xl border border-slate-700/80 bg-slate-800 p-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <ToggleButton
              pressed={selectedPhase === 'in'}
              onClick={() => handleRequestPhaseChange('in')}
              className={`min-h-[44px] desktop-shell:min-h-[36px] max-w-full px-3 lg:px-2 py-1 rounded-lg border text-xs font-semibold text-left break-words transition cursor-pointer ${
                selectedPhase === 'in'
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
              }`}
            >
              IP: {ipRoleName}
            </ToggleButton>
            <ToggleButton
              pressed={selectedPhase === 'out'}
              onClick={() => handleRequestPhaseChange('out')}
              className={`min-h-[44px] desktop-shell:min-h-[36px] max-w-full px-3 lg:px-2 py-1 rounded-lg border text-xs font-semibold text-left break-words transition cursor-pointer ${
                selectedPhase === 'out'
                  ? 'bg-sky-500/20 border-sky-500/50 text-sky-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
              }`}
            >
              OOP: {oopRoleName}
            </ToggleButton>
          </div>
          <span className="type-meta text-slate-400">
            Visible 1-20 attributes only · Default 3:1
          </span>
        </div>

        {/* Profile Management Bar */}
        <div className="lg:col-span-7 flex flex-col justify-center gap-2 rounded-xl border border-slate-700/80 bg-slate-800 p-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="role-weight-profile-select"
              className="type-label text-slate-300 shrink-0"
            >
              Profile
            </label>
            <select
              id="role-weight-profile-select"
              value={activeProfileId}
              title={
                activeProfile
                  ? `${activeProfile.name} (${Object.keys(activeProfile.roles).length} ${Object.keys(activeProfile.roles).length === 1 ? 'role' : 'roles'})`
                  : 'FM27 Default (3:1)'
              }
              onChange={(e) => handleRequestProfileChange(e.target.value)}
              className="flex-1 min-w-40 rounded-lg border border-slate-700 bg-slate-900 px-3 lg:px-2 min-h-[44px] desktop-shell:min-h-[36px] text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
            >
              <option value={DEFAULT_ROLE_WEIGHT_PROFILE_ID}>FM27 Default (3:1)</option>
              {profiles.map((profile) => {
                const roleCount = Object.keys(profile.roles).length;
                return (
                  <option key={profile.id} value={profile.id}>
                    {profile.name} ({roleCount} {roleCount === 1 ? 'role' : 'roles'})
                  </option>
                );
              })}
            </select>

            <DisclosureButton
              expanded={showNewProfileForm}
              controlsId={newProfileFormId}
              onClick={() => setShowNewProfileForm((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 lg:px-2 min-h-[44px] desktop-shell:min-h-[36px] text-xs font-semibold text-slate-200 shrink-0 transition cursor-pointer"
            >
              <Plus aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>New</span>
            </DisclosureButton>

            {activeProfile && (
              <button
                ref={deleteProfileConfirm.triggerRef}
                type="button"
                onClick={() => {
                  cancelDiscardConfirm({ restoreFocus: false, silent: true });
                  cancelResetAllConfirm({ restoreFocus: false, silent: true });
                  cancelResetRoleConfirm({ restoreFocus: false, silent: true });
                  deleteProfileConfirm.arm(activeProfile.id);
                }}
                aria-label={`Delete profile ${activeProfile.name}`}
                className="inline-flex items-center justify-center min-w-[44px] desktop-shell:min-w-[36px] shrink-0 rounded-lg border border-rose-500/40 bg-rose-950/30 hover:bg-rose-900/40 px-2 min-h-[44px] desktop-shell:min-h-[36px] text-xs font-semibold text-rose-300 transition cursor-pointer"
              >
                <Trash2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <DisclosureButton
              expanded={showImportPanel}
              controlsId={importPanelId}
              onClick={() => setShowImportPanel((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 lg:px-2 min-h-[44px] desktop-shell:min-h-[36px] text-xs font-semibold text-slate-200 transition cursor-pointer"
            >
              <Upload aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>Import JSON</span>
            </DisclosureButton>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 lg:px-2 min-h-[44px] desktop-shell:min-h-[36px] text-xs font-semibold text-slate-200 transition cursor-pointer"
            >
              <Download aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span>Export JSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFileChange}
              className="hidden"
              aria-label="Upload role weight profile JSON file"
            />
          </div>

          {activeProfile && deleteProfileConfirm.isArmed(activeProfile.id) && (
            <div
              data-testid="role-weight-delete-profile-confirm"
              className="rounded-xl border border-rose-500/45 bg-rose-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="text-xs font-medium text-rose-200 min-w-0">
                Delete profile &ldquo;{activeProfile.name}&rdquo;?
              </span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <ActionButton
                  ref={deleteProfileConfirm.confirmRef}
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={handleConfirmDeleteProfile}
                  className="min-h-[44px] desktop-shell:min-h-[36px]"
                >
                  Confirm Delete
                </ActionButton>
                <button
                  type="button"
                  onClick={() => deleteProfileConfirm.cancel()}
                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {showNewProfileForm && (
            <form
              id={newProfileFormId}
              onSubmit={handleCreateProfileSubmit}
              className="flex flex-wrap items-center gap-2 pt-1"
            >
              <input
                type="text"
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
                placeholder="e.g. High-Press Meta"
                maxLength={60}
                aria-label="New profile name"
                className="flex-1 min-w-0 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 min-h-[44px] desktop-shell:min-h-[36px] text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
              <button
                type="submit"
                disabled={!newProfileName.trim()}
                className="shrink-0 inline-flex items-center justify-center min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-emerald-500/45 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-semibold text-emerald-300 hover:text-emerald-200 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                Create
              </button>
            </form>
          )}

          {showImportPanel && (
            <div
              id={importPanelId}
              className="space-y-2 rounded-lg border border-slate-700 bg-slate-900 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="type-meta text-slate-300">
                  Paste exported JSON or choose a .json file
                </span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center shrink-0 min-h-[44px] desktop-shell:min-h-[36px] px-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-semibold text-emerald-300 hover:text-emerald-200 transition cursor-pointer"
                >
                  Choose File
                </button>
              </div>
              <textarea
                value={importJsonText}
                onChange={(e) => setImportJsonText(e.target.value)}
                rows={3}
                placeholder='{"schema":"fm27_role_weight_profile_v1", ...}'
                aria-label="Paste role weight profile JSON"
                aria-invalid={isImportError ? 'true' : undefined}
                aria-describedby={isImportError ? importErrorId : undefined}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleImportSubmit}
                  disabled={!importJsonText.trim()}
                  className="inline-flex items-center justify-center min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-emerald-500/45 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-semibold text-emerald-300 hover:text-emerald-200 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  Apply Import
                </button>
              </div>
            </div>
          )}

          <StatusBanner
            id={importErrorId}
            severity="error"
            persistent
            message={isImportError ? importStatus?.message : null}
            className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200"
          />
          <StatusBanner
            severity="status"
            persistent
            message={importStatus?.tone === 'positive' ? importStatus.message : null}
            className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200"
          />
        </div>
      </div>

      {/* Category Tabs (Physical / Mental / Technical / Goalkeeping) */}
      <div className="space-y-3">
        <div
          {...categoryTablist.getTablistProps()}
          className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-xl border border-slate-700/80 bg-slate-800 p-2"
        >
          {WEIGHT_CATEGORY_TABS.map((tab, index) => {
            const isActive = activeCategory === tab.id;
            const modCount = categoryModifiedCounts[tab.id];
            return (
              <button
                key={tab.id}
                {...categoryTablist.getTabProps(tab.id, index)}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 min-h-[44px] desktop-shell:min-h-[34px] text-xs font-semibold transition cursor-pointer ${
                  isActive
                    ? 'bg-emerald-500/20 border border-emerald-500/50 text-emerald-200'
                    : 'border border-transparent text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                {modCount > 0 && <StatusBadge tone="warning">{modCount}</StatusBadge>}
              </button>
            );
          })}
        </div>

        {/* Sliders Panel */}
        <div
          {...categoryTablist.getPanelProps(activeCategory)}
          className="grid grid-cols-1 lg:grid-cols-2 gap-2 rounded-xl border border-slate-700/80 bg-slate-800 p-3"
        >
          {activeCategoryKeys.map((attrKey) => {
            const label = FM27_ATTRIBUTE_LABELS[attrKey];
            const defVal = defaultWeights[attrKey] ?? 0;
            const curVal = draftWeights[attrKey] ?? 0;
            const isModified = Math.abs(curVal - defVal) > 1e-6;
            const tierLabel = defVal >= 3 ? 'Key' : defVal >= 1 ? 'Pref' : 'Extra';
            const sliderId = `role-weight-slider-${attrKey}`;

            return (
              <div
                key={attrKey}
                className={`rounded-lg border px-3 py-2 transition ${
                  isModified
                    ? 'border-amber-400/50 bg-slate-900'
                    : 'border-slate-700/60 bg-slate-900'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-1.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    {isModified && (
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full bg-amber-400 shrink-0"
                      />
                    )}
                    <label
                      htmlFor={sliderId}
                      className="text-xs font-semibold text-slate-100 break-words leading-snug cursor-pointer"
                    >
                      {label}
                    </label>
                    <StatusBadge
                      tone={
                        tierLabel === 'Key' ? 'positive' : tierLabel === 'Pref' ? 'info' : 'neutral'
                      }
                      className="font-mono font-normal"
                    >
                      {tierLabel} ({defVal.toFixed(1)})
                    </StatusBadge>
                  </div>

                  <span
                    className={`font-mono text-xs font-bold tabular-nums shrink-0 ml-auto ${
                      isModified
                        ? 'text-amber-300'
                        : curVal > 0
                          ? 'text-emerald-300'
                          : 'text-slate-500'
                    }`}
                  >
                    {curVal.toFixed(1)}x
                  </span>
                </div>

                <input
                  id={sliderId}
                  type="range"
                  min={ROLE_WEIGHT_MIN}
                  max={ROLE_WEIGHT_MAX}
                  step={ROLE_WEIGHT_STEP}
                  value={curVal}
                  aria-label={`${label} weight for ${activeRoleName}`}
                  onChange={(e) => handleSliderChange(attrKey, Number(e.target.value))}
                  className="role-weight-slider w-full min-h-[44px] desktop-shell:min-h-[36px] bg-transparent accent-emerald-400 cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                />
              </div>
            );
          })}
        </div>
      </div>
    </MobileSheetFrame>
  );
};
