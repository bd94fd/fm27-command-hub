import React, { useEffect, useId, useMemo, useState } from 'react';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { ListWindowFooter } from '../ui/ListWindowFooter';
import { CHART_COLORS } from '../../design/chartTokens';
import type { SemanticTone } from '../../design/statusTokens';
import type { MatchLogEntry } from '../../types/fm27';
import { getTabPanelProps } from '../../hooks/useRovingTablist';
import { nextWindowLimit, takeLeadingWindow, takeTrailingWindow } from '../../utils/listWindow';
import {
  classifyMatchEntryBucket,
  deriveFootballSeasonLabel,
  extractMatchSeasons,
  formatCompetitionBucketTag,
  MatchCompetitionFilter,
  type MatchFormationFilter,
  type MatchVenueFilter,
  matchesEntryCompetitionFilter,
  matchesFormationFilter,
  matchesVenueFilter,
  parseScoreGoals,
} from '../../utils/matchScopeHelpers';
import {
  buildXgMomentumRankedRows,
  describeMatchXgVerdict,
  type ChartViewMode,
} from '../../utils/mobileChartHelpers';
import { ChartRankedListToggle, useCompactChartViewport } from '../ChartRankedListToggle';
import { ToggleButton } from '../ToggleButton';
import { ChartPointInspector } from './ChartPointInspector';
import { doesDateRangeSpanYears, formatShortChartDate } from './chartScaleHelpers';
import { formatDisplayDate } from '../../utils/dateFormat';
import { ResponsiveChartFrame } from './ResponsiveChartFrame';
import { captureEvent, type MatchLogSeasonScopeValue } from '../../utils/telemetry';

export interface MatchXgMomentumChartProps {
  matches: MatchLogEntry[];
  saveDate?: string;
  title?: string;
  controlledSeason?: string;
  onSeasonChange?: (season: string) => void;
  controlledScope?: MatchCompetitionFilter;
  onScopeChange?: (scope: MatchCompetitionFilter) => void;
  controlledVenue?: MatchVenueFilter;
  controlledFormation?: MatchFormationFilter;
  hideRankedListToggle?: boolean;
}

