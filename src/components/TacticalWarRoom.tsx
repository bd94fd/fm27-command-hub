import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { DisclosureButton } from './DisclosureButton';
import { getTacticsMountRequestKey, useSubtabTelemetry } from '../hooks/useSubtabTelemetry';
import { captureEvent } from '../utils/telemetry';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { LazyBoundary } from './LazyBoundary';
import { MobileSubTabBar } from './mobile/MobileSubTabBar';
import { ToggleButton } from './ToggleButton';
import { WorkspaceCardSkeleton } from './WorkspaceSkeletons';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Crosshair,
  Share2,
  Shield,
  Smartphone,
} from 'lucide-react';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { useInnerTabSwipe } from '../hooks/useMobileSwipeNav';
import { useRovingTablist } from '../hooks/useRovingTablist';
import { EmptyStatePanel } from './EmptyStatePanel';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { EMPTY_STATES, type ImportCoverage } from '../utils/emptyStateCopy';
import { formatDisplayDate } from '../utils/dateFormat';
import { CustomSetPieceRoutinesByCategory, MatchLogEntry, PlayerRecord } from '../types/fm27';
import { isFirstTeamPlayer } from '../utils/squadPoolSummary';
import { ActiveSuspensionRecord, CompetitionRegistrationRules } from '../types/fmSave';
import { HydratedSaveState } from '../utils/fmSaveHydrator';
import {
  type BestXiResult,
  FormationPresetKey,
  SolvedSlot,
  buildRoleOnlyCustomSlotsKey,
  isSuspensionActiveForCompetition,
  parseRoleOnlyCustomSlotsKey,
  solveBestXi,
} from '../utils/bestXiSolver';
import {
  type CustomTacticPreset,
  type PersistedCustomSlot,
  type PersistedCustomSlotsByShape,
  type PresetTeamInstructions,
} from '../services/fmStorage';
import { resolveActiveSavedTacticIndex } from '../utils/pitchTacticHelpers';
import { setCustomSlotsForShape } from '../utils/campaignState';
import { emitFeedback, emitStorageQuotaWarning, feedback } from '../utils/feedbackBus';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { useRoleWeightProfiles } from '../hooks/useRoleWeightProfiles';
import {
  FM27_MATCHDAY_COMPANION_KEY,
  buildMatchdayFixtureKey,
  clearMatchdayChecklistForFixture,
  loadMatchdayCompanionState,
  restoreMatchdayChecklistForFixture,
  saveMatchdayCompanionState,
  toggleMatchdayChecklistItem,
  type PersistedMatchdayCompanionState,
} from '../utils/matchdayCompanionState';
import { InteractivePitchBuilder } from './InteractivePitchBuilder';
import { WorkspaceHeaderRow, WorkspaceViewShell } from './shell/WorkspaceViewShell';

const LastMatchTacticBlueprintCard = createRetryableLazy(
  () =>
    import('./LastMatchTacticBlueprintCard').then((m) => ({
      default: m.LastMatchTacticBlueprintCard,
    })),
  'TacticalWarRoom:LastMatchTacticBlueprintCard',
);

const MatchPrepCard = createRetryableLazy(
  () => import('./MatchPrepCard').then((m) => ({ default: m.MatchPrepCard })),
  'TacticalWarRoom:MatchPrepCard',
);
const MatchdayCompanionView = createRetryableLazy(
  () =>
    import('./MatchdayCompanionView').then((m) => ({
      default: m.MatchdayCompanionView,
    })),
  'TacticalWarRoom:MatchdayCompanionView',
);
const PlayVsInstructionsCard = createRetryableLazy(
  () =>
    import('./PlayVsInstructionsCard').then((m) => ({
      default: m.PlayVsInstructionsCard,
    })),
  'TacticalWarRoom:PlayVsInstructionsCard',
);
const SetPiecesAndTraining = createRetryableLazy(
  () =>
    import('./SetPiecesAndTraining').then((m) => ({
      default: m.SetPiecesAndTraining,
    })),
  'TacticalWarRoom:SetPiecesAndTraining',
);

export type TacticsSubTab = 'pitch' | 'prep' | 'setpieces';

interface TacticalWarRoomProps {
  players: PlayerRecord[];
  matches?: MatchLogEntry[];
  saveDate: string;
  nextFixture: string;
  clubName: string;
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  isColdStartHydrated?: boolean;
  activeSuspensions?: ActiveSuspensionRecord[];
  competitionRules?: CompetitionRegistrationRules | null;
  hydratedFmSave?: HydratedSaveState | null;
  importCoverage?: ImportCoverage;
  activeShape?: FormationPresetKey;
  customSlots?: PersistedCustomSlot[];
  customSlotsByShape?: PersistedCustomSlotsByShape;
  customTacticPresets?: CustomTacticPreset[];
  activeTacticPresetId?: string;
  selectedSavedTacticIndex?: number;
  onSelectSavedTacticIndex?: (index: number) => void;
  onSelectTacticPreset?: (presetId: string) => void;
  onRenameTacticPreset?: (presetId: string, nextName: string) => void;
  onDuplicateTacticPreset?: (sourcePresetId: string) => void;
  onUpdateTacticPresetInstructions?: (
    presetId: string,
    update: { mentality?: string; teamInstructions?: PresetTeamInstructions },
  ) => void;
  applyToAnalystOnly?: boolean;
  sandboxDraftChangeCount?: number;
  onCommitSandboxDraft?: () => void;
  onDiscardSandboxDraft?: () => void;
  initialSubTab?: TacticsSubTab;
  matchdayCompanionRequest?: { requestId: number } | null;
  onConsumeMatchdayCompanionRequest?: (requestId: number) => void;
  onSubTabChange?: (tab: TacticsSubTab) => void;
  onChangeShape?: (shape: FormationPresetKey) => void;
  onChangeCustomSlots?: (slots: PersistedCustomSlot[]) => void;
  customSetPieceRoutines?: CustomSetPieceRoutinesByCategory;
  onChangeCustomSetPieceRoutines?: (next: CustomSetPieceRoutinesByCategory | undefined) => void;
  onChangeApplyToAnalystOnly?: (val: boolean) => void;
  onSolvedLineupChange?: (slots: SolvedSlot[]) => void;
  onOpenShareTactics?: () => void;
  dictionaryVersion?: number;
  onAskAnalyst?: (prompt: string) => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
  onOpenFullShortlistForSlot?: (slot: SolvedSlot) => void;
  snapshotResetNonce?: number;
}

