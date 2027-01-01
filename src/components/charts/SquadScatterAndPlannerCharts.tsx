import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { VList, type CustomItemComponentProps, type VListHandle } from 'virtua';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { ToggleButton } from '../ToggleButton';
import { CHART_COLORS } from '../../design/chartTokens';
import type { SemanticTone } from '../../design/statusTokens';
import type { PlayerRecord } from '../../types/fm27';
import { getTabPanelProps } from '../../hooks/useRovingTablist';
import type {
  LastMatchTacticBlueprint,
  RecruitmentTarget,
  SquadPlannerSlot,
} from '../../types/fmSave';
import type { PositionalSigningNeed } from '../../utils/transferAudit';
import {
  formatSquadPlannerSeasonLabel,
  normalizeTacticPositionToPlannerCode,
  resolveSquadPlannerSlotMeta,
} from '../../utils/squadPlannerHelper';
import {
  SCATTER_METRIC_GROUPS,
  classifyCustomScatterQuadrant,
  extractPlayerScatterValue,
  extractTargetScatterValue,
  getCustomQuadrantCornerLabels,
  getScatterMetricDefinition,
  rankScatterExplorerEntries,
  resolveTouchTooltipSelection,
  type ChartViewMode,
  type ScatterBenchmarkMode,
  type ScatterExplorerPresetKey,
  type ScatterMetricDefinition,
  type ScatterMetricId,
  type ScatterPlotEntry,
} from '../../utils/mobileChartHelpers';
import { ChartRankedListToggle, useCompactChartViewport } from '../ChartRankedListToggle';

import {
  computeDynamicScatterScale,
  computeScatterAxisBounds,
  formatDynamicCurrency,
  formatScatterMetricValue,
} from './chartScaleHelpers';
import { ResponsiveChartFrame } from './ResponsiveChartFrame';
import { ChartPointInspector } from './ChartPointInspector';
import { useCurrency } from '../../context/CurrencyContext';
import type { CurrencySymbol } from '../../utils/formatting';
import { VERIFIED_FM27_PATCH } from '../../data/fm27GuidanceRegistry';
import { matchesPositionGroup, type PositionGroupFilter } from '../../utils/positionGroup';
import {
  DEFAULT_SCATTER_EXPLORER_STATE,
  type ScatterExplorerState,
} from '../squad/squadTableConfig';
import {
  FilteredEmptyState,
  type FilteredEmptyStateBadge,
} from '../recruitment/FilteredEmptyState';
import {
  captureEvent,
  type SquadScatterControlValue,
  type SquadScatterPresetValue,
  type SquadScatterTargetKindValue,
} from '../../utils/telemetry';

export interface InteractiveScatterExplorerProps {
  players: PlayerRecord[];
  recruitmentTargets?: RecruitmentTarget[];
  selectedPlayerId?: string | null;
  onSelectPlayer?: (player: PlayerRecord) => void;
  scatterState?: ScatterExplorerState;
  onChangeScatterState?: React.Dispatch<React.SetStateAction<ScatterExplorerState>>;
}

type ScatterPresetKey = ScatterExplorerPresetKey;

export const MAX_SCATTER_SVG_TARGETS = 150;

const EMPTY_TARGETS: RecruitmentTarget[] = [];

type SquadMarkerShape = 'circle' | 'square' | 'triangle' | 'inverted-triangle';

interface SquadMarkerMeta {
  category: 'Starter' | 'Youth' | 'Rotation' | 'Surplus';
  shape: SquadMarkerShape;
  color: string;
  tone: SemanticTone;
}

const SQUAD_LEGEND_ITEMS: ReadonlyArray<{
  label: SquadMarkerMeta['category'];
  shape: SquadMarkerShape;
  color: string;
}> = [
  { label: 'Starter', shape: 'circle', color: CHART_COLORS.emerald[500] },
  { label: 'Youth', shape: 'square', color: CHART_COLORS.sky[400] },
  { label: 'Rotation', shape: 'triangle', color: CHART_COLORS.amber[500] },
  { label: 'Surplus', shape: 'inverted-triangle', color: CHART_COLORS.rose[500] },
];

function resolveSquadMarkerMeta(player: PlayerRecord): SquadMarkerMeta {
  if (player.status === 'Surplus') {
    return {
      category: 'Surplus',
      shape: 'inverted-triangle',
      color: CHART_COLORS.rose[500],
      tone: 'critical',
    };
  }
  if (player.age <= 21) {
    return {
      category: 'Youth',
      shape: 'square',
      color: CHART_COLORS.sky[400],
      tone: 'info',
    };
  }
  if (player.status === 'Starter') {
    return {
      category: 'Starter',
      shape: 'circle',
      color: CHART_COLORS.emerald[500],
      tone: 'positive',
    };
  }
  return {
    category: 'Rotation',
    shape: 'triangle',
    color: CHART_COLORS.amber[500],
    tone: 'warning',
  };
}

function renderSquadMarkerShape(
  shape: SquadMarkerShape,
  cx: number,
  cy: number,
  r: number,
  svgProps: {
    fill: string;
    fillOpacity?: number;
    stroke?: string;
    strokeWidth?: number;
    pointerEvents?: React.SVGAttributes<SVGElement>['pointerEvents'];
    'data-scatter-active-highlight'?: string;
  },
) {
  if (shape === 'square') {
    const half = r * 0.9;
    return (
      <rect
        data-scatter-shape="square"
        x={cx - half}
        y={cy - half}
        width={half * 2}
        height={half * 2}
        rx={1}
        {...svgProps}
      />
    );
  }
  if (shape === 'triangle') {
    const points = `${cx},${cy - r * 1.15} ${cx + r * 1.05},${cy + r * 0.9} ${cx - r * 1.05},${cy + r * 0.9}`;
    return <polygon data-scatter-shape="triangle" points={points} {...svgProps} />;
  }
  if (shape === 'inverted-triangle') {
    const points = `${cx - r * 1.05},${cy - r * 0.9} ${cx + r * 1.05},${cy - r * 0.9} ${cx},${cy + r * 1.15}`;
    return <polygon data-scatter-shape="inverted-triangle" points={points} {...svgProps} />;
  }
  return <circle data-scatter-shape="circle" cx={cx} cy={cy} r={r} {...svgProps} />;
}

function VirtualScatterRowItem({ style, children, ref }: CustomItemComponentProps) {
  return (
    <div
      ref={ref}
      style={style.visibility === 'hidden' ? { ...style, visibility: undefined } : style}
    >
      {children}
    </div>
  );
}

interface ScatterStaticPlotLayerProps {
  width: number;
  height: number;
  padL: number;
  padR: number;
  padT: number;
  plotW: number;
  plotH: number;
  xBounds: { min: number; max: number };
  yBounds: { min: number; max: number };
  effectiveMidX: number;
  effectiveMidY: number;
  cornerLabels: ReturnType<typeof getCustomQuadrantCornerLabels>;
  xFormatKind: ScatterMetricDefinition['formatKind'];
  yFormatKind: ScatterMetricDefinition['formatKind'];
  currencySymbol: CurrencySymbol;
  squadEntries: readonly Extract<ScatterPlotEntry, { kind: 'squad' }>[];
  plottedTargetEntries: readonly Extract<ScatterPlotEntry, { kind: 'target' }>[];
  selectedPlayerId: string | null;
  dotR: number;
  selDotR: number;
  hitR: number;
  onHoverEntry: (entry: ScatterPlotEntry) => void;
  onLeaveEntry: (entryId: string) => void;
  onClickSquadEntry: (entry: Extract<ScatterPlotEntry, { kind: 'squad' }>) => void;
  onClickTargetEntry: (entry: Extract<ScatterPlotEntry, { kind: 'target' }>) => void;
}

