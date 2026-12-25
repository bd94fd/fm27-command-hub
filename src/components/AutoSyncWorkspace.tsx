import { emitStorageQuotaWarning, feedback } from '../utils/feedbackBus';
import { trackOnboardingViewed, type ImportEntryPoint } from '../utils/activationFunnel';
import { useAnalystDispatch } from '../hooks/useAnalystDispatch';
import {
  NON_FALLBACK_FM_ERROR_CODES,
  useFmFileIngest,
  type ExternalFmFileOptions,
  type FailedFmImportState,
  type FailedNonFmImportState,
  type StructuredExportDestination,
} from '../hooks/useFmFileIngest';
import type { ApplyDecodedSaveOptions, InterimRollbackReason } from '../hooks/useFmSaveImport';
import { useInlineConfirm } from '../hooks/useInlineConfirm';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { getTabPanelProps } from '../hooks/useRovingTablist';
import { MobileSubTabBar } from './mobile/MobileSubTabBar';
import { WorkspaceHeaderRow, WorkspaceViewShell } from './shell/WorkspaceViewShell';
import type {
  AnalystDispatch,
  AnalystDispatchOutcome,
  AnalystDispatchParams,
  AnalystTurnStorageSnapshot,
  AttachedFmFile,
} from '../hooks/useAnalystDispatch';
import { InlineAiErrorBanner } from './InlineAiErrorBanner';
import { StatusBanner } from './StatusBanner';
import { ActionButton, PrimaryButton } from './ui/PrimaryButton';
import { STATUS_TONE_CLASSES } from '../design/statusTokens';
import { hubAuthFetch } from '../utils/hubAuth';
import React, { useId, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { DisclosureButton } from './DisclosureButton';
import {
  HUB_PANELS,
  HUB_PANEL_TO_VIEW,
  VIEW_TO_HUB_PANEL,
  type HubPanel,
  type NavigationDescriptor,
  type SelectTabHandler,
} from '../utils/navigationUrl';
import { CANONICAL_LABELS, FM_IMPORT_ACCEPT } from '../utils/sectionLabels';
import { resolveCurrencySymbol } from '../utils/formatting';
import { resolveImportCoverage } from '../utils/emptyStateCopy';
import { HubOnboardingCard, type HubOnboardingImportError } from './analyst/HubOnboardingCard';
import {
  clearFirstTasksDismissed,
  FIRST_TASKS,
  persistFirstTasksDismissed,
  readFirstTasksDismissed,
  shouldShowFirstTasksStrip,
  SQUAD_VIEW_EXPORT_STEPS,
  SQUAD_VIEW_EXPORT_TIP,
  STARTER_CSV_TEMPLATE_FILENAME,
  STARTER_CSV_TEMPLATE_HREF,
} from '../utils/onboardingCopy';
import {
  getActivePlaybookMeta as getActivePlaybook,
  readPersonalPlaybookStore,
  subscribePersonalPlaybookUpdates,
} from '../utils/personalPlaybookMeta';
import { isMemoryStorage } from '../utils/browserStorage';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { EmptyStateActionButtons } from './ui/EmptyStateActionButtons';
import { IconButton } from './IconButton';
import {
  Upload,
  Sparkles,
  X,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ShieldCheck,
  Zap,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Check,
  Download,
  MoreHorizontal,
  RefreshCw,
  Sliders,
} from 'lucide-react';
import { MatchLogEntry, PlayerRecord, RecruitmentCase, StaffRecord } from '../types/fm27';
import type { DeepJourneyReport } from '../services/saveCache';
import { captureEvent, type AnalystPromptSourceValue } from '../utils/telemetry';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ParsedPlayerDelta, SquadMergeResult } from '../utils/fmFileImporter';
import type { DecodedFmSavePayload, HydratedSaveState } from '../utils/fmSaveHydrator';
import {
  DEFAULT_CHAT_REASONING_MODE,
  shouldDefaultFastSync,
  formatStepTimingLabel,
} from '../utils/fmSaveUiHelpers';
import type {
  FmSaveProgressStage,
  FmImportScope,
  UploadController,
} from '../services/fmSaveReader';
import { useUploadWakeLock } from '../hooks/useUploadWakeLock';
import { useRelegatedClubRaids } from '../hooks/useRelegatedClubRaids';
import {
  InlineControlSkeleton,
  JourneyPanelSkeleton,
  UploadProgressSkeleton,
  WorkspaceCardSkeleton,
} from './WorkspaceSkeletons';
import { LazyBoundary } from './LazyBoundary';
import {
  ChatTurnPayload,
  FM27_CHAT_STORAGE_KEY,
  clearClubChatHistory,
  loadClubChatHistory,
  resolveChatClubKey,
  saveClubChatHistory,
} from '../services/chatStorage';
import { subscribeCrossTabStore } from '../services/crossTabSync';
import type { StorageWriteResult } from '../utils/browserStorage';
import type {
  AnalystReasoningMode,
  ExtendedPlayerAutoUpdate,
} from '../utils/tacticalAnalystContext';
import type { PreFlightPayloadValidationResult } from '../utils/analystPayload';
import type { FormationPresetKey } from '../utils/bestXiSolver';
import type { CustomTacticPreset, PersistedCustomSlot } from '../services/fmStorage';
import type { ClubGovernanceState, LastMatchTacticBlueprint } from '../types/fmSave';
import { sanitizeReaderNotes } from '../utils/apiResponse';
import { countSquadPool, describeSquadPool } from '../utils/squadPoolSummary';
import {
  isMobileUserAgent,
  readStoredDecodeTarget,
  resolveDecodeTargetState,
  resolveDecoderPrewarmMode,
  writeStoredDecodeTarget,
  type DecodeTarget,
} from '../utils/decodeTarget';
import {
  normalizeImmediateClickText,
  shouldRunPreFlightAnalystValidation,
  buildPreFlightFailureSignature,
  shouldShowPreFlightWarningBanner,
} from '../utils/analystFeedHelpers';
import { AnalystComposer, type AnalystComposerHandle } from './analyst/AnalystComposer';
import { MobileSectionBanner } from './mobile/MobileSectionBanner';
import { SectionHeading } from './ui/SectionHeading';

const AnalystChatFeed = createRetryableLazy(() =>
  import('./analyst/AnalystChatFeed').then((m) => ({
    default: m.AnalystChatFeed,
  })),
);
const AnalystLevelPicker = createRetryableLazy(() =>
  import('./analyst/AnalystLevelPicker').then((m) => ({
    default: m.AnalystLevelPicker,
  })),
);
const NextMatchBriefingCard = createRetryableLazy(() =>
  import('./analyst/NextMatchBriefingCard').then((m) => ({
    default: m.NextMatchBriefingCard,
  })),
);
const ManagerActionRadarCard = createRetryableLazy(() =>
  import('./analyst/ManagerActionRadarCard').then((m) => ({
    default: m.ManagerActionRadarCard,
  })),
);
type MobileHubView = 'chat' | 'league' | 'finances' | 'journey' | 'data';
import { resolveSaveCompatibility } from '../utils/fm27SaveCompatibility';
import { mergeAnalystCitations, stripInlineCitations } from '../utils/analystCitations';

const HubFinancesPanel = createRetryableLazy(() =>
  import('./analyst/HubFinancesPanel').then((m) => ({
    default: m.HubFinancesPanel,
  })),
);
const LeagueReportPanel = createRetryableLazy(() =>
  import('./LeagueReportPanel').then((m) => ({
    default: m.LeagueReportPanel,
  })),
);
const DataQualityPanel = createRetryableLazy(() =>
  import('./DataQualityPanel').then((m) => ({
    default: m.DataQualityPanel,
  })),
);
const SaveCompatibilityPanel = createRetryableLazy(() =>
  import('./SaveCompatibilityPanel').then((m) => ({
    default: m.SaveCompatibilityPanel,
  })),
);

const SaveSnapshotDiffPanel = createRetryableLazy(() =>
  import('./SaveSnapshotDiffPanel').then((m) => ({
    default: m.SaveSnapshotDiffPanel,
  })),
);
const SeasonRecapAwardsCard = createRetryableLazy(() =>
  import('./SeasonRecapAwardsCard').then((m) => ({
    default: m.SeasonRecapAwardsCard,
  })),
);
const SaveChroniclePanel = createRetryableLazy(() =>
  import('./SaveChroniclePanel').then((m) => ({
    default: m.SaveChroniclePanel,
  })),
);

const FmUploadProgressCard = createRetryableLazy(() =>
  import('./FmUploadProgressCard').then((m) => ({
    default: m.FmUploadProgressCard,
  })),
);
const LiveFmSaveProofCard = createRetryableLazy(() =>
  import('./LiveFmSaveProofCard').then((m) => ({
    default: m.LiveFmSaveProofCard,
  })),
);
const ClubGovernanceBanner = createRetryableLazy(() =>
  import('./ClubGovernanceBanner').then((m) => ({
    default: m.ClubGovernanceBanner,
  })),
);

const HUB_PANEL_LABELS: Record<HubPanel, string> = {
  analyst: 'Analyst',
  league: 'League',
  finances: 'Finances',
  journey: 'Journey',
  quality: 'Data & Save',
};