const EMPTY_SUSPENSIONS: ActiveSuspensionRecord[] = [];
const EMPTY_MATCHES: MatchLogEntry[] = [];
const EMPTY_TACTIC_PRESETS: CustomTacticPreset[] = [];
const TACTICS_SUB_TABS: readonly TacticsSubTab[] = ['pitch', 'prep', 'setpieces'];

const TacticsCompanionModeContext = createContext<
  readonly [boolean, React.Dispatch<React.SetStateAction<boolean>>]
>([false, () => {}]);

interface TacticsCompanionModeProviderProps {
  children: React.ReactNode;
  matchdayCompanionRequest?: { requestId: number } | null;
  onConsumeMatchdayCompanionRequest?: (requestId: number) => void;
}

const TacticsCompanionModeProvider: React.FC<TacticsCompanionModeProviderProps> = ({
  children,
  matchdayCompanionRequest = null,
  onConsumeMatchdayCompanionRequest,
}) => {
  const [companionMode, setCompanionMode] = useState<boolean>(() =>
    Boolean(matchdayCompanionRequest),
  );
  const lastHandledRequestIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!matchdayCompanionRequest) return;
    const { requestId } = matchdayCompanionRequest;
    if (lastHandledRequestIdRef.current === requestId) return;
    lastHandledRequestIdRef.current = requestId;
    setCompanionMode(true);
    onConsumeMatchdayCompanionRequest?.(requestId);
  }, [matchdayCompanionRequest, onConsumeMatchdayCompanionRequest]);

  const value = useMemo(() => [companionMode, setCompanionMode] as const, [companionMode]);
  return <TacticsCompanionModeContext value={value}>{children}</TacticsCompanionModeContext>;
};

interface MatchdayCompanionContainerProps {
  panelProps: React.HTMLAttributes<HTMLDivElement>;
  subTab: TacticsSubTab;
  onChangeSubTab: (next: TacticsSubTab) => void;
  hasSquad: boolean;
  displayClub: string;
  saveDate: string;
  nextFixture: string;
  activeShape: FormationPresetKey;
  effectiveSolvedSlots: SolvedSlot[];
  scopedPlayers: PlayerRecord[];
  snapshotResetNonce: number;
  children?: React.ReactNode;
}

