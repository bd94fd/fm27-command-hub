/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure inline SVG string renderers for offline HTML Season Recap exports (R799).
 * Uses canonical CHART_COLORS palette, strict escapeHtml sanitization, and zero
 * external requests or dependencies.
 */

import { escapeHtml } from './formatting';
import type { ManagerStyleFingerprint } from './managerReportCard';
import type { SeasonDataGraphics } from './seasonDataGraphics';

// Canonical five-tone hex subset mirroring src/design/chartTokens.ts (verified in
// seasonDataGraphics.test.ts via isCanonicalChartHex) kept local so click-only
// shared-lazy-chronicle-export never pulls shared-lazy-ui into its closure.
const CHART_COLORS = {
  emerald: { 300: '#6ee7b7', 400: '#34d399', 500: '#10b981' },
  sky: { 400: '#38bdf8', 500: '#0ea5e9' },
  amber: { 400: '#fbbf24', 500: '#f59e0b' },
  rose: { 400: '#fb7185', 500: '#f43f5e' },
  slate: {
    200: '#e2e8f0',
    300: '#cbd5e1',
    400: '#94a3b8',
    500: '#64748b',
    600: '#475569',
    700: '#334155',
    800: '#1e293b',
    900: '#0f172a',
  },
  white: '#ffffff',
} as const;

const SVG_FONT = 'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace';

function wrapSvgCard(title: string, subtitle: string, svgBody: string): string {
  return `<div class="chart-card"><div class="chart-head"><div class="chart-title">${escapeHtml(title)}</div><div class="chart-sub">${escapeHtml(subtitle)}</div></div>${svgBody}</div>`;
}

