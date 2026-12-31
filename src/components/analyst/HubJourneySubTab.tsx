/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useMemo } from 'react';
import { createRetryableLazy } from '../../utils/lazyModuleCache';
import { InlineLazyFallback, LazyBoundary } from '../LazyBoundary';
import type { MatchLogEntry, PlayerRecord } from '../../types/fm27';
import type { DeepJourneyReport } from '../../services/saveCache';
import type { DecodedFmSavePayload, HydratedSaveState } from '../../utils/fmSaveHydrator';
import type { ClubGovernanceState } from '../../types/fmSave';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { PersistedCustomSlot } from '../../services/fmStorage';
import type { SelectTabHandler } from '../../utils/navigationUrl';

const LeagueReportPanel = createRetryableLazy(
  () =>
    import('../LeagueReportPanel').then((m) => ({
      default: m.LeagueReportPanel,
    })),
  'HubJourneySubTab:LeagueReportPanel',
);
const SaveSnapshotDiffPanel = createRetryableLazy(
  () =>
    import('../SaveSnapshotDiffPanel').then((m) => ({
      default: m.SaveSnapshotDiffPanel,
    })),
  'SaveSnapshotDiffPanel',
);
const SeasonRecapAwardsCard = createRetryableLazy(
  () =>
    import('../SeasonRecapAwardsCard').then((m) => ({
      default: m.SeasonRecapAwardsCard,
    })),
  'SeasonRecapAwardsCard',
);
const SaveChroniclePanel = createRetryableLazy(
  () =>
    import('../SaveChroniclePanel').then((m) => ({
      default: m.SaveChroniclePanel,
    })),
  'SaveChroniclePanel',
);

export interface HubJourneySubTabProps {
  clubName?: string;
  decodedSavePayload: DecodedFmSavePayload | null;
  hydratedFmSave?: HydratedSaveState | null;
  liveGovernance: ClubGovernanceState | null;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  hasLoadedSave: boolean;
  effectiveIsDemoMode: boolean;
  snapshotResetNonce: number;
  snapshotHistoryRevision: number;
  onRequestFullSync?: () => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onJourneyReportChange?: (report: DeepJourneyReport | null) => void;
  onSnapshotHistoryMutated?: () => void;
  onAskAnalyst: (prompt: string, autoSubmit?: boolean) => void;
  onOpenShortlist?: () => void;
  onNavigate?: SelectTabHandler;
  onRequestImport: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
}

export const HubJourneySubTab: React.FC<HubJourneySubTabProps> = ({
  clubName,
  decodedSavePayload,
  hydratedFmSave,
  liveGovernance,
  players,
  matches,
  hasLoadedSave,
  effectiveIsDemoMode,
  snapshotResetNonce,
  snapshotHistoryRevision,
  onRequestFullSync,
  onSelectPlayer,
  onJourneyReportChange,
  onSnapshotHistoryMutated,
  onAskAnalyst,
  onOpenShortlist,
  onNavigate,
  onRequestImport,
  onTrySampleClub,
  isLoadingSampleClub,
}) => {
  const meta = decodedSavePayload?.meta;
  const finances = decodedSavePayload?.finances ?? null;
  const resolvedClubName = meta?.clubName || clubName || 'Your Club';
  const saveDate = hydratedFmSave?.saveDateLabel || '--';
  const runwayStatus = hydratedFmSave?.financialRunway?.status;
  const runwayLabel = runwayStatus ? `Runway: ${runwayStatus}` : null;
  const refreshToken = `${hydratedFmSave?.saveDateLabel || ''}-${players.length}-${snapshotResetNonce}-${snapshotHistoryRevision}`;
  const handleOpenRecruitment = useCallback(() => {
    onNavigate?.('recruitment');
  }, [onNavigate]);
  const openRecruitment = onNavigate ? handleOpenRecruitment : undefined;
  const handleAskAnalystForDiff = useCallback(
    (prompt: string) => {
      onAskAnalyst(prompt, true);
    },
    [onAskAnalyst],
  );
  const openConquestDex = useMemo(
    () =>
      onNavigate
        ? () => onNavigate({ tab: 'matches', panel: 'matches', focus: 'conquest-dex' })
        : undefined,
    [onNavigate],
  );

  return (
    <>
      <LazyBoundary
        key={snapshotResetNonce}
        scopeLabel="Season Recap"
        fallback={<InlineLazyFallback label="Season Recap" tall />}
      >
        <SeasonRecapAwardsCard
          clubName={resolvedClubName}
          saveDate={saveDate}
          players={players}
          matches={matches}
          loansOut={hydratedFmSave?.loansOut ?? null}
          leagueStanding={decodedSavePayload?.leagueStanding ?? null}
          bankBalance={finances?.balance ?? null}
          finances={finances}
          governance={liveGovernance ?? decodedSavePayload?.governance ?? null}
          divisionBenchmarks={
            hydratedFmSave?.divisionBenchmarks ?? decodedSavePayload?.divisionBenchmarks ?? null
          }
          competitionRules={hydratedFmSave?.competitionRules ?? null}
          runwayLabel={runwayLabel}
          tacticFormation={hydratedFmSave?.lastMatchTactic?.inPossessionFormation ?? null}
          isDemoMode={effectiveIsDemoMode}
          isFastSync={Boolean(hydratedFmSave?.fastSync)}
          onRequestFullSync={onRequestFullSync}
          onRequestImport={onRequestImport}
          onSelectPlayer={onSelectPlayer}
          onAskAnalyst={onAskAnalyst}
          onOpenConquestDex={openConquestDex}
        />
      </LazyBoundary>
      {hasLoadedSave && (
        <LazyBoundary
          scopeLabel="Save Chronicle"
          fallback={<InlineLazyFallback label="Save Chronicle" tall />}
        >
          <SaveChroniclePanel
            clubName={resolvedClubName}
            saveDate={saveDate}
            players={players}
            matches={matches}
            leagueStanding={decodedSavePayload?.leagueStanding ?? null}
            bankBalance={finances?.balance ?? null}
            runwayLabel={runwayLabel}
            isFastSync={Boolean(hydratedFmSave?.fastSync)}
            refreshToken={refreshToken}
          />
        </LazyBoundary>
      )}
      <LazyBoundary scopeLabel="Save Diff" fallback={<InlineLazyFallback label="Save Diff" tall />}>
        <SaveSnapshotDiffPanel
          refreshToken={refreshToken}
          liveMatches={matches}
          leagueStandingRows={decodedSavePayload?.leagueStanding?.rows ?? null}
          isFastSync={Boolean(hydratedFmSave?.fastSync)}
          activeBuild={meta?.patchCompatibility?.detectedBuild ?? meta?.build ?? null}
          liveBoardObjectives={(liveGovernance ?? decodedSavePayload?.governance)?.boardObjectives}
          activeClubName={meta?.clubName ?? clubName ?? null}
          onJourneyReportChange={onJourneyReportChange}
          onSnapshotHistoryMutated={onSnapshotHistoryMutated}
          onAskAnalyst={handleAskAnalystForDiff}
          onOpenShortlist={onOpenShortlist ?? openRecruitment}
          onRequestImport={onRequestImport}
          onTrySampleClub={onTrySampleClub}
          isLoadingSampleClub={isLoadingSampleClub}
        />
      </LazyBoundary>
    </>
  );
};