const MatchdayCompanionContainer: React.FC<MatchdayCompanionContainerProps> = React.memo(
  ({
    panelProps,
    subTab,
    onChangeSubTab,
    hasSquad,
    displayClub,
    saveDate,
    nextFixture,
    activeShape,
    effectiveSolvedSlots,
    scopedPlayers,
    snapshotResetNonce,
    children,
  }) => {
    const [companionMode] = useContext(TacticsCompanionModeContext);
    useInnerTabSwipe(
      ['pitch', 'prep', 'setpieces'] as const,
      subTab,
      onChangeSubTab,
      !companionMode,
    );
    const { isDemoMode, sessionResetNonce, storage: sessionStorage } = useWorkspaceSession();
    const [companionState, setCompanionState] = useState<PersistedMatchdayCompanionState>(() =>
      loadMatchdayCompanionState(sessionStorage),
    );
    const lastCompanionResetKeyRef = useRef<string>(`${snapshotResetNonce}::${sessionResetNonce}`);
    const lastCompanionStorageRef = useRef(sessionStorage);

    useEffect(() => {
      const nextResetKey = `${snapshotResetNonce}::${sessionResetNonce}`;
      if (
        lastCompanionResetKeyRef.current !== nextResetKey ||
        lastCompanionStorageRef.current !== sessionStorage
      ) {
        lastCompanionResetKeyRef.current = nextResetKey;
        lastCompanionStorageRef.current = sessionStorage;
        setCompanionState(loadMatchdayCompanionState(sessionStorage));
      }
    }, [snapshotResetNonce, sessionResetNonce, sessionStorage]);

    useEffect(() => {
      if (isDemoMode) return;
      return subscribeCrossTabStore('matchdayCompanion', () => {
        setCompanionState(loadMatchdayCompanionState(sessionStorage));
        emitFeedback({ text: 'Matchday companion updated from another tab.', tone: 'info' });
      });
    }, [isDemoMode, sessionStorage]);

    const matchdayFixtureKey = useMemo(
      () => buildMatchdayFixtureKey(saveDate, nextFixture),
      [saveDate, nextFixture],
    );
    const companionStateRef = useRef(companionState);
    companionStateRef.current = companionState;
    const companionCheckedItems = companionState.checkedByFixture[matchdayFixtureKey] ?? {};

    const persistCompanionState = useCallback(
      (next: PersistedMatchdayCompanionState): boolean => {
        if (saveMatchdayCompanionState(next, sessionStorage)) return true;
        emitStorageQuotaWarning({
          storeKey: FM27_MATCHDAY_COMPANION_KEY,
          featureLabel: 'Matchday companion',
        });
        return false;
      },
      [sessionStorage],
    );

    const handleToggleCompanionCheck = useCallback(
      (itemId: string) => {
        setCompanionState((prev) => {
          const next = toggleMatchdayChecklistItem(prev, matchdayFixtureKey, itemId);
          persistCompanionState(next);
          return next;
        });
      },
      [matchdayFixtureKey, persistCompanionState],
    );

    const handleResetCompanionChecklist = useCallback(() => {
      const current = companionStateRef.current;
      const checkedSnapshot = Object.fromEntries(
        Object.entries(current.checkedByFixture[matchdayFixtureKey] ?? {}).filter(([, v]) => v),
      );
      const clearedCount = Object.keys(checkedSnapshot).length;
      if (clearedCount === 0) return;

      const fixtureKey = matchdayFixtureKey;
      const next = clearMatchdayChecklistForFixture(current, fixtureKey);
      setCompanionState(next);
      if (!persistCompanionState(next)) return;

      let undone = false;
      const itemLabel = clearedCount === 1 ? 'checklist item' : 'checklist items';
      feedback.undo(`Reset ${clearedCount} matchday ${itemLabel}`, () => {
        if (undone) return;
        undone = true;
        const restored = restoreMatchdayChecklistForFixture(
          companionStateRef.current,
          fixtureKey,
          checkedSnapshot,
        );
        setCompanionState(restored);
        persistCompanionState(restored);
      });
    }, [matchdayFixtureKey, persistCompanionState]);

    const handleCompanionWakeLockChange = useCallback(
      (enabled: boolean) => {
        setCompanionState((prev) => {
          const next: PersistedMatchdayCompanionState = {
            ...prev,
            wakeLockEnabled: enabled,
          };
          persistCompanionState(next);
          return next;
        });
      },
      [persistCompanionState],
    );

    const showCompanion = hasSquad && companionMode && effectiveSolvedSlots.length > 0;

    return (
      /* Keep MatchdayCompanionView mounted (hidden via CSS) while companionMode is active so checklist & wake lock survive tab switches */
      <div {...panelProps} className={subTab === 'prep' ? 'space-y-4' : 'hidden'}>
        {showCompanion && (
          <LazyBoundary
            scopeLabel="Matchday Touchline Companion"
            fallback={
              <WorkspaceCardSkeleton
                label="Matchday Touchline Companion"
                heightClass="min-h-[360px]"
                rows={4}
              />
            }
          >
            <MatchdayCompanionView
              clubName={displayClub}
              nextFixture={nextFixture}
              activeShape={activeShape}
              slots={effectiveSolvedSlots}
              allPlayers={scopedPlayers}
              checkedItems={companionCheckedItems}
              onToggleCheckItem={handleToggleCompanionCheck}
              onResetChecklist={handleResetCompanionChecklist}
              wakeLockEnabled={companionState.wakeLockEnabled}
              onWakeLockEnabledChange={handleCompanionWakeLockChange}
            />
          </LazyBoundary>
        )}

        {subTab === 'prep' && !showCompanion && children}
      </div>
    );
  },
);

