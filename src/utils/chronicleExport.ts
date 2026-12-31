/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Self-contained offline HTML & Markdown exporters for Season Recap and
 * Save Chronicle (R370). Zero external network requests, strict HTML escaping
 * on all user-authored and save strings, and zero raw CA/PA values.
 */

import type {
  GradedLoanedOutPlayer,
  GradedSquadPlayer,
  SeasonGradeLetter,
  SeasonMatchOfTheSeasonSpotlight,
  SeasonRecapReport,
} from './seasonRecapAwards';
import type { ManagerReportCard } from './managerReportCard';
import type { OpponentConquestSummary } from './opponentConquest';
import type { SeasonDataGraphics } from './seasonDataGraphics';
import type {
  CareerClubSpell,
  EnrichedChronicleChapter,
  SaveChronicleExportInput,
} from './saveChronicle';
import { formatBestXiMarkdownTable, renderBestXiPitchSvgString } from './bestXiPitch';
import {
  renderAttackDefenceScatterSvgString,
  renderGoalMarginStripSvgString,
  renderManagerFingerprintRadarSvgString,
  renderMonthlyPointsSvgString,
  renderRollingPpgWaveSvgString,
} from './seasonDataGraphicsSvg';
import { MISSING_VALUE, escapeHtml, formatDisplayDate } from './formatting';

export { escapeHtml };

function formatOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${n}st`;
  if (mod10 === 2) return `${n}nd`;
  if (mod10 === 3) return `${n}rd`;
  return `${n}th`;
}

function slugPart(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

export function buildChronicleExportFilename(
  clubName: string,
  saveDate: string,
  kind: 'season-recap' | 'save-chronicle',
  ext: 'html' | 'md',
  isDemoMode = false,
): string {
  const club = slugPart(clubName, 'club');
  const date = slugPart(saveDate, 'save');
  const prefix = isDemoMode ? 'fm27-demo' : 'fm27';
  return `${prefix}-${club}-${date}-${kind}.${ext}`;
}

const DEMO_NOTICE_HTML =
  '<div class="demo-notice">Demo Mode · Sample club data (not from a personal FM27 save file)</div>';
const DEMO_FOOTER_NOTE = 'Demo Mode sample club data (not from a personal FM27 save file).';
const DEMO_NOTICE_MARKDOWN =
  '> **Demo Mode:** Sample club data (not from a personal FM27 save file).';
const DEMO_FOOTER_MARKDOWN = '_Demo Mode sample club data (not from a personal FM27 save file)._';
const FAST_SYNC_NOTICE_HTML =
  '<div class="fast-sync-notice">Fast Sync · Partial save data — match records, player season stats, and match-based grades await a Full Sync</div>';
const FAST_SYNC_NOTICE_MARKDOWN =
  '> **Fast Sync:** Partial save data — match records, player season stats, and match-based grades await a Full Sync.';

const OFFLINE_MAGAZINE_CSS =
  '*{box-sizing:border-box}body{margin:0;padding:28px 18px 48px;background:#0b1326;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.55}.wrap{max-width:920px;margin:0 auto}.card{background:#131b2e;border:1px solid #334155;border-radius:14px;padding:20px 22px;margin-bottom:18px}.eyebrow,.kpi-value,.award-stat,.badge,.stars,.num,.chart-sub{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace}.eyebrow{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#7dd3fc}.demo-notice,.fast-sync-notice{display:inline-block;margin:10px 6px 4px 0;padding:5px 10px;border-radius:6px;border:1px solid rgba(245,158,11,.45);background:rgba(245,158,11,.14);color:#fcd34d;font-size:12px;font-weight:600}h1{margin:6px 0;font-size:26px;color:#f8fafc}h2{margin:0 0 10px;font-size:19px;color:#f8fafc}h3{margin:0 0 6px;font-size:16px;color:#f8fafc}.meta{font-size:13px;color:#94a3b8}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:14px}.kpi,.award,.panel{background:#0f172a;border:1px solid #1e293b;border-radius:10px;padding:10px 12px}.award{padding:12px 14px}.kpi-label,.award-title,.panel-title{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#94a3b8}.kpi-value{margin-top:4px;font-size:16px;font-weight:700;color:#f8fafc}.awards,.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-top:14px}.cols{margin-top:12px}.award-title{color:#fbbf24;font-weight:700}.award-winner{margin-top:4px;font-size:15px;font-weight:700;color:#f8fafc}.award-stat{margin-top:2px;font-size:12px;color:#34d399}.award-note{margin:6px 0 0;font-size:13px;color:#cbd5e1}blockquote{margin:12px 0;padding:8px 14px;border-left:3px solid #38bdf8;background:#0f172a;color:#cbd5e1;font-style:italic}.badges{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0}.badge{display:inline-block;padding:3px 9px;border-radius:6px;font-size:12px;background:#1e293b;border:1px solid #334155;color:#e2e8f0}.badge-emerald{background:rgba(16,185,129,.14);border-color:rgba(16,185,129,.35);color:#6ee7b7}.badge-sky{background:rgba(56,189,248,.14);border-color:rgba(56,189,248,.35);color:#7dd3fc}.badge-amber{background:rgba(245,158,11,.14);border-color:rgba(245,158,11,.35);color:#fcd34d}.badge-rose{background:rgba(244,63,94,.14);border-color:rgba(244,63,94,.35);color:#fda4af}.panel-title{margin-bottom:6px}.row{display:flex;justify-content:space-between;gap:10px;font-size:13px;padding:3px 0;border-bottom:1px solid #1e293b}.row:last-child{border-bottom:0}.stars{color:#fbbf24}.narrative p{margin:8px 0;color:#e2e8f0;font-size:14px}.pitch-card{margin-top:14px;background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:14px}.pitch-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}.pitch-title-wrap{display:flex;align-items:center;gap:8px}.pitch-title{font-size:14px;font-weight:700;color:#f8fafc}.pitch-legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:#cbd5e1}.pitch-legend-item{display:inline-flex;align-items:center;gap:5px}.pitch-dot{display:inline-block;width:9px;height:9px;border-radius:999px;background:#131b2e}.pitch-dot-ret{border:2px solid #4edea3}.pitch-dot-new{border:2px solid #f59e0b}.pitch-svg{display:block;max-width:440px;margin:0 auto;height:auto}.charts-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px;margin-top:12px}.chart-card{background:#0f172a;border:1px solid #1e293b;border-radius:10px;padding:12px}.chart-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:8px}.chart-title{font-size:13px;font-weight:700;color:#f8fafc}.chart-sub{font-size:11px;color:#94a3b8}.chart-svg,.radar-svg{display:block;width:100%;height:auto}.radar-svg{max-width:260px;margin:0 auto}.mgr-split{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;margin-top:12px}.tbl-wrap{overflow-x:auto;margin-top:10px}table.data-tbl{width:100%;border-collapse:collapse;font-size:12.5px}table.data-tbl th{text-align:left;padding:8px 10px;border-bottom:1px solid #334155;font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#94a3b8;white-space:nowrap}table.data-tbl td{padding:8px 10px;border-bottom:1px solid #1e293b;vertical-align:top;color:#e2e8f0}table.data-tbl tr:last-child td{border-bottom:0}.num{text-align:right;white-space:nowrap}footer{margin-top:24px;text-align:center;font-size:12px;color:#64748b}';

function renderHtmlDoc(title: string, body: string, footerNote: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeHtml(title)}</title><style>${OFFLINE_MAGAZINE_CSS}</style></head><body><main class="wrap">${body}<footer>Generated offline by FM27 Command Hub · ${footerNote}</footer></main></body></html>`;
}