export function renderGoalMarginStripSvgString(data: SeasonDataGraphics): string {
  if (data.goalMargins.length === 0) {
    return wrapSvgCard(
      'Match-by-Match Goal Margin',
      'No competitive matches logged',
      '<p class="meta">Play competitive fixtures to populate match goal margins.</p>',
    );
  }

  const width = 420;
  const height = 160;
  const padL = 32;
  const padR = 12;
  const padT = 18;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const midY = padT + plotH / 2;
  const maxAbs = Math.max(2, data.maxAbsMargin);
  const count = data.goalMargins.length;
  const slotW = plotW / Math.max(1, count);
  const barW = Math.max(3, Math.min(18, slotW * 0.72));

  const bars = data.goalMargins
    .map((m, idx) => {
      const cx = padL + idx * slotW + slotW / 2;
      const x = cx - barW / 2;
      const color =
        m.result === 'W'
          ? CHART_COLORS.emerald[400]
          : m.result === 'D'
            ? CHART_COLORS.amber[400]
            : CHART_COLORS.rose[400];
      if (m.margin === 0) {
        return `<rect x="${x.toFixed(1)}" y="${(midY - 2).toFixed(1)}" width="${barW.toFixed(1)}" height="4" rx="1.5" fill="${color}"><title>${escapeHtml(`M${m.matchNumber}: ${m.score} vs ${m.opponent} (${m.date})`)}</title></rect>`;
      }
      const barH = Math.max(4, (Math.abs(m.margin) / maxAbs) * (plotH / 2 - 4));
      const y = m.margin > 0 ? midY - barH : midY;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="1.5" fill="${color}"><title>${escapeHtml(`M${m.matchNumber}: ${m.score} vs ${m.opponent} (${m.date})`)}</title></rect>`;
    })
    .join('');

  const svg = `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(`Match-by-match goal margin strip across ${count} competitive matches`)}">
    <line x1="${padL}" y1="${midY.toFixed(1)}" x2="${width - padR}" y2="${midY.toFixed(1)}" stroke="${CHART_COLORS.slate[600]}" stroke-width="1" />
    <text x="${padL - 6}" y="${padT + 6}" text-anchor="end" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">+${maxAbs}</text>
    <text x="${padL - 6}" y="${(midY + 4).toFixed(1)}" text-anchor="end" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">0</text>
    <text x="${padL - 6}" y="${height - padB}" text-anchor="end" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">-${maxAbs}</text>
    ${bars}
    <text x="${padL}" y="${height - 8}" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">M1</text>
    <text x="${width - padR}" y="${height - 8}" text-anchor="end" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">M${count}</text>
  </svg>`;

  return wrapSvgCard('Match-by-Match Goal Margin', `${count} competitive matches`, svg);
}

export function renderMonthlyPointsSvgString(data: SeasonDataGraphics): string {
  if (data.monthlyPoints.length === 0) {
    return wrapSvgCard(
      'Monthly Points',
      'No competitive matches logged',
      '<p class="meta">Play competitive fixtures to populate monthly points bars.</p>',
    );
  }

  const width = 420;
  const height = 160;
  const padL = 32;
  const padR = 12;
  const padT = 22;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxPts = Math.max(3, ...data.monthlyPoints.map((m) => m.points));
  const count = data.monthlyPoints.length;
  const slotW = plotW / Math.max(1, count);
  const barW = Math.max(12, Math.min(34, slotW * 0.65));

  const bars = data.monthlyPoints
    .map((m, idx) => {
      const cx = padL + idx * slotW + slotW / 2;
      const x = cx - barW / 2;
      const barH = Math.max(2, (m.points / maxPts) * plotH);
      const y = padT + plotH - barH;
      const color =
        m.ppg >= 2.0
          ? CHART_COLORS.emerald[400]
          : m.ppg >= 1.2
            ? CHART_COLORS.sky[400]
            : CHART_COLORS.amber[400];
      return `<g>
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="${color}"><title>${escapeHtml(`${m.label}: ${m.points} pts (${m.wins}W-${m.draws}D-${m.losses}L, ${m.ppg.toFixed(2)} PPG)`)}</title></rect>
        <text x="${cx.toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[200]}">${m.points}</text>
        <text x="${cx.toFixed(1)}" y="${height - 10}" text-anchor="middle" font-family="${SVG_FONT}" font-size="10" fill="${CHART_COLORS.slate[400]}">${escapeHtml(m.label.split(' ')[0] ?? m.label)}</text>
      </g>`;
    })
    .join('');

  const svg = `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(`Monthly competitive points across ${count} months`)}">
    <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="${CHART_COLORS.slate[700]}" stroke-width="1" />
    ${bars}
  </svg>`;

  return wrapSvgCard('Monthly Points', `${count} active month${count === 1 ? '' : 's'}`, svg);
}

export function renderRollingPpgWaveSvgString(data: SeasonDataGraphics): string {
  if (data.rollingPpg.length === 0) {
    return wrapSvgCard(
      '6-Match Rolling PPG Wave',
      `${data.competitiveCount}/${data.rollingWindowSize} matches played`,
      `<p class="meta">Play at least ${data.rollingWindowSize} competitive matches to unlock the 6-match rolling PPG wave.</p>`,
    );
  }

  const width = 420;
  const height = 160;
  const padL = 34;
  const padR = 14;
  const padT = 18;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const yForPpg = (ppg: number) => padT + plotH - (Math.max(0, Math.min(3, ppg)) / 3) * plotH;
  const xForIdx = (idx: number) =>
    data.rollingPpg.length <= 1
      ? padL + plotW / 2
      : padL + (idx / (data.rollingPpg.length - 1)) * plotW;

  const pointsAttr = data.rollingPpg
    .map((p, i) => `${xForIdx(i).toFixed(1)},${yForPpg(p.rollingPpg).toFixed(1)}`)
    .join(' ');

  const leaderLine =
    data.leagueLeaderPpg !== null
      ? `<line x1="${padL}" y1="${yForPpg(data.leagueLeaderPpg).toFixed(1)}" x2="${width - padR}" y2="${yForPpg(data.leagueLeaderPpg).toFixed(1)}" stroke="${CHART_COLORS.amber[400]}" stroke-width="1.2" stroke-dasharray="4 3" />`
      : '';
  const avgLine =
    data.leagueAvgPpg !== null
      ? `<line x1="${padL}" y1="${yForPpg(data.leagueAvgPpg).toFixed(1)}" x2="${width - padR}" y2="${yForPpg(data.leagueAvgPpg).toFixed(1)}" stroke="${CHART_COLORS.slate[400]}" stroke-width="1.2" stroke-dasharray="3 3" />`
      : '';

  const dots = data.rollingPpg
    .map(
      (p, i) =>
        `<circle cx="${xForIdx(i).toFixed(1)}" cy="${yForPpg(p.rollingPpg).toFixed(1)}" r="3" fill="${CHART_COLORS.emerald[400]}"><title>${escapeHtml(`M${p.matchNumber} vs ${p.opponent}: ${p.rollingPpg.toFixed(2)} PPG`)}</title></circle>`,
    )
    .join('');

  const subtitle =
    data.rollingPeakPpg !== null
      ? `Peak ${data.rollingPeakPpg.toFixed(2)} PPG${data.leagueAvgPpg !== null ? ` · League avg ${data.leagueAvgPpg.toFixed(2)}` : ''}`
      : 'Rolling 6-match form';

  const svg = `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="6-match rolling points per game wave">
    <line x1="${padL}" y1="${yForPpg(3).toFixed(1)}" x2="${width - padR}" y2="${yForPpg(3).toFixed(1)}" stroke="${CHART_COLORS.slate[800]}" stroke-width="1" />
    <line x1="${padL}" y1="${yForPpg(1.5).toFixed(1)}" x2="${width - padR}" y2="${yForPpg(1.5).toFixed(1)}" stroke="${CHART_COLORS.slate[800]}" stroke-width="1" />
    <line x1="${padL}" y1="${yForPpg(0).toFixed(1)}" x2="${width - padR}" y2="${yForPpg(0).toFixed(1)}" stroke="${CHART_COLORS.slate[700]}" stroke-width="1" />
    <text x="${padL - 6}" y="${(yForPpg(3) + 4).toFixed(1)}" text-anchor="end" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">3.0</text>
    <text x="${padL - 6}" y="${(yForPpg(1.5) + 4).toFixed(1)}" text-anchor="end" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">1.5</text>
    <text x="${padL - 6}" y="${(yForPpg(0) + 4).toFixed(1)}" text-anchor="end" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">0.0</text>
    ${leaderLine}
    ${avgLine}
    <polyline fill="none" stroke="${CHART_COLORS.emerald[400]}" stroke-width="2" points="${pointsAttr}" />
    ${dots}
    <text x="${padL}" y="${height - 8}" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">M${data.rollingPpg[0]?.matchNumber ?? 6}</text>
    <text x="${width - padR}" y="${height - 8}" text-anchor="end" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">M${data.rollingPpg[data.rollingPpg.length - 1]?.matchNumber ?? data.competitiveCount}</text>
  </svg>`;

  return wrapSvgCard('6-Match Rolling PPG Wave', subtitle, svg);
}

export function renderAttackDefenceScatterSvgString(data: SeasonDataGraphics): string {
  if (data.attackDefenceScatter.length === 0) {
    return wrapSvgCard(
      'League Attack vs Defence (GF vs GA)',
      'League table unavailable',
      '<p class="meta">Load a save with full league standings to compare division attack and defence.</p>',
    );
  }

  const width = 420;
  const height = 160;
  const padL = 36;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const gfVals = data.attackDefenceScatter.map((c) => c.goalsFor);
  const gaVals = data.attackDefenceScatter.map((c) => c.goalsAgainst);
  const minGf = Math.max(0, Math.min(...gfVals) - 2);
  const maxGf = Math.max(minGf + 4, Math.max(...gfVals) + 2);
  const minGa = Math.max(0, Math.min(...gaVals) - 2);
  const maxGa = Math.max(minGa + 4, Math.max(...gaVals) + 2);

  const xForGf = (gf: number) => padL + ((gf - minGf) / (maxGf - minGf)) * plotW;
  // Lower GA is stronger defensively -> place lower GA nearer the top of the chart
  const yForGa = (ga: number) => padT + ((ga - minGa) / (maxGa - minGa)) * plotH;

  const medX = data.medianGoalsFor !== null ? xForGf(data.medianGoalsFor) : null;
  const medY = data.medianGoalsAgainst !== null ? yForGa(data.medianGoalsAgainst) : null;

  const crosshairs = [
    medX !== null
      ? `<line x1="${medX.toFixed(1)}" y1="${padT}" x2="${medX.toFixed(1)}" y2="${padT + plotH}" stroke="${CHART_COLORS.slate[600]}" stroke-width="1" stroke-dasharray="3 3" />`
      : '',
    medY !== null
      ? `<line x1="${padL}" y1="${medY.toFixed(1)}" x2="${width - padR}" y2="${medY.toFixed(1)}" stroke="${CHART_COLORS.slate[600]}" stroke-width="1" stroke-dasharray="3 3" />`
      : '',
  ].join('');

  const ordered = [...data.attackDefenceScatter].sort(
    (a, b) => Number(a.isManagedClub) - Number(b.isManagedClub),
  );
  const dots = ordered
    .map((c) => {
      const cx = xForGf(c.goalsFor).toFixed(1);
      const cy = yForGa(c.goalsAgainst).toFixed(1);
      const fill = c.isManagedClub ? CHART_COLORS.emerald[400] : CHART_COLORS.slate[400];
      const r = c.isManagedClub ? 5 : 3.2;
      const stroke = c.isManagedClub ? CHART_COLORS.white : 'none';
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${c.isManagedClub ? '1.5' : '0'}"><title>${escapeHtml(`#${c.position} ${c.clubName}: ${c.goalsFor} GF / ${c.goalsAgainst} GA (${c.points} pts)`)}</title></circle>`;
    })
    .join('');

  const svg = `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(`League attack versus defence scatter for ${data.attackDefenceScatter.length} clubs`)}">
    <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="${CHART_COLORS.slate[800]}" stroke-width="1" />
    ${crosshairs}
    ${dots}
    <text x="${padL + plotW / 2}" y="${height - 6}" text-anchor="middle" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">Goals For (${minGf}–${maxGf})</text>
    <text x="${padL - 6}" y="${padT + 8}" text-anchor="end" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">${minGa}</text>
    <text x="${padL - 6}" y="${padT + plotH}" text-anchor="end" font-family="${SVG_FONT}" font-size="11" fill="${CHART_COLORS.slate[400]}">${maxGa}</text>
  </svg>`;

  return wrapSvgCard(
    'League Attack vs Defence (GF vs GA)',
    `${data.attackDefenceScatter.length} clubs · lower GA is higher`,
    svg,
  );
}