const ScatterStaticPlotLayer = React.memo<ScatterStaticPlotLayerProps>(
  ({
    width,
    height,
    padL,
    padR,
    padT,
    plotW,
    plotH,
    xBounds,
    yBounds,
    effectiveMidX,
    effectiveMidY,
    cornerLabels,
    xFormatKind,
    yFormatKind,
    currencySymbol,
    squadEntries,
    plottedTargetEntries,
    selectedPlayerId,
    dotR,
    selDotR,
    hitR,
    onHoverEntry,
    onLeaveEntry,
    onClickSquadEntry,
    onClickTargetEntry,
  }) => {
    const xSpan = Math.max(0.01, xBounds.max - xBounds.min);
    const ySpan = Math.max(0.01, yBounds.max - yBounds.min);
    const mapX = (v: number) =>
      padL + ((Math.min(xBounds.max, Math.max(xBounds.min, v)) - xBounds.min) / xSpan) * plotW;
    const mapY = (v: number) =>
      padT +
      plotH -
      ((Math.min(yBounds.max, Math.max(yBounds.min, v)) - yBounds.min) / ySpan) * plotH;

    const bestCornerPos = resolveCornerCoords(
      cornerLabels.bestCorner,
      width,
      padL,
      padR,
      padT,
      plotH,
    );
    const worstCornerPos = resolveCornerCoords(
      cornerLabels.worstCorner,
      width,
      padL,
      padR,
      padT,
      plotH,
    );

    return (
      <g data-scatter-static-layer="true">
        {/* Quadrant baseline crosshairs (own-squad / starters only) */}
        <line
          x1={mapX(effectiveMidX)}
          y1={padT}
          x2={mapX(effectiveMidX)}
          y2={padT + plotH}
          stroke="rgba(148, 163, 184, 0.3)"
          strokeDasharray="3 3"
        />
        <line
          x1={padL}
          y1={mapY(effectiveMidY)}
          x2={width - padR}
          y2={mapY(effectiveMidY)}
          stroke="rgba(148, 163, 184, 0.3)"
          strokeDasharray="3 3"
        />

        {/* Quadrant corner labels */}
        <text
          x={bestCornerPos.x}
          y={bestCornerPos.y}
          textAnchor={bestCornerPos.textAnchor}
          className="fill-emerald-400 font-semibold type-meta"
        >
          {cornerLabels.bestLabel}
        </text>
        <text
          x={worstCornerPos.x}
          y={worstCornerPos.y}
          textAnchor={worstCornerPos.textAnchor}
          className="fill-slate-400 font-semibold type-meta"
        >
          {cornerLabels.worstLabel}
        </text>

        {/* Axis ticks */}
        {[0, 0.5, 1].map((f) => {
          const yv = yBounds.min + (yBounds.max - yBounds.min) * f;
          const xv = xBounds.min + (xBounds.max - xBounds.min) * f;
          return (
            <g key={f}>
              <text
                x={padL - 8}
                y={mapY(yv)}
                textAnchor="end"
                dominantBaseline="middle"
                className="fill-slate-400 font-mono tabular-nums type-meta"
              >
                {formatScatterMetricValue(yFormatKind, yv, currencySymbol)}
              </text>
              <text
                x={mapX(xv)}
                y={height - 10}
                textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}
                className="fill-slate-400 font-mono tabular-nums type-meta"
              >
                {formatScatterMetricValue(xFormatKind, xv, currencySymbol)}
              </text>
            </g>
          );
        })}

        {/* Squad player markers with distinct shapes and touch hit targets (never capped) */}
        {squadEntries.map((entry) => {
          const p = entry.player;
          const x = mapX(entry.xVal);
          const y = mapY(entry.yVal);
          const isExternalSelected = p.id === selectedPlayerId;
          const marker = resolveSquadMarkerMeta(p);
          return (
            <g
              key={entry.id}
              data-scatter-node="squad"
              onMouseEnter={() => onHoverEntry(entry)}
              onMouseLeave={() => onLeaveEntry(entry.id)}
              onClick={() => onClickSquadEntry(entry)}
              className="cursor-pointer"
            >
              <circle cx={x} cy={y} r={hitR} fill="transparent" />
              {renderSquadMarkerShape(marker.shape, x, y, isExternalSelected ? selDotR : dotR, {
                fill: marker.color,
                fillOpacity: isExternalSelected ? 0.96 : 0.82,
                stroke: isExternalSelected ? CHART_COLORS.white : CHART_COLORS.slate[900],
                strokeWidth: isExternalSelected ? 2 : 1,
              })}
            </g>
          );
        })}

        {/* Capped shortlist target diamond markers */}
        {plottedTargetEntries.map((entry) => {
          const x = mapX(entry.xVal);
          const y = mapY(entry.yVal);
          const r = dotR + 1.2;
          const points = `${x},${y - r} ${x + r},${y} ${x},${y + r} ${x - r},${y}`;
          return (
            <g
              key={entry.id}
              data-scatter-node="target"
              onMouseEnter={() => onHoverEntry(entry)}
              onMouseLeave={() => onLeaveEntry(entry.id)}
              onClick={() => onClickTargetEntry(entry)}
              className="cursor-pointer"
            >
              <circle cx={x} cy={y} r={hitR} fill="transparent" />
              <polygon
                data-scatter-shape="diamond"
                points={points}
                fill={CHART_COLORS.sky[400]}
                fillOpacity={0.9}
                stroke={CHART_COLORS.slate[900]}
                strokeWidth={1}
              />
            </g>
          );
        })}
      </g>
    );
  },
);
ScatterStaticPlotLayer.displayName = 'ScatterStaticPlotLayer';

const SCATTER_PRESETS: Array<{
  key: ScatterPresetKey;
  label: string;
}> = [
  { key: 'ageValue', label: 'Age vs Wage / Value' },
  { key: 'attackOutput', label: 'xG/90 vs xA/90' },
  { key: 'transitionEngine', label: `Pace vs Stamina (${VERIFIED_FM27_PATCH})` },
  { key: 'valueEfficiency', label: 'Rating vs Weekly Wage' },
];

function resolveScatterPresetForAxes(
  xAxisId: ScatterMetricId,
  yAxisId: ScatterMetricId,
): ScatterPresetKey | null {
  if (xAxisId === 'age' && (yAxisId === 'marketValue' || yAxisId === 'wagePw')) {
    return 'ageValue';
  }
  if (xAxisId === 'xGPer90' && yAxisId === 'xAPer90') return 'attackOutput';
  if (xAxisId === 'pace' && yAxisId === 'stamina') return 'transitionEngine';
  if (xAxisId === 'wagePw' && yAxisId === 'rating') return 'valueEfficiency';
  return null;
}

function countScatterEntriesForState(
  players: PlayerRecord[],
  recruitmentTargets: RecruitmentTarget[],
  s: ScatterExplorerState,
): number {
  const xm = getScatterMetricDefinition(s.xAxisId);
  const ym = getScatterMetricDefinition(s.yAxisId);
  let pool = players.filter((p) =>
    matchesPositionGroup(p.position, s.posGroup, { multiPosition: true }),
  );
  if (xm.group === 'per90' || ym.group === 'per90') {
    const active = pool.filter((p) => (p.minutes || 0) >= 45);
    if (active.length >= 3) pool = active;
  }
  if (
    s.xAxisId === 'rating' ||
    s.yAxisId === 'rating' ||
    s.xAxisId === 'wagePw' ||
    s.yAxisId === 'wagePw'
  ) {
    pool = pool.filter((p) => !p.onTrial);
  }
  let n = pool.filter(
    (p) =>
      extractPlayerScatterValue(p, s.xAxisId) !== null &&
      extractPlayerScatterValue(p, s.yAxisId) !== null,
  ).length;
  if (
    s.showTargetOverlay &&
    xm.supportsTargets &&
    ym.supportsTargets &&
    recruitmentTargets.length > 0
  ) {
    n += recruitmentTargets.filter((t) => {
      if (s.posGroup !== 'ALL') {
        const pos = [t.primaryPosition, ...(t.secondaryPositions ?? [])].filter(Boolean).join(', ');
        if (!matchesPositionGroup(pos, s.posGroup, { multiPosition: true })) return false;
      }
      return (
        extractTargetScatterValue(t, s.xAxisId) !== null &&
        extractTargetScatterValue(t, s.yAxisId) !== null
      );
    }).length;
  }
  return n;
}

function resolveCornerCoords(
  corner: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left',
  width: number,
  padL: number,
  padR: number,
  padT: number,
  plotH: number,
): { x: number; y: number; textAnchor: 'start' | 'end' } {
  switch (corner) {
    case 'top-right':
      return { x: width - padR - 4, y: padT + 12, textAnchor: 'end' };
    case 'top-left':
      return { x: padL + 6, y: padT + 12, textAnchor: 'start' };
    case 'bottom-right':
      return { x: width - padR - 4, y: padT + plotH - 6, textAnchor: 'end' };
    case 'bottom-left':
      return { x: padL + 6, y: padT + plotH - 6, textAnchor: 'start' };
  }
}