function renderKpi(label: string, value: string | number): string {
  return `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div></div>`;
}

function renderRecordKpisHtml(record: SeasonRecapReport['record']): string {
  return record.played > 0
    ? `<div class="kpis">${renderKpi('Record', `${record.wins}-${record.draws}-${record.losses}`)}${renderKpi('PPG', record.ppg !== null ? record.ppg.toFixed(2) : '--')}${renderKpi('Goals', `${record.goalsFor}:${record.goalsAgainst}`)}${renderKpi('Clean Sheets', record.cleanSheets)}</div>`
    : '';
}

function renderTransferPanelHtml(
  title: string,
  list: EnrichedChronicleChapter['arrivals'],
): string {
  const rows =
    list.length > 0
      ? list
          .slice(0, 6)
          .map(
            (p) =>
              `<div class="row"><span>${escapeHtml(p.name)} (${escapeHtml(p.position)}${p.marketValueLabel ? `, ${escapeHtml(p.marketValueLabel)}` : ''})</span><span class="stars">${escapeHtml(p.abilityStars)}</span></div>`,
          )
          .join('')
      : '<div class="meta">None recorded</div>';
  return `<div class="panel"><div class="panel-title">${title}</div>${rows}</div>`;
}

function appendTransferMarkdown(
  lines: string[],
  heading: string,
  list: EnrichedChronicleChapter['arrivals'],
): void {
  if (list.length === 0) return;
  lines.push(`### ${heading}`, '');
  for (const p of list.slice(0, 6)) {
    lines.push(
      `- ${p.name} (${p.position}${p.marketValueLabel ? `, ${p.marketValueLabel}` : ''}) — ${p.abilityStars}`,
    );
  }
  lines.push('');
}

function renderParagraphsHtml(text: string): string {
  const blocks = text
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  if (blocks.length === 0) return '';
  return `<div class="narrative">${blocks
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br />')}</p>`)
    .join('')}</div>`;
}

function gradeBadgeClass(grade: SeasonGradeLetter): string {
  if (grade === 'S' || grade === 'A') return 'badge badge-emerald';
  if (grade === 'B') return 'badge badge-sky';
  if (grade === 'C') return 'badge badge-amber';
  return 'badge badge-rose';
}

function renderDataTableHtml(headCells: string, rows: string): string {
  return `<div class="tbl-wrap"><table class="data-tbl"><thead><tr>${headCells}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function formatNemesisLabel(conquest: OpponentConquestSummary): string {
  const n = conquest.nemesis;
  return n ? `${n.opponent} (${n.wins}W-${n.draws}D-${n.losses}L)` : 'None';
}

function renderFormationComparisonHtml(
  comparison: SeasonRecapReport['formationComparison'],
): string {
  if (!comparison || comparison.rankings.length === 0) return '';
  const rows = comparison.rankings
    .map((rank, index) => {
      const tags: string[] = [];
      if (rank.isOptimal) tags.push('<span class="badge badge-emerald">Optimal</span>');
      if (rank.isActiveTactic) tags.push('<span class="badge badge-sky">Active Tactic</span>');
      const deltaText =
        rank.deltaVsActive === 0
          ? 'Baseline'
          : `${rank.deltaVsActive > 0 ? '+' : ''}${rank.deltaVsActive} pts`;
      return `<tr><td class="num">#${index + 1}</td><td>${escapeHtml(rank.formation)} ${tags.join(' ')}</td><td class="num">${rank.totalScore} pts</td><td class="num">${escapeHtml(deltaText)}</td></tr>`;
    })
    .join('');
  return `<section class="card"><h2>Best XI Formation Comparison</h2>${renderDataTableHtml('<th class="num">Rank</th><th>Formation</th><th class="num">Score</th><th class="num">vs Active</th>', rows)}</section>`;
}

