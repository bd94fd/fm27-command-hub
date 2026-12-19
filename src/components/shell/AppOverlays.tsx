/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Everything that floats over the tab workspace: the bottom navigation, the
 * mobile More sheet, the share sheet, the toast and the five modals. App.tsx
 * owns the open state and passes values, setters and callbacks down; nothing
 * here reaches back into it.
 */

import { lazy } from 'react';
import type { ComponentProps } from 'react';
import { FeedbackToast } from '../FeedbackToast';
import { OverlayBoundary } from '../LazyBoundary';
import type { ActiveTab } from '../../hooks/useAppNavigation';
import type { HubPanel, TacticsPanel } from '../../utils/navigationUrl';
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
import type { FeedbackMessage, FeedbackTone } from '../../utils/feedbackBus';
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
import type { BackgroundSyncStatus } from './backgroundSync';

const BackupRestoreConfirmModal = lazy(() =>
  import('../BackupRestoreConfirmModal').then((m) => ({
    default: m.BackupRestoreConfirmModal,
  })),
);
const HubAccessModal = lazy(() =>
  import('../HubAccessModal').then((m) => ({
    default: m.HubAccessModal,
  })),
);

const MobileMoreSheet = lazy(() =>
  import('../MobileMoreSheet').then((m) => ({ default: m.MobileMoreSheet })),
);
const ShareReportModal = lazy(() =>
  import('../ShareReportModal').then((m) => ({ default: m.ShareReportModal })),
);
const PlayerDetailModal = lazy(() =>
  import('../PlayerDetailModal').then((m) => ({ default: m.PlayerDetailModal })),
);
const StaffDetailModal = lazy(() =>
  import('../StaffDetailModal').then((m) => ({ default: m.StaffDetailModal })),
);
const KnowledgeBasePanel = lazy(() =>
  import('../KnowledgeBasePanel').then((m) => ({ default: m.KnowledgeBasePanel })),
);
const CommandPaletteModal = lazy(() =>
  import('../CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal })),
);
const Fm27BinaryCalibrationLab = lazy(() =>
  import('../Fm27BinaryCalibrationLab').then((m) => ({
    default: m.Fm27BinaryCalibrationLab,
  })),
);
const FindSimilarReplacementsDrawer = lazy(() =>
  import('../recruitment/FindSimilarReplacementsDrawer').then((m) => ({
    default: m.FindSimilarReplacementsDrawer,
  })),
);
const ScoutTargetDetailModal = lazy(() =>
  import('../ScoutTargetDetailModal').then((m) => ({
    default: m.ScoutTargetDetailModal,
  })),
);
const ReplacementCompareOverlay = lazy(() =>
  import('../recruitment/ReplacementCompareOverlay').then((m) => ({
    default: m.ReplacementCompareOverlay,
  })),
);

export interface AppOverlaysProps {
  activeTab: ActiveTab;
  mobileHomeOpen: boolean;
  hubPanel: HubPanel;
  isKeyboardOpen: boolean;
  showMoreSheet: boolean;
  showShareModal: boolean;
  shareModalInitialKind?: ReportKind;
  showKnowledgeBase: boolean;
  knowledgeBaseQuery?: string;
  showCommandPalette: boolean;
  calibrationLabOpen: boolean;
  calibrationLabTab: CalibrationLabTab;
  selectedPlayer: PlayerRecord | null;
  selectedStaff: StaffRecord | null;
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
  feedbackMessage: FeedbackMessage | null;
  confirmResetPending: boolean;
  resetStatusMessage?: string;
  onCancelResetMemory?: (options?: { restoreFocus?: boolean; silent?: boolean }) => void;
  isRestoredFromMemory: boolean;
  backgroundSyncStatus: BackgroundSyncStatus | null;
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
  usageSignalsEnabled: boolean;
  onToggleUsageSignals: () => void;
  developerDiagnosticsEnabled: boolean;
  onToggleDeveloperDiagnostics: () => void;
  onSetMoreOpen: (open: boolean) => void;
  onSetShareOpen: (open: boolean) => void;
  onSetKnowledgeBaseOpen: (open: boolean) => void;
  onSetCommandPaletteOpen: (open: boolean) => void;
  onSetCalibrationLabOpen: (open: boolean) => void;
  onSetSelectedPlayer: (player: PlayerRecord | null) => void;
  onSetSelectedStaff: (staff: StaffRecord | null) => void;
  onSelectTab: (tab: ActiveTab, panel?: HubPanel | TacticsPanel) => void;
  onOpenMobileHome: () => void;
  onOpenMobileSection: (tab: ActiveTab, hubPanel?: HubPanel) => void;
  onScrollToTop: () => void;
  onExportBackup: () => void;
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
  onDismissToast: (id: number) => void;
  onToast: (message: string, tone?: FeedbackTone) => void;
  onTrackPlayer: (player: PlayerRecord) => void;
  onToggleTrack: ComponentProps<typeof PlayerDetailModal>['onToggleTrack'];
  onAddToShortlist: ComponentProps<typeof PlayerDetailModal>['onAddToShortlist'];
  onOpenRecentView: (href: string) => void;
  onChangeShape: (shape: FormationPresetKey) => void;
  onDictionaryChanged: () => void;
}

export function AppOverlays(props: AppOverlaysProps) {
  const {
    activeTab,
    mobileHomeOpen,
    hubPanel,
    isKeyboardOpen,
    showMoreSheet,
    showShareModal,
    shareModalInitialKind = 'squad',
    showKnowledgeBase,
    knowledgeBaseQuery = '',
    showCommandPalette,
    calibrationLabOpen,
    calibrationLabTab,
    selectedPlayer,
    selectedStaff,
    shortlistUpgrades = [],
    onOpenShortlistTarget,
    onFindSimilar,
    findSimilarPlayer = null,
    onCloseFindSimilar,
    similarCandidates = [],
    shortlistAdviceByUid,
    selectedShortlistTarget = null,
    onCloseShortlistTarget,
    compareReplacement = null,
    onCompareReplacement,
    onCloseCompareReplacement,
    onToggleTrackTarget,
    feedbackMessage,
    confirmResetPending,
    resetStatusMessage = '',
    onCancelResetMemory,
    isRestoredFromMemory,
    backgroundSyncStatus,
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
    customSlots = [],
    activePresetName,
    activePresetMentality,
    activePresetTeamInstructions,
    selectedSavedTacticIndex = 0,
    recentViews,
    hasLoadedSave,
    hasBackupableData,
    usageSignalsEnabled,
    onToggleUsageSignals,
    developerDiagnosticsEnabled,
    onToggleDeveloperDiagnostics,
    onSetMoreOpen,
    onSetShareOpen,
    onSetKnowledgeBaseOpen,
    onSetCommandPaletteOpen,
    onSetCalibrationLabOpen,
    onSetSelectedPlayer,
    onSetSelectedStaff,
    onSelectTab,
    onOpenMobileHome,
    onOpenMobileSection,
    onScrollToTop,
    onExportBackup,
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
    onDismissToast,
    onToast,
    onTrackPlayer,
    onToggleTrack,
    onAddToShortlist,
    onOpenRecentView,
    onChangeShape,
    onDictionaryChanged,
  } = props;

  void isKeyboardOpen;
  void backgroundSyncStatus;
  void onScrollToTop;

  return (
    <>
      {/* Slide-Up Mobile Quick-Switcher Drawer (opened from top-left Menu button; zero bottom tab bar) */}
      {showMoreSheet && (
        <OverlayBoundary
          scopeLabel="Quick Switcher"
          size="compact"
          onClose={() => onSetMoreOpen(false)}
        >
          <MobileMoreSheet
            isOpen={showMoreSheet}
            onClose={() => onSetMoreOpen(false)}
            activeTab={activeTab}
            mobileHomeOpen={mobileHomeOpen}
            hubPanel={hubPanel}
            onSelectSecondaryTab={(tab) => onSelectTab(tab)}
            onSelectAnyTab={(tab) => onSelectTab(tab)}
            onOpenHome={onOpenMobileHome}
            onOpenMobileSection={onOpenMobileSection}
            onOpenKnowledgeBase={() => onSetKnowledgeBaseOpen(true)}
            matchesCount={matches.length}
            staffCount={staff.length}
            playersCount={players.length}
            hasLoadedSave={hasLoadedSave}
            hasBackupableData={hasBackupableData}
            usageSignalsEnabled={usageSignalsEnabled}
            onToggleUsageSignals={onToggleUsageSignals}
            developerDiagnosticsEnabled={developerDiagnosticsEnabled}
            onToggleDeveloperDiagnostics={onToggleDeveloperDiagnostics}
            clubName={clubName}
            saveDate={saveDate}
            isOnline={pwa.isOnline}
            isRestoredFromMemory={isRestoredFromMemory}
            isInstalled={pwa.isInstalled}
            canPromptInstall={pwa.canPromptInstall}
            isIosSafari={pwa.isIosSafari}
            updateAvailable={pwa.updateAvailable}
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
            onOpenShare={() => onSetShareOpen(true)}
            onRequestRestore={onRequestRestore}
            isImportingBackup={isImportingBackup}
            confirmResetPending={confirmResetPending}
            resetStatusMessage={resetStatusMessage}
            onCancelResetMemory={onCancelResetMemory}
            onResetMemory={() => {
              void onClearMemory();
            }}
            onResetHubAccessToken={onResetHubAccessToken}
          />
        </OverlayBoundary>
      )}

      {/* Share & export sheet (lazy-loaded when opened) */}
      {showShareModal && (
        <OverlayBoundary
          scopeLabel="Share & Export"
          size="md"
          onClose={() => onSetShareOpen(false)}
        >
          <ShareReportModal
            isOpen={showShareModal}
            onClose={() => onSetShareOpen(false)}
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
            onToast={onToast}
          />
        </OverlayBoundary>
      )}

      {/* Global Floating Toast Notification */}
      <FeedbackToast message={feedbackMessage} onDismiss={onDismissToast} />

      {/* Global Modals & Drawers */}
      {selectedPlayer && (
        <OverlayBoundary
          scopeLabel="Player Profile"
          size="lg"
          onClose={() => onSetSelectedPlayer(null)}
        >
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
            onClose={() => onSetSelectedPlayer(null)}
            onAddRecruitment={onTrackPlayer}
            onToggleTrack={onToggleTrack}
            onAddToShortlist={onAddToShortlist}
          />
        </OverlayBoundary>
      )}

      {selectedStaff && (
        <OverlayBoundary
          scopeLabel="Staff Profile"
          size="md"
          onClose={() => onSetSelectedStaff(null)}
        >
          <StaffDetailModal
            staff={selectedStaff}
            staffList={staff}
            onSelectStaff={onSetSelectedStaff}
            onClose={() => onSetSelectedStaff(null)}
          />
        </OverlayBoundary>
      )}

      {showKnowledgeBase && (
        <OverlayBoundary
          scopeLabel="FM27 Knowledge Base"
          size="drawer"
          onClose={() => onSetKnowledgeBaseOpen(false)}
        >
          <KnowledgeBasePanel
            isOpen={showKnowledgeBase}
            onClose={() => onSetKnowledgeBaseOpen(false)}
            players={players}
            initialQuery={knowledgeBaseQuery}
            saveMeta={hydratedFmSave?.decodedPayload?.meta ?? null}
          />
        </OverlayBoundary>
      )}

      {showCommandPalette && (
        <OverlayBoundary
          scopeLabel="Command Palette"
          size="palette"
          onClose={() => onSetCommandPaletteOpen(false)}
        >
          <CommandPaletteModal
            isOpen={showCommandPalette}
            onClose={() => onSetCommandPaletteOpen(false)}
            players={players}
            staff={staff}
            saveDate={saveDate}
            scoutTargets={
              hydratedFmSave?.recruitmentTargets ??
              hydratedFmSave?.decodedPayload?.recruitmentTargets ??
              []
            }
            activeShape={activeShape}
            onSelectTab={onSelectTab}
            onSelectPlayer={onSetSelectedPlayer}
            onSelectStaff={onSetSelectedStaff}
            recentViews={recentViews}
            onOpenRecentView={onOpenRecentView}
            onChangeShape={(shape) => {
              onChangeShape(shape);
              onToast(`Switched active formation to ${shape}`);
            }}
            onOpenKnowledgeBase={() => onSetKnowledgeBaseOpen(true)}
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
            isRestoring={isImportingBackup}
            isExporting={isExportingBackup}
            onConfirm={onConfirmBackupRestore}
            onExportFirst={onExportBackup}
            onCancel={onCancelBackupRestore}
          />
        </OverlayBoundary>
      )}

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
          onClose={() => onSetCalibrationLabOpen(false)}
        >
          <Fm27BinaryCalibrationLab
            isOpen={calibrationLabOpen}
            initialTab={calibrationLabTab}
            decodedPayload={hydratedFmSave?.decodedPayload ?? null}
            players={players}
            onClose={() => onSetCalibrationLabOpen(false)}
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
            squadPlayers={players}
            divisionBenchmarks={hydratedFmSave?.divisionBenchmarks ?? null}
            lastMatchTactic={liveLastMatchTactic ?? hydratedFmSave?.lastMatchTactic ?? null}
            governance={liveGovernance ?? hydratedFmSave?.governance ?? null}
            isTracked={isScoutTargetTracked(trackedTargets, {
              uid: selectedShortlistTarget.uid,
              name: selectedShortlistTarget.name,
            })}
            onToggleTrack={(target) => onToggleTrackTarget?.(target)}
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
