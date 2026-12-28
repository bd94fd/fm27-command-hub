/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { PrimaryButton } from './ui/PrimaryButton';
import type { SemanticTone } from '../design/statusTokens';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Users,
} from 'lucide-react';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ClubFinancialInput } from '../utils/transferAudit';
import {
  buildMentoringOptimizationPlan,
  evaluateGroupHealth,
  formatMentoringPlanChecklist,
  isEligibleMentee,
  isEligibleMentor,
  scoreVisiblePersonality,
  toMemberSlot,
  type DecodedMentoringGroup,
  type ExistingGroupAuditStatus,
  type MentoringLifecycleAlertKind,
  type MentoringMemberSlot,
  type RecommendedMentoringGroup,
} from '../utils/mentoringOptimizer';
import { buildSquadInfluenceMapData } from '../utils/mentoringMapAndMarket';
import { MentoringInfluenceMap } from './MentoringInfluenceMap';
import { MentoringMarketFinder } from './MentoringMarketFinder';
import { CaptaincyAuditPanel } from './CaptaincyAuditPanel';
import { buildCaptaincyAudit } from '../utils/captaincyAudit';
import { DisclosureButton } from './DisclosureButton';
import { formatStarRating, MISSING_VALUE } from '../utils/formatting';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { emitFeedback, emitStorageQuotaWarning, feedback } from '../utils/feedbackBus';
import { captureEvent, reportStorageWriteFailure } from '../utils/telemetry';
import { useInlineConfirm } from '../hooks/useInlineConfirm';
import { resolveNeighborFocusKeys, useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import {
  clearClubMentoringPlan,
  MENTORING_PLAN_MAX_GROUPS,
  MENTORING_PLAN_STORAGE_KEY,
  normalizeMentoringClubKey,
  readClubMentoringPlan,
  readClubObservedMentoringGroups,
  subscribeMentoringPlanUpdates,
  writeClubMentoringPlan,
  writeClubObservedMentoringGroups,
  type ClubMentoringPlan,
  type ObservedMentoringGroupSnapshot,
  type SavedMentoringGroup,
} from '../services/mentoringPlan';
import { subscribeCrossTabStore } from '../services/crossTabSync';

export interface MentoringOptimizerCardProps {
  players: PlayerRecord[];
  existingGroups?: DecodedMentoringGroup[];
  recruitmentTargets?: RecruitmentTarget[];
  finances?: ClubFinancialInput | null;
  trackedTargets?: RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => void;
  clubName?: string;
  saveDate?: string;
  snapshotResetNonce?: number;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onAskAnalyst?: (prompt: string) => void;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
}

interface EditableMentoringGroup {
  id: string;
  label: string;
  mentorIds: string[];
  menteeIds: string[];
  applied: boolean;
  alreadySetUp?: boolean;
  rationale?: string;
}

function formatMemberLabel(m: MentoringMemberSlot): string {
  return m.role === 'mentor'
    ? `${m.name} · ${m.personality} (Det ${m.determination ?? MISSING_VALUE})`
    : `${m.name} (${m.age}y · ${formatStarRating(m.potential)} pot · Det ${m.determination ?? MISSING_VALUE})`;
}

function recommendedToEditable(
  groups: readonly RecommendedMentoringGroup[],
): EditableMentoringGroup[] {
  return groups.map((g) => ({
    id: `group-${g.groupIndex}`,
    label: g.unitLabel,
    mentorIds: g.mentors.map((m) => m.playerId),
    menteeIds: g.mentees.map((m) => m.playerId),
    applied: g.alreadySetUp,
    alreadySetUp: g.alreadySetUp,
    rationale: g.rationale,
  }));
}

function savedToEditable(
  saved: ClubMentoringPlan,
  validPlayerIds: ReadonlySet<string>,
): EditableMentoringGroup[] {
  return saved.groups.map((g) => ({
    id: g.id,
    label: g.label,
    mentorIds: g.mentorIds.filter((id) => validPlayerIds.has(id)),
    menteeIds: g.menteeIds.filter((id) => validPlayerIds.has(id)),
    applied: g.applied,
  }));
}

function editableToSavedGroups(groups: readonly EditableMentoringGroup[]): SavedMentoringGroup[] {
  return groups.map((g, idx) => ({
    id: g.id,
    label: g.label.trim().slice(0, 80) || `Group ${idx + 1}`,
    mentorIds: g.mentorIds,
    menteeIds: g.menteeIds,
    applied: g.applied,
  }));
}

function inferPlayerMentoringRole(player: PlayerRecord): 'mentor' | 'mentee' {
  if (isEligibleMentor(player)) {
    return 'mentor';
  }
  return player.age >= 24 ? 'mentor' : 'mentee';
}

const EXISTING_GROUP_AUDIT_BADGES: Record<
  ExistingGroupAuditStatus,
  { label: string; tone: SemanticTone }
> = {
  healthy: {
    label: 'Already Set Up',
    tone: 'positive',
  },
  bad_influence: {
    label: 'Remove Bad Influence',
    tone: 'critical',
  },
  incompatible_unit: {
    label: 'GK/Outfield Mix',
    tone: 'critical',
  },
  undersized: {
    label: 'Undersized (<3)',
    tone: 'critical',
  },
  needs_mentee: {
    label: 'No Prospect Assigned',
    tone: 'critical',
  },
  weak_mentor: {
    label: 'Needs Stronger Mentor',
    tone: 'warning',
  },
  det_slip_risk: {
    label: 'Det Slip Risk',
    tone: 'warning',
  },
};

const EMPTY_EXISTING_GROUPS: DecodedMentoringGroup[] = [];
const EMPTY_RECRUITMENT_TARGETS: RecruitmentTarget[] = [];

const LIFECYCLE_ALERT_LABELS: Record<MentoringLifecycleAlertKind, string> = {
  mentor_succession: 'Mentor Succession',
  low_minutes: 'Low Minutes',
  dropped_from_group: 'Dropped From Group',
};

function serializeObservedGroups(groups: readonly DecodedMentoringGroup[]): string {
  return JSON.stringify(
    groups.map((g) => [g.groupNumber, g.label || `Group ${g.groupNumber}`, g.members || []]),
  );
}

function getGroupDetRange(
  mentors: readonly MentoringMemberSlot[],
  mentees: readonly MentoringMemberSlot[],
): { min: number; max: number } | null {
  const values = [...mentors, ...mentees]
    .map((m) => m.determination)
    .filter((d): d is number => typeof d === 'number' && Number.isFinite(d));
  if (values.length === 0) return null;
  return { min: Math.min(...values), max: Math.max(...values) };
}

export const MentoringOptimizerCard: React.FC<MentoringOptimizerCardProps> = ({
  players,
  existingGroups = EMPTY_EXISTING_GROUPS,
  recruitmentTargets = EMPTY_RECRUITMENT_TARGETS,
  finances = null,
  trackedTargets = EMPTY_RECRUITMENT_TARGETS,
  onToggleTrackTarget,
  clubName,
  saveDate,
  snapshotResetNonce = 0,
  onSelectPlayer,
  onAskAnalyst,
  onOpenKnowledgeBase,
}) => {
  const clubKey = useMemo(() => normalizeMentoringClubKey(clubName), [clubName]);
  const { isDemoMode, sessionResetNonce, storage: sessionStorage } = useWorkspaceSession();
  const existingGroupsKey = useMemo(
    () => serializeObservedGroups(existingGroups),
    [existingGroups],
  );
  const [priorObservedGroups, setPriorObservedGroups] = useState<ObservedMentoringGroupSnapshot[]>(
    () => {
      const stored = readClubObservedMentoringGroups(sessionStorage, clubKey);
      if (stored.length > 0 && serializeObservedGroups(stored) !== existingGroupsKey) {
        return stored;
      }
      return [];
    },
  );

  const isSelfWritingPlanRef = useRef(false);
  const runSelfMentoringWrite = useCallback(<T,>(fn: () => T): T => {
    isSelfWritingPlanRef.current = true;
    try {
      return fn();
    } finally {
      isSelfWritingPlanRef.current = false;
    }
  }, []);

  useEffect(() => {
    const stored = readClubObservedMentoringGroups(sessionStorage, clubKey);
    const storedKey = serializeObservedGroups(stored);
    if (storedKey === existingGroupsKey) return;
    setPriorObservedGroups(stored.length > 0 ? stored : []);
    if (existingGroups.length > 0) {
      runSelfMentoringWrite(() =>
        writeClubObservedMentoringGroups(sessionStorage, clubKey, existingGroups),
      );
    }
  }, [
    clubKey,
    existingGroups,
    existingGroupsKey,
    runSelfMentoringWrite,
    snapshotResetNonce,
    sessionResetNonce,
    sessionStorage,
  ]);

  const plan = useMemo(
    () =>
      buildMentoringOptimizationPlan(players, existingGroups, {
        saveDate,
        previousActiveGroups: priorObservedGroups,
      }),
    [players, existingGroups, saveDate, priorObservedGroups],
  );
  const playerById = useMemo(() => {
    const map = new Map<string, PlayerRecord>();
    for (const p of players) map.set(p.id, p);
    return map;
  }, [players]);

  const isMobileViewport = useIsMobileViewport('md');
  const [expandedOnMobile, setExpandedOnMobile] = useState(false);
  const [explorerExpanded, setExplorerExpanded] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [showUnsavedExitPrompt, setShowUnsavedExitPrompt] = useState(false);
  const [hasSavedCustomPlan, setHasSavedCustomPlan] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [copiedRecently, setCopiedRecently] = useState(false);
  const [storeSyncNonce, setStoreSyncNonce] = useState(0);
  const activeClubKeyRef = useRef(clubKey);
  activeClubKeyRef.current = clubKey;
  const draftVersionRef = useRef(0);
  const renamedGroupIdsRef = useRef<Set<string>>(new Set());
  const resetToAutoConfirm = useInlineConfirm({
    armedMessage:
      'Confirm resetting mentoring plan to auto recommendations. Activate Confirm reset to proceed, or press Escape or Cancel.',
    cancelledMessage: 'Reset mentoring plan cancelled.',
    confirmedMessage: 'Mentoring plan reset to auto recommendations.',
    focusConfirmOnArm: false,
    restoreFocusOnCancel: true,
  });
  const cancelResetConfirm = resetToAutoConfirm.cancel;
  const loadPersistedGroups = () => {
    const saved = readClubMentoringPlan(sessionStorage, clubKey);
    const hasSaved = Boolean(saved && saved.groups.length > 0);
    return {
      hasSaved,
      groups:
        hasSaved && saved
          ? savedToEditable(saved, new Set(players.map((p) => p.id)))
          : recommendedToEditable(plan.recommendedGroups),
    };
  };
  const [draftGroups, setDraftGroups] = useState<EditableMentoringGroup[]>(
    () => loadPersistedGroups().groups,
  );

  useEffect(() => {
    const bump = () => setStoreSyncNonce((n) => n + 1);
    const unsubSameTab = subscribeMentoringPlanUpdates(() => {
      if (!isSelfWritingPlanRef.current) bump();
    }, sessionStorage);
    const unsubCrossTab = isDemoMode ? null : subscribeCrossTabStore('mentoringPlan', bump);
    return () => {
      unsubSameTab();
      unsubCrossTab?.();
    };
  }, [isDemoMode, sessionStorage]);

  useEffect(() => {
    setIsEditing(false);
    setShowUnsavedExitPrompt(false);
    renamedGroupIdsRef.current.clear();
    cancelResetConfirm({ restoreFocus: false, silent: true });
  }, [clubKey, snapshotResetNonce, isDemoMode, sessionResetNonce, cancelResetConfirm]);

  useEffect(() => {
    if (!hasSavedCustomPlan && !hasUnsavedChanges) {
      cancelResetConfirm({ restoreFocus: false, silent: true });
    }
  }, [hasSavedCustomPlan, hasUnsavedChanges, cancelResetConfirm]);

  useEffect(() => {
    const { hasSaved, groups } = loadPersistedGroups();
    setDraftGroups(groups);
    setHasSavedCustomPlan(hasSaved);
    setHasUnsavedChanges(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadPersistedGroups reads only the listed deps
  }, [
    clubKey,
    players,
    plan.recommendedGroups,
    snapshotResetNonce,
    storeSyncNonce,
    isDemoMode,
    sessionResetNonce,
    sessionStorage,
  ]);

  const focusHandoff = useInlineFocusHandoff();

  const resolvedGroups = useMemo(() => {
    const mapRole = (ids: readonly string[], role: 'mentor' | 'mentee') =>
      ids
        .map((id) => playerById.get(id))
        .filter((p): p is PlayerRecord => Boolean(p))
        .map((p) => toMemberSlot(p, role));
    return draftGroups.map((group) => {
      const mentors = mapRole(group.mentorIds, 'mentor');
      const mentees = mapRole(group.menteeIds, 'mentee');
      const health = evaluateGroupHealth({ mentors, mentees });
      return {
        ...group,
        mentors,
        mentees,
        health,
      };
    });
  }, [draftGroups, playerById]);

  const influenceMapData = useMemo(
    () =>
      buildSquadInfluenceMapData(
        players,
        draftGroups.map((group, idx) => ({
          id: group.id,
          label: group.label.trim() || `Group ${idx + 1}`,
          mentorIds: group.mentorIds,
          menteeIds: group.menteeIds,
        })),
      ),
    [players, draftGroups],
  );
  const captaincyAudit = useMemo(() => buildCaptaincyAudit(players, saveDate), [players, saveDate]);

  const unassignedEligiblePlayers = useMemo(() => {
    const assignedIds = new Set<string>();
    for (const group of draftGroups) {
      for (const id of group.mentorIds) assignedIds.add(id);
      for (const id of group.menteeIds) assignedIds.add(id);
    }
    const candidates: MentoringMemberSlot[] = [];
    for (const p of players) {
      if (p.onTrial) continue;
      if (p.squadUnit && p.squadUnit !== 'First Team') continue;
      if (assignedIds.has(p.id)) continue;
      const assessment = scoreVisiblePersonality(p.personality, p.attributes.determination);
      if (isEligibleMentor(p, assessment)) {
        candidates.push(toMemberSlot(p, 'mentor'));
      } else if (isEligibleMentee(p, assessment)) {
        candidates.push(toMemberSlot(p, 'mentee'));
      }
    }
    return candidates.sort((a, b) => {
      if (a.role !== b.role) return a.role === 'mentor' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [draftGroups, players]);

  const formatGroupOptionLabel = (label: string, index: number): string =>
    label.trim() || `Group ${index + 1}`;

  const reportMentoringStorageFailure = (
    quotaExceeded: boolean,
    stage: string,
    operation: 'put' | 'clear' | 'restore',
  ): void => {
    emitStorageQuotaWarning({
      storeKey: MENTORING_PLAN_STORAGE_KEY,
      featureLabel: 'Mentoring plan',
      quotaExceeded,
    });
    reportStorageWriteFailure('mentoring_plan', stage, operation);
  };

  const persistGroups = (nextGroups: EditableMentoringGroup[], showToast: boolean): boolean => {
    const result = runSelfMentoringWrite(() =>
      writeClubMentoringPlan(sessionStorage, clubKey, {
        groups: editableToSavedGroups(nextGroups),
        updatedAt: new Date().toISOString(),
      }),
    );
    if (!result.ok) {
      reportMentoringStorageFailure(result.quotaExceeded, 'save_plan', 'put');
      return false;
    }
    renamedGroupIdsRef.current.clear();
    captureEvent('mentoring_plan_saved', {
      group_count: nextGroups.length,
      applied_count: nextGroups.filter((group) => group.applied).length,
      cleared_to_auto: nextGroups.length === 0,
    });
    const cleared = nextGroups.length === 0;
    if (cleared) {
      setDraftGroups(recommendedToEditable(plan.recommendedGroups));
    }
    setHasSavedCustomPlan(!cleared);
    setHasUnsavedChanges(false);
    setShowUnsavedExitPrompt(false);
    draftVersionRef.current += 1;
    if (showToast) {
      emitFeedback({
        text: cleared
          ? 'Cleared custom mentoring plan and restored auto recommendations'
          : `Saved mentoring plan (${nextGroups.length} group${nextGroups.length === 1 ? '' : 's'})`,
        tone: 'success',
      });
    }
    return true;
  };

  const capturePlanEdit = (
    action:
      | 'player_reassigned'
      | 'member_role_toggled'
      | 'group_renamed'
      | 'group_deleted'
      | 'applied_toggled'
      | 'group_added'
      | 'enter_edit'
      | 'draft_discarded',
    groupCount = draftGroups.length,
  ) => {
    captureEvent('mentoring_plan_edited', { action, group_count: groupCount });
  };

  const handleReassignPlayer = (
    playerId: string,
    targetGroupId: string,
    sourceGroupId?: string,
  ) => {
    const player = playerById.get(playerId);
    if (!player) return;
    const sourceGroup = sourceGroupId
      ? resolvedGroups.find((group) => group.id === sourceGroupId)
      : undefined;
    const sourceSectionIds = sourceGroup
      ? sourceGroup.mentors.some((m) => m.playerId === playerId)
        ? sourceGroup.mentors.map((m) => m.playerId)
        : sourceGroup.mentees.map((m) => m.playerId)
      : [];
    const neighborReassignKeys = resolveNeighborFocusKeys(
      sourceSectionIds,
      playerId,
      'member-reassign:',
    );
    if (targetGroupId === 'unassigned') {
      focusHandoff.requestFocus([
        `unassigned-assign:${playerId}`,
        ...neighborReassignKeys,
        ...(sourceGroupId ? [`delete-group:${sourceGroupId}`] : []),
        'edit-toggle',
      ]);
    } else {
      focusHandoff.requestFocus([
        `member-reassign:${playerId}`,
        ...neighborReassignKeys,
        `delete-group:${targetGroupId}`,
        'edit-toggle',
      ]);
    }
    setDraftGroups((prev) => {
      let currentRole: 'mentor' | 'mentee' | null = null;
      for (const group of prev) {
        if (group.mentorIds.includes(playerId)) {
          currentRole = 'mentor';
          break;
        }
        if (group.menteeIds.includes(playerId)) {
          currentRole = 'mentee';
          break;
        }
      }
      const role = currentRole ?? inferPlayerMentoringRole(player);
      return prev.map((group) => {
        const mentorIds = group.mentorIds.filter((id) => id !== playerId);
        const menteeIds = group.menteeIds.filter((id) => id !== playerId);
        if (group.id !== targetGroupId) {
          return { ...group, mentorIds, menteeIds };
        }
        return role === 'mentor'
          ? { ...group, mentorIds: [...mentorIds, playerId], menteeIds }
          : { ...group, mentorIds, menteeIds: [...menteeIds, playerId] };
      });
    });
    draftVersionRef.current += 1;
    setHasUnsavedChanges(true);
    capturePlanEdit('player_reassigned');
  };

  const handleToggleMemberRole = (groupId: string, playerId: string) => {
    const group = resolvedGroups.find((item) => item.id === groupId);
    const sectionIds = group
      ? group.mentors.some((m) => m.playerId === playerId)
        ? group.mentors.map((m) => m.playerId)
        : group.mentees.map((m) => m.playerId)
      : [];
    const neighborRoleKeys = resolveNeighborFocusKeys(sectionIds, playerId, 'member-role:');
    focusHandoff.requestFocus([
      `member-role:${playerId}`,
      ...neighborRoleKeys,
      `delete-group:${groupId}`,
      'edit-toggle',
    ]);
    setDraftGroups((prev) =>
      prev.map((group) => {
        if (group.id !== groupId) return group;
        const isMentor = group.mentorIds.includes(playerId);
        const isMentee = group.menteeIds.includes(playerId);
        if (!isMentor && !isMentee) return group;
        if (isMentor) {
          return {
            ...group,
            mentorIds: group.mentorIds.filter((id) => id !== playerId),
            menteeIds: [...group.menteeIds, playerId],
          };
        }
        return {
          ...group,
          mentorIds: [...group.mentorIds, playerId],
          menteeIds: group.menteeIds.filter((id) => id !== playerId),
        };
      }),
    );
    draftVersionRef.current += 1;
    setHasUnsavedChanges(true);
    capturePlanEdit('member_role_toggled');
  };

  const handleRenameGroup = (groupId: string, nextLabel: string) => {
    const clamped = nextLabel.slice(0, 80);
    renamedGroupIdsRef.current.add(groupId);
    setDraftGroups((prev) =>
      prev.map((group) => (group.id === groupId ? { ...group, label: clamped } : group)),
    );
    draftVersionRef.current += 1;
    setHasUnsavedChanges(true);
  };

  const handleRenameGroupBlur = (groupId: string, fallbackIndex: number) => {
    setDraftGroups((prev) =>
      prev.map((group) => {
        if (group.id !== groupId) return group;
        return group.label.trim() ? group : { ...group, label: `Group ${fallbackIndex + 1}` };
      }),
    );
    if (renamedGroupIdsRef.current.delete(groupId)) {
      capturePlanEdit('group_renamed');
    }
  };

  const handleDeleteGroup = (groupId: string) => {
    const removedIndex = draftGroups.findIndex((group) => group.id === groupId);
    if (removedIndex === -1) return;
    const orderedGroupIds = resolvedGroups.map((group) => group.id);
    const neighborDeleteKeys = resolveNeighborFocusKeys(orderedGroupIds, groupId, 'delete-group:');
    focusHandoff.requestFocus([...neighborDeleteKeys, 'edit-toggle', 'add-group']);
    const removedGroup = draftGroups[removedIndex]!;
    const removedSnapshot: EditableMentoringGroup = {
      ...removedGroup,
      mentorIds: [...removedGroup.mentorIds],
      menteeIds: [...removedGroup.menteeIds],
    };
    const displayLabel = removedGroup.label.trim() || `Group ${removedIndex + 1}`;
    const wasUnsaved = hasUnsavedChanges;
    const targetClubKey = clubKey;
    const deleteVersion = ++draftVersionRef.current;

    renamedGroupIdsRef.current.delete(groupId);
    setDraftGroups((prev) => prev.filter((group) => group.id !== groupId));
    setHasUnsavedChanges(true);
    capturePlanEdit('group_deleted', Math.max(0, draftGroups.length - 1));

    feedback.undo(`Deleted mentoring group "${displayLabel}"`, () => {
      if (activeClubKeyRef.current !== targetClubKey) return;
      setDraftGroups((prev) => {
        if (prev.some((group) => group.id === removedSnapshot.id)) return prev;
        const next = [...prev];
        next.splice(Math.min(removedIndex, next.length), 0, removedSnapshot);
        return next;
      });
      if (draftVersionRef.current === deleteVersion) {
        setHasUnsavedChanges(wasUnsaved);
      } else {
        setHasUnsavedChanges(true);
      }
      draftVersionRef.current += 1;
    });
  };

  const handleToggleApplied = (groupId: string) => {
    const nextGroups = draftGroups.map((group) =>
      group.id === groupId ? { ...group, applied: !group.applied } : group,
    );
    setDraftGroups(nextGroups);
    capturePlanEdit('applied_toggled', nextGroups.length);
    if (isEditing || hasUnsavedChanges) {
      setHasUnsavedChanges(true);
      return;
    }
    persistGroups(nextGroups, false);
  };

  const handleAddGroup = () => {
    if (draftGroups.length >= MENTORING_PLAN_MAX_GROUPS) return;
    const nextCount = draftGroups.length + 1;
    setDraftGroups((prev) => {
      if (prev.length >= MENTORING_PLAN_MAX_GROUPS) return prev;
      const nextIndex = prev.length + 1;
      return [
        ...prev,
        {
          id: `group-custom-${Date.now().toString(36)}-${nextIndex}`,
          label: `Custom Group ${nextIndex}`,
          mentorIds: [],
          menteeIds: [],
          applied: false,
        },
      ];
    });
    draftVersionRef.current += 1;
    setHasUnsavedChanges(true);
    capturePlanEdit('group_added', nextCount);
  };

  const handleCreateFirstCustomGroup = () => {
    if (!isEditing) {
      capturePlanEdit('enter_edit');
    }
    setIsEditing(true);
    setExpandedOnMobile(true);
    handleAddGroup();
  };

  const handleSavePlan = () => {
    persistGroups(draftGroups, true);
  };

  const handleResetToAuto = () => {
    if (!resetToAutoConfirm.armed) {
      resetToAutoConfirm.arm();
      return;
    }

    const previousDraftGroups = draftGroups.map((group) => ({
      ...group,
      mentorIds: [...group.mentorIds],
      menteeIds: [...group.menteeIds],
    }));
    const previousSavedPlan = readClubMentoringPlan(sessionStorage, clubKey);
    const hadSavedCustomPlan = hasSavedCustomPlan;
    const hadUnsavedChanges = hasUnsavedChanges;
    const targetClubKey = clubKey;
    const targetStorage = sessionStorage;

    const result = runSelfMentoringWrite(() =>
      clearClubMentoringPlan(targetStorage, targetClubKey),
    );
    if (!result.ok && !result.unavailable) {
      reportMentoringStorageFailure(result.quotaExceeded, 'clear_plan', 'clear');
    } else {
      captureEvent('mentoring_plan_reset', {
        had_saved_plan: hadSavedCustomPlan,
        group_count: previousDraftGroups.length,
      });
    }
    renamedGroupIdsRef.current.clear();
    draftVersionRef.current += 1;
    setDraftGroups(recommendedToEditable(plan.recommendedGroups));
    setHasSavedCustomPlan(false);
    setHasUnsavedChanges(false);
    setShowUnsavedExitPrompt(false);
    resetToAutoConfirm.complete('Mentoring plan reset to auto recommendations.');

    feedback.undo('Mentoring plan reset to auto recommendations', () => {
      if (activeClubKeyRef.current !== targetClubKey) return;
      let restoredToStorage = false;
      if (previousSavedPlan && previousSavedPlan.groups.length > 0) {
        const restoreResult = runSelfMentoringWrite(() =>
          writeClubMentoringPlan(targetStorage, targetClubKey, previousSavedPlan),
        );
        if (!restoreResult.ok) {
          reportMentoringStorageFailure(restoreResult.quotaExceeded, 'restore_plan', 'restore');
        } else {
          restoredToStorage = true;
        }
      }
      draftVersionRef.current += 1;
      setDraftGroups(previousDraftGroups);
      if (previousSavedPlan && previousSavedPlan.groups.length > 0) {
        setHasSavedCustomPlan(restoredToStorage ? hadSavedCustomPlan : false);
        setHasUnsavedChanges(restoredToStorage ? hadUnsavedChanges : true);
      } else {
        setHasSavedCustomPlan(false);
        setHasUnsavedChanges(hadUnsavedChanges);
      }
    });
  };

  const handleToggleEditing = () => {
    if (!isEditing) {
      setIsEditing(true);
      setExpandedOnMobile(true);
      setShowUnsavedExitPrompt(false);
      capturePlanEdit('enter_edit');
      return;
    }
    if (hasUnsavedChanges) {
      setShowUnsavedExitPrompt(true);
      return;
    }
    setIsEditing(false);
    setShowUnsavedExitPrompt(false);
  };

  const handleSaveAndExit = () => {
    if (persistGroups(draftGroups, true)) {
      focusHandoff.requestFocus(['edit-toggle']);
      setIsEditing(false);
      setShowUnsavedExitPrompt(false);
    }
  };

  const handleDiscardAndExit = () => {
    focusHandoff.requestFocus(['edit-toggle']);
    renamedGroupIdsRef.current.clear();
    draftVersionRef.current += 1;
    const { hasSaved, groups: restoredGroups } = loadPersistedGroups();
    setDraftGroups(restoredGroups);
    setHasSavedCustomPlan(hasSaved);
    setHasUnsavedChanges(false);
    setIsEditing(false);
    setShowUnsavedExitPrompt(false);
    cancelResetConfirm({ restoreFocus: false, silent: true });
    capturePlanEdit('draft_discarded', restoredGroups.length);
  };

  const handleCopyPlan = async () => {
    const checklist = formatMentoringPlanChecklist(
      resolvedGroups.map((g, idx) => ({
        label: g.label.trim() || `Group ${idx + 1}`,
        mentors: g.mentors,
        mentees: g.mentees,
        applied: g.applied,
      })),
      clubName,
    );
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(checklist);
      } else {
        throw new Error('Clipboard API unavailable');
      }
      setCopiedRecently(true);
      captureEvent('mentoring_plan_copied', {
        succeeded: true,
        group_count: resolvedGroups.length,
      });
      emitFeedback({ text: 'Mentoring checklist copied to clipboard', tone: 'success' });
      window.setTimeout(() => setCopiedRecently(false), 2000);
    } catch {
      captureEvent('mentoring_plan_copied', {
        succeeded: false,
        group_count: resolvedGroups.length,
      });
      emitFeedback({
        text: 'Clipboard copy unavailable in this browser — review groups directly above',
        tone: 'error',
      });
    }
  };

  const hasDetails =
    plan.badInfluences.length > 0 ||
    plan.lifecycleAlerts.length > 0 ||
    plan.existingGroupAudits.length > 0 ||
    resolvedGroups.length > 0 ||
    plan.worthPromoting.length > 0 ||
    players.length > 0;

  return (
    <section
      aria-label="FM27 Mentoring Group Optimiser"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3"
    >
      <div {...resetToAutoConfirm.statusRegionProps} className="sr-only">
        {resetToAutoConfirm.statusMessage}
      </div>
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Users
              className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
              aria-hidden="true"
            />
            <SectionHeading level={2} scale="section" className="text-slate-900 dark:text-white">
              Mentoring Group Optimiser
            </SectionHeading>
            <StatusBadge tone="neutral" size="sm">
              Visible Personality &amp; Stars Only
            </StatusBadge>
            {hasSavedCustomPlan && (
              <StatusBadge tone="positive" size="sm">
                Custom Plan Saved
              </StatusBadge>
            )}
            {hasUnsavedChanges && (
              <StatusBadge tone="warning" size="sm">
                Unsaved changes
              </StatusBadge>
            )}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">{plan.headline}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full desktop-shell:shrink-0">
          {onOpenKnowledgeBase && (
            <button
              type="button"
              onClick={() => onOpenKnowledgeBase('mentoring personality')}
              aria-label="FM27 Why — Open FM27 Knowledge Base for Mentoring & Squad Dynamics"
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-400 dark:hover:border-slate-600 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <BookOpen
                className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <span>FM27 Why</span>
            </button>
          )}
          {hasDetails && onAskAnalyst && (
            <button
              type="button"
              onClick={() => {
                captureEvent('mentoring_plan_analyst_handoff', {
                  group_count: resolvedGroups.length,
                  has_custom_plan: hasSavedCustomPlan,
                });
                onAskAnalyst(
                  'Review our FM27 Mentoring Group Optimiser plan. Which mentoring groups should I set up first, which bad-influence seniors should I keep out, and which U18/U21 prospects are worth promoting to First Team training?',
                );
              }}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-800 dark:text-sky-300 hover:bg-sky-500/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Ask Analyst</span>
            </button>
          )}
          {((resolvedGroups.length > 0 && isEditing) ||
            hasUnsavedChanges ||
            (hasSavedCustomPlan && resolvedGroups.length === 0)) && (
            <PrimaryButton size="sm" onClick={handleSavePlan}>
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save my plan</span>
            </PrimaryButton>
          )}
          {(hasSavedCustomPlan || hasUnsavedChanges) && (
            <>
              <button
                ref={resetToAutoConfirm.triggerRef}
                type="button"
                onClick={handleResetToAuto}
                className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  resetToAutoConfirm.armed
                    ? 'border-rose-500/50 bg-rose-500/15 text-rose-800 dark:text-rose-200 hover:bg-rose-500/25 font-semibold'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{resetToAutoConfirm.armed ? 'Confirm reset' : 'Reset to auto'}</span>
              </button>
              {resetToAutoConfirm.armed && (
                <button
                  type="button"
                  onClick={() => resetToAutoConfirm.cancel({ restoreFocus: true })}
                  className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </>
          )}
          {resolvedGroups.length > 0 && (
            <button
              type="button"
              onClick={() => void handleCopyPlan()}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedRecently ? (
                <Check
                  className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{copiedRecently ? 'Copied' : 'Copy plan'}</span>
            </button>
          )}
          {players.length > 0 && (
            <button
              ref={focusHandoff.registerTarget('edit-toggle')}
              type="button"
              onClick={handleToggleEditing}
              className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                isEditing
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/25'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isEditing ? 'Done editing' : 'Edit groups'}</span>
            </button>
          )}
          {hasDetails && (
            <button
              type="button"
              onClick={() => setExpandedOnMobile((v) => !v)}
              aria-expanded={expandedOnMobile}
              className="md:hidden min-h-[44px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <span>{expandedOnMobile ? 'Hide' : 'Details'}</span>
              {expandedOnMobile ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>

      {isEditing && showUnsavedExitPrompt && hasUnsavedChanges && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <span className="font-medium">
            You have unsaved mentoring edits. Save your plan or discard changes before leaving edit
            mode.
          </span>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full desktop-shell:shrink-0">
            <PrimaryButton size="sm" onClick={handleSaveAndExit}>
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save &amp; exit</span>
            </PrimaryButton>
            <button
              type="button"
              onClick={handleDiscardAndExit}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200 hover:bg-rose-500/20 text-xs font-semibold inline-flex items-center cursor-pointer"
            >
              Discard changes
            </button>
            <button
              type="button"
              onClick={() => {
                focusHandoff.requestFocus(['edit-toggle']);
                setShowUnsavedExitPrompt(false);
              }}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center cursor-pointer"
            >
              Keep editing
            </button>
          </div>
        </div>
      )}

      {hasDetails && (!isMobileViewport || expandedOnMobile) && (
        <div className="space-y-4">
          {/* 0. Two-Column Influence vs Personality Map + Sign a Mentor Market Finder (R605) */}
          {players.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed overflow-hidden">
              <div
                className={`flex items-center justify-between gap-2 px-3 py-2 ${
                  explorerExpanded ? 'border-b border-slate-200 dark:border-slate-800' : ''
                }`}
              >
                <span className="type-label font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  Influence Map &amp; Mentor Market
                </span>
                <DisclosureButton
                  expanded={explorerExpanded}
                  controlsId="mentoring-explorer-panel"
                  onClick={() => setExplorerExpanded((prev) => !prev)}
                  aria-label={
                    explorerExpanded
                      ? 'Collapse influence map and mentor market explorer'
                      : 'Expand influence map and mentor market explorer'
                  }
                  className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-1 type-meta font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  {explorerExpanded ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Collapse</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Expand</span>
                    </>
                  )}
                </DisclosureButton>
              </div>
              {explorerExpanded && (
                <div
                  id="mentoring-explorer-panel"
                  className="grid grid-cols-1 xl:grid-cols-12 gap-4 p-3"
                >
                  <div className="xl:col-span-7 min-w-0 space-y-4">
                    <MentoringInfluenceMap data={influenceMapData} />
                    {captaincyAudit && (
                      <CaptaincyAuditPanel
                        report={captaincyAudit}
                        onAskAnalyst={onAskAnalyst}
                        onSelectPlayer={
                          onSelectPlayer
                            ? (playerId) => {
                                const match = players.find((p) => p.id === playerId);
                                if (match) onSelectPlayer(match);
                              }
                            : undefined
                        }
                      />
                    )}
                  </div>
                  <div className="xl:col-span-5 min-w-0 xl:border-l xl:border-slate-200 dark:xl:border-slate-800 xl:pl-4 pt-3 xl:pt-0 border-t xl:border-t-0 border-slate-200 dark:border-slate-800">
                    <MentoringMarketFinder
                      key={snapshotResetNonce}
                      players={players}
                      recruitmentTargets={recruitmentTargets}
                      existingGroups={existingGroups}
                      finances={finances}
                      saveDate={saveDate}
                      trackedTargets={trackedTargets}
                      onToggleTrackTarget={onToggleTrackTarget}
                      onAskAnalyst={onAskAnalyst}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 1. Bad Influences to Keep Out */}
          {plan.badInfluences.length > 0 && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 space-y-2">
              <div className="flex items-center gap-1.5 type-label font-bold uppercase tracking-wider text-rose-800 dark:text-rose-300">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Keep Out of Mentoring ({plan.badInfluences.length})</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {plan.badInfluences.map((b) => (
                  <div
                    key={b.playerId}
                    className="rounded-md border border-rose-500/30 surface-recessed p-3 space-y-1 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {b.name}{' '}
                        <span className="font-mono type-meta text-slate-600 dark:text-slate-400">
                          ({b.position}, {b.age}y)
                        </span>
                      </span>
                      <StatusBadge tone="critical" size="xs" className="tabular-nums">
                        {b.personality} · Det {b.determination ?? MISSING_VALUE}
                      </StatusBadge>
                    </div>
                    {b.inActiveGroup && (
                      <div className="type-meta font-semibold text-amber-800 dark:text-amber-300">
                        Currently in {b.inActiveGroup} — remove from group
                      </div>
                    )}
                    <p className="type-body text-slate-700 dark:text-slate-300">{b.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. Existing Group Audit */}
          {plan.existingGroupAudits.length > 0 && (
            <div className="space-y-1.5">
              <div className="type-label font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Current In-Game Groups ({plan.existingGroupAudits.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {plan.existingGroupAudits.map((g) => (
                  <div
                    key={g.groupNumber}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed p-3 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {g.label}
                      </span>
                      <StatusBadge tone={EXISTING_GROUP_AUDIT_BADGES[g.status].tone} size="xs">
                        {EXISTING_GROUP_AUDIT_BADGES[g.status].label}
                      </StatusBadge>
                    </div>
                    <div className="type-meta text-slate-600 dark:text-slate-400">
                      {g.members.join(', ')}
                    </div>
                    <p className="type-body text-slate-700 dark:text-slate-300">{g.note}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2b. Lifecycle Alerts (Visible FM27 Data Only) */}
          {plan.lifecycleAlerts.length > 0 && (
            <section
              aria-label="Lifecycle Alerts"
              className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3"
            >
              <div className="flex items-center gap-2 type-label font-bold uppercase tracking-wider text-amber-900 dark:text-amber-300">
                <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
                <span>Lifecycle Alerts ({plan.lifecycleAlerts.length})</span>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                {plan.lifecycleAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed p-3 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="type-meta font-medium text-slate-600 dark:text-slate-400">
                        {LIFECYCLE_ALERT_LABELS[alert.kind]}
                      </span>
                      <StatusBadge tone="warning" size="sm" className="tabular-nums">
                        {alert.tag}
                      </StatusBadge>
                    </div>
                    <div className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {alert.summary}
                    </div>
                    <p className="type-body text-slate-700 dark:text-slate-300">{alert.detail}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 3. Recommended / Editable First-Team Groups */}
          {players.length > 0 && resolvedGroups.length === 0 && !isEditing && (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed p-4 text-xs">
              <div className="space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  No auto-recommended mentoring groups
                </div>
                <p className="type-body text-slate-600 dark:text-slate-300">
                  Create a custom mentoring group to pair senior role models and prospects manually.
                </p>
              </div>
              <PrimaryButton size="sm" onClick={handleCreateFirstCustomGroup} className="shrink-0">
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Create custom group</span>
              </PrimaryButton>
            </div>
          )}

          {players.length > 0 && (resolvedGroups.length > 0 || isEditing) && (
            <div className="space-y-2">
              <div className="type-label font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                {hasSavedCustomPlan || hasUnsavedChanges
                  ? 'Custom First-Team Groups'
                  : 'Recommended First-Team Groups'}{' '}
                ({resolvedGroups.length})
              </div>
              {resolvedGroups.length === 0 ? (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed px-3 py-3 text-xs text-slate-600 dark:text-slate-300">
                  No mentoring groups in your draft plan. Click Add group below to create one, or
                  Reset to auto to restore recommendations.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {resolvedGroups.map((g, idx) => {
                    const detRange = getGroupDetRange(g.mentors, g.mentees);
                    const displayLabel = formatGroupOptionLabel(g.label, idx);
                    const sizeText = `(${g.health.totalPlayers} player${g.health.totalPlayers === 1 ? '' : 's'} · ${
                      g.health.isUndersized
                        ? 'Undersized (<3)'
                        : g.health.totalPlayers === 3
                          ? 'Trio valid'
                          : '3+ valid'
                    })`;
                    return (
                      <article
                        key={g.id}
                        className="flex flex-col justify-between rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed p-4 space-y-3 text-xs"
                      >
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                              {isEditing ? (
                                <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                                  <input
                                    type="text"
                                    value={g.label}
                                    maxLength={80}
                                    placeholder={`Group ${idx + 1}`}
                                    aria-label={`Group ${idx + 1} name`}
                                    onChange={(e) => handleRenameGroup(g.id, e.target.value)}
                                    onBlur={() => handleRenameGroupBlur(g.id, idx)}
                                    className="min-h-[44px] desktop-shell:min-h-[36px] min-w-[140px] flex-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100"
                                  />
                                  <span className="font-normal tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                                    {sizeText}
                                  </span>
                                </div>
                              ) : (
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  Group {idx + 1} · {displayLabel}{' '}
                                  <span className="font-normal tabular-nums text-slate-600 dark:text-slate-400">
                                    {sizeText}
                                  </span>
                                </span>
                              )}
                              {g.alreadySetUp && !hasSavedCustomPlan && !hasUnsavedChanges && (
                                <StatusBadge tone="positive" size="sm">
                                  Kept from Save
                                </StatusBadge>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full desktop-shell:shrink-0">
                              <label className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex cursor-pointer items-center gap-1.5 type-meta font-medium text-slate-700 dark:text-slate-300">
                                <input
                                  type="checkbox"
                                  checked={g.applied}
                                  onChange={() => handleToggleApplied(g.id)}
                                  className="h-4 w-4 rounded-md border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-800 text-emerald-600 focus:ring-emerald-500/40"
                                />
                                <span>Applied in FM27</span>
                              </label>
                              {isEditing && (
                                <button
                                  ref={focusHandoff.registerTarget(`delete-group:${g.id}`)}
                                  type="button"
                                  aria-label={`Delete group ${displayLabel}`}
                                  onClick={() => handleDeleteGroup(g.id)}
                                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-1 type-meta font-semibold text-rose-800 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Delete group</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {(
                            [
                              {
                                title: 'Role Models (Mentors)',
                                empty: 'No mentors assigned',
                                items: g.mentors,
                                badge: 'Senior',
                                toggleLabel: 'Set as Mentee',
                                labelCls: 'text-emerald-700 dark:text-emerald-400',
                                rowCls:
                                  'border-emerald-500/35 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200',
                                selectCls: 'border-emerald-500/40 dark:text-emerald-200',
                              },
                              {
                                title: 'Prospects (Mentees)',
                                empty: 'No prospects assigned',
                                items: g.mentees,
                                badge: 'Mentee',
                                toggleLabel: 'Set as Mentor',
                                labelCls: 'text-sky-700 dark:text-sky-400',
                                rowCls:
                                  'border-sky-500/35 bg-sky-500/10 text-sky-900 dark:text-sky-200',
                                selectCls: 'border-sky-500/40 dark:text-sky-200',
                              },
                            ] as const
                          ).map((sec) => (
                            <div key={sec.title} className="space-y-1.5">
                              <div className={`type-label uppercase font-semibold ${sec.labelCls}`}>
                                {sec.title}
                              </div>
                              {sec.items.length === 0 ? (
                                <div className="type-meta text-slate-500 dark:text-slate-400">
                                  {sec.empty}
                                </div>
                              ) : (
                                <div className="flex flex-col gap-1.5">
                                  {sec.items.map((m) => (
                                    <div
                                      key={m.playerId}
                                      className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-md border px-3 py-1.5 type-meta ${sec.rowCls}`}
                                    >
                                      <span className="truncate font-medium tabular-nums min-w-0">
                                        {formatMemberLabel(m)}
                                      </span>
                                      {isEditing ? (
                                        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full w-full sm:w-auto desktop-shell:shrink-0">
                                          <button
                                            ref={focusHandoff.registerTarget(
                                              `member-role:${m.playerId}`,
                                            )}
                                            type="button"
                                            aria-label={`${sec.toggleLabel}: ${m.name}`}
                                            onClick={() => handleToggleMemberRole(g.id, m.playerId)}
                                            className={`min-h-[44px] desktop-shell:min-h-[36px] min-w-0 max-w-full desktop-shell:shrink-0 inline-flex items-center gap-1 rounded-md border bg-white dark:bg-slate-900 px-3 py-1 type-meta font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer ${sec.selectCls}`}
                                          >
                                            <ArrowLeftRight
                                              className="w-3.5 h-3.5 shrink-0"
                                              aria-hidden="true"
                                            />
                                            <span>{sec.toggleLabel}</span>
                                          </button>
                                          <select
                                            ref={focusHandoff.registerTarget(
                                              `member-reassign:${m.playerId}`,
                                            )}
                                            aria-label={`Reassign ${m.name}`}
                                            value={g.id}
                                            onChange={(e) =>
                                              handleReassignPlayer(m.playerId, e.target.value, g.id)
                                            }
                                            className={`min-h-[44px] desktop-shell:min-h-[36px] min-w-0 max-w-full desktop-shell:shrink-0 rounded-md border bg-white dark:bg-slate-900 px-2 py-1 type-meta font-medium text-slate-900 ${sec.selectCls}`}
                                          >
                                            {resolvedGroups.map((opt, optIdx) => (
                                              <option key={opt.id} value={opt.id}>
                                                {formatGroupOptionLabel(opt.label, optIdx)}
                                              </option>
                                            ))}
                                            <option value="unassigned">Unassigned</option>
                                          </select>
                                        </div>
                                      ) : (
                                        <span
                                          className={`type-meta font-semibold shrink-0 ${sec.labelCls}`}
                                        >
                                          {sec.badge}
                                        </span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>

                        {/* Live Group Health & Determination Slip Guard */}
                        {g.health.status === 'invalid' ||
                        g.health.determinationSlipRisks.length > 0 ? (
                          <div
                            role="status"
                            className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs font-medium ${
                              g.health.status === 'invalid'
                                ? 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-300'
                                : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-300'
                            }`}
                          >
                            <AlertTriangle
                              className={`h-4 w-4 shrink-0 mt-0.5 ${
                                g.health.status === 'invalid'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                              aria-hidden="true"
                            />
                            <div className="space-y-0.5">
                              {(g.health.status === 'invalid'
                                ? g.health.warnings
                                : g.health.determinationSlipRisks.map((risk) => risk.message)
                              ).map((msg) => (
                                <div key={msg}>{msg}</div>
                              ))}
                            </div>
                          </div>
                        ) : !g.health.hasDeterminationData ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                            <span>Determination data unavailable</span>
                            {detRange && (
                              <span className="type-meta tabular-nums text-slate-600 dark:text-slate-400">
                                Min Det {detRange.min} · Max Det {detRange.max}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                            <span className="inline-flex items-center gap-2">
                              <Check
                                className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                                aria-hidden="true"
                              />
                              <span>No Det slip risk</span>
                            </span>
                            {detRange && (
                              <span className="type-meta tabular-nums text-emerald-800 dark:text-emerald-300">
                                Min Det {detRange.min} · Max Det {detRange.max}
                              </span>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}

              {/* Unassigned Pool Strip (Edit Mode) */}
              {isEditing && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="type-label font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                      Unassigned Pool
                    </span>
                    {unassignedEligiblePlayers.length === 0 ? (
                      <span className="type-meta text-slate-500 dark:text-slate-400">
                        All eligible first-team players assigned
                      </span>
                    ) : (
                      unassignedEligiblePlayers.map((p) => (
                        <div
                          key={p.playerId}
                          className="flex items-center gap-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/70 px-3 py-1 type-meta text-slate-800 dark:text-slate-200"
                        >
                          <span>{formatMemberLabel(p)}</span>
                          <select
                            ref={focusHandoff.registerTarget(`unassigned-assign:${p.playerId}`)}
                            aria-label={`Assign ${p.name}`}
                            value="unassigned"
                            onChange={(e) => {
                              if (e.target.value !== 'unassigned') {
                                handleReassignPlayer(p.playerId, e.target.value);
                              }
                            }}
                            className="min-h-[44px] desktop-shell:min-h-[36px] rounded-md border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-2 py-1 type-meta font-medium text-slate-800 dark:text-slate-200"
                          >
                            <option value="unassigned">Assign...</option>
                            {resolvedGroups.map((opt, optIdx) => (
                              <option key={opt.id} value={opt.id}>
                                {formatGroupOptionLabel(opt.label, optIdx)}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))
                    )}
                  </div>
                  {resolvedGroups.length < MENTORING_PLAN_MAX_GROUPS && (
                    <button
                      ref={focusHandoff.registerTarget('add-group')}
                      type="button"
                      onClick={handleAddGroup}
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Add group</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 4. U18 / U21 Youth Worth Promoting for Mentoring */}
          {plan.worthPromoting.length > 0 && (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 space-y-2">
              <div className="type-label font-bold uppercase tracking-wider text-sky-800 dark:text-sky-300">
                Youth Worth Promoting to First-Team Training ({plan.worthPromoting.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {plan.worthPromoting.map((y) => (
                  <div
                    key={y.playerId}
                    className="rounded-md border border-slate-200 dark:border-slate-800 surface-recessed p-3 space-y-1 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {y.name}{' '}
                        <span className="font-mono type-meta text-slate-600 dark:text-slate-400">
                          ({y.position}, {y.squadUnit}, {y.age}y)
                        </span>
                      </span>
                      <StatusBadge tone="info" size="xs">
                        {y.suggestedGroupLabel}
                      </StatusBadge>
                    </div>
                    <p className="type-body text-slate-700 dark:text-slate-300">{y.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