function renderSquadGradesHtml(grades: ReadonlyArray<GradedSquadPlayer>): string {
  if (grades.length === 0) return '';
  const rows = grades
    .map(
      (p) =>
        `<tr><td><strong>${escapeHtml(p.name)}</strong> <span class="badge">${escapeHtml(p.position)}</span></td><td><span class="${gradeBadgeClass(p.grade)}">${p.grade}</span></td><td class="num">${p.score}</td><td class="num">${p.rating !== null ? p.rating.toFixed(2) : '--'}</td><td class="num">${p.minutes.toLocaleString()}</td><td class="num">${p.goals} / ${p.assists}</td><td>${escapeHtml(p.rationale)}</td></tr>`,
    )
    .join('');
  return `<section class="card"><h2>Full Squad Grades (${grades.length})</h2>${renderDataTableHtml('<th>Player</th><th>Grade</th><th class="num">Score</th><th class="num">Avg Rating</th><th class="num">Mins</th><th class="num">G / A</th><th>Rationale</th>', rows)}</section>`;
}

function renderLoanedOutHtml(loanees: ReadonlyArray<GradedLoanedOutPlayer>): string {
  if (loanees.length === 0) return '';
  const rows = loanees
    .map(
      (l) =>
        `<tr><td><strong>${escapeHtml(l.name)}</strong> <span class="badge">${escapeHtml(l.position)}</span></td><td>${escapeHtml(l.loanClub ?? 'Loan Club')}${l.loanEnd ? `<div class="meta">Ends ${escapeHtml(formatDisplayDate(l.loanEnd))}</div>` : ''}</td><td><span class="${gradeBadgeClass(l.grade)}">${l.grade}</span></td><td class="num">${l.score}</td><td class="num">${l.rating !== null ? l.rating.toFixed(2) : '--'}</td><td class="num">${escapeHtml(l.appearances)} (${l.minutes.toLocaleString()}m)</td><td class="num">${l.goals} / ${l.assists}</td><td>${escapeHtml(l.rationale)}</td></tr>`,
    )
    .join('');
  return `<section class="card"><h2>Loaned-Out Players (${loanees.length})</h2>${renderDataTableHtml('<th>Player</th><th>Loan Club</th><th>Grade</th><th class="num">Score</th><th class="num">Avg Rating</th><th class="num">Apps / Mins</th><th class="num">G / A</th><th>Rationale</th>', rows)}</section>`;
}

function renderManagerReportCardHtml(card?: ManagerReportCard | null): string {
  if (!card) return '';
  const overallLabel =
    card.overallScore !== null && card.overallGrade !== null
      ? `<span class="${gradeBadgeClass(card.overallGrade)}">${card.overallGrade} · ${card.overallScore}/100</span>`
      : `<span class="badge">${MISSING_VALUE}</span>`;
  const callouts: string[] = [];
  if (card.strongest && card.strongest.score !== null && card.strongest.grade !== null) {
    callouts.push(
      `<span class="badge badge-emerald">Strongest: ${escapeHtml(card.strongest.label)} (${card.strongest.score} · ${card.strongest.grade})</span>`,
    );
  }
  if (card.weakest && card.weakest.score !== null && card.weakest.grade !== null) {
    callouts.push(
      `<span class="badge badge-sky">Weakest: ${escapeHtml(card.weakest.label)} (${card.weakest.score} · ${card.weakest.grade})</span>`,
    );
  }

  const subjectRows = card.subjects
    .map(
      (s) =>
        `<tr><td><strong>${escapeHtml(s.label)}</strong></td><td>${s.available && s.grade ? `<span class="${gradeBadgeClass(s.grade)}">${s.grade}</span>` : `<span class="badge">${MISSING_VALUE}</span>`}</td><td class="num">${s.available && s.score !== null ? `${s.score}/100` : MISSING_VALUE}</td><td>${escapeHtml(s.rationale)}</td></tr>`,
    )
    .join('');

  const axisRows = card.fingerprint.axes
    .map(
      (axis) =>
        `<div class="row"><span>${escapeHtml(axis.label)}</span><span class="num">${axis.pending ? 'Pending' : `${axis.value}/100`}</span></div>`,
    )
    .join('');

  const archetypeBadge = card.statsPending
    ? '<span class="badge badge-amber">Fast Sync Pending</span>'
    : `<span class="badge badge-emerald">${escapeHtml(card.fingerprint.archetype)}</span>`;
  const radarBlock = card.statsPending
    ? '<p class="meta">Style Fingerprint radar awaits match minutes and ratings from a Full Sync.</p>'
    : renderManagerFingerprintRadarSvgString(card.fingerprint);

  return `<section class="card"><h2>Manager Report Card &amp; Style Fingerprint</h2><div class="badges">${overallLabel}${archetypeBadge}${callouts.join('')}</div><p class="meta">${escapeHtml(card.fingerprint.summary)}</p><div class="mgr-split">${renderDataTableHtml('<th>Subject</th><th>Grade</th><th class="num">Score</th><th>Rationale</th>', subjectRows)}<div class="panel"><div class="panel-title">Manager Style Fingerprint</div>${radarBlock}${axisRows}</div></div></section>`;
}

function renderSeasonDataGraphicsHtml(graphics?: SeasonDataGraphics | null): string {
  if (
    !graphics ||
    (graphics.competitiveCount === 0 && graphics.attackDefenceScatter.length === 0)
  ) {
    return '';
  }
  return `<section class="card"><h2>Season Data Graphics</h2><div class="charts-grid">${renderGoalMarginStripSvgString(graphics)}${renderMonthlyPointsSvgString(graphics)}${renderRollingPpgWaveSvgString(graphics)}${renderAttackDefenceScatterSvgString(graphics)}</div></section>`;
}

function renderConquestSummaryHtml(conquest?: OpponentConquestSummary | null): string {
  if (!conquest || conquest.totalMatches === 0) return '';
  return `<section class="card"><h2>Opponent Conquest &amp; Nemesis</h2><div class="meta">${conquest.totalOpponents} clubs faced across ${conquest.totalMatches} competitive matches</div><div class="kpis">${renderKpi('Clubs Beaten', `${conquest.beatenCount} / ${conquest.totalOpponents}`)}${renderKpi('Away Grounds Conquered', conquest.awayConqueredCount)}${renderKpi('Current Nemesis', escapeHtml(formatNemesisLabel(conquest)))}${renderKpi('Streaks', `${conquest.longestUnbeatenStreak} unbeaten · ${conquest.longestWinlessStreak} winless`)}</div></section>`;
}

