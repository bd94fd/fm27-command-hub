import React, { useId, useMemo } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { createRetryableLazy } from '../../utils/lazyModuleCache';
import { LazyBoundary } from '../LazyBoundary';
import { RotateCcw } from 'lucide-react';
import type { PlayerRecord, ShortlistRecord } from '../../types/fm27';
import { PrimaryButton } from '../ui/PrimaryButton';
import type {
  ClubGovernanceState,
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
} from '../../types/fmSave';
import type { TransferActionVerdict } from '../../utils/transferAudit';
import {
  AvailabilityFilter,
  EnrichedSquadRow,
  PositionGroupFilter,
  SquadAttributeFilterRule,
  SquadColumnId,
  SquadNumericRangeFilters,
  SquadRoleMatchMode,
  SquadSortKey,
  SquadSummaryStats,
  SquadUnitFilter,
  SquadViewPreset,
  SquadViewPresetId,
} from '../../utils/squadViewHelpers';
import type { ListDisplayMode } from './squadTableConfig';
import { SquadListToolbar } from './SquadListToolbar';
import { SquadFilterDrawer } from './SquadFilterDrawer';
import { SquadActiveFilterChips } from './SquadActiveFilterChips';
import { SquadColumnsPicker } from './SquadColumnsPicker';
import { SquadSummaryStrip } from './SquadSummaryStrip';
import { SquadStatsNotice } from './SquadStatsNotice';
import { SquadCardsList } from './SquadCardsList';
import { SquadDataTable } from './SquadDataTable';
import { ListWindowFooter } from '../ui/ListWindowFooter';
import { nextWindowLimit } from '../../utils/listWindow';
import { useRowSelection } from '../../hooks/useRowSelection';
import { runTrackedReportExport } from '../../utils/telemetry';

const BulkSelectionBar = createRetryableLazy(
  () =>
    import('../BulkSelectionBar').then((m) => ({
      default: m.BulkSelectionBar,
    })),
  'SquadListView:BulkSelectionBar',
);
import { useCompareTrayActions } from '../../context/CompareTrayContext';
import { buildCompareTargetFromSquadPlayer } from '../../utils/recruitmentHelpers';
import { feedback } from '../../utils/feedbackBus';

