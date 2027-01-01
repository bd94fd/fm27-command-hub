/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useInlineConfirm } from '../hooks/useInlineConfirm';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import {
  computeAnchoredPopoverCoords,
  type AnchoredPopoverCoords,
} from '../hooks/useAnchoredPopover';
import { usePopoverDialog } from '../hooks/usePopoverDialog';
import { DisclosureButton } from './DisclosureButton';
import { StatusBanner } from './StatusBanner';
import { CHART_COLORS } from '../design/chartTokens';
import { MobileViewLensPicker } from './mobile/MobileViewLensPicker';
import { ToggleButton } from './ToggleButton';
import { VERIFIED_FM27_PATCH_LABEL } from '../data/fm27GuidanceRegistry';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { getRoleFitTone } from '../design/statusTokens';
import { ActionButton, PrimaryButton } from './ui/PrimaryButton';
import { ArmedConfirmButton } from './ui/ArmedConfirmButton';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronUp,
  CircleDot,
  Copy,
  Grid3X3,
  HelpCircle,
  Pencil,
  RefreshCw,
  RotateCcw,
  Share2,
  Shield,
  SlidersHorizontal,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import { PlayerRecord } from '../types/fm27';
import { ActiveSuspensionRecord, DeepTacticRecord, RecruitmentTarget } from '../types/fmSave';
import {
  IN_POSSESSION_ROLES,
  OUT_OF_POSSESSION_ROLES,
  isRoleEligibleForPositionGroup,
} from '../utils/fm27RoleMatcher';
import { captureEvent } from '../utils/telemetry';
import {
  type BestXiResult,
  buildLineupFromSavedTactic,
  buildSuspensionLookup,
  computeDurabilityProfile,
  evaluatePlayerForSlot,
  FORMATION_PRESET_KEYS,
  FORMATION_PRESETS,
  FormationPresetKey,
  formatSuspensionRemaining,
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
  type PresetTeamInstructions,
} from '../services/fmStorage';
import {
  buildSwappedCustomSlots,
  resolveActiveSavedTacticIndex,
} from '../utils/pitchTacticHelpers';
import {
  analyzeRestDefenseMatrix,
  buildRestDefensePolygonPoints,
  getRestDefenseRoleExplanation,
  type PitchPhaseMode,
  type RestDefenseAnalysis,
  type RestDefenseSlotNode,
} from '../utils/restDefenseEngine';
import {
  applyGamePhaseToNodes,
  buildCombinedTransitionVectors,
  buildOpponentMarkers,
  countOpponentsInLane,
  DEFAULT_BALL_POSITION,
  ENGAGE_LINE_Y,
  GAME_PHASE_STAGES,
  getBallPresetYForStage,
  OPPONENT_BLOCK_HEIGHTS,
  OPPONENT_FORMATION_PRESETS,
  resolveLineOfEngagementFromInstructions,
  resolvePressingIntensityFromInstructions,
  resolveStageFromBallY,
  simulateBallPhaseScene,
  type BallPosition,
  type GamePhaseStage,
  type OpponentBlockHeight,
  type OpponentFormationKey,
  type OpponentMarker,
  type PressingIntensityLevel,
} from '../utils/pitchOverlayEngine';
import { buildRoleWeightKey } from '../utils/roleAttributeFit';
import { useRoleWeightProfiles } from '../hooks/useRoleWeightProfiles';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { LazyBoundary, OverlayBoundary } from './LazyBoundary';
import {
  buildBenchRailPlayers,
  formatMobileSurname,
  resolveMobilePitchCoordinates,
} from '../utils/mobilePitchLayout';
import {
  buildPitchTileLensBadge,
  findPositionCoverPlayers,
  type PitchLensMode,
  type PitchPhaseToggle,
} from '../utils/pitchLensHelpers';
import { useCurrency } from '../context/CurrencyContext';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { PitchInspectStrip } from './PitchInspectStrip';
import { PitchBenchRail } from './PitchBenchRail';
import { PresetTeamInstructionsEditor } from './pitch/PresetTeamInstructionsEditor';
import { PreMatchDiagnosticsPanel } from './pitch/PreMatchDiagnosticsPanel';

const PitchPositionCoverSheet = createRetryableLazy(
  () =>
    import('./pitch/PitchPositionCoverSheet').then((m) => ({
      default: m.PitchPositionCoverSheet,
    })),
  'InteractivePitchBuilder:PitchPositionCoverSheet',
);
const FormationFitRetrainingDrawer = createRetryableLazy(
  () =>
    import('./pitch/FormationFitRetrainingDrawer').then((m) => ({
      default: m.FormationFitRetrainingDrawer,
    })),
  'InteractivePitchBuilder:FormationFitRetrainingDrawer',
);
const RoleWeightEditorDrawer = createRetryableLazy(
  () =>
    import('./pitch/RoleWeightEditorDrawer').then((m) => ({
      default: m.RoleWeightEditorDrawer,
    })),
  'InteractivePitchBuilder:RoleWeightEditorDrawer',
);
import {
  DEFAULT_PRESET_MENTALITY,
  EMPTY_PRESET_TEAM_INSTRUCTIONS,
  evaluateTacticalSynergy,
  extractPresetInstructionsFromSavedTactic,
  normalizeSolvedSlotsToSynergySlots,
} from '../utils/tacticalSynergyEngine';
import { feedback } from '../utils/feedbackBus';

export interface PlaybookGuardrailAlert {
  id: string;
  severity: 'error' | 'warning';
  category: 'rest-defence' | 'wide-oop' | 'central-pivot' | 'availability';
  title: string;
  detail: string;
}

const HIGH_IP_FULLBACK_ROLES = new Set([
  'wing-back',
  'advanced wing-back',
  'playmaking wing-back',
  'inside wing-back',
]);

const HOLDING_PIVOT_IP_ROLES = new Set([
  'defensive midfielder',
  'half-back',
  'deep-lying playmaker',
]);

const HOLDING_PIVOT_OOP_ROLES = new Set([
  'screening defensive midfielder',
  'dropping defensive midfielder',
  'screening central midfielder',
]);

/**
 * Evaluates tactical guardrails on the active 11 slots.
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
        title: `${VERIFIED_FM27_PATCH_LABEL} Wide OOP Overload (${wide.label})`,
        detail: fbIsAttacking
          ? `${wide.label} is set to Wide Outlet Winger OOP on the same flank as attacking ${sameFlankFb?.label} (${sameFlankFb?.ipRole}). Switch ${wide.label} to Tracking Winger OOP to prevent 2v1 flank overloads.`
          : `${wide.label} is set to Wide Outlet Winger OOP. Tactical guardrails recommend Tracking Winger OOP to protect full-backs against overlapping opponents.`,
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
      const duration = formatSuspensionRemaining(ban.matchesRemaining, '');
      const banPrefix = duration ? `Banned for ${duration}` : 'Active ban';
      alerts.push({
        id: `ban-${slot.slotId}`,
        severity: 'error',
        category: 'availability',
        title: `${slot.label}: ${p.name} is SUSPENDED`,
        detail: `${banPrefix} (${ban.competitionName} · ${ban.reason}). Replace before matchday.`,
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
    if (durability.isInjuryProne && durability.stamina !== null && durability.stamina <= 11) {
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
  onUpdateTacticPresetInstructions?: (
    presetId: string,
    update: { mentality?: string; teamInstructions?: PresetTeamInstructions },
  ) => void;
  applyToAnalystOnly: boolean;
  sandboxDraftChangeCount?: number;
  onCommitSandboxDraft?: () => void;
  onDiscardSandboxDraft?: () => void;
  onChangeShape: (shape: FormationPresetKey) => void;
  onChangeCustomSlots: (slots: PersistedCustomSlot[]) => void;
  onChangeApplyToAnalystOnly: (val: boolean) => void;
  onSolvedLineupChange?: (slots: SolvedSlot[]) => void;
  preSolvedResult?: BestXiResult | null;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onAskAnalyst?: (prompt: string) => void;
  onOpenShareTactics?: () => void;
  onOpenFullShortlistForSlot?: (slot: SolvedSlot) => void;
}

const PRESET_KEYS: readonly FormationPresetKey[] = FORMATION_PRESET_KEYS;

const TOUCH_DRAG_THRESHOLD_PX = 10;
const TOUCH_DRAG_HOLD_MS = 220;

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
    .replace(/\bInside Full-Back\b/gi, 'Inside FB')
    .replace(/\bInside Wing-Back\b/gi, 'Inside WB')
    .replace(/\bHolding Full-Back\b/gi, 'Holding FB')
    .replace(/\bHolding Wing-Back\b/gi, 'Holding WB');
}

function lensBadgeToneClass(
  tone: 'emerald' | 'sky' | 'amber' | 'rose' | 'purple' | 'slate',
  isSelected: boolean,
): string {
  if (isSelected) return 'bg-emerald-700/20 text-slate-950';
  if (tone === 'emerald') return 'bg-emerald-500/20 text-emerald-300';
  if (tone === 'sky') return 'bg-sky-500/20 text-sky-300';
  if (tone === 'amber') return 'bg-amber-500/20 text-amber-300';
  if (tone === 'rose') return 'bg-rose-500/25 text-rose-200';
  if (tone === 'purple') return 'bg-sky-500/25 text-sky-200';
  return 'bg-slate-800 text-slate-300';
}

function computePitchSceneState(
  nodes: RestDefenseSlotNode[],
  baseOpponentMarkers: OpponentMarker[],
  ballSimEnabled: boolean,
  ball: BallPosition,
  mode: PitchPhaseMode,
  stage: GamePhaseStage,
  lineOfEngagement: ReturnType<typeof resolveLineOfEngagementFromInstructions>,
  pressingIntensity: PressingIntensityLevel,
) {
  const ballSimScene = ballSimEnabled
    ? simulateBallPhaseScene(nodes, baseOpponentMarkers, {
        ball,
        mode,
        lineOfEngagement,
        pressingIntensity,
      })
    : null;
  const phaseAdjustedCoords = ballSimScene
    ? ballSimScene.adjustedCoords
    : applyGamePhaseToNodes(nodes, stage);
  return {
    ballSimScene,
    phaseAdjustedCoords,
    phaseCoordsMap: new Map(phaseAdjustedCoords.map((c) => [c.slotId, c])),
    combinedTransitionVectors: buildCombinedTransitionVectors(phaseAdjustedCoords, nodes),
    opponentMarkers: ballSimScene ? ballSimScene.opponentMarkers : baseOpponentMarkers,
  };
}

export interface PitchCanvasLayerHandle {
  setStagePreset: (stage: GamePhaseStage) => void;
  resetBall: () => void;
}

export interface PitchCanvasLayerProps {
  ref?: React.Ref<PitchCanvasLayerHandle>;
  activeShape: FormationPresetKey;
  activeTacticPresetId: string;
  selectedSavedTacticIndex: number;
  activeSlots: SolvedSlot[];
  selectedSlotId: string | undefined;
  restDefenseMatrix: RestDefenseAnalysis;
  restNodeMap: ReadonlyMap<string, RestDefenseSlotNode>;
  baseOpponentMarkers: OpponentMarker[];
  pitchPhaseMode: PitchPhaseMode;
  phaseToggle: PitchPhaseToggle;
  pitchLens: PitchLensMode;
  gamePhaseStage: GamePhaseStage;
  ballSimEnabled: boolean;
  showZoneOverloadGrid: boolean;
  showOpponentOverlay: boolean;
  ballLineOfEngagement: ReturnType<typeof resolveLineOfEngagementFromInstructions>;
  ballPressingIntensity: PressingIntensityLevel;
  effectiveLineupMode: 'save' | 'custom' | 'best' | 'bteam';
  swapMode: boolean;
  swapSourceSlotId: string | null;
  activeSuspensions: ActiveSuspensionRecord[];
  nextCompetitionName: string | null;
  slotHasCustomWeights: (slot: SolvedSlot | undefined) => boolean;
  onSelectSlot: (slotId: string) => void;
  onSetSwapSourceSlotId: (slotId: string | null) => void;
  onSwapSlots: (sourceSlotId: string, targetSlotId: string) => void;
  onStageChange: (stage: GamePhaseStage) => void;
  onBallSettled: (pos: BallPosition) => void;
}

/**
 * Memoized interactive pitch canvas, SVG tactical overlays, player node layer,
 * and draggable simulation ball token (R752). Isolates high-frequency `ballPos`
 * drag state so continuous ball dragging never re-renders `InteractivePitchBuilder`
 * or sibling panels while staying within one game phase stage.
 */