export interface SeasonRecapExportOptions {
  isDemoMode?: boolean;
  selectedFormation?: string | null;
}

function resolveFeaturedBestXi(report: SeasonRecapReport, selectedFormation?: string | null) {
  const normalizedFormation = selectedFormation?.trim() || null;
  if (normalizedFormation && report.formationComparison?.rankings.length) {
    const matched = report.formationComparison.rankings.find(
      (ranking) => ranking.formation === normalizedFormation,
    );
    if (matched) {
      return matched.lineup;
    }
  }
  return report.bestXi ?? report.formationComparison?.optimalLineup ?? null;
}

function renderMatchOfTheSeasonHtml(mots?: SeasonMatchOfTheSeasonSpotlight | null): string {
  if (!mots) return '';
  const scoreline = `${escapeHtml(mots.score)} vs ${escapeHtml(mots.opponent)} (${escapeHtml(mots.venue)})${mots.wentToExtraTime ? ' AET' : ''}`;
  const metaParts: string[] = [
    escapeHtml(mots.competition),
    escapeHtml(formatDisplayDate(mots.date)),
  ];
  if (
    typeof mots.xGFor === 'number' &&
    Number.isFinite(mots.xGFor) &&
    typeof mots.xGAgainst === 'number' &&
    Number.isFinite(mots.xGAgainst)
  ) {
    metaParts.push(`${mots.xGFor.toFixed(2)} xG vs ${mots.xGAgainst.toFixed(2)} xGA`);
  }
  const reflectionHtml = mots.managerNote
    ? `<blockquote style="border-left-color:#f59e0b">&ldquo;${escapeHtml(mots.managerNote)}&rdquo;</blockquote>`
    : '';
  return `<section class="card" style="border-color:rgba(245,158,11,.45)"><div class="eyebrow" style="color:#fbbf24">Match of the Season · Pinned from Match Log</div><h2>${scoreline}</h2><div class="meta">${metaParts.join(' · ')}</div>${reflectionHtml}</section>`;
}

export function buildSeasonRecapHtml(
  report: SeasonRecapReport,
  options?: SeasonRecapExportOptions,
): string {
  const isDemoMode = Boolean(options?.isDemoMode);
  const awardsHtml =
    report.awards.length > 0
      ? `<div class="awards">${report.awards
          .map(
            (award) =>
              `<article class="award"><div class="award-title">${escapeHtml(award.title)}</div><div class="award-winner">${escapeHtml(award.winnerName)}${award.position ? ` (${escapeHtml(award.position)})` : ''}</div><div class="award-stat">${escapeHtml(award.statHighlight)}</div><p class="award-note">${escapeHtml(award.rationale)}</p></article>`,
          )
          .join('')}</div>`
      : '<p class="meta">No season awards recorded yet.</p>';

  const featuredBestXi = resolveFeaturedBestXi(report, options?.selectedFormation);
  const bestXiHtml = featuredBestXi
    ? `<section class="card">${renderBestXiPitchSvgString(featuredBestXi, { title: 'Season Best XI' })}</section>`
    : '';
  const managerCardHtml = renderManagerReportCardHtml(report.managerReportCard);
  const dataGraphicsHtml = renderSeasonDataGraphicsHtml(report.dataGraphics);
  const matchOfTheSeasonHtml = renderMatchOfTheSeasonHtml(report.matchOfTheSeason);
  const conquestHtml = renderConquestSummaryHtml(report.conquestSummary);
  const formationComparisonHtml = renderFormationComparisonHtml(report.formationComparison);
  const squadGradesHtml = renderSquadGradesHtml(report.squadGrades ?? []);
  const loanedOutHtml = renderLoanedOutHtml(report.loanedOutGrades ?? []);

  const eyebrow = isDemoMode
    ? 'FM27 Command Hub · DEMO SAMPLE CLUB · Season Recap &amp; Awards'
    : 'FM27 Command Hub · Season Recap &amp; Awards';
  const demoBanner = isDemoMode ? DEMO_NOTICE_HTML : '';
  const fastSyncBanner = report.statsPending ? FAST_SYNC_NOTICE_HTML : '';
  const footerNote = isDemoMode
    ? `${DEMO_FOOTER_NOTE} Visible match stats, ratings, and star ratings only.`
    : 'Visible match stats, ratings, and star ratings only.';

  return renderHtmlDoc(
    `${report.clubName} — Season Recap & Awards`,
    `<section class="card"><div class="eyebrow">${eyebrow}</div><h1>${escapeHtml(report.clubName)}</h1><div class="meta">Save Date: ${escapeHtml(report.saveDate)}${report.leagueLine ? ` · ${escapeHtml(report.leagueLine)}` : ''}${report.financeLine ? ` · ${escapeHtml(report.financeLine)}` : ''}</div>${demoBanner}${fastSyncBanner}<p>${escapeHtml(report.headline)}</p>${renderRecordKpisHtml(report.record)}</section>${managerCardHtml}${dataGraphicsHtml}${bestXiHtml}${formationComparisonHtml}<section class="card"><h2>Season Awards</h2>${awardsHtml}</section>${matchOfTheSeasonHtml}${conquestHtml}${squadGradesHtml}${loanedOutHtml}`,
    footerNote,
  );
}