interface SquadListViewProps {
  youthReservesCount: number;
  firstTeamCount: number;
  players: PlayerRecord[];
  squadUnitFilter: SquadUnitFilter;
  setSquadUnitFilter: Dispatch<SetStateAction<SquadUnitFilter>>;
  activePresetId: SquadViewPresetId;
  setActivePresetId: Dispatch<SetStateAction<SquadViewPresetId>>;
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  sortBy: SquadSortKey;
  sortDir: 'asc' | 'desc';
  setSortDir: Dispatch<SetStateAction<'asc' | 'desc'>>;
  handleSortSelect: (nextKey: SquadSortKey) => void;
  filtersOpen: boolean;
  setFiltersOpen: Dispatch<SetStateAction<boolean>>;
  columnsOpen: boolean;
  setColumnsOpen: Dispatch<SetStateAction<boolean>>;
  activeSecondaryFilterCount: number;
  hasCustomColumnsForPreset: boolean;
  displayMode: ListDisplayMode;
  setDisplayMode: Dispatch<SetStateAction<ListDisplayMode>>;
  setDisplayManuallySet: Dispatch<SetStateAction<boolean>>;
  posFilter: PositionGroupFilter;
  setPosFilter: Dispatch<SetStateAction<PositionGroupFilter>>;
  statusFilter: string;
  setStatusFilter: Dispatch<SetStateAction<string>>;
  availabilityFilter: AvailabilityFilter;
  setAvailabilityFilter: Dispatch<SetStateAction<AvailabilityFilter>>;
  availableExpiryYears: string[];
  expiryYearFilter: string;
  setExpiryYearFilter: Dispatch<SetStateAction<string>>;
  numericRanges: SquadNumericRangeFilters;
  setNumericRanges: Dispatch<SetStateAction<SquadNumericRangeFilters>>;
  ipRoleFilter: string;
  setIpRoleFilter: Dispatch<SetStateAction<string>>;
  oopRoleFilter: string;
  setOopRoleFilter: Dispatch<SetStateAction<string>>;
  roleMatchMode: SquadRoleMatchMode;
  setRoleMatchMode: Dispatch<SetStateAction<SquadRoleMatchMode>>;
  roleFitMinPct: number;
  setRoleFitMinPct: Dispatch<SetStateAction<number>>;
  attributeRules: SquadAttributeFilterRule[];
  setAttributeRules: Dispatch<SetStateAction<SquadAttributeFilterRule[]>>;
  handleResetFilters: () => void;
  activePreset: SquadViewPreset;
  handleResetPresetColumns: () => void;
  activeColumns: SquadColumnId[];
  handleToggleColumn: (colId: SquadColumnId) => void;
  summary: SquadSummaryStats;
  showStatsNotice: boolean;
  statsNoticeMode: 'fast_sync' | 'preseason' | 'unavailable' | 'squad_view';
  onRequestImport?: () => void;
  onRequestFullSync?: () => void;
  filteredRows: EnrichedSquadRow[];
  visibleRows: EnrichedSquadRow[];
  onSelectPlayer?: (player: PlayerRecord) => void;
  onComparePlayer?: (player: PlayerRecord) => void;
  divisionBenchmarks: DivisionBenchmarks | null;
  lastMatchTactic: LastMatchTacticBlueprint | null;
  governance: ClubGovernanceState | null;
  transferVerdictById: Map<string, TransferActionVerdict>;
  cardMetricColumns: SquadColumnId[];
  handleHeaderSortClick: (nextKey: SquadSortKey) => void;
  setVisibleRowLimit: Dispatch<SetStateAction<number>>;
  clubName?: string;
  shortlists?: ShortlistRecord[];
  onCreateShortlist?: (
    name: string,
    description: string,
    initialPlayerIds?: readonly string[],
  ) => void;
  onAddPlayersToShortlist?: (shortlistId: string, playerIds: readonly string[]) => void;
}

const EMPTY_SHORTLISTS: ShortlistRecord[] = [];