export function renderManagerFingerprintRadarSvgString(
  fingerprint: ManagerStyleFingerprint,
): string {
  const cx = 140;
  const cy = 112;
  const maxR = 72;
  const axes = fingerprint.axes;
  const count = axes.length;

  const pointAt = (index: number, ratio: number): [number, number] => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
    return [cx + Math.cos(angle) * maxR * ratio, cy + Math.sin(angle) * maxR * ratio];
  };

  const rings = [1, 0.66, 0.33]
    .map((ratio, idx) => {
      const pts = axes
        .map((_, i) => {
          const [x, y] = pointAt(i, ratio);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
      return `<polygon fill="none" points="${pts}" stroke="${CHART_COLORS.slate[700]}" stroke-width="1"${idx > 0 ? ' stroke-dasharray="3 3"' : ''} />`;
    })
    .join('');

  const spokes = axes
    .map((_, i) => {
      const [x, y] = pointAt(i, 1);
      return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${CHART_COLORS.slate[700]}" stroke-width="1" />`;
    })
    .join('');

  const dataPts = axes.map((axis, i) => pointAt(i, Math.max(0, Math.min(100, axis.value)) / 100));
  const polygonAttr = dataPts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const dots = dataPts
    .map(([x, y], i) => {
      const fill = i < 3 ? CHART_COLORS.emerald[400] : CHART_COLORS.sky[400];
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${fill}" />`;
    })
    .join('');

  const labels = axes
    .map((axis, i) => {
      const [x, y] = pointAt(i, 1.24);
      const anchor = i === 0 || i === 3 ? 'middle' : i < 3 ? 'start' : 'end';
      return `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="${anchor}" font-family="${SVG_FONT}" font-size="10" fill="${CHART_COLORS.slate[300]}">${escapeHtml(axis.shortLabel)}</text>`;
    })
    .join('');

  return `<svg class="radar-svg" viewBox="0 0 280 224" role="img" aria-label="${escapeHtml(`Manager Style Fingerprint radar chart: ${fingerprint.archetype}`)}">${rings}${spokes}<polygon fill="${CHART_COLORS.emerald[400]}" fill-opacity="0.18" stroke="${CHART_COLORS.emerald[400]}" stroke-width="2" points="${polygonAttr}" />${dots}${labels}</svg>`;
}
