/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Self-contained offline HTML & Markdown exporters for Season Recap and
 * Save Chronicle (R370). Zero external network requests, strict HTML escaping
 * on all user-authored and save strings, and zero raw CA/PA values.
 */

import type { SeasonRecapReport } from './seasonRecapAwards';
import type { EnrichedChronicleChapter } from './saveChronicle';
import { formatBestXiMarkdownTable, renderBestXiPitchSvgString } from './bestXiPitch';

export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

const OFFLINE_MAGAZINE_CSS =
  '*{box-sizing:border-box}body{margin:0;padding:28px 18px 48px;background:#0b1326;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.55}.wrap{max-width:920px;margin:0 auto}.card{background:#131b2e;border:1px solid #334155;border-radius:14px;padding:20px 22px;margin-bottom:18px}.eyebrow,.kpi-value,.award-stat,.badge,.stars{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace}.eyebrow{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#7dd3fc}.demo-notice{display:inline-block;margin:10px 0 4px;padding:5px 10px;border-radius:6px;border:1px solid rgba(245,158,11,.45);background:rgba(245,158,11,.14);color:#fcd34d;font-size:12px;font-weight:600}h1{margin:6px 0;font-size:26px;color:#f8fafc}h2{margin:0 0 10px;font-size:19px;color:#f8fafc}h3{margin:0 0 6px;font-size:16px;color:#f8fafc}.meta{font-size:13px;color:#94a3b8}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:14px}.kpi,.award,.panel{background:#0f172a;border:1px solid #1e293b;border-radius:10px;padding:10px 12px}.award{padding:12px 14px}.kpi-label,.award-title,.panel-title{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#94a3b8}.kpi-value{margin-top:4px;font-size:16px;font-weight:700;color:#f8fafc}.awards,.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-top:14px}.cols{margin-top:12px}.award-title{color:#fbbf24;font-weight:700}.award-winner{margin-top:4px;font-size:15px;font-weight:700;color:#f8fafc}.award-stat{margin-top:2px;font-size:12px;color:#34d399}.award-note{margin:6px 0 0;font-size:13px;color:#cbd5e1}blockquote{margin:12px 0;padding:8px 14px;border-left:3px solid #38bdf8;background:#0f172a;color:#cbd5e1;font-style:italic}.badges{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0}.badge{display:inline-block;padding:3px 9px;border-radius:6px;font-size:12px;background:#1e293b;border:1px solid #334155;color:#e2e8f0}.badge-emerald{background:rgba(16,185,129,.14);border-color:rgba(16,185,129,.35);color:#6ee7b7}.badge-sky{background:rgba(56,189,248,.14);border-color:rgba(56,189,248,.35);color:#7dd3fc}.badge-amber{background:rgba(245,158,11,.14);border-color:rgba(245,158,11,.35);color:#fcd34d}.badge-rose{background:rgba(244,63,94,.14);border-color:rgba(244,63,94,.35);color:#fda4af}.panel-title{margin-bottom:6px}.row{display:flex;justify-content:space-between;gap:10px;font-size:13px;padding:3px 0;border-bottom:1px solid #1e293b}.row:last-child{border-bottom:0}.stars{color:#fbbf24}.narrative p{margin:8px 0;color:#e2e8f0;font-size:14px}.pitch-card{margin-top:14px;background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:14px}.pitch-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}.pitch-title-wrap{display:flex;align-items:center;gap:8px}.pitch-title{font-size:14px;font-weight:700;color:#f8fafc}.pitch-legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:#cbd5e1}.pitch-legend-item{display:inline-flex;align-items:center;gap:5px}.pitch-dot{display:inline-block;width:9px;height:9px;border-radius:999px;background:#131b2e}.pitch-dot-ret{border:2px solid #4edea3}.pitch-dot-new{border:2px solid #f59e0b}.pitch-svg{display:block;max-width:440px;margin:0 auto;height:auto}footer{margin-top:24px;text-align:center;font-size:12px;color:#64748b}';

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

export interface SeasonRecapExportOptions {
  isDemoMode?: boolean;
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

  const bestXiHtml = report.bestXi
    ? `<section class="card">${renderBestXiPitchSvgString(report.bestXi, { title: 'Season Best XI' })}</section>`
    : '';

  const eyebrow = isDemoMode
    ? 'FM27 Command Hub · DEMO SAMPLE CLUB · Season Recap &amp; Awards'
    : 'FM27 Command Hub · Season Recap &amp; Awards';
  const demoBanner = isDemoMode ? DEMO_NOTICE_HTML : '';
  const footerNote = isDemoMode
    ? `${DEMO_FOOTER_NOTE} Visible match stats, ratings, and star ratings only.`
    : 'Visible match stats, ratings, and star ratings only.';