export const MatchXgMomentumChart: React.FC<MatchXgMomentumChartProps> = ({
  matches,
  saveDate,
  title = 'Match xG Momentum & Finishing Variance',
  controlledSeason,
  onSeasonChange,
  controlledScope,
  onScopeChange,
  controlledVenue = 'all',
  controlledFormation = 'all',
  hideRankedListToggle = false,
}) => {
  const isMobile = useCompactChartViewport();
  const viewTogglePrefix = useId();
  const [viewMode, setViewMode] = useState<ChartViewMode>('chart');
  const effectiveViewMode: ChartViewMode = hideRankedListToggle ? 'chart' : viewMode;

  const { seasons, currentSeason } = useMemo(
    () => extractMatchSeasons(matches, saveDate),
    [matches, saveDate],
  );

  const [internalSeason, setInternalSeason] = useState<string>('');
  const resolveSeasonScope = (season: string): MatchLogSeasonScopeValue =>
    season === 'ALL' ? 'all' : season === currentSeason ? 'current' : 'historical';

  const selectedSeason = controlledSeason ?? internalSeason;
  const activeSeason =
    selectedSeason && (selectedSeason === 'ALL' || seasons.includes(selectedSeason))
      ? selectedSeason
      : currentSeason;

  const seasonMatches = useMemo(() => {
    const chrono = [...matches].reverse();
    if (!activeSeason || activeSeason === 'ALL') return chrono;
    return chrono.filter((m) => deriveFootballSeasonLabel(m.date) === activeSeason);
  }, [matches, activeSeason]);

  const scopeCounts = useMemo(() => {
    let league = 0;
    let cup = 0;
    let friendly = 0;
    for (const m of seasonMatches) {
      const b = classifyMatchEntryBucket(m, seasonMatches);
      if (b === 'league') league += 1;
      else if (b === 'cup') cup += 1;
      else friendly += 1;
    }
    return {
      competitive: league + cup,
      league,
      cup,
      friendly,
      all: seasonMatches.length,
    };
  }, [seasonMatches]);

  const [internalScope, setInternalScope] = useState<MatchCompetitionFilter | null>(null);
  const scope = controlledScope ?? internalScope;
  const activeScope: MatchCompetitionFilter =
    scope ?? (scopeCounts.competitive > 0 ? 'competitive' : 'all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      seasonMatches.filter(
        (m) =>
          matchesEntryCompetitionFilter(m, activeScope, seasonMatches) &&
          matchesVenueFilter(m, controlledVenue) &&
          matchesFormationFilter(m, controlledFormation),
      ),
    [seasonMatches, activeScope, controlledVenue, controlledFormation],
  );

  const xgMatches = useMemo(
    () => filtered.filter((m) => typeof m.xGFor === 'number' && typeof m.xGAgainst === 'number'),
    [filtered],
  );

  const setSelectedSeason = (s: string) => {
    const changed = s !== activeSeason;
    setInternalSeason(s);
    if (onSeasonChange) {
      onSeasonChange(s);
    } else if (changed) {
      captureEvent('match_xg_momentum_interacted', {
        control: 'season',
        view_mode: effectiveViewMode,
        season_scope: resolveSeasonScope(s),
        competition: activeScope,
        match_count: xgMatches.length,
      });
    }
  };

  const setScope = (nextScope: MatchCompetitionFilter) => {
    const changed = nextScope !== activeScope;
    setInternalScope(nextScope);
    if (onScopeChange) {
      onScopeChange(nextScope);
    } else if (changed) {
      captureEvent('match_xg_momentum_interacted', {
        control: 'scope',
        view_mode: effectiveViewMode,
        season_scope: resolveSeasonScope(activeSeason),
        competition: nextScope,
        match_count: xgMatches.length,
      });
    }
  };

  const handleViewModeChange = (nextMode: ChartViewMode) => {
    if (nextMode === effectiveViewMode) return;
    setViewMode(nextMode);
    captureEvent('match_xg_momentum_interacted', {
      control: 'view_mode',
      view_mode: nextMode,
      season_scope: resolveSeasonScope(activeSeason),
      competition: activeScope,
      match_count: xgMatches.length,
    });
  };

  // Hundreds of plotted markers in a 350 px wide SVG overlap into noise and cost
  // thousands of nodes, so the chart draws a recent window. The list view and the
  // totals above still cover every match in scope.
  const plotLimit = isMobile ? 30 : 60;
  const plotMatches = useMemo(
    () => takeTrailingWindow(xgMatches, plotLimit),
    [xgMatches, plotLimit],
  );

  const rankedRows = useMemo(() => buildXgMomentumRankedRows(xgMatches), [xgMatches]);

  // The list view renders one card per match inside a fixed-height scroller, so a
  // long career would build hundreds of hidden rows. Show a page at a time.
  const [visibleRowLimit, setVisibleRowLimit] = useState(30);
  useEffect(() => {
    setVisibleRowLimit(30);
    setSelectedId(null);
  }, [activeSeason, activeScope, controlledVenue, controlledFormation]);
  const visibleRankedRows = useMemo(
    () => takeLeadingWindow(rankedRows, visibleRowLimit),
    [rankedRows, visibleRowLimit],
  );

  const totals = useMemo(() => {
    let gf = 0;
    let ga = 0;
    let xgf = 0;
    let xga = 0;
    let pts = 0;
    for (const m of filtered) {
      const [g1, g2] = parseScoreGoals(m.score);
      gf += g1;
      ga += g2;
      if (m.result === 'W') pts += 3;
      else if (m.result === 'D') pts += 1;
      if (typeof m.xGFor === 'number') xgf += m.xGFor;
      if (typeof m.xGAgainst === 'number') xga += m.xGAgainst;
    }
    return {
      gp: filtered.length,
      gf,
      ga,
      xgf,
      xga,
      xgDiff: xgf - xga,
      finishingDelta: gf - xgf,
      ppg: filtered.length > 0 ? pts / filtered.length : 0,
    };
  }, [filtered]);

  const selectedIndex = useMemo(() => {
    if (plotMatches.length === 0) return -1;
    const found = plotMatches.findIndex((m) => m.id === selectedId);
    return found >= 0 ? found : plotMatches.length - 1;
  }, [plotMatches, selectedId]);

  const selectedMatch = selectedIndex >= 0 ? plotMatches[selectedIndex] : null;

  const spansMultipleYears = useMemo(
    () => doesDateRangeSpanYears(plotMatches.map((m) => m.date)),
    [plotMatches],
  );

  if (matches.length === 0) {
    return null;
  }

  const dotR = isMobile ? 4.2 : 4;
  const selDotR = isMobile ? 6 : 5;
  const maxXg = Math.max(2.5, ...plotMatches.map((m) => Math.max(m.xGFor || 0, m.xGAgainst || 0)));
  const yCeiling = Math.ceil(maxXg * 2) / 2;

  const scopeTabs: Array<{ id: MatchCompetitionFilter; label: string; count: number }> = [
    { id: 'competitive', label: 'Competitive', count: scopeCounts.competitive },
    { id: 'league', label: 'League', count: scopeCounts.league },
    { id: 'cup', label: 'Cup', count: scopeCounts.cup },
    { id: 'friendly', label: 'Friendlies', count: scopeCounts.friendly },
    { id: 'all', label: 'All', count: scopeCounts.all },
  ];

  const verdictSemanticTone = (tone: 'emerald' | 'sky' | 'amber' | 'rose'): SemanticTone => {
    if (tone === 'emerald') return 'positive';
    if (tone === 'sky') return 'info';
    if (tone === 'amber') return 'warning';
    return 'critical';
  };

  const activeVenueLabel =
    controlledVenue === 'H' ? 'Home' : controlledVenue === 'A' ? 'Away' : null;
  const activeFormationLabel = controlledFormation !== 'all' ? controlledFormation : null;
  const emptyScopeSummary = [
    activeSeason === 'ALL' ? 'all seasons' : activeSeason,
    activeScope,
    activeVenueLabel,
    activeFormationLabel,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 sm:p-4 space-y-3 min-w-0">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <SectionHeading level={3} scale="card" className="text-white">
                {title}
              </SectionHeading>
              {activeSeason && activeSeason !== 'ALL' && (
                <span className="rounded-md border border-slate-700 surface-recessed px-1.5 py-0.5 font-mono type-meta font-semibold text-emerald-300">
                  {activeSeason}
                </span>
              )}
              {activeVenueLabel && (
                <StatusBadge tone="info" size="sm" className="font-mono">
                  {activeVenueLabel}
                </StatusBadge>
              )}
              {activeFormationLabel && (
                <StatusBadge tone="info" size="sm" className="font-mono">
                  {activeFormationLabel}
                </StatusBadge>
              )}
            </div>
            <p className="type-body text-slate-400 mt-0.5">
              {totals.gp} matches · {totals.ppg.toFixed(2)} PPG · xG{' '}
              <span className="font-mono tabular-nums text-emerald-300">
                {totals.xgf.toFixed(2)}
              </span>
              {' - '}
              <span className="font-mono tabular-nums text-rose-300">
                {totals.xga.toFixed(2)}
              </span>{' '}
              ({totals.xgDiff > 0 ? '+' : ''}
              {totals.xgDiff.toFixed(2)}) · Finishing{' '}
              <span
                className={`font-mono tabular-nums ${
                  totals.finishingDelta >= 0 ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {totals.finishingDelta > 0 ? '+' : ''}
                {totals.finishingDelta.toFixed(2)} vs xG
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!hideRankedListToggle && xgMatches.length >= 2 && (
              <ChartRankedListToggle
                idPrefix={viewTogglePrefix}
                mode={effectiveViewMode}
                onChange={handleViewModeChange}
                ariaLabel="Switch match xG momentum between chart and match list"
                listLabel="Match List"
                count={xgMatches.length}
              />
            )}
          </div>
        </div>

        {seasons.length > 1 && (
          <div className="flex flex-wrap items-center gap-1 type-meta">
            {seasons.map((s) => (
              <ToggleButton
                key={s}
                pressed={activeSeason === s}
                onClick={() => setSelectedSeason(s)}
                className={`min-h-[44px] desktop-shell:min-h-[30px] px-3 rounded-md border font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeSeason === s
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'surface-recessed text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                {s}
              </ToggleButton>
            ))}
            <ToggleButton
              pressed={activeSeason === 'ALL'}
              onClick={() => setSelectedSeason('ALL')}
              className={`min-h-[44px] desktop-shell:min-h-[30px] px-3 rounded-md border font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                activeSeason === 'ALL'
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'surface-recessed text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              All Seasons
            </ToggleButton>
          </div>
        )}

        {/* Separate Competition Scope Tabs + Clear Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 type-meta">
          <div className="flex flex-wrap gap-1">
            {scopeTabs.map((tab) => (
              <ToggleButton
                key={tab.id}
                pressed={activeScope === tab.id}
                onClick={() => setScope(tab.id)}
                className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 rounded-lg border font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  activeScope === tab.id
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'surface-recessed text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                {tab.label} <span className="font-mono type-meta">({tab.count})</span>
              </ToggleButton>
            ))}
          </div>
          {effectiveViewMode === 'chart' && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 type-meta text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 bg-emerald-400 inline-block" /> xG For
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 border-t-2 border-dashed border-rose-400 inline-block" />{' '}
                xG Against
              </span>
              <span className="inline-flex items-center gap-1.5" data-testid="legend-result-W">
                <svg
                  width={22}
                  height={22}
                  viewBox="0 0 22 22"
                  aria-hidden="true"
                  className="shrink-0"
                >
                  <circle
                    cx={11}
                    cy={11}
                    r={9.5}
                    fill={CHART_COLORS.emerald[900]}
                    stroke={CHART_COLORS.emerald[500]}
                    strokeWidth={1.4}
                  />
                  <text
                    x={11}
                    y={11.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={CHART_COLORS.emerald[300]}
                    fontSize={12}
                    fontWeight={700}
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    W
                  </text>
                </svg>
                <span>Win</span>
              </span>
              <span className="inline-flex items-center gap-1.5" data-testid="legend-result-D">
                <svg
                  width={22}
                  height={22}
                  viewBox="0 0 22 22"
                  aria-hidden="true"
                  className="shrink-0"
                >
                  <rect
                    x={1.5}
                    y={1.5}
                    width={19}
                    height={19}
                    rx={3}
                    fill={CHART_COLORS.amber[900]}
                    stroke={CHART_COLORS.amber[500]}
                    strokeWidth={1.4}
                  />
                  <text
                    x={11}
                    y={11.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={CHART_COLORS.amber[300]}
                    fontSize={12}
                    fontWeight={700}
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    D
                  </text>
                </svg>
                <span>Draw</span>
              </span>
              <span className="inline-flex items-center gap-1.5" data-testid="legend-result-L">
                <svg
                  width={22}
                  height={22}
                  viewBox="0 0 22 22"
                  aria-hidden="true"
                  className="shrink-0"
                >
                  <polygon
                    points="11,1.5 21,20 1,20"
                    fill={CHART_COLORS.rose[900]}
                    stroke={CHART_COLORS.rose[500]}
                    strokeWidth={1.4}
                    strokeLinejoin="round"
                  />
                  <text
                    x={11}
                    y={14}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={CHART_COLORS.rose[300]}
                    fontSize={12}
                    fontWeight={700}
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    L
                  </text>
                </svg>
                <span>Loss</span>
              </span>
            </div>
          )}
        </div>
      </div>

      {xgMatches.length < 2 ? (
        <div className="rounded-lg border border-slate-800 surface-recessed p-3 text-xs text-slate-400">
          Need at least 2 played matches with xG in this scope ({xgMatches.length} currently
          available in {emptyScopeSummary}).
        </div>
      ) : effectiveViewMode === 'list' ? (
        <div
          {...(!hideRankedListToggle ? getTabPanelProps(viewTogglePrefix, 'list') : {})}
          className="space-y-1.5 max-h-[400px] overflow-y-auto pr-0.5"
        >
          {visibleRankedRows.map((row) => {
            const bucket = classifyMatchEntryBucket(row.match, matches);
            const resTone: SemanticTone =
              row.match.result === 'W'
                ? 'positive'
                : row.match.result === 'D'
                  ? 'warning'
                  : 'critical';
            return (
              <div
                key={row.match.id}
                className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span className="font-mono type-meta text-slate-400 shrink-0">
                      {formatDisplayDate(row.match.date)}
                    </span>
                    <span className="text-xs font-semibold text-white truncate">
                      vs {row.match.opponent} ({row.match.venue})
                    </span>
                  </div>
                  <StatusBadge
                    tone={resTone}
                    size="sm"
                    className="font-mono font-bold shrink-0 tabular-nums"
                  >
                    {row.match.result} {row.match.score}
                  </StatusBadge>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 type-meta">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                    <span className="text-emerald-300">
                      xG {row.xgFor.toFixed(2)}–{row.xgAgainst.toFixed(2)}
                    </span>
                    <span className="text-slate-500">·</span>
                    <span className="type-meta text-slate-400 font-sans">
                      {formatCompetitionBucketTag(bucket)}
                    </span>
                    {row.match.possession != null && (
                      <span className="text-slate-400">{row.match.possession}%</span>
                    )}
                  </div>
                  <StatusBadge
                    tone={verdictSemanticTone(row.verdictTone)}
                    className="font-semibold"
                  >
                    {row.verdict}
                  </StatusBadge>
                </div>
              </div>
            );
          })}
          <ListWindowFooter
            visibleCount={visibleRankedRows.length}
            totalCount={rankedRows.length}
            pageSize={30}
            itemLabel="matches in this chart list"
            className="pt-2"
            onShowMore={() => {
              setVisibleRowLimit((prev) => nextWindowLimit(prev, 30, rankedRows.length));
              captureEvent('match_xg_momentum_interacted', {
                control: 'pagination',
                view_mode: effectiveViewMode,
                season_scope: resolveSeasonScope(activeSeason),
                competition: activeScope,
                pagination_action: 'show_more',
                match_count: xgMatches.length,
              });
            }}
            onShowAll={() => {
              setVisibleRowLimit(rankedRows.length);
              captureEvent('match_xg_momentum_interacted', {
                control: 'pagination',
                view_mode: effectiveViewMode,
                season_scope: resolveSeasonScope(activeSeason),
                competition: activeScope,
                pagination_action: 'show_all',
                match_count: xgMatches.length,
              });
            }}
          />
        </div>
      ) : (
        <div
          {...(!hideRankedListToggle ? getTabPanelProps(viewTogglePrefix, 'chart') : {})}
          className="space-y-3"
        >
          <ResponsiveChartFrame fallbackWidth={isMobile ? 360 : 680} minWidth={260} height={225}>
            {({ width, height }) => {
              const padL = isMobile ? 40 : 48;
              const padR = isMobile ? 16 : 24;
              const padT = 18;
              const padB = 52;
              const plotW = width - padL - padR;
              const plotH = height - padT - padB;

              const mapX = (idx: number, count: number) =>
                count <= 1 ? padL + plotW / 2 : padL + (idx / (count - 1)) * plotW;
              const mapY = (val: number) =>
                padT + plotH - (Math.min(yCeiling, Math.max(0, val)) / yCeiling) * plotH;

              const xgForLine = plotMatches
                .map(
                  (m, idx) =>
                    `${mapX(idx, plotMatches.length).toFixed(1)},${mapY(m.xGFor || 0).toFixed(1)}`,
                )
                .join(' ');
              const xgAgLine = plotMatches
                .map(
                  (m, idx) =>
                    `${mapX(idx, plotMatches.length).toFixed(1)},${mapY(m.xGAgainst || 0).toFixed(1)}`,
                )
                .join(' ');

              const rawStep = plotMatches.length > 1 ? plotW / (plotMatches.length - 1) : plotW;
              const hitColWidth = plotMatches.length > 1 ? Math.max(18, rawStep) : plotW;
              const showResultGlyph = rawStep >= 28;
              const resultY = height - 29;
              const minTickSpacing = spansMultipleYears ? 92 : 72;
              const maxDateTicks = Math.max(2, Math.floor(plotW / minTickSpacing));
              const labelStep =
                plotMatches.length <= maxDateTicks
                  ? 1
                  : Math.ceil((plotMatches.length - 1) / (maxDateTicks - 1));

              return (
                <svg
                  width={width}
                  height={height}
                  viewBox={`0 0 ${width} ${height}`}
                  role="img"
                  aria-label="Match xG For vs xG Against trend line chart"
                  className="block w-full rounded-lg surface-recessed border border-slate-800 select-none"
                >
                  {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                    const tick = yCeiling * f;
                    const y = mapY(tick);
                    return (
                      <g key={f}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={width - padR}
                          y2={y}
                          stroke="rgba(51, 65, 85, 0.65)"
                          strokeWidth={1}
                        />
                        <text
                          x={padL - 8}
                          y={y}
                          textAnchor="end"
                          dominantBaseline="middle"
                          className="fill-slate-400 font-mono tabular-nums type-meta"
                        >
                          {tick.toFixed(1)}
                        </text>
                      </g>
                    );
                  })}

                  <polyline
                    fill="none"
                    stroke="#10b981"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={xgForLine}
                  />
                  <polyline
                    fill="none"
                    stroke="#f43f5e"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={xgAgLine}
                  />

                  {plotMatches.map((m, idx) => {
                    const x = mapX(idx, plotMatches.length);
                    const yFor = mapY(m.xGFor || 0);
                    const yAg = mapY(m.xGAgainst || 0);
                    const isSel = selectedMatch?.id === m.id;
                    const resultWord =
                      m.result === 'W' ? 'Win' : m.result === 'D' ? 'Draw' : 'Loss';
                    const isFirst = idx === 0;
                    const isLast = idx === plotMatches.length - 1;
                    const showDateTick =
                      isFirst ||
                      isLast ||
                      (idx % labelStep === 0 &&
                        plotMatches.length - 1 - idx >= Math.ceil(labelStep * 0.6));
                    const tickAnchor: 'start' | 'middle' | 'end' =
                      plotMatches.length <= 1
                        ? 'middle'
                        : isFirst
                          ? 'start'
                          : isLast
                            ? 'end'
                            : 'middle';

                    return (
                      <g
                        key={m.id}
                        onClick={() => {
                          setSelectedId(m.id);
                          captureEvent('match_xg_momentum_interacted', {
                            control: 'point_selected',
                            view_mode: effectiveViewMode,
                            season_scope: resolveSeasonScope(activeSeason),
                            competition: activeScope,
                            match_count: xgMatches.length,
                          });
                        }}
                        className="cursor-pointer"
                      >
                        <title>
                          {`${formatDisplayDate(m.date)} vs ${m.opponent} (${m.venue}): ${resultWord} ${m.score}, xG ${(m.xGFor ?? 0).toFixed(2)} to ${(m.xGAgainst ?? 0).toFixed(2)}`}
                        </title>
                        {/* Full-height invisible touch strip for reliable mobile taps */}
                        <rect
                          x={x - hitColWidth / 2}
                          y={padT}
                          width={hitColWidth}
                          height={plotH + 40}
                          fill="transparent"
                        />
                        {isSel && (
                          <line
                            x1={x}
                            y1={padT}
                            x2={x}
                            y2={padT + plotH}
                            stroke="rgba(148, 163, 184, 0.45)"
                            strokeWidth={1.2}
                          />
                        )}
                        <circle
                          cx={x}
                          cy={yFor}
                          r={isSel ? selDotR : dotR}
                          fill="#10b981"
                          stroke={isSel ? '#ffffff' : '#022c22'}
                          strokeWidth={isSel ? 2 : 1}
                        />
                        <circle
                          cx={x}
                          cy={yAg}
                          r={isSel ? Math.max(4.5, selDotR - 0.5) : Math.max(3.5, dotR - 0.5)}
                          fill="#f43f5e"
                          stroke={isSel ? '#ffffff' : '#4c0519'}
                          strokeWidth={isSel ? 2 : 1}
                        />
                        {m.result === 'W' ? (
                          showResultGlyph ? (
                            <>
                              <circle
                                cx={x}
                                cy={resultY}
                                r={isSel ? 10.5 : 9.5}
                                fill={CHART_COLORS.emerald[900]}
                                stroke={isSel ? CHART_COLORS.white : CHART_COLORS.emerald[500]}
                                strokeWidth={isSel ? 1.8 : 1.3}
                                data-result-marker="W"
                                data-result-shape="circle"
                              />
                              <text
                                x={x}
                                y={resultY + 0.5}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fill={CHART_COLORS.emerald[300]}
                                fontSize={12}
                                fontWeight={700}
                                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                                aria-hidden="true"
                              >
                                W
                              </text>
                            </>
                          ) : (
                            <circle
                              cx={x}
                              cy={resultY}
                              r={isSel ? 4.8 : 4}
                              fill={CHART_COLORS.emerald[500]}
                              stroke={isSel ? CHART_COLORS.white : CHART_COLORS.emerald[950]}
                              strokeWidth={isSel ? 1.5 : 0.8}
                              data-result-marker="W"
                              data-result-shape="circle"
                            />
                          )
                        ) : m.result === 'D' ? (
                          showResultGlyph ? (
                            <>
                              <rect
                                x={x - (isSel ? 10 : 9)}
                                y={resultY - (isSel ? 10 : 9)}
                                width={isSel ? 20 : 18}
                                height={isSel ? 20 : 18}
                                rx={3}
                                fill={CHART_COLORS.amber[900]}
                                stroke={isSel ? CHART_COLORS.white : CHART_COLORS.amber[500]}
                                strokeWidth={isSel ? 1.8 : 1.3}
                                data-result-marker="D"
                                data-result-shape="square"
                              />
                              <text
                                x={x}
                                y={resultY + 0.5}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fill={CHART_COLORS.amber[300]}
                                fontSize={12}
                                fontWeight={700}
                                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                                aria-hidden="true"
                              >
                                D
                              </text>
                            </>
                          ) : (
                            <rect
                              x={x - (isSel ? 4.2 : 3.5)}
                              y={resultY - (isSel ? 4.2 : 3.5)}
                              width={isSel ? 8.4 : 7}
                              height={isSel ? 8.4 : 7}
                              rx={1}
                              fill={CHART_COLORS.amber[500]}
                              stroke={isSel ? CHART_COLORS.white : CHART_COLORS.amber[950]}
                              strokeWidth={isSel ? 1.5 : 0.8}
                              data-result-marker="D"
                              data-result-shape="square"
                            />
                          )
                        ) : showResultGlyph ? (
                          <>
                            <polygon
                              points={`${x},${resultY - (isSel ? 11.5 : 10.5)} ${x + (isSel ? 11 : 10)},${resultY + (isSel ? 9 : 8)} ${x - (isSel ? 11 : 10)},${resultY + (isSel ? 9 : 8)}`}
                              fill={CHART_COLORS.rose[900]}
                              stroke={isSel ? CHART_COLORS.white : CHART_COLORS.rose[500]}
                              strokeWidth={isSel ? 1.8 : 1.3}
                              strokeLinejoin="round"
                              data-result-marker="L"
                              data-result-shape="triangle"
                            />
                            <text
                              x={x}
                              y={resultY + 2.5}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fill={CHART_COLORS.rose[300]}
                              fontSize={12}
                              fontWeight={700}
                              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                              aria-hidden="true"
                            >
                              L
                            </text>
                          </>
                        ) : (
                          <polygon
                            points={`${x},${resultY - (isSel ? 5 : 4.2)} ${x + (isSel ? 5 : 4.2)},${resultY + (isSel ? 4.5 : 3.8)} ${x - (isSel ? 5 : 4.2)},${resultY + (isSel ? 4.5 : 3.8)}`}
                            fill={CHART_COLORS.rose[500]}
                            stroke={isSel ? CHART_COLORS.white : CHART_COLORS.rose[950]}
                            strokeWidth={isSel ? 1.5 : 0.8}
                            strokeLinejoin="round"
                            data-result-marker="L"
                            data-result-shape="triangle"
                          />
                        )}
                        {showDateTick && (
                          <text
                            x={x}
                            y={height - 8}
                            textAnchor={tickAnchor}
                            className="fill-slate-400 font-mono tabular-nums type-meta"
                          >
                            {formatShortChartDate(m.date, spansMultipleYears)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              );
            }}
          </ResponsiveChartFrame>

          {plotMatches.length < xgMatches.length && (
            <p className="pt-1 type-body text-slate-400">
              Chart plots the latest {plotMatches.length} of {xgMatches.length} matches in scope.
              Totals above and the Match List cover all of them.
            </p>
          )}

          {selectedMatch &&
            (() => {
              const selBucket = classifyMatchEntryBucket(selectedMatch, matches);
              const bucketTone: SemanticTone =
                selBucket === 'league' ? 'positive' : selBucket === 'cup' ? 'info' : 'warning';
              const [gf] = parseScoreGoals(selectedMatch.score);
              const xgF = selectedMatch.xGFor ?? 0;
              const xgA = selectedMatch.xGAgainst ?? 0;
              const verdict = describeMatchXgVerdict(xgF - xgA, gf - xgF);

              return (
                <div className="rounded-xl border border-slate-800 surface-recessed px-3 py-2 flex items-start justify-between gap-2 text-xs">
                  <div
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                    className="min-w-0 flex-1 space-y-2"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-slate-200 min-w-0">
                      <StatusBadge tone={bucketTone} className="font-mono shrink-0">
                        {formatCompetitionBucketTag(selBucket)}
                      </StatusBadge>
                      <span className="font-mono text-slate-400 shrink-0">
                        {formatDisplayDate(selectedMatch.date)}
                      </span>
                      <span className="font-semibold text-white break-words">
                        vs {selectedMatch.opponent} ({selectedMatch.venue})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums type-meta">
                        <span
                          className={
                            selectedMatch.result === 'W'
                              ? 'text-emerald-400 font-semibold'
                              : selectedMatch.result === 'D'
                                ? 'text-amber-300 font-semibold'
                                : 'text-rose-400 font-semibold'
                          }
                        >
                          {selectedMatch.result} {selectedMatch.score}
                        </span>
                        <span className="text-emerald-300">
                          xG {xgF.toFixed(2)}–{xgA.toFixed(2)}
                        </span>
                        {selectedMatch.possession != null && (
                          <span className="text-slate-400">{selectedMatch.possession}% poss</span>
                        )}
                      </div>
                      <StatusBadge
                        tone={verdictSemanticTone(verdict.tone)}
                        size="sm"
                        className="font-semibold"
                      >
                        {verdict.verdict}
                      </StatusBadge>
                    </div>
                  </div>
                  <ChartPointInspector
                    mode="stepper"
                    count={plotMatches.length}
                    activeIndex={selectedIndex}
                    onSelectIndex={(nextIndex) => {
                      const target = plotMatches[nextIndex];
                      if (target) {
                        setSelectedId(target.id);
                        captureEvent('match_xg_momentum_interacted', {
                          control: 'stepper',
                          view_mode: effectiveViewMode,
                          season_scope: resolveSeasonScope(activeSeason),
                          competition: activeScope,
                          match_count: xgMatches.length,
                        });
                      }
                    }}
                    previousLabel="Previous match"
                    nextLabel="Next match"
                    groupLabel="Step through match xG momentum entries"
                  />
                </div>
              );
            })()}
        </div>
      )}
    </div>
  );
};