const TacticalWarRoomInner: React.FC<TacticalWarRoomProps> = ({
  players,
  matches = EMPTY_MATCHES,
  saveDate,
  nextFixture,
  clubName,
  onRequestImport,
  onRequestFullSync,
  onTrySampleClub,
  isLoadingSampleClub = false,
  isColdStartHydrated = true,
  activeSuspensions = EMPTY_SUSPENSIONS,
  competitionRules = null,
  hydratedFmSave = null,
  importCoverage,
  activeShape: controlledShape,
  customSlots: controlledCustomSlots,
  customSlotsByShape: controlledCustomSlotsByShape,
  customTacticPresets = EMPTY_TACTIC_PRESETS,
  activeTacticPresetId = 'home',
  selectedSavedTacticIndex: controlledSavedTacticIndex,
  onSelectSavedTacticIndex,
  onSelectTacticPreset,
  onRenameTacticPreset,
  onDuplicateTacticPreset,
  onUpdateTacticPresetInstructions,
  applyToAnalystOnly: controlledApplyOnly,
  sandboxDraftChangeCount = 0,
  onCommitSandboxDraft,
  onDiscardSandboxDraft,
  initialSubTab = 'pitch',
  matchdayCompanionRequest = null,
  onConsumeMatchdayCompanionRequest,
  onSubTabChange,
  onChangeShape,
  onChangeCustomSlots,
  customSetPieceRoutines,
  onChangeCustomSetPieceRoutines,
  onChangeApplyToAnalystOnly,
  onSolvedLineupChange,
  onOpenShareTactics,
  dictionaryVersion = 0,
  onAskAnalyst,
  onSelectPlayer,
  onOpenKnowledgeBase,
  onOpenFullShortlistForSlot,
  snapshotResetNonce = 0,
}) => {
  const [subTab, setSubTab] = useState<TacticsSubTab>(initialSubTab);
  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);
  useSubtabTelemetry({
    workspace: 'tactics',
    activeSubtab: subTab,
    emitOnMount: initialSubTab !== 'pitch',
    mountRequestKey: subTab !== 'pitch' ? getTacticsMountRequestKey(subTab) : null,
  });
  const { activeRoleWeights } = useRoleWeightProfiles();
  const handleSubTabChange = useCallback(
    (next: TacticsSubTab) => {
      setSubTab(next);
      onSubTabChange?.(next);
    },
    [onSubTabChange],
  );
  const handleJumpToPitch = useCallback(() => {
    handleSubTabChange('pitch');
  }, [handleSubTabChange]);
  const tacticsTablist = useRovingTablist<TacticsSubTab>({
    items: TACTICS_SUB_TABS,
    activeId: subTab,
    onChange: handleSubTabChange,
    ariaLabel: 'Tactics views',
    idPrefix: 'tactics-views',
  });
  const [localShape, setLocalShape] = useState<FormationPresetKey>('4-3-3 DM Wide');
  const [localCustomSlots, setLocalCustomSlots] = useState<PersistedCustomSlot[]>([]);
  const [localCustomSlotsByShape, setLocalCustomSlotsByShape] =
    useState<PersistedCustomSlotsByShape>({});
  const [localApplyOnly, setLocalApplyOnly] = useState<boolean>(false);
  const [internalSavedTacticIndex, setInternalSavedTacticIndex] = useState<number>(0);
  const isFastSync = Boolean(
    hydratedFmSave?.fastSync ??
    hydratedFmSave?.decodedPayload?.fastSync ??
    hydratedFmSave?.decodedPayload?.meta?.fastSync,
  );
  const savedTacticsList = useMemo(
    () => hydratedFmSave?.decodedPayload?.tactics ?? [],
    [hydratedFmSave?.decodedPayload?.tactics],
  );
  const activeSavedTacticIndex = useMemo(
    () =>
      resolveActiveSavedTacticIndex(
        savedTacticsList,
        controlledSavedTacticIndex ?? internalSavedTacticIndex,
      ),
    [controlledSavedTacticIndex, internalSavedTacticIndex, savedTacticsList],
  );
  const handleSelectSavedTacticIndex = useCallback(
    (nextIdx: number) => {
      const clamped = resolveActiveSavedTacticIndex(savedTacticsList, nextIdx);
      if (onSelectSavedTacticIndex) {
        onSelectSavedTacticIndex(clamped);
      } else {
        setInternalSavedTacticIndex(clamped);
      }
    },
    [onSelectSavedTacticIndex, savedTacticsList],
  );
  const [solvedSlots, setSolvedSlots] = useState<SolvedSlot[]>([]);
  const [includeYouthInWarRoom, setIncludeYouthInWarRoom] = useState<boolean>(false);
  const [showMobileSuspensions, setShowMobileSuspensions] = useState<boolean>(false);
  const mobileSuspensionsPanelId = useId();
  const [showLastMatchBlueprint, setShowLastMatchBlueprint] = useState<boolean>(false);
  const isMobileViewport = useIsMobileViewport('compact');
  const [showMobilePlayCheck, setShowMobilePlayCheck] = useState<boolean>(false);
  const mobilePlayCheckPanelId = useId();

  useEffect(() => {
    setShowLastMatchBlueprint(false);
    setShowMobilePlayCheck(false);
  }, [subTab]);

  const activeShape = controlledShape ?? localShape;
  const customSlots = controlledCustomSlots ?? localCustomSlots;
  const customSlotsByShape = controlledCustomSlotsByShape ?? localCustomSlotsByShape;
  const applyToAnalystOnly = controlledApplyOnly ?? localApplyOnly;

  const handleShapeChange = useCallback(
    (shape: FormationPresetKey) => {
      if (controlledShape === undefined && controlledCustomSlots === undefined) {
        const updatedMap = setCustomSlotsForShape(
          localCustomSlotsByShape,
          localShape,
          localCustomSlots,
        );
        setLocalCustomSlotsByShape(updatedMap);
        setLocalShape(shape);
        setLocalCustomSlots(updatedMap[shape] ?? []);
      } else {
        setLocalShape(shape);
      }
      onChangeShape?.(shape);
    },
    [
      controlledShape,
      controlledCustomSlots,
      localCustomSlotsByShape,
      localShape,
      localCustomSlots,
      onChangeShape,
    ],
  );
  const handleCustomSlotsChange = useCallback(
    (slots: PersistedCustomSlot[]) => {
      setLocalCustomSlots(slots);
      setLocalCustomSlotsByShape((prev) => setCustomSlotsForShape(prev, activeShape, slots));
      onChangeCustomSlots?.(slots);
    },
    [activeShape, onChangeCustomSlots],
  );
  const handleApplyOnlyChange = useCallback(
    (val: boolean) => {
      setLocalApplyOnly(val);
      onChangeApplyToAnalystOnly?.(val);
    },
    [onChangeApplyToAnalystOnly],
  );
  const handleSolvedLineupChange = useCallback(
    (slots: SolvedSlot[]) => {
      setSolvedSlots(slots);
      onSolvedLineupChange?.(slots);
    },
    [onSolvedLineupChange],
  );

  const firstTeamPlayers = useMemo(() => players.filter((p) => isFirstTeamPlayer(p)), [players]);
  const youthReservesCount = players.length - firstTeamPlayers.length;
  const scopedPlayers = useMemo(
    () => (includeYouthInWarRoom || firstTeamPlayers.length === 0 ? players : firstTeamPlayers),
    [includeYouthInWarRoom, firstTeamPlayers, players],
  );

  const hasSquad = players.length > 0;
  const displayClub =
    clubName && clubName !== '--' && clubName !== 'Awaiting .fm Save' ? clubName : 'Managed Club';

  const combinedSuspensions: ActiveSuspensionRecord[] = useMemo(
    () =>
      activeSuspensions.length > 0
        ? activeSuspensions
        : scopedPlayers.flatMap((p) => p.activeSuspensions || []),
    [activeSuspensions, scopedPlayers],
  );

  const roleOnlyCustomSlotsKey = buildRoleOnlyCustomSlotsKey(customSlots);
  const roleOnlyCustomSlots = useMemo(
    () => parseRoleOnlyCustomSlotsKey(roleOnlyCustomSlotsKey),
    [roleOnlyCustomSlotsKey],
  );

  const needsBestXi = hasSquad && subTab !== 'setpieces';
  const memoizedBestXi: BestXiResult | null = useMemo(() => {
    if (!needsBestXi) return null;
    const nextComp = hydratedFmSave?.decodedPayload?.upcomingFixtures?.[0]?.competition ?? null;
    return solveBestXi(scopedPlayers, {
      shape: activeShape,
      customSlots: roleOnlyCustomSlots,
      excludeInjured: true,
      excludeSuspended: true,
      activeSuspensions: combinedSuspensions,
      nextCompetitionName: nextComp,
      customRoleWeights: activeRoleWeights,
    });
  }, [
    needsBestXi,
    hydratedFmSave,
    scopedPlayers,
    activeShape,
    roleOnlyCustomSlots,
    combinedSuspensions,
    activeRoleWeights,
  ]);

  const effectiveSolvedSlots = useMemo(
    () => (solvedSlots.length > 0 ? solvedSlots : (memoizedBestXi?.startingXI ?? [])),
    [solvedSlots, memoizedBestXi],
  );

  const tacticsSectionTitle =
    subTab === 'prep'
      ? 'Tactics: Match Prep'
      : subTab === 'setpieces'
        ? 'Tactics: Set Pieces'
        : 'Tactics: Pitch XI';

  const tacticsShellHeader = (
    <WorkspaceHeaderRow
      leading={
        <>
          <SectionHeading
            level={1}
            scale="section"
            className="sr-only sm:not-sr-only text-slate-100 whitespace-nowrap shrink-0"
          >
            {tacticsSectionTitle}
          </SectionHeading>
          {hasSquad && youthReservesCount > 0 && (
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg surface-recessed border border-slate-800">
              <ToggleButton
                pressed={!includeYouthInWarRoom}
                onClick={() => setIncludeYouthInWarRoom(false)}
                className={`min-h-[44px] desktop-shell:min-h-[34px] px-3 rounded-md type-meta font-semibold transition cursor-pointer inline-flex items-center whitespace-nowrap ${
                  !includeYouthInWarRoom
                    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                First Team ({firstTeamPlayers.length})
              </ToggleButton>
              <ToggleButton
                pressed={includeYouthInWarRoom}
                onClick={() => setIncludeYouthInWarRoom(true)}
                className={`min-h-[44px] desktop-shell:min-h-[34px] px-3 rounded-md type-meta font-semibold transition cursor-pointer inline-flex items-center whitespace-nowrap ${
                  includeYouthInWarRoom
                    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                    : 'border border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                All ({players.length})
              </ToggleButton>
            </div>
          )}
        </>
      }
      trailing={
        <>
          {hasSquad && onOpenShareTactics && (
            <button
              type="button"
              onClick={() => {
                captureEvent('tactics_export_opened', { surface: 'war_room_header' });
                onOpenShareTactics();
              }}
              className="hidden sm:inline-flex items-center gap-1.5 min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white transition cursor-pointer whitespace-nowrap"
            >
              <Share2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              <span>Export Tactic</span>
            </button>
          )}

          {hasSquad && subTab === 'prep' && <TacticsTouchlineToggleButton />}

          {hasSquad && (Boolean(onOpenShareTactics) || subTab === 'prep') && (
            <div
              aria-hidden="true"
              data-testid="tactics-header-actions-divider"
              className="hidden desktop-shell:block h-5 w-px bg-slate-800 shrink-0"
            />
          )}

          <MobileSubTabBar
            idPrefix="tactics-views"
            ariaLabel="Tactics views"
            layout="grid3"
            activeId={subTab}
            onChange={handleSubTabChange}
            className="w-full desktop-shell:w-auto desktop-shell:shrink-0 order-first desktop-shell:order-none"
            items={[
              {
                id: 'pitch',
                label: 'Pitch XI',
                icon: (
                  <Shield aria-hidden="true" className="hidden sm:block w-3.5 h-3.5 shrink-0" />
                ),
              },
              {
                id: 'prep',
                label: 'Match Prep',
                icon: (
                  <ClipboardList
                    aria-hidden="true"
                    className="hidden sm:block w-3.5 h-3.5 shrink-0"
                  />
                ),
              },
              {
                id: 'setpieces',
                label: 'Set Pieces',
                icon: (
                  <Crosshair aria-hidden="true" className="hidden sm:block w-3.5 h-3.5 shrink-0" />
                ),
              },
            ]}
          />
        </>
      }
    />
  );

  return (
    <TacticsCompanionModeProvider
      matchdayCompanionRequest={matchdayCompanionRequest}
      onConsumeMatchdayCompanionRequest={onConsumeMatchdayCompanionRequest}
    >
      <div className="space-y-3">
        <WorkspaceViewShell header={tacticsShellHeader} bareContent>
          {/* SUB-TAB 1: INTERACTIVE PITCH XI */}
          {subTab === 'pitch' && (
            <div {...tacticsTablist.getPanelProps('pitch')} className="space-y-4">
              {!hasSquad ? (
                <EmptyStatePanel
                  copy={EMPTY_STATES.tactics}
                  onRequestImport={onRequestImport}
                  onTrySampleClub={onTrySampleClub}
                  isLoadingSampleClub={isLoadingSampleClub}
                  isColdStartHydrated={isColdStartHydrated}
                  icon={<Shield className="h-5 w-5" />}
                  headingLevel={2}
                />
              ) : (
                <>
                  {combinedSuspensions.length > 0 &&
                    (() => {
                      const nextComp =
                        hydratedFmSave?.decodedPayload?.upcomingFixtures?.[0]?.competition ?? null;
                      return (
                        <div className="p-3 sm:p-4 rounded-xl border border-amber-500/40 bg-slate-900/70 space-y-2">
                          <DisclosureButton
                            onClick={() => setShowMobileSuspensions((prev) => !prev)}
                            expanded={showMobileSuspensions}
                            controlsId={mobileSuspensionsPanelId}
                            alwaysMounted
                            className="desktop-shell:hidden w-full min-h-[44px] flex items-center justify-between gap-2 text-left text-xs font-bold text-amber-300 cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                              <span className="truncate">
                                {combinedSuspensions.length} Active Suspension
                                {combinedSuspensions.length === 1 ? '' : 's'}
                              </span>
                            </span>
                            <span className="shrink-0 font-mono type-meta text-amber-200">
                              {showMobileSuspensions ? 'Hide ▲' : 'View ▼'}
                            </span>
                          </DisclosureButton>
                          <div className="hidden desktop-shell:flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
                            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                            <span>Active Suspensions ({combinedSuspensions.length})</span>
                          </div>
                          <div
                            id={mobileSuspensionsPanelId}
                            className={
                              showMobileSuspensions
                                ? 'flex flex-wrap gap-1.5'
                                : 'hidden desktop-shell:flex desktop-shell:flex-wrap gap-1.5'
                            }
                          >
                            {combinedSuspensions.map((ban, idx) => {
                              const appliesNext = isSuspensionActiveForCompetition(ban, nextComp);
                              return (
                                <div
                                  key={`${ban.playerUid}-${ban.competitionName}-${idx}`}
                                  className={`rounded-lg border px-3 py-1 text-xs ${
                                    appliesNext
                                      ? 'border-rose-500/45 bg-rose-950/40 text-rose-200'
                                      : 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                                  }`}
                                >
                                  <strong className="text-white">{ban.playerName}</strong>{' '}
                                  <span
                                    className={`font-mono font-bold ${
                                      appliesNext ? 'text-rose-300' : 'text-amber-300'
                                    }`}
                                  >
                                    ({ban.matchesRemaining}m)
                                  </span>{' '}
                                  · {ban.competitionName}{' '}
                                  {!appliesNext && (
                                    <StatusBadge tone="warning" className="ml-1">
                                      {ban.scope === 'cup'
                                        ? 'Cup Ban Only — Eligible Next Match'
                                        : 'Other-Comp Ban — Eligible Next Match'}
                                    </StatusBadge>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                  <div className="flex flex-col gap-5">
                    {hydratedFmSave &&
                      (hydratedFmSave.lastMatchTactic ||
                        (hydratedFmSave.decodedPayload?.tactics?.length ?? 0) > 0) &&
                      (() => {
                        const lmt = hydratedFmSave.lastMatchTactic;
                        const fallbackTac =
                          hydratedFmSave.decodedPayload?.tactics?.[activeSavedTacticIndex] ??
                          hydratedFmSave.decodedPayload?.tactics?.[0];
                        const lastMatchSummary =
                          activeSavedTacticIndex > 0 && fallbackTac
                            ? [
                                fallbackTac.name,
                                fallbackTac.inPossessionFormation,
                                fallbackTac.mentality,
                              ]
                                .filter(Boolean)
                                .join(' · ')
                            : lmt
                              ? [
                                  lmt.tacticName,
                                  lmt.inPossessionFormation,
                                  lmt.mentality,
                                  typeof lmt.tacticalEffectivenessScore === 'number'
                                    ? `${lmt.tacticalEffectivenessScore}/100`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')
                              : fallbackTac?.name || 'Active Save Tactic';

                        return (
                          <div className="order-2 desktop-shell:order-1 space-y-2">
                            <DisclosureButton
                              expanded={showLastMatchBlueprint}
                              controlsId="last-match-tactic-blueprint-panel"
                              alwaysMounted
                              className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-800 bg-slate-900 hover:bg-slate-800/70 text-left flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors"
                              onClick={() => {
                                const nextExpanded = !showLastMatchBlueprint;
                                setShowLastMatchBlueprint(nextExpanded);
                                captureEvent('tactics_blueprint_toggled', {
                                  expanded: nextExpanded,
                                  has_last_match: Boolean(lmt),
                                  saved_tactic_count:
                                    hydratedFmSave.decodedPayload?.tactics?.length ?? 0,
                                });
                              }}
                            >
                              <div className="min-w-0 flex-1 flex items-center gap-3">
                                <Shield
                                  className="w-4 h-4 text-emerald-500 shrink-0"
                                  aria-hidden="true"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-bold text-white truncate">
                                    Last Match Tactic Blueprint
                                  </div>
                                  <div className="type-meta text-slate-400 truncate">
                                    {lastMatchSummary}
                                  </div>
                                </div>
                              </div>
                              <span className="shrink-0 inline-flex items-center gap-1 type-meta font-semibold text-emerald-300">
                                <span>{showLastMatchBlueprint ? 'Hide' : 'View'}</span>
                                {showLastMatchBlueprint ? (
                                  <ChevronUp className="w-4 h-4" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="w-4 h-4" aria-hidden="true" />
                                )}
                              </span>
                            </DisclosureButton>
                            <div
                              id="last-match-tactic-blueprint-panel"
                              className={showLastMatchBlueprint ? 'block' : 'hidden'}
                            >
                              {showLastMatchBlueprint && (
                                <LazyBoundary
                                  scopeLabel="Last Match Blueprint"
                                  fallback={
                                    <WorkspaceCardSkeleton
                                      label="Last Match Blueprint"
                                      heightClass="min-h-[180px]"
                                      rows={3}
                                    />
                                  }
                                >
                                  <LastMatchTacticBlueprintCard
                                    decodedPayload={hydratedFmSave.decodedPayload}
                                    defaultBlueprint={hydratedFmSave.lastMatchTactic ?? null}
                                    players={players}
                                    selectedTacticIdx={activeSavedTacticIndex}
                                    onSelectTacticIdx={handleSelectSavedTacticIndex}
                                    dictionaryVersion={dictionaryVersion}
                                    onSelectPlayer={onSelectPlayer}
                                    onAskAnalyst={onAskAnalyst}
                                  />
                                </LazyBoundary>
                              )}
                            </div>
                          </div>
                        );
                      })()}

                    <div className="order-1 desktop-shell:order-2">
                      <InteractivePitchBuilder
                        players={scopedPlayers}
                        recruitmentTargets={hydratedFmSave?.decodedPayload?.recruitmentTargets}
                        activeSuspensions={combinedSuspensions}
                        nextCompetitionName={
                          hydratedFmSave?.decodedPayload?.upcomingFixtures?.[0]?.competition ?? null
                        }
                        savedTactics={hydratedFmSave?.decodedPayload?.tactics}
                        selectedSavedTacticIndex={activeSavedTacticIndex}
                        onSelectSavedTacticIndex={handleSelectSavedTacticIndex}
                        activeShape={activeShape}
                        customSlots={customSlots}
                        customSlotsByShape={customSlotsByShape}
                        customTacticPresets={customTacticPresets}
                        activeTacticPresetId={activeTacticPresetId}
                        onSelectTacticPreset={onSelectTacticPreset}
                        onRenameTacticPreset={onRenameTacticPreset}
                        onDuplicateTacticPreset={onDuplicateTacticPreset}
                        onUpdateTacticPresetInstructions={onUpdateTacticPresetInstructions}
                        applyToAnalystOnly={applyToAnalystOnly}
                        sandboxDraftChangeCount={sandboxDraftChangeCount}
                        onCommitSandboxDraft={onCommitSandboxDraft}
                        onDiscardSandboxDraft={onDiscardSandboxDraft}
                        onChangeShape={handleShapeChange}
                        onChangeCustomSlots={handleCustomSlotsChange}
                        onChangeApplyToAnalystOnly={handleApplyOnlyChange}
                        onSolvedLineupChange={handleSolvedLineupChange}
                        preSolvedResult={memoizedBestXi}
                        onSelectPlayer={onSelectPlayer}
                        onAskAnalyst={onAskAnalyst}
                        onOpenShareTactics={onOpenShareTactics}
                        onOpenFullShortlistForSlot={onOpenFullShortlistForSlot}
                      />
                    </div>
                  </div>

                  <div className="space-y-2 desktop-shell:space-y-0">
                    <DisclosureButton
                      expanded={showMobilePlayCheck}
                      controlsId={mobilePlayCheckPanelId}
                      alwaysMounted
                      className="desktop-shell:hidden w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-800 bg-slate-900 text-left flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors"
                      onClick={() => setShowMobilePlayCheck((prev) => !prev)}
                    >
                      <div className="min-w-0 flex-1 flex items-center gap-3">
                        <ClipboardList
                          className="w-4 h-4 text-sky-400 shrink-0"
                          aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-white truncate">
                            Play vs Instructions
                          </div>
                          <div className="type-meta text-slate-400 truncate">
                            {matches.length >= 3
                              ? `${matches.length} logged matches · Check if play matches setup`
                              : 'Compare match stats against active instructions'}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 inline-flex items-center gap-1 type-meta font-semibold text-emerald-300">
                        <span>{showMobilePlayCheck ? 'Hide' : 'View'}</span>
                        {showMobilePlayCheck ? (
                          <ChevronUp className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-4 h-4" aria-hidden="true" />
                        )}
                      </span>
                    </DisclosureButton>
                    <div
                      id={mobilePlayCheckPanelId}
                      className={showMobilePlayCheck ? 'block' : 'hidden desktop-shell:block'}
                    >
                      {(!isMobileViewport || showMobilePlayCheck) && (
                        <LazyBoundary
                          scopeLabel="Play vs Instructions"
                          fallback={
                            <WorkspaceCardSkeleton
                              label="Play vs Instructions"
                              heightClass="min-h-[160px]"
                              rows={2}
                            />
                          }
                        >
                          <PlayVsInstructionsCard
                            matches={matches}
                            tactic={hydratedFmSave?.lastMatchTactic ?? null}
                            players={players}
                            isFastSync={isFastSync}
                            onRequestFullSync={onRequestFullSync}
                            onAskAnalyst={onAskAnalyst}
                            onOpenKnowledgeBase={onOpenKnowledgeBase}
                          />
                        </LazyBoundary>
                      )}
                    </div>
                  </div>

                  {competitionRules?.matchdaySubsLimit && (
                    <div className="px-4 py-2 rounded-xl border border-sky-500/30 bg-sky-950/20 text-xs text-sky-200 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>Competition Rule:</strong> Max {competitionRules.matchdaySubsLimit}{' '}
                        matchday substitutions
                        {competitionRules.fixturesPerClub
                          ? ` · ${competitionRules.fixturesPerClub}-match season`
                          : ''}
                      </span>
                      <span className="font-mono type-meta text-sky-300">
                        Save Date: {formatDisplayDate(saveDate)}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* SUB-TAB 2: MATCH PREP & TOUCHLINE COMPANION */}
          <MatchdayCompanionContainer
            panelProps={tacticsTablist.getPanelProps('prep')}
            subTab={subTab}
            onChangeSubTab={handleSubTabChange}
            hasSquad={hasSquad}
            displayClub={displayClub}
            saveDate={saveDate}
            nextFixture={nextFixture}
            activeShape={activeShape}
            effectiveSolvedSlots={effectiveSolvedSlots}
            scopedPlayers={scopedPlayers}
            snapshotResetNonce={snapshotResetNonce}
          >
            <LazyBoundary
              scopeLabel="Match Prep"
              fallback={
                <WorkspaceCardSkeleton label="Match Prep" heightClass="min-h-[360px]" rows={4} />
              }
            >
              <MatchPrepCard
                players={scopedPlayers}
                matches={matches}
                activeSlots={effectiveSolvedSlots}
                hydratedFmSave={hydratedFmSave}
                importCoverage={importCoverage}
                activeSuspensions={combinedSuspensions}
                clubName={clubName}
                onRequestImport={onRequestImport}
                onRequestFullSync={onRequestFullSync}
                onTrySampleClub={onTrySampleClub}
                isLoadingSampleClub={isLoadingSampleClub}
                isColdStartHydrated={isColdStartHydrated}
                onSelectPlayer={onSelectPlayer}
                onJumpToPitch={handleJumpToPitch}
              />
            </LazyBoundary>
          </MatchdayCompanionContainer>

          {/* SUB-TAB 3: SET PIECES (CORNERS) */}
          {subTab === 'setpieces' && (
            <div {...tacticsTablist.getPanelProps('setpieces')}>
              <LazyBoundary
                scopeLabel="Set Pieces"
                fallback={
                  <WorkspaceCardSkeleton label="Set Pieces" heightClass="min-h-[360px]" rows={4} />
                }
              >
                <SetPiecesAndTraining
                  players={scopedPlayers}
                  setPieces={hydratedFmSave?.decodedPayload?.setPieces ?? null}
                  customSetPieceRoutines={customSetPieceRoutines}
                  onChangeCustomSetPieceRoutines={onChangeCustomSetPieceRoutines}
                  clubName={clubName}
                  onRequestImport={onRequestImport}
                  onTrySampleClub={onTrySampleClub}
                  isLoadingSampleClub={isLoadingSampleClub}
                  isColdStartHydrated={isColdStartHydrated}
                />
              </LazyBoundary>
            </div>
          )}
        </WorkspaceViewShell>
      </div>
    </TacticsCompanionModeProvider>
  );
};

const TacticsTouchlineToggleButton: React.FC = () => {
  const [companionMode, setCompanionMode] = useContext(TacticsCompanionModeContext);
  return (
    <ToggleButton
      pressed={companionMode}
      onClick={() => {
        const nextEnabled = !companionMode;
        setCompanionMode(nextEnabled);
        captureEvent('tactics_companion_mode_toggled', { enabled: nextEnabled });
      }}
      className={`inline-flex items-center gap-1.5 min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-lg type-meta font-bold border transition cursor-pointer whitespace-nowrap ${
        companionMode
          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 shadow-md'
          : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
      }`}
    >
      <Smartphone className="w-3.5 h-3.5" />
      {companionMode ? 'Back to Matchday Prep' : 'Touchline View'}
    </ToggleButton>
  );
};

export const TacticalWarRoom = React.memo(TacticalWarRoomInner);