export const PitchCanvasLayer: React.NamedExoticComponent<PitchCanvasLayerProps> = React.memo(
  function PitchCanvasLayer({
    ref,
    activeShape,
    activeTacticPresetId,
    selectedSavedTacticIndex,
    activeSlots,
    selectedSlotId,
    restDefenseMatrix,
    restNodeMap,
    baseOpponentMarkers,
    pitchPhaseMode,
    phaseToggle,
    pitchLens,
    gamePhaseStage,
    ballSimEnabled,
    showZoneOverloadGrid,
    showOpponentOverlay,
    ballLineOfEngagement,
    ballPressingIntensity,
    effectiveLineupMode,
    swapMode,
    swapSourceSlotId,
    activeSuspensions,
    nextCompetitionName,
    slotHasCustomWeights,
    onSelectSlot,
    onSetSwapSourceSlotId,
    onSwapSlots,
    onStageChange,
    onBallSettled,
  }) {
    const [ballPos, setBallPos] = useState<BallPosition>(DEFAULT_BALL_POSITION);
    const ballPosRef = useRef<BallPosition>(DEFAULT_BALL_POSITION);
    const [isDraggingBall, setIsDraggingBall] = useState(false);
    const isDraggingBallRef = useRef(false);
    const cachedRectRef = useRef<DOMRect | null>(null);
    const pendingDragPointRef = useRef<{ clientX: number; clientY: number } | null>(null);
    const dragRafIdRef = useRef<number | null>(null);
    const lastNotifiedStageRef = useRef<GamePhaseStage>(gamePhaseStage);

    useEffect(() => {
      lastNotifiedStageRef.current = gamePhaseStage;
    }, [gamePhaseStage]);

    const [dragSourceSlotId, setDragSourceSlotId] = useState<string | null>(null);
    const [dragOverSlotId, setDragOverSlotId] = useState<string | null>(null);
    const [pointerDragPreview, setPointerDragPreview] = useState<{
      slotId: string;
      x: number;
      y: number;
    } | null>(null);
    const pointerDragRef = useRef<{
      slotId: string;
      pointerId: number;
      startX: number;
      startY: number;
      active: boolean;
      holdTimer: ReturnType<typeof setTimeout> | null;
      targetEl: HTMLElement | null;
    } | null>(null);
    const suppressNextClickRef = useRef(false);

    const canvasIdPrefix = useId();
    const oopArrowMarkerId = `${canvasIdPrefix}-oop-arrow`;
    const ballPresserArrowId = `${canvasIdPrefix}-presser-arrow`;
    const pitchCanvasRef = useRef<HTMLDivElement | null>(null);

    const [isCompactPitch, setIsCompactPitch] = useState<boolean>(() =>
      typeof window !== 'undefined' ? window.innerWidth < 640 : false,
    );
    const [isNarrowMobilePitch, setIsNarrowMobilePitch] = useState<boolean>(() =>
      typeof window !== 'undefined' ? window.innerWidth < 360 : false,
    );
    const [rootFontPx, setRootFontPx] = useState<number>(() => {
      if (
        typeof window !== 'undefined' &&
        typeof window.getComputedStyle === 'function' &&
        typeof document !== 'undefined' &&
        document.documentElement
      ) {
        const parsed = parseFloat(window.getComputedStyle(document.documentElement).fontSize);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
      return 16;
    });
    const [pitchCanvasSize, setPitchCanvasSize] = useState<{
      width: number;
      height: number;
    } | null>(null);

    const clearPointerDrag = useCallback(() => {
      const current = pointerDragRef.current;
      if (current) {
        if (current.holdTimer !== null) {
          clearTimeout(current.holdTimer);
        }
        if (current.targetEl && current.targetEl.hasPointerCapture?.(current.pointerId)) {
          try {
            current.targetEl.releasePointerCapture(current.pointerId);
          } catch {
            // Ignore release errors when pointer is already detached.
          }
        }
      }
      pointerDragRef.current = null;
      setPointerDragPreview(null);
      setDragSourceSlotId(null);
      setDragOverSlotId(null);
    }, []);

    useEffect(() => clearPointerDrag, [clearPointerDrag]);

    useEffect(() => {
      clearPointerDrag();
    }, [activeShape, activeTacticPresetId, selectedSavedTacticIndex, clearPointerDrag]);

    const cancelPendingBallDragFrame = useCallback(() => {
      if (dragRafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(dragRafIdRef.current);
      }
      dragRafIdRef.current = null;
      pendingDragPointRef.current = null;
    }, []);

    useEffect(() => {
      const readRootFontSize = () => {
        if (
          typeof window !== 'undefined' &&
          typeof window.getComputedStyle === 'function' &&
          typeof document !== 'undefined' &&
          document.documentElement
        ) {
          const parsed = parseFloat(window.getComputedStyle(document.documentElement).fontSize);
          if (Number.isFinite(parsed) && parsed > 0) {
            setRootFontPx((prev) => (prev === parsed ? prev : parsed));
          }
        }
      };
      const handleResize = () => {
        cachedRectRef.current = null;
        readRootFontSize();
      };
      readRootFontSize();
      if (typeof window !== 'undefined') {
        window.addEventListener('resize', handleResize);
      }
      return () => {
        if (typeof window !== 'undefined') {
          window.removeEventListener('resize', handleResize);
        }
        cancelPendingBallDragFrame();
        cachedRectRef.current = null;
      };
    }, [cancelPendingBallDragFrame]);

    useEffect(() => {
      if (swapMode && isDraggingBallRef.current) {
        cancelPendingBallDragFrame();
        cachedRectRef.current = null;
        isDraggingBallRef.current = false;
        setIsDraggingBall(false);
      }
    }, [swapMode, cancelPendingBallDragFrame]);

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

    const applyBallPosition = useCallback(
      (nextX: number, nextY: number, settle: boolean) => {
        const clampedX = Math.max(6, Math.min(94, Math.round(nextX)));
        const clampedY = Math.max(6, Math.min(94, Math.round(nextY)));
        const prev = ballPosRef.current;
        const changed = prev.x !== clampedX || prev.y !== clampedY;
        const nextPos = changed ? { x: clampedX, y: clampedY } : prev;
        if (changed) {
          ballPosRef.current = nextPos;
          setBallPos(nextPos);
          const nextStage = resolveStageFromBallY(clampedY);
          if (nextStage !== lastNotifiedStageRef.current) {
            lastNotifiedStageRef.current = nextStage;
            onStageChange(nextStage);
          }
        }
        if (settle) {
          onBallSettled(nextPos);
        }
      },
      [onStageChange, onBallSettled],
    );

    const applyBallClientPoint = useCallback(
      (clientX: number, clientY: number, settle: boolean) => {
        const rect =
          cachedRectRef.current ?? pitchCanvasRef.current?.getBoundingClientRect() ?? null;
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        const pctX = ((clientX - rect.left) / rect.width) * 100;
        const pctY = ((clientY - rect.top) / rect.height) * 100;
        applyBallPosition(pctX, pctY, settle);
      },
      [applyBallPosition],
    );

    const finishBallDrag = useCallback(
      (flushPending: boolean) => {
        const pending = pendingDragPointRef.current;
        cancelPendingBallDragFrame();
        if (flushPending && pending) {
          applyBallClientPoint(pending.clientX, pending.clientY, false);
        }
        cachedRectRef.current = null;
        isDraggingBallRef.current = false;
        setIsDraggingBall(false);
        onBallSettled(ballPosRef.current);
      },
      [applyBallClientPoint, cancelPendingBallDragFrame, onBallSettled],
    );

    useImperativeHandle(
      ref,
      () => ({
        setStagePreset: (stage: GamePhaseStage) => {
          const targetY = getBallPresetYForStage(stage);
          lastNotifiedStageRef.current = stage;
          applyBallPosition(ballPosRef.current.x, targetY, true);
        },
        resetBall: () => {
          applyBallPosition(DEFAULT_BALL_POSITION.x, DEFAULT_BALL_POSITION.y, true);
        },
      }),
      [applyBallPosition],
    );

    const handleBallKeyDown = useCallback(
      (event: React.KeyboardEvent<HTMLButtonElement>) => {
        if (swapMode) return;
        const step = event.shiftKey ? 10 : 5;
        const current = ballPosRef.current;
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          applyBallPosition(current.x, current.y - step, true);
        } else if (event.key === 'ArrowDown') {
          event.preventDefault();
          applyBallPosition(current.x, current.y + step, true);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          applyBallPosition(current.x - step, current.y, true);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          applyBallPosition(current.x + step, current.y, true);
        } else if (event.key === 'Home' || event.key === '0') {
          event.preventDefault();
          applyBallPosition(DEFAULT_BALL_POSITION.x, DEFAULT_BALL_POSITION.y, true);
        }
      },
      [swapMode, applyBallPosition],
    );

    const { ballSimScene, phaseCoordsMap, combinedTransitionVectors, opponentMarkers } = useMemo(
      () =>
        computePitchSceneState(
          restDefenseMatrix.nodes,
          baseOpponentMarkers,
          ballSimEnabled,
          ballPos,
          pitchPhaseMode,
          gamePhaseStage,
          ballLineOfEngagement,
          ballPressingIntensity,
        ),
      [
        restDefenseMatrix.nodes,
        baseOpponentMarkers,
        ballSimEnabled,
        ballPos,
        pitchPhaseMode,
        gamePhaseStage,
        ballLineOfEngagement,
        ballPressingIntensity,
      ],
    );

    const freeOpponentIdSet = useMemo(
      () => new Set((ballSimScene?.freeOpponents ?? []).map((fo) => fo.opponentId)),
      [ballSimScene],
    );

    const mobileNodeWidthPx = isNarrowMobilePitch ? 60 : 66;
    const isZoomedCompactPitch = isCompactPitch && rootFontPx >= 24;

    const mobilePitchCoords = useMemo(() => {
      if (!isCompactPitch) return null;
      const rawCoords = activeSlots.map((slot) => {
        const adj = phaseCoordsMap.get(slot.slotId);
        const x =
          pitchPhaseMode === 'ip' || pitchPhaseMode === 'combined'
            ? (adj?.ipX ?? slot.x)
            : pitchPhaseMode === 'oop'
              ? (adj?.oopX ?? slot.x)
              : (adj?.restX ?? slot.x);
        const y =
          pitchPhaseMode === 'ip' || pitchPhaseMode === 'combined'
            ? (adj?.ipY ?? slot.y)
            : pitchPhaseMode === 'oop'
              ? (adj?.oopY ?? slot.y)
              : (adj?.restY ?? slot.y);
        return { slotId: slot.slotId, x, y };
      });
      const rootFontScale = Number.isFinite(rootFontPx) && rootFontPx > 0 ? rootFontPx / 16 : 1;
      const baseNodeHeightPx = isZoomedCompactPitch ? 70 : 56;
      const fallbackPitchHeightPx = Math.round((isZoomedCompactPitch ? 672 : 470) * rootFontScale);
      return resolveMobilePitchCoordinates(rawCoords, {
        pitchWidthPx: pitchCanvasSize?.width ?? (isNarrowMobilePitch ? 270 : 340),
        pitchHeightPx: pitchCanvasSize?.height ?? fallbackPitchHeightPx,
        nodeWidthPx: mobileNodeWidthPx,
        nodeHeightPx: Math.round(baseNodeHeightPx * rootFontScale),
        minGapPx: 4,
      });
    }, [
      isCompactPitch,
      isZoomedCompactPitch,
      rootFontPx,
      activeSlots,
      phaseCoordsMap,
      pitchPhaseMode,
      pitchCanvasSize,
      isNarrowMobilePitch,
      mobileNodeWidthPx,
    ]);

    const phaseAdjustedBasePolygonPoints = useMemo(() => {
      const baseVertices = restDefenseMatrix.nodes
        .filter((node) => node.category === 'BASE_ANCHOR')
        .map((node) => {
          const compactCoord = isCompactPitch ? mobilePitchCoords?.get(node.slotId) : undefined;
          if (compactCoord) {
            return { x: compactCoord.x, y: compactCoord.y };
          }
          const adjCoords = phaseCoordsMap.get(node.slotId);
          return {
            x: adjCoords?.restX ?? node.restX,
            y: adjCoords?.restY ?? node.restY,
          };
        });
      return buildRestDefensePolygonPoints(baseVertices);
    }, [restDefenseMatrix.nodes, isCompactPitch, mobilePitchCoords, phaseCoordsMap]);

    const findPitchSlotAtPoint = useCallback((clientX: number, clientY: number): string | null => {
      const canvas = pitchCanvasRef.current;
      if (!canvas) return null;
      const hitPadPx = 6;
      const nodes = canvas.querySelectorAll<HTMLElement>('[data-pitch-slot-id]');
      for (const node of nodes) {
        const rect = node.getBoundingClientRect();
        if (
          clientX >= rect.left - hitPadPx &&
          clientX <= rect.right + hitPadPx &&
          clientY >= rect.top - hitPadPx &&
          clientY <= rect.bottom + hitPadPx
        ) {
          return node.dataset.pitchSlotId ?? null;
        }
      }
      return null;
    }, []);

    const computeCanvasRelativePoint = useCallback(
      (clientX: number, clientY: number): { x: number; y: number } | null => {
        const canvas = pitchCanvasRef.current;
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        return {
          x: Math.max(24, Math.min(rect.width - 24, clientX - rect.left)),
          y: Math.max(24, Math.min(rect.height - 24, clientY - rect.top)),
        };
      },
      [],
    );

    const activateTouchDrag = useCallback(
      (clientX: number, clientY: number) => {
        const current = pointerDragRef.current;
        if (!current || current.active) return;
        if (current.holdTimer !== null) {
          clearTimeout(current.holdTimer);
          current.holdTimer = null;
        }
        current.active = true;
        try {
          current.targetEl?.setPointerCapture?.(current.pointerId);
        } catch {
          // Ignore capture errors on synthetic pointer events.
        }
        setDragSourceSlotId(current.slotId);
        const pt = computeCanvasRelativePoint(clientX, clientY);
        if (pt) {
          setPointerDragPreview({ slotId: current.slotId, x: pt.x, y: pt.y });
        }
      },
      [computeCanvasRelativePoint],
    );

    const handleTilePointerDown = (
      event: React.PointerEvent<HTMLButtonElement>,
      slotId: string,
    ) => {
      if (effectiveLineupMode === 'bteam') return;
      if (event.pointerType === 'mouse' || !event.isPrimary) return;
      clearPointerDrag();
      const startX = event.clientX;
      const startY = event.clientY;
      const holdTimer = setTimeout(() => {
        activateTouchDrag(startX, startY);
      }, TOUCH_DRAG_HOLD_MS);
      pointerDragRef.current = {
        slotId,
        pointerId: event.pointerId,
        startX,
        startY,
        active: false,
        holdTimer,
        targetEl: event.currentTarget,
      };
    };

    const handleTilePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
      const current = pointerDragRef.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (!current.active) {
        const dist = Math.hypot(event.clientX - current.startX, event.clientY - current.startY);
        if (dist >= TOUCH_DRAG_THRESHOLD_PX) {
          activateTouchDrag(event.clientX, event.clientY);
        } else {
          return;
        }
      }
      const pt = computeCanvasRelativePoint(event.clientX, event.clientY);
      if (pt) {
        setPointerDragPreview({ slotId: current.slotId, x: pt.x, y: pt.y });
      }
      const hoveredSlotId = findPitchSlotAtPoint(event.clientX, event.clientY);
      const nextOver = hoveredSlotId && hoveredSlotId !== current.slotId ? hoveredSlotId : null;
      if (dragOverSlotId !== nextOver) {
        setDragOverSlotId(nextOver);
      }
    };

    const handleTilePointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
      const current = pointerDragRef.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (!current.active) {
        if (current.holdTimer !== null) {
          clearTimeout(current.holdTimer);
        }
        pointerDragRef.current = null;
        return;
      }
      suppressNextClickRef.current = true;
      setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 80);
      const dropTarget = findPitchSlotAtPoint(event.clientX, event.clientY) ?? dragOverSlotId;
      const sourceSlotId = current.slotId;
      clearPointerDrag();
      if (dropTarget && dropTarget !== sourceSlotId) {
        onSwapSlots(sourceSlotId, dropTarget);
      }
    };

    const handleTilePointerCancel = (event: React.PointerEvent<HTMLButtonElement>) => {
      const current = pointerDragRef.current;
      if (!current || current.pointerId !== event.pointerId) return;
      clearPointerDrag();
    };

    return (
      <div>
        <div
          ref={pitchCanvasRef}
          data-swipe-ignore="true"
          onClick={(event) => {
            if (!ballSimEnabled || swapMode) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest('[data-pitch-slot-id],[data-testid="pitch-ball-token"]')) {
              return;
            }
            applyBallClientPoint(event.clientX, event.clientY, true);
          }}
          className={`relative overflow-hidden border border-emerald-700/40 bg-linear-to-b from-emerald-950 via-emerald-900 to-emerald-950 ${
            isZoomedCompactPitch ? 'min-h-[42rem]' : 'min-h-[30rem]'
          } select-none ${ballSimEnabled && ballSimScene ? 'rounded-t-xl' : 'rounded-xl'}`}
        >
          {/* Floating Touch Drag-and-Swap Status Pill (zero layout shift during drag) */}
          {pointerDragPreview && (
            <div
              role="status"
              className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-900/95 border border-emerald-400/60 text-emerald-200 text-xs font-semibold shadow-lg whitespace-nowrap"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
              <span>
                Dragging{' '}
                {activeSlots.find((s) => s.slotId === pointerDragPreview.slotId)?.label ??
                  pointerDragPreview.slotId}{' '}
                — drop to swap
              </span>
            </div>
          )}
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
              aria-hidden="true"
              focusable="false"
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
              {phaseAdjustedBasePolygonPoints.length >= 3 && (
                <polygon
                  data-testid="rest-defense-base-polygon"
                  points={phaseAdjustedBasePolygonPoints.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                  fill="rgba(16, 185, 129, 0.22)"
                  stroke={CHART_COLORS.emerald[400]}
                  strokeWidth={0.7}
                  strokeDasharray="1.8 1.2"
                />
              )}
            </svg>
          )}

          {/* Combined IP-to-OOP Transition Vectors SVG Overlay */}
          {pitchPhaseMode === 'combined' && (
            <svg
              aria-hidden="true"
              focusable="false"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              data-testid="combined-transition-svg"
              className="absolute inset-0 w-full h-full pointer-events-none z-0"
            >
              <defs>
                <marker
                  id={oopArrowMarkerId}
                  viewBox="0 0 10 10"
                  refX="7"
                  refY="5"
                  markerWidth="4.5"
                  markerHeight="4.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill={CHART_COLORS.sky[400]} />
                </marker>
              </defs>
              {combinedTransitionVectors.map((vec) => {
                if (!vec.hasShift) return null;
                const isVecSelected = selectedSlotId === vec.slotId;
                const compactStart = isCompactPitch
                  ? mobilePitchCoords?.get(vec.slotId)
                  : undefined;
                const x1 = compactStart?.x ?? vec.fromX;
                const y1 = compactStart?.y ?? vec.fromY;
                return (
                  <line
                    key={`vec-${vec.slotId}`}
                    x1={x1}
                    y1={y1}
                    x2={vec.toX}
                    y2={vec.toY}
                    stroke={CHART_COLORS.sky[400]}
                    strokeWidth={isVecSelected ? 0.95 : 0.65}
                    strokeDasharray="1.8 1.4"
                    opacity={isVecSelected ? 0.95 : 0.65}
                    markerEnd={`url(#${oopArrowMarkerId})`}
                  />
                );
              })}
            </svg>
          )}

          {/* 5x3 (15-Zone) Ball-Sim Overload Grid Overlay */}
          {ballSimEnabled && showZoneOverloadGrid && ballSimScene && (
            <div
              data-testid="pitch-zone-overload-grid"
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none z-0 grid grid-cols-5 grid-rows-3"
            >
              {ballSimScene.zoneOverloads.map((zone) => {
                const toneClass =
                  zone.diff > 0
                    ? 'bg-emerald-500/15 border-emerald-400/25 text-emerald-200'
                    : zone.diff < 0
                      ? 'bg-rose-500/15 border-rose-400/25 text-rose-200'
                      : 'bg-transparent border-emerald-400/15 text-slate-300';
                const badgeAnchorClass =
                  zone.zoneIndex === 2 || (zone.zoneIndex >= 5 && zone.zoneIndex !== 9)
                    ? 'items-end justify-start'
                    : 'items-start justify-end';
                return (
                  <div
                    key={zone.zoneIndex}
                    data-zone-id={`z-${zone.zoneIndex}`}
                    className={`border flex ${badgeAnchorClass} p-1 ${toneClass}`}
                  >
                    <span className="rounded-md px-1 py-px bg-slate-900 font-mono type-pitch-chip font-bold tabular-nums">
                      {zone.teamCount}-{zone.oppCount}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Ball-Sim Passing Lanes, OOP Line of Engagement & Presser Step-Out SVG */}
          {ballSimEnabled && ballSimScene && (
            <svg
              aria-hidden="true"
              focusable="false"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              data-testid="ball-sim-svg"
              className="absolute inset-0 w-full h-full pointer-events-none z-[4]"
            >
              <defs>
                <marker
                  id={ballPresserArrowId}
                  viewBox="0 0 10 10"
                  refX="7"
                  refY="5"
                  markerWidth="4.5"
                  markerHeight="4.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill={CHART_COLORS.amber[500]} />
                </marker>
              </defs>

              {/* Open vs Blocked Passing Lanes in IP / Combined */}
              {pitchPhaseMode !== 'oop' &&
                ballSimScene.passingLanes.map((lane) => (
                  <line
                    key={`lane-${lane.fromSlotId}-${lane.toSlotId}`}
                    data-passing-lane-status={lane.blocked ? 'blocked' : 'open'}
                    x1={lane.fromX}
                    y1={lane.fromY}
                    x2={lane.toX}
                    y2={lane.toY}
                    stroke={lane.blocked ? CHART_COLORS.rose[400] : CHART_COLORS.emerald[400]}
                    strokeWidth={lane.blocked ? 0.55 : 0.75}
                    strokeDasharray={lane.blocked ? '1.2 1.2' : '2.2 1.2'}
                    opacity={lane.blocked ? 0.65 : 0.85}
                  />
                ))}

              {/* OOP Line of Engagement & Presser Step-Out */}
              {pitchPhaseMode === 'oop' && (
                <>
                  <line
                    data-testid="ball-sim-loe-line"
                    x1={2}
                    y1={ENGAGE_LINE_Y[ballLineOfEngagement]}
                    x2={98}
                    y2={ENGAGE_LINE_Y[ballLineOfEngagement]}
                    stroke={CHART_COLORS.sky[400]}
                    strokeWidth={0.55}
                    strokeDasharray="2.5 1.5"
                    opacity={0.75}
                  />
                  {ballSimScene.presserStepOut && (
                    <line
                      data-testid="ball-sim-presser-vector"
                      x1={ballSimScene.presserStepOut.fromX}
                      y1={ballSimScene.presserStepOut.fromY}
                      x2={ballSimScene.presserStepOut.toX}
                      y2={ballSimScene.presserStepOut.toY}
                      stroke={CHART_COLORS.amber[500]}
                      strokeWidth={0.85}
                      strokeDasharray="1.8 1.2"
                      markerEnd={`url(#${ballPresserArrowId})`}
                    />
                  )}
                </>
              )}
            </svg>
          )}

          {/* Inverted Opponent Block Markers (non-interactive layer beneath user tiles) */}
          {showOpponentOverlay && (
            <div
              data-testid="opponent-overlay-layer"
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none z-0"
            >
              {opponentMarkers.map((marker) => {
                const isFreeOpponent = ballSimEnabled && freeOpponentIdSet.has(marker.id);
                return (
                  <div
                    key={marker.id}
                    data-opponent-marker={marker.id}
                    data-free-opponent={isFreeOpponent ? 'true' : undefined}
                    style={{ left: `${marker.x}%`, top: `${marker.y}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border flex items-center justify-center type-pitch-chip font-mono font-bold ${
                      isFreeOpponent
                        ? 'border-amber-400 bg-rose-950/75 text-amber-200 ring-4 ring-amber-400/45 shadow-lg'
                        : 'border-rose-400 bg-rose-950/35 text-rose-200'
                    }`}
                  >
                    {marker.label}
                  </div>
                );
              })}
            </div>
          )}

          {/* Combined Mode Non-Interactive OOP Ghost Markers */}
          {pitchPhaseMode === 'combined' && (
            <div
              data-testid="combined-oop-ghost-layer"
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none z-[5]"
            >
              {combinedTransitionVectors.map((vec) => {
                if (!vec.hasShift) return null;
                const isVecSelected = selectedSlotId === vec.slotId;
                return (
                  <div
                    key={`ghost-${vec.slotId}`}
                    data-oop-ghost-slot-id={vec.slotId}
                    style={{ left: `${vec.toX}%`, top: `${vec.toY}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 px-2 py-1 rounded-lg border bg-sky-950/75 text-sky-200 type-pitch-chip font-mono font-bold whitespace-nowrap ${
                      isVecSelected ? 'border-sky-300 shadow-md' : 'border-sky-400/55'
                    }`}
                  >
                    OOP {vec.oopRoleCode}
                  </div>
                );
              })}
            </div>
          )}

          {/* Active Swap Connector Arrow */}
          {(() => {
            const fromId = dragSourceSlotId || swapSourceSlotId;
            const toId = dragOverSlotId;
            if (!fromId || !toId || fromId === toId) return null;
            const fromSlot = activeSlots.find((s) => s.slotId === fromId);
            const toSlot = activeSlots.find((s) => s.slotId === toId);
            if (!fromSlot || !toSlot) return null;
            const fromAdj = phaseCoordsMap.get(fromId);
            const toAdj = phaseCoordsMap.get(toId);
            const x1 =
              pitchPhaseMode === 'ip' || pitchPhaseMode === 'combined'
                ? (fromAdj?.ipX ?? fromSlot.x)
                : pitchPhaseMode === 'oop'
                  ? (fromAdj?.oopX ?? fromSlot.x)
                  : (fromAdj?.restX ?? fromSlot.x);
            const y1 =
              pitchPhaseMode === 'ip' || pitchPhaseMode === 'combined'
                ? (fromAdj?.ipY ?? fromSlot.y)
                : pitchPhaseMode === 'oop'
                  ? (fromAdj?.oopY ?? fromSlot.y)
                  : (fromAdj?.restY ?? fromSlot.y);
            const x2 =
              pitchPhaseMode === 'ip' || pitchPhaseMode === 'combined'
                ? (toAdj?.ipX ?? toSlot.x)
                : pitchPhaseMode === 'oop'
                  ? (toAdj?.oopX ?? toSlot.x)
                  : (toAdj?.restX ?? toSlot.x);
            const y2 =
              pitchPhaseMode === 'ip' || pitchPhaseMode === 'combined'
                ? (toAdj?.ipY ?? toSlot.y)
                : pitchPhaseMode === 'oop'
                  ? (toAdj?.oopY ?? toSlot.y)
                  : (toAdj?.restY ?? toSlot.y);
            const midX = (x1 + x2) / 2;
            const midY = Math.max(6, (y1 + y2) / 2 - 10);
            return (
              <svg
                aria-hidden="true"
                focusable="false"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none z-10"
              >
                <path
                  d={`M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`}
                  fill="none"
                  stroke={CHART_COLORS.emerald[400]}
                  strokeWidth={0.9}
                  strokeDasharray="2 1.5"
                  opacity={0.9}
                />
              </svg>
            );
          })()}

          {/* 11 Interactive Slot Nodes */}
          {activeSlots.map((slot) => {
            const isSelected = selectedSlotId === slot.slotId;
            const isSwapSource =
              swapSourceSlotId === slot.slotId || dragSourceSlotId === slot.slotId;
            const isSwapTarget = dragOverSlotId === slot.slotId && dragSourceSlotId !== slot.slotId;
            const isSwapCandidate =
              swapMode && Boolean(swapSourceSlotId) && swapSourceSlotId !== slot.slotId;
            const hasWarning = slot.warnings.length > 0 || !slot.isNaturalPosition;
            const restNode = restNodeMap.get(slot.slotId);
            const adjCoords = phaseCoordsMap.get(slot.slotId);
            const rawX =
              pitchPhaseMode === 'ip' || pitchPhaseMode === 'combined'
                ? (adjCoords?.ipX ?? restNode?.ipX ?? slot.x)
                : pitchPhaseMode === 'oop'
                  ? (adjCoords?.oopX ?? restNode?.oopX ?? slot.x)
                  : (adjCoords?.restX ?? restNode?.restX ?? slot.x);
            const rawY =
              pitchPhaseMode === 'ip' || pitchPhaseMode === 'combined'
                ? (adjCoords?.ipY ?? restNode?.ipY ?? slot.y)
                : pitchPhaseMode === 'oop'
                  ? (adjCoords?.oopY ?? restNode?.oopY ?? slot.y)
                  : (adjCoords?.restY ?? restNode?.restY ?? slot.y);
            const compactCoord = isCompactPitch ? mobilePitchCoords?.get(slot.slotId) : undefined;
            const displayX = compactCoord?.x ?? rawX;
            const displayY = compactCoord?.y ?? rawY;

            const isBallCarrier =
              ballSimEnabled &&
              pitchPhaseMode !== 'oop' &&
              ballSimScene?.ballCarrierSlotId === slot.slotId;
            const isSlotCustomWeighted = slotHasCustomWeights(slot);

            const categoryRing =
              isSwapSource || isSwapTarget
                ? 'ring-2 ring-emerald-400 shadow-lg'
                : isSwapCandidate
                  ? 'ring-1 ring-amber-400/70'
                  : isBallCarrier
                    ? 'ring-2 ring-amber-300 shadow-lg'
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

            const isTouchDraggingThis = pointerDragPreview?.slotId === slot.slotId;
            const isSwapActionTarget = Boolean(
              swapMode && swapSourceSlotId && swapSourceSlotId !== slot.slotId,
            );
            const swapSourceLabel = isSwapActionTarget
              ? (activeSlots.find((s) => s.slotId === swapSourceSlotId)?.label ?? swapSourceSlotId)
              : null;
            const shortSurname = slot.player ? formatMobileSurname(slot.player.name) : null;
            const swapFullNamePrefix =
              slot.player && shortSurname !== slot.player.name ? `${slot.player.name}, ` : '';

            return (
              <button
                key={slot.slotId}
                type="button"
                data-pitch-slot-id={slot.slotId}
                draggable={effectiveLineupMode !== 'bteam'}
                title={
                  slot.player
                    ? `${slot.label}: ${slot.player.name} — ${rawNodeRole}`
                    : `${slot.label}: ${rawNodeRole}`
                }
                onPointerDown={(event) => handleTilePointerDown(event, slot.slotId)}
                onPointerMove={handleTilePointerMove}
                onPointerUp={handleTilePointerUp}
                onPointerCancel={handleTilePointerCancel}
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
                    onSwapSlots(droppedSource, slot.slotId);
                  }
                  setDragSourceSlotId(null);
                  setDragOverSlotId(null);
                }}
                onDragEnd={() => {
                  setDragSourceSlotId(null);
                  setDragOverSlotId(null);
                }}
                onClick={() => {
                  if (suppressNextClickRef.current) {
                    suppressNextClickRef.current = false;
                    return;
                  }
                  if (swapMode && effectiveLineupMode !== 'bteam') {
                    if (!swapSourceSlotId) {
                      onSetSwapSourceSlotId(slot.slotId);
                      onSelectSlot(slot.slotId);
                    } else if (swapSourceSlotId === slot.slotId) {
                      onSetSwapSourceSlotId(null);
                    } else {
                      onSwapSlots(swapSourceSlotId, slot.slotId);
                    }
                    return;
                  }
                  onSelectSlot(slot.slotId);
                }}
                style={{ left: `${displayX}%`, top: `${displayY}%` }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 pitch-chip-px sm:px-2 py-1 sm:py-1.5 rounded-lg text-center transition-[transform,background-color,border-color,box-shadow] duration-300 ${
                  effectiveLineupMode !== 'bteam' ? 'touch-none' : ''
                } ${
                  isNarrowMobilePitch ? 'w-[60px]' : 'w-[68px]'
                } min-h-[48px] sm:w-auto desktop-shell:min-h-[36px] sm:min-w-[84px] sm:max-w-[128px] flex flex-col justify-center gap-0.5 border cursor-pointer ${categoryRing} ${
                  isTouchDraggingThis
                    ? 'bg-emerald-950/60 text-emerald-200 border-dashed border-emerald-400 opacity-50 z-10'
                    : isSwapSource || isSwapTarget
                      ? 'bg-emerald-500 text-slate-950 border-white shadow-lg scale-105 z-20'
                      : isSelected
                        ? 'bg-emerald-500 text-slate-950 border-white shadow-lg scale-105 z-20'
                        : hasWarning
                          ? 'bg-amber-950/90 text-amber-100 border-amber-400/70 hover:bg-amber-900 z-10'
                          : 'bg-slate-900/95 text-slate-100 border-emerald-400/40 hover:border-emerald-300 z-10'
                }`}
              >
                <div
                  className={`type-pitch-chip sm:text-2xs font-bold leading-tight flex items-center justify-center ${
                    isZoomedCompactPitch
                      ? 'flex-col min-w-0 max-w-full'
                      : 'whitespace-nowrap truncate gap-1'
                  }`}
                >
                  {isZoomedCompactPitch ? (
                    <>
                      <span className="inline-flex items-center justify-center gap-0.5 min-w-0 max-w-full">
                        {isSlotCustomWeighted && (
                          <span
                            aria-hidden="true"
                            title="Custom role weights active"
                            data-testid={`custom-weight-dot-${slot.slotId}`}
                            className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0"
                          />
                        )}
                        <span className="min-w-0 max-w-full truncate">{slot.label}</span>
                      </span>
                      <span className="min-w-0 max-w-full truncate">
                        {slot.player ? `${slot.combinedFitPct}%` : '--'}
                      </span>
                    </>
                  ) : (
                    <>
                      {isSlotCustomWeighted && (
                        <span
                          aria-hidden="true"
                          title="Custom role weights active"
                          data-testid={`custom-weight-dot-${slot.slotId}`}
                          className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0"
                        />
                      )}
                      <span>
                        {slot.label}
                        {slot.player ? ` ${slot.combinedFitPct}%` : ' --'}
                      </span>
                    </>
                  )}
                </div>
                <div
                  title={slot.player ? slot.player.name : 'Empty'}
                  className="text-2xs sm:text-micro font-semibold leading-tight truncate"
                >
                  {shortSurname ?? 'Empty'}
                </div>
                <div className="sm:hidden flex justify-center">
                  <span
                    aria-hidden="true"
                    className={`inline-block rounded-md pitch-chip-px py-px type-pitch-chip font-bold leading-tight truncate max-w-full ${lensBadgeToneClass(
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
                <span className="sr-only sm:hidden">{lensBadge.ariaLabel}</span>
                {isSwapActionTarget && swapSourceLabel && (
                  <span className="sr-only">
                    {` — ${swapFullNamePrefix}Swap with ${swapSourceLabel}`}
                  </span>
                )}
              </button>
            );
          })}

          {/* Interactive Ball Token (draggable, clickable pitch, arrow-key nudgeable, paused in swap mode) */}
          {ballSimEnabled && ballSimScene && (
            <>
              <button
                type="button"
                data-testid="pitch-ball-token"
                disabled={swapMode}
                aria-label={`Simulation ball at ${ballSimScene.activeZoneLabel} (X ${ballPos.x}%, Y ${ballPos.y}%). Use arrow keys to nudge or drag on pitch.`}
                onKeyDown={handleBallKeyDown}
                onPointerDown={(event) => {
                  if (swapMode) return;
                  event.stopPropagation();
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  cachedRectRef.current = pitchCanvasRef.current?.getBoundingClientRect() ?? null;
                  isDraggingBallRef.current = true;
                  setIsDraggingBall(true);
                }}
                onPointerMove={(event) => {
                  if (!isDraggingBallRef.current || swapMode) return;
                  event.stopPropagation();
                  pendingDragPointRef.current = {
                    clientX: event.clientX,
                    clientY: event.clientY,
                  };
                  if (dragRafIdRef.current !== null) return;
                  if (typeof requestAnimationFrame === 'function') {
                    dragRafIdRef.current = requestAnimationFrame(() => {
                      dragRafIdRef.current = null;
                      const pt = pendingDragPointRef.current;
                      pendingDragPointRef.current = null;
                      if (!pt || !isDraggingBallRef.current) return;
                      applyBallClientPoint(pt.clientX, pt.clientY, false);
                    });
                  } else {
                    const pt = pendingDragPointRef.current;
                    pendingDragPointRef.current = null;
                    applyBallClientPoint(pt.clientX, pt.clientY, false);
                  }
                }}
                onPointerUp={(event) => {
                  if (!isDraggingBallRef.current) return;
                  event.stopPropagation();
                  event.currentTarget.releasePointerCapture?.(event.pointerId);
                  finishBallDrag(true);
                }}
                onPointerCancel={() => {
                  if (!isDraggingBallRef.current) return;
                  finishBallDrag(false);
                }}
                style={{ left: `${ballPos.x}%`, top: `${ballPos.y}%` }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 z-30 touch-none ${
                  swapMode
                    ? 'opacity-45 cursor-not-allowed'
                    : isDraggingBall
                      ? 'cursor-grabbing scale-110'
                      : 'cursor-grab'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-6 h-6 rounded-full bg-amber-300 border-2 border-slate-950 shadow-lg flex items-center justify-center text-slate-950"
                >
                  <CircleDot className="w-3.5 h-3.5" />
                </span>
              </button>
            </>
          )}

          {/* Floating Lifted Preview Tile during Active Touch Pointer Drag */}
          {pointerDragPreview &&
            (() => {
              const draggedSlot = activeSlots.find((s) => s.slotId === pointerDragPreview.slotId);
              if (!draggedSlot) return null;
              return (
                <div
                  aria-hidden="true"
                  data-testid="pitch-pointer-drag-preview"
                  style={{
                    left: `${pointerDragPreview.x}px`,
                    top: `${pointerDragPreview.y}px`,
                  }}
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-[72px] min-h-[48px] px-1 py-1 rounded-lg border-2 border-white bg-emerald-500 text-slate-950 shadow-2xl scale-110 z-30 flex flex-col justify-center gap-0.5 text-center"
                >
                  <div className="type-pitch-chip font-bold leading-tight whitespace-nowrap truncate">
                    {draggedSlot.label}
                    {draggedSlot.player ? ` ${draggedSlot.combinedFitPct}%` : ' --'}
                  </div>
                  <div className="type-pitch-chip font-semibold leading-tight truncate">
                    {draggedSlot.player ? formatMobileSurname(draggedSlot.player.name) : 'Empty'}
                  </div>
                </div>
              );
            })()}
        </div>
        {ballSimEnabled && ballSimScene && (
          <div
            role="status"
            aria-live="polite"
            data-testid="ball-sim-status"
            className="w-full flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-x border-b border-emerald-700/40 bg-slate-900 px-3 py-1.5 text-xs"
          >
            <div className="flex items-center gap-2 font-mono text-amber-200 min-w-0">
              <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
              <span className="whitespace-normal break-words sm:truncate">
                Ball: {ballSimScene.activeZoneLabel}
                {pitchPhaseMode === 'oop'
                  ? ` · ${ballLineOfEngagement}`
                  : ` · ${ballSimScene.passingLanes.filter((l) => !l.blocked).length} open lanes`}
                {showOpponentOverlay && ballSimScene.freeOpponents.length > 0
                  ? ` · ${ballSimScene.freeOpponents.length} free opp`
                  : ''}
                {swapMode ? ' (Paused in Swap)' : ''}
              </span>
            </div>
            <span className="hidden sm:inline type-meta text-slate-400 shrink-0">
              Click pitch or drag ball to simulate
            </span>
          </div>
        )}
      </div>
    );
  },
);

const InteractivePitchBuilderInner: React.FC<InteractivePitchBuilderProps> = ({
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
  onUpdateTacticPresetInstructions,
  applyToAnalystOnly,
  sandboxDraftChangeCount = 0,
  onCommitSandboxDraft,
  onDiscardSandboxDraft,
  onChangeShape,
  onChangeCustomSlots,
  onChangeApplyToAnalystOnly,
  onSolvedLineupChange,
  preSolvedResult = null,
  onSelectPlayer,
  onAskAnalyst,
  onOpenShareTactics,
  onOpenFullShortlistForSlot,
}) => {
  const { currencySymbol } = useCurrency();
  const { storage: sessionStorage } = useWorkspaceSession();
  const [sharpnessFilter, setSharpnessFilter] = useState(false);
  const sandboxCheckboxRef = useRef<HTMLInputElement | null>(null);
  const {
    armed: isSandboxExitArmed,
    arm: armSandboxExit,
    cancel: cancelSandboxExit,
    complete: completeSandboxExit,
    confirmRef: sandboxExitConfirmRef,
    statusMessage: sandboxExitStatusMessage,
    statusRegionProps: sandboxExitStatusRegionProps,
  } = useInlineConfirm({
    armedMessage:
      'Confirm exiting Analyst Sandbox Only and discarding unsaved draft edits. Press Escape or Cancel to keep them.',
    cancelledMessage: 'Sandbox exit cancelled.',
    confirmedMessage: 'Exited Analyst Sandbox Only and discarded draft edits.',
    focusConfirmOnArm: true,
    restoreFocusOnCancel: false,
    escapeEnabled: true,
  });
  const wasSandboxExitArmedRef = useRef(false);

  useEffect(() => {
    if ((!applyToAnalystOnly || sandboxDraftChangeCount === 0) && isSandboxExitArmed) {
      cancelSandboxExit({ restoreFocus: false, silent: true });
    }
  }, [applyToAnalystOnly, sandboxDraftChangeCount, isSandboxExitArmed, cancelSandboxExit]);

  useEffect(() => {
    if (
      wasSandboxExitArmedRef.current &&
      !isSandboxExitArmed &&
      sandboxExitStatusMessage === 'Sandbox exit cancelled.'
    ) {
      sandboxCheckboxRef.current?.focus();
    }
    wasSandboxExitArmedRef.current = isSandboxExitArmed;
  }, [isSandboxExitArmed, sandboxExitStatusMessage]);

  const handleSandboxCheckboxChange = useCallback(
    (checked: boolean) => {
      if (!checked && applyToAnalystOnly && sandboxDraftChangeCount > 0) {
        if (!isSandboxExitArmed) {
          armSandboxExit();
        }
        return;
      }
      if (isSandboxExitArmed) {
        cancelSandboxExit({ restoreFocus: false, silent: true });
      }
      captureEvent('tactics_sandbox_toggled', {
        enabled: checked,
        draft_edit_count: sandboxDraftChangeCount,
      });
      onChangeApplyToAnalystOnly(checked);
    },
    [
      applyToAnalystOnly,
      armSandboxExit,
      cancelSandboxExit,
      isSandboxExitArmed,
      onChangeApplyToAnalystOnly,
      sandboxDraftChangeCount,
    ],
  );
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
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const pitchBannerFocusHandoff = useInlineFocusHandoff();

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
  const pitchLensRadioRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const handlePitchLensKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = pitchLensTabs.length;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % count;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = count - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    setPitchLens(pitchLensTabs[nextIndex].id);
    pitchLensRadioRefs.current[nextIndex]?.focus();
  };
  const [phaseToggle, setPhaseToggle] = useState<PitchPhaseToggle>('ip');
  const [gamePhaseStage, setGamePhaseStage] = useState<GamePhaseStage>('midfield');
  const [showOpponentOverlay, setShowOpponentOverlay] = useState(false);
  const [opponentFormation, setOpponentFormation] = useState<OpponentFormationKey>('4-4-2');
  const [opponentBlockHeight, setOpponentBlockHeight] = useState<OpponentBlockHeight>('mid-block');
  const [showOpponentPopover, setShowOpponentPopover] = useState(false);
  const [opponentPopoverCoords, setOpponentPopoverCoords] = useState<AnchoredPopoverCoords | null>(
    null,
  );
  const opponentTriggerRef = useRef<HTMLButtonElement | null>(null);
  const opponentPanelRef = useRef<HTMLDivElement | null>(null);
  const updateOpponentPopoverCoords = useCallback(() => {
    if (typeof window === 'undefined') return;
    const rect = opponentTriggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const rootFontSize =
      typeof getComputedStyle === 'function'
        ? parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
        : 16;
    setOpponentPopoverCoords(
      computeAnchoredPopoverCoords({
        triggerRect: rect,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        maxWidth: Math.round(16 * rootFontSize),
        align: window.innerWidth >= 768 ? 'right' : 'left',
        estimatedHeight: 240,
        offset: 4,
        margin: 16,
      }),
    );
  }, []);
  useEffect(() => {
    if (!showOpponentPopover || typeof window === 'undefined') return;
    updateOpponentPopoverCoords();
    window.addEventListener('resize', updateOpponentPopoverCoords);
    window.addEventListener('scroll', updateOpponentPopoverCoords, true);
    return () => {
      window.removeEventListener('resize', updateOpponentPopoverCoords);
      window.removeEventListener('scroll', updateOpponentPopoverCoords, true);
    };
  }, [showOpponentPopover, updateOpponentPopoverCoords]);
  const [activeDrawer, setActiveDrawer] = useState<'none' | 'setup' | 'fit-retraining'>('none');
  const showSetup = activeDrawer === 'setup';
  const showFitRetrainingDrawer = activeDrawer === 'fit-retraining';
  const [showCoverSheet, setShowCoverSheet] = useState(false);
  const [showRoleWeightsDrawer, setShowRoleWeightsDrawer] = useState(false);
  const [ballSimEnabled, setBallSimEnabled] = useState(false);
  const [settledBallPos, setSettledBallPos] = useState<BallPosition>(DEFAULT_BALL_POSITION);
  const [showZoneOverloadGrid, setShowZoneOverloadGrid] = useState(false);
  const pitchCanvasHandleRef = useRef<PitchCanvasLayerHandle | null>(null);
  const roleWeightStore = useRoleWeightProfiles();
  const [showRestDefenseGuide, setShowRestDefenseGuide] = useState(false);
  const disclosureIdPrefix = useId();
  const setupDrawerId = `${disclosureIdPrefix}-setup-drawer`;
  const fitRetrainingDrawerId = `${disclosureIdPrefix}-fit-retraining-drawer`;
  const opponentPopoverId = `${disclosureIdPrefix}-opponent-popover`;
  const restDefenseGuideId = `${disclosureIdPrefix}-rest-defense-guide`;
  const laneDetailPanelId = `${disclosureIdPrefix}-lane-detail`;
  const [selectedLaneName, setSelectedLaneName] = useState<string | null>(null);
  usePopoverDialog({
    isOpen: showOpponentPopover,
    isNarrow: false,
    autoFocus: true,
    onClose: () => setShowOpponentPopover(false),
    triggerRef: opponentTriggerRef,
    panelRef: opponentPanelRef,
  });
  useEffect(() => {
    if (activeDrawer === 'none') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !renamingPresetId) {
        setActiveDrawer('none');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDrawer, renamingPresetId]);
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
      customRoleWeights: roleWeightStore.activeRoleWeights,
    });
  }, [
    players,
    activeShape,
    customSlots,
    activeSuspensions,
    nextCompetitionName,
    sharpnessFilter,
    preSolvedResult,
    roleWeightStore.activeRoleWeights,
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
        roleWeightStore.activeRoleWeights,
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
  }, [
    solved,
    effectiveLineupMode,
    savedTacticLineup,
    players,
    customSlots,
    roleWeightStore.activeRoleWeights,
  ]);

  const eligibleSquadPoolCount = useMemo(
    () => Math.max(0, players.length - solved.excludedPlayers.length),
    [players.length, solved.excludedPlayers.length],
  );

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

  const [localPresetInstructions, setLocalPresetInstructions] = useState<
    Record<string, { mentality?: string; teamInstructions?: PresetTeamInstructions }>
  >({});

  const activePreset = useMemo(
    () => customTacticPresets.find((preset) => preset.id === activeTacticPresetId) ?? null,
    [customTacticPresets, activeTacticPresetId],
  );

  const activePresetMentality = onUpdateTacticPresetInstructions
    ? (activePreset?.mentality ?? DEFAULT_PRESET_MENTALITY)
    : (localPresetInstructions[activeTacticPresetId]?.mentality ??
      activePreset?.mentality ??
      DEFAULT_PRESET_MENTALITY);

  const activePresetTeamInstructions = onUpdateTacticPresetInstructions
    ? (activePreset?.teamInstructions ?? EMPTY_PRESET_TEAM_INSTRUCTIONS)
    : (localPresetInstructions[activeTacticPresetId]?.teamInstructions ??
      activePreset?.teamInstructions ??
      EMPTY_PRESET_TEAM_INSTRUCTIONS);

  const savedTacticInstructions = useMemo(
    () => extractPresetInstructionsFromSavedTactic(activeSavedTactic),
    [activeSavedTactic],
  );

  const isSaveModeInstructions = effectiveLineupMode === 'save' && Boolean(savedTacticInstructions);

  const effectiveMentality = isSaveModeInstructions
    ? savedTacticInstructions!.mentality
    : activePresetMentality;

  const effectiveTeamInstructions = isSaveModeInstructions
    ? savedTacticInstructions!.teamInstructions
    : activePresetTeamInstructions;

  const updatePresetInstructionsForId = useCallback(
    (
      presetId: string,
      update: { mentality?: string; teamInstructions?: PresetTeamInstructions },
    ) => {
      if (onUpdateTacticPresetInstructions) {
        onUpdateTacticPresetInstructions(presetId, update);
      } else {
        setLocalPresetInstructions((prev) => ({
          ...prev,
          [presetId]: {
            ...prev[presetId],
            ...update,
          },
        }));
      }
    },
    [onUpdateTacticPresetInstructions],
  );

  const handleUpdateActivePresetInstructions = useCallback(
    (update: { mentality?: string; teamInstructions?: PresetTeamInstructions }) => {
      updatePresetInstructionsForId(activeTacticPresetId, update);
    },
    [activeTacticPresetId, updatePresetInstructionsForId],
  );

  const clonePresetTeamInstructions = (
    ti: PresetTeamInstructions | undefined,
  ): PresetTeamInstructions | undefined =>
    ti
      ? {
          inPossession: [...ti.inPossession],
          inTransition: [...ti.inTransition],
          outOfPossession: [...ti.outOfPossession],
        }
      : undefined;

  const getPriorActivePresetInstructions = useCallback(() => {
    const rawMentality = onUpdateTacticPresetInstructions
      ? activePreset?.mentality
      : (localPresetInstructions[activeTacticPresetId]?.mentality ?? activePreset?.mentality);
    const rawTeamInstructions = onUpdateTacticPresetInstructions
      ? activePreset?.teamInstructions
      : (localPresetInstructions[activeTacticPresetId]?.teamInstructions ??
        activePreset?.teamInstructions);
    return {
      mentality: rawMentality,
      teamInstructions: clonePresetTeamInstructions(rawTeamInstructions),
    };
  }, [
    activePreset,
    activeTacticPresetId,
    localPresetInstructions,
    onUpdateTacticPresetInstructions,
  ]);

  const handleLoadInstructionsFromSave = useCallback(() => {
    if (!savedTacticInstructions) return;
    const targetPresetId = activeTacticPresetId;
    const presetLabel = activePreset?.name || 'Active preset';
    const prior = getPriorActivePresetInstructions();
    updatePresetInstructionsForId(targetPresetId, {
      mentality: savedTacticInstructions.mentality,
      teamInstructions: savedTacticInstructions.teamInstructions,
    });
    const ti = savedTacticInstructions.teamInstructions;
    captureEvent('tactics_preset_instructions_updated', {
      action: 'loaded_from_save',
      active_instruction_count:
        ti.inPossession.length + ti.inTransition.length + ti.outOfPossession.length,
    });
    let undone = false;
    feedback.undo(`Loaded save instructions into "${presetLabel}"`, () => {
      if (undone) return;
      undone = true;
      updatePresetInstructionsForId(targetPresetId, prior);
    });
  }, [
    activePreset?.name,
    activeTacticPresetId,
    getPriorActivePresetInstructions,
    savedTacticInstructions,
    updatePresetInstructionsForId,
  ]);

  const handleCopySaveToPreset = useCallback(() => {
    if (!savedTacticInstructions) return;
    const targetPresetId = activeTacticPresetId;
    const presetLabel = activePreset?.name || 'Active preset';
    const priorInstructions = getPriorActivePresetInstructions();
    const didCopySlots =
      customSlots.length === 0 && Boolean(savedTacticLineup && savedTacticLineup.slots.length > 0);
    const priorSlots = customSlots.map((slot) => ({ ...slot }));
    const priorLineupMode = lineupMode;

    updatePresetInstructionsForId(targetPresetId, {
      mentality: savedTacticInstructions.mentality,
      teamInstructions: savedTacticInstructions.teamInstructions,
    });
    const ti = savedTacticInstructions.teamInstructions;
    captureEvent('tactics_preset_instructions_updated', {
      action: 'copied_from_save',
      active_instruction_count:
        ti.inPossession.length + ti.inTransition.length + ti.outOfPossession.length,
    });
    if (didCopySlots && savedTacticLineup) {
      const copiedSlots: PersistedCustomSlot[] = savedTacticLineup.slots.map((slot) => ({
        slotId: slot.slotId,
        ipRole: slot.ipRole,
        oopRole: slot.oopRole,
        playerId: slot.player?.id ?? null,
      }));
      onChangeCustomSlots(copiedSlots);
    }
    setLineupMode('custom');

    let undone = false;
    feedback.undo(`Copied save tactic into "${presetLabel}"`, () => {
      if (undone) return;
      undone = true;
      updatePresetInstructionsForId(targetPresetId, priorInstructions);
      if (didCopySlots) {
        onChangeCustomSlots(priorSlots);
      }
      setLineupMode(priorLineupMode);
    });
  }, [
    activePreset?.name,
    activeTacticPresetId,
    customSlots,
    getPriorActivePresetInstructions,
    lineupMode,
    onChangeCustomSlots,
    savedTacticInstructions,
    savedTacticLineup,
    updatePresetInstructionsForId,
  ]);

  const handleResetPresetInstructions = useCallback(() => {
    const targetPresetId = activeTacticPresetId;
    const presetLabel = activePreset?.name || 'Active preset';
    const prior = getPriorActivePresetInstructions();
    updatePresetInstructionsForId(targetPresetId, {
      mentality: undefined,
      teamInstructions: undefined,
    });
    captureEvent('tactics_preset_instructions_reset');
    let undone = false;
    feedback.undo(`Reset team instructions for "${presetLabel}"`, () => {
      if (undone) return;
      undone = true;
      updatePresetInstructionsForId(targetPresetId, prior);
    });
  }, [
    activePreset?.name,
    activeTacticPresetId,
    getPriorActivePresetInstructions,
    updatePresetInstructionsForId,
  ]);

  const guardrails = useMemo(
    () =>
      evaluatePlaybookGuardrails(activeSlots, activeShape, activeSuspensions, nextCompetitionName),
    [activeSlots, activeShape, activeSuspensions, nextCompetitionName],
  );

  const synergyReport = useMemo(
    () =>
      evaluateTacticalSynergy({
        slots: normalizeSolvedSlotsToSynergySlots(activeSlots),
        mentality: effectiveMentality,
        teamInstructions: effectiveTeamInstructions,
        shape: activeShape,
      }),
    [activeSlots, effectiveMentality, effectiveTeamInstructions, activeShape],
  );

  const restDefenseMatrix = useMemo(
    () => analyzeRestDefenseMatrix(activeSlots, activeShape),
    [activeSlots, activeShape],
  );

  const restNodeMap = useMemo(
    () => new Map(restDefenseMatrix.nodes.map((n) => [n.slotId, n])),
    [restDefenseMatrix],
  );

  const ballLineOfEngagement = useMemo(
    () => resolveLineOfEngagementFromInstructions(effectiveTeamInstructions),
    [effectiveTeamInstructions],
  );

  const ballPressingIntensity = useMemo(
    () => resolvePressingIntensityFromInstructions(effectiveTeamInstructions),
    [effectiveTeamInstructions],
  );

  const baseOpponentMarkers = useMemo(
    () => buildOpponentMarkers(opponentFormation, opponentBlockHeight),
    [opponentFormation, opponentBlockHeight],
  );

  const handleBallStageChange = useCallback((nextStage: GamePhaseStage) => {
    setGamePhaseStage((prev) => (prev === nextStage ? prev : nextStage));
  }, []);

  const handleBallSettled = useCallback((nextPos: BallPosition) => {
    setSettledBallPos((prev) => (prev.x === nextPos.x && prev.y === nextPos.y ? prev : nextPos));
  }, []);

  const nonBallGamePhaseStage: GamePhaseStage = ballSimEnabled ? 'midfield' : gamePhaseStage;

  const settledScene = useMemo(
    () =>
      computePitchSceneState(
        restDefenseMatrix.nodes,
        baseOpponentMarkers,
        ballSimEnabled,
        settledBallPos,
        pitchPhaseMode,
        nonBallGamePhaseStage,
        ballLineOfEngagement,
        ballPressingIntensity,
      ),
    [
      restDefenseMatrix.nodes,
      baseOpponentMarkers,
      ballSimEnabled,
      settledBallPos,
      pitchPhaseMode,
      nonBallGamePhaseStage,
      ballLineOfEngagement,
      ballPressingIntensity,
    ],
  );

  const slotHasCustomWeights = useCallback(
    (slot: SolvedSlot | undefined): boolean => {
      if (!slot) return false;
      return Boolean(
        roleWeightStore.activeRoleWeights[buildRoleWeightKey('in', slot.ipRole)] ||
        roleWeightStore.activeRoleWeights[buildRoleWeightKey('out', slot.oopRole)],
      );
    },
    [roleWeightStore.activeRoleWeights],
  );

  const slotEditorRef = useRef<HTMLDivElement | null>(null);
  const [showMobileTeamInstructions, setShowMobileTeamInstructions] = useState(false);
  const [showMobileSlotEditor, setShowMobileSlotEditor] = useState(false);
  const [showMobileDiagnostics, setShowMobileDiagnostics] = useState(false);
  const mobileTeamInstructionsId = useId();
  const mobileSlotEditorId = useId();
  const mobileDiagnosticsId = useId();

  const benchEntries = useMemo(
    () => buildBenchRailPlayers(players, activeSlots, activeSuspensions, nextCompetitionName, 9),
    [players, activeSlots, activeSuspensions, nextCompetitionName],
  );

  const selectedSlot = activeSlots.find((s) => s.slotId === selectedSlotId) || activeSlots[0];
  const selectedRestNode = selectedSlot ? restNodeMap.get(selectedSlot.slotId) : undefined;
  const selectedSlotHasCustomWeights = slotHasCustomWeights(selectedSlot);

  const selectedTransitionVector = selectedSlot
    ? settledScene.combinedTransitionVectors.find((v) => v.slotId === selectedSlot.slotId)
    : undefined;

  const selectedOpposingLane = useMemo(() => {
    if (!selectedSlot) return undefined;
    const adj = settledScene.phaseCoordsMap.get(selectedSlot.slotId);
    const refX =
      pitchPhaseMode === 'oop'
        ? (adj?.oopX ?? selectedSlot.x)
        : pitchPhaseMode === 'rest-defense'
          ? (adj?.restX ?? selectedSlot.x)
          : (adj?.ipX ?? selectedSlot.x);
    return countOpponentsInLane(
      settledScene.opponentMarkers,
      refX,
      opponentFormation,
      opponentBlockHeight,
    );
  }, [selectedSlot, settledScene, pitchPhaseMode, opponentFormation, opponentBlockHeight]);

  const selectedOpposingLaneLabel = selectedOpposingLane
    ? showOpponentOverlay
      ? selectedOpposingLane.summaryLabel
      : `${selectedOpposingLane.summaryLabel} (Off)`
    : undefined;

  const selectedSlotCoverCandidates = useMemo(
    () =>
      selectedSlot
        ? findPositionCoverPlayers(players, selectedSlot, roleWeightStore.activeRoleWeights)
        : [],
    [players, selectedSlot, roleWeightStore.activeRoleWeights],
  );

  const handleUpdateSlot = useCallback(
    (slotId: string, patch: Partial<PersistedCustomSlot>) => {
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
      captureEvent('tactics_slot_updated', {
        has_player_change: patch.playerId !== undefined,
        has_role_change: patch.ipRole !== undefined || patch.oopRole !== undefined,
      });
      if (effectiveLineupMode === 'best') {
        setLineupMode(savedTacticLineup ? 'save' : 'custom');
      }
    },
    [activeShape, customSlots, onChangeCustomSlots, effectiveLineupMode, savedTacticLineup],
  );

  const handleSwapSlots = useCallback(
    (sourceSlotId: string, targetSlotId: string) => {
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
      captureEvent('tactics_slots_swapped');
      setSelectedSlotId(targetSlotId);
      setSwapSourceSlotId(null);
      setSwapMode(false);
      if (effectiveLineupMode === 'best') {
        setLineupMode(savedTacticLineup ? 'save' : 'custom');
      }
    },
    [
      effectiveLineupMode,
      activeShape,
      activeSlots,
      customSlots,
      activeTacticPresetId,
      onChangeCustomSlots,
      savedTacticLineup,
    ],
  );

  const handleOpenCoverSheet = useCallback(() => {
    captureEvent('tactics_cover_sheet_opened', {
      has_starter: Boolean(selectedSlot?.player),
      cover_candidate_count: selectedSlotCoverCandidates.length,
      is_read_only: effectiveLineupMode === 'bteam',
    });
    setShowCoverSheet(true);
  }, [selectedSlot, selectedSlotCoverCandidates.length, effectiveLineupMode]);

  const handleCloseCoverSheet = useCallback(() => {
    setShowCoverSheet(false);
  }, []);

  const handleInspectViewCard = useMemo(() => {
    if (!selectedSlot?.player || !onSelectPlayer) return undefined;
    const player = selectedSlot.player;
    return () => onSelectPlayer(player);
  }, [selectedSlot, onSelectPlayer]);

  const handleOpenInspectRoleWeights = useCallback(() => {
    captureEvent('role_weight_editor_opened', {
      source: 'inspect_strip',
      has_custom_weights: selectedSlotHasCustomWeights,
    });
    setShowRoleWeightsDrawer(true);
  }, [selectedSlotHasCustomWeights]);

  const handleJumpToSlotEditor = useCallback(() => {
    setShowMobileSlotEditor(true);
    const scroll = () =>
      slotEditorRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(scroll);
    } else {
      scroll();
    }
  }, []);

  const handleAssignPlayerToSelectedSlot = useCallback(
    (playerId: string) => {
      if (!selectedSlot || effectiveLineupMode === 'bteam') return;
      handleUpdateSlot(selectedSlot.slotId, { playerId });
    },
    [selectedSlot, effectiveLineupMode, handleUpdateSlot],
  );

  const handleUndoSwap = () => {
    if (
      !undoSwapDraft ||
      undoSwapDraft.shape !== activeShape ||
      undoSwapDraft.presetId !== activeTacticPresetId
    ) {
      return;
    }
    pitchBannerFocusHandoff.requestFocus([
      'reset-slots',
      'lineup-mode-save',
      'lineup-mode-custom',
      'lineup-mode-best',
      'setup-toggle',
    ]);
    onChangeCustomSlots(undoSwapDraft.slots);
    setUndoSwapDraft(null);
  };

  const handlePreviewBestXi = () => {
    captureEvent('tactics_best_xi_previewed');
    setLineupMode('best');
  };

  const handleApplyBestXiToCustom = () => {
    const priorSlots = customSlots.map((slot) => ({ ...slot }));
    const priorLineupMode = lineupMode;
    const priorUndoResetDraft = undoResetDraft;
    const priorUndoSwapDraft = undoSwapDraft;
    const applied: PersistedCustomSlot[] = solved.startingXI.map((slot) => ({
      slotId: slot.slotId,
      ipRole: slot.ipRole,
      oopRole: slot.oopRole,
      playerId: slot.player?.id ?? null,
    }));
    pitchBannerFocusHandoff.requestFocus([
      'lineup-mode-save',
      'lineup-mode-custom',
      'lineup-mode-best',
      'setup-toggle',
    ]);
    setUndoResetDraft(null);
    setUndoSwapDraft(null);
    onChangeCustomSlots(applied);
    captureEvent('tactics_best_xi_applied', {
      filled_slot_count: applied.filter((s) => Boolean(s.playerId)).length,
    });
    setLineupMode(savedTacticLineup ? 'save' : 'custom');
    let undone = false;
    feedback.undo('Applied Best XI to custom lineup', () => {
      if (undone) return;
      undone = true;
      onChangeCustomSlots(priorSlots);
      setUndoResetDraft(priorUndoResetDraft);
      setUndoSwapDraft(priorUndoSwapDraft);
      setLineupMode(priorLineupMode);
    });
  };

  const handleReturnToCustomXi = () => {
    pitchBannerFocusHandoff.requestFocus([
      'lineup-mode-save',
      'lineup-mode-custom',
      'lineup-mode-best',
      'setup-toggle',
    ]);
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
    captureEvent('tactics_slots_reset', {
      cleared_slot_count: customSlots.length,
    });
  };

  const handleUndoResetSlots = () => {
    if (
      !undoResetDraft ||
      undoResetDraft.shape !== activeShape ||
      undoResetDraft.presetId !== activeTacticPresetId
    ) {
      return;
    }
    pitchBannerFocusHandoff.requestFocus([
      'reset-slots',
      'lineup-mode-save',
      'lineup-mode-custom',
      'lineup-mode-best',
      'setup-toggle',
    ]);
    onChangeCustomSlots(undoResetDraft.slots);
    setUndoResetDraft(null);
  };

  const ipOptionsForSelected = useMemo(() => {
    if (!selectedSlot) return IN_POSSESSION_ROLES;
    const exact = IN_POSSESSION_ROLES.filter((r) =>
      isRoleEligibleForPositionGroup(r, selectedSlot.positionGroup),
    );
    return exact.length > 0 ? exact : IN_POSSESSION_ROLES;
  }, [selectedSlot]);

  const oopOptionsForSelected = useMemo(() => {
    if (!selectedSlot) return OUT_OF_POSSESSION_ROLES;
    const exact = OUT_OF_POSSESSION_ROLES.filter((r) =>
      isRoleEligibleForPositionGroup(r, selectedSlot.positionGroup),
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

  return (
    <div className="p-3 sm:p-4 surface-elevated rounded-xl space-y-1.5 sm:space-y-2">
      {/* Unified Single-Row Command / Pulse Bar (two compact rows on < sm phones) */}
      <div className="flex flex-wrap items-center justify-start sm:justify-between gap-1.5 sm:gap-2 pb-1.5 sm:pb-2 border-b border-slate-800">
        <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-1.5 sm:min-w-0">
          {/* Interactive Formation Selector */}
          <select
            aria-label="Formation preset shape"
            value={activeShape}
            className="min-h-[44px] desktop-shell:min-h-[32px] min-w-0 max-w-full px-3 py-1 rounded-lg text-xs font-semibold surface-recessed text-slate-100 shrink-0 cursor-pointer"
            onChange={(e) => {
              const nextShape = e.target.value as FormationPresetKey;
              if (nextShape === activeShape) return;
              captureEvent('tactics_formation_preset_changed', {
                shape: nextShape,
                has_saved_slots: (customSlotsByShape[nextShape]?.length ?? 0) > 0,
              });
              onChangeShape(nextShape);
              setSelectedSlotId(FORMATION_PRESETS[nextShape][10]?.slotId || 'GK');
            }}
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

          {/* Named Custom Presets (Home / Away / Hold Lead) — inline on sm+, inside Setup drawer on < sm */}
          {customTacticPresets.length > 0 && onSelectTacticPreset && (
            <div
              role="group"
              aria-label="Named tactic presets"
              className="hidden sm:flex items-center gap-1 shrink-0"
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
                    className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 desktop-shell:px-2 py-1 rounded-md border text-xs transition cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-semibold'
                        : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:text-white font-medium'
                    }`}
                  >
                    {preset.name}
                  </button>
                );
              })}
            </div>
          )}

          {/* Compact Rest Defence Score Pill (full structure label preserved in title tooltip) */}
          <StatusBadge
            tone={
              restDefenseMatrix.stabilityScore >= 75
                ? 'positive'
                : restDefenseMatrix.stabilityScore >= 58
                  ? 'warning'
                  : 'critical'
            }
            title={`${restDefenseMatrix.structureLabel} · ${restDefenseMatrix.stabilityScore}`}
            className="hidden sm:inline-flex font-mono max-w-full text-left shrink-0"
          >
            {restDefenseMatrix.structureLabel
              .replace(/\s*\([^)]*\)\s*$/, '')
              .replace('Rest-Defense Base', 'Rest Def')
              .replace('Rest-Defense', 'Rest Def')
              .trim()}{' '}
            · {restDefenseMatrix.stabilityScore}
          </StatusBadge>

          {guardrails.length > 0 && (
            <StatusBadge
              tone="warning"
              className="hidden xl:inline-flex shrink-0"
              icon={<AlertTriangle aria-hidden="true" className="w-3 h-3 shrink-0" />}
            >
              {guardrails.length} {guardrails.length === 1 ? 'Alert' : 'Alerts'}
            </StatusBadge>
          )}
        </div>

        <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-1.5 sm:min-w-0 sm:ml-auto">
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
            className={`inline-flex items-center gap-1.5 min-h-[44px] desktop-shell:min-h-[32px] px-3 desktop-shell:px-2 py-1 rounded-md text-xs font-semibold border transition cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
              swapMode
                ? 'bg-amber-500/15 border-amber-400/60 text-amber-300'
                : 'bg-slate-800/70 border-slate-700 text-slate-200 hover:border-amber-400/50'
            }`}
          >
            <ArrowLeftRight aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            <span>{swapMode ? 'Cancel Swap' : 'Swap Players'}</span>
          </ToggleButton>

          {/* Compact [IP | OOP | Combined] Phase Coordinate Toggle */}
          <div
            role="group"
            aria-label="In Possession, Out of Possession, or Combined shape"
            className="inline-flex items-center rounded-lg surface-recessed p-0.5 shrink-0"
          >
            {(
              [
                { id: 'ip', label: 'IP' },
                { id: 'oop', label: 'OOP' },
                { id: 'combined', label: 'Combined' },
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
                  className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[28px] desktop-shell:min-w-0 px-2 rounded-md border text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {phase.label}
                </ToggleButton>
              );
            })}
          </div>

          {/* Opposition Overlay Toggle & Popover */}
          <div className="relative shrink-0">
            <DisclosureButton
              ref={opponentTriggerRef}
              onClick={() => {
                if (!showOpponentPopover) {
                  updateOpponentPopoverCoords();
                }
                setShowOpponentPopover((v) => !v);
              }}
              expanded={showOpponentPopover}
              controlsId={opponentPopoverId}
              className={`min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 rounded-md border px-2 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                showOpponentOverlay
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-800/70 text-slate-200 hover:text-white'
              }`}
            >
              <Shield
                aria-hidden="true"
                className={`w-3.5 h-3.5 shrink-0 ${
                  showOpponentOverlay ? 'text-emerald-500' : 'text-rose-400'
                }`}
              />
              <span>Opposition</span>
              {showOpponentPopover ? (
                <ChevronUp aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              )}
            </DisclosureButton>

            {showOpponentPopover && (
              <div
                ref={opponentPanelRef}
                id={opponentPopoverId}
                tabIndex={-1}
                role="region"
                aria-label="Opposition overlay controls"
                className="fixed overflow-y-auto rounded-xl bg-slate-900 border border-sky-500/35 p-3 z-40 shadow-xl space-y-2 text-slate-100 focus:outline-none"
                style={
                  opponentPopoverCoords
                    ? {
                        top: `${opponentPopoverCoords.top}px`,
                        left: `${opponentPopoverCoords.left}px`,
                        width: `${opponentPopoverCoords.width}px`,
                        maxHeight: `${opponentPopoverCoords.maxHeight}px`,
                      }
                    : undefined
                }
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="type-meta font-mono uppercase tracking-wider text-slate-300">
                    Opponent Shape
                  </span>
                  <ToggleButton
                    pressed={showOpponentOverlay}
                    onClick={() => setShowOpponentOverlay((prev) => !prev)}
                    className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[28px] desktop-shell:min-w-0 px-2 rounded-md border text-xs font-semibold transition cursor-pointer ${
                      showOpponentOverlay
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-white'
                    }`}
                  >
                    Show Overlay
                  </ToggleButton>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={`${opponentPopoverId}-formation`}
                    className="block type-meta text-slate-300"
                  >
                    Formation
                  </label>
                  <select
                    id={`${opponentPopoverId}-formation`}
                    aria-label="Opponent formation"
                    value={opponentFormation}
                    onChange={(event) => {
                      setOpponentFormation(event.target.value as OpponentFormationKey);
                      setShowOpponentOverlay(true);
                    }}
                    className="w-full min-h-[44px] desktop-shell:min-h-[32px] px-2 py-1 rounded-lg text-xs font-semibold bg-slate-900/95 border border-slate-700 text-slate-100"
                  >
                    {OPPONENT_FORMATION_PRESETS.map((preset) => (
                      <option key={preset} value={preset}>
                        {preset}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <div className="type-meta text-slate-300">Defensive Block</div>
                  <div
                    role="group"
                    aria-label="Opponent defensive block height"
                    className="grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-1 bg-slate-900/95 p-1 rounded-lg border border-slate-800"
                  >
                    {OPPONENT_BLOCK_HEIGHTS.map((block) => {
                      const active = opponentBlockHeight === block.id;
                      return (
                        <ToggleButton
                          key={block.id}
                          pressed={active}
                          onClick={() => {
                            setOpponentBlockHeight(block.id);
                            setShowOpponentOverlay(true);
                          }}
                          className={`min-h-[44px] desktop-shell:min-h-[28px] px-1 py-1 rounded-md text-xs font-semibold transition cursor-pointer text-center ${
                            active
                              ? 'bg-sky-500/15 border border-sky-500/40 text-sky-300'
                              : 'border border-transparent text-slate-300 hover:text-white'
                          }`}
                        >
                          {block.label}
                        </ToggleButton>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Compact Mobile Pitch Lens Picker (replaces lens radiogroup on < md) */}
          <MobileViewLensPicker
            options={pitchLensTabs}
            activeId={pitchLens}
            onChange={setPitchLens}
            prefix="Lens"
            dialogTitle="Pitch View Lens"
            dialogSubtitle="Switch pitch overlay without leaving your XI."
            className="md:hidden"
          />

          {/* Formation Fit & Retraining Drawer Toggle (collapsed by default, mutually exclusive with Setup) */}
          <DisclosureButton
            onClick={() => {
              const nextExpanded = !showFitRetrainingDrawer;
              setActiveDrawer(nextExpanded ? 'fit-retraining' : 'none');
              captureEvent('tactics_fit_drawer_toggled', { expanded: nextExpanded });
            }}
            expanded={showFitRetrainingDrawer}
            controlsId={fitRetrainingDrawerId}
            className={`min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 rounded-md border px-3 desktop-shell:px-2 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
              showFitRetrainingDrawer
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'border-slate-700 bg-slate-800/70 text-slate-200 hover:text-white'
            }`}
          >
            <SlidersHorizontal
              aria-hidden="true"
              className={`w-3.5 h-3.5 shrink-0 ${
                showFitRetrainingDrawer ? 'text-current' : 'text-emerald-500'
              }`}
            />
            <span>Fit &amp; Retraining</span>
            {showFitRetrainingDrawer ? (
              <ChevronUp aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            )}
          </DisclosureButton>

          {/* Setup Drawer Toggle (collapsed by default, mutually exclusive with Fit & Retraining) */}
          <DisclosureButton
            alwaysMounted
            ref={pitchBannerFocusHandoff.registerTarget('setup-toggle')}
            onClick={() => setActiveDrawer((prev) => (prev === 'setup' ? 'none' : 'setup'))}
            expanded={showSetup}
            controlsId={setupDrawerId}
            className={`min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 rounded-md border px-3 desktop-shell:px-2 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
              showSetup
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'border-slate-700 bg-slate-800/70 text-slate-200 hover:text-white'
            }`}
          >
            <SlidersHorizontal
              aria-hidden="true"
              className={`w-3.5 h-3.5 shrink-0 ${showSetup ? 'text-current' : 'text-emerald-500'}`}
            />
            <span>Setup</span>
            {showSetup ? (
              <ChevronUp aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            )}
          </DisclosureButton>
        </div>
      </div>

      {/* Collapsible Formation Fit & Retraining Drawer (collapsed by default) */}
      {showFitRetrainingDrawer && (
        <LazyBoundary
          scopeLabel="Formation Fit and Retraining"
          onClose={() => setActiveDrawer('none')}
          fallback={
            <div
              id={fitRetrainingDrawerId}
              role="status"
              aria-live="polite"
              className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs text-slate-400"
            >
              Loading Formation Fit &amp; Retraining…
            </div>
          }
        >
          <FormationFitRetrainingDrawer
            id={fitRetrainingDrawerId}
            activeShape={activeShape}
            players={players}
            activeSlots={activeSlots}
            activeSuspensions={activeSuspensions}
            nextCompetitionName={nextCompetitionName}
            eligiblePlayerCount={eligibleSquadPoolCount}
            sharpnessFilterActive={sharpnessFilter}
            onApplyShape={(nextShape) => {
              onChangeShape(nextShape);
              setSelectedSlotId(FORMATION_PRESETS[nextShape][10]?.slotId || 'GK');
            }}
          />
        </LazyBoundary>
      )}

      {/* Collapsible Tactic Setup Drawer (collapsed by default on desktop and mobile) */}
      <div
        id={setupDrawerId}
        className={showSetup ? 'block space-y-3 pb-2 border-b border-slate-800' : 'hidden'}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Mobile-only Presets, Rest Def pill & Export Tactic inside Setup Drawer */}
          <div className="flex sm:hidden flex-wrap items-center gap-1.5 w-full">
            {customTacticPresets.length > 0 && onSelectTacticPreset && (
              <div
                role="group"
                aria-label="Saved tactic presets"
                className="flex flex-wrap items-center gap-1"
              >
                {customTacticPresets.map((preset) => {
                  const isActive = preset.id === activeTacticPresetId;
                  return (
                    <button
                      key={`mobile-preset-${preset.id}`}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        onSelectTacticPreset(preset.id);
                        if (lineupMode === 'best' || lineupMode === 'bteam') {
                          setLineupMode(savedTacticLineup ? 'save' : 'custom');
                        }
                        setRenamingPresetId(null);
                      }}
                      className={`min-h-[44px] px-3 py-1 rounded-md border text-xs transition cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-semibold'
                          : 'bg-slate-800/70 border-slate-700 text-slate-300 font-medium'
                      }`}
                    >
                      {preset.name}
                    </button>
                  );
                })}
              </div>
            )}
            <StatusBadge
              tone={
                restDefenseMatrix.stabilityScore >= 75
                  ? 'positive'
                  : restDefenseMatrix.stabilityScore >= 58
                    ? 'warning'
                    : 'critical'
              }
              wrap
              className="font-mono max-w-full text-left"
            >
              {restDefenseMatrix.structureLabel.replace('Rest-Defense', 'Rest Def')} ·{' '}
              {restDefenseMatrix.stabilityScore}
            </StatusBadge>
            {onOpenShareTactics && (
              <button
                type="button"
                onClick={() => {
                  captureEvent('tactics_export_opened', { surface: 'pitch_builder' });
                  onOpenShareTactics();
                }}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1 rounded-lg text-xs font-semibold border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition cursor-pointer whitespace-nowrap"
              >
                <Share2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                <span>Export Tactic</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-slate-400">
              {effectiveLineupMode === 'save'
                ? `Live .fm save lineup (${activeSavedTactic?.name || 'Active Tactic'}) — drag any two tiles or use Swap Players.`
                : effectiveLineupMode === 'custom'
                  ? `Custom ${activeShape} lineup with ${customSlots.length} saved slot ${customSlots.length === 1 ? 'edit' : 'edits'} — drag any two tiles or tap a player to adjust roles.`
                  : effectiveLineupMode === 'bteam'
                    ? 'Rotated B-Team XI for cup fixtures and double-gameweek rotation.'
                    : 'Familiarity-gated Suggested Best XI based on role fit & star ability.'}
            </p>
            {customSlots.length > 0 && (
              <StatusBadge tone="info">
                {customSlots.length} Custom {customSlots.length === 1 ? 'Slot' : 'Slots'} Saved
              </StatusBadge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 3-Way Lineup Mode Switcher */}
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg surface-recessed">
              {savedTacticLineup ? (
                <ToggleButton
                  ref={pitchBannerFocusHandoff.registerTarget('lineup-mode-save')}
                  pressed={effectiveLineupMode === 'save'}
                  onClick={() => setLineupMode('save')}
                  className={`min-h-[44px] desktop-shell:min-h-[34px] px-3 py-1 rounded-md border text-xs font-semibold transition cursor-pointer ${
                    effectiveLineupMode === 'save'
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Last Match XI
                </ToggleButton>
              ) : customSlots.length > 0 ? (
                <ToggleButton
                  ref={pitchBannerFocusHandoff.registerTarget('lineup-mode-custom')}
                  pressed={effectiveLineupMode === 'custom'}
                  onClick={() => setLineupMode('custom')}
                  className={`min-h-[44px] desktop-shell:min-h-[34px] px-3 py-1 rounded-md border text-xs font-semibold transition cursor-pointer ${
                    effectiveLineupMode === 'custom'
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Custom XI
                </ToggleButton>
              ) : null}
              <ToggleButton
                ref={pitchBannerFocusHandoff.registerTarget('lineup-mode-best')}
                pressed={effectiveLineupMode === 'best'}
                onClick={handlePreviewBestXi}
                className={`inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[34px] px-3 py-1 rounded-md border text-xs font-semibold transition cursor-pointer ${
                  effectiveLineupMode === 'best'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <RefreshCw className="w-3 h-3" />
                Best XI
              </ToggleButton>
              <ToggleButton
                pressed={effectiveLineupMode === 'bteam'}
                onClick={() => setLineupMode('bteam')}
                className={`inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[34px] px-3 py-1 rounded-md border text-xs font-semibold transition cursor-pointer ${
                  effectiveLineupMode === 'bteam'
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Users className="w-3 h-3" />
                B-Team
              </ToggleButton>
            </div>

            {effectiveLineupMode !== 'save' && (
              <ToggleButton
                pressed={sharpnessFilter}
                onClick={() => setSharpnessFilter((v) => !v)}
                className={`min-h-[44px] desktop-shell:min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                  sharpnessFilter
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                Sharp Only {sharpnessFilter ? '(≥70%)' : '(Off)'}
              </ToggleButton>
            )}

            <button
              ref={pitchBannerFocusHandoff.registerTarget('reset-slots')}
              type="button"
              onClick={handleResetSlots}
              disabled={customSlots.length === 0}
              className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <RotateCcw aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              <span>Reset Slots</span>
            </button>

            <span
              className="inline-flex flex-wrap items-center gap-1.5 ml-1"
              data-testid="sandbox-toggle-guardrail"
            >
              <label
                title="Test role or player changes with the AI Analyst without changing your saved club roles"
                className="inline-flex min-h-[44px] desktop-shell:min-h-[34px] items-center gap-1.5 text-xs text-slate-400 cursor-pointer"
              >
                <input
                  ref={sandboxCheckboxRef}
                  type="checkbox"
                  checked={applyToAnalystOnly}
                  onChange={(e) => handleSandboxCheckboxChange(e.target.checked)}
                  className="rounded-md border-slate-400 text-emerald-600 focus:ring-emerald-500"
                />
                <span>Analyst Sandbox Only</span>
              </label>
              {isSandboxExitArmed && (
                <>
                  <ActionButton
                    ref={sandboxExitConfirmRef}
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      captureEvent('tactics_sandbox_draft_discarded', {
                        source: 'exit_confirm',
                        edit_count: sandboxDraftChangeCount,
                      });
                      completeSandboxExit();
                      onChangeApplyToAnalystOnly(false);
                    }}
                    className="desktop-shell:min-h-[34px] border border-rose-500/60 py-1"
                  >
                    Discard &amp; Exit
                  </ActionButton>
                  <button
                    type="button"
                    onClick={() => cancelSandboxExit()}
                    className="inline-flex items-center justify-center min-h-[44px] desktop-shell:min-h-[34px] rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1 text-xs font-semibold text-slate-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                  >
                    Cancel
                  </button>
                </>
              )}
              <span {...sandboxExitStatusRegionProps} className="sr-only">
                {sandboxExitStatusMessage}
              </span>
            </span>

            <DisclosureButton
              expanded={showRestDefenseGuide}
              controlsId={restDefenseGuideId}
              onClick={() => setShowRestDefenseGuide((v) => !v)}
              className="inline-flex min-h-[44px] desktop-shell:min-h-[34px] items-center gap-1 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 py-1 type-meta font-semibold text-emerald-300 transition cursor-pointer"
            >
              <HelpCircle className="w-3 h-3 shrink-0" />
              <span>{showRestDefenseGuide ? 'Hide Guide' : 'Rest Defence Guide'}</span>
            </DisclosureButton>

            {/* Preset Rename & Duplicate Controls */}
            {customTacticPresets.length > 0 &&
              (onRenameTacticPreset || onDuplicateTacticPreset) && (
                <div className="inline-flex items-center gap-1.5">
                  {onRenameTacticPreset &&
                    (renamingPresetId === activeTacticPresetId ? (
                      <form
                        className="inline-flex items-center gap-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (renameDraft.trim()) {
                            captureEvent('tactics_preset_renamed', {
                              preset_count: customTacticPresets.length,
                              is_sandbox_mode: applyToAnalystOnly,
                            });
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
                          className="min-h-[44px] desktop-shell:min-h-[34px] w-28 px-2 rounded-md border border-emerald-500/50 surface-recessed text-xs text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                        />
                        <button
                          type="submit"
                          aria-label="Save preset name"
                          className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[34px] desktop-shell:min-w-[34px] inline-flex items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 cursor-pointer"
                        >
                          <Check aria-hidden="true" className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Cancel preset rename"
                          onClick={() => setRenamingPresetId(null)}
                          className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[34px] desktop-shell:min-w-[34px] inline-flex items-center justify-center rounded-md border border-slate-700 bg-slate-800/70 text-slate-300 hover:text-white cursor-pointer"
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
                        className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[34px] desktop-shell:min-w-[34px] inline-flex items-center justify-center rounded-md border border-slate-700 bg-slate-800/70 text-slate-300 hover:text-white transition cursor-pointer"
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
                        onClick={() => {
                          captureEvent('tactics_preset_duplicated', {
                            preset_count: customTacticPresets.length,
                            is_sandbox_mode: applyToAnalystOnly,
                          });
                          onDuplicateTacticPreset(activeTacticPresetId);
                        }}
                        className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[34px] desktop-shell:min-w-[34px] inline-flex items-center justify-center rounded-md border border-slate-700 bg-slate-800/70 text-slate-300 hover:text-white transition cursor-pointer"
                      >
                        <Copy aria-hidden="true" className="w-3.5 h-3.5" />
                      </button>
                    )}
                </div>
              )}
          </div>
        </div>

        {/* Decoded Save Tactic Slots Switcher */}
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
                  className={`min-h-[44px] desktop-shell:min-h-[34px] px-3 py-1 rounded-md border text-xs transition cursor-pointer ${
                    active
                      ? 'bg-sky-500/15 border-sky-400/50 text-sky-300 font-semibold'
                      : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:text-white font-medium'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        {/* Live Decoded FM27 Save Dual-Phase IP -> OOP Slot Shape */}
        {activeSavedTactic && activeSavedTactic.slots && activeSavedTactic.slots.length > 0 && (
          <div className="px-4 py-2 rounded-xl surface-recessed border-sky-500/30 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-bold text-sky-400">
                  Live .fm Save Tactic: {activeSavedTactic.name}
                </span>
                <StatusBadge tone="positive" className="font-mono">
                  IP: {activeSavedTactic.inPossessionFormation || activeShape}
                </StatusBadge>
                <StatusBadge tone="info" className="font-mono">
                  OOP:{' '}
                  {activeSavedTactic.outOfPossessionFormation ||
                    activeSavedTactic.inPossessionFormation ||
                    activeShape}
                </StatusBadge>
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
                  <StatusBadge
                    key={sl.slotIndex}
                    tone={shifted ? 'info' : 'neutral'}
                    className="font-mono"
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
                  </StatusBadge>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Compact Amber Sandbox Draft Status Bar */}
      {applyToAnalystOnly && (
        <div
          data-testid="sandbox-draft-bar"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2 flex flex-wrap items-center justify-between gap-3"
        >
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="flex items-center gap-2 text-xs font-medium text-amber-200"
          >
            <span aria-hidden="true" className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
            <span>
              Sandbox Draft Active · {sandboxDraftChangeCount} unsaved{' '}
              {sandboxDraftChangeCount === 1 ? 'edit' : 'edits'} (Analyst-only)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PrimaryButton
              size="sm"
              disabled={sandboxDraftChangeCount === 0 || !onCommitSandboxDraft}
              onClick={() => {
                if (!onCommitSandboxDraft) return;
                captureEvent('tactics_sandbox_draft_committed', {
                  edit_count: sandboxDraftChangeCount,
                });
                onCommitSandboxDraft();
              }}
              className="min-h-[44px] desktop-shell:min-h-[32px]"
            >
              Commit to Preset
            </PrimaryButton>
            <ArmedConfirmButton
              triggerLabel="Discard Draft"
              confirmLabel="Confirm Discard"
              cancelLabel="Cancel"
              disabled={sandboxDraftChangeCount === 0 || !onDiscardSandboxDraft}
              onConfirm={() => {
                captureEvent('tactics_sandbox_draft_discarded', {
                  source: 'draft_bar',
                  edit_count: sandboxDraftChangeCount,
                });
                pitchBannerFocusHandoff.requestFocus([
                  'reset-slots',
                  'lineup-mode-save',
                  'lineup-mode-custom',
                  'lineup-mode-best',
                  'setup-toggle',
                ]);
                onDiscardSandboxDraft?.();
              }}
              heightClassName="min-h-[44px] desktop-shell:min-h-[32px]"
              armedMessage="Confirm discarding unsaved sandbox draft edits. Press Escape or Cancel to keep them."
              cancelledMessage="Discard draft cancelled."
              confirmedMessage="Sandbox draft discarded."
              data-testid="discard-sandbox-draft-guardrail"
            />
          </div>
        </div>
      )}

      {/* Slim Sky-Tinted Non-Destructive Best XI Preview Bar */}
      {effectiveLineupMode === 'best' && customSlots.length > 0 && (
        <StatusBanner
          severity="status"
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-sky-500/10 border border-sky-500/35"
          bodyClassName="min-w-0"
          actionsClassName="flex flex-wrap items-center gap-2"
          message={
            <p className="text-xs text-sky-300">
              Previewing Best XI. Your {customSlots.length} custom{' '}
              {customSlots.length === 1 ? 'slot' : 'slots'} for {activeShape} remain saved.
            </p>
          }
          actions={
            <>
              <button
                type="button"
                onClick={handleApplyBestXiToCustom}
                className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-md bg-sky-500/20 text-sky-200 border border-sky-500/35 text-xs font-semibold hover:bg-sky-500/30 transition cursor-pointer"
              >
                Apply Best XI to Custom
              </button>
              <button
                type="button"
                onClick={handleReturnToCustomXi}
                className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-md bg-slate-800 text-slate-100 border border-slate-700 text-xs font-semibold hover:bg-slate-700 transition cursor-pointer"
              >
                Return to Custom XI
              </button>
            </>
          }
        />
      )}

      {/* 1-Click Undo Banner after explicit Reset Slots */}
      {undoResetDraft &&
        undoResetDraft.shape === activeShape &&
        undoResetDraft.presetId === activeTacticPresetId && (
          <StatusBanner
            severity="status"
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/35"
            bodyClassName="min-w-0"
            actionsClassName="flex items-center gap-1.5"
            message={
              <p className="text-xs text-amber-200">
                Cleared {undoResetDraft.slots.length} custom{' '}
                {undoResetDraft.slots.length === 1 ? 'slot' : 'slots'} for {undoResetDraft.shape}.
              </p>
            }
            actions={
              <>
                <button
                  type="button"
                  onClick={handleUndoResetSlots}
                  className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-md bg-amber-500/20 text-amber-100 border border-amber-500/40 text-xs font-semibold hover:bg-amber-500/30 transition cursor-pointer"
                >
                  <Undo2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  aria-label="Dismiss reset notice"
                  onClick={() => {
                    pitchBannerFocusHandoff.requestFocus([
                      'reset-slots',
                      'lineup-mode-save',
                      'lineup-mode-custom',
                      'lineup-mode-best',
                      'setup-toggle',
                    ]);
                    setUndoResetDraft(null);
                  }}
                  className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-md text-amber-300 hover:bg-amber-500/15 transition cursor-pointer"
                >
                  <X aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              </>
            }
          />
        )}

      {/* 1-Click Undo Banner after Atomic Pitch Swap */}
      {undoSwapDraft &&
        undoSwapDraft.shape === activeShape &&
        undoSwapDraft.presetId === activeTacticPresetId && (
          <StatusBanner
            severity="status"
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/35"
            bodyClassName="min-w-0"
            actionsClassName="flex items-center gap-1.5"
            message={
              <p className="text-xs text-emerald-200">
                Swapped <strong>{undoSwapDraft.summary}</strong> (IP/OOP slot roles preserved).
              </p>
            }
            actions={
              <>
                <button
                  type="button"
                  onClick={handleUndoSwap}
                  className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md bg-emerald-500/20 text-emerald-100 border border-emerald-500/40 text-xs font-semibold hover:bg-emerald-500/30 transition cursor-pointer"
                >
                  <Undo2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  <span>Undo Swap</span>
                </button>
                <button
                  type="button"
                  aria-label="Dismiss swap notice"
                  onClick={() => {
                    pitchBannerFocusHandoff.requestFocus([
                      'reset-slots',
                      'lineup-mode-save',
                      'lineup-mode-custom',
                      'lineup-mode-best',
                      'setup-toggle',
                    ]);
                    setUndoSwapDraft(null);
                  }}
                  className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] rounded-md text-emerald-300 hover:bg-emerald-500/15 transition cursor-pointer"
                >
                  <X aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              </>
            }
          />
        )}

      {/* Main Grid: Pitch Canvas + Selected Slot Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Visual Pitch */}
        <div className="lg:col-span-7 space-y-2">
          {/* Merged Pitch View Lens Radiogroup + 3-Stage Game-Phase Bar + Avg XI Fit (single row on md+; mobile uses toolbar MobileViewLensPicker for lens) */}
          <div
            data-testid="pitch-toolbar"
            className="flex flex-wrap items-center justify-between gap-0.5"
          >
            <div
              role="radiogroup"
              aria-label="Pitch view lens"
              className="hidden md:grid grid-cols-4 lg:flex gap-0.5 p-0.5 rounded-xl surface-recessed min-w-[240px] lg:min-w-0 shrink-0"
            >
              {pitchLensTabs.map((lens, index) => {
                const active = pitchLens === lens.id;
                return (
                  <button
                    key={lens.id}
                    ref={(el) => {
                      pitchLensRadioRefs.current[index] = el;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    tabIndex={active ? 0 : -1}
                    onClick={() => setPitchLens(lens.id)}
                    onKeyDown={(e) => handlePitchLensKeyDown(e, index)}
                    className={`min-h-[44px] desktop-shell:min-h-[30px] px-1 py-1 rounded-lg border text-xs font-semibold transition cursor-pointer text-center whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {lens.label}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label="Game phase stage"
              className="flex flex-wrap gap-0.5 p-0.5 rounded-xl surface-recessed w-full md:w-auto md:shrink-0"
            >
              {GAME_PHASE_STAGES.map((stage) => {
                const active = gamePhaseStage === stage.id;
                return (
                  <ToggleButton
                    key={stage.id}
                    pressed={active}
                    onClick={() => {
                      setGamePhaseStage(stage.id);
                      if (ballSimEnabled) {
                        pitchCanvasHandleRef.current?.setStagePreset(stage.id);
                      }
                    }}
                    className={`flex-1 md:flex-none min-w-[5.5rem] md:min-w-0 min-h-[44px] desktop-shell:min-h-[28px] px-1 py-1 rounded-lg text-xs font-semibold transition cursor-pointer text-center whitespace-normal md:whitespace-nowrap leading-tight ${
                      active
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/45'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    {stage.label}
                  </ToggleButton>
                );
              })}
            </div>

            {/* Interactive Ball-Zone Simulator Controls */}
            <div
              role="group"
              aria-label="Ball simulator controls"
              className="flex flex-wrap items-center gap-0.5 min-w-0 max-w-full w-full md:w-auto md:shrink-0"
            >
              <ToggleButton
                pressed={ballSimEnabled}
                onClick={() => {
                  const next = !ballSimEnabled;
                  setBallSimEnabled(next);
                  captureEvent('tactics_ball_sim_toggled', { enabled: next });
                }}
                data-testid="ball-sim-toggle"
                className={`inline-flex items-center gap-0.5 min-h-[44px] desktop-shell:min-h-[30px] px-1 py-1 rounded-lg border text-xs font-semibold transition cursor-pointer whitespace-normal sm:whitespace-nowrap ${
                  ballSimEnabled
                    ? 'bg-amber-400/20 border-amber-400/60 text-amber-200'
                    : 'bg-slate-800/70 border-slate-700 text-slate-200 hover:border-amber-400/50'
                }`}
              >
                <CircleDot aria-hidden="true" className="w-3 h-3 shrink-0" />
                <span>Ball Sim</span>
              </ToggleButton>

              {ballSimEnabled && (
                <>
                  <ToggleButton
                    pressed={showZoneOverloadGrid}
                    onClick={() => {
                      const next = !showZoneOverloadGrid;
                      setShowZoneOverloadGrid(next);
                      captureEvent('tactics_zone_grid_toggled', { enabled: next });
                    }}
                    aria-label="15-Zone Grid"
                    title="Toggle 15-Zone Grid"
                    data-testid="zone-overload-grid-toggle"
                    className={`inline-flex items-center gap-0.5 min-h-[44px] desktop-shell:min-h-[30px] px-1 py-1 rounded-lg border text-xs font-semibold transition cursor-pointer whitespace-normal sm:whitespace-nowrap ${
                      showZoneOverloadGrid
                        ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                        : 'bg-slate-800/70 border-slate-700 text-slate-200'
                    }`}
                  >
                    <Grid3X3 aria-hidden="true" className="w-3 h-3 shrink-0" />
                    <span>Grid</span>
                  </ToggleButton>

                  <button
                    type="button"
                    onClick={() => pitchCanvasHandleRef.current?.resetBall()}
                    aria-label="Reset ball position to centre circle"
                    title="Reset Ball"
                    data-testid="ball-sim-reset"
                    className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[30px] desktop-shell:min-w-[28px] px-1 py-1 rounded-lg border border-slate-700 bg-slate-800/70 text-slate-200 hover:text-white text-xs font-semibold transition cursor-pointer whitespace-normal sm:whitespace-nowrap"
                  >
                    <RotateCcw aria-hidden="true" className="w-3 h-3 shrink-0" />
                    <span className="sr-only">Reset Ball</span>
                  </button>
                </>
              )}
            </div>

            <span className="type-meta font-mono text-slate-400 tabular-nums shrink-0 md:ml-auto">
              Avg XI Fit: <strong className="text-emerald-400">{activeAvgFit}%</strong>
            </span>
          </div>

          {/* Slim Swap Mode Status Banner */}
          {swapMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-400/35 text-amber-200 text-xs">
              <div
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="flex items-center gap-2"
              >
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
                className="min-h-[44px] desktop-shell:min-h-[36px] px-2 rounded-md text-micro font-semibold text-amber-200 hover:bg-amber-500/15 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          <PitchCanvasLayer
            ref={pitchCanvasHandleRef}
            activeShape={activeShape}
            activeTacticPresetId={activeTacticPresetId}
            selectedSavedTacticIndex={selectedSavedTacticIndex}
            activeSlots={activeSlots}
            selectedSlotId={selectedSlot?.slotId}
            restDefenseMatrix={restDefenseMatrix}
            restNodeMap={restNodeMap}
            baseOpponentMarkers={baseOpponentMarkers}
            pitchPhaseMode={pitchPhaseMode}
            phaseToggle={phaseToggle}
            pitchLens={pitchLens}
            gamePhaseStage={gamePhaseStage}
            ballSimEnabled={ballSimEnabled}
            showZoneOverloadGrid={showZoneOverloadGrid}
            showOpponentOverlay={showOpponentOverlay}
            ballLineOfEngagement={ballLineOfEngagement}
            ballPressingIntensity={ballPressingIntensity}
            effectiveLineupMode={effectiveLineupMode}
            swapMode={swapMode}
            swapSourceSlotId={swapSourceSlotId}
            activeSuspensions={activeSuspensions}
            nextCompetitionName={nextCompetitionName}
            slotHasCustomWeights={slotHasCustomWeights}
            onSelectSlot={setSelectedSlotId}
            onSetSwapSourceSlotId={setSwapSourceSlotId}
            onSwapSlots={handleSwapSlots}
            onStageChange={handleBallStageChange}
            onBallSettled={handleBallSettled}
          />

          {/* Docked Tap-to-Inspect IP/OOP Strip with View Card, Position Cover, & Role Weights */}
          <PitchInspectStrip
            slot={selectedSlot}
            restNode={selectedRestNode}
            coverCount={selectedSlotCoverCandidates.length}
            transitionShiftLabel={selectedTransitionVector?.shiftLabel}
            opposingLaneLabel={selectedOpposingLaneLabel}
            hasCustomRoleWeights={selectedSlotHasCustomWeights}
            onViewCard={handleInspectViewCard}
            onOpenCover={handleOpenCoverSheet}
            onOpenRoleWeights={handleOpenInspectRoleWeights}
            onJumpToEditor={handleJumpToSlotEditor}
          />

          {showCoverSheet && selectedSlot && (
            <OverlayBoundary
              scopeLabel="Position Depth and Cover"
              size="compact"
              onClose={handleCloseCoverSheet}
            >
              <PitchPositionCoverSheet
                isOpen={showCoverSheet}
                onClose={handleCloseCoverSheet}
                slot={selectedSlot}
                candidates={selectedSlotCoverCandidates}
                recruitmentTargets={recruitmentTargets}
                currencySymbol={currencySymbol}
                sessionStorage={sessionStorage}
                customRoleWeights={roleWeightStore.activeRoleWeights}
                readOnly={effectiveLineupMode === 'bteam'}
                onSwapIntoSlot={handleAssignPlayerToSelectedSlot}
                onSelectPlayer={onSelectPlayer}
                onAskAnalyst={onAskAnalyst}
                onOpenFullShortlistForSlot={onOpenFullShortlistForSlot}
              />
            </OverlayBoundary>
          )}

          {showRoleWeightsDrawer && selectedSlot && (
            <OverlayBoundary
              scopeLabel="Role Weight Editor"
              onClose={() => setShowRoleWeightsDrawer(false)}
            >
              <RoleWeightEditorDrawer
                isOpen={showRoleWeightsDrawer}
                onClose={() => setShowRoleWeightsDrawer(false)}
                slotLabel={selectedSlot.label}
                ipRoleName={selectedSlot.ipRole}
                oopRoleName={selectedSlot.oopRole}
                initialPhase={pitchPhaseMode === 'oop' ? 'out' : 'in'}
                players={players}
                profiles={roleWeightStore.profiles}
                activeProfileId={roleWeightStore.activeProfileId}
                activeProfile={roleWeightStore.activeProfile}
                activeRoleWeights={roleWeightStore.activeRoleWeights}
                onSelectProfile={roleWeightStore.selectProfile}
                onCreateProfile={roleWeightStore.createProfile}
                onDeleteProfile={roleWeightStore.deleteProfile}
                onSaveRoleWeights={roleWeightStore.saveRoleWeights}
                onResetRoleWeights={roleWeightStore.resetRoleWeights}
                onResetAllWeights={roleWeightStore.resetAllRoles}
                onImportProfileJson={roleWeightStore.importProfileJson}
              />
            </OverlayBoundary>
          )}

          {/* Swipeable 2-Row Matchday Bench Rail */}
          <PitchBenchRail
            benchEntries={benchEntries}
            selectedSlot={selectedSlot}
            readOnly={effectiveLineupMode === 'bteam'}
            onAssignToSelectedSlot={handleAssignPlayerToSelectedSlot}
          />

          {/* 5-Lane Rest-Defence Corridor Status Bar (tappable on mobile) */}
          <div className="space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-1.5">
              {restDefenseMatrix.lanes.map((lane, laneIndex) => {
                const isActiveLane = selectedLaneName === lane.lane;
                const isLastLane = laneIndex === restDefenseMatrix.lanes.length - 1;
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
                    className={`min-h-[44px] desktop-shell:min-h-0 flex flex-col justify-center items-center min-w-0 overflow-hidden ${isLastLane ? 'col-span-2 sm:col-span-1 ' : ''}rounded-lg border px-2 py-1.5 text-center transition cursor-pointer ${badgeCls} ${
                      isActiveLane ? 'ring-2 ring-white/80' : ''
                    }`}
                  >
                    <div className="w-full type-pitch-chip sm:text-2xs font-bold leading-tight break-words">
                      {lane.lane}
                    </div>
                    <div className="w-full type-pitch-chip sm:text-2xs leading-tight break-words">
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
                    className="rounded-lg surface-recessed px-3 py-2 type-meta text-slate-200 flex items-center justify-between gap-2"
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
                      className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[30px] desktop-shell:min-w-0 px-3 rounded-md text-slate-400 hover:text-white type-meta font-semibold shrink-0 cursor-pointer"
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
                className="rounded-xl surface-recessed border-emerald-500/25 p-4 space-y-3 text-xs text-slate-300"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="heading-card text-emerald-300 flex items-center gap-1.5">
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
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-3 py-1.5">
                    <div className="font-bold text-emerald-300">Green Ring &amp; Dashed Shield</div>
                    <div className="text-slate-300 mt-0.5">
                      <strong>Base Anchors</strong> — stay behind the ball to stop counter-attacks
                      immediately.
                    </div>
                  </div>
                  <div className="rounded-lg border border-sky-500/30 bg-sky-950/20 px-3 py-1.5">
                    <div className="font-bold text-sky-300">Blue Ring</div>
                    <div className="text-slate-300 mt-0.5">
                      <strong>Shuttles</strong> — support attacks, then counter-press or sprint back
                      to plug gaps.
                    </div>
                  </div>
                  <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-1.5">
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

          {/* Editable Preset Team Instructions Card (or Read-Only Save Tactic Instructions) */}
          <div className="space-y-2 desktop-shell:space-y-0">
            {(() => {
              const activeInstructionCount =
                (effectiveTeamInstructions?.inPossession?.length ?? 0) +
                (effectiveTeamInstructions?.inTransition?.length ?? 0) +
                (effectiveTeamInstructions?.outOfPossession?.length ?? 0);
              return (
                <DisclosureButton
                  expanded={showMobileTeamInstructions}
                  controlsId={mobileTeamInstructionsId}
                  onClick={() => setShowMobileTeamInstructions((prev) => !prev)}
                  className="desktop-shell:hidden w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-800 bg-slate-900 text-left flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors"
                >
                  <div className="min-w-0 flex-1 flex items-center gap-3">
                    <SlidersHorizontal
                      className="w-4 h-4 text-emerald-500 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-white truncate">
                        Team Instructions · {activePreset?.name ?? 'Home'}
                      </div>
                      <div className="type-meta text-slate-400 truncate">
                        {effectiveMentality || 'Balanced'}
                        {activeInstructionCount > 0
                          ? ` · ${activeInstructionCount} active`
                          : ' · Tap to edit'}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 inline-flex items-center gap-1 type-meta font-semibold text-emerald-300">
                    <span>{showMobileTeamInstructions ? 'Hide' : 'Edit'}</span>
                    {showMobileTeamInstructions ? (
                      <ChevronUp className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4" aria-hidden="true" />
                    )}
                  </span>
                </DisclosureButton>
              );
            })()}
            <div
              id={mobileTeamInstructionsId}
              className={showMobileTeamInstructions ? 'block' : 'hidden desktop-shell:block'}
            >
              <PresetTeamInstructionsEditor
                presetName={activePreset?.name ?? 'Home'}
                mentality={effectiveMentality}
                teamInstructions={effectiveTeamInstructions}
                readOnly={isSaveModeInstructions}
                canLoadFromSave={Boolean(savedTacticInstructions)}
                saveTacticLabel={activeSavedTactic?.name || undefined}
                onChangeMentality={(mentality) =>
                  handleUpdateActivePresetInstructions({ mentality })
                }
                onChangeTeamInstructions={(teamInstructions) =>
                  handleUpdateActivePresetInstructions({ teamInstructions })
                }
                onCopyToPreset={handleCopySaveToPreset}
                onLoadFromSave={handleLoadInstructionsFromSave}
                onResetDefaults={handleResetPresetInstructions}
              />
            </div>
          </div>
        </div>

        {/* Slot Role & Player Editor */}
        <div
          ref={slotEditorRef}
          className="lg:col-span-5 space-y-2 desktop-shell:space-y-4 scroll-mt-20"
        >
          {selectedSlot && (
            <div className="space-y-2 desktop-shell:space-y-0">
              <DisclosureButton
                expanded={showMobileSlotEditor}
                controlsId={mobileSlotEditorId}
                onClick={() => setShowMobileSlotEditor((prev) => !prev)}
                className="desktop-shell:hidden w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-800 bg-slate-900 text-left flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors"
              >
                <div className="min-w-0 flex-1 flex items-center gap-3">
                  <Pencil className="w-4 h-4 text-sky-500 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-white truncate">
                      Edit Slot: {selectedSlot.label} ·{' '}
                      {selectedSlot.player ? selectedSlot.player.name : 'Unassigned'}
                    </div>
                    <div className="type-meta text-slate-400 truncate">
                      {selectedSlot.player ? `Fit ${selectedSlot.combinedFitPct}% · ` : ''}
                      Change player or IP / OOP role
                    </div>
                  </div>
                </div>
                <span className="shrink-0 inline-flex items-center gap-1 type-meta font-semibold text-emerald-300">
                  <span>{showMobileSlotEditor ? 'Hide' : 'Edit'}</span>
                  {showMobileSlotEditor ? (
                    <ChevronUp className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  )}
                </span>
              </DisclosureButton>
              <div
                id={mobileSlotEditorId}
                className={`${showMobileSlotEditor ? 'block' : 'hidden desktop-shell:block'} p-4 rounded-xl surface-recessed space-y-3`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-xs font-mono font-bold text-emerald-400">
                      SLOT: {selectedSlot.label} ({selectedSlot.positionGroup})
                    </span>
                    <SectionHeading level={2} scale="section" className="text-slate-100">
                      {selectedSlot.player ? selectedSlot.player.name : 'Unassigned Slot'}
                    </SectionHeading>
                    {selectedSlot.player &&
                      (() => {
                        const dur = computeDurabilityProfile(selectedSlot.player);
                        return (
                          <div className="type-meta font-mono text-slate-400 mt-0.5">
                            {dur.label} · {dur.summary}
                          </div>
                        );
                      })()}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedSlot.player && onSelectPlayer && (
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedSlot.player) onSelectPlayer(selectedSlot.player);
                        }}
                        className="min-h-[44px] desktop-shell:min-h-[30px] px-3 py-1 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 transition cursor-pointer"
                      >
                        View Card
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowCoverSheet(true)}
                      className="min-h-[44px] desktop-shell:min-h-[30px] px-3 py-1 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 transition cursor-pointer"
                    >
                      Cover ({selectedSlotCoverCandidates.length})
                    </button>
                    <button
                      type="button"
                      data-testid="open-role-weights-btn"
                      onClick={() => {
                        captureEvent('role_weight_editor_opened', {
                          source: 'slot_editor',
                          has_custom_weights: slotHasCustomWeights(selectedSlot),
                        });
                        setShowRoleWeightsDrawer(true);
                      }}
                      className={`inline-flex items-center gap-1.5 min-h-[44px] desktop-shell:min-h-[30px] px-3 py-1 rounded-md border text-xs font-medium transition cursor-pointer ${
                        slotHasCustomWeights(selectedSlot)
                          ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                          : 'border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200'
                      }`}
                    >
                      <SlidersHorizontal aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {slotHasCustomWeights(selectedSlot) ? 'Weights (Custom)' : 'Role Weights'}
                      </span>
                    </button>
                    {selectedSlot.player && (
                      <StatusBadge
                        tone={getRoleFitTone(selectedSlot.combinedFitPct)}
                        wrap
                        className="font-mono"
                      >
                        Fit {selectedSlot.combinedFitPct}% (IP {selectedSlot.ipFitPct}% / OOP{' '}
                        {selectedSlot.oopFitPct}%)
                      </StatusBadge>
                    )}
                  </div>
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
                    <div
                      className={`rounded-lg border px-3 py-2 type-meta space-y-0.5 ${badgeCls}`}
                    >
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

                {/* Transition & Matchup Callout */}
                {(selectedTransitionVector || selectedOpposingLaneLabel) && (
                  <div
                    data-testid="desktop-transition-matchup"
                    className="rounded-lg border border-sky-500/35 bg-slate-900 px-3 py-2 space-y-1 text-xs"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-sky-300">
                      <ArrowLeftRight aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                      <span>Transition &amp; Matchup</span>
                    </div>
                    {selectedTransitionVector && (
                      <div className="flex items-center justify-between gap-2 py-1 border-b border-slate-800">
                        <span className="text-slate-400">Shift:</span>
                        <span className="font-mono font-semibold text-slate-100">
                          {selectedTransitionVector.shiftLabel}
                        </span>
                      </div>
                    )}
                    {selectedOpposingLaneLabel && (
                      <div className="flex items-center justify-between gap-2 py-1">
                        <span className="text-slate-400">Opposing Lane:</span>
                        <span className="font-mono font-semibold text-rose-300 text-right">
                          {selectedOpposingLaneLabel}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Player Override Selector */}
                <div className="space-y-1">
                  <label
                    htmlFor="ip-slot-player"
                    className="block type-meta font-semibold text-slate-400"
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
                    className="w-full min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg text-xs bg-slate-900 border border-slate-700 text-slate-100"
                  >
                    <option value="">Auto-pick best fit</option>
                    {players.map((p) => {
                      const sc = evaluatePlayerForSlot(
                        p,
                        selectedSlot.positionGroup,
                        selectedSlot.ipRole,
                        selectedSlot.oopRole,
                        selectedSlot.flank,
                        roleWeightStore.activeRoleWeights,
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
                          {p.name} ({p.position}) · {sc.combinedFitPct}% · Sta{' '}
                          {dur.stamina !== null ? dur.stamina : '--'}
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
                    className="block type-meta font-semibold text-emerald-400"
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
                    className="w-full min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg text-xs bg-slate-900 border border-slate-700 text-slate-100"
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
                    className="block type-meta font-semibold text-sky-400"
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
                    className="w-full min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg text-xs bg-slate-900 border border-slate-700 text-slate-100"
                  >
                    {oopOptionsForSelected.map((r) => (
                      <option key={r.name} value={r.name}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* Live Tactical Guardrails & Pre-Match Diagnostics Panel */}
          <div className="space-y-2 desktop-shell:space-y-0">
            {(() => {
              const totalGuardrailAlerts = synergyReport.alerts.length + guardrails.length;
              return (
                <DisclosureButton
                  expanded={showMobileDiagnostics}
                  controlsId={mobileDiagnosticsId}
                  onClick={() => setShowMobileDiagnostics((prev) => !prev)}
                  className="desktop-shell:hidden w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-800 bg-slate-900 text-left flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors"
                >
                  <div className="min-w-0 flex-1 flex items-center gap-3">
                    <Shield className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-white truncate">
                        Tactical Guardrails
                      </div>
                      <div className="type-meta text-slate-400 truncate">
                        Fit {activeAvgFit}% ·{' '}
                        {totalGuardrailAlerts === 0
                          ? 'ALL CLEAR'
                          : `${totalGuardrailAlerts} Alert${totalGuardrailAlerts === 1 ? '' : 's'}`}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 inline-flex items-center gap-1 type-meta font-semibold text-emerald-300">
                    <span>{showMobileDiagnostics ? 'Hide' : 'View'}</span>
                    {showMobileDiagnostics ? (
                      <ChevronUp className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4" aria-hidden="true" />
                    )}
                  </span>
                </DisclosureButton>
              );
            })()}
            <div
              id={mobileDiagnosticsId}
              className={showMobileDiagnostics ? 'block' : 'hidden desktop-shell:block'}
            >
              <PreMatchDiagnosticsPanel
                synergyReport={synergyReport}
                guardrails={guardrails}
                avgFitPct={activeAvgFit}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const InteractivePitchBuilder = React.memo(InteractivePitchBuilderInner);