  return renderHtmlDoc(
    `${report.clubName} — Season Recap & Awards`,
    `<section class="card"><div class="eyebrow">${eyebrow}</div><h1>${escapeHtml(report.clubName)}</h1><div class="meta">Save Date: ${escapeHtml(report.saveDate)}${report.leagueLine ? ` · ${escapeHtml(report.leagueLine)}` : ''}${report.financeLine ? ` · ${escapeHtml(report.financeLine)}` : ''}</div>${demoBanner}<p>${escapeHtml(report.headline)}</p>${renderRecordKpisHtml(report.record)}</section>${bestXiHtml}<section class="card"><h2>Season Awards</h2>${awardsHtml}</section>`,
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

  if (report.bestXi) {
    lines.push(
      ...formatBestXiMarkdownTable(report.bestXi, {
        heading: `## Season Best XI (${report.bestXi.formation})`,
        includeArrivalColumn: false,
      }),
    );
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

  if (isDemoMode) {
    lines.push('---', '', DEMO_FOOTER_MARKDOWN);
  }

  return `${lines.join('\n').trim()}\n`;
}

export interface SaveChronicleExportInput {
  clubName: string;
  saveDate: string;
  chapters: ReadonlyArray<EnrichedChronicleChapter>;
  recap?: SeasonRecapReport | null;
  isDemoMode?: boolean;
}

export function buildSaveChronicleHtml(input: SaveChronicleExportInput): string {
  const isDemoMode = Boolean(input.isDemoMode);
  const recapBannerHtml =
    input.recap && input.recap.hasData
      ? `<section class="card"><div class="eyebrow">Current Season Snapshot · ${escapeHtml(input.recap.saveDate)}</div><h2>${escapeHtml(input.recap.headline)}</h2>${renderRecordKpisHtml(input.recap.record)}</section>`
      : '';

  const chaptersHtml =
    input.chapters.length === 0
      ? `<section class="card"><p class="meta">No chronicle chapters written yet.</p></section>`
      : input.chapters
          .map((item) => {
            const { chapter, record: r } = item;
            return `<article class="card"><div class="eyebrow">${escapeHtml(chapter.kicker || 'Chapter')} · ${escapeHtml(item.dateRangeLabel)}</div><h2>${escapeHtml(chapter.title || 'Untitled Chapter')}</h2>${chapter.pullQuote.trim() ? `<blockquote>"${escapeHtml(chapter.pullQuote.trim())}"</blockquote>` : ''}${renderParagraphsHtml(chapter.body)}${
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
              item.bestXi
                ? renderBestXiPitchSvgString(item.bestXi, { title: 'Chapter Best XI' })
                : ''
            }${
              item.arrivals.length > 0 || item.departures.length > 0
                ? `<div class="cols">${renderTransferPanelHtml('Key Arrivals', item.arrivals)}${renderTransferPanelHtml('Key Departures', item.departures)}</div>`
                : ''
            }</article>`;
          })
          .join('\n');

  const eyebrow = isDemoMode
    ? 'FM27 Command Hub · DEMO SAMPLE CLUB · Save Chronicle'
    : 'FM27 Command Hub · Save Chronicle';
  const demoBanner = isDemoMode ? DEMO_NOTICE_HTML : '';
  const footerNote = isDemoMode
    ? `${DEMO_FOOTER_NOTE} Visible match stats, star ratings, transfers, and finances only.`
    : 'Visible match stats, star ratings, transfers, and finances only.';

  return renderHtmlDoc(
    `${input.clubName} — Save Chronicle`,
    `<header class="card"><div class="eyebrow">${eyebrow}</div><h1>${escapeHtml(input.clubName)}</h1><div class="meta">As of ${escapeHtml(input.saveDate)} · ${input.chapters.length} ${input.chapters.length === 1 ? 'Chapter' : 'Chapters'}</div>${demoBanner}</header>${recapBannerHtml}${chaptersHtml}`,
    footerNote,
  );
}

export function buildSaveChronicleMarkdown(input: SaveChronicleExportInput): string {
  const isDemoMode = Boolean(input.isDemoMode);
  const lines: string[] = [`# ${input.clubName} — Save Chronicle`, ''];
  if (isDemoMode) {
    lines.push(DEMO_NOTICE_MARKDOWN, '');
  }
  lines.push(`- **As of:** ${input.saveDate}`, `- **Chapters:** ${input.chapters.length}`, '');

  if (input.recap && input.recap.hasData) {
    lines.push('## Season Snapshot', '', input.recap.headline, '');
  }

  if (input.chapters.length === 0) {
    lines.push('_No chronicle chapters written yet._', '');
  } else {
    for (const item of input.chapters) {
      const { chapter } = item;
      lines.push(
        `## ${chapter.title || 'Untitled Chapter'}`,
        `_${chapter.kicker ? `${chapter.kicker} · ` : ''}${item.dateRangeLabel}_`,
        '',
      );
      if (chapter.pullQuote.trim()) lines.push(`> "${chapter.pullQuote.trim()}"`, '');
      if (chapter.body.trim()) lines.push(chapter.body.trim(), '');
      if (item.milestones.length > 0) {
        lines.push(
          '### Auto-Enriched Milestones',
          '',
          ...item.milestones.map((m) => `- ${m.label}`),
          '',
        );
      }
      if (item.leagueFinish || item.record.played > 0) {
        lines.push('### Snapshot Stats', '');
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
            heading: `### Chapter Best XI (${item.bestXi.formation})`,
            includeArrivalColumn: true,
          }),
        );
      }
      appendTransferMarkdown(lines, 'Key Arrivals', item.arrivals);
      appendTransferMarkdown(lines, 'Key Departures', item.departures);
    }
  }

  if (isDemoMode) {
    lines.push('---', '', DEMO_FOOTER_MARKDOWN);
  }

  return `${lines.join('\n').trim()}\n`;
}