async function probeServerDecodeAvailability(): Promise<boolean> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 8_000) : null;
  try {
    const res = await hubAuthFetch('/api/fm27/decode-status', {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { serverDecodeAvailable?: boolean };
    return Boolean(data?.serverDecodeAvailable);
  } catch {
    return false;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export type { ChatTurnPayload };
export type PlayerAutoUpdate = ExtendedPlayerAutoUpdate;

interface AutoSyncWorkspaceProps {
  isActive?: boolean;
  isMobileHomeOpen?: boolean;
  isColdStartHydrated?: boolean;
  matches: MatchLogEntry[];
  players: PlayerRecord[];
  staff?: StaffRecord[];
  recruitmentCases?: RecruitmentCase[];
  trackedTargets?: RecruitmentTarget[];
  importedScoutingTargets?: RecruitmentTarget[];
  shortlistOverlayTargets?: RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => boolean | void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
  latestJourneyReport?: DeepJourneyReport | null;
  hasUnreadJourneyDiff?: boolean;
  onJourneyReportChange?: (report: DeepJourneyReport | null) => void;
  getLatestJourneyReportAsync?: () => Promise<DeepJourneyReport | null>;
  snapshotResetNonce?: number;
  snapshotHistoryRevision?: number;
  onSnapshotHistoryMutated?: () => void;
  /** Panel the address bar asked for; the mobile Hub applies it on first paint. */
  panel?: HubPanel;
  onPanelChange?: (panel: HubPanel) => void;
  /** Lets the first-run tasks and Manager Action Radar send the user to the tab/panel they describe. */
  onNavigate?: SelectTabHandler;
  /** Opens the Relegated Club Raids destination inside the Transfers workspace. */
  onOpenRelegatedRaids?: () => void;
  /** Opens the Shortlist destination inside the Transfers workspace. */
  onOpenShortlist?: () => void;
  currentSaveDate: string;
  clubName?: string;
  managerName?: string;
  nextFixture?: string;
  leagueStandingSub?: string;
  wageSpend?: string;
  balance?: string;
  hydratedFmSave?: HydratedSaveState | null;
  activeShape?: FormationPresetKey;
  customSlots?: PersistedCustomSlot[];
  customTacticPresets?: CustomTacticPreset[];
  activeTacticPresetId?: string;
  selectedSavedTacticIndex?: number;
  applyToAnalystOnly?: boolean;
  liveGovernance?: ClubGovernanceState | null;
  liveLastMatchTactic?: LastMatchTacticBlueprint | null;
  onUpdateSaveDate?: (date: string) => void;
  onApplyExportMetadata?: (meta: {
    clubName: string | null;
    detectedDate: string | null;
    weeklyWageTotal: number | null;
  }) => (() => void) | void;
  onAddMatch: (match: MatchLogEntry) => void;
  onApplyPlayerUpdates?: (updates: PlayerAutoUpdate[]) => Promise<string[]> | string[] | void;
  onBulkMergePlayers?: (
    parsedPlayers: ParsedPlayerDelta[],
  ) => Promise<SquadMergeResult> | SquadMergeResult;
  onImportScoutingTargets?: (
    targets: RecruitmentTarget[],
    meta: { fileName: string; parsedCount: number },
  ) => StorageWriteResult | boolean | void;
  onImportBackupFile?: (file: File) => void;
  onApplyDecodedFmSave?: (
    decoded: DecodedFmSavePayload,
    options?: ApplyDecodedSaveOptions,
  ) => Promise<HydratedSaveState> | HydratedSaveState;
  onRollbackInterimSave?: (reason?: InterimRollbackReason) => boolean | void;
  onBackgroundSyncStatusChange?: (
    status: {
      label: string;
      clubCoreReady: boolean;
      progressPct?: number;
      paused?: boolean;
    } | null,
  ) => void;
  pendingPrompt?: string | null;
  pendingPromptSource?: AnalystPromptSourceValue | null;
  onClearPendingPrompt?: () => void;
  externalFmFile?: File | null;
  externalFmFileEntryPoint?: ImportEntryPoint;
  externalFmFileOptions?: ExternalFmFileOptions;
  onClearExternalFmFile?: () => void;
  onBusyStateChange?: (busy: boolean) => void;
  developerDiagnosticsEnabled?: boolean;
  onOpenCalibrationLab?: (tab?: 'roles' | 'instructions' | 'diff' | 'governance') => void;
  onOpenHome?: () => void;
  isDemoMode?: boolean;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  fullSyncRecoveryNonce?: number;
  onRequestFullSync?: () => void;
}

export function resolveComposerSyncStatus(params: {
  isFmImportInProgress: boolean;
  activePreFlightValidation: PreFlightPayloadValidationResult | null;
  decodeTarget: DecodeTarget;
  isDeviceOnline?: boolean;
  serverDecodeAvailable: boolean | null;
  fastSync: boolean;
  fullSyncHighlighted?: boolean;
}): { label: string; warning: boolean; highlighted: boolean } {
  const status = (label: string, warning = false, highlighted = false) => ({
    label,
    warning,
    highlighted,
  });
  if (params.isFmImportInProgress) return status('Syncing remaining save data…');
  if (params.activePreFlightValidation && !params.activePreFlightValidation.valid) {
    return status(
      `Sync Status: ${params.activePreFlightValidation.missingFields.length} core field(s) missing — re-import advised`,
      true,
    );
  }
  if (params.decodeTarget === 'server') {
    if (params.isDeviceOnline === false) {
      return status(
        params.fastSync ? 'Fast Sync Active · Server Decoder Offline' : 'Server Decoder Offline',
        true,
      );
    }
    if (!params.serverDecodeAvailable) {
      return status(
        params.fastSync
          ? 'Fast Sync Active · Server Decoder Unavailable'
          : 'Server Decoder Unavailable',
        true,
      );
    }
  }
  const baseLabel =
    params.decodeTarget === 'local' ? 'On-device Sync Selected' : 'Server Upload Ready';
  if (params.fastSync) return status(`Fast Sync Active · ${baseLabel}`, true);
  if (params.fullSyncHighlighted) return status(`Full Sync Ready · ${baseLabel}`, false, true);
  return status(baseLabel);
}

export interface ClubChatHydrationState {
  clubKey: string;
  turns: ChatTurnPayload[];
}

export function resolveClubChatHydration(params: {
  currentClubKey: string;
  chatClubKey: string;
  snapshotResetNonce: number;
  lastSnapshotResetNonce: number;
  loadHistory?: (clubKey: string) => ChatTurnPayload[];
}): {
  nextState: ClubChatHydrationState | null;
  didResetSnapshot: boolean;
} {
  const didResetSnapshot = params.snapshotResetNonce !== params.lastSnapshotResetNonce;
  if (!didResetSnapshot && params.currentClubKey === params.chatClubKey) {
    return { nextState: null, didResetSnapshot: false };
  }
  const loadHistory = params.loadHistory ?? loadClubChatHistory;
  return {
    nextState: {
      clubKey: params.chatClubKey,
      turns: loadHistory(params.chatClubKey),
    },
    didResetSnapshot,
  };
}

const AutoSyncWorkspaceInner: React.FC<AutoSyncWorkspaceProps> = ({
  isActive = true,
  isMobileHomeOpen = false,
  isColdStartHydrated = true,
  matches,
  players,
  staff = [],
  recruitmentCases = [],
  trackedTargets = [],
  importedScoutingTargets = [],
  shortlistOverlayTargets = [],
  onToggleTrackTarget,
  onOpenShortlistTarget,
  onSelectPlayer,
  latestJourneyReport = null,
  hasUnreadJourneyDiff = false,
  onJourneyReportChange,
  getLatestJourneyReportAsync,
  snapshotResetNonce = 0,
  snapshotHistoryRevision = 0,
  onSnapshotHistoryMutated,
  panel,
  onPanelChange,
  onNavigate,
  onOpenRelegatedRaids,
  onOpenShortlist,
  currentSaveDate: saveDateProp,
  clubName,
  managerName,
  nextFixture = '--',
  leagueStandingSub = 'Awaiting .fm save import',
  wageSpend = '--',
  balance = '--',
  hydratedFmSave = null,
  activeShape = '4-3-3 DM Wide',
  customSlots = [],
  customTacticPresets = [],
  activeTacticPresetId = 'home',
  selectedSavedTacticIndex = 0,
  applyToAnalystOnly = false,
  liveGovernance = null,
  liveLastMatchTactic = null,
  onUpdateSaveDate,
  onApplyExportMetadata,
  onAddMatch,
  onApplyPlayerUpdates,
  onBulkMergePlayers,
  onImportScoutingTargets,
  onImportBackupFile,
  onApplyDecodedFmSave,
  onRollbackInterimSave,
  onBackgroundSyncStatusChange,
  pendingPrompt = null,
  pendingPromptSource = null,
  onClearPendingPrompt,
  externalFmFile = null,
  externalFmFileEntryPoint = 'quick_sync',
  externalFmFileOptions,
  onClearExternalFmFile,
  onBusyStateChange,
  developerDiagnosticsEnabled = false,
  onOpenCalibrationLab,
  onOpenHome,
  isDemoMode = false,
  onTrySampleClub,
  isLoadingSampleClub = false,
  fullSyncRecoveryNonce = 0,
  onRequestFullSync,
}) => {
  const latestMatch = matches[0];
  const nextEventNum = (latestMatch?.eventNumber || matches.length) + 1;
  const currentSaveDate =
    saveDateProp && saveDateProp !== '--' ? saveDateProp : latestMatch?.date || '--';

  const {
    isDemoMode: sessionIsDemoMode,
    sessionResetNonce,
    storage: sessionStorage,
  } = useWorkspaceSession();
  const effectiveIsDemoMode = isDemoMode || sessionIsDemoMode;
  const chatClubKey = useMemo(
    () => resolveChatClubKey(clubName, hydratedFmSave?.decodedPayload?.meta?.clubUid ?? null),
    [clubName, hydratedFmSave?.decodedPayload?.meta?.clubUid],
  );
  const chatClubKeyRef = useRef<string>(chatClubKey);
  chatClubKeyRef.current = chatClubKey;
  const isDemoModeRef = useRef<boolean>(effectiveIsDemoMode);
  isDemoModeRef.current = effectiveIsDemoMode;
  const sessionStorageRef = useRef(sessionStorage);
  sessionStorageRef.current = sessionStorage;
  const runAnalystDispatchRef = useRef<AnalystDispatch | null>(null);
  const sessionResetNonceRef = useRef<number>(sessionResetNonce);
  sessionResetNonceRef.current = sessionResetNonce;
  const analystAbortRef = useRef<AbortController | null>(null);
  const activeDispatchClubKeyRef = useRef<string | null>(null);
  const activeDispatchSessionRef = useRef<{
    sessionKey: string;
    storage: typeof sessionStorage;
    clubKey: string;
  } | null>(null);

  const [activePlaybookName, setActivePlaybookName] = useState<string>(
    () => getActivePlaybook(readPersonalPlaybookStore(sessionStorage)).name,
  );

  useEffect(
    () =>
      subscribePersonalPlaybookUpdates((source) => {
        if (isDemoModeRef.current && source === 'cross-tab') return;
        setActivePlaybookName(
          getActivePlaybook(readPersonalPlaybookStore(sessionStorageRef.current)).name,
        );
      }),
    [],
  );

  useEffect(
    () =>
      subscribeCrossTabStore('chatHistory', () => {
        if (isDemoModeRef.current) return;
        const key = chatClubKeyRef.current;
        setChatState({ clubKey: key, turns: loadClubChatHistory(key, sessionStorageRef.current) });
        feedback.info('Analyst chat updated from another tab.');
      }),
    [],
  );

  const [chatState, setChatState] = useState<{
    clubKey: string;
    turns: ChatTurnPayload[];
  }>(() => ({
    clubKey: chatClubKey,
    turns: loadClubChatHistory(chatClubKey, sessionStorage),
  }));
  const turns = chatState.clubKey === chatClubKey ? chatState.turns : [];

  const updateTurnsForClub = useCallback(
    (
      requestedClubKey: string,
      action: React.SetStateAction<ChatTurnPayload[]>,
      contextSnapshot?: AnalystTurnStorageSnapshot,
    ) => {
      const targetClubKey = contextSnapshot ? contextSnapshot.targetClubKey : requestedClubKey;
      const activeStorage = contextSnapshot ? contextSnapshot.storage : sessionStorageRef.current;
      const resolvedIsDemoMode = contextSnapshot
        ? contextSnapshot.isDemoMode
        : isDemoModeRef.current;

      setChatState((prev) => {
        const isSameActiveSession =
          activeStorage === sessionStorageRef.current &&
          resolvedIsDemoMode === isDemoModeRef.current;
        const baseTurns =
          isSameActiveSession && prev.clubKey === targetClubKey
            ? prev.turns
            : loadClubChatHistory(targetClubKey, activeStorage);
        const nextTurns = typeof action === 'function' ? action(baseTurns) : action;
        if (!resolvedIsDemoMode || isMemoryStorage(activeStorage)) {
          const saved = saveClubChatHistory(targetClubKey, nextTurns, activeStorage);
          if (!saved) {
            emitStorageQuotaWarning({
              storeKey: FM27_CHAT_STORAGE_KEY,
              featureLabel: 'Analyst chat history',
            });
          }
        }
        if (!isSameActiveSession) {
          return prev;
        }
        if (targetClubKey !== chatClubKeyRef.current && prev.clubKey === chatClubKeyRef.current) {
          return prev;
        }
        return { clubKey: targetClubKey, turns: nextTurns };
      });
    },
    [],
  );

  const setTurns: React.Dispatch<React.SetStateAction<ChatTurnPayload[]>> = useCallback(
    (action) => {
      updateTurnsForClub(chatClubKeyRef.current, action);
    },
    [updateTurnsForClub],
  );
  const lastSnapshotResetNonceRef = useRef<number>(snapshotResetNonce);
  const isCompactShell = useIsMobileViewport('compact');
  const ownsPrimaryHeading = isActive && (!isMobileHomeOpen || !isCompactShell);

  const [mobileOnboardingExpanded, setMobileOnboardingExpanded] = useState(false);
  const [mobileHubView, setMobileHubViewLocal] = useState<MobileHubView>(() =>
    panel ? HUB_PANEL_TO_VIEW[panel] : 'chat',
  );
  const setMobileHubView = useCallback(
    (view: MobileHubView) => {
      setMobileHubViewLocal(view);
      onPanelChange?.(VIEW_TO_HUB_PANEL[view]);
    },
    [onPanelChange],
  );

  useEffect(() => {
    if (panel && HUB_PANEL_TO_VIEW[panel] !== mobileHubView) {
      setMobileHubViewLocal(HUB_PANEL_TO_VIEW[panel]);
    }
    // Follow the address bar only; the view stays the local source of truth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel]);

  useEffect(() => {
    if (!developerDiagnosticsEnabled && mobileHubView === 'data') {
      setMobileHubViewLocal('chat');
    }
  }, [developerDiagnosticsEnabled, mobileHubView]);

  const visibleHubPanels = useMemo<readonly HubPanel[]>(
    () =>
      developerDiagnosticsEnabled
        ? HUB_PANELS
        : HUB_PANELS.filter((panelId) => panelId !== 'quality'),
    [developerDiagnosticsEnabled],
  );

  const activeHubPanel = VIEW_TO_HUB_PANEL[mobileHubView];
  const { relegatedClubsCount: leagueRelegatedClubsCount } = useRelegatedClubRaids({
    enabled: Boolean(isActive && mobileHubView === 'league'),
    clubName: hydratedFmSave?.decodedPayload?.meta?.clubName || clubName || null,
    refreshKey: `${hydratedFmSave?.saveDateLabel || ''}-${players.length}-${snapshotResetNonce ?? 0}-${snapshotHistoryRevision}`,
  });
  const lastTrackedHubPanelRef = useRef<HubPanel>(activeHubPanel);
  useEffect(() => {
    if (!isActive || isMobileHomeOpen) return;
    if (lastTrackedHubPanelRef.current === activeHubPanel) return;
    lastTrackedHubPanelRef.current = activeHubPanel;
    captureEvent('hub_panel_viewed', { panel: activeHubPanel });
  }, [activeHubPanel, isActive, isMobileHomeOpen]);

  const hubTabJourneyCtaShownRef = useRef(false);
  const isHubTabJourneyCtaVisible =
    isActive &&
    !isMobileHomeOpen &&
    hasUnreadJourneyDiff &&
    activeHubPanel !== 'journey' &&
    visibleHubPanels.includes('journey');
  useEffect(() => {
    if (!isHubTabJourneyCtaVisible) {
      if (!hasUnreadJourneyDiff) {
        hubTabJourneyCtaShownRef.current = false;
      }
      return;
    }
    if (hubTabJourneyCtaShownRef.current) return;
    hubTabJourneyCtaShownRef.current = true;
    captureEvent('journey_diff_cta_shown', { source: 'hub_tab' });
  }, [hasUnreadJourneyDiff, isHubTabJourneyCtaVisible]);
  const pendingPromptSourceRef = useRef<AnalystPromptSourceValue | null>(null);
  const clearChatConfirm = useInlineConfirm({
    armedMessage:
      'Confirm clearing chat history. Activate Confirm Clear to remove messages, or press Escape or Cancel.',
    cancelledMessage: 'Clear chat cancelled.',
    confirmedMessage: 'Chat history cleared.',
    focusConfirmOnArm: true,
    restoreFocusOnCancel: true,
    escapeEnabled: true,
  });
  const clearChatArmed = clearChatConfirm.armed;
  const [importScope] = useState<FmImportScope>('club_and_division');
  const [serverDecodeAvailable, setServerDecodeAvailable] = useState<boolean | null>(null);
  const initialDecodeTargetState =
    typeof window === 'undefined'
      ? { target: 'local' as DecodeTarget, isExplicit: false }
      : resolveDecodeTargetState(
          readStoredDecodeTarget(sessionStorage),
          isMobileUserAgent(navigator.userAgent),
        );
  const decodeTargetManuallySelectedRef = useRef<boolean>(initialDecodeTargetState.isExplicit);
  const [decodeTarget, setDecodeTarget] = useState<DecodeTarget>(initialDecodeTargetState.target);
  const handleChangeDecodeTarget = useCallback(
    (nextTarget: DecodeTarget) => {
      decodeTargetManuallySelectedRef.current = true;
      setDecodeTarget(nextTarget);
      writeStoredDecodeTarget(nextTarget, sessionStorage);
    },
    [sessionStorage],
  );
  const fastSyncManuallyToggledRef = useRef<boolean>(false);
  const [fastSync, setFastSync] = useState<boolean>(false);
  const [fullSyncRecoveryHighlight, setFullSyncRecoveryHighlight] = useState<boolean>(false);
  const lastHandledFullSyncRecoveryNonceRef = useRef<number>(0);
  const [extractionWarnings, setExtractionWarnings] = useState<string[]>([]);
  const [cacheHitNotice, setCacheHitNotice] = useState<string | null>(null);
  const [cacheHitFile, setCacheHitFile] = useState<File | null>(null);
  const [showSyncDetails, setShowSyncDetails] = useState<boolean>(false);
  const syncStatusPanelId = useId();
  const [showMobileHeaderActions, setShowMobileHeaderActions] = useState<boolean>(false);
  const [lastStepTimingsMs, setLastStepTimingsMs] = useState<Record<string, number>>({});
  const [preFlightDispatchValidation, setPreFlightDispatchValidation] =
    useState<PreFlightPayloadValidationResult | null>(null);
  const [dismissedPreFlightSignature, setDismissedPreFlightSignature] = useState<string | null>(
    null,
  );
  const [reasoningMode, setReasoningMode] = useState<AnalystReasoningMode>(
    DEFAULT_CHAT_REASONING_MODE,
  );
  const composerRef = useRef<AnalystComposerHandle | null>(null);
  const getComposerInput = useCallback(() => composerRef.current?.getValue() ?? '', []);
  const [uploadedImages, setUploadedImages] = useState<
    Array<{ base64: string; mimeType: string; name: string }>
  >([]);
  const [attachedFmFiles, setAttachedFmFiles] = useState<AttachedFmFile[]>([]);
  const [fmDecodeStage, setFmDecodeStage] = useState<FmSaveProgressStage | null>(null);
  const [clubCoreReadyDuringDecode, setClubCoreReadyDuringDecode] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [showInlineExportGuide, setShowInlineExportGuide] = useState(false);
  const [lastFailedDispatch, setLastFailedDispatch] = useState<{
    payload: AnalystDispatchParams;
    source: 'failed' | 'offline_fallback';
    clubKey: string;
    replaceTurnIds?: {
      userTurnId: string;
      offlineTurnId: string;
    };
  } | null>(null);
  const [isDeviceOnline, setIsDeviceOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [offlineServerRouteFile, setOfflineServerRouteFile] = useState<File | null>(null);
  const [failedFmImport, setFailedFmImport] = useState<FailedFmImportState | null>(null);
  const [failedNonFmImport, setFailedNonFmImport] = useState<FailedNonFmImportState | null>(null);
  const [chatFallbackNotice, setChatFallbackNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const uploadControlRef = useRef<UploadController | null>(null);
  const welcomeFileInputRef = useRef<HTMLInputElement | null>(null);
  const financesFileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelDecodeRef = useRef<(() => void) | null>(null);
  const fmImportStateRef = useRef<{ latestRunId: number; activeRunId: number | null }>({
    latestRunId: 0,
    activeRunId: null,
  });
  const isDesktopViewport = !useIsMobileViewport('compact');
  const [dismissedFirstTasks, setDismissedFirstTasks] = useState<boolean>(() =>
    readFirstTasksDismissed(sessionStorage),
  );
  const [livePreFlightValidation, setLivePreFlightValidation] =
    useState<PreFlightPayloadValidationResult | null>(null);

  const lastSessionHydrationKeyRef = useRef<string>(`${effectiveIsDemoMode}::${sessionResetNonce}`);
  const lastSessionStorageRef = useRef(sessionStorage);
  const lastDemoModeRef = useRef<boolean>(effectiveIsDemoMode);

  // Hydrate club-specific chat history when switching clubs, toggling Demo Mode, or resetting memory.
  // Mutations persist directly via updateTurnsForClub and handleConfirmClearChat.
  useEffect(() => {
    const abortActiveDispatchForContextSwitch = () => {
      const controller = analystAbortRef.current;
      if (!controller) return;
      analystAbortRef.current = null;
      activeDispatchClubKeyRef.current = null;
      activeDispatchSessionRef.current = null;
      setIsSending(false);
      controller.abort();
    };

    const nextSessionKey = `${effectiveIsDemoMode}::${sessionResetNonce}`;
    const didDemoModeChange = lastDemoModeRef.current !== effectiveIsDemoMode;
    const didSessionChange =
      lastSessionHydrationKeyRef.current !== nextSessionKey ||
      lastSessionStorageRef.current !== sessionStorage;
    const { nextState, didResetSnapshot } = resolveClubChatHydration({
      currentClubKey: chatState.clubKey,
      chatClubKey,
      snapshotResetNonce,
      lastSnapshotResetNonce: lastSnapshotResetNonceRef.current,
      loadHistory: (key) => loadClubChatHistory(key, sessionStorage),
    });
    if (didResetSnapshot) {
      abortActiveDispatchForContextSwitch();
      lastSnapshotResetNonceRef.current = snapshotResetNonce;
      lastSessionHydrationKeyRef.current = nextSessionKey;
      lastSessionStorageRef.current = sessionStorage;
      lastDemoModeRef.current = effectiveIsDemoMode;
      if (nextState) {
        const targetClubKey = nextState.clubKey;
        setChatState(() => ({
          clubKey: targetClubKey,
          turns: loadClubChatHistory(targetClubKey, sessionStorage),
        }));
      }
      setActivePlaybookName(getActivePlaybook(readPersonalPlaybookStore(sessionStorage)).name);
      setChatError(null);
      setChatFallbackNotice(null);
      setLastFailedDispatch(null);
      if (effectiveIsDemoMode || didDemoModeChange) {
        // Demo Mode entry/exit must never wipe real onboarding dismissal in persistent storage;
        // re-hydrate from the active session storage instead.
        setDismissedFirstTasks(readFirstTasksDismissed(sessionStorage));
      } else {
        clearFirstTasksDismissed(sessionStorage);
        setDismissedFirstTasks(false);
      }
      return;
    }
    if (didSessionChange) {
      const activeDispatchSession = activeDispatchSessionRef.current;
      const isDispatchAlreadyForNextSession =
        activeDispatchSession !== null &&
        activeDispatchSession.sessionKey === nextSessionKey &&
        activeDispatchSession.storage === sessionStorage &&
        (activeDispatchClubKeyRef.current === chatClubKey ||
          activeDispatchSession.clubKey === chatClubKey);
      if (!isDispatchAlreadyForNextSession) {
        abortActiveDispatchForContextSwitch();
      }
      lastSessionHydrationKeyRef.current = nextSessionKey;
      lastSessionStorageRef.current = sessionStorage;
      lastDemoModeRef.current = effectiveIsDemoMode;
      setChatState(() => ({
        clubKey: chatClubKey,
        turns: loadClubChatHistory(chatClubKey, sessionStorage),
      }));
      setActivePlaybookName(getActivePlaybook(readPersonalPlaybookStore(sessionStorage)).name);
      setDismissedFirstTasks(readFirstTasksDismissed(sessionStorage));
      setChatError(null);
      setChatFallbackNotice(null);
      setLastFailedDispatch(null);
      if (typeof window !== 'undefined') {
        const resolved = resolveDecodeTargetState(
          readStoredDecodeTarget(sessionStorage),
          isMobileUserAgent(navigator.userAgent),
        );
        decodeTargetManuallySelectedRef.current = resolved.isExplicit;
        setDecodeTarget(resolved.target);
      }
      return;
    }
    if (nextState) {
      if (activeDispatchClubKeyRef.current !== chatClubKey) {
        abortActiveDispatchForContextSwitch();
      }
      const targetClubKey = nextState.clubKey;
      setChatState(() => ({
        clubKey: targetClubKey,
        turns: loadClubChatHistory(targetClubKey, sessionStorage),
      }));
      setChatError(null);
      setChatFallbackNotice(null);
      setLastFailedDispatch(null);
    }
  }, [
    chatClubKey,
    chatState.clubKey,
    snapshotResetNonce,
    effectiveIsDemoMode,
    sessionResetNonce,
    sessionStorage,
  ]);

  const { wakeLockActive } = useUploadWakeLock({
    keepAwake: Boolean(fmDecodeStage) && !fmDecodeStage?.paused,
    warnBeforeUnload: Boolean(fmDecodeStage),
  });

  const hasHydratedFmSave = Boolean(hydratedFmSave);
  const hasLoadedSave = players.length > 0 || hasHydratedFmSave;
  const importCoverage = resolveImportCoverage({
    hasHydratedFmSave,
    playerCount: players.length,
    isDemoMode,
  });

  // Lightweight structural pre-flight check for Hub Sync Status without rebuilding full Analyst prompt context
  useEffect(() => {
    if (!hasLoadedSave || !hasHydratedFmSave) {
      setLivePreFlightValidation(null);
      return;
    }
    if (
      !shouldRunPreFlightAnalystValidation({
        hasLoadedSave,
        isActive,
        isDesktopViewport,
        isMobileHomeOpen,
        mobileHubView,
      })
    ) {
      return;
    }
    let cancelled = false;
    const runValidation = () => {
      void import('../utils/analystPayload')
        .then(({ validateStructuralPreFlightAnalystState }) => {
          if (cancelled) return;
          const validation = validateStructuralPreFlightAnalystState({
            nextFixture,
            leagueStandingSub,
            players,
            hydratedFmSave,
            liveGovernance,
            liveLastMatchTactic,
          });
          setLivePreFlightValidation(validation);
        })
        .catch(() => {
          // ignore lazy load errors on unmount/offline edge
        });
    };
    const timer = typeof window !== 'undefined' ? window.setTimeout(runValidation, 120) : null;
    if (timer === null) {
      runValidation();
    }
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [
    hasHydratedFmSave,
    hasLoadedSave,
    isActive,
    isMobileHomeOpen,
    isDesktopViewport,
    mobileHubView,
    nextFixture,
    leagueStandingSub,
    players,
    hydratedFmSave,
    liveGovernance,
    liveLastMatchTactic,
  ]);

  // Reset stale dispatch override when a new save or squad state is imported
  useEffect(() => {
    setPreFlightDispatchValidation(null);
    setDismissedPreFlightSignature(null);
  }, [hydratedFmSave, players.length, currentSaveDate]);

  useEffect(() => {
    if (pendingPrompt) {
      setMobileHubView('chat');
      composerRef.current?.setValue(pendingPrompt);
      pendingPromptSourceRef.current = pendingPromptSource ?? 'other';
      onClearPendingPrompt?.();
    }
  }, [pendingPrompt, pendingPromptSource, onClearPendingPrompt]);

  useEffect(() => {
    if (!isDeviceOnline) {
      setServerDecodeAvailable(false);
      if (decodeTarget === 'server' && !decodeTargetManuallySelectedRef.current) {
        setDecodeTarget('local');
      }
      return;
    }
    let active = true;
    void probeServerDecodeAvailability().then((available) => {
      if (!active) return;
      setServerDecodeAvailable(available);
      if (!available && decodeTarget === 'server' && !decodeTargetManuallySelectedRef.current) {
        setDecodeTarget('local');
        return;
      }
      if (decodeTarget === 'server' && !fastSyncManuallyToggledRef.current) {
        if (available) {
          setFastSync(false);
        } else if (typeof window !== 'undefined') {
          setFastSync(shouldDefaultFastSync(window.innerWidth));
        }
      }
    });
    return () => {
      active = false;
    };
  }, [decodeTarget, isDeviceOnline]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const nav = navigator as Navigator & {
      deviceMemory?: number;
      connection?: { saveData?: boolean; effectiveType?: string };
    };
    const prewarmMode = resolveDecoderPrewarmMode({
      target: decodeTarget,
      online: isDeviceOnline && navigator.onLine !== false,
      saveData: nav.connection?.saveData,
      effectiveType: nav.connection?.effectiveType,
      deviceMemoryGb: nav.deviceMemory,
    });
    if (prewarmMode === 'none') {
      return;
    }

    let cancelled = false;
    const start = () => {
      if (cancelled) return;
      void import('../services/fmSaveReader')
        .then((mod) => {
          if (!cancelled) {
            mod.warmBrowserDecoder(
              prewarmMode === 'cache_only' ? { releaseWorkerOnReady: true } : undefined,
            );
          }
        })
        .catch(() => {
          // A failed warmup is harmless; the real import retries the boot.
        });
    };
    let cancel = () => {
      cancelled = true;
    };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(start, { timeout: 3000 });
      cancel = () => {
        cancelled = true;
        window.cancelIdleCallback?.(id);
      };
    } else {
      const id = window.setTimeout(start, 2000);
      cancel = () => {
        cancelled = true;
        window.clearTimeout(id);
      };
    }
    return cancel;
  }, [decodeTarget, isDeviceOnline]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setIsDeviceOnline(navigator.onLine !== false);
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  useEffect(() => {
    if (turns.length > 0 || isSending) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [turns.length, isSending]);

  const dispatchToAnalyst = useAnalystDispatch({
    activeDispatchClubKeyRef,
    activeShape,
    activeTacticPresetId,
    analystAbortRef,
    applyToAnalystOnly,
    balance,
    chatClubKeyRef,
    clubName,
    currentSaveDate,
    customSlots,
    customTacticPresets,
    hydratedFmSave,
    isDemoMode: effectiveIsDemoMode,
    isDemoModeRef,
    latestJourneyReport,
    leagueStandingSub,
    liveGovernance,
    liveLastMatchTactic,
    managerName,
    matches,
    nextEventNum,
    nextFixture,
    onAddMatch,
    onApplyPlayerUpdates,
    onBulkMergePlayers,
    onUpdateSaveDate,
    players,
    reasoningMode,
    recruitmentCases,
    selectedSavedTacticIndex,
    sessionStorage,
    sessionStorageRef,
    setChatError,
    setChatFallbackNotice,
    setDismissedPreFlightSignature,
    setIsSending,
    setPreFlightDispatchValidation,
    staff,
    trackedTargets,
    importedScoutingTargets,
    turns,
    updateTurnsForClub,
    wageSpend,
  });

  const restoreComposerDraft = (
    draft: AnalystDispatchParams,
    restoredFmFiles?: AttachedFmFile[],
  ) => {
    const filesToRestore = restoredFmFiles ?? draft.fmFilesToSend;
    if (draft.promptText) {
      composerRef.current?.setValue((prev) => (prev.trim().length > 0 ? prev : draft.promptText));
    }
    if (draft.imagesToSend.length > 0) {
      setUploadedImages((prev) => (prev.length > 0 ? prev : draft.imagesToSend));
    }
    if (filesToRestore.length > 0) {
      setAttachedFmFiles((prev) => (prev.length > 0 ? prev : filesToRestore));
    }
  };

  const formatRestoredDraftNotice = (baseError: string, draft: AnalystDispatchParams): string => {
    const hasText = draft.promptText.trim().length > 0;
    const attachmentCount = draft.imagesToSend.length + draft.fmFilesToSend.length;
    if (!hasText && attachmentCount === 0) return baseError;
    const attachmentWord = attachmentCount === 1 ? 'attachment' : 'attachments';
    const restoredNote =
      hasText && attachmentCount > 0
        ? `Your prompt and ${attachmentWord} were restored below.`
        : hasText
          ? 'Your prompt was restored below.'
          : `Your ${attachmentWord} ${attachmentCount === 1 ? 'was' : 'were'} restored below.`;
    return `${baseError} ${restoredNote}`;
  };

  const runAnalystDispatch = async (
    payload: AnalystDispatchParams,
  ): Promise<AnalystDispatchOutcome> => {
    const startClubKey = chatClubKeyRef.current;
    const startStorage = sessionStorageRef.current;
    const startIsDemoMode = isDemoModeRef.current;
    const startSessionResetNonce = sessionResetNonceRef.current;
    const dispatchSession = {
      sessionKey: `${startIsDemoMode}::${startSessionResetNonce}`,
      storage: startStorage,
      clubKey: startClubKey,
    };
    activeDispatchSessionRef.current = dispatchSession;
    setFailedFmImport(null);
    setFailedNonFmImport(null);
    let outcome: AnalystDispatchOutcome;
    try {
      outcome = await dispatchToAnalyst(payload);
    } finally {
      if (activeDispatchSessionRef.current === dispatchSession) {
        activeDispatchSessionRef.current = null;
      }
    }
    const outcomeClubKey = outcome.targetClubKey ?? startClubKey;
    const isSameActiveSession =
      sessionStorageRef.current === startStorage &&
      isDemoModeRef.current === startIsDemoMode &&
      sessionResetNonceRef.current === startSessionResetNonce;
    const isSameActiveClub =
      chatClubKeyRef.current === outcomeClubKey || chatClubKeyRef.current === startClubKey;
    if (!isSameActiveSession || !isSameActiveClub) {
      return outcome;
    }
    if (outcome.status === 'aborted') {
      if (!outcome.superseded) {
        restoreComposerDraft(payload, outcome.fmFiles);
      }
      return outcome;
    }
    if (outcome.status === 'failed') {
      const retryPayload: AnalystDispatchParams = {
        ...payload,
        fmFilesToSend: outcome.fmFiles,
      };
      restoreComposerDraft(payload, outcome.fmFiles);
      setLastFailedDispatch({
        payload: retryPayload,
        source: 'failed',
        clubKey: outcomeClubKey,
        ...(payload.replaceTurnIds ? { replaceTurnIds: payload.replaceTurnIds } : {}),
      });
      setChatError(formatRestoredDraftNotice(outcome.errorMessage, retryPayload));
      return outcome;
    }
    if (outcome.status === 'offline_fallback') {
      const retryPayload: AnalystDispatchParams = {
        ...payload,
        fmFilesToSend: outcome.fmFiles,
      };
      if (payload.imagesToSend.length > 0) {
        restoreComposerDraft(payload, outcome.fmFiles);
      }
      setLastFailedDispatch(
        outcome.canRetryLive
          ? {
              payload: retryPayload,
              source: 'offline_fallback',
              clubKey: outcome.targetClubKey,
              replaceTurnIds: {
                userTurnId: outcome.userTurnId,
                offlineTurnId: outcome.offlineTurnId,
              },
            }
          : null,
      );
      return outcome;
    }
    setLastFailedDispatch(null);
    return outcome;
  };
  runAnalystDispatchRef.current = runAnalystDispatch;

  const forwardRunAnalystDispatch: AnalystDispatch = (payload) =>
    runAnalystDispatchRef.current!(payload);

  const processIncomingFiles = useFmFileIngest({
    cancelDecodeRef,
    fmImportStateRef,
    decodeTarget,
    dispatchToAnalyst: forwardRunAnalystDispatch,
    runAnalystDispatch: forwardRunAnalystDispatch,
    fastSync,
    getLatestJourneyReportAsync,
    importScope,
    isDemoMode: effectiveIsDemoMode,
    isDeviceOnline,
    latestJourneyReport,
    getMessageInput: getComposerInput,
    onApplyDecodedFmSave,
    onRollbackInterimSave,
    onBackgroundSyncStatusChange,
    onBulkMergePlayers,
    onImportScoutingTargets,
    onImportBackupFile,
    onUpdateSaveDate,
    onApplyExportMetadata,
    setAttachedFmFiles,
    setCacheHitFile,
    setCacheHitNotice,
    setChatError,
    setChatFallbackNotice,
    setClubCoreReadyDuringDecode,
    setExtractionWarnings,
    setFailedFmImport,
    setFailedNonFmImport,
    setFmDecodeStage,
    setLastStepTimingsMs,
    setOfflineServerRouteFile,
    setUploadedImages,
    uploadControlRef,
  });

  const pendingImportRef = useRef<{ entryPoint: ImportEntryPoint; isRetry: boolean } | null>(null);
  const lastImportEntryPointRef = useRef<ImportEntryPoint>('file_ingest');

  const retryImport = (
    file: File,
    extra: {
      forceLocal?: boolean;
      fastSyncOverride?: boolean;
      forceRefresh?: boolean;
      exportDestination?: StructuredExportDestination;
    } = {},
  ) =>
    void processIncomingFiles([file], {
      ...extra,
      entryPoint: lastImportEntryPointRef.current,
      isRetry: true,
    });

  const handleFilesSelected = async (
    e: React.ChangeEvent<HTMLInputElement>,
    fallbackEntryPoint: ImportEntryPoint = 'chat_upload',
  ) => {
    const files = Array.from(e.target.files || []);
    const pending = pendingImportRef.current;
    pendingImportRef.current = null;
    const entryPoint = pending?.entryPoint ?? fallbackEntryPoint;
    if (files.length > 0) {
      lastImportEntryPointRef.current = entryPoint;
    }
    await processIncomingFiles(files, { entryPoint, isRetry: pending?.isRetry ?? false });
    e.target.value = '';
  };

  const openImportPicker = (entryPoint: ImportEntryPoint, inputEl: HTMLInputElement | null) => {
    pendingImportRef.current = { entryPoint, isRetry: false };
    if (decodeTarget === 'local') {
      void import('../services/fmSaveReader').then((mod) => mod.warmBrowserDecoder());
    }
    inputEl?.click();
  };

  const handleWelcomeImportClick = () =>
    openImportPicker('onboarding', welcomeFileInputRef.current);

  const handleHubEmptyStateImportClick = (
    entryPoint:
      'finances_empty_state' | 'league_empty_state' | 'journey_empty_state' | 'file_ingest',
  ) =>
    openImportPicker(
      entryPoint,
      financesFileInputRef.current ??
        welcomeFileInputRef.current ??
        (document.getElementById('chat-multi-file-upload') as HTMLInputElement | null),
    );

  const handleFinancesImportClick = () => handleHubEmptyStateImportClick('finances_empty_state');

  useEffect(() => {
    onBusyStateChange?.(Boolean(fmDecodeStage) || isSending);
  }, [fmDecodeStage, isSending, onBusyStateChange]);

  const processIncomingFilesRef = useRef(processIncomingFiles);
  processIncomingFilesRef.current = processIncomingFiles;

  useEffect(() => {
    if (!externalFmFile) return;
    setMobileHubView('chat');
    onClearExternalFmFile?.();
    const entryPoint = externalFmFileOptions?.entryPoint ?? externalFmFileEntryPoint;
    lastImportEntryPointRef.current = entryPoint;
    void processIncomingFilesRef.current([externalFmFile], {
      entryPoint,
      fastSyncOverride: externalFmFileOptions?.fastSyncOverride,
      forceRefresh: externalFmFileOptions?.forceRefresh,
      isRetry: externalFmFileOptions?.isRetry,
    });
  }, [
    externalFmFile,
    externalFmFileEntryPoint,
    externalFmFileOptions,
    onClearExternalFmFile,
    setMobileHubView,
  ]);

  const handleDropFiles = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const files = Array.from(e.dataTransfer.files || []);
    pendingImportRef.current = null;
    if (files.length > 0) {
      lastImportEntryPointRef.current = 'drag_drop';
    }
    await processIncomingFiles(files, { entryPoint: 'drag_drop' });
  };

  const handleRemoveImage = (index: number) => {
    const removed = uploadedImages[index];
    setUploadedImages((prev) => prev.filter((_, idx) => idx !== index));
    if (removed) {
      feedback.undo(`Removed ${removed.name || 'screenshot'}`, () =>
        setUploadedImages((prev) =>
          prev.some((img) => img.base64 === removed.base64) ? prev : [...prev, removed],
        ),
      );
    }
  };

  const handleRemoveFmFile = (id: string) => {
    const removed = attachedFmFiles.find((f) => f.id === id);
    setAttachedFmFiles((prev) => prev.filter((f) => f.id !== id));
    if (removed) {
      feedback.undo(`Removed ${removed.name || 'save file'}`, () =>
        setAttachedFmFiles((prev) =>
          prev.some((f) => f.id === removed.id) ? prev : [...prev, removed],
        ),
      );
    }
  };

  const handleCopyText = useCallback(async (id: string, text: string) => {
    if (!text.trim()) return;
    const { copyTextToClipboard } = await import('../utils/reportDelivery');
    const copied = await copyTextToClipboard(text);
    if (copied) {
      setCopiedId(id);
      feedback.success(
        id === 'full-chat' ? 'Copied full chat to clipboard.' : 'Copied message to clipboard.',
      );
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 1800);
    } else {
      setChatError('Could not copy to clipboard in this browser.');
    }
  }, []);

  const formatTurnForCopy = (turn: ChatTurnPayload): string => {
    if (turn.role === 'user') {
      return turn.userText || '';
    }
    const parts: string[] = [];
    const cleanedMarkdown = stripInlineCitations(turn.analysisMarkdown).trim();
    if (cleanedMarkdown) parts.push(cleanedMarkdown);
    const cleanedImmediateClicks = (turn.immediateClicks ?? [])
      .map((c: string) => normalizeImmediateClickText(c))
      .filter(Boolean);
    if (cleanedImmediateClicks.length > 0) {
      parts.push(
        `Immediate In-Game Clicks:\n${cleanedImmediateClicks
          .map((c: string, i: number) => `${i + 1}. ${c}`)
          .join('\n')}`,
      );
    }
    const citations = mergeAnalystCitations(
      turn.sourceCitations,
      turn.analysisMarkdown,
      turn.immediateClicks,
      turn.followUpQuestions,
    );
    if (citations.length > 0) {
      parts.push(`Grounded in: ${citations.join(' · ')}`);
    }
    return parts.join('\n\n').trim();
  };

  const handleCopyFullChat = () => {
    if (turns.length === 0) return;
    const transcript = turns
      .map((t) => {
        const speaker = t.role === 'user' ? displayManagerLabel : 'Tactical Analyst';
        return `[${speaker}]\n${formatTurnForCopy(t)}`;
      })
      .join('\n\n---\n\n');
    handleCopyText('full-chat', transcript);
  };

  const disarmClearChat = useCallback(() => {
    clearChatConfirm.cancel({ restoreFocus: true });
  }, [clearChatConfirm]);

  const armClearChat = useCallback(() => {
    clearChatConfirm.arm();
  }, [clearChatConfirm]);

  useEffect(() => {
    if (turns.length === 0 && clearChatArmed) {
      clearChatConfirm.cancel({ restoreFocus: false, silent: true });
    }
  }, [turns.length, clearChatArmed, clearChatConfirm]);

  const handleConfirmClearChat = useCallback(() => {
    const activeStorage = sessionStorageRef.current;
    if (!isDemoModeRef.current || isMemoryStorage(activeStorage)) {
      clearClubChatHistory(chatClubKey, activeStorage);
    }
    setTurns([]);
    setChatError(null);
    setChatFallbackNotice(null);
    setLastFailedDispatch(null);
    setFailedFmImport(null);
    setFailedNonFmImport(null);
    clearChatConfirm.complete('Chat history cleared.');
  }, [chatClubKey, setTurns, clearChatConfirm]);

  const decodedSavePayload = hydratedFmSave?.decodedPayload ?? null;

  const saveCompatibility = useMemo(
    () => resolveSaveCompatibility(hydratedFmSave?.decodedPayload?.meta),
    [hydratedFmSave],
  );

  const handleTextareaPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      await processIncomingFiles(imageFiles, { entryPoint: 'paste' });
    }
  };

  const handlePasteButtonClick = async () => {
    try {
      if (navigator.clipboard?.read) {
        const clipboardItems = await navigator.clipboard.read();
        const pastedFiles: File[] = [];
        let pastedText = '';
        for (const item of clipboardItems) {
          const imageType = item.types.find((t) => t.startsWith('image/'));
          if (imageType) {
            const blob = await item.getType(imageType);
            const ext = imageType.split('/')[1] || 'png';
            pastedFiles.push(new File([blob], `pasted-screenshot.${ext}`, { type: imageType }));
          } else if (item.types.includes('text/plain')) {
            const blob = await item.getType('text/plain');
            pastedText += await blob.text();
          }
        }
        if (pastedFiles.length > 0) {
          await processIncomingFiles(pastedFiles, { entryPoint: 'paste' });
        }
        if (pastedText.trim()) {
          composerRef.current?.setValue((prev) =>
            prev.trim() ? `${prev.trimEnd()}\n${pastedText}` : pastedText,
          );
        }
        return;
      }
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        if (text.trim()) {
          composerRef.current?.setValue((prev) =>
            prev.trim() ? `${prev.trimEnd()}\n${text}` : text,
          );
        }
      }
    } catch {
      setChatError(
        'Clipboard paste was blocked by the browser — tap inside the message box and paste directly (Ctrl+V / long-press Paste).',
      );
    }
  };

  const handleRetryLastDispatch = async () => {
    if (!lastFailedDispatch || isSending) return;
    if (lastFailedDispatch.clubKey !== chatClubKey) {
      setLastFailedDispatch(null);
      return;
    }
    const { payload: payloadToRetry, replaceTurnIds } = lastFailedDispatch;
    setChatError(null);
    setChatFallbackNotice(null);
    setLastFailedDispatch(null);
    if (
      payloadToRetry.promptText &&
      getComposerInput().trim() === payloadToRetry.promptText.trim()
    ) {
      composerRef.current?.clear();
    }
    if (
      payloadToRetry.imagesToSend.length > 0 &&
      uploadedImages.length === payloadToRetry.imagesToSend.length
    ) {
      setUploadedImages([]);
    }
    if (
      payloadToRetry.fmFilesToSend.length > 0 &&
      attachedFmFiles.length === payloadToRetry.fmFilesToSend.length
    ) {
      setAttachedFmFiles([]);
    }
    await runAnalystDispatch({
      ...payloadToRetry,
      isRetry: true,
      ...(replaceTurnIds ? { replaceTurnIds } : {}),
    });
  };

  const handleSendToAnalyst = async (
    e?: React.SubmitEvent<HTMLFormElement>,
    quickPrompt?: string,
    promptSource?: AnalystPromptSourceValue,
  ) => {
    if (e) e.preventDefault();
    const promptToSend = (quickPrompt ?? getComposerInput()).trim();
    if (!promptToSend && uploadedImages.length === 0 && attachedFmFiles.length === 0) {
      setChatError('Import your .fm save file, attach a screenshot, or type a question first.');
      return;
    }

    const resolvedSource: AnalystPromptSourceValue =
      promptSource ??
      (quickPrompt ? 'follow_up_chip' : (pendingPromptSourceRef.current ?? 'manual'));
    if (!quickPrompt) {
      pendingPromptSourceRef.current = null;
    }

    setChatError(null);
    setChatFallbackNotice(null);
    setLastFailedDispatch(null);
    const currentImages = [...uploadedImages];
    const currentFmFiles = [...attachedFmFiles];
    if (!quickPrompt) composerRef.current?.clear();
    setUploadedImages([]);
    setAttachedFmFiles([]);

    await runAnalystDispatch({
      promptText: promptToSend,
      imagesToSend: currentImages,
      fmFilesToSend: currentFmFiles,
      promptSource: resolvedSource,
    });
  };

  const handleSendToAnalystRef = useRef(handleSendToAnalyst);
  handleSendToAnalystRef.current = handleSendToAnalyst;

  const handleCopyTurn = useCallback(
    (turn: ChatTurnPayload) => {
      void handleCopyText(turn.id, formatTurnForCopy(turn));
    },
    [handleCopyText],
  );

  const handleAskFromFeed = useCallback((prompt: string) => {
    void handleSendToAnalystRef.current(undefined, prompt, 'follow_up_chip');
  }, []);

  const handleCancelAnalyst = useCallback(() => {
    analystAbortRef.current?.abort();
  }, []);

  const handleAskAnalystFromBriefing = useCallback(
    (prompt: string) => {
      setMobileHubView('chat');
      void handleSendToAnalystRef.current(undefined, prompt, 'other');
    },
    [setMobileHubView],
  );

  const handleJourneyAskAnalyst = useCallback(
    (promptText: string, isJourneyComparison?: boolean) => {
      setMobileHubView('chat');
      void runAnalystDispatchRef.current?.({
        promptText,
        imagesToSend: [],
        fmFilesToSend: [],
        isJourneyComparison,
        promptSource: 'journey_handoff',
      });
    },
    [setMobileHubView],
  );

  const handleComposerSubmit = useCallback((event?: React.SubmitEvent<HTMLFormElement>) => {
    void handleSendToAnalystRef.current(event);
  }, []);

  useEffect(() => {
    if (fullSyncRecoveryNonce > lastHandledFullSyncRecoveryNonceRef.current) {
      lastHandledFullSyncRecoveryNonceRef.current = fullSyncRecoveryNonce;
      fastSyncManuallyToggledRef.current = true;
      setFastSync(false);
      setFullSyncRecoveryHighlight(true);
      setMobileHubView('chat');
    }
  }, [fullSyncRecoveryNonce]);

  const handleFastSyncToggle = useCallback((checked: boolean) => {
    fastSyncManuallyToggledRef.current = true;
    setFastSync(checked);
    if (checked) {
      setFullSyncRecoveryHighlight(false);
    }
  }, []);

  const displayManagerLabel =
    managerName && managerName !== '--'
      ? `${managerName} (${clubName && clubName !== '--' ? clubName : 'Manager'})`
      : clubName && clubName !== '--'
        ? `Manager · ${clubName}`
        : 'FM27 Manager';

  const cleanedNotes = sanitizeReaderNotes(extractionWarnings);
  const hasTimingOrNotes = Object.keys(lastStepTimingsMs).length > 0 || cleanedNotes.length > 0;
  const isFmImportInProgress = Boolean(fmDecodeStage);
  useEffect(() => {
    if (isFmImportInProgress) {
      setFullSyncRecoveryHighlight(false);
    }
  }, [isFmImportInProgress]);
  const activePreFlightValidation =
    hasLoadedSave && !isFmImportInProgress && hasHydratedFmSave
      ? (preFlightDispatchValidation ?? livePreFlightValidation)
      : null;

  const composerSyncStatus = useMemo(
    () =>
      resolveComposerSyncStatus({
        isFmImportInProgress,
        activePreFlightValidation,
        decodeTarget,
        isDeviceOnline,
        serverDecodeAvailable,
        fastSync,
        fullSyncHighlighted: fullSyncRecoveryHighlight,
      }),
    [
      activePreFlightValidation,
      decodeTarget,
      fastSync,
      fullSyncRecoveryHighlight,
      isDeviceOnline,
      isFmImportInProgress,
      serverDecodeAvailable,
    ],
  );
  const preFlightSignature = activePreFlightValidation
    ? buildPreFlightFailureSignature(
        activePreFlightValidation.missingFields,
        currentSaveDate,
        players.length,
      )
    : null;
  const showPreFlightWarningBanner = shouldShowPreFlightWarningBanner({
    validation: activePreFlightValidation,
    isImportInProgress: isFmImportInProgress,
    dismissedSignature: dismissedPreFlightSignature,
    currentSignature: preFlightSignature,
    hasHydratedFmSave,
  });
  const hasPreFlightFailure = Boolean(
    activePreFlightValidation && !activePreFlightValidation.valid,
  );
  const showSyncStatusControl =
    (developerDiagnosticsEnabled || hasPreFlightFailure) && (hasLoadedSave || hasTimingOrNotes);
  const localDecodeLabel =
    typeof navigator !== 'undefined' && isMobileUserAgent(navigator.userAgent)
      ? 'On this phone'
      : 'On this device';
  const isOnboardingActive =
    !hasLoadedSave && turns.length === 0 && !fmDecodeStage && mobileHubView === 'chat';
  const isAutoSyncVisible = isActive && (!isCompactShell || !isMobileHomeOpen);
  const isHubOnboardingCardVisible =
    isAutoSyncVisible && mobileHubView === 'chat' && (!isCompactShell || mobileOnboardingExpanded);
  const isMobileOnboardingBannerVisible =
    isAutoSyncVisible && isOnboardingActive && isCompactShell && mobileHubView === 'chat';
  const isHubSubTabEmptyStateVisible =
    isAutoSyncVisible &&
    !hasLoadedSave &&
    !fmDecodeStage &&
    (mobileHubView === 'finances' || mobileHubView === 'league' || mobileHubView === 'journey');

  useEffect(() => {
    if (!isColdStartHydrated || isLoadingSampleClub) return;
    if (isMobileOnboardingBannerVisible) {
      trackOnboardingViewed({
        surface: 'mobile_onboarding_banner',
        viewportClass: 'mobile',
        decodeTarget,
      });
    } else if (isHubSubTabEmptyStateVisible) {
      trackOnboardingViewed({
        surface: 'non_hub_empty_state',
        viewportClass: isCompactShell ? 'mobile' : 'desktop',
      });
    }
  }, [
    decodeTarget,
    isColdStartHydrated,
    isCompactShell,
    isHubSubTabEmptyStateVisible,
    isLoadingSampleClub,
    isMobileOnboardingBannerVisible,
  ]);

  useEffect(() => {
    if (!chatError || isOnboardingActive) {
      setShowInlineExportGuide(false);
    }
  }, [chatError, isOnboardingActive]);
  const isFormatFmImportError = Boolean(
    failedFmImport && NON_FALLBACK_FM_ERROR_CODES.has(failedFmImport.errorCode),
  );
  const openChooseAnotherFile = () => {
    pendingImportRef.current = {
      entryPoint: lastImportEntryPointRef.current,
      isRetry: true,
    };
    (
      welcomeFileInputRef.current ??
      (document.getElementById('chat-multi-file-upload') as HTMLInputElement | null)
    )?.click();
  };
  const canRetryFailedDispatch = Boolean(
    lastFailedDispatch &&
    lastFailedDispatch.source === 'failed' &&
    lastFailedDispatch.clubKey === chatClubKey,
  );
  const canRetryOfflineFallback = Boolean(
    lastFailedDispatch &&
    lastFailedDispatch.source === 'offline_fallback' &&
    lastFailedDispatch.clubKey === chatClubKey,
  );
  const activeImportErrorProps: HubOnboardingImportError | null = chatError
    ? {
        message: chatError,
        technicalDetail: failedFmImport?.technicalDetail,
        retryLabel: isFormatFmImportError
          ? 'Choose another file'
          : failedFmImport
            ? 'Retry import'
            : failedNonFmImport?.canRetrySameFile && failedNonFmImport.file
              ? 'Retry import'
              : failedNonFmImport
                ? 'Choose another file'
                : canRetryFailedDispatch
                  ? 'Retry'
                  : 'Choose another file',
        onRetry: isFormatFmImportError
          ? openChooseAnotherFile
          : failedFmImport
            ? () => retryImport(failedFmImport.file)
            : failedNonFmImport?.canRetrySameFile && failedNonFmImport.file
              ? () =>
                  retryImport(failedNonFmImport.file!, {
                    exportDestination: failedNonFmImport.exportDestination,
                  })
              : failedNonFmImport
                ? openChooseAnotherFile
                : canRetryFailedDispatch
                  ? () => void handleRetryLastDispatch()
                  : openChooseAnotherFile,
        retryDisabled: isSending || Boolean(fmDecodeStage),
        secondaryAction: (() => {
          if (isFormatFmImportError) return undefined;
          const secondaryBtnCls =
            'min-h-[44px] desktop-shell:min-h-[36px] compact-shell:min-h-[44px] max-w-full inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors cursor-pointer whitespace-normal text-center disabled:opacity-50';
          const localFallbackFile =
            (failedFmImport?.fallbackModes.includes('local') ? failedFmImport.file : null) ??
            offlineServerRouteFile;
          if (localFallbackFile) {
            return (
              <button
                type="button"
                disabled={Boolean(fmDecodeStage)}
                onClick={() => {
                  handleChangeDecodeTarget('local');
                  retryImport(localFallbackFile, { forceLocal: true });
                }}
                className={secondaryBtnCls}
              >
                Decode on this device
              </button>
            );
          }
          if (failedFmImport?.fallbackModes.includes('fast_sync')) {
            const fastSyncFile = failedFmImport.file;
            return (
              <button
                type="button"
                disabled={Boolean(fmDecodeStage)}
                onClick={() => {
                  fastSyncManuallyToggledRef.current = true;
                  setFastSync(true);
                  retryImport(fastSyncFile, { fastSyncOverride: true });
                }}
                className={secondaryBtnCls}
              >
                Try Fast Sync
              </button>
            );
          }
          if (failedNonFmImport?.canRetrySameFile) {
            return (
              <button
                type="button"
                disabled={Boolean(fmDecodeStage)}
                onClick={openChooseAnotherFile}
                className={secondaryBtnCls}
              >
                Choose another file
              </button>
            );
          }
          if (
            failedNonFmImport?.showExportGuide ||
            attachedFmFiles.some(
              (item) =>
                item.isWarning ||
                (item.kind === 'FM_EXPORT' && (item.parsedExport?.parsedPlayers.length ?? 0) === 0),
            )
          ) {
            return (
              <button
                type="button"
                aria-expanded={!isOnboardingActive ? showInlineExportGuide : undefined}
                aria-controls={
                  !isOnboardingActive && showInlineExportGuide
                    ? 'inline-squad-view-export-guide'
                    : undefined
                }
                onClick={() => {
                  setMobileOnboardingExpanded(true);
                  const guideEl = document.getElementById(
                    'squad-view-export-guide',
                  ) as HTMLDetailsElement | null;
                  if (guideEl) {
                    guideEl.open = true;
                    guideEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  } else {
                    setShowInlineExportGuide((prev) => !prev);
                  }
                }}
                className={secondaryBtnCls}
              >
                View export guide
              </button>
            );
          }
          return undefined;
        })(),
        onDismiss: () => {
          setChatError(null);
          setShowInlineExportGuide(false);
          setLastFailedDispatch(null);
          setOfflineServerRouteFile(null);
          setFailedFmImport(null);
          setFailedNonFmImport(null);
        },
      }
    : null;

  const desktopHubHeader = (
    <WorkspaceHeaderRow
      leading={
        <SectionHeading
          level={ownsPrimaryHeading && !isCompactShell ? 1 : 2}
          scale="page"
          className="text-slate-900 dark:text-white truncate"
        >
          Club Hub
        </SectionHeading>
      }
      trailing={
        <MobileSubTabBar
          idPrefix="hub"
          ariaLabel="Hub sections"
          layout="wrap"
          className="desktop-shell:shrink-0"
          activeId={activeHubPanel}
          onChange={(nextPanel) => {
            if (nextPanel === 'journey' && hasUnreadJourneyDiff) {
              captureEvent('journey_diff_cta_clicked', { source: 'hub_tab' });
            }
            setMobileHubView(HUB_PANEL_TO_VIEW[nextPanel]);
          }}
          items={visibleHubPanels.map((panelId) => ({
            id: panelId,
            label: HUB_PANEL_LABELS[panelId],
            ...(panelId === 'journey' && hasUnreadJourneyDiff
              ? { badge: true, badgeLabel: 'new save diff available' }
              : {}),
          }))}
        />
      }
    />
  );

  return (
    <WorkspaceViewShell
      header={desktopHubHeader}
      headerClassName="hidden desktop-shell:block"
      bareContent
    >
      <div
        data-surface="elevated"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingFile(true);
        }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={handleDropFiles}
        className={`rounded-2xl border surface-elevated overflow-hidden transition-colors ${
          mobileHubView === 'chat'
            ? 'flex flex-col h-[calc(100dvh-var(--app-header-offset,6.75rem)-1.75rem-max(var(--bottom-dock-offset,0px),env(safe-area-inset-bottom,0px)))] min-h-[200px] short-viewport:min-h-[160px] desktop-shell:h-auto desktop-shell:min-h-0 desktop-shell:block'
            : ''
        } ${isDraggingFile ? 'border-emerald-500 ring-2 ring-emerald-500/30' : ''}`}
      >
        {/* FIRST-ENTRY HERO (compact collapsible banner on < md so composer stays above the fold; full card on md+) */}
        {isOnboardingActive ? (
          <>
            {mobileHubView === 'chat' && !isColdStartHydrated && (
              <div
                role="status"
                aria-live="polite"
                aria-label={isLoadingSampleClub ? 'Loading Sample Club' : 'Loading workspace'}
                className="desktop-shell:hidden shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-3 space-y-2 animate-pulse motion-reduce:animate-none"
              >
                <span className="sr-only">
                  {isLoadingSampleClub ? 'Loading Sample Club…' : 'Loading workspace…'}
                </span>
                <div className="h-5 w-44 rounded-md bg-slate-200 dark:bg-slate-800" />
                <div className="h-11 w-full rounded-xl bg-slate-200 dark:bg-slate-800" />
              </div>
            )}
            {mobileHubView === 'chat' && isColdStartHydrated && (
              <div
                data-mobile-onboarding-banner="true"
                className="desktop-shell:hidden shrink-0 border-b border-slate-200 dark:border-slate-800 bg-linear-to-r from-slate-950 via-slate-900 to-emerald-950/70 px-3 py-3 flex flex-col gap-2"
              >
                <div className="min-w-0 space-y-1">
                  <SectionHeading
                    level={ownsPrimaryHeading && isCompactShell ? 1 : 2}
                    scale="page"
                    className="text-white"
                  >
                    Import .fm save or view
                  </SectionHeading>
                  <p className="text-xs text-slate-300 leading-snug">
                    .fm saves or exported squad views (.html, .rtf, .csv)
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <PrimaryButton
                    size="sm"
                    onClick={handleWelcomeImportClick}
                    className="flex-1 whitespace-nowrap"
                  >
                    <Upload aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                    <span>Import .fm / View</span>
                  </PrimaryButton>
                  {onTrySampleClub && (
                    <button
                      type="button"
                      onClick={onTrySampleClub}
                      disabled={isLoadingSampleClub}
                      aria-busy={isLoadingSampleClub || undefined}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-xl transition cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                    >
                      <Sparkles
                        aria-hidden="true"
                        className="w-3.5 h-3.5 shrink-0 text-emerald-400"
                      />
                      <span>{isLoadingSampleClub ? 'Loading…' : 'Try Sample Club'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMobileOnboardingExpanded((prev) => !prev)}
                    aria-expanded={mobileOnboardingExpanded}
                    aria-controls="mobile-onboarding-details"
                    aria-label={
                      mobileOnboardingExpanded ? 'Hide save import guide' : 'Show save import guide'
                    }
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-xl transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    <span>{mobileOnboardingExpanded ? 'Hide' : 'Guide'}</span>
                    {mobileOnboardingExpanded ? (
                      <ChevronUp aria-hidden="true" className="w-4 h-4 shrink-0" />
                    ) : (
                      <ChevronDown aria-hidden="true" className="w-4 h-4 shrink-0" />
                    )}
                  </button>
                </div>
                {isCompactShell && !mobileOnboardingExpanded && activeImportErrorProps && (
                  <InlineAiErrorBanner {...activeImportErrorProps} />
                )}
              </div>
            )}
            <div
              id="mobile-onboarding-details"
              className={
                mobileOnboardingExpanded
                  ? 'block shrink-0 max-h-[55dvh] overflow-y-auto border-b border-slate-200 dark:border-slate-800 desktop-shell:max-h-none desktop-shell:overflow-visible desktop-shell:border-b-0'
                  : 'hidden desktop-shell:block'
              }
            >
              <HubOnboardingCard
                mobileHubView={mobileHubView}
                welcomeFileInputRef={welcomeFileInputRef}
                onWelcomeImportClick={handleWelcomeImportClick}
                onFilesSelected={(e) => handleFilesSelected(e, 'onboarding')}
                decodeTarget={decodeTarget}
                onChangeDecodeTarget={handleChangeDecodeTarget}
                localDecodeLabel={localDecodeLabel}
                isDeviceOnline={isDeviceOnline}
                serverDecodeAvailable={serverDecodeAvailable}
                fastSync={fastSync}
                onTrySampleClub={onTrySampleClub}
                isLoadingSampleClub={isLoadingSampleClub}
                headingLevel={2}
                isVisible={isHubOnboardingCardVisible}
                isColdStartHydrated={isColdStartHydrated}
                onboardingSurface={
                  isCompactShell ? 'mobile_onboarding_guide' : 'hub_onboarding_card'
                }
                viewportClass={isCompactShell ? 'mobile' : 'desktop'}
                importError={
                  !isCompactShell || mobileOnboardingExpanded ? activeImportErrorProps : null
                }
                onToggleFastSync={(checked) => {
                  fastSyncManuallyToggledRef.current = true;
                  setFastSync(checked);
                }}
              />
            </div>
          </>
        ) : mobileHubView === 'chat' ? (
          /* COMPACT HEADER ONCE SAVE IS LOADED OR CHAT IS ACTIVE (R135: single MobileSectionBanner on mobile, full header on md+) */
          <>
            <div className="desktop-shell:hidden shrink-0 border-b surface-recessed p-2 space-y-1.5">
              <MobileSectionBanner
                title="AI Analyst"
                headingLevel={ownsPrimaryHeading && isCompactShell ? 1 : 2}
                onBack={() => (onOpenHome ? onOpenHome() : setMobileHubView('chat'))}
                flush
                rightSlot={
                  <>
                    <LazyBoundary
                      scopeLabel="Analyst Level"
                      fallback={
                        <InlineControlSkeleton
                          label="Analyst level picker"
                          widthClass="w-24"
                          heightClass="h-9"
                        />
                      }
                    >
                      <AnalystLevelPicker
                        value={reasoningMode}
                        onChange={(next) => setReasoningMode(next)}
                      />
                    </LazyBoundary>
                    {(showSyncStatusControl || turns.length > 0) && (
                      <button
                        type="button"
                        aria-label="Chat tools and sync status"
                        aria-expanded={showMobileHeaderActions || clearChatArmed}
                        onClick={() => setShowMobileHeaderActions((prev) => !prev)}
                        className="relative min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 cursor-pointer transition"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                        {activePreFlightValidation && !activePreFlightValidation.valid && (
                          <span
                            aria-hidden="true"
                            className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-500"
                          />
                        )}
                      </button>
                    )}
                  </>
                }
              />
            </div>

            <div
              className={`${
                showMobileHeaderActions || clearChatArmed ? 'flex' : 'hidden desktop-shell:flex'
              } px-3 py-2 desktop-shell:px-4 desktop-shell:py-3 border-b surface-recessed flex-wrap items-center justify-between gap-2`}
            >
              <div className="hidden desktop-shell:flex items-center gap-2 min-w-0 flex-1">
                <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <SectionHeading
                    level={2}
                    scale="section"
                    className="text-slate-900 dark:text-white truncate"
                  >
                    AI Tactical Analyst
                  </SectionHeading>
                  <div className="type-meta text-slate-500 dark:text-slate-400 truncate">
                    {players.length > 0
                      ? `${clubName && clubName !== '--' ? clubName : 'Club'} · ${describeSquadPool(countSquadPool(players))} · ${matches.length} matches`
                      : 'Ask any FM27 tactical question'}
                  </div>
                </div>
              </div>

              <div className="hidden desktop-shell:flex items-center gap-1.5 shrink-0">
                <LazyBoundary
                  scopeLabel="Analyst Level"
                  fallback={
                    <InlineControlSkeleton
                      label="Analyst level picker"
                      widthClass="w-36"
                      heightClass="h-8"
                    />
                  }
                >
                  <AnalystLevelPicker
                    value={reasoningMode}
                    onChange={(next) => setReasoningMode(next)}
                  />
                </LazyBoundary>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 w-full desktop-shell:w-auto">
                {showSyncStatusControl && (
                  <DisclosureButton
                    expanded={showSyncDetails}
                    controlsId={syncStatusPanelId}
                    onClick={() => setShowSyncDetails((v) => !v)}
                    className={`min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 px-3 md:px-2 py-1 type-meta font-medium rounded-lg border cursor-pointer transition whitespace-nowrap ${
                      activePreFlightValidation && !activePreFlightValidation.valid
                        ? 'text-amber-700 dark:text-amber-300 hover:text-amber-900 dark:hover:text-amber-200 bg-amber-500/15 border-amber-500/40'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-slate-100 bg-slate-100 dark:bg-slate-900 border-slate-300 dark:border-slate-800'
                    }`}
                  >
                    {activePreFlightValidation && !activePreFlightValidation.valid ? (
                      <AlertTriangle className="w-3 h-3 text-amber-500 dark:text-amber-400 shrink-0" />
                    ) : activePreFlightValidation?.valid ? (
                      <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <Clock className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    )}
                    <span>
                      {activePreFlightValidation && !activePreFlightValidation.valid
                        ? `Sync Status · ${activePreFlightValidation.missingFields.length} Missing`
                        : activePreFlightValidation?.valid
                          ? `Sync Status · OK${cleanedNotes.length > 0 ? ` (${cleanedNotes.length})` : ''}`
                          : `Sync Status${cleanedNotes.length > 0 ? ` (${cleanedNotes.length})` : ''}`}
                    </span>
                    {showSyncDetails ? (
                      <ChevronUp className="w-3 h-3 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3 h-3 shrink-0" />
                    )}
                  </DisclosureButton>
                )}

                {activePreFlightValidation?.fields.boardPromises?.informational &&
                  !activePreFlightValidation.fields.boardPromises.present && (
                    <span
                      title={activePreFlightValidation.fields.boardPromises.detail}
                      className="hidden md:inline-flex items-center gap-1 px-2 py-1 type-meta font-medium text-slate-500 dark:text-slate-400"
                    >
                      <Clock className="w-3 h-3 text-slate-400 dark:text-slate-400 shrink-0" />
                      Board Promises · None active
                    </span>
                  )}

                {turns.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleCopyFullChat}
                      title="Copy the entire Analyst conversation to your clipboard"
                      className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center gap-1 px-3 md:px-2 py-1 type-meta font-medium text-emerald-800 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-white bg-emerald-500/10 dark:bg-slate-900 border border-emerald-500/35 rounded-lg cursor-pointer transition whitespace-nowrap"
                    >
                      {copiedId === 'full-chat' ? (
                        <>
                          <Check className="w-3 h-3 shrink-0" />
                          Copied Chat
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3 shrink-0" />
                          Copy Chat
                        </>
                      )}
                    </button>
                    {clearChatArmed ? (
                      <>
                        <button
                          ref={clearChatConfirm.confirmRef}
                          type="button"
                          onClick={handleConfirmClearChat}
                          className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 md:px-2 py-1 type-meta font-bold border rounded-lg cursor-pointer whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 ${STATUS_TONE_CLASSES.critical.interactiveBadge}`}
                        >
                          Confirm Clear
                        </button>
                        <button
                          type="button"
                          onClick={disarmClearChat}
                          className="min-h-[44px] desktop-shell:min-h-[32px] px-3 md:px-2 py-1 type-meta font-medium text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        ref={clearChatConfirm.triggerRef}
                        type="button"
                        onClick={armClearChat}
                        className="min-h-[44px] desktop-shell:min-h-[32px] px-3 md:px-2 py-1 type-meta font-medium text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                      >
                        Clear Chat
                      </button>
                    )}
                  </>
                )}
                <div {...clearChatConfirm.statusRegionProps} className="sr-only">
                  {clearChatConfirm.statusMessage}
                </div>
              </div>
            </div>
          </>
        ) : null}

        {/* PRE-FLIGHT SYNC STATUS WARNING BANNER */}
        {mobileHubView === 'chat' && showPreFlightWarningBanner && activePreFlightValidation && (
          <div
            role="alert"
            className="px-4 py-3 border-b border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-950/35 text-xs space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <div className="font-bold text-amber-950 dark:text-amber-200 leading-snug">
                    Sync Status Warning · {activePreFlightValidation.warningTitle}
                  </div>
                  <p className="type-body text-amber-900 dark:text-amber-100/90 leading-relaxed">
                    {activePreFlightValidation.warningMessage}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <ActionButton
                  type="button"
                  variant="warning"
                  size="sm"
                  onClick={() =>
                    openImportPicker(
                      'quick_sync',
                      document.getElementById('chat-multi-file-upload') as HTMLInputElement | null,
                    )
                  }
                  className="desktop-shell:min-h-[32px] gap-1 py-1 whitespace-nowrap"
                >
                  <Upload className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>Re-import .fm Save</span>
                </ActionButton>
                <button
                  type="button"
                  aria-label="Dismiss sync status warning"
                  onClick={() => setDismissedPreFlightSignature(preFlightSignature)}
                  className="min-w-[44px] min-h-[44px] desktop-shell:min-w-[32px] desktop-shell:min-h-[32px] inline-flex items-center justify-center p-1 text-amber-800 hover:text-amber-950 dark:text-amber-300/80 dark:hover:text-amber-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {Object.values(activePreFlightValidation.fields).map((field) => (
                <div
                  key={field.key}
                  title={field.detail}
                  className={`px-2 py-1 rounded-lg border type-meta flex items-center gap-1.5 min-w-0 ${
                    field.informational
                      ? 'bg-white/80 dark:bg-slate-900/70 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      : field.present
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                        : 'bg-amber-100/80 dark:bg-amber-950/60 border-amber-400 dark:border-amber-500/45 text-amber-900 dark:text-amber-200 font-semibold'
                  }`}
                >
                  {field.informational ? (
                    <Clock className="w-3 h-3 text-slate-500 dark:text-slate-400 shrink-0" />
                  ) : field.present ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <AlertCircle className="w-3 h-3 text-amber-700 dark:text-amber-400 shrink-0" />
                  )}
                  <span className="truncate">
                    {field.informational && !field.present
                      ? `${field.label} · None active`
                      : field.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* COLLAPSIBLE SYNC STATUS, PRE-FLIGHT CHECKLIST & READER NOTES */}
        {mobileHubView === 'chat' && showSyncDetails && showSyncStatusControl && (
          <div
            id={syncStatusPanelId}
            className="px-4 py-3 border-b surface-recessed space-y-3 type-meta"
          >
            {activePreFlightValidation && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`font-mono font-semibold ${
                      activePreFlightValidation.valid
                        ? STATUS_TONE_CLASSES.positive.text
                        : STATUS_TONE_CLASSES.warning.text
                    }`}
                  >
                    Save Data Check:{' '}
                    {(() => {
                      const coreFieldCount = Object.values(activePreFlightValidation.fields).filter(
                        (f) => !f.informational,
                      ).length;
                      return activePreFlightValidation.valid
                        ? `All ${coreFieldCount} core club details loaded`
                        : `Some club details could not be read (${activePreFlightValidation.missingFields.length}/${coreFieldCount} missing)`;
                    })()}
                  </span>
                  {activePreFlightValidation.needsReimport && (
                    <ActionButton
                      type="button"
                      variant="warning"
                      size="sm"
                      onClick={() =>
                        openImportPicker(
                          'quick_sync',
                          document.getElementById(
                            'chat-multi-file-upload',
                          ) as HTMLInputElement | null,
                        )
                      }
                      className="desktop-shell:min-h-[32px] gap-1 py-1 whitespace-nowrap"
                    >
                      <Upload className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>Re-import .fm Save</span>
                    </ActionButton>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {Object.values(activePreFlightValidation.fields).map((field) => (
                    <div
                      key={field.key}
                      title={field.detail}
                      className={`px-3 py-1.5 rounded-lg border flex items-center justify-between gap-2 ${
                        field.informational
                          ? 'bg-white dark:bg-slate-900/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                          : field.present
                            ? 'bg-white dark:bg-slate-900/95 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                            : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 font-medium shrink-0">
                        {field.informational ? (
                          <Clock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                        ) : field.present ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        )}
                        {field.label}
                      </span>
                      <span className="font-mono type-meta text-slate-600 dark:text-slate-400 truncate">
                        {field.detail}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {Object.keys(lastStepTimingsMs).length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  Timings:
                </span>
                {Object.entries(lastStepTimingsMs).map(([key, ms]) => (
                  <span
                    key={key}
                    className="font-mono text-slate-600 dark:text-slate-400 tabular-nums"
                  >
                    {formatStepTimingLabel(key)}{' '}
                    {ms === 0 && key !== 'totalDecodeMs' ? '0ms' : `${(ms / 1000).toFixed(1)}s`}
                  </span>
                ))}
              </div>
            )}
            {cleanedNotes.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-amber-800 dark:text-amber-200/90">
                {cleanedNotes.slice(0, 6).map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* SHARED UPLOAD / DECODE PROGRESS CARD (visible across both mobile Hub views) */}
        {fmDecodeStage && (
          <div className="px-4 sm:px-5 pt-4">
            <LazyBoundary
              scopeLabel="Save Upload Progress"
              fallback={<UploadProgressSkeleton label={fmDecodeStage.label} />}
            >
              <FmUploadProgressCard
                stage={fmDecodeStage}
                clubCoreReady={clubCoreReadyDuringDecode}
                wakeLockActive={wakeLockActive}
                onPause={() => uploadControlRef.current?.pause('manual')}
                onResume={() => uploadControlRef.current?.resume()}
                onDecodeOnPhone={() => uploadControlRef.current?.requestLocalFallback()}
                onCancel={() => {
                  uploadControlRef.current = null;
                  cancelDecodeRef.current?.();
                  setFmDecodeStage(null);
                  setClubCoreReadyDuringDecode(false);
                  onRollbackInterimSave?.('cancel');
                  onBackgroundSyncStatusChange?.(null);
                }}
              />
            </LazyBoundary>
          </div>
        )}

        {cacheHitNotice && (
          <div className="px-4 sm:px-5 pt-3">
            <StatusBanner
              severity="success"
              className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200"
              bodyClassName="flex items-center gap-2 min-w-0 flex-1"
              actionsClassName="flex items-center gap-1.5 shrink-0"
              icon={
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
              }
              message={
                <p className="min-w-0 flex-1 break-words leading-relaxed">{cacheHitNotice}</p>
              }
              actions={
                <>
                  {cacheHitFile && !fmDecodeStage && (
                    <button
                      type="button"
                      onClick={() => {
                        const fileToRefresh = cacheHitFile;
                        setCacheHitNotice(null);
                        setCacheHitFile(null);
                        retryImport(fileToRefresh, { forceRefresh: true });
                      }}
                      className="inline-flex min-h-[44px] desktop-shell:min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-600/30 bg-emerald-600/15 px-3 py-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-100 hover:bg-emerald-600/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition-colors"
                    >
                      <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Re-decode fresh</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setCacheHitNotice(null);
                      setCacheHitFile(null);
                    }}
                    className="inline-flex min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] items-center justify-center rounded-md text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    aria-label="Dismiss cache notice"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </>
              }
            />
          </div>
        )}

        {/* SHARED IMPORT / AI ERROR BANNER & EXPORT GUIDE (visible across all Hub sub-tabs; never duplicated during onboarding) */}
        {!isOnboardingActive && activeImportErrorProps && (
          <div className="px-4 sm:px-5 pt-3 space-y-2">
            {chatError && (
              <InlineAiErrorBanner
                {...activeImportErrorProps}
                message={activeImportErrorProps.message}
              />
            )}
            {showInlineExportGuide && (
              <div
                id="inline-squad-view-export-guide"
                className="text-left rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <SectionHeading
                    level={2}
                    scale="section"
                    className="text-slate-900 dark:text-slate-100"
                  >
                    How to export a squad view
                  </SectionHeading>
                  <button
                    type="button"
                    onClick={() => setShowInlineExportGuide(false)}
                    aria-label="Hide export guide"
                    className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg px-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    Hide
                  </button>
                </div>
                <div className="space-y-3 type-body text-slate-600 dark:text-slate-400">
                  <ol className="list-decimal pl-4 space-y-1.5">
                    {SQUAD_VIEW_EXPORT_STEPS.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                  <p>{SQUAD_VIEW_EXPORT_TIP}</p>
                  <div className="pt-1">
                    <a
                      href={STARTER_CSV_TEMPLATE_HREF}
                      download={STARTER_CSV_TEMPLATE_FILENAME}
                      className="inline-flex min-h-[44px] desktop-shell:min-h-[36px] items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-400 dark:hover:border-slate-500 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Download
                        className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                        aria-hidden="true"
                      />
                      <span>Download Starter CSV Template</span>
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* CLEAN MOBILE SECTION BANNER FOR LEAGUE, FINANCES, SEASON JOURNEY & SAVE DIAGNOSTICS (R135) */}
        {mobileHubView !== 'chat' && (
          <div className="desktop-shell:hidden p-2 border-b surface-recessed">
            <MobileSectionBanner
              title={
                mobileHubView === 'league'
                  ? 'League Report'
                  : mobileHubView === 'finances'
                    ? 'Club Finances'
                    : mobileHubView === 'journey'
                      ? 'Season Journey'
                      : CANONICAL_LABELS.diagnostics
              }
              onBack={() => (onOpenHome ? onOpenHome() : setMobileHubView('chat'))}
              flush
            />
          </div>
        )}

        {/* MAIN CHAT BODY + COMPOSER + NEXT-MATCH BRIEFING (Analyst sub-tab) */}
        <div
          {...getTabPanelProps('hub', 'analyst')}
          className={
            mobileHubView === 'chat' ? 'flex-1 min-h-0 flex flex-col desktop-shell:block' : 'hidden'
          }
        >
          <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 space-y-3 sm:space-y-4 desktop-shell:overflow-visible">
            {/* Dismissible Post-Import Quick-Start Strip */}
            {shouldShowFirstTasksStrip({
              hasLoadedSave,
              dismissedFirstTasks,
              hasNavigate: Boolean(onNavigate),
            }) && (
              <div className="rounded-xl border surface-recessed p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <SectionHeading
                    level={isCompactShell ? 2 : 3}
                    scale="card"
                    className="text-slate-700 dark:text-slate-200"
                  >
                    Start with your squad
                  </SectionHeading>
                  <IconButton
                    aria-label="Dismiss quick-start tasks"
                    onClick={() => {
                      persistFirstTasksDismissed(sessionStorage);
                      setDismissedFirstTasks(true);
                    }}
                    className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-[24px] rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </IconButton>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {FIRST_TASKS.map((task) => (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => onNavigate?.(task.tab)}
                      className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-3 py-2 text-left transition cursor-pointer hover:border-emerald-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-slate-900 dark:text-slate-100">
                          {task.label}
                        </span>
                        <span className="block type-meta leading-snug text-slate-600 dark:text-slate-400">
                          {task.hint}
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-300" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {/* Welcoming Empty-State Intro before a save or conversation starts */}
            {!hasLoadedSave && turns.length === 0 && !isSending && (
              <div className="rounded-xl border surface-recessed p-3 sm:p-4 space-y-1.5">
                <div className="flex items-center gap-2">
                  <Sparkles
                    className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  <SectionHeading
                    level={isCompactShell ? 2 : 3}
                    scale="card"
                    className="text-slate-900 dark:text-slate-100"
                  >
                    Ask your FM27 Tactical Analyst
                  </SectionHeading>
                </div>
                <p className="type-body text-slate-600 dark:text-slate-300 leading-relaxed">
                  No save loaded yet — pick a quick prompt below for dual-phase tactics, set-piece
                  routines, or matchday substitution plans, or attach a .fm save or squad view
                  anytime for club-specific advice.
                </p>
              </div>
            )}
            {/* Quick-Prompt Chips (wrapped cleanly without horizontal scrollbar; hidden on mobile once chat starts) */}
            <div
              className={`${
                turns.length > 0 ? 'hidden desktop-shell:flex' : 'flex'
              } flex-wrap items-center gap-2`}
            >
              {[
                {
                  label: players.length > 0 ? 'Next Match Plan' : 'Dual-Phase 4-3-3',
                  prompt:
                    players.length > 0
                      ? `Give me our Pre-Match Tactical Gameplan for ${clubName || 'our club'} (${nextFixture !== '--' ? nextFixture : 'next fixture'}), including our Starting XI, Tracking Winger OOP roles, and 62m/75m substitution windows.`
                      : `Explain how ${activePlaybookName} Dual-Phase 4-3-3 and 62m/75m substitution script work.`,
                },
                {
                  label: players.length > 0 ? 'Squad & Wage Audit' : 'Countering 3-5-2',
                  prompt:
                    players.length > 0
                      ? `Audit our squad at ${clubName || 'our club'}: wage budget compliance, top earners vs minutes played, youth prospects to promote, and mentoring groups.`
                      : 'How do we counter a 3-5-2 wing-back system or a high-pressing 4-2-3-1 in FM27?',
                },
                {
                  label: players.length > 0 ? 'Set-Piece Leaders' : 'Corner Routines',
                  prompt:
                    players.length > 0
                      ? `Who should be our top corner aerial threats, left/right corner takers, and fast recovery defenders?`
                      : 'How should I set up Attacking and Defending Corners in FM27?',
                },
                {
                  label: '62m / 75m Subs Script',
                  prompt:
                    players.length > 0
                      ? `Walk me through our 62m and 75m touchline script for ${nextFixture !== '--' ? nextFixture : 'our next match'}: chasing 0-1 vs protecting 1-0.`
                      : 'What is the exact 62m / 75m touchline script when chasing vs protecting a lead in FM27?',
                },
              ].map((qp) => (
                <button
                  key={qp.label}
                  type="button"
                  disabled={isSending}
                  onClick={() => handleSendToAnalyst(undefined, qp.prompt)}
                  className="min-h-[44px] desktop-shell:min-h-[36px] shrink-0 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800/70 hover:bg-emerald-500/15 hover:text-emerald-700 dark:hover:text-emerald-300 border border-slate-200 dark:border-slate-700 rounded-lg transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {qp.label}
                </button>
              ))}
            </div>

            {(turns.length > 0 || isSending) && (
              <LazyBoundary
                scopeLabel="Analyst Chat Feed"
                fallback={
                  <WorkspaceCardSkeleton
                    label="Analyst conversation"
                    heightClass="min-h-[220px]"
                    rows={3}
                  />
                }
              >
                <AnalystChatFeed
                  turns={turns}
                  isSending={isSending}
                  copiedId={copiedId}
                  displayManagerLabel={displayManagerLabel}
                  expectedCurrencySymbol={
                    hasLoadedSave
                      ? resolveCurrencySymbol(
                          balance,
                          wageSpend,
                          hydratedFmSave?.balanceLabel,
                          hydratedFmSave?.wageComplianceLabel,
                        )
                      : undefined
                  }
                  feedEndRef={feedEndRef}
                  onCopyTurn={handleCopyTurn}
                  onAsk={handleAskFromFeed}
                  onCancel={handleCancelAnalyst}
                />
              </LazyBoundary>
            )}

            {chatFallbackNotice && (
              <StatusBanner
                severity="status"
                className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 sm:gap-3 rounded-xl border border-amber-500/35 bg-amber-50 dark:bg-amber-950/35 p-3 text-xs text-amber-900 dark:text-amber-200"
                bodyClassName="flex items-start gap-2 min-w-0 flex-1"
                actionsClassName="flex flex-wrap sm:flex-nowrap min-w-0 max-w-full w-full sm:w-auto sm:shrink-0 items-center justify-end gap-2 ml-auto self-end sm:self-center"
                icon={
                  <Zap
                    className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                }
                message={
                  <p className="min-w-0 flex-1 break-words font-medium leading-snug">
                    {chatFallbackNotice}
                  </p>
                }
                actions={
                  <>
                    {canRetryOfflineFallback && (
                      <ActionButton
                        variant="warning"
                        size="sm"
                        disabled={isSending}
                        onClick={() => void handleRetryLastDispatch()}
                        className="compact-shell:min-h-[44px] max-w-full whitespace-normal text-center shadow-sm"
                      >
                        <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Retry Live AI</span>
                      </ActionButton>
                    )}
                    <button
                      type="button"
                      aria-label="Dismiss fallback notice"
                      onClick={() => {
                        setChatFallbackNotice(null);
                        setLastFailedDispatch(null);
                      }}
                      className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-[36px] compact-shell:min-h-[44px] compact-shell:min-w-[44px] inline-flex items-center justify-center rounded-lg text-amber-800 dark:text-amber-300 hover:bg-amber-500/15 dark:hover:bg-amber-900/50 hover:text-amber-950 dark:hover:text-amber-100 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </>
                }
              />
            )}

            {(attachedFmFiles.length > 0 || uploadedImages.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {attachedFmFiles.map((fmFile) => {
                  const isWarningChip =
                    Boolean(fmFile.isWarning) ||
                    (fmFile.kind === 'FM_EXPORT' &&
                      (fmFile.parsedExport?.parsedPlayers.length ?? 0) === 0);
                  return (
                    <div
                      key={fmFile.id}
                      data-attachment-tone={isWarningChip ? 'warning' : 'positive'}
                      className={`inline-flex items-center gap-1 pl-3 pr-1 py-0.5 text-xs font-mono border rounded-md ${
                        isWarningChip
                          ? STATUS_TONE_CLASSES.warning.badge
                          : STATUS_TONE_CLASSES.positive.badge
                      }`}
                    >
                      {isWarningChip && (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>{fmFile.badgeLabel}</span>
                      <IconButton
                        aria-label={`Remove ${fmFile.name}`}
                        onClick={() => handleRemoveFmFile(fmFile.id)}
                        className={`-my-0.5 -mr-0.5 rounded-md transition-colors ${
                          isWarningChip
                            ? 'hover:text-amber-950 dark:hover:text-white hover:bg-amber-500/20'
                            : 'hover:text-emerald-950 dark:hover:text-white hover:bg-emerald-500/20'
                        }`}
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </IconButton>
                    </div>
                  );
                })}
                {uploadedImages.map((img, index) => (
                  <div
                    key={index}
                    className={`inline-flex items-center gap-1 pl-3 pr-1 py-0.5 text-xs font-mono border rounded-md ${STATUS_TONE_CLASSES.positive.badge}`}
                  >
                    <span>{img.name}</span>
                    <IconButton
                      aria-label={`Remove ${img.name}`}
                      onClick={() => handleRemoveImage(index)}
                      className="-my-0.5 -mr-0.5 rounded-md hover:text-emerald-950 dark:hover:text-white hover:bg-emerald-500/20 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </IconButton>
                  </div>
                ))}
              </div>
            )}

            {/* SINCE-LAST-SAVE MANAGER ACTION RADAR CARD (R801) — hidden on mobile during active chat */}
            {hasLoadedSave && (
              <div
                className={
                  turns.length === 0
                    ? 'block pt-1 desktop-shell:pt-0'
                    : 'hidden desktop-shell:block desktop-shell:pt-0'
                }
              >
                <LazyBoundary
                  scopeLabel="Manager Action Radar"
                  fallback={
                    <WorkspaceCardSkeleton
                      label="Manager action radar"
                      heightClass="min-h-[160px]"
                      rows={3}
                    />
                  }
                >
                  <ManagerActionRadarCard
                    clubName={clubName}
                    hydrated={hydratedFmSave ?? null}
                    players={players}
                    staff={staff}
                    saveDate={currentSaveDate}
                    latestJourneyReport={latestJourneyReport}
                    currencySymbol={resolveCurrencySymbol(
                      balance,
                      hydratedFmSave?.balanceLabel,
                      hydratedFmSave?.wageComplianceLabel,
                    )}
                    onNavigate={
                      onNavigate
                        ? (target: NavigationDescriptor) => {
                            if (target.tab === 'sync' && target.panel) {
                              onPanelChange?.(target.panel);
                            }
                            onNavigate(target);
                          }
                        : undefined
                    }
                    onAskAnalyst={handleAskAnalystFromBriefing}
                  />
                </LazyBoundary>
              </div>
            )}

            {/* NEXT-MATCH OPPONENT BRIEFING CARD (R75) — hidden on mobile during active chat */}
            {Boolean(decodedSavePayload?.upcomingFixtures?.[0]?.opponent?.trim()) && (
              <div
                className={
                  turns.length === 0
                    ? 'block pt-1 desktop-shell:pt-0'
                    : 'hidden desktop-shell:block desktop-shell:pt-0'
                }
              >
                <LazyBoundary
                  scopeLabel="Next Match Briefing"
                  fallback={
                    <WorkspaceCardSkeleton
                      label="Next match briefing"
                      heightClass="min-h-[160px]"
                      rows={2}
                    />
                  }
                >
                  <NextMatchBriefingCard
                    decodedPayload={decodedSavePayload}
                    onAskAnalyst={handleAskAnalystFromBriefing}
                  />
                </LazyBoundary>
              </div>
            )}
          </div>

          {/* Docked Composer Bar (stays above the fold on mobile 100dvh flex shell) */}
          <div className="shrink-0 px-2 pb-2 pt-1.5 sm:px-5 sm:pb-5 sm:pt-0 border-t border-slate-200/80 dark:border-slate-800/80 desktop-shell:border-t-0">
            <AnalystComposer
              composerRef={composerRef}
              onSubmit={handleComposerSubmit}
              isSending={isSending}
              isDecoding={Boolean(fmDecodeStage)}
              hasLoadedSave={hasLoadedSave}
              decodeTarget={decodeTarget}
              onDecodeTargetChange={handleChangeDecodeTarget}
              fastSync={fastSync}
              onFastSyncToggle={handleFastSyncToggle}
              onFilesSelected={handleFilesSelected}
              onPasteButtonClick={handlePasteButtonClick}
              onTextareaPaste={handleTextareaPaste}
              syncStatusLabel={composerSyncStatus.label}
              syncStatusWarning={composerSyncStatus.warning}
              fullSyncRecoveryNonce={fullSyncRecoveryNonce}
              fullSyncHighlighted={composerSyncStatus.highlighted}
            />
          </div>
        </div>

        {/* LEAGUE REPORT PANEL (League sub-tab) */}
        {mobileHubView === 'league' && (
          <div {...getTabPanelProps('hub', 'league')} className="p-4 sm:p-5 space-y-4">
            <LazyBoundary
              scopeLabel="League Report"
              fallback={
                <WorkspaceCardSkeleton label="League report" heightClass="min-h-[320px]" rows={5} />
              }
            >
              <LeagueReportPanel
                key={snapshotResetNonce}
                clubName={decodedSavePayload?.meta?.clubName || clubName || 'Your Club'}
                clubUid={decodedSavePayload?.clubUid ?? null}
                players={players}
                leagueStanding={decodedSavePayload?.leagueStanding ?? null}
                divisionBenchmarks={hydratedFmSave?.divisionBenchmarks ?? null}
                crossLeagueValueIndex={
                  hydratedFmSave?.crossLeagueValueIndex ??
                  decodedSavePayload?.crossLeagueValueIndex ??
                  null
                }
                upcomingFixtures={decodedSavePayload?.upcomingFixtures ?? null}
                competitionRules={hydratedFmSave?.competitionRules ?? null}
                startingXiIds={customSlots
                  .map((slot) => slot.playerId)
                  .filter((id): id is string => Boolean(id))}
                agreedDeals={hydratedFmSave?.agreedDeals ?? decodedSavePayload?.agreedDeals ?? null}
                wagePayrollWeekly={decodedSavePayload?.finances?.wagePayrollWeekly ?? null}
                wageBudgetWeekly={decodedSavePayload?.finances?.wageBudgetWeekly ?? null}
                saveDate={hydratedFmSave?.saveDateLabel ?? null}
                relegatedClubsCount={leagueRelegatedClubsCount}
                onOpenRelegatedRaids={
                  onOpenRelegatedRaids ?? (onNavigate ? () => onNavigate('recruitment') : undefined)
                }
                onAskAnalyst={(prompt) => {
                  setMobileHubView('chat');
                  void handleSendToAnalyst(undefined, prompt, 'league_report');
                }}
                onRequestImport={() => handleHubEmptyStateImportClick('league_empty_state')}
                onRequestFullSync={onRequestFullSync}
                onTrySampleClub={hasLoadedSave ? undefined : onTrySampleClub}
                isLoadingSampleClub={isLoadingSampleClub}
                trackedTargets={trackedTargets}
                shortlistOverlayTargets={shortlistOverlayTargets}
                onToggleTrackTarget={onToggleTrackTarget}
                onOpenShortlistTarget={onOpenShortlistTarget}
              />
            </LazyBoundary>
          </div>
        )}

        {/* CLUB FINANCES & GOVERNANCE PANEL (Finances sub-tab) */}
        {mobileHubView === 'finances' && (
          <div {...getTabPanelProps('hub', 'finances')} className="p-4 sm:p-5 space-y-4">
            {hydratedFmSave && liveGovernance && (
              <LazyBoundary
                scopeLabel="Club Governance"
                fallback={
                  <WorkspaceCardSkeleton
                    label="Club governance"
                    heightClass="min-h-[84px]"
                    compact
                  />
                }
              >
                <ClubGovernanceBanner
                  governance={liveGovernance}
                  players={players}
                  saveDate={currentSaveDate}
                  extractionManifest={decodedSavePayload?.extractionManifest ?? null}
                  onAskAnalyst={handleAskAnalystFromBriefing}
                  onRequestFullSync={onRequestFullSync}
                  onSelectPlayer={
                    onSelectPlayer
                      ? (playerId) => {
                          const found = players.find((p) => p.id === playerId);
                          if (found) onSelectPlayer(found);
                        }
                      : undefined
                  }
                />
              </LazyBoundary>
            )}
            {hydratedFmSave ? (
              <LazyBoundary
                scopeLabel="Club Finances"
                fallback={
                  <WorkspaceCardSkeleton
                    label="Club finances"
                    heightClass="min-h-[220px]"
                    rows={3}
                  />
                }
              >
                <HubFinancesPanel
                  hydratedSave={hydratedFmSave}
                  players={players}
                  staff={staff}
                  balanceLabel={balance}
                  wageSpendLabel={wageSpend}
                  saveDate={currentSaveDate}
                  snapshotResetNonce={snapshotResetNonce}
                  snapshotHistoryRevision={snapshotHistoryRevision}
                  isFastSync={Boolean(hydratedFmSave?.fastSync)}
                  onRequestFullSync={onRequestFullSync}
                />
              </LazyBoundary>
            ) : (
              <section
                aria-label="Club Finances"
                className="rounded-2xl border surface-elevated p-4 sm:p-5 space-y-3"
              >
                <div className="space-y-1">
                  <SectionHeading
                    level={2}
                    scale="section"
                    id="hub-finances-heading"
                    className="text-slate-900 dark:text-white"
                  >
                    Club Finances &amp; Board Governance
                  </SectionHeading>
                  <p className="type-body text-slate-600 dark:text-slate-400">
                    {importCoverage === 'squad_view'
                      ? 'Your squad view is loaded, but wage compliance, cash runway projections, sponsorship deals, and board objectives require a full .fm save.'
                      : 'Import a .fm save file to inspect cash runway, weekly payroll, sponsorship deals, and board objectives.'}
                  </p>
                </div>
                <input
                  ref={financesFileInputRef}
                  id="hub-finances-fm-upload"
                  name="financesFmSaveImport"
                  aria-label="Import .fm save file for club finances"
                  type="file"
                  accept={FM_IMPORT_ACCEPT}
                  onChange={(e) => handleFilesSelected(e, 'finances_empty_state')}
                  className="hidden"
                />
                <EmptyStateActionButtons
                  onRequestImport={handleFinancesImportClick}
                  onTrySampleClub={onTrySampleClub}
                  isLoadingSampleClub={isLoadingSampleClub}
                  importVariant="upload"
                />
              </section>
            )}
          </div>
        )}

        {/* SAVE DIAGNOSTICS PANEL (Save Proof, Data Quality, Save Compatibility & Binary Calibration Lab) */}
        {developerDiagnosticsEnabled && mobileHubView === 'data' && (
          <div {...getTabPanelProps('hub', 'quality')} className="p-4 sm:p-5 space-y-3">
            {hydratedFmSave && (
              <LazyBoundary
                scopeLabel="Save Verification"
                fallback={
                  <WorkspaceCardSkeleton
                    label="Save verification"
                    heightClass="min-h-[84px]"
                    compact
                  />
                }
              >
                <LiveFmSaveProofCard hydrated={hydratedFmSave} />
              </LazyBoundary>
            )}

            {decodedSavePayload ? (
              <LazyBoundary
                scopeLabel="Save Diagnostics"
                fallback={
                  <WorkspaceCardSkeleton
                    label="Save diagnostics"
                    heightClass="min-h-[200px]"
                    rows={3}
                  />
                }
              >
                <DataQualityPanel decodedSave={decodedSavePayload} />
                <SaveCompatibilityPanel compatibility={saveCompatibility} />
              </LazyBoundary>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-4 space-y-3">
                <div className="space-y-1.5">
                  <SectionHeading
                    level={2}
                    scale="section"
                    className="text-slate-900 dark:text-white"
                  >
                    {CANONICAL_LABELS.diagnostics} &amp; Compatibility
                  </SectionHeading>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {importCoverage === 'squad_view'
                      ? 'Your squad view is loaded, but decoded save coverage, patch compatibility, and save structure checks require a full .fm save.'
                      : 'Import a .fm save file to inspect decoded coverage, patch compatibility, and save structure checks.'}
                  </p>
                </div>
                <EmptyStateActionButtons
                  onRequestImport={() => handleHubEmptyStateImportClick('file_ingest')}
                  onTrySampleClub={onTrySampleClub}
                  isLoadingSampleClub={isLoadingSampleClub}
                  importVariant="upload"
                />
              </div>
            )}

            {onOpenCalibrationLab && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <SectionHeading
                    level={2}
                    scale="section"
                    className="text-slate-900 dark:text-white"
                  >
                    FM27 Binary Calibration Lab
                  </SectionHeading>
                  <p className="type-body text-slate-600 dark:text-slate-400 mt-0.5">
                    Optional advanced inspector for raw tactic role bytes, team instructions, and
                    save diffs.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenCalibrationLab('roles')}
                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 surface-recessed px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-emerald-500/40 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <Sliders className="w-3.5 h-3.5 shrink-0" />
                  <span>Open Binary Calibration Lab</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* SAVE-TO-SAVE JOURNEY & SEASON RECAP PANEL (Journey sub-tab) */}
        {mobileHubView === 'journey' && (
          <div {...getTabPanelProps('hub', 'journey')} className="p-4 sm:p-5 space-y-4">
            <LazyBoundary scopeLabel="Journey" fallback={<JourneyPanelSkeleton />}>
              <SeasonRecapAwardsCard
                key={snapshotResetNonce}
                clubName={decodedSavePayload?.meta?.clubName || clubName || 'Your Club'}
                saveDate={hydratedFmSave?.saveDateLabel || '--'}
                players={players}
                matches={matches}
                loansOut={hydratedFmSave?.loansOut ?? null}
                leagueStanding={decodedSavePayload?.leagueStanding ?? null}
                bankBalance={decodedSavePayload?.finances?.balance ?? null}
                finances={decodedSavePayload?.finances ?? null}
                governance={liveGovernance ?? decodedSavePayload?.governance ?? null}
                divisionBenchmarks={
                  hydratedFmSave?.divisionBenchmarks ??
                  decodedSavePayload?.divisionBenchmarks ??
                  null
                }
                runwayLabel={
                  hydratedFmSave?.financialRunway?.status
                    ? `Runway: ${hydratedFmSave.financialRunway.status}`
                    : null
                }
                tacticFormation={hydratedFmSave?.lastMatchTactic?.inPossessionFormation ?? null}
                isDemoMode={effectiveIsDemoMode}
                isFastSync={Boolean(hydratedFmSave?.fastSync)}
                onRequestFullSync={onRequestFullSync}
                onSelectPlayer={onSelectPlayer}
                onAskAnalyst={handleJourneyAskAnalyst}
              />
              {hasLoadedSave && (
                <SaveChroniclePanel
                  clubName={decodedSavePayload?.meta?.clubName || clubName || 'Your Club'}
                  saveDate={hydratedFmSave?.saveDateLabel || '--'}
                  players={players}
                  matches={matches}
                  leagueStanding={decodedSavePayload?.leagueStanding ?? null}
                  bankBalance={decodedSavePayload?.finances?.balance ?? null}
                  runwayLabel={
                    hydratedFmSave?.financialRunway?.status
                      ? `Runway: ${hydratedFmSave.financialRunway.status}`
                      : null
                  }
                  refreshToken={`${hydratedFmSave?.saveDateLabel || ''}-${players.length}-${snapshotResetNonce ?? 0}-${snapshotHistoryRevision}`}
                />
              )}
              <SaveSnapshotDiffPanel
                refreshToken={`${hydratedFmSave?.saveDateLabel || ''}-${players.length}-${snapshotResetNonce ?? 0}-${snapshotHistoryRevision}`}
                liveMatches={matches}
                activeBuild={
                  decodedSavePayload?.meta?.patchCompatibility?.detectedBuild ??
                  decodedSavePayload?.meta?.build ??
                  null
                }
                onJourneyReportChange={onJourneyReportChange}
                onSnapshotHistoryMutated={onSnapshotHistoryMutated}
                onAskAnalyst={(prompt) => handleJourneyAskAnalyst(prompt, true)}
                onOpenShortlist={
                  onOpenShortlist ?? (onNavigate ? () => onNavigate('recruitment') : undefined)
                }
                onRequestImport={() => handleHubEmptyStateImportClick('journey_empty_state')}
                onTrySampleClub={onTrySampleClub}
                isLoadingSampleClub={isLoadingSampleClub}
              />
            </LazyBoundary>
          </div>
        )}
      </div>
    </WorkspaceViewShell>
  );
};

export function areAutoSyncWorkspacePropsEqual(
  prev: AutoSyncWorkspaceProps,
  next: AutoSyncWorkspaceProps,
): boolean {
  // When AutoSyncWorkspace stays mounted in a hidden tab, skip reconciliation
  // for unrelated shell/other-tab updates unless a handoff or session-reset prop changed.
  if (prev.isActive === false && next.isActive === false) {
    return (
      prev.pendingPrompt === next.pendingPrompt &&
      prev.externalFmFile === next.externalFmFile &&
      prev.externalFmFileOptions === next.externalFmFileOptions &&
      prev.snapshotResetNonce === next.snapshotResetNonce &&
      prev.isDemoMode === next.isDemoMode
    );
  }
  const prevKeys = Object.keys(prev) as Array<keyof AutoSyncWorkspaceProps>;
  const nextKeys = Object.keys(next) as Array<keyof AutoSyncWorkspaceProps>;
  if (prevKeys.length !== nextKeys.length) return false;
  for (const key of prevKeys) {
    if (!Object.is(prev[key], next[key])) return false;
  }
  return true;
}

export const AutoSyncWorkspace = React.memo(AutoSyncWorkspaceInner, areAutoSyncWorkspacePropsEqual);
