/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Everything that floats over the tab workspace: the bottom navigation, the
 * mobile More sheet, the share sheet, the toast and the five modals. App.tsx
 * owns the open state and passes values, setters and callbacks down; nothing
 * here reaches back into it.
 */

import React, { useCallback, useMemo } from 'react';
import type { ComponentProps } from 'react';
import { createRetryableLazy } from '../../utils/lazyModuleCache';
import { OverlayBoundary } from '../LazyBoundary';
import type { ActiveTab } from '../../hooks/useAppNavigation';
import type { HubPanel, SelectTabHandler } from '../../utils/navigationUrl';
import { useCurrency } from '../../context/CurrencyContext';
import { useWorkspaceRecruitmentDossier } from '../../context/RecruitmentDossierContext';
import { useWorkspaceSession } from '../../context/WorkspaceSessionContext';
import { useOverlayShortlistAudit } from '../../hooks/useOverlayShortlistAudit';
import { scopeOverlayCandidateTargets } from '../../utils/overlayShortlistScope';
import type { usePwaLifecycle } from '../../hooks/usePwaLifecycle';
import { formatManualUpdateCheckToast } from '../../utils/pwaUpdateCheck';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';
import type { FormationPresetKey } from '../../utils/bestXiSolver';
import type {
  ClubGovernanceState,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../../types/fmSave';
import type { MatchLogEntry, PlayerRecord, ShortlistRecord, StaffRecord } from '../../types/fm27';
import type { FeedbackTone } from '../../utils/feedbackBus';
import type { RecentView } from '../../utils/viewPreferences';
import type { CalibrationLabTab } from '../Fm27BinaryCalibrationLab';
import {
  isScoutTargetTracked,
  type PersistedCustomSlot,
  type PresetTeamInstructions,
} from '../../services/fmStorage';
import type { ReportKind } from '../../utils/reportExport';
import type { PendingBackupRestore } from '../../hooks/useBackupTransfer';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { ReplacementComparePair } from '../../hooks/useOverlayState';
import type { SaveLibraryEntry } from '../../services/saveCache';

const BackupRestoreConfirmModal = createRetryableLazy(
  () =>
    import('../BackupRestoreConfirmModal').then((m) => ({
      default: m.BackupRestoreConfirmModal,
    })),
  'AppOverlays:BackupRestoreConfirmModal',
);
const ClearSavedDataModal = createRetryableLazy(
  () =>
    import('../ClearSavedDataModal').then((m) => ({
      default: m.ClearSavedDataModal,
    })),
  'AppOverlays:ClearSavedDataModal',
);
const HubAccessModal = createRetryableLazy(
  () =>
    import('../HubAccessModal').then((m) => ({
      default: m.HubAccessModal,
    })),
  'AppOverlays:HubAccessModal',
);

const MobileMoreSheet = createRetryableLazy(
  () => import('../MobileMoreSheet').then((m) => ({ default: m.MobileMoreSheet })),
  'AppOverlays:MobileMoreSheet',
);
const ShareReportModal = createRetryableLazy(
  () => import('../ShareReportModal').then((m) => ({ default: m.ShareReportModal })),
  'AppOverlays:ShareReportModal',
);
const PlayerDetailModal = createRetryableLazy(
  () => import('../PlayerDetailModal').then((m) => ({ default: m.PlayerDetailModal })),
  'AppOverlays:PlayerDetailModal',
);
const StaffDetailModal = createRetryableLazy(
  () => import('../StaffDetailModal').then((m) => ({ default: m.StaffDetailModal })),
  'AppOverlays:StaffDetailModal',
);
const KnowledgeBasePanel = createRetryableLazy(
  () => import('../KnowledgeBasePanel').then((m) => ({ default: m.KnowledgeBasePanel })),
  'AppOverlays:KnowledgeBasePanel',
);
const CommandPaletteModal = createRetryableLazy(
  () => import('../CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal })),
  'AppOverlays:CommandPaletteModal',
);
const Fm27BinaryCalibrationLab = createRetryableLazy(
  () =>
    import('../Fm27BinaryCalibrationLab').then((m) => ({
      default: m.Fm27BinaryCalibrationLab,
    })),
  'AppOverlays:Fm27BinaryCalibrationLab',
);
const FindSimilarReplacementsDrawer = createRetryableLazy(
  () =>
    import('../recruitment/FindSimilarReplacementsDrawer').then((m) => ({
      default: m.FindSimilarReplacementsDrawer,
    })),
  'AppOverlays:FindSimilarReplacementsDrawer',
);
const ScoutTargetDetailModal = createRetryableLazy(
  () =>
    import('../ScoutTargetDetailModal').then((m) => ({
      default: m.ScoutTargetDetailModal,
    })),
  'AppOverlays:ScoutTargetDetailModal',
);
const ReplacementCompareOverlay = createRetryableLazy(
  () =>
    import('../recruitment/ReplacementCompareOverlay').then((m) => ({
      default: m.ReplacementCompareOverlay,
    })),
  'AppOverlays:ReplacementCompareOverlay',
);
const SaveLibraryDrawer = createRetryableLazy(
  () =>
    import('./SaveLibraryDrawer').then((m) => ({
      default: m.SaveLibraryDrawer,
    })),
  'AppOverlays:SaveLibraryDrawer',
);

const EMPTY_SHORTLIST_UPGRADES: ShortlistTargetAdvice[] = [];
const EMPTY_RECRUITMENT_TARGETS: RecruitmentTarget[] = [];
const EMPTY_CUSTOM_SLOTS: PersistedCustomSlot[] = [];

export interface AppOverlaysProps {
  activeTab: ActiveTab;
  mobileHomeOpen: boolean;
  hubPanel: HubPanel;
  showMoreSheet: boolean;
  showShareModal: boolean;
  shareModalInitialKind?: ReportKind;
  showKnowledgeBase: boolean;
  knowledgeBaseQuery?: string;
  showCommandPalette: boolean;
  showSaveLibrary?: boolean;
  saveLibraryEntries?: readonly SaveLibraryEntry[];
  saveLibraryLoading?: boolean;
  saveLibraryLoadError?: string | null;
  saveLibraryBusyKey?: string | null;
  activeSaveLibraryKey?: string | null;
  onSetSaveLibraryOpen?: (open: boolean) => void;
  onRetrySaveLibrary?: () => void;
  onOpenSaveLibraryEntry?: (entry: SaveLibraryEntry) => void;
  onDeleteSaveLibraryEntry?: (entry: SaveLibraryEntry) => void;
  onImportNewSave?: () => void;
  onExitDemoMode?: () => void;
  calibrationLabOpen: boolean;
  calibrationLabTab: CalibrationLabTab;
  selectedPlayer: PlayerRecord | null;
  selectedStaff: StaffRecord | null;
  selectedStaffList?: readonly StaffRecord[] | null;
  shortlistUpgrades?: ShortlistTargetAdvice[];
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onFindSimilar?: (player: PlayerRecord) => void;
  findSimilarPlayer?: PlayerRecord | null;
  onCloseFindSimilar?: () => void;
  similarCandidates?: RecruitmentTarget[];
  shortlistAdviceByUid?: ReadonlyMap<number, ShortlistTargetAdvice>;
  selectedShortlistTarget?: RecruitmentTarget | null;
  onCloseShortlistTarget?: () => void;
  compareReplacement?: ReplacementComparePair | null;
  onCompareReplacement?: (target: RecruitmentTarget, departingPlayer: PlayerRecord) => void;
  onCloseCompareReplacement?: () => void;
  onToggleTrackTarget?: (target: RecruitmentTarget) => void;
  confirmResetPending: boolean;
  isClearingMemory?: boolean;
  resetStatusMessage?: string;
  onConfirmClearMemory?: () => void;
  onCancelResetMemory?: (options?: { restoreFocus?: boolean; silent?: boolean }) => void;
  isRestoredFromMemory: boolean;
  pwa: ReturnType<typeof usePwaLifecycle>;
  hydratedFmSave: HydratedSaveState | null;
  liveGovernance: ClubGovernanceState | null;
  liveLastMatchTactic: LastMatchTacticBlueprint | null;
  players: PlayerRecord[];
  staff: StaffRecord[];
  matches: MatchLogEntry[];
  shortlists: ShortlistRecord[];
  trackedTargets: RecruitmentTarget[];
  clubName: string;
  saveDate: string;
  balanceLabel: string;
  wageSpendLabel: string;
  activeShape: FormationPresetKey;
  customSlots?: PersistedCustomSlot[];
  activePresetName?: string;
  activePresetMentality?: string;
  activePresetTeamInstructions?: PresetTeamInstructions;
  selectedSavedTacticIndex?: number;
  recentViews: RecentView[];
  hasLoadedSave: boolean;
  hasBackupableData: boolean;
  isDemoMode?: boolean;
  usageSignalsEnabled: boolean;
  onToggleUsageSignals: () => void;
  developerDiagnosticsEnabled: boolean;
  onToggleDeveloperDiagnostics: () => void;
  onSetMoreOpen: (open: boolean) => void;
  onSetShareOpen: (open: boolean) => void;
  onSetKnowledgeBaseOpen: (open: boolean) => void;
  onSetCommandPaletteOpen: (open: boolean) => void;
  onSetCalibrationLabOpen: (open: boolean) => void;
  onOpenCalibrationLab?: (tab?: CalibrationLabTab) => void;
  onSetSelectedPlayer: (player: PlayerRecord | null) => void;
  onSetSelectedStaff: (staff: StaffRecord | null) => void;
  onSelectTab: SelectTabHandler;
  onOpenMatchdayCompanion?: () => void;
  onRequestFullSync?: () => void;
  onAskAnalyst?: (prompt: string) => void;
  onOpenMobileHome: () => void;
  onOpenMobileSection: (tab: ActiveTab, hubPanel?: HubPanel) => void;
  onExportBackup: () => void;
  onExportPersistedBackup?: () => void;
  onRequestRestore: () => void;
  isExportingBackup?: boolean;
  isImportingBackup?: boolean;
  pendingBackupRestore?: PendingBackupRestore | null;
  onConfirmBackupRestore?: () => void;
  onCancelBackupRestore?: () => void;
  showHubAccessModal?: boolean;
  hubAccessModalRejected?: boolean;
  onSubmitHubAccessToken?: (token: string) => void;
  onCancelHubAccessModal?: () => void;
  onResetHubAccessToken?: () => void;
  onClearMemory: () => void;
  onToast: (message: string, tone?: FeedbackTone) => void;
  onTrackPlayer: (player: PlayerRecord) => void;
  onToggleTrack: ComponentProps<typeof PlayerDetailModal>['onToggleTrack'];
  onAddToShortlist: ComponentProps<typeof PlayerDetailModal>['onAddToShortlist'];
  onOpenRecentView: (href: string) => void;
  onChangeShape: (shape: FormationPresetKey) => void;
  onDictionaryChanged: () => void;
}

function AppOverlaysInner(props: AppOverlaysProps) {
  const {
    activeTab,
    mobileHomeOpen,
    hubPanel,
    showMoreSheet,
    showShareModal,
    shareModalInitialKind = 'squad',
    showKnowledgeBase,
    knowledgeBaseQuery = '',
    showCommandPalette,
    showSaveLibrary = false,
    saveLibraryEntries = [],
    saveLibraryLoading = false,
    saveLibraryLoadError = null,
    saveLibraryBusyKey = null,
    activeSaveLibraryKey = null,
    onSetSaveLibraryOpen,
    onRetrySaveLibrary,
    onOpenSaveLibraryEntry,
    onDeleteSaveLibraryEntry,
    onImportNewSave,
    onExitDemoMode,
    calibrationLabOpen,
    calibrationLabTab,
    selectedPlayer,
    selectedStaff,
    selectedStaffList,
    shortlistUpgrades: shortlistUpgradesOverride,
    onOpenShortlistTarget,
    onFindSimilar,
    findSimilarPlayer = null,
    onCloseFindSimilar,
    similarCandidates = EMPTY_RECRUITMENT_TARGETS,
    shortlistAdviceByUid: shortlistAdviceByUidOverride,
    selectedShortlistTarget = null,
    onCloseShortlistTarget,
    compareReplacement = null,
    onCompareReplacement,
    onCloseCompareReplacement,
    onToggleTrackTarget,
    confirmResetPending,
    isClearingMemory = false,
    resetStatusMessage = '',
    onConfirmClearMemory,
    onCancelResetMemory,
    isRestoredFromMemory,
    pwa,
    hydratedFmSave,
    liveGovernance,
    liveLastMatchTactic,
    players,
    staff,
    matches,
    shortlists,
    trackedTargets,
    clubName,
    saveDate,
    balanceLabel,
    wageSpendLabel,
    activeShape,
    customSlots = EMPTY_CUSTOM_SLOTS,
    activePresetName,
    activePresetMentality,
    activePresetTeamInstructions,
    selectedSavedTacticIndex = 0,
    recentViews,
    hasLoadedSave,
    hasBackupableData,
    isDemoMode = false,
    usageSignalsEnabled,
    onToggleUsageSignals,
    developerDiagnosticsEnabled,
    onToggleDeveloperDiagnostics,
    onSetMoreOpen,
    onSetShareOpen,
    onSetKnowledgeBaseOpen,
    onSetCommandPaletteOpen,
    onSetCalibrationLabOpen,
    onOpenCalibrationLab,
    onSetSelectedPlayer,
    onSetSelectedStaff,
    onSelectTab,
    onOpenMatchdayCompanion,
    onRequestFullSync,
    onAskAnalyst,
    onOpenMobileHome,
    onOpenMobileSection,
    onExportBackup,
    onExportPersistedBackup,
    onRequestRestore,
    isExportingBackup = false,
    isImportingBackup = false,
    pendingBackupRestore = null,
    onConfirmBackupRestore,
    onCancelBackupRestore,
    showHubAccessModal = false,
    hubAccessModalRejected = false,
    onSubmitHubAccessToken,
    onCancelHubAccessModal,
    onResetHubAccessToken,
    onClearMemory,
    onToast,
    onTrackPlayer,
    onToggleTrack,
    onAddToShortlist,
    onOpenRecentView,
    onChangeShape,
    onDictionaryChanged,
  } = props;

  const handleCloseMore = useCallback(() => onSetMoreOpen(false), [onSetMoreOpen]);
  const handleCloseShare = useCallback(() => onSetShareOpen(false), [onSetShareOpen]);
  const handleOpenShare = useCallback(() => onSetShareOpen(true), [onSetShareOpen]);
  const handleCloseSelectedPlayer = useCallback(
    () => onSetSelectedPlayer(null),
    [onSetSelectedPlayer],
  );
  const handleCloseSelectedStaff = useCallback(
    () => onSetSelectedStaff(null),
    [onSetSelectedStaff],
  );
  const handleOpenKnowledgeBase = useCallback(
    () => onSetKnowledgeBaseOpen(true),
    [onSetKnowledgeBaseOpen],
  );
  const handleCloseKnowledgeBase = useCallback(
    () => onSetKnowledgeBaseOpen(false),
    [onSetKnowledgeBaseOpen],
  );
  const handleCloseCommandPalette = useCallback(
    () => onSetCommandPaletteOpen(false),
    [onSetCommandPaletteOpen],
  );
  const handleOpenSaveLibrary = useCallback(
    () => onSetSaveLibraryOpen?.(true),
    [onSetSaveLibraryOpen],
  );
  const handleCloseSaveLibrary = useCallback(
    () => onSetSaveLibraryOpen?.(false),
    [onSetSaveLibraryOpen],
  );
  const handleCloseCalibrationLab = useCallback(
    () => onSetCalibrationLabOpen(false),
    [onSetCalibrationLabOpen],
  );
  const handleCommandPaletteChangeShape = useCallback(
    (shape: FormationPresetKey) => {
      onChangeShape(shape);
      onToast(`Switched active formation to ${shape}`);
    },
    [onChangeShape, onToast],
  );

  const { agentQuotes, clubDnaWeights } = useWorkspaceRecruitmentDossier();
  const { clubKey, storage } = useWorkspaceSession();
  const { currencySymbol } = useCurrency();

  const shouldRunShortlistAudit =
    (Boolean(selectedPlayer) && shortlistUpgradesOverride === undefined) ||
    (Boolean(findSimilarPlayer || selectedShortlistTarget || compareReplacement) &&
      shortlistAdviceByUidOverride === undefined);

  const scopedCandidateTargets = useMemo<RecruitmentTarget[]>(
    () =>
      shouldRunShortlistAudit
        ? scopeOverlayCandidateTargets({
            candidateTargets: similarCandidates,
            selectedPlayer,
            findSimilarPlayer,
            selectedShortlistTarget,
            compareReplacement,
          })
        : EMPTY_RECRUITMENT_TARGETS,
    [
      shouldRunShortlistAudit,
      similarCandidates,
      selectedPlayer,
      findSimilarPlayer,
      selectedShortlistTarget,
      compareReplacement,
    ],
  );

  const overlayShortlistAudit = useOverlayShortlistAudit({
    enabled: shouldRunShortlistAudit,
    players,
    candidateTargets: scopedCandidateTargets,
    hydratedFmSave,
    liveLastMatchTactic,
    saveDate,
    clubKey,
    currencySymbol,
    storage,
    clubDnaWeights,
    agentQuotes,
  });

  const computedShortlistAdviceByUid = useMemo(
    () => new Map(overlayShortlistAudit?.items.map((item) => [item.target.uid, item]) ?? []),
    [overlayShortlistAudit],
  );

  const shortlistAdviceByUid = shortlistAdviceByUidOverride ?? computedShortlistAdviceByUid;

  const shortlistUpgrades = useMemo(
    () =>
      shortlistUpgradesOverride ??
      (selectedPlayer
        ? (overlayShortlistAudit?.bySquadPlayerId[selectedPlayer.id] ?? EMPTY_SHORTLIST_UPGRADES)
        : EMPTY_SHORTLIST_UPGRADES),
    [shortlistUpgradesOverride, selectedPlayer, overlayShortlistAudit],
  );
  const handleAskAnalystFromShortlistTarget = useCallback(
    (prompt: string) => {
      onCloseShortlistTarget?.();
      onAskAnalyst?.(prompt);
    },
    [onAskAnalyst, onCloseShortlistTarget],
  );

  const commandPaletteScoutTargets =
    similarCandidates.length > 0
      ? similarCandidates
      : (hydratedFmSave?.recruitmentTargets ??
        hydratedFmSave?.decodedPayload?.recruitmentTargets ??
        EMPTY_RECRUITMENT_TARGETS);

  return (
    <>
      {/* Slide-Up Mobile Quick-Switcher Drawer (opened from top-left Menu button; zero bottom tab bar) */}
      {showMoreSheet && (
        <OverlayBoundary scopeLabel="Quick Switcher" size="compact" onClose={handleCloseMore}>
          <MobileMoreSheet
            isOpen={showMoreSheet}
            onClose={handleCloseMore}
            activeTab={activeTab}
            mobileHomeOpen={mobileHomeOpen}
            hubPanel={hubPanel}
            onSelectSecondaryTab={onSelectTab}
            onSelectAnyTab={onSelectTab}
            onOpenHome={onOpenMobileHome}
            onOpenMobileSection={onOpenMobileSection}
            onOpenSaveLibrary={onSetSaveLibraryOpen ? handleOpenSaveLibrary : undefined}
            onOpenKnowledgeBase={handleOpenKnowledgeBase}
            matchesCount={matches.length}
            staffCount={staff.length}
            playersCount={players.length}
            hasLoadedSave={hasLoadedSave}
            hasBackupableData={hasBackupableData}
            isDemoMode={isDemoMode}
            usageSignalsEnabled={usageSignalsEnabled}
            onToggleUsageSignals={onToggleUsageSignals}
            developerDiagnosticsEnabled={developerDiagnosticsEnabled}
            onToggleDeveloperDiagnostics={onToggleDeveloperDiagnostics}
            onOpenCalibrationLab={developerDiagnosticsEnabled ? onOpenCalibrationLab : undefined}
            clubName={clubName}
            saveDate={saveDate}
            isOnline={pwa.isOnline}
            isRestoredFromMemory={isRestoredFromMemory}
            isInstalled={pwa.isInstalled}
            canPromptInstall={pwa.canPromptInstall}
            isIosSafari={pwa.isIosSafari}
            updateAvailable={pwa.updateAvailable}
            isUpdateDeferred={pwa.isUpdateDeferred}
            isCheckingForUpdate={pwa.isCheckingForUpdate}
            onPromptInstall={() => {
              void pwa.promptInstall().then((outcome) => {
                if (outcome === 'accepted') {
                  onToast('FM27 Hub installed to your home screen.');
                }
              });
            }}
            onApplyUpdate={pwa.applyUpdate}
            onCheckForUpdate={() => {
              void pwa.checkForUpdate().then((outcome) => {
                onToast(formatManualUpdateCheckToast(outcome));
              });
            }}
            onExportBackup={onExportBackup}
            onOpenShare={handleOpenShare}
            onRequestRestore={onRequestRestore}
            isImportingBackup={isImportingBackup}
            onResetMemory={() => {
              void onClearMemory();
            }}
            onResetHubAccessToken={onResetHubAccessToken}
          />
        </OverlayBoundary>
      )}

      {/* Share & export sheet (lazy-loaded when opened) */}
      {showShareModal && (
        <OverlayBoundary scopeLabel="Share & Export" size="md" onClose={handleCloseShare}>
          <ShareReportModal
            isOpen={showShareModal}
            onClose={handleCloseShare}
            clubName={clubName}
            saveDate={saveDate}
            players={players}
            staff={staff}
            matches={matches}
            shortlists={shortlists}
            trackedTargets={trackedTargets}
            hydratedFmSave={hydratedFmSave}
            balanceLabel={balanceLabel}
            wageSpendLabel={wageSpendLabel}
            initialKind={shareModalInitialKind}
            activeShape={activeShape}
            customSlots={customSlots}
            activePresetName={activePresetName}
            activePresetMentality={activePresetMentality}
            activePresetTeamInstructions={activePresetTeamInstructions}
            selectedSavedTacticIndex={selectedSavedTacticIndex}
            onRequestFullSync={onRequestFullSync}
            onToast={onToast}
          />
        </OverlayBoundary>
      )}

      {/* Global Modals & Drawers */}
      {selectedPlayer && (
        <OverlayBoundary scopeLabel="Player Profile" size="lg" onClose={handleCloseSelectedPlayer}>
          <PlayerDetailModal
            player={selectedPlayer}
            squadPlayers={players}
            onSelectPlayer={onSetSelectedPlayer}
            divisionBenchmarks={hydratedFmSave?.divisionBenchmarks ?? null}
            governance={liveGovernance ?? hydratedFmSave?.governance ?? null}
            lastMatchTactic={liveLastMatchTactic ?? hydratedFmSave?.lastMatchTactic ?? null}
            nextCompetitionName={
              hydratedFmSave?.decodedPayload?.upcomingFixtures?.[0]?.competition ?? null
            }
            saveDate={saveDate}
            activeInjuries={hydratedFmSave?.decodedPayload?.activeInjuries}
            isFastSync={Boolean(hydratedFmSave?.fastSync)}
            isDemoMode={isDemoMode}
            onRequestFullSync={onRequestFullSync}
            playedMatchesCount={
              hydratedFmSave?.decodedPayload?.playedMatches?.length ?? matches.length
            }
            shortlists={shortlists}
            shortlistUpgrades={shortlistUpgrades}
            onOpenShortlistTarget={onOpenShortlistTarget}
            onFindSimilar={onFindSimilar}
            isManagedClubPlayer={Boolean(
              selectedPlayer && players.some((p) => p.id === selectedPlayer.id),
            )}
            isTracked={Boolean(
              selectedPlayer &&
              isScoutTargetTracked(trackedTargets, {
                uid: selectedPlayer.uid || 0,
                name: selectedPlayer.name,
              }),
            )}
            onClose={handleCloseSelectedPlayer}
            onAddRecruitment={onTrackPlayer}
            onToggleTrack={onToggleTrack}
            onAddToShortlist={onAddToShortlist}
          />
        </OverlayBoundary>
      )}

      {selectedStaff && (
        <OverlayBoundary scopeLabel="Staff Profile" size="md" onClose={handleCloseSelectedStaff}>
          <StaffDetailModal
            staff={selectedStaff}
            staffList={(() => {
              if (selectedStaffList?.some((m) => m.id === selectedStaff.id)) {
                return selectedStaffList;
              }
              if (staff.some((m) => m.id === selectedStaff.id)) {
                return staff;
              }
              const marketStaff = hydratedFmSave?.decodedPayload?.staffMarket;
              if (marketStaff?.some((m) => m.id === selectedStaff.id)) {
                return marketStaff;
              }
              return staff;
            })()}
            onSelectStaff={onSetSelectedStaff}
            isManagedClub={staff.some((m) => m.id === selectedStaff.id)}
            onClose={handleCloseSelectedStaff}
          />
        </OverlayBoundary>
      )}

      {showSaveLibrary &&
        onSetSaveLibraryOpen &&
        onOpenSaveLibraryEntry &&
        onDeleteSaveLibraryEntry &&
        onImportNewSave && (
          <OverlayBoundary scopeLabel="Save Library" size="drawer" onClose={handleCloseSaveLibrary}>
            <SaveLibraryDrawer
              isOpen={showSaveLibrary}
              entries={saveLibraryEntries}
              activeSaveKey={activeSaveLibraryKey}
              loading={saveLibraryLoading}
              loadError={saveLibraryLoadError}
              busyKey={saveLibraryBusyKey}
              isDemoMode={isDemoMode}
              onClose={handleCloseSaveLibrary}
              onRetry={onRetrySaveLibrary}
              onOpenSave={onOpenSaveLibraryEntry}
              onDeleteSave={onDeleteSaveLibraryEntry}
              onImportNewSave={onImportNewSave}
              onExitDemoMode={onExitDemoMode}
            />
          </OverlayBoundary>
        )}

      {showKnowledgeBase && (
        <OverlayBoundary
          scopeLabel="FM27 Knowledge Base"
          size="drawer"
          onClose={handleCloseKnowledgeBase}
        >
          <KnowledgeBasePanel
            isOpen={showKnowledgeBase}
            onClose={handleCloseKnowledgeBase}
            players={players}
            initialQuery={knowledgeBaseQuery}
            saveMeta={hydratedFmSave?.decodedPayload?.meta ?? null}
            developerDiagnosticsEnabled={developerDiagnosticsEnabled}
          />
        </OverlayBoundary>
      )}

      {showCommandPalette && (
        <OverlayBoundary
          scopeLabel="Command Palette"
          size="palette"
          onClose={handleCloseCommandPalette}
        >
          <CommandPaletteModal
            isOpen={showCommandPalette}
            onClose={handleCloseCommandPalette}
            players={players}
            staff={staff}
            saveDate={saveDate}
            scoutTargets={commandPaletteScoutTargets}
            activeShape={activeShape}
            onSelectTab={onSelectTab}
            onOpenMatchdayCompanion={onOpenMatchdayCompanion}
            onSelectPlayer={onSetSelectedPlayer}
            onSelectStaff={onSetSelectedStaff}
            onOpenShortlistTarget={onOpenShortlistTarget}
            recentViews={recentViews}
            onOpenRecentView={onOpenRecentView}
            onChangeShape={handleCommandPaletteChangeShape}
            onOpenKnowledgeBase={handleOpenKnowledgeBase}
            onOpenShare={handleOpenShare}
            onOpenSaveLibrary={onSetSaveLibraryOpen ? handleOpenSaveLibrary : undefined}
            onOpenCalibrationLab={developerDiagnosticsEnabled ? onOpenCalibrationLab : undefined}
            usageSignalsEnabled={usageSignalsEnabled}
            onToggleUsageSignals={onToggleUsageSignals}
            developerDiagnosticsEnabled={developerDiagnosticsEnabled}
            onToggleDeveloperDiagnostics={onToggleDeveloperDiagnostics}
          />
        </OverlayBoundary>
      )}

      {pendingBackupRestore && onConfirmBackupRestore && onCancelBackupRestore && (
        <OverlayBoundary
          scopeLabel="Backup Restore Confirmation"
          size="md"
          onClose={() => {
            if (!isImportingBackup) onCancelBackupRestore();
          }}
        >
          <BackupRestoreConfirmModal
            pending={pendingBackupRestore}
            isDemoMode={isDemoMode}
            isRestoring={isImportingBackup}
            isExporting={isExportingBackup}
            onConfirm={onConfirmBackupRestore}
            onExportFirst={onExportPersistedBackup ?? onExportBackup}
            onCancel={onCancelBackupRestore}
          />
        </OverlayBoundary>
      )}

      {confirmResetPending && !isDemoMode && (
        <OverlayBoundary
          scopeLabel="Clear Saved Data Confirmation"
          size="md"
          onClose={() => {
            if (!isClearingMemory) onCancelResetMemory?.();
          }}
        >
          <ClearSavedDataModal
            clubName={clubName}
            hasBackupableData={hasBackupableData}
            isDemoMode={isDemoMode}
            isClearing={isClearingMemory}
            isExporting={isExportingBackup}
            savedCareersCount={
              saveLibraryEntries.length > 0 ? saveLibraryEntries.length : undefined
            }
            onConfirm={() => {
              if (onConfirmClearMemory) {
                onConfirmClearMemory();
              } else {
                onClearMemory();
              }
            }}
            onExportFirst={onExportBackup}
            onCancel={() => {
              onCancelResetMemory?.();
            }}
          />
        </OverlayBoundary>
      )}

      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {resetStatusMessage}
      </div>

      {showHubAccessModal && onSubmitHubAccessToken && onCancelHubAccessModal && (
        <OverlayBoundary
          scopeLabel="Unlock Protected Hub"
          size="compact"
          onClose={onCancelHubAccessModal}
        >
          <HubAccessModal
            isOpen={showHubAccessModal}
            rejectedPreviousToken={hubAccessModalRejected}
            onSubmit={onSubmitHubAccessToken}
            onCancel={onCancelHubAccessModal}
          />
        </OverlayBoundary>
      )}

      {developerDiagnosticsEnabled && calibrationLabOpen && (
        <OverlayBoundary
          scopeLabel="Binary Calibration Lab"
          size="lg"
          onClose={handleCloseCalibrationLab}
        >
          <Fm27BinaryCalibrationLab
            isOpen={calibrationLabOpen}
            initialTab={calibrationLabTab}
            decodedPayload={hydratedFmSave?.decodedPayload ?? null}
            onClose={handleCloseCalibrationLab}
            onDictionaryChanged={onDictionaryChanged}
          />
        </OverlayBoundary>
      )}

      {findSimilarPlayer && onCloseFindSimilar && onOpenShortlistTarget && (
        <OverlayBoundary
          scopeLabel="Find Similar Replacements"
          size="drawer"
          onClose={onCloseFindSimilar}
        >
          <FindSimilarReplacementsDrawer
            isOpen={Boolean(findSimilarPlayer)}
            departingPlayer={findSimilarPlayer}
            candidates={similarCandidates}
            shortlistAdviceByUid={shortlistAdviceByUid}
            onClose={onCloseFindSimilar}
            onOpenShortlistTarget={onOpenShortlistTarget}
            onCompareCandidate={onCompareReplacement}
          />
        </OverlayBoundary>
      )}

      {selectedShortlistTarget && onCloseShortlistTarget && (
        <OverlayBoundary
          scopeLabel="Scouted Target Profile"
          size="lg"
          zIndexClass={findSimilarPlayer ? 'z-[65]' : undefined}
          onClose={onCloseShortlistTarget}
        >
          <ScoutTargetDetailModal
            target={selectedShortlistTarget}
            shortlistAdvice={shortlistAdviceByUid?.get(selectedShortlistTarget.uid) ?? null}
            agentQuote={agentQuotes[String(selectedShortlistTarget.uid)] ?? null}
            managedClubCountry={
              hydratedFmSave?.clubCountry ??
              hydratedFmSave?.decodedPayload?.meta?.clubCountry ??
              null
            }
            gameDateIso={hydratedFmSave?.decodedPayload?.meta?.gameDateIso ?? null}
            squadPlayers={players}
            divisionBenchmarks={hydratedFmSave?.divisionBenchmarks ?? null}
            lastMatchTactic={liveLastMatchTactic ?? hydratedFmSave?.lastMatchTactic ?? null}
            governance={liveGovernance ?? hydratedFmSave?.governance ?? null}
            clubDnaWeights={clubDnaWeights}
            isTracked={isScoutTargetTracked(trackedTargets, {
              uid: selectedShortlistTarget.uid,
              name: selectedShortlistTarget.name,
            })}
            onToggleTrack={(target) => onToggleTrackTarget?.(target)}
            onAskAnalyst={handleAskAnalystFromShortlistTarget}
            onClose={onCloseShortlistTarget}
            zIndexClass={findSimilarPlayer ? 'z-[65]' : undefined}
          />
        </OverlayBoundary>
      )}

      {compareReplacement && onCloseCompareReplacement && onOpenShortlistTarget && (
        <OverlayBoundary
          scopeLabel="Compare Replacement"
          size="lg"
          zIndexClass="z-[65]"
          onClose={onCloseCompareReplacement}
        >
          <ReplacementCompareOverlay
            target={compareReplacement.target}
            departingPlayer={compareReplacement.departingPlayer}
            shortlistAdvice={shortlistAdviceByUid?.get(compareReplacement.target.uid) ?? null}
            trackedTargets={trackedTargets}
            onClose={onCloseCompareReplacement}
            onOpenTargetCard={(target) => {
              onCloseCompareReplacement();
              onOpenShortlistTarget(target);
            }}
            onToggleTrack={onToggleTrackTarget}
            zIndexClass="z-[65]"
          />
        </OverlayBoundary>
      )}
    </>
  );
}

export const AppOverlays = React.memo(AppOverlaysInner);