export function buildSeasonRecapMarkdown(
  report: SeasonRecapReport,
  options?: SeasonRecapExportOptions,
): string {
  const isDemoMode = Boolean(options?.isDemoMode);
  const lines: string[] = [`# ${report.clubName} — Season Recap & Awards`, ''];
  if (isDemoMode) {
    lines.push(DEMO_NOTICE_MARKDOWN, '');
  }
  if (report.statsPending) {
    lines.push(FAST_SYNC_NOTICE_MARKDOWN, '');
  }
  lines.push(`- **Save Date:** ${report.saveDate}`);
  if (report.leagueLine) {
    lines.push(`- **League Standing:** ${report.leagueLine}`);
  }
  if (report.financeLine) {
    lines.push(`- **Finances:** ${report.financeLine}`);
  }
  lines.push('', report.headline, '');

  if (report.record.played > 0) {
    const r = report.record;
    lines.push(
      '## Competitive Record',
      '',
      '| Played | W-D-L | PPG | Goals | Clean Sheets |',
      '| --- | --- | --- | --- | --- |',
      `| ${r.played} | ${r.wins}-${r.draws}-${r.losses} | ${r.ppg !== null ? r.ppg.toFixed(2) : '--'} | ${r.goalsFor}:${r.goalsAgainst} | ${r.cleanSheets} |`,
      '',
    );
  }

  if (report.managerReportCard) {
    const mgr = report.managerReportCard;
    const overallText =
      mgr.overallScore !== null && mgr.overallGrade !== null
        ? `${mgr.overallGrade} (${mgr.overallScore}/100)`
        : MISSING_VALUE;
    lines.push(
      '## Manager Report Card',
      '',
      `- **Overall Grade:** ${overallText}`,
      `- **Style Archetype:** ${mgr.fingerprint.archetype} — ${mgr.fingerprint.summary}`,
    );
    if (mgr.strongest && mgr.strongest.score !== null && mgr.strongest.grade !== null) {
      lines.push(
        `- **Strongest Subject:** ${mgr.strongest.label} (${mgr.strongest.score} · ${mgr.strongest.grade})`,
      );
    }
    if (mgr.weakest && mgr.weakest.score !== null && mgr.weakest.grade !== null) {
      lines.push(
        `- **Weakest Subject:** ${mgr.weakest.label} (${mgr.weakest.score} · ${mgr.weakest.grade})`,
      );
    }
    lines.push('', '| Subject | Grade | Score | Rationale |', '| --- | --- | --- | --- |');
    for (const s of mgr.subjects) {
      lines.push(
        `| ${s.label} | ${s.available && s.grade ? s.grade : MISSING_VALUE} | ${s.available && s.score !== null ? `${s.score}/100` : MISSING_VALUE} | ${s.rationale} |`,
      );
    }
    lines.push('', '### Manager Style Fingerprint', '', '| Axis | Score |', '| --- | --- |');
    for (const axis of mgr.fingerprint.axes) {
      lines.push(`| ${axis.label} | ${axis.pending ? 'Pending' : `${axis.value}/100`} |`);
    }
    lines.push('');
  }

  const dg = report.dataGraphics;
  const hasMonthlyPoints = Boolean(dg && dg.monthlyPoints.length > 0);
  const finiteOrNull = (v: number | null | undefined): number | null =>
    Number.isFinite(v) ? (v as number) : null;
  const rollingPeakPpg = finiteOrNull(dg?.rollingPeakPpg);
  const rollingLowPpg = finiteOrNull(dg?.rollingLowPpg);
  const leagueAvgPpg = finiteOrNull(dg?.leagueAvgPpg);
  const leagueLeaderPpg = finiteOrNull(dg?.leagueLeaderPpg);
  const hasRollingPpg = rollingPeakPpg !== null && rollingLowPpg !== null;
  const hasScatter = Boolean(dg && dg.attackDefenceScatter.length > 0);
  if (dg && (hasMonthlyPoints || hasRollingPpg || hasScatter)) {
    lines.push('## Season Data Graphics Summary', '');
    if (rollingPeakPpg !== null && rollingLowPpg !== null) {
      const benchmarkParts: string[] = [];
      if (leagueAvgPpg !== null) {
        benchmarkParts.push(`League Avg: ${leagueAvgPpg.toFixed(2)} PPG`);
      }
      if (leagueLeaderPpg !== null) {
        benchmarkParts.push(`Leader: ${leagueLeaderPpg.toFixed(2)} PPG`);
      }
      const benchmarkSuffix = benchmarkParts.length > 0 ? ` (${benchmarkParts.join(', ')})` : '';
      lines.push(
        `- **6-Match Rolling PPG Range:** Peak ${rollingPeakPpg.toFixed(2)} PPG · Low ${rollingLowPpg.toFixed(2)} PPG${benchmarkSuffix}`,
        '',
      );
    }
    if (hasMonthlyPoints) {
      lines.push(
        '| Month | Played | W-D-L | Points | PPG | Goals |',
        '| --- | --- | --- | --- | --- | --- |',
      );
      for (const m of dg.monthlyPoints) {
        lines.push(
          `| ${m.label} | ${m.played} | ${m.wins}-${m.draws}-${m.losses} | ${m.points} | ${m.ppg.toFixed(2)} | ${m.goalsFor}:${m.goalsAgainst} |`,
        );
      }
      lines.push('');
    }
    if (hasScatter) {
      const managedClub = dg.attackDefenceScatter.find((c) => c.isManagedClub) ?? null;
      lines.push('### League Attack vs Defence (GF vs GA)', '');
      lines.push(`- **Clubs Compared:** ${dg.attackDefenceScatter.length}`);
      if (dg.medianGoalsFor !== null && dg.medianGoalsAgainst !== null) {
        lines.push(`- **League Median:** ${dg.medianGoalsFor} GF / ${dg.medianGoalsAgainst} GA`);
      }
      if (managedClub) {
        lines.push(
          `- **${managedClub.clubName}:** #${managedClub.position} (${managedClub.goalsFor} GF / ${managedClub.goalsAgainst} GA, ${managedClub.points} pts)`,
        );
      }
      lines.push('');
    }
  }

  const featuredBestXi = resolveFeaturedBestXi(report, options?.selectedFormation);
  if (featuredBestXi) {
    lines.push(
      ...formatBestXiMarkdownTable(featuredBestXi, {
        heading: `## Season Best XI (${featuredBestXi.formation})`,
        includeArrivalColumn: false,
      }),
    );
  }

  if (report.formationComparison && report.formationComparison.rankings.length > 0) {
    lines.push(
      '## Best XI Formation Comparison',
      '',
      '| Rank | Formation | Score | vs Active | Tags |',
      '| --- | --- | --- | --- | --- |',
    );
    report.formationComparison.rankings.forEach((rank, index) => {
      const tags: string[] = [];
      if (rank.isOptimal) tags.push('Optimal');
      if (rank.isActiveTactic) tags.push('Active Tactic');
      const deltaText =
        rank.deltaVsActive === 0
          ? 'Baseline'
          : `${rank.deltaVsActive > 0 ? '+' : ''}${rank.deltaVsActive} pts`;
      lines.push(
        `| #${index + 1} | ${rank.formation} | ${rank.totalScore} pts | ${deltaText} | ${tags.join(', ') || '--'} |`,
      );
    });
    lines.push('');
  }

  lines.push('## Season Awards', '');
  if (report.awards.length === 0) {
    lines.push('_No season awards recorded yet._', '');
  } else {
    for (const award of report.awards) {
      lines.push(
        `### ${award.title}: ${award.winnerName}${award.position ? ` (${award.position})` : ''}`,
        `- **Highlight:** ${award.statHighlight}`,
        `- ${award.rationale}`,
        '',
      );
    }
  }

  if (report.matchOfTheSeason) {
    const mots = report.matchOfTheSeason;
    const xgSuffix =
      typeof mots.xGFor === 'number' &&
      Number.isFinite(mots.xGFor) &&
      typeof mots.xGAgainst === 'number' &&
      Number.isFinite(mots.xGAgainst)
        ? ` · ${mots.xGFor.toFixed(2)} xG vs ${mots.xGAgainst.toFixed(2)} xGA`
        : '';
    lines.push(
      '## Match of the Season',
      '',
      `- **Fixture:** ${mots.score} vs ${mots.opponent} (${mots.venue})${mots.wentToExtraTime ? ' AET' : ''}`,
      `- **Context:** ${mots.competition} · ${formatDisplayDate(mots.date)}${xgSuffix}`,
    );
    if (mots.managerNote) {
      lines.push('', `> "${mots.managerNote}"`);
    }
    lines.push('');
  }

  if (report.conquestSummary && report.conquestSummary.totalMatches > 0) {
    const c = report.conquestSummary;
    lines.push(
      '## Opponent Conquest & Nemesis',
      '',
      `- **Clubs Beaten:** ${c.beatenCount} / ${c.totalOpponents}`,
      `- **Away Grounds Conquered:** ${c.awayConqueredCount}`,
      `- **Current Nemesis:** ${formatNemesisLabel(c)}`,
      `- **Streaks:** ${c.longestUnbeatenStreak} unbeaten · ${c.longestWinlessStreak} winless`,
      '',
    );
  }

  const squadGrades = report.squadGrades ?? [];
  if (squadGrades.length > 0) {
    lines.push(
      `## Squad Grades (${squadGrades.length})`,
      '',
      '| Player | Pos | Grade | Score | Avg Rating | Mins | G/A | Rationale |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const p of squadGrades) {
      const rating = p.rating !== null ? p.rating.toFixed(2) : '--';
      lines.push(
        `| ${p.name} | ${p.position} | ${p.grade} | ${p.score} | ${rating} | ${p.minutes} | ${p.goals}/${p.assists} | ${p.rationale} |`,
      );
    }
    lines.push('');
  }

  const loanedOutGrades = report.loanedOutGrades ?? [];
  if (loanedOutGrades.length > 0) {
    lines.push(
      `## Loaned-Out Players (${loanedOutGrades.length})`,
      '',
      '| Player | Pos | Loan Club | Loan End | Grade | Score | Avg Rating | Apps / Mins | G/A | Rationale |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const l of loanedOutGrades) {
      const rating = l.rating !== null ? l.rating.toFixed(2) : '--';
      lines.push(
        `| ${l.name} | ${l.position} | ${l.loanClub ?? '--'} | ${formatDisplayDate(l.loanEnd)} | ${l.grade} | ${l.score} | ${rating} | ${l.appearances} (${l.minutes}m) | ${l.goals}/${l.assists} | ${l.rationale} |`,
      );
    }
    lines.push('');
  }

  if (isDemoMode) {
    lines.push('---', '', DEMO_FOOTER_MARKDOWN);
  }

  return `${lines.join('\n').trim()}\n`;
}