export interface HubLeagueSubTabProps {
  clubName?: string;
  decodedSavePayload: DecodedFmSavePayload | null;
  hydratedFmSave?: HydratedSaveState | null;
  players: PlayerRecord[];
  customSlots: PersistedCustomSlot[];
  snapshotResetNonce: number;
  leagueRelegatedClubsCount: number;
  onOpenRelegatedRaids?: () => void;
  onNavigate?: SelectTabHandler;
  onAskAnalyst: (prompt: string) => void;
  onRequestImport: () => void;
  onRequestFullSync?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  trackedTargets?: RecruitmentTarget[];
  shortlistOverlayTargets?: RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => boolean | void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
}

export const HubLeagueSubTab: React.FC<HubLeagueSubTabProps> = React.memo(
  ({
    clubName,
    decodedSavePayload,
    hydratedFmSave,
    players,
    customSlots,
    snapshotResetNonce,
    leagueRelegatedClubsCount,
    onOpenRelegatedRaids,
    onNavigate,
    onAskAnalyst,
    onRequestImport,
    onRequestFullSync,
    onTrySampleClub,
    isLoadingSampleClub,
    trackedTargets,
    shortlistOverlayTargets,
    onToggleTrackTarget,
    onOpenShortlistTarget,
    onSelectPlayer,
  }) => {
    const startingXiIds = useMemo(
      () => customSlots.map((slot) => slot.playerId).filter((id): id is string => Boolean(id)),
      [customSlots],
    );
    const handleFallbackRelegatedRaids = useCallback(() => {
      onNavigate?.('recruitment');
    }, [onNavigate]);

    return (
      <LeagueReportPanel
        key={snapshotResetNonce}
        clubName={decodedSavePayload?.meta?.clubName || clubName || 'Your Club'}
        clubUid={decodedSavePayload?.clubUid ?? null}
        players={players}
        leagueStanding={decodedSavePayload?.leagueStanding ?? null}
        divisionBenchmarks={hydratedFmSave?.divisionBenchmarks ?? null}
        crossLeagueValueIndex={
          hydratedFmSave?.crossLeagueValueIndex ?? decodedSavePayload?.crossLeagueValueIndex ?? null
        }
        upcomingFixtures={decodedSavePayload?.upcomingFixtures ?? null}
        competitionRules={hydratedFmSave?.competitionRules ?? null}
        startingXiIds={startingXiIds}
        agreedDeals={hydratedFmSave?.agreedDeals ?? decodedSavePayload?.agreedDeals ?? null}
        wagePayrollWeekly={decodedSavePayload?.finances?.wagePayrollWeekly ?? null}
        wageBudgetWeekly={decodedSavePayload?.finances?.wageBudgetWeekly ?? null}
        saveDate={hydratedFmSave?.saveDateLabel ?? null}
        relegatedClubsCount={leagueRelegatedClubsCount}
        onOpenRelegatedRaids={
          onOpenRelegatedRaids ?? (onNavigate ? handleFallbackRelegatedRaids : undefined)
        }
        onAskAnalyst={onAskAnalyst}
        onRequestImport={onRequestImport}
        isFastSync={Boolean(hydratedFmSave?.fastSync)}
        onRequestFullSync={onRequestFullSync}
        onTrySampleClub={onTrySampleClub}
        isLoadingSampleClub={isLoadingSampleClub}
        trackedTargets={trackedTargets}
        shortlistOverlayTargets={shortlistOverlayTargets}
        onToggleTrackTarget={onToggleTrackTarget}
        onOpenShortlistTarget={onOpenShortlistTarget}
        onSelectPlayer={onSelectPlayer}
      />
    );
  },
);
HubLeagueSubTab.displayName = 'HubLeagueSubTab';
