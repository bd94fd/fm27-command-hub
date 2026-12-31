import React, { useState } from 'react';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import type {
  ComparisonChartMode,
  MultiPlayerComparisonDataset,
} from '../../utils/playerComparisonEngine';
import { resolveTouchTooltipSelection } from '../../utils/mobileChartHelpers';
import { MISSING_VALUE } from '../../utils/formatting';
import { ChartPointInspector } from './ChartPointInspector';
import { getSeriesEncoding, SeriesLegendSwatch, SeriesMarker } from './chartSeriesEncoding';
import { ResponsiveChartFrame } from './ResponsiveChartFrame';

export interface MultiPlayerComparisonChartProps {
  dataset: MultiPlayerComparisonDataset;
  initialMode?: ComparisonChartMode;
  controlledMode?: ComparisonChartMode;
  size?: number;
}

export const MultiPlayerComparisonChart: React.FC<MultiPlayerComparisonChartProps> = ({
  dataset,
  initialMode = 'radar',
  controlledMode,
  size = 280,
}) => {
  const [internalMode, setInternalMode] = useState<ComparisonChartMode>(initialMode);
  const mode = controlledMode ?? internalMode;
  const modeTabs: readonly { id: ComparisonChartMode; label: string }[] = [
    { id: 'radar', label: 'Radar' },
    { id: 'pizza', label: 'Pizza %' },
    { id: 'bars', label: 'Bars' },
  ];
  const modeTablist = useRovingTablist<ComparisonChartMode>({
    items: modeTabs.map((tab) => tab.id),
    activeId: mode,
    onChange: setInternalMode,
    ariaLabel: 'Comparison chart mode',
  });
  const [pinnedAxisKey, setPinnedAxisKey] = useState<string | null>(null);
  const [hoveredAxisKey, setHoveredAxisKey] = useState<string | null>(null);
  const { players, colors, radarAxes, pizzaSlices, barMetrics } = dataset;

  if (players.length === 0) {
    return (
      <div className="rounded-xl border surface-recessed p-4 text-center text-xs text-slate-400">
        Select 1 to 3 players to compare.
      </div>
    );
  }

  const rings = [5, 10, 15, 20];
  const fallbackCanvas = Math.min(300, Math.max(240, Math.round(size)));

  const activeAxisKey = resolveTouchTooltipSelection(pinnedAxisKey, hoveredAxisKey);
  const activeAxis = radarAxes.find((a) => a.key === activeAxisKey) ?? null;

  return (
    <div className="space-y-3 min-w-0">
      {/* Mode switcher — hidden when parent renders a unified Head-to-Head + Chart tab bar */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        {!controlledMode && (
          <div
            {...modeTablist.getTablistProps()}
            className="inline-flex rounded-xl border surface-recessed p-1"
          >
            {modeTabs.map((tab, index) => (
              <button
                key={tab.id}
                {...modeTablist.getTabProps(tab.id, index)}
                className={`min-h-[44px] desktop-shell:min-h-[38px] px-4 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  mode === tab.id
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {/* Player series legend */}
        <div className="flex flex-wrap items-center gap-2 type-meta">
          {players.map((p, idx) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/70 px-3 py-1 text-slate-200"
            >
              <SeriesLegendSwatch seriesIndex={idx} color={colors[idx]} />
              <span className="font-medium truncate max-w-[120px]">{p.name}</span>
              <span className="type-meta text-slate-400 font-mono">{p.position}</span>
            </span>
          ))}
        </div>
      </div>

      {/* RADAR MODE */}
      {mode === 'radar' && (
        <div
          {...(!controlledMode ? modeTablist.getPanelProps('radar') : {})}
          className="flex flex-col items-center space-y-2"
        >
          <ResponsiveChartFrame
            fallbackWidth={fallbackCanvas}
            minWidth={240}
            maxWidth={300}
            height={(w) => w}
            className="flex justify-center"
          >
            {({ width, height }) => {
              const cx = width / 2;
              const cy = height / 2;
              const radius = Math.min(width, height) * 0.28;
              const getRadarPoint = (
                axisIndex: number,
                value: number,
                total: number,
              ): [number, number] => {
                const angle = (Math.PI * 2 * axisIndex) / total - Math.PI / 2;
                const clamped = Math.min(20, Math.max(1, value || 1));
                const r = (clamped / 20) * radius;
                return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
              };

              return (
                <svg
                  width={width}
                  height={height}
                  viewBox={`0 0 ${width} ${height}`}
                  role="img"
                  aria-label={`Multi-player radar comparison for ${players.map((p) => p.name).join(' vs ')}`}
                  className="block select-none"
                >
                  {rings.map((ring) => {
                    const pts = radarAxes
                      .map((_, i) => getRadarPoint(i, ring, radarAxes.length).join(','))
                      .join(' ');
                    return (
                      <polygon
                        key={ring}
                        points={pts}
                        fill="none"
                        stroke="rgba(148, 163, 184, 0.18)"
                        strokeWidth={ring === 20 ? 1.2 : 0.8}
                      />
                    );
                  })}
                  {radarAxes.map((ax, i) => {
                    const [x2, y2] = getRadarPoint(i, 20, radarAxes.length);
                    const [lx, ly] = getRadarPoint(i, 24.5, radarAxes.length);
                    const isSelected = activeAxisKey === ax.key;
                    return (
                      <g
                        key={ax.key}
                        onMouseEnter={() => setHoveredAxisKey(ax.key)}
                        onMouseLeave={() =>
                          setHoveredAxisKey((curr) => (curr === ax.key ? null : curr))
                        }
                        onClick={() =>
                          setPinnedAxisKey((curr) => (curr === ax.key ? null : ax.key))
                        }
                        className="cursor-pointer"
                      >
                        <line
                          x1={cx}
                          y1={cy}
                          x2={x2}
                          y2={y2}
                          stroke={isSelected ? '#34d399' : 'rgba(148, 163, 184, 0.18)'}
                          strokeWidth={isSelected ? 1.4 : 0.8}
                        />
                        <circle cx={lx} cy={ly} r={18} fill="transparent" />
                        <text
                          x={lx}
                          y={ly}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          className={`type-meta font-semibold ${
                            isSelected ? 'fill-white' : 'fill-slate-300'
                          }`}
                        >
                          {ax.label}
                        </text>
                      </g>
                    );
                  })}
                  {players.map((p, pIdx) => {
                    const validCoords = radarAxes
                      .map((ax, aIdx) => {
                        const val = ax.values[pIdx];
                        if (val === null) return null;
                        return {
                          key: ax.key,
                          point: getRadarPoint(aIdx, val, radarAxes.length),
                        };
                      })
                      .filter(
                        (entry): entry is { key: string; point: [number, number] } =>
                          entry !== null,
                      );
                    const polyPts = validCoords.map((entry) => entry.point.join(',')).join(' ');
                    const color = colors[pIdx];
                    const encoding = getSeriesEncoding(pIdx);
                    return (
                      <g key={p.id}>
                        {validCoords.length >= 3 && (
                          <polygon
                            points={polyPts}
                            fill={color}
                            fillOpacity={0.16}
                            stroke={color}
                            strokeWidth={2}
                            strokeDasharray={encoding.strokeDasharray}
                          />
                        )}
                        {validCoords.map(({ key, point: [x, y] }) => {
                          const isSelected = activeAxisKey === key;
                          return (
                            <SeriesMarker
                              key={key}
                              shape={encoding.shape}
                              cx={x}
                              cy={y}
                              r={isSelected ? 4.5 : 3}
                              fill={color}
                              stroke={isSelected ? '#ffffff' : 'none'}
                              strokeWidth={isSelected ? 1.2 : 0}
                            />
                          );
                        })}
                      </g>
                    );
                  })}
                </svg>
              );
            }}
          </ResponsiveChartFrame>

          <div aria-live="polite" aria-atomic="true" className="w-full">
            {activeAxis ? (
              <div className="w-full rounded-lg border border-emerald-500/30 bg-slate-900/95 px-3 py-2 type-meta flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-white">{activeAxis.label}</span>
                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                  {players.map((p, idx) => (
                    <span key={p.id} style={{ color: colors[idx] }}>
                      {p.name.split(' ').slice(-1)[0]}: {activeAxis.values[idx] ?? MISSING_VALUE}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="type-meta text-slate-500 text-center">
                Select any axis label or button below to inspect exact scores side-by-side
              </div>
            )}
          </div>

          <ChartPointInspector
            mode="discrete"
            groupLabel="Inspect comparison radar axes"
            items={radarAxes.map((ax) => ({
              id: ax.key,
              label: ax.label,
            }))}
            pinnedId={pinnedAxisKey}
            activeId={activeAxisKey}
            onPinChange={setPinnedAxisKey}
            onHoverChange={setHoveredAxisKey}
          />
        </div>
      )}

      {/* PIZZA PERCENTILE MODE */}
      {mode === 'pizza' && (
        <div {...(!controlledMode ? modeTablist.getPanelProps('pizza') : {})} className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {pizzaSlices.map((slice) => (
              <div key={slice.key} className="rounded-lg border surface-recessed p-3 space-y-1.5">
                <div className="flex items-center justify-between type-meta">
                  <span className="font-semibold text-slate-200">{slice.label}</span>
                  <span className="type-label text-slate-500 uppercase tracking-wider">
                    {slice.category}
                  </span>
                </div>
                <div className="space-y-1">
                  {players.map((p, idx) => {
                    const pct = slice.percentiles[idx];
                    const val = slice.values[idx];
                    const bucket = slice.buckets[idx];
                    const isRated = val !== null && pct !== null;
                    return (
                      <div key={p.id} className="space-y-0.5">
                        <div className="flex items-center justify-between type-meta font-mono">
                          <span className="text-slate-300 truncate max-w-[110px]">{p.name}</span>
                          {isRated ? (
                            <span className="text-slate-200">
                              {val} · <span style={{ color: colors[idx] }}>{pct}p</span>{' '}
                              <span className="text-slate-500">({bucket})</span>
                            </span>
                          ) : (
                            <span className="text-slate-500">{MISSING_VALUE} · Unrated</span>
                          )}
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-[width]"
                            style={{
                              width: isRated ? `${pct}%` : '0%',
                              backgroundColor: colors[idx],
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* HORIZONTAL BARS MODE */}
      {mode === 'bars' && (
        <div {...(!controlledMode ? modeTablist.getPanelProps('bars') : {})} className="space-y-2">
          {barMetrics.map((metric) => (
            <div
              key={metric.key}
              className="rounded-lg border surface-recessed px-3 py-2 space-y-1.5"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">{metric.label}</span>
                {metric.leaderIndex !== null && (
                  <span
                    className="type-meta font-mono px-1.5 py-0.5 rounded-md bg-slate-900 border border-slate-700"
                    style={{ color: colors[metric.leaderIndex] }}
                  >
                    Leader: {players[metric.leaderIndex]?.name.split(' ').slice(-1)[0]}
                  </span>
                )}
              </div>
              <div className="space-y-1">
                {players.map((p, idx) => {
                  const val = metric.values[idx];
                  const widthPct = val !== null ? Math.round((val / 20) * 100) : 0;
                  return (
                    <div key={p.id} className="flex items-center gap-2 type-meta">
                      <span className="w-24 truncate text-slate-400">{p.name}</span>
                      <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${widthPct}%`,
                            backgroundColor: colors[idx],
                          }}
                        />
                      </div>
                      <span className="w-7 text-right font-mono font-semibold text-slate-200">
                        {val ?? MISSING_VALUE}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