const SquadListViewInner: React.FC<SquadListViewProps> = ({
  youthReservesCount,
  firstTeamCount,
  players,
  squadUnitFilter,
  setSquadUnitFilter,
  activePresetId,
  setActivePresetId,
  search,
  setSearch,
  sortBy,
  sortDir,
  setSortDir,
  handleSortSelect,
  filtersOpen,
  setFiltersOpen,
  columnsOpen,
  setColumnsOpen,
  activeSecondaryFilterCount,
  hasCustomColumnsForPreset,
  displayMode,
  setDisplayMode,
  setDisplayManuallySet,
  posFilter,
  setPosFilter,
  statusFilter,
  setStatusFilter,
  availabilityFilter,
  setAvailabilityFilter,
  availableExpiryYears,
  expiryYearFilter,
  setExpiryYearFilter,
  numericRanges,
  setNumericRanges,
  ipRoleFilter,
  setIpRoleFilter,
  oopRoleFilter,
  setOopRoleFilter,
  roleMatchMode,
  setRoleMatchMode,
  roleFitMinPct,
  setRoleFitMinPct,
  attributeRules,
  setAttributeRules,
  handleResetFilters,
  activePreset,
  handleResetPresetColumns,
  activeColumns,
  handleToggleColumn,
  summary,
  showStatsNotice,
  statsNoticeMode,
  onRequestImport,
  onRequestFullSync,
  filteredRows,
  visibleRows,
  onSelectPlayer,
  onComparePlayer,
  divisionBenchmarks,
  lastMatchTactic,
  governance,
  transferVerdictById,
  cardMetricColumns,
  handleHeaderSortClick,
  setVisibleRowLimit,
  clubName,
  shortlists = EMPTY_SHORTLISTS,
  onCreateShortlist,
  onAddPlayersToShortlist,
}) => {
  const selection = useRowSelection();
  const compareTray = useCompareTrayActions();
  const filtersPanelId = useId();
  const columnsPanelId = useId();

  const visibleRowIds = useMemo(() => visibleRows.map((row) => row.player.id), [visibleRows]);
  const selectedPlayers = useMemo(
    () =>
      filteredRows
        .filter((row) => selection.selectedIds.has(row.player.id))
        .map((row) => row.player),
    [filteredRows, selection.selectedIds],
  );

  const handleExportFilteredCsv = async () => {
    if (filteredRows.length === 0) return;
    const outcome = await runTrackedReportExport(
      {
        reportKind: 'squad',
        format: 'csv',
        scope: 'squad_list.csv_export',
        failureStage: 'download',
        prepareStage: 'prepare',
        message: 'Filtered squad CSV download failed',
        prepareMessage: 'Filtered squad CSV export module load failed',
      },
      async () => {
        const [{ buildFilteredSquadCsv, buildSluggedCsvFileName }, { downloadTextFile }] =
          await Promise.all([
            import('../../utils/reportExport'),
            import('../../utils/reportDelivery'),
          ]);
        const csv = buildFilteredSquadCsv(filteredRows.map((row) => row.player));
        const filename = buildSluggedCsvFileName('fm27-squad-filtered', clubName);
        return downloadTextFile(filename, csv);
      },
    );
    if (outcome.ok) {
      feedback.success(
        `Exported ${filteredRows.length} ${filteredRows.length === 1 ? 'player' : 'players'} to CSV`,
      );
    } else if (outcome.stage === 'prepare') {
      feedback.error('Could not load CSV export tools. Check your connection and try again.');
    } else {
      feedback.error('Could not download CSV in this browser.');
    }
  };

  const handleExportSelectedCsv = async () => {
    if (selectedPlayers.length === 0) return;
    const outcome = await runTrackedReportExport(
      {
        reportKind: 'squad',
        format: 'csv',
        scope: 'squad_list.csv_export',
        failureStage: 'download',
        prepareStage: 'prepare',
        message: 'Selected squad CSV download failed',
        prepareMessage: 'Selected squad CSV export module load failed',
      },
      async () => {
        const [{ buildFilteredSquadCsv, buildSluggedCsvFileName }, { downloadTextFile }] =
          await Promise.all([
            import('../../utils/reportExport'),
            import('../../utils/reportDelivery'),
          ]);
        const csv = buildFilteredSquadCsv(selectedPlayers);
        const filename = buildSluggedCsvFileName('fm27-squad-selected', clubName);
        return downloadTextFile(filename, csv);
      },
    );
    if (outcome.ok) {
      feedback.success(
        `Exported ${selectedPlayers.length} selected ${selectedPlayers.length === 1 ? 'player' : 'players'} to CSV`,
      );
    } else if (outcome.stage === 'prepare') {
      feedback.error('Could not load CSV export tools. Check your connection and try again.');
    } else {
      feedback.error('Could not download CSV in this browser.');
    }
  };

  const handleBulkAddToCompare = () => {
    let added = 0;
    let skippedFull = 0;
    for (const player of selectedPlayers) {
      const target = buildCompareTargetFromSquadPlayer(player, clubName);
      if (compareTray.isInTray(target.uid)) continue;
      const result = compareTray.toggle(target);
      if (result === 'added') added += 1;
      else if (result === 'full') skippedFull += 1;
    }
    if (added > 0 && skippedFull > 0) {
      feedback.info(`Added ${added} to Compare Tray (3-player maximum reached).`);
    } else if (added > 0) {
      feedback.success(`Added ${added} ${added === 1 ? 'player' : 'players'} to Compare Tray`);
    } else if (skippedFull > 0) {
      feedback.info('Compare tray holds up to 3 players — remove one first.');
    } else {
      feedback.info('Selected players are already in Compare Tray.');
    }
  };

  const handleBulkAddToShortlist = (shortlistId: string) => {
    if (!onAddPlayersToShortlist || selectedPlayers.length === 0) return;
    onAddPlayersToShortlist(
      shortlistId,
      selectedPlayers.map((player) => player.id),
    );
    selection.clear();
  };

  return (
    <div className="space-y-2">
      <SquadListToolbar
        youthReservesCount={youthReservesCount}
        firstTeamCount={firstTeamCount}
        players={players}
        squadUnitFilter={squadUnitFilter}
        setSquadUnitFilter={setSquadUnitFilter}
        activePresetId={activePresetId}
        setActivePresetId={setActivePresetId}
        search={search}
        setSearch={setSearch}
        sortBy={sortBy}
        sortDir={sortDir}
        setSortDir={setSortDir}
        handleSortSelect={handleSortSelect}
        filtersOpen={filtersOpen}
        setFiltersOpen={setFiltersOpen}
        filtersPanelId={filtersPanelId}
        columnsOpen={columnsOpen}
        setColumnsOpen={setColumnsOpen}
        columnsPanelId={columnsPanelId}
        activeSecondaryFilterCount={activeSecondaryFilterCount}
        hasCustomColumnsForPreset={hasCustomColumnsForPreset}
        displayMode={displayMode}
        setDisplayMode={setDisplayMode}
        setDisplayManuallySet={setDisplayManuallySet}
        onExportCsv={handleExportFilteredCsv}
        filteredCount={filteredRows.length}
        activeColumnCount={activeColumns.length}
        summarySlot={
          <SquadSummaryStrip
            summary={summary}
            availabilityFilter={availabilityFilter}
            setAvailabilityFilter={setAvailabilityFilter}
          />
        }
      />

      <SquadFilterDrawer
        panelId={filtersPanelId}
        filtersOpen={filtersOpen}
        posFilter={posFilter}
        setPosFilter={setPosFilter}
        statusFilter={statusFilter}
        setStatusFilter={setStatusFilter}
        availabilityFilter={availabilityFilter}
        setAvailabilityFilter={setAvailabilityFilter}
        availableExpiryYears={availableExpiryYears}
        expiryYearFilter={expiryYearFilter}
        setExpiryYearFilter={setExpiryYearFilter}
        numericRanges={numericRanges}
        setNumericRanges={setNumericRanges}
        ipRoleFilter={ipRoleFilter}
        setIpRoleFilter={setIpRoleFilter}
        oopRoleFilter={oopRoleFilter}
        setOopRoleFilter={setOopRoleFilter}
        roleMatchMode={roleMatchMode}
        setRoleMatchMode={setRoleMatchMode}
        roleFitMinPct={roleFitMinPct}
        setRoleFitMinPct={setRoleFitMinPct}
        attributeRules={attributeRules}
        setAttributeRules={setAttributeRules}
        activeSecondaryFilterCount={activeSecondaryFilterCount}
        search={search}
        handleResetFilters={handleResetFilters}
      />

      <SquadColumnsPicker
        panelId={columnsPanelId}
        columnsOpen={columnsOpen}
        activePreset={activePreset}
        hasCustomColumnsForPreset={hasCustomColumnsForPreset}
        handleResetPresetColumns={handleResetPresetColumns}
        activeColumns={activeColumns}
        handleToggleColumn={handleToggleColumn}
      />

      <SquadActiveFilterChips
        search={search}
        setSearch={setSearch}
        posFilter={posFilter}
        setPosFilter={setPosFilter}
        statusFilter={statusFilter}
        setStatusFilter={setStatusFilter}
        availabilityFilter={availabilityFilter}
        setAvailabilityFilter={setAvailabilityFilter}
        expiryYearFilter={expiryYearFilter}
        setExpiryYearFilter={setExpiryYearFilter}
        numericRanges={numericRanges}
        setNumericRanges={setNumericRanges}
        ipRoleFilter={ipRoleFilter}
        setIpRoleFilter={setIpRoleFilter}
        oopRoleFilter={oopRoleFilter}
        setOopRoleFilter={setOopRoleFilter}
        roleMatchMode={roleMatchMode}
        roleFitMinPct={roleFitMinPct}
        attributeRules={attributeRules}
        setAttributeRules={setAttributeRules}
      />

      <SquadStatsNotice
        showStatsNotice={showStatsNotice}
        statsNoticeMode={statsNoticeMode}
        onRequestImport={onRequestImport}
        onRequestFullSync={onRequestFullSync}
      />

      <div className="space-y-3">
        {filteredRows.length === 0 ? (
          <div className="py-10 text-center space-y-2 rounded-xl border border-slate-800 surface-recessed">
            <p className="text-xs font-semibold text-slate-300">
              No players match your current filters.
            </p>
            <PrimaryButton size="sm" onClick={handleResetFilters}>
              <RotateCcw className="w-3.5 h-3.5" />
              Clear Filters
            </PrimaryButton>
          </div>
        ) : displayMode === 'cards' ? (
          <SquadCardsList
            visibleRows={visibleRows}
            players={players}
            onSelectPlayer={onSelectPlayer}
            onComparePlayer={onComparePlayer}
            divisionBenchmarks={divisionBenchmarks}
            lastMatchTactic={lastMatchTactic}
            governance={governance}
            transferVerdictById={transferVerdictById}
            cardMetricColumns={cardMetricColumns}
            activePresetId={activePresetId}
            sortBy={sortBy}
            selectedIds={selection.selectedIds}
            onToggleSelect={selection.toggle}
          />
        ) : (
          <SquadDataTable
            activePreset={activePreset}
            activeColumns={activeColumns}
            sortBy={sortBy}
            sortDir={sortDir}
            handleHeaderSortClick={handleHeaderSortClick}
            visibleRows={visibleRows}
            onSelectPlayer={onSelectPlayer}
            selectedIds={selection.selectedIds}
            onToggleSelect={selection.toggle}
            onToggleSelectAll={selection.toggleAll}
            allSelected={selection.isAllSelected(visibleRowIds)}
            someSelected={selection.isIndeterminate(visibleRowIds)}
          />
        )}

        <ListWindowFooter
          visibleCount={visibleRows.length}
          totalCount={filteredRows.length}
          pageSize={35}
          itemLabel="players"
          className="pt-2 border-t border-slate-800"
          onShowMore={() =>
            setVisibleRowLimit((prev) => nextWindowLimit(prev, 35, filteredRows.length))
          }
          onShowAll={() => setVisibleRowLimit(filteredRows.length)}
        />
      </div>

      {selectedPlayers.length > 0 && (
        <LazyBoundary
          scopeLabel="Bulk Selection Bar"
          fallback={<span className="sr-only" aria-hidden="true" />}
        >
          <BulkSelectionBar
            surface="squad_list"
            selectedCount={selectedPlayers.length}
            onClear={selection.clear}
            shortlists={shortlists}
            onAddToShortlist={onAddPlayersToShortlist ? handleBulkAddToShortlist : undefined}
            onCreateShortlistAndAdd={
              onCreateShortlist
                ? (name, description) => {
                    onCreateShortlist(
                      name,
                      description,
                      selectedPlayers.map((player) => player.id),
                    );
                    selection.clear();
                  }
                : undefined
            }
            onBulkAddToCompare={handleBulkAddToCompare}
            onExportSelectedCsv={handleExportSelectedCsv}
          />
        </LazyBoundary>
      )}
    </div>
  );
};

export const SquadListView = React.memo(SquadListViewInner);