export type { SaveChronicleExportInput };

function formatSpellFinishLabel(spell: CareerClubSpell): string {
  if (spell.finalLeaguePosition === null) return MISSING_VALUE;
  const pos = formatOrdinal(spell.finalLeaguePosition);
  return spell.finalPoints !== null ? `${pos} (${spell.finalPoints} pts)` : pos;
}

function renderRoadToHereHtml(spells: ReadonlyArray<CareerClubSpell>): string {
  if (spells.length === 0) return '';
  const cards = spells
    .map((spell) => {
      const badges = [
        ...spell.milestones.map(
          (m) =>
            `<span class="badge${m.tone !== 'slate' ? ` badge-${m.tone}` : ''}">${escapeHtml(m.label)}</span>`,
        ),
        ...(spell.isCurrent ? ['<span class="badge badge-sky">Current Club</span>'] : []),
      ].join('');
      return `<article class="panel"><div class="eyebrow">${escapeHtml(spell.seasonSpanLabel)}</div><h3>${escapeHtml(spell.clubName)}</h3><div class="meta">${escapeHtml(spell.divisionSpanLabel ?? 'Club Spell')} · Finish: ${escapeHtml(formatSpellFinishLabel(spell))}</div>${badges ? `<div class="badges">${badges}</div>` : ''}</article>`;
    })
    .join('');
  return `<section class="card"><div class="eyebrow">Road to Here · ${spells.length} ${spells.length === 1 ? 'Club Spell' : 'Club Spells'}</div><h2>Career Progression</h2><div class="awards">${cards}</div></section>`;
}

