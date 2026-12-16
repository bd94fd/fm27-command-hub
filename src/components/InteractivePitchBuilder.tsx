/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DisclosureButton } from './DisclosureButton';
import { MobileViewLensPicker } from './mobile/MobileViewLensPicker';
import { ToggleButton } from './ToggleButton';
import { SectionHeading } from './ui/SectionHeading';
import { useRovingTablist } from '../hooks/useRovingTablist';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  HelpCircle,
  Pencil,
  RefreshCw,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import { PlayerRecord } from '../types/fm27';
import { ActiveSuspensionRecord, DeepTacticRecord, RecruitmentTarget } from '../types/fmSave';
import { IN_POSSESSION_ROLES, OUT_OF_POSSESSION_ROLES } from '../utils/fm27RoleMatcher';
import {
  type BestXiResult,
  buildLineupFromSavedTactic,
  buildSuspensionLookup,
  computeDurabilityProfile,
  evaluatePlayerForSlot,
  FORMATION_PRESETS,
  FormationPresetKey,
  isSuspensionActiveForCompetition,
  getPlayerSuspension,
  solveBestXi,
  SolvedSlot,
} from '../utils/bestXiSolver';
import {
  MAX_CUSTOM_TACTIC_PRESETS,
  type CustomTacticPreset,
  type PersistedCustomSlot,
  type PersistedCustomSlotsByShape,
} from '../services/fmStorage';
import {
  buildSwappedCustomSlots,
  resolveActiveSavedTacticIndex,
} from '../utils/pitchTacticHelpers';
import {
  analyzeRestDefenseMatrix,
  getRestDefenseRoleExplanation,
  PitchPhaseMode,
} from '../utils/restDefenseEngine';
import {
  buildBenchRailPlayers,
  formatMobileSurname,
  resolveMobilePitchCoordinates,
} from '../utils/mobilePitchLayout';
import {
  buildPitchTileLensBadge,
  findPositionCoverPlayers,
  findShortlistCoverTargets,
  type PitchLensMode,
  type PitchPhaseToggle,
} from '../utils/pitchLensHelpers';
import { readShortlistAgentQuotes } from '../utils/shortlistAgentQuotes';
import { useCurrency } from '../context/CurrencyContext';
import { PitchInspectStrip } from './PitchInspectStrip';
import { PitchBenchRail } from './PitchBenchRail';
import { PitchPositionCoverSheet } from './pitch/PitchPositionCoverSheet';

export interface PlaybookGuardrailAlert {
  id: string;
  severity: 'error' | 'warning';
  category: 'rest-defence' | 'wide-oop' | 'central-pivot' | 'availability';
  title: string;
  detail: string;
}

const HIGH_IP_FULLBACK_ROLES = new Set([
  'wing-back',
  'attacking wing-back',
  'inverted wing-back',
  'playmaking wing-back',
  'inside wing-back',
  'overlapping full-back',
]);

const HOLDING_PIVOT_IP_ROLES = new Set([
  'defensive midfielder',
  'half-back',
  'deep-lying playmaker',
  'holding midfielder',
  'anchor',
]);

const HOLDING_PIVOT_OOP_ROLES = new Set([
  'screening defensive midfielder',
  'dropping defensive midfielder',
  'screening central midfielder',
  'holding central midfielder',
]);

/**
 * Evaluates Bobby Dean Playbook v2.0 tactical guardrails on the active 11 slots.
 */
export function evaluatePlaybookGuardrails(
  slots: SolvedSlot[],
  shape: FormationPresetKey,
  activeSuspensions: ActiveSuspensionRecord[] = [],
  nextCompetitionName?: string | null,
): PlaybookGuardrailAlert[] {
  const alerts: PlaybookGuardrailAlert[] = [];
  const players = slots.map((s) => s.player).filter((p): p is PlayerRecord => Boolean(p));
  const suspensionLookup = buildSuspensionLookup(players, activeSuspensions, nextCompetitionName);

  // 1. Rest-defence flank check (both full-backs high IP without holding cover)
  const fbSlots = slots.filter((s) => s.positionGroup === 'Full-Back / Wing-Back');
  const leftFb = fbSlots.find((s) => s.flank === 'L');
  const rightFb = fbSlots.find((s) => s.flank === 'R');
  const cbCount = slots.filter((s) => s.positionGroup === 'Centre-Back').length;
  const hasHoldingDm = slots.some(
    (s) =>
      (s.positionGroup === 'Defensive Midfielder' || s.positionGroup === 'Central Midfielder') &&
      (HOLDING_PIVOT_IP_ROLES.has(s.ipRole.toLowerCase()) ||
        HOLDING_PIVOT_OOP_ROLES.has(s.oopRole.toLowerCase())),
  );

  const leftFbHigh = leftFb && HIGH_IP_FULLBACK_ROLES.has(leftFb.ipRole.toLowerCase());
  const rightFbHigh = rightFb && HIGH_IP_FULLBACK_ROLES.has(rightFb.ipRole.toLowerCase());

  if (leftFbHigh && rightFbHigh && cbCount < 3 && !hasHoldingDm) {
    alerts.push({
      id: 'rest-defence-flanks',
      severity: 'error',
      category: 'rest-defence',
      title: 'Rest-Defence Flank Exposure',
      detail: `Both ${leftFb.label} (${leftFb.ipRole}) and ${rightFb.label} (${rightFb.ipRole}) push high In Possession in a back-4 without a holding DM/Half-Back cover.`,
    });
  }

  // 2. Wide OOP overload warning (Wide Outlet Winger on same flank as attacking full-back)
  const wideSlots = slots.filter((s) => s.positionGroup === 'Wide Midfielder / Winger');
  for (const wide of wideSlots) {
    if (wide.oopRole.toLowerCase().includes('wide outlet winger')) {
      const sameFlankFb = fbSlots.find((fb) => fb.flank === wide.flank);
      const fbIsAttacking =
        sameFlankFb && HIGH_IP_FULLBACK_ROLES.has(sameFlankFb.ipRole.toLowerCase());
      alerts.push({
        id: `wide-oop-${wide.slotId}`,
        severity: fbIsAttacking ? 'error' : 'warning',
        category: 'wide-oop',
        title: `Patch 27.1.0 Wide OOP Overload (${wide.label})`,
        detail: fbIsAttacking
          ? `${wide.label} is set to Wide Outlet Winger OOP on the same flank as attacking ${sameFlankFb?.label} (${sameFlankFb?.ipRole}). Switch ${wide.label} to Tracking Winger OOP to prevent 2v1 flank overloads.`
          : `${wide.label} is set to Wide Outlet Winger OOP. Playbook v2.0 recommends Tracking Winger OOP to protect full-backs against overlapping opponents.`,
      });
    }
  }

  // 3. Central pivot check
  if (!hasHoldingDm) {
    alerts.push({
      id: 'central-pivot-missing',
      severity: 'warning',
      category: 'central-pivot',
      title: `No Holding Central Pivot (${shape})`,
      detail:
        'Midfield lacks a Defensive Midfielder, Half-Back, Deep-Lying Playmaker, or Screening pivot. Zone 5 transitions are exposed.',
    });
  }

  // 4. Natural position / injury / ban / <85% condition warnings
  for (const slot of slots) {
    if (!slot.player) continue;
    const p = slot.player;
    const ban = getPlayerSuspension(p, suspensionLookup);
    if (ban) {
      alerts.push({
        id: `ban-${slot.slotId}`,
        severity: 'error',
        category: 'availability',
        title: `${slot.label}: ${p.name} is SUSPENDED`,
        detail: `Banned for ${ban.matchesRemaining}m (${ban.competitionName} · ${ban.reason}). Replace before matchday.`,
      });
    }
    if (p.status === 'Injured') {
      alerts.push({
        id: `inj-${slot.slotId}`,
        severity: 'error',
        category: 'availability',
        title: `${slot.label}: ${p.name} is INJURED`,
        detail: 'Player is flagged Injured in the current save.',
      });
    }
    const durability = computeDurabilityProfile(p);
    if (durability.sharpness !== null && durability.sharpness < 65) {
      alerts.push({
        id: `sharp-${slot.slotId}`,
        severity: 'warning',
        category: 'availability',
        title: `${slot.label}: ${p.name} Low Sharpness (${durability.sharpness}%)`,
        detail:
          'Match sharpness is below 65% — consider rotating in for 30m or playing a friendly/reserve match to build match rhythm.',
      });
    }
    if (durability.isInjuryProne && durability.stamina <= 11) {
      alerts.push({
        id: `dur-${slot.slotId}`,
        severity: 'warning',
        category: 'availability',
        title: `${slot.label}: ${p.name} Injury-Prone / Low Stamina (Sta ${durability.stamina})`,
        detail:
          'Plan a 62m substitution window and avoid back-to-back 90m starts in double gameweeks.',
      });
    }
    if (!slot.isNaturalPosition) {
      alerts.push({
        id: `pos-${slot.slotId}`,
        severity: 'warning',
        category: 'availability',
        title: `${slot.label}: ${p.name} Out of Natural Position`,
        detail: `${p.name} (${p.position}) is playing out of natural familiarity in ${slot.label} (${slot.combinedFitPct}% fit).`,
      });
    }
  }

  return alerts;
}