export const InteractiveScatterExplorer: React.FC<InteractiveScatterExplorerProps> = React.memo(
  ({
    players,
    recruitmentTargets = EMPTY_TARGETS,
    selectedPlayerId = null,
    onSelectPlayer,
    scatterState,
    onChangeScatterState,
  }) => {
    const { currencySymbol } = useCurrency();
    const isMobile = useCompactChartViewport();
    const [viewMode, setViewMode] = useState<ChartViewMode>('chart');
    const viewTogglePrefix = useId();
    const xSelectId = useId();
    const ySelectId = useId();

    const [localScatterState, setLocalScatterState] = useState<ScatterExplorerState>(
      DEFAULT_SCATTER_EXPLORER_STATE,
    );
    const effectiveScatterState = scatterState ?? localScatterState;
    const updateScatterState = onChangeScatterState ?? setLocalScatterState;

    const { xAxisId, yAxisId, posGroup, showTargetOverlay, benchmarkMode } = effectiveScatterState;

    const emitScatterInteraction = useCallback(
      (
        control: SquadScatterControlValue,
        options?: {
          viewMode?: ChartViewMode;
          state?: ScatterExplorerState;
          preset?: SquadScatterPresetValue;
          targetKind?: SquadScatterTargetKindValue;
          resultCount?: number;
        },
      ) => {
        const nextState = options?.state ?? effectiveScatterState;
        const nextXMetric = getScatterMetricDefinition(nextState.xAxisId);
        const nextYMetric = getScatterMetricDefinition(nextState.yAxisId);
        const resolvedPreset: SquadScatterPresetValue =
          options?.preset ??
          resolveScatterPresetForAxes(nextState.xAxisId, nextState.yAxisId) ??
          'custom';
        const resultCount =
          options?.resultCount ??
          countScatterEntriesForState(players, recruitmentTargets, nextState);
        captureEvent('squad_scatter_interacted', {
          control,
          view_mode: options?.viewMode ?? viewMode,
          preset: resolvedPreset,
          position_group: nextState.posGroup,
          x_group: nextXMetric.group,
          y_group: nextYMetric.group,
          benchmark_mode: nextState.benchmarkMode,
          overlay_enabled: nextState.showTargetOverlay,
          ...(options?.targetKind ? { target_kind: options.targetKind } : {}),
          result_count: resultCount,
        });
      },
      [effectiveScatterState, players, recruitmentTargets, viewMode],
    );

    const handleViewModeChange = (nextMode: ChartViewMode) => {
      if (nextMode === viewMode) return;
      setViewMode(nextMode);
      emitScatterInteraction('view_mode', { viewMode: nextMode });
    };

    const setXAxisId = (next: ScatterMetricId) => {
      if (next === xAxisId) return;
      const nextState: ScatterExplorerState = { ...effectiveScatterState, xAxisId: next };
      updateScatterState((prev) => ({ ...prev, xAxisId: next }));
      emitScatterInteraction('x_axis', { state: nextState });
    };
    const setYAxisId = (next: ScatterMetricId) => {
      if (next === yAxisId) return;
      const nextState: ScatterExplorerState = { ...effectiveScatterState, yAxisId: next };
      updateScatterState((prev) => ({ ...prev, yAxisId: next }));
      emitScatterInteraction('y_axis', { state: nextState });
    };
    const setPosGroup = (next: PositionGroupFilter) => {
      if (next === posGroup) return;
      const nextState: ScatterExplorerState = { ...effectiveScatterState, posGroup: next };
      updateScatterState((prev) => ({ ...prev, posGroup: next }));
      emitScatterInteraction('position', { state: nextState });
    };
    const setShowTargetOverlay = (next: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof next === 'function' ? next(showTargetOverlay) : next;
      const nextState: ScatterExplorerState = {
        ...effectiveScatterState,
        showTargetOverlay: resolved,
      };
      updateScatterState((prev) => ({
        ...prev,
        showTargetOverlay: typeof next === 'function' ? next(prev.showTargetOverlay) : next,
      }));
      emitScatterInteraction('target_overlay', { state: nextState });
    };
    const setBenchmarkMode = (next: ScatterBenchmarkMode) => {
      if (next === benchmarkMode) return;
      const nextState: ScatterExplorerState = { ...effectiveScatterState, benchmarkMode: next };
      updateScatterState((prev) => ({ ...prev, benchmarkMode: next }));
      emitScatterInteraction('benchmark', { state: nextState });
    };

    const [hoveredEntry, setHoveredEntry] = useState<ScatterPlotEntry | null>(null);
    const [pinnedEntry, setPinnedEntry] = useState<ScatterPlotEntry | null>(null);
    const pinnedEntryRef = useRef<ScatterPlotEntry | null>(null);
    pinnedEntryRef.current = pinnedEntry;
    const onSelectPlayerRef = useRef(onSelectPlayer);
    onSelectPlayerRef.current = onSelectPlayer;
    const rankedListRef = useRef<VListHandle | null>(null);
    const rankedListWrapperRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      if (viewMode !== 'list') return;
      rankedListRef.current?.scrollTo(0);
      const scrollEl = rankedListWrapperRef.current?.firstElementChild as HTMLElement | null;
      if (scrollEl && scrollEl.scrollTop !== 0) {
        scrollEl.scrollTop = 0;
      }
    }, [viewMode, xAxisId, yAxisId, posGroup, showTargetOverlay, benchmarkMode]);

    const handleHoverEntry = useCallback((entry: ScatterPlotEntry) => {
      setHoveredEntry(entry);
    }, []);

    const handleLeaveEntry = useCallback((entryId: string) => {
      setHoveredEntry((curr) => (curr?.id === entryId ? null : curr));
    }, []);

    const emitScatterInteractionRef = useRef(emitScatterInteraction);
    emitScatterInteractionRef.current = emitScatterInteraction;

    const handleClickSquadEntry = useCallback(
      (entry: Extract<ScatterPlotEntry, { kind: 'squad' }>) => {
        if (pinnedEntryRef.current?.id === entry.id) {
          emitScatterInteractionRef.current('profile_opened', { targetKind: 'squad' });
          onSelectPlayerRef.current?.(entry.player);
        } else {
          setPinnedEntry(entry);
          emitScatterInteractionRef.current('point_selected', { targetKind: 'squad' });
        }
      },
      [],
    );

    const handleClickTargetEntry = useCallback(
      (entry: Extract<ScatterPlotEntry, { kind: 'target' }>) => {
        setPinnedEntry(entry);
        emitScatterInteractionRef.current('point_selected', { targetKind: 'target' });
      },
      [],
    );

    const handleResetFilters = () => {
      updateScatterState(DEFAULT_SCATTER_EXPLORER_STATE);
      setHoveredEntry(null);
      setPinnedEntry(null);
      emitScatterInteraction('reset', { state: DEFAULT_SCATTER_EXPLORER_STATE });
    };

    const xMetric = useMemo(() => getScatterMetricDefinition(xAxisId), [xAxisId]);
    const yMetric = useMemo(() => getScatterMetricDefinition(yAxisId), [yAxisId]);

    const byPosPlayers = useMemo(
      () =>
        players.filter((p) => matchesPositionGroup(p.position, posGroup, { multiPosition: true })),
      [players, posGroup],
    );

    const dynamicScale = useMemo(
      () =>
        computeDynamicScatterScale(
          byPosPlayers.length > 0 ? byPosPlayers : players,
          currencySymbol,
        ),
      [currencySymbol, byPosPlayers, players],
    );

    const activePreset = useMemo<ScatterPresetKey | null>(
      () => resolveScatterPresetForAxes(xAxisId, yAxisId),
      [xAxisId, yAxisId],
    );

    const applyPreset = (key: ScatterPresetKey) => {
      const nextAxes =
        key === 'ageValue'
          ? { xAxisId: 'age' as ScatterMetricId, yAxisId: dynamicScale.metric }
          : key === 'attackOutput'
            ? { xAxisId: 'xGPer90' as ScatterMetricId, yAxisId: 'xAPer90' as ScatterMetricId }
            : key === 'transitionEngine'
              ? { xAxisId: 'pace' as ScatterMetricId, yAxisId: 'stamina' as ScatterMetricId }
              : { xAxisId: 'wagePw' as ScatterMetricId, yAxisId: 'rating' as ScatterMetricId };
      const nextState: ScatterExplorerState = {
        ...effectiveScatterState,
        ...nextAxes,
      };
      updateScatterState((prev) => ({
        ...prev,
        ...nextAxes,
      }));
      emitScatterInteraction('preset', { state: nextState, preset: key });
    };

    const handleSwapAxes = () => {
      const nextState: ScatterExplorerState = {
        ...effectiveScatterState,
        xAxisId: effectiveScatterState.yAxisId,
        yAxisId: effectiveScatterState.xAxisId,
      };
      updateScatterState((prev) => ({
        ...prev,
        xAxisId: prev.yAxisId,
        yAxisId: prev.xAxisId,
      }));
      emitScatterInteraction('swap_axes', { state: nextState });
    };

    const squadEntries = useMemo<Extract<ScatterPlotEntry, { kind: 'squad' }>[]>(() => {
      let pool = byPosPlayers;
      const usesPer90 = xMetric.group === 'per90' || yMetric.group === 'per90';
      if (usesPer90) {
        const active = pool.filter((p) => (p.minutes || 0) >= 45);
        if (active.length >= 3) pool = active;
      }
      const usesRatingOrWage =
        xAxisId === 'rating' ||
        yAxisId === 'rating' ||
        xAxisId === 'wagePw' ||
        yAxisId === 'wagePw';
      if (usesRatingOrWage) {
        pool = pool.filter((p) => !p.onTrial);
      }

      const entries: Extract<ScatterPlotEntry, { kind: 'squad' }>[] = [];
      for (const player of pool) {
        const xVal = extractPlayerScatterValue(player, xAxisId);
        const yVal = extractPlayerScatterValue(player, yAxisId);
        if (xVal === null || yVal === null) continue;
        entries.push({
          kind: 'squad',
          id: `squad:${player.id}`,
          player,
          xVal,
          yVal,
        });
      }
      return entries;
    }, [byPosPlayers, xAxisId, yAxisId, xMetric.group, yMetric.group]);

    const matchingPositionTargets = useMemo(() => {
      if (!showTargetOverlay || !recruitmentTargets || recruitmentTargets.length === 0) {
        return EMPTY_TARGETS;
      }
      if (posGroup === 'ALL') {
        return recruitmentTargets;
      }
      return recruitmentTargets.filter((target) => {
        const combinedPos = [target.primaryPosition, ...(target.secondaryPositions ?? [])]
          .filter(Boolean)
          .join(', ');
        return matchesPositionGroup(combinedPos, posGroup, { multiPosition: true });
      });
    }, [showTargetOverlay, recruitmentTargets, posGroup]);

    const unsupportedTargetAxes = useMemo(() => {
      const labels: string[] = [];
      if (!xMetric.supportsTargets) labels.push(xMetric.label);
      if (!yMetric.supportsTargets && yMetric.id !== xMetric.id) labels.push(yMetric.label);
      return labels;
    }, [xMetric, yMetric]);

    const targetsSupportedOnAxes = unsupportedTargetAxes.length === 0;

    const targetEntries = useMemo<Extract<ScatterPlotEntry, { kind: 'target' }>[]>(() => {
      if (!showTargetOverlay || !targetsSupportedOnAxes || matchingPositionTargets.length === 0) {
        return [];
      }
      const entries: Extract<ScatterPlotEntry, { kind: 'target' }>[] = [];
      for (const target of matchingPositionTargets) {
        const xVal = extractTargetScatterValue(target, xAxisId);
        const yVal = extractTargetScatterValue(target, yAxisId);
        if (xVal === null || yVal === null) continue;
        entries.push({
          kind: 'target',
          id: `target:${target.uid}`,
          target,
          xVal,
          yVal,
        });
      }
      return entries;
    }, [showTargetOverlay, targetsSupportedOnAxes, matchingPositionTargets, xAxisId, yAxisId]);

    const allEntries = useMemo<ScatterPlotEntry[]>(
      () => (targetEntries.length > 0 ? [...squadEntries, ...targetEntries] : squadEntries),
      [squadEntries, targetEntries],
    );

    // Compute dashed crosshair baseline strictly from own-squad players (or starters only)
    // so overlaid recruitment targets never skew the benchmark.
    const { midX, midY, effectiveBenchmarkLabel } = useMemo(() => {
      const starterEntries = squadEntries.filter((e) => e.player.status === 'Starter');
      const useStarters = benchmarkMode === 'starters' && starterEntries.length > 0;
      const baseline = useStarters ? starterEntries : squadEntries;

      if (baseline.length === 0) {
        return {
          midX: 0,
          midY: 0,
          effectiveBenchmarkLabel:
            benchmarkMode === 'starters' ? 'starter average' : 'squad average',
        };
      }

      const avgX = baseline.reduce((sum, e) => sum + e.xVal, 0) / baseline.length;
      const avgY = baseline.reduce((sum, e) => sum + e.yVal, 0) / baseline.length;
      return {
        midX: avgX,
        midY: avgY,
        effectiveBenchmarkLabel: useStarters
          ? 'starter average'
          : benchmarkMode === 'starters'
            ? 'squad average (no starters in group)'
            : 'squad average',
      };
    }, [squadEntries, benchmarkMode]);

    const { xBounds, yBounds } = useMemo(() => {
      const xVals = allEntries.map((e) => e.xVal);
      const yVals = allEntries.map((e) => e.yVal);
      return {
        xBounds: computeScatterAxisBounds(xMetric.formatKind, xVals),
        yBounds: computeScatterAxisBounds(yMetric.formatKind, yVals),
      };
    }, [allEntries, xMetric.formatKind, yMetric.formatKind]);

    const effectiveMidX = squadEntries.length > 0 ? midX : (xBounds.min + xBounds.max) / 2;
    const effectiveMidY = squadEntries.length > 0 ? midY : (yBounds.min + yBounds.max) / 2;

    const dotR = isMobile ? 5.5 : 4.5;
    const selDotR = isMobile ? 7.5 : 6.5;
    const hitR = isMobile ? 16 : 11;

    const formatAxisVal = (val: number, axis: 'x' | 'y') =>
      formatScatterMetricValue(
        axis === 'x' ? xMetric.formatKind : yMetric.formatKind,
        val,
        currencySymbol,
      );

    const cornerLabels = useMemo(
      () => getCustomQuadrantCornerLabels(xMetric, yMetric, activePreset),
      [xMetric, yMetric, activePreset],
    );

    const rankedRows = useMemo(
      () =>
        rankScatterExplorerEntries(
          allEntries,
          xMetric,
          yMetric,
          effectiveMidX,
          effectiveMidY,
          activePreset,
        ),
      [allEntries, xMetric, yMetric, effectiveMidX, effectiveMidY, activePreset],
    );

    const rankedIndexById = useMemo(() => {
      const map = new Map<string, number>();
      for (let i = 0; i < rankedRows.length; i += 1) {
        map.set(rankedRows[i].entry.id, i);
      }
      return map;
    }, [rankedRows]);

    const activeEntry = resolveTouchTooltipSelection(
      pinnedEntry && rankedIndexById.has(pinnedEntry.id) ? pinnedEntry : null,
      hoveredEntry,
    );

    const activeRankedIndex = useMemo(() => {
      if (!activeEntry) return -1;
      return rankedIndexById.get(activeEntry.id) ?? -1;
    }, [activeEntry, rankedIndexById]);

    const plottedTargetEntries = useMemo<Extract<ScatterPlotEntry, { kind: 'target' }>[]>(() => {
      if (targetEntries.length <= MAX_SCATTER_SVG_TARGETS) return targetEntries;
      const capped: Extract<ScatterPlotEntry, { kind: 'target' }>[] = [];
      for (let i = 0; i < rankedRows.length; i += 1) {
        const entry = rankedRows[i].entry;
        if (entry.kind !== 'target') continue;
        capped.push(entry);
        if (capped.length >= MAX_SCATTER_SVG_TARGETS) break;
      }
      return capped;
    }, [targetEntries, rankedRows]);

    const quadrantSemanticTone = (tone: 'emerald' | 'sky' | 'amber' | 'rose'): SemanticTone => {
      if (tone === 'emerald') return 'positive';
      if (tone === 'sky') return 'info';
      if (tone === 'amber') return 'warning';
      return 'critical';
    };

    const formatTargetEconomics = (target: RecruitmentTarget) => {
      const parts: string[] = [];
      if (typeof target.age === 'number' && target.age > 0) {
        parts.push(`Age ${target.age}`);
      }
      const wage =
        typeof target.currentWagePw === 'number' && target.currentWagePw > 0
          ? target.currentWagePw
          : typeof target.demandedWageEur === 'number' && target.demandedWageEur > 0
            ? target.demandedWageEur
            : 0;
      if (wage > 0) {
        parts.push(formatDynamicCurrency(wage, 'wagePw', currencySymbol));
      }
      if (typeof target.transferValue === 'number' && target.transferValue > 0) {
        parts.push(formatDynamicCurrency(target.transferValue, 'marketValue', currencySymbol));
      }
      if (target.currentClub) {
        parts.push(target.currentClub);
      }
      return parts.join(' · ');
    };

    const hasAnyTargets = recruitmentTargets.length > 0;
    const activeFilterBadges = useMemo<FilteredEmptyStateBadge[]>(() => {
      const badges: FilteredEmptyStateBadge[] = [];
      if (posGroup !== 'ALL') {
        badges.push({ label: `Position: ${posGroup}`, tone: 'emerald' });
      }
      badges.push({ label: `X: ${xMetric.label}`, tone: 'sky' });
      badges.push({ label: `Y: ${yMetric.label}`, tone: 'sky' });
      if (showTargetOverlay) {
        badges.push({ label: 'Shortlist Overlay On', tone: 'amber' });
      }
      if (benchmarkMode === 'starters') {
        badges.push({ label: 'Benchmark: Starters', tone: 'slate' });
      }
      return badges;
    }, [posGroup, xMetric.label, yMetric.label, showTargetOverlay, benchmarkMode]);

    const emptyStateDescription =
      posGroup !== 'ALL'
        ? `No squad players${showTargetOverlay ? ' or shortlist targets' : ''} in ${posGroup} have values for ${xMetric.label} and ${yMetric.label}.`
        : `No players have recorded values for both ${xMetric.label} and ${yMetric.label}.`;

    return (
      <div className="rounded-xl border surface-elevated p-4 space-y-3 min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <SectionHeading level={2} scale="section" className="text-white">
              Interactive Squad Scatter Explorer
            </SectionHeading>
            <p className="type-body text-slate-400">
              {squadEntries.length} squad players
              {showTargetOverlay && targetEntries.length > 0
                ? ` · ${targetEntries.length} shortlist targets`
                : ''}
              {' · '}Dashed crosshair marks {effectiveBenchmarkLabel}
            </p>
          </div>

          <ChartRankedListToggle
            idPrefix={viewTogglePrefix}
            mode={viewMode}
            onChange={handleViewModeChange}
            ariaLabel="Switch squad scatter explorer between chart and ranked list"
            count={allEntries.length}
          />
        </div>

        {/* Control Row 1: Quick Presets + Position Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {SCATTER_PRESETS.map((p) => (
              <ToggleButton
                key={p.key}
                pressed={activePreset === p.key}
                onClick={() => applyPreset(p.key)}
                className={`min-h-[44px] desktop-shell:min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  activePreset === p.key
                    ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                    : 'surface-recessed text-slate-400 hover:text-slate-200'
                }`}
              >
                {p.label}
              </ToggleButton>
            ))}
          </div>

          <div className="flex flex-wrap gap-1">
            {(['ALL', 'GK', 'DEF', 'MID', 'FWD'] as const).map((g) => (
              <ToggleButton
                key={g}
                pressed={posGroup === g}
                onClick={() => setPosGroup(g)}
                className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                  posGroup === g
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-900/95 text-slate-400 border-slate-800 hover:text-slate-200'
                }`}
              >
                {g}
              </ToggleButton>
            ))}
          </div>
        </div>

        {/* Control Row 2: Custom X/Y Axis Pickers + Swap + Shortlist Overlay & Benchmark Switch */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 pt-2 border-t border-slate-800/80">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] sm:flex sm:flex-wrap sm:items-center gap-2 min-w-0">
            <div className="col-start-1 row-start-1 flex items-center gap-1.5 min-w-0">
              <label
                htmlFor={xSelectId}
                className="type-meta font-semibold text-slate-400 shrink-0 w-11 sm:w-auto"
              >
                X Axis
              </label>
              <select
                id={xSelectId}
                aria-label="Select X axis metric"
                value={xAxisId}
                onChange={(e) => setXAxisId(e.target.value as ScatterMetricId)}
                className="min-h-[44px] desktop-shell:min-h-[34px] flex-1 sm:flex-initial min-w-0 w-full sm:w-auto max-w-full rounded-lg border border-slate-700 surface-recessed px-3 text-xs font-medium text-slate-100 focus:border-sky-400 focus:outline-none cursor-pointer"
              >
                {SCATTER_METRIC_GROUPS.map((group) => (
                  <optgroup key={group.id} label={group.label}>
                    {group.metrics.map((metric) => (
                      <option key={metric.id} value={metric.id}>
                        {metric.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleSwapAxes}
              aria-label="Swap X and Y axes"
              title="Swap X and Y axes"
              className="col-start-2 row-start-1 row-span-2 self-center sm:self-auto min-h-[44px] min-w-[44px] desktop-shell:min-h-[34px] desktop-shell:min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-700 surface-recessed text-slate-300 hover:text-sky-300 hover:border-sky-500/50 transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeftRight aria-hidden="true" className="w-4 h-4" />
            </button>

            <div className="col-start-1 row-start-2 flex items-center gap-1.5 min-w-0">
              <label
                htmlFor={ySelectId}
                className="type-meta font-semibold text-slate-400 shrink-0 w-11 sm:w-auto"
              >
                Y Axis
              </label>
              <select
                id={ySelectId}
                aria-label="Select Y axis metric"
                value={yAxisId}
                onChange={(e) => setYAxisId(e.target.value as ScatterMetricId)}
                className="min-h-[44px] desktop-shell:min-h-[34px] flex-1 sm:flex-initial min-w-0 w-full sm:w-auto max-w-full rounded-lg border border-slate-700 surface-recessed px-3 text-xs font-medium text-slate-100 focus:border-sky-400 focus:outline-none cursor-pointer"
              >
                {SCATTER_METRIC_GROUPS.map((group) => (
                  <optgroup key={group.id} label={group.label}>
                    {group.metrics.map((metric) => (
                      <option key={metric.id} value={metric.id}>
                        {metric.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={showTargetOverlay}
              onClick={() => setShowTargetOverlay((prev) => !prev)}
              disabled={!hasAnyTargets}
              className={`min-h-[44px] desktop-shell:min-h-[34px] inline-flex items-center gap-2 px-3 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap ${
                !hasAnyTargets
                  ? 'surface-recessed text-slate-500 border-slate-800 cursor-not-allowed'
                  : showTargetOverlay
                    ? 'bg-sky-500/20 text-sky-200 border-sky-400/60 cursor-pointer'
                    : 'surface-recessed text-slate-300 border-slate-700 hover:border-sky-400/50 cursor-pointer'
              }`}
            >
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rotate-45 inline-block shrink-0 bg-sky-400"
              />
              <span>
                Overlay Shortlist Targets
                {hasAnyTargets
                  ? ` (${showTargetOverlay ? matchingPositionTargets.length : recruitmentTargets.length})`
                  : ''}
              </span>
            </button>

            <div
              role="group"
              aria-label="Scatter benchmark baseline"
              className="inline-flex items-center rounded-lg border border-slate-800 surface-recessed p-0.5"
            >
              <span className="px-2 type-meta font-semibold text-slate-400">Benchmark:</span>
              <button
                type="button"
                aria-pressed={benchmarkMode === 'starters'}
                onClick={() => setBenchmarkMode('starters')}
                className={`min-h-[44px] desktop-shell:min-h-[30px] px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  benchmarkMode === 'starters'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Starters
              </button>
              <button
                type="button"
                aria-pressed={benchmarkMode === 'squad'}
                onClick={() => setBenchmarkMode('squad')}
                className={`min-h-[44px] desktop-shell:min-h-[30px] px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  benchmarkMode === 'squad'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Squad Avg
              </button>
            </div>
          </div>
        </div>

        {/* Inline non-blocking notice when match-only axes are chosen with target overlay enabled */}
        {showTargetOverlay && !targetsSupportedOnAxes && (
          <div
            role="status"
            className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
          >
            Shortlist targets are hidden on{' '}
            <span className="font-semibold">{unsupportedTargetAxes.join(' and ')}</span> because
            decoded recruitment targets do not include season per-90 or match-rating stats. Squad
            players remain plotted.
          </div>
        )}

        {viewMode === 'list' ? (
          <div {...getTabPanelProps(viewTogglePrefix, 'list')}>
            {allEntries.length === 0 ? (
              <FilteredEmptyState
                title="No players match the current scatter filters"
                description={emptyStateDescription}
                activeFilters={activeFilterBadges}
                onReset={handleResetFilters}
                resetLabel="Reset Filters"
              />
            ) : (
              <div
                ref={rankedListWrapperRef}
                style={{ height: `${Math.min(420, Math.max(72, rankedRows.length * 72))}px` }}
              >
                <VList
                  ref={rankedListRef}
                  className="h-full overscroll-contain pr-0.5"
                  style={{ height: '100%' }}
                  itemSize={64}
                  ssrCount={8}
                  item={VirtualScatterRowItem}
                  data={rankedRows}
                  data-testid="scatter-ranked-virtual-list"
                >
                  {(row, index) => {
                    const { rank, entry, xVal, yVal, quadrantLabel, quadrantTone } = row;
                    const rowGapClass = index < rankedRows.length - 1 ? 'pb-2' : undefined;
                    if (entry.kind === 'target') {
                      const target = entry.target;
                      const econ = formatTargetEconomics(target);
                      return (
                        <div key={entry.id} className={rowGapClass}>
                          <div className="w-full min-h-[52px] text-left rounded-xl border border-sky-500/35 surface-recessed px-3 py-2 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-6 font-mono type-meta font-bold text-slate-500 shrink-0">
                                #{rank}
                              </span>
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                  <span
                                    aria-hidden="true"
                                    className="w-2 h-2 rotate-45 inline-block shrink-0 bg-sky-400"
                                  />
                                  <span className="text-xs font-semibold text-white truncate">
                                    {target.name}
                                  </span>
                                  <span className="font-mono type-meta text-sky-300 shrink-0">
                                    {target.primaryPosition}
                                  </span>
                                  <StatusBadge tone="info" className="shrink-0">
                                    Shortlist Target
                                  </StatusBadge>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <StatusBadge tone={quadrantSemanticTone(quadrantTone)}>
                                    {quadrantLabel}
                                  </StatusBadge>
                                  {econ && (
                                    <span className="type-meta font-mono text-slate-400 truncate">
                                      {econ}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                            <div className="text-right font-mono tabular-nums shrink-0">
                              <div className="type-meta font-bold text-white">
                                {xMetric.shortLabel}: {formatAxisVal(xVal, 'x')}
                              </div>
                              <div className="type-meta text-sky-300">
                                {yMetric.shortLabel}: {formatAxisVal(yVal, 'y')}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    const p = entry.player;
                    return (
                      <div key={entry.id} className={rowGapClass}>
                        <button
                          type="button"
                          onClick={() => {
                            emitScatterInteraction('profile_opened', {
                              targetKind: 'squad',
                              resultCount: allEntries.length,
                            });
                            onSelectPlayer?.(p);
                          }}
                          className="w-full min-h-[52px] text-left rounded-xl border surface-recessed hover:border-emerald-500/40 px-3 py-2 flex items-center justify-between gap-2 transition cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-6 font-mono type-meta font-bold text-slate-500 shrink-0">
                              #{rank}
                            </span>
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-xs font-semibold text-white truncate">
                                  {p.name}
                                </span>
                                <span className="font-mono type-meta text-emerald-300 shrink-0">
                                  {p.position}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <StatusBadge tone={quadrantSemanticTone(quadrantTone)}>
                                  {quadrantLabel}
                                </StatusBadge>
                                <span className="type-meta font-mono text-amber-300">
                                  {p.ability.toFixed(1)}★
                                </span>
                              </div>
                            </div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div className="type-meta font-bold text-white">
                              {xMetric.shortLabel}: {formatAxisVal(xVal, 'x')}
                            </div>
                            <div className="type-meta text-sky-300">
                              {yMetric.shortLabel}: {formatAxisVal(yVal, 'y')}
                            </div>
                          </div>
                        </button>
                      </div>
                    );
                  }}
                </VList>
              </div>
            )}
          </div>
        ) : (
          <div {...getTabPanelProps(viewTogglePrefix, 'chart')} className="space-y-3">
            {allEntries.length === 0 ? (
              <FilteredEmptyState
                title="No players match the current scatter filters"
                description={emptyStateDescription}
                activeFilters={activeFilterBadges}
                onReset={handleResetFilters}
                resetLabel="Reset Filters"
              />
            ) : (
              <>
                <ResponsiveChartFrame
                  fallbackWidth={isMobile ? 360 : 680}
                  minWidth={260}
                  height={(w) => (w < 480 ? 265 : 300)}
                >
                  {({ width, height }) => {
                    const padL = isMobile ? 56 : 64;
                    const padR = 20;
                    const padT = 22;
                    const padB = 38;
                    const plotW = width - padL - padR;
                    const plotH = height - padT - padB;
                    const xSpan = Math.max(0.01, xBounds.max - xBounds.min);
                    const ySpan = Math.max(0.01, yBounds.max - yBounds.min);
                    const mapX = (v: number) =>
                      padL +
                      ((Math.min(xBounds.max, Math.max(xBounds.min, v)) - xBounds.min) / xSpan) *
                        plotW;
                    const mapY = (v: number) =>
                      padT +
                      plotH -
                      ((Math.min(yBounds.max, Math.max(yBounds.min, v)) - yBounds.min) / ySpan) *
                        plotH;

                    return (
                      <svg
                        width={width}
                        height={height}
                        viewBox={`0 0 ${width} ${height}`}
                        role="img"
                        aria-label={`Interactive scatter plot: ${xMetric.label} vs ${yMetric.label}`}
                        className="block w-full rounded-lg surface-recessed border select-none"
                      >
                        <ScatterStaticPlotLayer
                          width={width}
                          height={height}
                          padL={padL}
                          padR={padR}
                          padT={padT}
                          plotW={plotW}
                          plotH={plotH}
                          xBounds={xBounds}
                          yBounds={yBounds}
                          effectiveMidX={effectiveMidX}
                          effectiveMidY={effectiveMidY}
                          cornerLabels={cornerLabels}
                          xFormatKind={xMetric.formatKind}
                          yFormatKind={yMetric.formatKind}
                          currencySymbol={currencySymbol}
                          squadEntries={squadEntries}
                          plottedTargetEntries={plottedTargetEntries}
                          selectedPlayerId={selectedPlayerId}
                          dotR={dotR}
                          selDotR={selDotR}
                          hitR={hitR}
                          onHoverEntry={handleHoverEntry}
                          onLeaveEntry={handleLeaveEntry}
                          onClickSquadEntry={handleClickSquadEntry}
                          onClickTargetEntry={handleClickTargetEntry}
                        />

                        {/* Active hover/pin highlight overlay (includes pinned targets beyond top-N cap) */}
                        {activeEntry &&
                          (activeEntry.kind === 'squad'
                            ? (() => {
                                const marker = resolveSquadMarkerMeta(activeEntry.player);
                                return renderSquadMarkerShape(
                                  marker.shape,
                                  mapX(activeEntry.xVal),
                                  mapY(activeEntry.yVal),
                                  selDotR,
                                  {
                                    'data-scatter-active-highlight': 'squad',
                                    fill: marker.color,
                                    fillOpacity: 0.96,
                                    stroke: CHART_COLORS.white,
                                    strokeWidth: 2,
                                    pointerEvents: 'none',
                                  },
                                );
                              })()
                            : (() => {
                                const x = mapX(activeEntry.xVal);
                                const y = mapY(activeEntry.yVal);
                                const r = selDotR + 1.2;
                                const points = `${x},${y - r} ${x + r},${y} ${x},${y + r} ${x - r},${y}`;
                                return (
                                  <polygon
                                    data-scatter-active-highlight="target"
                                    points={points}
                                    fill={CHART_COLORS.sky[400]}
                                    fillOpacity={0.98}
                                    stroke={CHART_COLORS.white}
                                    strokeWidth={2}
                                    pointerEvents="none"
                                  />
                                );
                              })())}
                      </svg>
                    );
                  }}
                </ResponsiveChartFrame>

                {showTargetOverlay &&
                  targetsSupportedOnAxes &&
                  targetEntries.length > MAX_SCATTER_SVG_TARGETS && (
                    <div
                      role="status"
                      className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200"
                    >
                      Showing top {MAX_SCATTER_SVG_TARGETS} of {targetEntries.length} matching
                      shortlist targets on the chart for smooth interaction. Switch to{' '}
                      <span className="font-semibold">Ranked List</span> to browse all{' '}
                      {targetEntries.length} targets.
                    </div>
                  )}

                {/* Compact Inline Legend */}
                <div
                  data-testid="scatter-inline-legend"
                  className="flex flex-wrap items-center justify-center gap-4 type-meta text-slate-400"
                >
                  {SQUAD_LEGEND_ITEMS.map((item) => (
                    <span key={item.label} className="inline-flex items-center gap-1.5">
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 12 12"
                        role="img"
                        aria-hidden="true"
                        className="shrink-0"
                      >
                        {renderSquadMarkerShape(item.shape, 6, 6, 4.2, {
                          fill: item.color,
                          stroke: CHART_COLORS.slate[900],
                          strokeWidth: 0.8,
                        })}
                      </svg>
                      {item.label}
                    </span>
                  ))}
                  {showTargetOverlay && targetsSupportedOnAxes && (
                    <span className="inline-flex items-center gap-1.5 text-sky-200 font-semibold">
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 12 12"
                        role="img"
                        aria-hidden="true"
                        className="shrink-0"
                      >
                        <polygon
                          data-scatter-shape="diamond"
                          points="6,1 11,6 6,11 1,6"
                          fill={CHART_COLORS.sky[400]}
                          stroke={CHART_COLORS.slate[900]}
                          strokeWidth={0.8}
                        />
                      </svg>
                      Shortlist Target
                    </span>
                  )}
                </div>

                {/* Companion Keyboard Stepper & Docked Inspection Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
                    <div
                      data-testid="scatter-inspection-live-region"
                      aria-live="polite"
                      aria-atomic="true"
                      className="min-w-0 flex-1"
                    >
                      {activeEntry ? (
                        (() => {
                          const quad = classifyCustomScatterQuadrant(
                            xMetric,
                            yMetric,
                            activeEntry.xVal,
                            activeEntry.yVal,
                            effectiveMidX,
                            effectiveMidY,
                            activePreset,
                          );

                          if (activeEntry.kind === 'target') {
                            const target = activeEntry.target;
                            const econ = formatTargetEconomics(target);
                            return (
                              <div className="rounded-xl border border-sky-500/45 surface-recessed px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      aria-hidden="true"
                                      className="w-2.5 h-2.5 rotate-45 inline-block shrink-0 bg-sky-400"
                                    />
                                    <span className="font-semibold text-white truncate">
                                      {target.name}
                                    </span>
                                    <span className="font-mono type-meta text-sky-300">
                                      ({target.primaryPosition})
                                    </span>
                                    <StatusBadge tone="info">Shortlist Target</StatusBadge>
                                    <StatusBadge tone={quadrantSemanticTone(quad.tone)}>
                                      {quad.label}
                                    </StatusBadge>
                                  </div>
                                  <div className="type-meta font-mono text-slate-300 tabular-nums">
                                    {xMetric.label}: {formatAxisVal(activeEntry.xVal, 'x')} ·{' '}
                                    {yMetric.label}: {formatAxisVal(activeEntry.yVal, 'y')}
                                    {econ ? ` · ${econ}` : ''}
                                  </div>
                                </div>
                              </div>
                            );
                          }

                          const activePlayer = activeEntry.player;
                          const marker = resolveSquadMarkerMeta(activePlayer);
                          return (
                            <div className="rounded-xl border border-emerald-500/35 surface-recessed px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-white truncate">
                                    {activePlayer.name}
                                  </span>
                                  <span className="font-mono type-meta text-emerald-300">
                                    ({activePlayer.position})
                                  </span>
                                  <StatusBadge tone={marker.tone}>{marker.category}</StatusBadge>
                                  <StatusBadge tone={quadrantSemanticTone(quad.tone)}>
                                    {quad.label}
                                  </StatusBadge>
                                </div>
                                <div className="type-meta font-mono text-slate-300 tabular-nums">
                                  {xMetric.label}: {formatAxisVal(activeEntry.xVal, 'x')} ·{' '}
                                  {yMetric.label}: {formatAxisVal(activeEntry.yVal, 'y')} ·{' '}
                                  {activePlayer.ability.toFixed(1)}★
                                </div>
                              </div>
                            </div>
                          );
                        })()
                      ) : (
                        <div className="rounded-lg border surface-recessed px-3 py-1.5 type-meta text-slate-400">
                          Select any marker to inspect player or target details &amp; quadrant
                          verdict, or switch to Ranked List.
                        </div>
                      )}
                    </div>
                    {activeEntry?.kind === 'squad' && onSelectPlayer && (
                      <button
                        type="button"
                        onClick={() => {
                          emitScatterInteraction('profile_opened', {
                            targetKind: 'squad',
                            resultCount: allEntries.length,
                          });
                          onSelectPlayer(activeEntry.player);
                        }}
                        className="min-h-[44px] desktop-shell:min-h-[32px] px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-semibold text-emerald-300 cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        Open Profile →
                      </button>
                    )}
                  </div>
                  <ChartPointInspector
                    mode="stepper"
                    count={rankedRows.length}
                    activeIndex={activeRankedIndex}
                    onSelectIndex={(nextIndex) => {
                      const row = rankedRows[nextIndex];
                      if (!row) return;
                      setHoveredEntry(null);
                      setPinnedEntry(row.entry);
                      emitScatterInteraction('stepper', {
                        targetKind: row.entry.kind,
                        resultCount: allEntries.length,
                      });
                    }}
                    onClearPin={() => {
                      setHoveredEntry(null);
                      setPinnedEntry(null);
                    }}
                    previousLabel="Previous scatter entry"
                    nextLabel="Next scatter entry"
                    groupLabel="Step through scatter plot entries"
                    statusLabel={
                      activeRankedIndex >= 0
                        ? `${activeRankedIndex + 1}/${rankedRows.length}`
                        : `0/${rankedRows.length}`
                    }
                  />
                </div>
              </>
            )}
          </div>
        )}
      </div>
    );
  },
);
InteractiveScatterExplorer.displayName = 'InteractiveScatterExplorer';

export interface SquadDepthAndPlannerChartProps {
  positionalNeeds: PositionalSigningNeed[];
  squadPlanner?: SquadPlannerSlot[] | null;
  lastMatchTactic?: LastMatchTacticBlueprint | null;
}

export const SquadDepthAndPlannerChart: React.FC<SquadDepthAndPlannerChartProps> = React.memo(
  ({ positionalNeeds, squadPlanner = null, lastMatchTactic = null }) => {
    const plannerSlots = useMemo(
      () => (Array.isArray(squadPlanner) ? squadPlanner : []),
      [squadPlanner],
    );

    // Extract distinct season offsets (FM27 stores 0 = Current, 1 = Next, 2 = +2)
    const availableSeasons = useMemo(() => {
      const set = new Set<number>();
      for (const s of plannerSlots) {
        set.add(typeof s.seasonOffset === 'number' ? s.seasonOffset : 0);
      }
      return Array.from(set).sort((a, b) => a - b);
    }, [plannerSlots]);

    const [selectedSeason, setSelectedSeason] = useState<number>(0);
    const activeSeason = availableSeasons.includes(selectedSeason)
      ? selectedSeason
      : (availableSeasons[0] ?? 0);

    // Active XI position codes from the last-match/active tactic blueprint
    const activeXiCodes = useMemo(() => {
      const codes = new Set<string>();
      const starters = lastMatchTactic?.starters || [];
      for (const st of starters) {
        const ipCode = normalizeTacticPositionToPlannerCode(st.position);
        if (ipCode) codes.add(ipCode);
        const oopCode = normalizeTacticPositionToPlannerCode(st.outOfPossessionPosition);
        if (oopCode) codes.add(oopCode);
      }
      return codes;
    }, [lastMatchTactic]);

    const [plannerScope, setPlannerScope] = useState<'xi' | 'all'>(() =>
      activeXiCodes.size > 0 ? 'xi' : 'all',
    );

    // Lookup map for Next Season (+1) depth per slot index so Current Season cards
    // can flag expiring-contract drop-offs immediately.
    const nextSeasonCountBySlot = useMemo(() => {
      const map = new Map<number, number>();
      for (const s of plannerSlots) {
        if ((s.seasonOffset ?? 0) === 1) {
          map.set(s.slot, s.playerNames.length);
        }
      }
      return map;
    }, [plannerSlots]);

    const seasonSlots = useMemo(() => {
      return plannerSlots
        .filter((s) => (s.seasonOffset ?? 0) === activeSeason && s.playerNames.length > 0)
        .map((s) => ({
          raw: s,
          meta: resolveSquadPlannerSlotMeta(s),
        }))
        .sort((a, b) => a.meta.sortOrder - b.meta.sortOrder);
    }, [plannerSlots, activeSeason]);

    const xiFilteredSlots = useMemo(() => {
      if (activeXiCodes.size === 0) return [];
      return seasonSlots.filter(({ meta }) => {
        if (activeXiCodes.has(meta.code)) return true;
        // Treat DC <-> DCR/DCL, MC <-> MCR/MCL, STC <-> STCR/STCL as matching central roles
        if (meta.code === 'DC' && (activeXiCodes.has('DCR') || activeXiCodes.has('DCL')))
          return true;
        if ((meta.code === 'DCR' || meta.code === 'DCL') && activeXiCodes.has('DC')) return true;
        if (meta.code === 'MC' && (activeXiCodes.has('MCR') || activeXiCodes.has('MCL')))
          return true;
        if ((meta.code === 'MCR' || meta.code === 'MCL') && activeXiCodes.has('MC')) return true;
        if (meta.code === 'DM' && (activeXiCodes.has('DMR') || activeXiCodes.has('DML')))
          return true;
        if ((meta.code === 'DMR' || meta.code === 'DML') && activeXiCodes.has('DM')) return true;
        if (meta.code === 'STC' && (activeXiCodes.has('STCR') || activeXiCodes.has('STCL')))
          return true;
        if ((meta.code === 'STCR' || meta.code === 'STCL') && activeXiCodes.has('STC')) return true;
        return false;
      });
    }, [seasonSlots, activeXiCodes]);

    const canFilterXi = xiFilteredSlots.length > 0;
    const effectiveScope: 'xi' | 'all' = canFilterXi ? plannerScope : 'all';
    const visiblePlannerSlots = effectiveScope === 'xi' ? xiFilteredSlots : seasonSlots;

    const seasonCountMap = useMemo(() => {
      const map = new Map<number, number>();
      for (const s of plannerSlots) {
        if (s.playerNames.length === 0) continue;
        const off = s.seasonOffset ?? 0;
        map.set(off, (map.get(off) || 0) + 1);
      }
      return map;
    }, [plannerSlots]);

    const handlePlannerScopeChange = (nextScope: 'xi' | 'all') => {
      if (nextScope === effectiveScope) return;
      setPlannerScope(nextScope);
      captureEvent('squad_planner_interacted', {
        control: 'scope',
        scope: nextScope,
        season_offset: Math.max(0, activeSeason),
        slot_count: nextScope === 'xi' ? xiFilteredSlots.length : seasonSlots.length,
      });
    };

    const handlePlannerSeasonChange = (nextSeason: number) => {
      if (nextSeason === activeSeason) return;
      setSelectedSeason(nextSeason);
      const nextSeasonSlots = plannerSlots
        .filter((s) => (s.seasonOffset ?? 0) === nextSeason && s.playerNames.length > 0)
        .map((s) => ({
          raw: s,
          meta: resolveSquadPlannerSlotMeta(s),
        }));
      const nextXiSlots =
        activeXiCodes.size > 0
          ? nextSeasonSlots.filter(({ meta }) => {
              if (activeXiCodes.has(meta.code)) return true;
              if (meta.code === 'DC' && (activeXiCodes.has('DCR') || activeXiCodes.has('DCL')))
                return true;
              if ((meta.code === 'DCR' || meta.code === 'DCL') && activeXiCodes.has('DC'))
                return true;
              if (meta.code === 'MC' && (activeXiCodes.has('MCR') || activeXiCodes.has('MCL')))
                return true;
              if ((meta.code === 'MCR' || meta.code === 'MCL') && activeXiCodes.has('MC'))
                return true;
              if (meta.code === 'DM' && (activeXiCodes.has('DMR') || activeXiCodes.has('DML')))
                return true;
              if ((meta.code === 'DMR' || meta.code === 'DML') && activeXiCodes.has('DM'))
                return true;
              if (meta.code === 'STC' && (activeXiCodes.has('STCR') || activeXiCodes.has('STCL')))
                return true;
              if ((meta.code === 'STCR' || meta.code === 'STCL') && activeXiCodes.has('STC'))
                return true;
              return false;
            })
          : [];
      const nextScope: 'xi' | 'all' = nextXiSlots.length > 0 ? plannerScope : 'all';
      captureEvent('squad_planner_interacted', {
        control: 'season',
        scope: nextScope,
        season_offset: Math.max(0, nextSeason),
        slot_count: nextScope === 'xi' ? nextXiSlots.length : nextSeasonSlots.length,
      });
    };

    if (positionalNeeds.length === 0 && plannerSlots.length === 0) {
      return null;
    }

    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <SectionHeading level={2} scale="section" className="text-white">
              Primary Positional Depth &amp; FM27 Squad Planner
            </SectionHeading>
            <p className="type-body text-slate-400">
              Senior primary depth separated from First-Team Ready U21s, raw Academy prospects, and
              secondary cover
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 type-meta text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-md bg-emerald-500" /> Senior
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-md bg-emerald-400" /> Ready U21
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-md bg-sky-500/80" /> Academy
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-md bg-slate-500" /> Cover
            </span>
          </div>
        </div>

        {positionalNeeds.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {positionalNeeds.map((n) => {
              const seniorCount = n.seniorPrimaryPlayers.length;
              const readyYouthCount = n.firstTeamReadyYouthPlayers?.length ?? 0;
              const academyCount =
                n.academyProspectPlayers?.length ??
                Math.max(0, n.youthReservePlayers.length - readyYouthCount);
              const coverCount = n.secondaryCoverPlayers.length;
              const maxBar = Math.max(
                5,
                n.idealMax + 1,
                seniorCount + readyYouthCount + academyCount + coverCount,
              );
              const statusTone =
                n.status === 'Need Signing'
                  ? 'text-rose-400'
                  : n.status === 'Promote Internal'
                    ? 'text-emerald-300'
                    : n.hasSuccessionGap
                      ? 'text-amber-300'
                      : n.status === 'Overstocked'
                        ? 'text-sky-300'
                        : 'text-emerald-400';
              return (
                <div key={n.code} className="rounded-lg border surface-recessed p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">
                      {n.code}{' '}
                      <span className="type-meta font-normal text-slate-400">
                        ({n.idealMin}–{n.idealMax} target)
                      </span>
                    </span>
                    <span className={`type-meta font-semibold ${statusTone}`}>
                      {n.status === 'Need Signing'
                        ? 'Need'
                        : n.status === 'Promote Internal'
                          ? 'Promote U21'
                          : n.hasSuccessionGap
                            ? 'Succession'
                            : n.status}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden flex">
                    {seniorCount > 0 && (
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${(seniorCount / maxBar) * 100}%` }}
                      />
                    )}
                    {readyYouthCount > 0 && (
                      <div
                        className="h-full bg-emerald-400"
                        style={{ width: `${(readyYouthCount / maxBar) * 100}%` }}
                      />
                    )}
                    {academyCount > 0 && (
                      <div
                        className="h-full bg-sky-500/80"
                        style={{ width: `${(academyCount / maxBar) * 100}%` }}
                      />
                    )}
                    {coverCount > 0 && (
                      <div
                        className="h-full bg-slate-500"
                        style={{ width: `${(coverCount / maxBar) * 100}%` }}
                      />
                    )}
                  </div>
                  <div className="type-meta font-mono text-slate-400">
                    {seniorCount} senior
                    {readyYouthCount > 0 ? ` · ${readyYouthCount} ready U21` : ''}
                    {academyCount > 0 ? ` · ${academyCount} academy` : ''}
                    {coverCount > 0 ? ` · ${coverCount} cover` : ''}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {plannerSlots.length > 0 && (
          <div className="space-y-3 pt-3 border-t border-slate-800">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
              <div>
                <div className="heading-card text-white">
                  In-Game FM27 Squad Planner
                  <span className="ml-2 type-meta font-mono font-normal text-slate-400">
                    ({visiblePlannerSlots.length} {effectiveScope === 'xi' ? 'tactic' : 'pitch'}{' '}
                    positions)
                  </span>
                </div>
                <p className="mt-0.5 type-body leading-relaxed text-slate-400">
                  Your in-game FM27 pecking order (1st → 2nd → 3rd choice) per pitch position across
                  3 seasons. Switch seasons to spot where expiring contracts thin your depth next
                  year.
                </p>
              </div>

              {canFilterXi && (
                <div className="flex flex-wrap max-w-full gap-1 sm:inline-flex sm:shrink-0 rounded-lg border surface-recessed p-0.5 self-start">
                  {(
                    [
                      ['xi', `Active XI (${xiFilteredSlots.length})`],
                      ['all', `All Positions (${seasonSlots.length})`],
                    ] as const
                  ).map(([scopeKey, label]) => (
                    <ToggleButton
                      key={scopeKey}
                      pressed={effectiveScope === scopeKey}
                      onClick={() => handlePlannerScopeChange(scopeKey)}
                      className={`min-h-[44px] desktop-shell:min-h-[30px] inline-flex items-center justify-center max-w-full px-3 py-1 rounded-md type-meta font-semibold transition-colors ${
                        effectiveScope === scopeKey
                          ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                          : 'border border-transparent text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </ToggleButton>
                  ))}
                </div>
              )}
            </div>

            {/* 3-Season Planner Selector */}
            {availableSeasons.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {availableSeasons.map((offset) => {
                  const isSelected = activeSeason === offset;
                  const count = seasonCountMap.get(offset) || 0;
                  return (
                    <ToggleButton
                      key={offset}
                      pressed={isSelected}
                      onClick={() => handlePlannerSeasonChange(offset)}
                      className={`min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center justify-center max-w-full rounded-md border px-3 py-1 type-meta font-medium transition-colors ${
                        isSelected
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                          : 'surface-recessed text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      {formatSquadPlannerSeasonLabel(offset)}{' '}
                      <span className="font-mono type-meta">({count})</span>
                    </ToggleButton>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {visiblePlannerSlots.map(({ raw: slot, meta }, idx) => {
                const nextYrCount =
                  activeSeason === 0 && nextSeasonCountBySlot.size > 0
                    ? (nextSeasonCountBySlot.get(slot.slot) ?? 0)
                    : null;
                const isThinNextYear =
                  nextYrCount !== null && nextYrCount <= 1 && nextYrCount < slot.playerNames.length;
                const topChoices = slot.playerNames.slice(0, 3);
                const extraCount = Math.max(0, slot.playerNames.length - 3);

                return (
                  <div
                    key={`${slot.seasonOffset}-${slot.slot}-${idx}`}
                    className="rounded-lg border surface-recessed p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <StatusBadge tone="positive" className="font-mono shrink-0">
                          {meta.code}
                        </StatusBadge>
                        <span className="type-meta font-semibold text-slate-200 truncate">
                          {meta.label}
                        </span>
                      </div>
                      {isThinNextYear ? (
                        <StatusBadge tone="warning" className="font-mono shrink-0">
                          Next yr: {nextYrCount}
                        </StatusBadge>
                      ) : (
                        <span className="font-mono type-meta text-slate-500 shrink-0">
                          {slot.playerNames.length} deep
                        </span>
                      )}
                    </div>

                    <ol className="space-y-0.5 type-meta leading-snug">
                      {topChoices.map((name, i) => (
                        <li
                          key={`${name}-${i}`}
                          className="flex items-baseline gap-1.5 text-slate-300"
                        >
                          <span
                            className={`font-mono type-meta shrink-0 ${
                              i === 0 ? 'font-bold text-emerald-400' : 'text-slate-500'
                            }`}
                          >
                            {i + 1}.
                          </span>
                          <span className={i === 0 ? 'font-medium text-white' : 'text-slate-300'}>
                            {name}
                          </span>
                        </li>
                      ))}
                    </ol>

                    {extraCount > 0 && (
                      <div className="type-meta font-mono text-slate-500">
                        +{extraCount} more in planner
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  },
);
SquadDepthAndPlannerChart.displayName = 'SquadDepthAndPlannerChart';