function groupChaptersByClubSpell(
  chapters: ReadonlyArray<EnrichedChronicleChapter>,
  spells: ReadonlyArray<CareerClubSpell>,
): Array<{
  key: string;
  heading: string;
  division: string | null;
  items: EnrichedChronicleChapter[];
}> {
  const groups: Array<{
    key: string;
    heading: string;
    division: string | null;
    items: EnrichedChronicleChapter[];
  }> = [];
  const spellMetaByScope = new Map<string, { clubName: string; division: string | null }>();
  for (const spell of spells) {
    spellMetaByScope.set(spell.clubScope, {
      clubName: spell.clubName,
      division: spell.divisionSpanLabel,
    });
  }
  const byScope = new Map<string, EnrichedChronicleChapter[]>();
  for (const item of chapters) {
    const scope = item.chapter.clubScope;
    const list = byScope.get(scope);
    if (list) list.push(item);
    else byScope.set(scope, [item]);
  }
  const seenScopes = new Set<string>();
  for (const spell of spells) {
    if (seenScopes.has(spell.clubScope)) continue;
    const items = byScope.get(spell.clubScope);
    if (!items || items.length === 0) continue;
    seenScopes.add(spell.clubScope);
    groups.push({
      key: spell.id,
      heading: spell.clubName,
      division: spell.divisionSpanLabel,
      items,
    });
  }
  for (const [scope, items] of byScope.entries()) {
    if (seenScopes.has(scope)) continue;
    const meta = spellMetaByScope.get(scope);
    groups.push({
      key: scope,
      heading: meta?.clubName || items[0]?.clubName || scope,
      division: meta?.division ?? items[0]?.divisionName ?? null,
      items,
    });
  }
  return groups;
}

function renderChapterCardHtml(item: EnrichedChronicleChapter, showClubTag: boolean): string {
  const { chapter, record: r } = item;
  const clubPrefix =
    showClubTag && item.clubName
      ? `${escapeHtml(item.clubName)}${item.divisionName ? ` · ${escapeHtml(item.divisionName)}` : ''} · `
      : '';
  return `<article class="card"><div class="eyebrow">${clubPrefix}${escapeHtml(chapter.kicker || 'Chapter')} · ${escapeHtml(item.dateRangeLabel)}</div><h2>${escapeHtml(chapter.title || 'Untitled Chapter')}</h2>${chapter.pullQuote.trim() ? `<blockquote>"${escapeHtml(chapter.pullQuote.trim())}"</blockquote>` : ''}${renderParagraphsHtml(chapter.body)}${
    item.milestones.length > 0
      ? `<div class="badges">${item.milestones
          .map(
            (m) =>
              `<span class="badge${m.tone !== 'slate' ? ` badge-${m.tone}` : ''}">${escapeHtml(m.label)}</span>`,
          )
          .join('')}</div>`
      : ''
  }<div class="kpis">${renderKpi(
    'League Finish',
    item.leagueFinish
      ? `#${item.leagueFinish.position}${item.leagueFinish.points !== null ? ` · ${item.leagueFinish.points} pts` : ''}`
      : '--',
  )}${renderKpi(
    'Goals For / Ag',
    r.played > 0 ? `${r.goalsFor} : ${r.goalsAgainst}` : '--',
  )}${renderKpi('Clean Sheets', r.played > 0 ? r.cleanSheets : '--')}</div>${
    item.bestXi ? renderBestXiPitchSvgString(item.bestXi, { title: 'Chapter Best XI' }) : ''
  }${
    item.arrivals.length > 0 || item.departures.length > 0
      ? `<div class="cols">${renderTransferPanelHtml('Key Arrivals', item.arrivals)}${renderTransferPanelHtml('Key Departures', item.departures)}</div>`
      : ''
  }</article>`;
}

export function buildSaveChronicleHtml(input: SaveChronicleExportInput): string {
  const isDemoMode = Boolean(input.isDemoMode);
  const isAllClubs = input.scope === 'all';
  const careerSpells = input.careerSpells ?? [];
  const roadToHereHtml = isAllClubs ? renderRoadToHereHtml(careerSpells) : '';
  const recapBannerHtml =
    input.recap && input.recap.hasData
      ? `<section class="card"><div class="eyebrow">Current Season Snapshot · ${escapeHtml(input.recap.saveDate)}</div><h2>${escapeHtml(input.recap.headline)}</h2>${renderRecordKpisHtml(input.recap.record)}</section>`
      : '';

  let chaptersHtml: string;
  if (input.chapters.length === 0) {
    chaptersHtml = `<section class="card"><p class="meta">No chronicle chapters written yet.</p></section>`;
  } else if (isAllClubs) {
    const grouped = groupChaptersByClubSpell(input.chapters, careerSpells);
    chaptersHtml = grouped
      .map(
        (group) =>
          `<section class="card"><div class="eyebrow">Club Spell${group.division ? ` · ${escapeHtml(group.division)}` : ''}</div><h2>${escapeHtml(group.heading)}</h2></section>${group.items
            .map((item) => renderChapterCardHtml(item, true))
            .join('\n')}`,
      )
      .join('\n');
  } else {
    chaptersHtml = input.chapters.map((item) => renderChapterCardHtml(item, false)).join('\n');
  }

  const eyebrow = isDemoMode
    ? 'FM27 Command Hub · DEMO SAMPLE CLUB · Save Chronicle'
    : isAllClubs
      ? 'FM27 Command Hub · All-Clubs Save Chronicle'
      : 'FM27 Command Hub · Save Chronicle';
  const demoBanner = isDemoMode ? DEMO_NOTICE_HTML : '';
  const fastSyncBanner = input.recap?.statsPending ? FAST_SYNC_NOTICE_HTML : '';
  const footerNote = isDemoMode
    ? `${DEMO_FOOTER_NOTE} Visible match stats, star ratings, transfers, and finances only.`
    : 'Visible match stats, star ratings, transfers, and finances only.';

  const uniqueClubCount = isAllClubs
    ? new Set([
        ...careerSpells.map((s) => s.clubScope),
        ...input.chapters.map((c) => c.chapter.clubScope),
      ]).size
    : 1;
  const scopeMeta =
    isAllClubs && uniqueClubCount > 0
      ? ` · ${uniqueClubCount} ${uniqueClubCount === 1 ? 'Club' : 'Clubs'}`
      : '';

  return renderHtmlDoc(
    isAllClubs
      ? `${input.clubName} — All-Clubs Save Chronicle`
      : `${input.clubName} — Save Chronicle`,
    `<header class="card"><div class="eyebrow">${eyebrow}</div><h1>${escapeHtml(input.clubName)}</h1><div class="meta">As of ${escapeHtml(input.saveDate)} · ${input.chapters.length} ${input.chapters.length === 1 ? 'Chapter' : 'Chapters'}${scopeMeta}</div>${demoBanner}${fastSyncBanner}</header>${roadToHereHtml}${recapBannerHtml}${chaptersHtml}`,
    footerNote,
  );
}

function appendChapterMarkdown(
  lines: string[],
  item: EnrichedChronicleChapter,
  headingPrefix: '##' | '###',
): void {
  const { chapter } = item;
  const subHeading = headingPrefix === '##' ? '###' : '####';
  lines.push(
    `${headingPrefix} ${chapter.title || 'Untitled Chapter'}`,
    `_${chapter.kicker ? `${chapter.kicker} · ` : ''}${item.dateRangeLabel}_`,
    '',
  );
  if (chapter.pullQuote.trim()) lines.push(`> "${chapter.pullQuote.trim()}"`, '');
  if (chapter.body.trim()) lines.push(chapter.body.trim(), '');
  if (item.milestones.length > 0) {
    lines.push(
      `${subHeading} Auto-Enriched Milestones`,
      '',
      ...item.milestones.map((m) => `- ${m.label}`),
      '',
    );
  }
  if (item.leagueFinish || item.record.played > 0) {
    lines.push(`${subHeading} Snapshot Stats`, '');
    if (item.leagueFinish) {
      lines.push(
        `- **League Finish:** #${item.leagueFinish.position}${item.leagueFinish.points !== null ? ` (${item.leagueFinish.points} pts)` : ''}`,
      );
    }
    if (item.record.played > 0) {
      const r = item.record;
      lines.push(
        `- **Record:** ${r.wins}W-${r.draws}D-${r.losses}L (${r.goalsFor}:${r.goalsAgainst}, ${r.cleanSheets} clean sheets)`,
      );
    }
    lines.push('');
  }
  if (item.bestXi) {
    lines.push(
      ...formatBestXiMarkdownTable(item.bestXi, {
        heading: `${subHeading} Chapter Best XI (${item.bestXi.formation})`,
        includeArrivalColumn: true,
      }),
    );
  }
  appendTransferMarkdown(lines, 'Key Arrivals', item.arrivals);
  appendTransferMarkdown(lines, 'Key Departures', item.departures);
}