export interface InteractivePitchBuilderProps {
  players: PlayerRecord[];
  recruitmentTargets?: RecruitmentTarget[];
  activeSuspensions?: ActiveSuspensionRecord[];
  nextCompetitionName?: string | null;
  savedTactics?: DeepTacticRecord[];
  selectedSavedTacticIndex?: number;
  onSelectSavedTacticIndex?: (index: number) => void;
  activeShape: FormationPresetKey;
  customSlots: PersistedCustomSlot[];
  customSlotsByShape?: PersistedCustomSlotsByShape;
  customTacticPresets?: CustomTacticPreset[];
  activeTacticPresetId?: string;
  onSelectTacticPreset?: (presetId: string) => void;
  onRenameTacticPreset?: (presetId: string, nextName: string) => void;
  onDuplicateTacticPreset?: (sourcePresetId: string) => void;
  applyToAnalystOnly: boolean;
  onChangeShape: (shape: FormationPresetKey) => void;
  onChangeCustomSlots: (slots: PersistedCustomSlot[]) => void;
  onChangeApplyToAnalystOnly: (val: boolean) => void;
  onSolvedLineupChange?: (slots: SolvedSlot[]) => void;
  preSolvedResult?: BestXiResult | null;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onAskAnalyst?: (prompt: string) => void;
}

const PRESET_KEYS: FormationPresetKey[] = [
  '4-3-3 DM Wide',
  '4-2-3-1 DM AM Wide',
  '4-4-2',
  '3-4-2-1',
];

const EMPTY_SUSPENSIONS: ActiveSuspensionRecord[] = [];
const EMPTY_SAVED_TACTICS: DeepTacticRecord[] = [];
const EMPTY_RECRUITMENT_TARGETS: RecruitmentTarget[] = [];

function formatCompactPitchRole(role: string): string {
  if (!role) return '';
  return role
    .replace(/\bNo-Nonsense Goalkeeper\b/gi, 'No-Nonsense GK')
    .replace(/\bBall-Playing Goalkeeper\b/gi, 'Ball-Playing GK')
    .replace(/\bLine-Holding Keeper\b/gi, 'Line-Holding GK')
    .replace(/\bSweeper Keeper\b/gi, 'Sweeper GK')
    .replace(/\bBall-Playing Centre-Back\b/gi, 'Ball-Playing CB')
    .replace(/\bWide Centre-Back\b/gi, 'Wide CB')
    .replace(/\bStopping Centre-Back\b/gi, 'Stopping CB')
    .replace(/\bCovering Centre-Back\b/gi, 'Covering CB')
    .replace(/\bDefensive Midfielder\b/gi, 'Def. Midfielder')
    .replace(/\bBox-to-Box Midfielder\b/gi, 'Box-to-Box CM')
    .replace(/\bChannel Midfielder\b/gi, 'Channel CM')
    .replace(/\bDeep-Lying Playmaker\b/gi, 'Deep Playmaker')
    .replace(/\bAdvanced Playmaker\b/gi, 'Adv. Playmaker')
    .replace(/\bPressing Central Midfielder\b/gi, 'Pressing CM')
    .replace(/\bScreening Central Midfielder\b/gi, 'Screening CM')
    .replace(/\bScreening Defensive Midfielder\b/gi, 'Screening DM')
    .replace(/\bDropping Defensive Midfielder\b/gi, 'Dropping DM')
    .replace(/\bChannel Forward\b/gi, 'Channel Fwd')
    .replace(/\bCentral Outlet Centre Forward\b/gi, 'Central Outlet CF')
    .replace(/\bDeep-Lying Forward\b/gi, 'Deep-Lying Fwd')
    .replace(/\bTracking Centre Forward\b/gi, 'Tracking CF')
    .replace(/\bTracking Attacking Midfielder\b/gi, 'Tracking AM')
    .replace(/\bTracking Wide Midfielder\b/gi, 'Tracking WM')
    .replace(/\bInverted Full-Back\b/gi, 'Inverted FB')
    .replace(/\bInverted Wing-Back\b/gi, 'Inverted WB')
    .replace(/\bHolding Full-Back\b/gi, 'Holding FB')
    .replace(/\bHolding Wing-Back\b/gi, 'Holding WB');
}

export const InteractivePitchBuilder: React.FC<InteractivePitchBuilderProps> = ({
  players,
  recruitmentTargets = EMPTY_RECRUITMENT_TARGETS,
  activeSuspensions = EMPTY_SUSPENSIONS,
  nextCompetitionName = null,
  savedTactics = EMPTY_SAVED_TACTICS,
  selectedSavedTacticIndex: controlledSavedTacticIndex,
  onSelectSavedTacticIndex,
  activeShape,
  customSlots,
  customSlotsByShape = {},
  customTacticPresets = [],
  activeTacticPresetId = 'home',
  onSelectTacticPreset,
  onRenameTacticPreset,
  onDuplicateTacticPreset,
  applyToAnalystOnly,
  onChangeShape,
  onChangeCustomSlots,
  onChangeApplyToAnalystOnly,
  onSolvedLineupChange,
  preSolvedResult = null,
  onSelectPlayer,
  onAskAnalyst,
}) => {
  const { currencySymbol } = useCurrency();
  const [sharpnessFilter, setSharpnessFilter] = useState(false);
  const [internalSavedTacticIndex, setInternalSavedTacticIndex] = useState<number>(0);
  const selectedSavedTacticIndex = resolveActiveSavedTacticIndex(
    savedTactics,
    controlledSavedTacticIndex ?? internalSavedTacticIndex,
  );
  const activeSavedTactic = savedTactics[selectedSavedTacticIndex];

  const handleSelectSavedTactic = (index: number) => {
    const safeIdx = resolveActiveSavedTacticIndex(savedTactics, index);
    setInternalSavedTacticIndex(safeIdx);
    onSelectSavedTacticIndex?.(safeIdx);
    setLineupMode('save');
  };

  const [undoResetDraft, setUndoResetDraft] = useState<{
    shape: FormationPresetKey;
    presetId: string;
    slots: PersistedCustomSlot[];
  } | null>(null);
  const [undoSwapDraft, setUndoSwapDraft] = useState<{
    shape: FormationPresetKey;
    presetId: string;
    slots: PersistedCustomSlot[];
    summary: string;
  } | null>(null);
  const [swapMode, setSwapMode] = useState(false);
  const [swapSourceSlotId, setSwapSourceSlotId] = useState<string | null>(null);
  const [dragSourceSlotId, setDragSourceSlotId] = useState<string | null>(null);
  const [dragOverSlotId, setDragOverSlotId] = useState<string | null>(null);
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const hasSavedTactic =
    savedTactics.length > 0 &&
    ((activeSavedTactic?.slots?.length || 0) >= 5 ||
      savedTactics.some((t) => (t.slots?.length || 0) >= 5));
  const [lineupMode, setLineupMode] = useState<'save' | 'custom' | 'best' | 'bteam'>(() =>
    hasSavedTactic ? 'save' : customSlots.length > 0 ? 'custom' : 'best',
  );
  const prevHasSavedTacticRef = React.useRef<boolean>(hasSavedTactic);
  useEffect(() => {
    if (hasSavedTactic && !prevHasSavedTacticRef.current) {
      setLineupMode('save');
    }
    prevHasSavedTacticRef.current = hasSavedTactic;
  }, [hasSavedTactic]);
  useEffect(() => {
    setUndoResetDraft(null);
    setUndoSwapDraft(null);
    setSwapSourceSlotId(null);
    setDragSourceSlotId(null);
    setDragOverSlotId(null);
  }, [activeShape, activeTacticPresetId, selectedSavedTacticIndex]);
  useEffect(() => {
    if (!swapMode && !swapSourceSlotId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSwapMode(false);
        setSwapSourceSlotId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [swapMode, swapSourceSlotId]);
  const [selectedSlotId, setSelectedSlotId] = useState<string>('ST');
  const [pitchLens, setPitchLens] = useState<PitchLensMode>('roles');
  const pitchLensTabs: readonly { id: PitchLensMode; label: string }[] = [
    { id: 'roles', label: 'Roles' },
    { id: 'status', label: 'Status' },
    { id: 'rest-defense', label: 'Rest Def' },
    { id: 'form', label: 'Form' },
  ];
  const pitchLensTablist = useRovingTablist<PitchLensMode>({
    items: pitchLensTabs.map((lens) => lens.id),
    activeId: pitchLens,
    onChange: setPitchLens,
    ariaLabel: 'Pitch view lens',
  });
  const [phaseToggle, setPhaseToggle] = useState<PitchPhaseToggle>('ip');
  const [showMobileSetup, setShowMobileSetup] = useState(false);
  const [showCoverSheet, setShowCoverSheet] = useState(false);
  const [showRestDefenseGuide, setShowRestDefenseGuide] = useState(false);
  const disclosureIdPrefix = useId();
  const restDefenseGuideId = `${disclosureIdPrefix}-rest-defense-guide`;
  const laneDetailPanelId = `${disclosureIdPrefix}-lane-detail`;
  const [selectedLaneName, setSelectedLaneName] = useState<string | null>(null);
  const pitchPhaseMode: PitchPhaseMode =
    pitchLens === 'rest-defense' ? 'rest-defense' : phaseToggle;

  const savedTacticLineup = useMemo(
    () =>
      buildLineupFromSavedTactic(activeSavedTactic, players, activeShape, {
        customSlots,
        activeSuspensions,
        nextCompetitionName,
      }),
    [activeSavedTactic, players, activeShape, customSlots, activeSuspensions, nextCompetitionName],
  );

  const effectiveLineupMode: 'save' | 'custom' | 'best' | 'bteam' =
    lineupMode === 'save' && !savedTacticLineup
      ? customSlots.length > 0
        ? 'custom'
        : 'best'
      : lineupMode === 'custom' && customSlots.length === 0
        ? savedTacticLineup
          ? 'save'
          : 'best'
        : lineupMode;

  const solved = useMemo(() => {
    if (!sharpnessFilter && preSolvedResult) {
      return preSolvedResult;
    }
    return solveBestXi(players, {
      shape: activeShape,
      customSlots,
      excludeInjured: true,
      excludeSuspended: true,
      activeSuspensions,
      nextCompetitionName,
      minSharpness: sharpnessFilter ? 70 : undefined,
    });
  }, [
    players,
    activeShape,
    customSlots,
    activeSuspensions,
    nextCompetitionName,
    sharpnessFilter,
    preSolvedResult,
  ]);

  // Merge manual player overrides from customSlots onto Custom / Last Match XI.
  // Best XI mode is a non-destructive preview of the solver lineup without erasing customSlots.
  const activeSlots: SolvedSlot[] = useMemo(() => {
    const base =
      effectiveLineupMode === 'bteam'
        ? solved.rotatedBTeam
        : effectiveLineupMode === 'save' && savedTacticLineup
          ? savedTacticLineup.slots
          : solved.startingXI;
    if (effectiveLineupMode === 'bteam' || effectiveLineupMode === 'best') {
      return base;
    }

    const playerById = new Map(players.map((p) => [p.id, p]));
    const customMap = new Map(customSlots.map((c) => [c.slotId, c]));

    return base.map((slot) => {
      const custom = customMap.get(slot.slotId);
      if (!custom?.playerId) return slot;
      const overridePlayer = playerById.get(custom.playerId);
      if (!overridePlayer) return slot;
      const score = evaluatePlayerForSlot(
        overridePlayer,
        slot.positionGroup,
        slot.ipRole,
        slot.oopRole,
        slot.flank,
      );
      return {
        ...slot,
        player: overridePlayer,
        ipFitPct: score.ipFitPct,
        oopFitPct: score.oopFitPct,
        combinedFitPct: score.combinedFitPct,
        isNaturalPosition: score.isNaturalPosition,
      };
    });
  }, [solved, effectiveLineupMode, savedTacticLineup, players, customSlots]);

  const onSolvedLineupChangeRef = useRef(onSolvedLineupChange);
  onSolvedLineupChangeRef.current = onSolvedLineupChange;
  const lastEmittedLineupSigRef = useRef<string>('');

  useEffect(() => {
    const callback = onSolvedLineupChangeRef.current;
    if (!callback || effectiveLineupMode === 'bteam') return;
    const sig = activeSlots
      .map((s) => `${s.slotId}:${s.player?.id ?? ''}:${s.ipRole}:${s.oopRole}:${s.combinedFitPct}`)
      .join('|');
    if (sig === lastEmittedLineupSigRef.current) return;
    lastEmittedLineupSigRef.current = sig;
    callback(activeSlots);
  }, [activeSlots, effectiveLineupMode]);

  const guardrails = useMemo(
    () =>
      evaluatePlaybookGuardrails(activeSlots, activeShape, activeSuspensions, nextCompetitionName),
    [activeSlots, activeShape, activeSuspensions, nextCompetitionName],
  );

  const restDefenseMatrix = useMemo(
    () => analyzeRestDefenseMatrix(activeSlots, activeShape),
    [activeSlots, activeShape],
  );

  const restNodeMap = useMemo(
    () => new Map(restDefenseMatrix.nodes.map((n) => [n.slotId, n])),
    [restDefenseMatrix],
  );

  const slotEditorRef = useRef<HTMLDivElement | null>(null);
  const pitchCanvasRef = useRef<HTMLDivElement | null>(null);
  const [isCompactPitch, setIsCompactPitch] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false,
  );
  const [isNarrowMobilePitch, setIsNarrowMobilePitch] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 360 : false,
  );
  const [pitchCanvasSize, setPitchCanvasSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const compactMq = window.matchMedia('(max-width: 639px)');
    const narrowMq = window.matchMedia('(max-width: 359px)');
    const onChange = () => {
      setIsCompactPitch(compactMq.matches);
      setIsNarrowMobilePitch(narrowMq.matches);
    };
    onChange();
    compactMq.addEventListener?.('change', onChange);
    narrowMq.addEventListener?.('change', onChange);
    return () => {
      compactMq.removeEventListener?.('change', onChange);
      narrowMq.removeEventListener?.('change', onChange);
    };
  }, []);

  useEffect(() => {
    if (!isCompactPitch) return;
    const el = pitchCanvasRef.current;
    if (!el) return;

    const updateSize = (width: number, height: number) => {
      if (width <= 0 || height <= 0) return;
      const roundedW = Math.round(width);
      const roundedH = Math.round(height);
      setPitchCanvasSize((prev) =>
        prev && prev.width === roundedW && prev.height === roundedH
          ? prev
          : { width: roundedW, height: roundedH },
      );
    };

    const rect = el.getBoundingClientRect();
    updateSize(rect.width, rect.height);

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      updateSize(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isCompactPitch]);

  const mobileNodeWidthPx = isNarrowMobilePitch ? 60 : 66;

  const mobilePitchCoords = useMemo(() => {
    const rawCoords = activeSlots.map((slot) => {
      const restNode = restNodeMap.get(slot.slotId);
      const x =
        pitchPhaseMode === 'ip'
          ? (restNode?.ipX ?? slot.x)
          : pitchPhaseMode === 'oop'
            ? (restNode?.oopX ?? slot.x)
            : (restNode?.restX ?? slot.x);
      const y =
        pitchPhaseMode === 'ip'
          ? (restNode?.ipY ?? slot.y)
          : pitchPhaseMode === 'oop'
            ? (restNode?.oopY ?? slot.y)
            : (restNode?.restY ?? slot.y);
      return { slotId: slot.slotId, x, y };
    });
    return resolveMobilePitchCoordinates(rawCoords, {
      pitchWidthPx: pitchCanvasSize?.width ?? (isNarrowMobilePitch ? 270 : 340),
      pitchHeightPx: pitchCanvasSize?.height ?? 470,
      nodeWidthPx: mobileNodeWidthPx,
      nodeHeightPx: 56,
      minGapPx: 4,
    });
  }, [
    activeSlots,
    restNodeMap,
    pitchPhaseMode,
    pitchCanvasSize,
    isNarrowMobilePitch,
    mobileNodeWidthPx,
  ]);

  const benchEntries = useMemo(
    () => buildBenchRailPlayers(players, activeSlots, activeSuspensions, nextCompetitionName, 9),
    [players, activeSlots, activeSuspensions, nextCompetitionName],
  );

  const selectedSlot = activeSlots.find((s) => s.slotId === selectedSlotId) || activeSlots[0];

  const selectedSlotCoverCandidates = useMemo(
    () => (selectedSlot ? findPositionCoverPlayers(players, selectedSlot) : []),
    [players, selectedSlot],
  );

  const selectedSlotShortlistCandidates = useMemo(
    () =>
      selectedSlot && showCoverSheet
        ? findShortlistCoverTargets(
            recruitmentTargets,
            selectedSlot,
            readShortlistAgentQuotes(),
            3,
            currencySymbol,
          )
        : [],
    [recruitmentTargets, selectedSlot, showCoverSheet, currencySymbol],
  );

  const handleUpdateSlot = (slotId: string, patch: Partial<PersistedCustomSlot>) => {
    const templates = FORMATION_PRESETS[activeShape];
    const tpl = templates.find((t) => t.slotId === slotId);
    if (!tpl) return;

    const existing = customSlots.find((c) => c.slotId === slotId);
    const updated: PersistedCustomSlot = {
      slotId,
      ipRole: patch.ipRole ?? existing?.ipRole ?? tpl.defaultIpRole,
      oopRole: patch.oopRole ?? existing?.oopRole ?? tpl.defaultOopRole,
      playerId: patch.playerId !== undefined ? patch.playerId : existing?.playerId,
    };

    const next = [...customSlots.filter((c) => c.slotId !== slotId), updated];
    setUndoResetDraft(null);
    setUndoSwapDraft(null);
    onChangeCustomSlots(next);
    if (effectiveLineupMode === 'best') {
      setLineupMode(savedTacticLineup ? 'save' : 'custom');
    }
  };

  const handleSwapSlots = (sourceSlotId: string, targetSlotId: string) => {
    if (effectiveLineupMode === 'bteam') return;
    if (!sourceSlotId || !targetSlotId || sourceSlotId === targetSlotId) return;

    const nextSlots = buildSwappedCustomSlots({
      activeShape,
      activeSlots,
      customSlots,
      sourceSlotId,
      targetSlotId,
    });
    if (!nextSlots) return;

    const sourceSlot = activeSlots.find((s) => s.slotId === sourceSlotId);
    const targetSlot = activeSlots.find((s) => s.slotId === targetSlotId);
    const summary = `${sourceSlot?.label ?? sourceSlotId} ↔ ${targetSlot?.label ?? targetSlotId}`;

    setUndoResetDraft(null);
    setUndoSwapDraft({
      shape: activeShape,
      presetId: activeTacticPresetId,
      slots: customSlots.map((s) => ({ ...s })),
      summary,
    });
    onChangeCustomSlots(nextSlots);
    setSelectedSlotId(targetSlotId);
    setSwapSourceSlotId(null);
    setSwapMode(false);
    setDragSourceSlotId(null);
    setDragOverSlotId(null);
    if (effectiveLineupMode === 'best') {
      setLineupMode(savedTacticLineup ? 'save' : 'custom');
    }
  };

  const handleUndoSwap = () => {
    if (
      !undoSwapDraft ||
      undoSwapDraft.shape !== activeShape ||
      undoSwapDraft.presetId !== activeTacticPresetId
    ) {
      return;
    }
    onChangeCustomSlots(undoSwapDraft.slots);
    setUndoSwapDraft(null);
  };

  const handlePreviewBestXi = () => {
    setLineupMode('best');
  };

  const handleApplyBestXiToCustom = () => {
    const applied: PersistedCustomSlot[] = solved.startingXI.map((slot) => ({
      slotId: slot.slotId,
      ipRole: slot.ipRole,
      oopRole: slot.oopRole,
      playerId: slot.player?.id ?? null,
    }));
    setUndoResetDraft(null);
    setUndoSwapDraft(null);
    onChangeCustomSlots(applied);
    setLineupMode(savedTacticLineup ? 'save' : 'custom');
  };

  const handleReturnToCustomXi = () => {
    setLineupMode(savedTacticLineup ? 'save' : 'custom');
  };

  const handleResetSlots = () => {
    if (customSlots.length === 0) return;
    setUndoResetDraft({
      shape: activeShape,
      presetId: activeTacticPresetId,
      slots: customSlots,
    });
    setUndoSwapDraft(null);
    onChangeCustomSlots([]);
  };

  const handleUndoResetSlots = () => {
    if (
      !undoResetDraft ||
      undoResetDraft.shape !== activeShape ||
      undoResetDraft.presetId !== activeTacticPresetId
    ) {
      return;
    }
    onChangeCustomSlots(undoResetDraft.slots);
    setUndoResetDraft(null);
  };

  const ipOptionsForSelected = useMemo(() => {
    if (!selectedSlot) return IN_POSSESSION_ROLES;
    const exact = IN_POSSESSION_ROLES.filter(
      (r) => r.positionGroup.toLowerCase() === selectedSlot.positionGroup.toLowerCase(),
    );
    return exact.length > 0 ? exact : IN_POSSESSION_ROLES;
  }, [selectedSlot]);

  const oopOptionsForSelected = useMemo(() => {
    if (!selectedSlot) return OUT_OF_POSSESSION_ROLES;
    const exact = OUT_OF_POSSESSION_ROLES.filter(
      (r) => r.positionGroup.toLowerCase() === selectedSlot.positionGroup.toLowerCase(),
    );
    return exact.length > 0 ? exact : OUT_OF_POSSESSION_ROLES;
  }, [selectedSlot]);

  const activeAvgFit = useMemo(() => {
    const filled = activeSlots.filter((s) => s.player !== null);
    if (filled.length === 0) return 0;
    return Math.round(filled.reduce((sum, s) => sum + s.combinedFitPct, 0) / filled.length);
  }, [activeSlots]);

  if (players.length === 0) {
    return null;
  }

  const lensBadgeToneClass = (
    tone: 'emerald' | 'sky' | 'amber' | 'rose' | 'purple' | 'slate',
    isSelected: boolean,
  ): string => {
    if (isSelected) return 'bg-emerald-700/20 text-slate-950';
    if (tone === 'emerald') return 'bg-emerald-500/20 text-emerald-300';
    if (tone === 'sky') return 'bg-sky-500/20 text-sky-300';
    if (tone === 'amber') return 'bg-amber-500/20 text-amber-300';
    if (tone === 'rose') return 'bg-rose-500/25 text-rose-200';
    if (tone === 'purple') return 'bg-sky-500/25 text-sky-200';
    return 'bg-slate-800 text-slate-300';
  };

  return (
    <div className="p-3.5 sm:p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3.5">
      {/* Compact Tactic Pulse Strip (keeps the Pitch above the fold on phones) */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
            <Sparkles aria-hidden="true" className="w-4 h-4 text-emerald-500 shrink-0" />
            <span className="truncate">{activeShape}</span>
          </span>
          <span
            className={`rounded-md px-2 py-0.5 font-mono type-meta font-bold border ${
              restDefenseMatrix.stabilityScore >= 75
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                : restDefenseMatrix.stabilityScore >= 58
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35'
                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35'
            }`}
          >
            {restDefenseMatrix.structureLabel.replace('Rest-Defense', 'Rest Def')} ·{' '}
            {restDefenseMatrix.stabilityScore}
          </span>
          {customSlots.length > 0 && (
            <span className="inline-flex items-center rounded-md border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 type-meta font-semibold text-sky-700 dark:text-sky-300">
              {customSlots.length} Custom {customSlots.length === 1 ? 'Slot' : 'Slots'} Saved
            </span>
          )}
          {guardrails.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/35 px-2 py-0.5 type-meta font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle aria-hidden="true" className="w-3 h-3 shrink-0" />
              {guardrails.length} {guardrails.length === 1 ? 'Alert' : 'Alerts'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Compact [IP | OOP] Phase Coordinate Toggle */}
          <div
            role="group"
            aria-label="In Possession or Out of Possession shape"
            className="inline-flex items-center rounded-lg bg-slate-950 border border-slate-800 p-0.5"
          >
            {(
              [
                { id: 'ip', label: 'IP' },
                { id: 'oop', label: 'OOP' },
              ] as const
            ).map((phase) => {
              const active = pitchLens !== 'rest-defense' && phaseToggle === phase.id;
              return (
                <ToggleButton
                  key={phase.id}
                  pressed={active}
                  onClick={() => {
                    setPhaseToggle(phase.id);
                    if (pitchLens === 'rest-defense') {
                      setPitchLens('roles');
                    }
                  }}
                  className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[30px] desktop-shell:min-w-0 px-2.5 rounded-md text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {phase.label}
                </ToggleButton>
              );
            })}
          </div>

          {/* Compact Mobile Pitch Lens Picker (replaces stacked lens tablist on < md) */}
          <MobileViewLensPicker
            options={pitchLensTabs}
            activeId={pitchLens}
            onChange={setPitchLens}
            prefix="Lens"
            dialogTitle="Pitch View Lens"
            dialogSubtitle="Switch pitch overlay without leaving your XI."
            className="md:hidden"
          />

          {/* Mobile Setup Drawer Toggle (always expanded on md+ desktop) */}
          <button
            type="button"
            onClick={() => setShowMobileSetup((v) => !v)}
            aria-expanded={showMobileSetup}
            className="md:hidden min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
          >
            <SlidersHorizontal
              aria-hidden="true"
              className="w-3.5 h-3.5 text-emerald-500 shrink-0"
            />
            <span>Setup</span>
            {showMobileSetup ? (
              <ChevronUp aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            )}
          </button>
        </div>
      </div>

      {/* Compact Saved Tactic Slots & Named Custom Presets Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
        {savedTactics.length > 0 && (
          <div
            role="group"
            aria-label="Decoded save tactic slots"
            className="flex flex-wrap items-center gap-1.5"
          >
            <span className="text-micro uppercase tracking-wider text-slate-500 font-semibold mr-1">
              Save Slots:
            </span>
            {savedTactics.map((tactic, idx) => {
              const active = effectiveLineupMode === 'save' && idx === selectedSavedTacticIndex;
              const label = tactic.name
                ? `Tactic ${idx + 1}: ${tactic.name}`
                : `Tactic ${idx + 1}: ${tactic.inPossessionFormation || activeShape}`;
              return (
                <button
                  key={`${tactic.index ?? idx}-${tactic.name || idx}`}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectSavedTactic(idx)}
                  className={`min-h-[44px] sm:min-h-[36px] px-2.5 py-1 rounded-md border text-xs transition cursor-pointer ${
                    active
                      ? 'bg-sky-500/15 border-sky-400/50 text-sky-700 dark:text-sky-300 font-semibold'
                      : 'bg-slate-100 dark:bg-slate-800/70 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {customTacticPresets.length > 0 && onSelectTacticPreset && (
            <div
              role="group"
              aria-label="Named tactic presets"
              className="flex flex-wrap items-center gap-1.5 pr-2 border-r border-slate-200 dark:border-slate-800"
            >
              {customTacticPresets.map((preset) => {
                const isActive = preset.id === activeTacticPresetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => {
                      onSelectTacticPreset(preset.id);
                      if (lineupMode === 'best' || lineupMode === 'bteam') {
                        setLineupMode(savedTacticLineup ? 'save' : 'custom');
                      }
                      setRenamingPresetId(null);
                    }}
                    className={`min-h-[44px] sm:min-h-[36px] px-2.5 py-1 rounded-md border text-xs transition cursor-pointer ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-700 dark:text-emerald-300 font-semibold'
                        : 'bg-slate-100 dark:bg-slate-800/70 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium'
                    }`}
                  >
                    {preset.name}
                  </button>
                );
              })}

              {onRenameTacticPreset &&
                (renamingPresetId === activeTacticPresetId ? (
                  <form
                    className="inline-flex items-center gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (renameDraft.trim()) {
                        onRenameTacticPreset(activeTacticPresetId, renameDraft.trim());
                      }
                      setRenamingPresetId(null);
                    }}
                  >
                    <input
                      type="text"
                      aria-label="Rename active preset"
                      value={renameDraft}
                      maxLength={32}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] w-28 px-2 rounded-md border border-emerald-500/50 bg-slate-950/60 text-xs text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                    />
                    <button
                      type="submit"
                      aria-label="Save preset name"
                      className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/30 cursor-pointer"
                    >
                      <Check aria-hidden="true" className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Cancel preset rename"
                      onClick={() => setRenamingPresetId(null)}
                      className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center rounded-md border border-slate-700 bg-slate-800/70 text-slate-300 hover:text-white cursor-pointer"
                    >
                      <X aria-hidden="true" className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    aria-label="Rename active preset"
                    title="Rename active preset"
                    onClick={() => {
                      const activePreset = customTacticPresets.find(
                        (p) => p.id === activeTacticPresetId,
                      );
                      setRenameDraft(activePreset?.name ?? '');
                      setRenamingPresetId(activeTacticPresetId);
                    }}
                    className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition cursor-pointer"
                  >
                    <Pencil aria-hidden="true" className="w-3.5 h-3.5" />
                  </button>
                ))}

              {onDuplicateTacticPreset &&
                customTacticPresets.length < MAX_CUSTOM_TACTIC_PRESETS && (
                  <button
                    type="button"
                    aria-label="Duplicate active preset"
                    title="Duplicate active preset"
                    onClick={() => onDuplicateTacticPreset(activeTacticPresetId)}
                    className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition cursor-pointer"
                  >
                    <Copy aria-hidden="true" className="w-3.5 h-3.5" />
                  </button>
                )}
            </div>
          )}

          <ToggleButton
            pressed={swapMode}
            disabled={effectiveLineupMode === 'bteam'}
            onClick={() => {
              setSwapMode((prev) => {
                const next = !prev;
                if (!next) setSwapSourceSlotId(null);
                return next;
              });
            }}
            className={`inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-2.5 py-1 rounded-md text-xs font-semibold border transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              swapMode
                ? 'bg-amber-500/15 border-amber-400/60 text-amber-700 dark:text-amber-300'
                : 'bg-slate-100 dark:bg-slate-800/70 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-400/50'
            }`}
          >
            <ArrowLeftRight aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            <span>{swapMode ? 'Cancel Swap' : 'Swap Players'}</span>
          </ToggleButton>
        </div>
      </div>

      {/* Collapsible Tactic Setup Controls (collapsed by default on mobile < md, open on desktop md+) */}
      <div className={`${showMobileSetup ? 'block' : 'hidden md:block'} space-y-3`}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {effectiveLineupMode === 'save'
              ? `Live .fm save lineup (${activeSavedTactic?.name || 'Active Tactic'}) — drag any two tiles or use Swap Players.`
              : effectiveLineupMode === 'custom'
                ? `Custom ${activeShape} lineup with ${customSlots.length} saved slot ${customSlots.length === 1 ? 'edit' : 'edits'} — tap any player to adjust roles or overrides.`
                : effectiveLineupMode === 'bteam'
                  ? 'Rotated B-Team XI for cup fixtures and double-gameweek rotation.'
                  : 'Familiarity-gated Suggested Best XI based on role fit & star ability.'}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {/* 3-Way Lineup Mode Switcher */}
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-950 border border-slate-800">
              {savedTacticLineup ? (
                <ToggleButton
                  pressed={effectiveLineupMode === 'save'}
                  onClick={() => setLineupMode('save')}
                  className={`min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
                    effectiveLineupMode === 'save'
                      ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Last Match XI
                </ToggleButton>
              ) : customSlots.length > 0 ? (
                <ToggleButton
                  pressed={effectiveLineupMode === 'custom'}
                  onClick={() => setLineupMode('custom')}
                  className={`min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
                    effectiveLineupMode === 'custom'
                      ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Custom XI
                </ToggleButton>
              ) : null}
              <ToggleButton
                pressed={effectiveLineupMode === 'best'}
                onClick={handlePreviewBestXi}
                className={`inline-flex items-center gap-1 min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
                  effectiveLineupMode === 'best'
                    ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <RefreshCw className="w-3 h-3" />
                Best XI
              </ToggleButton>
              <ToggleButton
                pressed={effectiveLineupMode === 'bteam'}
                onClick={() => setLineupMode('bteam')}
                className={`inline-flex items-center gap-1 min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer ${
                  effectiveLineupMode === 'bteam'
                    ? 'bg-amber-700 text-white dark:bg-amber-400 dark:text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Users className="w-3 h-3" />
                B-Team
              </ToggleButton>
            </div>

            {/* Shape Selector */}
            <select
              aria-label="Formation preset shape"
              value={activeShape}
              onChange={(e) => {
                const nextShape = e.target.value as FormationPresetKey;
                onChangeShape(nextShape);
                setSelectedSlotId(FORMATION_PRESETS[nextShape][10]?.slotId || 'GK');
              }}
              className="min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
            >
              {PRESET_KEYS.map((key) => {
                const savedCount =
                  key === activeShape ? customSlots.length : (customSlotsByShape[key]?.length ?? 0);
                return (
                  <option key={key} value={key}>
                    {savedCount > 0 ? `${key} (${savedCount} saved)` : key}
                  </option>
                );
              })}
            </select>

            {effectiveLineupMode !== 'save' && (
              <ToggleButton
                pressed={sharpnessFilter}
                onClick={() => setSharpnessFilter((v) => !v)}
                className={`min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                  sharpnessFilter
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-700 dark:text-sky-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                Sharp Only {sharpnessFilter ? '(≥70%)' : '(Off)'}
              </ToggleButton>
            )}

            <button
              type="button"
              onClick={handleResetSlots}
              disabled={customSlots.length === 0}
              className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <RotateCcw aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              <span>Reset Slots</span>
            </button>

            <label
              title="Test role or player changes with the AI Analyst without changing your saved club roles"
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 ml-1 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={applyToAnalystOnly}
                onChange={(e) => onChangeApplyToAnalystOnly(e.target.checked)}
                className="rounded-md border-slate-400 text-emerald-600 focus:ring-emerald-500"
              />
              <span>Analyst Sandbox Only</span>
            </label>

            <DisclosureButton
              expanded={showRestDefenseGuide}
              controlsId={restDefenseGuideId}
              onClick={() => setShowRestDefenseGuide((v) => !v)}
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1 type-meta font-semibold text-emerald-300 transition cursor-pointer"
            >
              <HelpCircle className="w-3 h-3 shrink-0" />
              <span>{showRestDefenseGuide ? 'Hide Guide' : 'Rest Defence Guide'}</span>
            </DisclosureButton>
          </div>
        </div>

        {/* Live Decoded FM27 Save Dual-Phase IP -> OOP Slot Shape */}
        {activeSavedTactic && activeSavedTactic.slots && activeSavedTactic.slots.length > 0 && (
          <div className="px-3.5 py-2.5 rounded-xl bg-slate-950/60 border border-sky-500/30 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-bold text-sky-400">
                  Live .fm Save Tactic: {activeSavedTactic.name}
                </span>
                <span className="rounded-md bg-emerald-500/15 border border-emerald-500/35 px-2 py-0.5 type-meta font-mono text-emerald-300">
                  IP: {activeSavedTactic.inPossessionFormation || activeShape}
                </span>
                <span className="rounded-md bg-sky-500/15 border border-sky-500/35 px-2 py-0.5 type-meta font-mono text-sky-300">
                  OOP:{' '}
                  {activeSavedTactic.outOfPossessionFormation ||
                    activeSavedTactic.inPossessionFormation ||
                    activeShape}
                </span>
              </div>
              <span className="type-meta text-slate-400 font-mono">
                {activeSavedTactic.mentality} Mentality
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {activeSavedTactic.slots.map((sl) => {
                const ipPos = sl.position || `S${sl.slotIndex + 1}`;
                const oopPos = sl.outOfPossessionPosition || ipPos;
                const shifted = oopPos !== ipPos;
                return (
                  <span
                    key={sl.slotIndex}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 type-meta font-mono ${
                      shifted
                        ? 'bg-sky-500/15 border-sky-500/40 text-sky-200'
                        : 'bg-slate-900 border-slate-800 text-slate-300'
                    }`}
                    title={
                      sl.inPossessionRole || sl.outOfPossessionRole
                        ? `${sl.inPossessionRole || 'IP'} / ${sl.outOfPossessionRole || 'OOP'}`
                        : undefined
                    }
                  >
                    {sl.playerName && (
                      <span className="font-sans font-semibold text-white">
                        {sl.playerName.split(' ').slice(-1)[0]}:
                      </span>
                    )}
                    <span className="text-emerald-300">{ipPos}</span>
                    {shifted && (
                      <>
                        <span className="text-slate-500">&rarr;</span>
                        <span className="text-sky-300 font-bold">{oopPos} (OOP)</span>
                      </>
                    )}
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Slim Sky-Tinted Non-Destructive Best XI Preview Bar */}
      {effectiveLineupMode === 'best' && customSlots.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-sky-500/10 border border-sky-500/35"
        >
          <p className="text-xs text-sky-800 dark:text-sky-300">
            Previewing Best XI. Your {customSlots.length} custom{' '}
            {customSlots.length === 1 ? 'slot' : 'slots'} for {activeShape} remain saved.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleApplyBestXiToCustom}
              className="min-h-[44px] desktop-shell:min-h-[32px] px-2.5 py-1 rounded-md bg-sky-500/20 text-sky-800 dark:text-sky-200 border border-sky-500/35 text-xs font-semibold hover:bg-sky-500/30 transition cursor-pointer"
            >
              Apply Best XI to Custom
            </button>
            <button
              type="button"
              onClick={handleReturnToCustomXi}
              className="min-h-[44px] desktop-shell:min-h-[32px] px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              Return to Custom XI
            </button>
          </div>
        </div>
      )}

      {/* 1-Click Undo Banner after explicit Reset Slots */}
      {undoResetDraft &&
        undoResetDraft.shape === activeShape &&
        undoResetDraft.presetId === activeTacticPresetId && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/35"
          >
            <p className="text-xs text-amber-800 dark:text-amber-200">
              Cleared {undoResetDraft.slots.length} custom{' '}
              {undoResetDraft.slots.length === 1 ? 'slot' : 'slots'} for {undoResetDraft.shape}.
            </p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleUndoResetSlots}
                className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-2.5 py-1 rounded-md bg-amber-500/20 text-amber-900 dark:text-amber-100 border border-amber-500/40 text-xs font-semibold hover:bg-amber-500/30 transition cursor-pointer"
              >
                <Undo2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                aria-label="Dismiss reset notice"
                onClick={() => setUndoResetDraft(null)}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-md text-amber-700 dark:text-amber-300 hover:bg-amber-500/15 transition cursor-pointer"
              >
                <X aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

      {/* 1-Click Undo Banner after Atomic Pitch Swap */}
      {undoSwapDraft &&
        undoSwapDraft.shape === activeShape &&
        undoSwapDraft.presetId === activeTacticPresetId && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/35"
          >
            <p className="text-xs text-emerald-800 dark:text-emerald-200">
              Swapped <strong>{undoSwapDraft.summary}</strong> (IP/OOP slot roles preserved).
            </p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleUndoSwap}
                className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[36px] px-2.5 py-1 rounded-md bg-emerald-500/20 text-emerald-900 dark:text-emerald-100 border border-emerald-500/40 text-xs font-semibold hover:bg-emerald-500/30 transition cursor-pointer"
              >
                <Undo2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                <span>Undo Swap</span>
              </button>
              <button
                type="button"
                aria-label="Dismiss swap notice"
                onClick={() => setUndoSwapDraft(null)}
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] rounded-md text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 transition cursor-pointer"
              >
                <X aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

      {/* Main Grid: Pitch Canvas + Selected Slot Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Visual Pitch */}
        <div className="lg:col-span-7 space-y-2.5">
          {/* 4-Mode Pitch Lens Bar directly above the grass (md+ desktop; mobile uses toolbar MobileViewLensPicker) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              {...pitchLensTablist.getTablistProps()}
              className="hidden md:grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800 flex-1"
            >
              {pitchLensTabs.map((lens, index) => {
                const active = pitchLens === lens.id;
                return (
                  <button
                    key={lens.id}
                    {...pitchLensTablist.getTabProps(lens.id, index)}
                    className={`min-h-[44px] desktop-shell:min-h-[36px] px-2 py-1 rounded-lg text-xs font-semibold transition cursor-pointer text-center whitespace-nowrap ${
                      active
                        ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {lens.label}
                  </button>
                );
              })}
            </div>
            <span className="text-micro font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
              Avg XI Fit:{' '}
              <strong className="text-emerald-600 dark:text-emerald-400">{activeAvgFit}%</strong>
            </span>
          </div>

          {/* Slim Swap Mode Status Banner */}
          {swapMode && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-400/35 text-amber-800 dark:text-amber-200 text-xs"
            >
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
                <span>
                  {swapSourceSlotId ? (
                    <>
                      <strong>Swap mode:</strong> Select a second player to swap with{' '}
                      <strong>
                        {activeSlots.find((s) => s.slotId === swapSourceSlotId)?.label ??
                          swapSourceSlotId}
                      </strong>{' '}
                      (or drag any tile)
                    </>
                  ) : (
                    <>
                      <strong>Swap mode:</strong> Tap the first player on the pitch (or drag any
                      tile onto another)
                    </>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSwapMode(false);
                  setSwapSourceSlotId(null);
                }}
                className="min-h-[44px] sm:min-h-[36px] px-2 rounded-md text-micro font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-500/15 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          <div
            ref={pitchCanvasRef}
            {...pitchLensTablist.getPanelProps(pitchLens)}
            className="relative rounded-xl overflow-hidden border border-emerald-700/40 bg-gradient-to-b from-emerald-950 via-emerald-900 to-emerald-950 min-h-[470px] sm:min-h-[450px] select-none"
          >
            {/* Pitch Markings */}
            <div className="absolute inset-3 border border-emerald-400/25 rounded-lg pointer-events-none">
              <div className="absolute top-1/2 left-0 right-0 h-px bg-emerald-400/25" />
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-20 h-20 rounded-full border border-emerald-400/25" />
              <div className="absolute top-0 left-1/2 -translate-x-1/2 w-36 h-12 border-b border-x border-emerald-400/25" />
              <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-36 h-12 border-t border-x border-emerald-400/25" />
            </div>

            {/* Rest-Defense SVG Overlay (Base Polygon + Exposed Corridors + Transition Vectors) */}
            {pitchPhaseMode === 'rest-defense' && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none z-0"
              >
                {/* Exposed or Watch Lane Corridors */}
                {restDefenseMatrix.lanes.map((lane) => {
                  if (lane.status === 'Secure') return null;
                  const fill =
                    lane.status === 'Exposed'
                      ? 'rgba(244, 63, 94, 0.16)'
                      : 'rgba(245, 158, 11, 0.09)';
                  return (
                    <rect
                      key={lane.lane}
                      x={lane.xStart}
                      y={38}
                      width={lane.xEnd - lane.xStart}
                      height={46}
                      fill={fill}
                    />
                  );
                })}

                {/* Rest-Defense Base Shield Polygon */}
                {restDefenseMatrix.basePolygonPoints.length >= 3 && (
                  <polygon
                    points={restDefenseMatrix.basePolygonPoints
                      .map((pt) => `${pt.x},${pt.y}`)
                      .join(' ')}
                    fill="rgba(16, 185, 129, 0.22)"
                    stroke="#34d399"
                    strokeWidth={0.7}
                    strokeDasharray="1.8 1.2"
                  />
                )}
              </svg>
            )}

            {/* Active Swap Connector Arrow */}
            {(() => {
              const fromId = dragSourceSlotId || swapSourceSlotId;
              const toId = dragOverSlotId;
              if (!fromId || !toId || fromId === toId) return null;
              const fromSlot = activeSlots.find((s) => s.slotId === fromId);
              const toSlot = activeSlots.find((s) => s.slotId === toId);
              if (!fromSlot || !toSlot) return null;
              const fromNode = restNodeMap.get(fromId);
              const toNode = restNodeMap.get(toId);
              const x1 =
                pitchPhaseMode === 'ip'
                  ? (fromNode?.ipX ?? fromSlot.x)
                  : pitchPhaseMode === 'oop'
                    ? (fromNode?.oopX ?? fromSlot.x)
                    : (fromNode?.restX ?? fromSlot.x);
              const y1 =
                pitchPhaseMode === 'ip'
                  ? (fromNode?.ipY ?? fromSlot.y)
                  : pitchPhaseMode === 'oop'
                    ? (fromNode?.oopY ?? fromSlot.y)
                    : (fromNode?.restY ?? fromSlot.y);
              const x2 =
                pitchPhaseMode === 'ip'
                  ? (toNode?.ipX ?? toSlot.x)
                  : pitchPhaseMode === 'oop'
                    ? (toNode?.oopX ?? toSlot.x)
                    : (toNode?.restX ?? toSlot.x);
              const y2 =
                pitchPhaseMode === 'ip'
                  ? (toNode?.ipY ?? toSlot.y)
                  : pitchPhaseMode === 'oop'
                    ? (toNode?.oopY ?? toSlot.y)
                    : (toNode?.restY ?? toSlot.y);
              const midX = (x1 + x2) / 2;
              const midY = Math.max(6, (y1 + y2) / 2 - 10);
              return (
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full pointer-events-none z-10"
                >
                  <path
                    d={`M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`}
                    fill="none"
                    stroke="#34d399"
                    strokeWidth={0.9}
                    strokeDasharray="2 1.5"
                    opacity={0.9}
                  />
                </svg>
              );
            })()}

            {/* 11 Interactive Slot Nodes */}
            {activeSlots.map((slot) => {
              const isSelected = selectedSlot?.slotId === slot.slotId;
              const isSwapSource =
                swapSourceSlotId === slot.slotId || dragSourceSlotId === slot.slotId;
              const isSwapTarget =
                dragOverSlotId === slot.slotId && dragSourceSlotId !== slot.slotId;
              const isSwapCandidate =
                swapMode && Boolean(swapSourceSlotId) && swapSourceSlotId !== slot.slotId;
              const hasWarning = slot.warnings.length > 0 || !slot.isNaturalPosition;
              const restNode = restNodeMap.get(slot.slotId);
              const rawX =
                pitchPhaseMode === 'ip'
                  ? (restNode?.ipX ?? slot.x)
                  : pitchPhaseMode === 'oop'
                    ? (restNode?.oopX ?? slot.x)
                    : (restNode?.restX ?? slot.x);
              const rawY =
                pitchPhaseMode === 'ip'
                  ? (restNode?.ipY ?? slot.y)
                  : pitchPhaseMode === 'oop'
                    ? (restNode?.oopY ?? slot.y)
                    : (restNode?.restY ?? slot.y);
              const compactCoord = isCompactPitch ? mobilePitchCoords.get(slot.slotId) : undefined;
              const displayX = compactCoord?.x ?? rawX;
              const displayY = compactCoord?.y ?? rawY;

              const categoryRing =
                isSwapSource || isSwapTarget
                  ? 'ring-2 ring-emerald-400 shadow-lg'
                  : isSwapCandidate
                    ? 'ring-1 ring-amber-400/70'
                    : pitchPhaseMode === 'rest-defense' && restNode
                      ? restNode.category === 'BASE_ANCHOR'
                        ? 'ring-2 ring-emerald-400/80'
                        : restNode.category === 'TRANSITION_SHUTTLE'
                          ? 'ring-1 ring-sky-400/70'
                          : restNode.category === 'ATTACKING_OUTLET'
                            ? 'ring-1 ring-amber-400/70'
                            : ''
                      : '';

              const rawNodeRole =
                pitchPhaseMode === 'oop'
                  ? slot.oopRole
                  : pitchPhaseMode === 'rest-defense' && restNode
                    ? restNode.categoryLabel
                    : slot.ipRole;

              const lensBadge = buildPitchTileLensBadge(
                pitchLens,
                slot,
                phaseToggle,
                restNode,
                activeSuspensions,
                nextCompetitionName,
              );

              return (
                <button
                  key={slot.slotId}
                  type="button"
                  draggable={effectiveLineupMode !== 'bteam'}
                  aria-label={
                    swapMode && swapSourceSlotId && swapSourceSlotId !== slot.slotId
                      ? `Swap ${activeSlots.find((s) => s.slotId === swapSourceSlotId)?.label ?? swapSourceSlotId} with ${slot.label} (${slot.player?.name ?? 'Empty'})`
                      : undefined
                  }
                  title={
                    slot.player
                      ? `${slot.label}: ${slot.player.name} — ${rawNodeRole}`
                      : `${slot.label}: ${rawNodeRole}`
                  }
                  onDragStart={(event) => {
                    if (effectiveLineupMode === 'bteam') return;
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', slot.slotId);
                    setDragSourceSlotId(slot.slotId);
                  }}
                  onDragOver={(event) => {
                    if (effectiveLineupMode === 'bteam') return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    if (dragOverSlotId !== slot.slotId) {
                      setDragOverSlotId(slot.slotId);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverSlotId === slot.slotId) {
                      setDragOverSlotId(null);
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (effectiveLineupMode === 'bteam') return;
                    const droppedSource =
                      event.dataTransfer.getData('text/plain') || dragSourceSlotId;
                    if (droppedSource && droppedSource !== slot.slotId) {
                      handleSwapSlots(droppedSource, slot.slotId);
                    }
                    setDragSourceSlotId(null);
                    setDragOverSlotId(null);
                  }}
                  onDragEnd={() => {
                    setDragSourceSlotId(null);
                    setDragOverSlotId(null);
                  }}
                  onClick={() => {
                    if (swapMode && effectiveLineupMode !== 'bteam') {
                      if (!swapSourceSlotId) {
                        setSwapSourceSlotId(slot.slotId);
                        setSelectedSlotId(slot.slotId);
                      } else if (swapSourceSlotId === slot.slotId) {
                        setSwapSourceSlotId(null);
                      } else {
                        handleSwapSlots(swapSourceSlotId, slot.slotId);
                      }
                      return;
                    }
                    setSelectedSlotId(slot.slotId);
                  }}
                  style={{ left: `${displayX}%`, top: `${displayY}%` }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 px-1 sm:px-2 py-1 sm:py-1.5 rounded-lg text-center transition-[transform,background-color,border-color,box-shadow] duration-300 ${
                    isNarrowMobilePitch ? 'w-[60px]' : 'w-[66px]'
                  } min-h-[48px] sm:w-auto sm:min-h-[36px] sm:min-w-[84px] sm:max-w-[128px] flex flex-col justify-center gap-0.5 border cursor-pointer ${categoryRing} ${
                    isSwapSource || isSwapTarget
                      ? 'bg-emerald-500 text-slate-950 border-white shadow-lg scale-105 z-20'
                      : isSelected
                        ? 'bg-emerald-500 text-slate-950 border-white shadow-lg scale-105 z-20'
                        : hasWarning
                          ? 'bg-amber-950/90 text-amber-100 border-amber-400/70 hover:bg-amber-900 z-10'
                          : 'bg-slate-950/85 text-slate-100 border-emerald-400/40 hover:border-emerald-300 z-10'
                  }`}
                >
                  <div className="type-pitch-chip sm:text-2xs font-bold leading-tight whitespace-nowrap truncate">
                    {slot.label}
                    {slot.player ? ` ${slot.combinedFitPct}%` : ' --'}
                  </div>
                  <div className="text-2xs sm:text-micro font-semibold leading-tight truncate">
                    {slot.player ? formatMobileSurname(slot.player.name) : 'Empty'}
                  </div>
                  <div className="sm:hidden flex justify-center">
                    <span
                      aria-label={lensBadge.ariaLabel}
                      className={`inline-block rounded-md px-1 py-px type-pitch-chip font-bold leading-tight truncate max-w-full ${lensBadgeToneClass(
                        lensBadge.tone,
                        isSelected,
                      )}`}
                    >
                      {lensBadge.text}
                    </span>
                  </div>
                  <div className="hidden sm:block type-pitch-chip leading-tight opacity-85 truncate">
                    {pitchLens === 'roles'
                      ? formatCompactPitchRole(rawNodeRole)
                      : `${lensBadge.text} · ${formatCompactPitchRole(rawNodeRole)}`}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Docked Tap-to-Inspect IP/OOP Strip with View Card & Position Cover */}
          <PitchInspectStrip
            slot={selectedSlot}
            restNode={selectedSlot ? restNodeMap.get(selectedSlot.slotId) : undefined}
            coverCount={selectedSlotCoverCandidates.length}
            onViewCard={
              selectedSlot?.player && onSelectPlayer
                ? () => {
                    if (selectedSlot.player) onSelectPlayer(selectedSlot.player);
                  }
                : undefined
            }
            onOpenCover={() => setShowCoverSheet(true)}
            onJumpToEditor={() =>
              slotEditorRef.current?.scrollIntoView({
                behavior: 'smooth',
                block: 'start',
              })
            }
          />

          <PitchPositionCoverSheet
            isOpen={showCoverSheet}
            onClose={() => setShowCoverSheet(false)}
            slot={selectedSlot}
            candidates={selectedSlotCoverCandidates}
            shortlistCandidates={selectedSlotShortlistCandidates}
            readOnly={effectiveLineupMode === 'bteam'}
            onSwapIntoSlot={(playerId) => {
              if (!selectedSlot || effectiveLineupMode === 'bteam') return;
              handleUpdateSlot(selectedSlot.slotId, { playerId });
            }}
            onSelectPlayer={onSelectPlayer}
            onAskAnalyst={onAskAnalyst}
          />

          {/* Swipeable 2-Row Matchday Bench Rail */}
          <PitchBenchRail
            benchEntries={benchEntries}
            selectedSlot={selectedSlot}
            readOnly={effectiveLineupMode === 'bteam'}
            onAssignToSelectedSlot={(playerId) => {
              if (!selectedSlot || effectiveLineupMode === 'bteam') return;
              handleUpdateSlot(selectedSlot.slotId, { playerId });
            }}
          />

          {/* 5-Lane Rest-Defence Corridor Status Bar (tappable on mobile) */}
          <div className="space-y-2">
            <div className="grid grid-cols-5 gap-1.5">
              {restDefenseMatrix.lanes.map((lane) => {
                const isActiveLane = selectedLaneName === lane.lane;
                const badgeCls =
                  lane.status === 'Secure'
                    ? 'border-emerald-500/35 bg-emerald-950/30 text-emerald-300'
                    : lane.status === 'Watch'
                      ? 'border-amber-500/35 bg-amber-950/30 text-amber-300'
                      : 'border-rose-500/45 bg-rose-950/40 text-rose-300';
                return (
                  <DisclosureButton
                    key={lane.lane}
                    expanded={isActiveLane}
                    controlsId={laneDetailPanelId}
                    onClick={() =>
                      setSelectedLaneName((curr) => (curr === lane.lane ? null : lane.lane))
                    }
                    title={lane.detail}
                    className={`rounded-lg border px-1.5 sm:px-2 py-1.5 text-center transition cursor-pointer ${badgeCls} ${
                      isActiveLane ? 'ring-2 ring-white/80' : ''
                    }`}
                  >
                    <div className="type-pitch-chip sm:text-2xs font-bold truncate">
                      {lane.lane}
                    </div>
                    <div className="type-pitch-chip sm:text-2xs">
                      {lane.status} ({lane.coverageCount})
                    </div>
                  </DisclosureButton>
                );
              })}
            </div>

            {selectedLaneName &&
              (() => {
                const lane = restDefenseMatrix.lanes.find((l) => l.lane === selectedLaneName);
                if (!lane) return null;
                return (
                  <div
                    id={laneDetailPanelId}
                    className="rounded-lg border border-slate-700 bg-slate-950/85 px-3 py-2 type-meta text-slate-200 flex items-center justify-between gap-2"
                  >
                    <div>
                      <strong className="text-emerald-300">{lane.lane}</strong>{' '}
                      <span className="font-mono text-slate-400">
                        ({lane.status} · {lane.coverageCount} covering)
                      </span>
                      : {lane.detail}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedLaneName(null)}
                      className="text-slate-400 hover:text-white type-meta font-semibold shrink-0 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                );
              })()}

            {restDefenseMatrix.alerts.length > 0 && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-950/25 px-3 py-2 space-y-1 type-meta text-rose-200">
                {restDefenseMatrix.alerts.map((alertText, idx) => (
                  <div key={idx} className="flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                    <span>{alertText}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Plain-English Rest Defence Guide */}
            {showRestDefenseGuide && (
              <div
                id={restDefenseGuideId}
                className="rounded-xl border border-emerald-500/25 bg-slate-950/85 p-3.5 space-y-2.5 text-xs text-slate-300"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-emerald-300 flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 shrink-0" />
                    Rest Defence Explained
                  </span>
                  <span className="type-meta text-slate-400">
                    Tap any player or lane above for details
                  </span>
                </div>
                <p className="type-body leading-relaxed text-slate-300">
                  <strong className="text-white">Rest Defence</strong> is the shape your team stays
                  in <em>while you have the ball</em> so you don&apos;t get caught on the
                  counter-attack the instant you lose possession. Your{' '}
                  <strong className="text-emerald-300">
                    {restDefenseMatrix.baseDefenderCount}-{restDefenseMatrix.pivotScreenCount} Base
                  </strong>{' '}
                  means {restDefenseMatrix.baseDefenderCount} deep defenders plus{' '}
                  {restDefenseMatrix.pivotScreenCount} holding/tucked screeners stay behind the
                  ball. <strong className="text-white">Transition Stability</strong> (
                  {restDefenseMatrix.stabilityScore}/100) scores how safely all 5 vertical lanes
                  (flanks, half-spaces &amp; centre) are covered on turnover.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 type-meta">
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-2.5 py-1.5">
                    <div className="font-bold text-emerald-300">Green Ring &amp; Dashed Shield</div>
                    <div className="text-slate-300 mt-0.5">
                      <strong>Base Anchors</strong> — stay behind the ball to stop counter-attacks
                      immediately.
                    </div>
                  </div>
                  <div className="rounded-lg border border-sky-500/30 bg-sky-950/20 px-2.5 py-1.5">
                    <div className="font-bold text-sky-300">Blue Ring</div>
                    <div className="text-slate-300 mt-0.5">
                      <strong>Shuttles</strong> — support attacks, then counter-press or sprint back
                      to plug gaps.
                    </div>
                  </div>
                  <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-2.5 py-1.5">
                    <div className="font-bold text-amber-300">Amber Ring</div>
                    <div className="text-slate-300 mt-0.5">
                      <strong>Outlets</strong> — stay high to pin opposition defenders and launch
                      fast breaks.
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Slot Role & Player Editor */}
        <div ref={slotEditorRef} className="lg:col-span-5 space-y-4 scroll-mt-20">
          {selectedSlot && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    SLOT: {selectedSlot.label} ({selectedSlot.positionGroup})
                  </span>
                  <SectionHeading
                    level={2}
                    scale="card"
                    className="text-slate-900 dark:text-slate-100"
                  >
                    {selectedSlot.player ? selectedSlot.player.name : 'Unassigned Slot'}
                  </SectionHeading>
                  {selectedSlot.player &&
                    (() => {
                      const dur = computeDurabilityProfile(selectedSlot.player);
                      return (
                        <div className="type-meta font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                          {dur.label} · {dur.summary}
                        </div>
                      );
                    })()}
                </div>
                {selectedSlot.player && (
                  <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 shrink-0">
                    Fit {selectedSlot.combinedFitPct}% (IP {selectedSlot.ipFitPct}% / OOP{' '}
                    {selectedSlot.oopFitPct}%)
                  </span>
                )}
              </div>

              {/* Full Rest-Defence Job Explanation for Selected Player */}
              {(() => {
                const selRestNode = restNodeMap.get(selectedSlot.slotId);
                if (!selRestNode) return null;
                const badgeCls =
                  selRestNode.category === 'BASE_ANCHOR'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : selRestNode.category === 'TRANSITION_SHUTTLE'
                      ? 'border-sky-500/35 bg-sky-500/10 text-sky-300'
                      : selRestNode.category === 'ATTACKING_OUTLET'
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                        : 'border-slate-700 bg-slate-900 text-slate-300';
                return (
                  <div className={`rounded-lg border px-3 py-2 type-meta space-y-0.5 ${badgeCls}`}>
                    <div className="font-bold">
                      Rest-Defence Job:{' '}
                      {selRestNode.categoryLabel.replace('Rest-Defense', 'Rest Defence')}
                    </div>
                    <p className="opacity-90 leading-relaxed">
                      {getRestDefenseRoleExplanation(
                        selRestNode.categoryLabel,
                        selRestNode.category,
                      )}
                    </p>
                  </div>
                );
              })()}

              {/* Player Override Selector */}
              <div className="space-y-1">
                <label
                  htmlFor="ip-slot-player"
                  className="block type-meta font-semibold text-slate-600 dark:text-slate-400"
                >
                  Assigned Player
                </label>
                <select
                  id="ip-slot-player"
                  disabled={effectiveLineupMode === 'bteam'}
                  value={selectedSlot.player?.id || ''}
                  onChange={(e) =>
                    handleUpdateSlot(selectedSlot.slotId, {
                      playerId: e.target.value || null,
                    })
                  }
                  className="w-full min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                >
                  <option value="">Auto-pick best fit</option>
                  {players.map((p) => {
                    const sc = evaluatePlayerForSlot(
                      p,
                      selectedSlot.positionGroup,
                      selectedSlot.ipRole,
                      selectedSlot.oopRole,
                      selectedSlot.flank,
                    );
                    const dur = computeDurabilityProfile(p);
                    const activeNextBan = (p.activeSuspensions || []).find((b) =>
                      isSuspensionActiveForCompetition(b, nextCompetitionName),
                    );
                    const otherCompBan = !activeNextBan
                      ? (p.activeSuspensions || [])[0]
                      : undefined;
                    const tag =
                      p.status === 'Injured'
                        ? ' [INJ]'
                        : activeNextBan
                          ? ' [BAN]'
                          : otherCompBan
                            ? otherCompBan.scope === 'cup'
                              ? ' [CUP-BAN]'
                              : ' [OTHER-BAN]'
                            : '';
                    return (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.position}) · {sc.combinedFitPct}% · Sta {dur.stamina}
                        {dur.sharpness !== null ? ` · Shp ${dur.sharpness}%` : ''}
                        {tag}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Separate IP Role Dropdown */}
              <div className="space-y-1">
                <label
                  htmlFor="ip-slot-ip-role"
                  className="block type-meta font-semibold text-emerald-700 dark:text-emerald-400"
                >
                  In-Possession (IP) Role — FM27 Pure Role
                </label>
                <select
                  id="ip-slot-ip-role"
                  value={selectedSlot.ipRole}
                  onChange={(e) =>
                    handleUpdateSlot(selectedSlot.slotId, {
                      ipRole: e.target.value,
                    })
                  }
                  className="w-full min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                >
                  {ipOptionsForSelected.map((r) => (
                    <option key={r.name} value={r.name}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Separate OOP Role Dropdown */}
              <div className="space-y-1">
                <label
                  htmlFor="ip-slot-oop-role"
                  className="block type-meta font-semibold text-sky-700 dark:text-sky-400"
                >
                  Out-of-Possession (OOP) Role — FM27 Pure Role
                </label>
                <select
                  id="ip-slot-oop-role"
                  value={selectedSlot.oopRole}
                  onChange={(e) =>
                    handleUpdateSlot(selectedSlot.slotId, {
                      oopRole: e.target.value,
                    })
                  }
                  className="w-full min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                >
                  {oopOptionsForSelected.map((r) => (
                    <option key={r.name} value={r.name}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Live Playbook v2.0 Guardrails Panel */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                <Shield className="w-4 h-4 text-emerald-500" />
                Playbook v2.0 Live Guardrails
              </div>
              <span className="type-meta font-mono text-slate-500">Avg Fit: {activeAvgFit}%</span>
            </div>

            {guardrails.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  All Playbook v2.0 rest-defence, wide OOP, central pivot, and fitness checks
                  passed.
                </span>
              </div>
            ) : (
              <div
                role="region"
                aria-label="Playbook guardrail warnings"
                tabIndex={0}
                className="space-y-2 max-h-48 overflow-y-auto pr-1"
              >
                {guardrails.map((alert) => (
                  <div
                    key={alert.id}
                    className={`p-2.5 rounded-lg border text-xs ${
                      alert.severity === 'error'
                        ? 'bg-rose-500/10 border-rose-500/40 text-rose-800 dark:text-rose-200'
                        : 'bg-amber-500/10 border-amber-500/40 text-amber-900 dark:text-amber-200'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{alert.title}</span>
                    </div>
                    <p className="mt-0.5 type-body opacity-90">{alert.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