export function buildSaveChronicleMarkdown(input: SaveChronicleExportInput): string {
  const isDemoMode = Boolean(input.isDemoMode);
  const isAllClubs = input.scope === 'all';
  const careerSpells = input.careerSpells ?? [];
  const lines: string[] = [
    isAllClubs
      ? `# ${input.clubName} — All-Clubs Save Chronicle`
      : `# ${input.clubName} — Save Chronicle`,
    '',
  ];
  if (isDemoMode) {
    lines.push(DEMO_NOTICE_MARKDOWN, '');
  }
  if (input.recap?.statsPending) {
    lines.push(FAST_SYNC_NOTICE_MARKDOWN, '');
  }
  lines.push(`- **As of:** ${input.saveDate}`, `- **Chapters:** ${input.chapters.length}`);
  if (isAllClubs && careerSpells.length > 0) {
    lines.push(`- **Club Spells:** ${careerSpells.length}`);
  }
  lines.push('');

  if (isAllClubs && careerSpells.length > 0) {
    lines.push(
      '## Road to Here',
      '',
      '| Club | Division | Seasons | Finish | Milestones |',
      '| --- | --- | --- | --- | --- |',
    );
    for (const spell of careerSpells) {
      const milestoneLabels = [
        ...spell.milestones.map((m) => m.label),
        ...(spell.isCurrent ? ['Current Club'] : []),
      ];
      lines.push(
        `| ${spell.clubName} | ${spell.divisionSpanLabel ?? MISSING_VALUE} | ${spell.seasonSpanLabel} | ${formatSpellFinishLabel(spell)} | ${milestoneLabels.join(', ') || MISSING_VALUE} |`,
      );
    }
    lines.push('');
  }

  if (input.recap && input.recap.hasData) {
    lines.push('## Season Snapshot', '', input.recap.headline, '');
  }

  if (input.chapters.length === 0) {
    lines.push('_No chronicle chapters written yet._', '');
  } else if (isAllClubs) {
    const grouped = groupChaptersByClubSpell(input.chapters, careerSpells);
    for (const group of grouped) {
      lines.push(`## ${group.heading}${group.division ? ` (${group.division})` : ''}`, '');
      for (const item of group.items) {
        appendChapterMarkdown(lines, item, '###');
      }
    }
  } else {
    for (const item of input.chapters) {
      appendChapterMarkdown(lines, item, '##');
    }
  }

  if (isDemoMode) {
    lines.push('---', '', DEMO_FOOTER_MARKDOWN);
  }

  return `${lines.join('\n').trim()}\n`;
}
