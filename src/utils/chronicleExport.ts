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
): string {
  const club = slugPart(clubName, 'club');
  const date = slugPart(saveDate, 'save');
  return `fm27-${club}-${date}-${kind}.${ext}`;
}

const OFFLINE_MAGAZINE_CSS = `
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 28px 18px 48px;
    background: #0b1326;
    color: #e2e8f0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    line-height: 1.55;
  }
  .wrap { max-width: 920px; margin: 0 auto; }
  .card {
    background: #131b2e;
    border: 1px solid #334155;
    border-radius: 14px;
    padding: 20px 22px;
    margin-bottom: 18px;
  }
  .eyebrow {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #7dd3fc;
  }
  h1 { margin: 6px 0 6px; font-size: 26px; color: #f8fafc; }
  h2 { margin: 0 0 10px; font-size: 19px; color: #f8fafc; }
  h3 { margin: 0 0 6px; font-size: 16px; color: #f8fafc; }
  .meta { font-size: 13px; color: #94a3b8; }
  .kpis {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: 10px;
    margin-top: 14px;
  }
  .kpi {
    background: #0f172a;
    border: 1px solid #1e293b;
    border-radius: 10px;
    padding: 10px 12px;
  }
  .kpi-label {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #94a3b8;
  }
  .kpi-value {
    margin-top: 4px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 16px;
    font-weight: 700;
    color: #f8fafc;
  }
  .awards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 12px;
    margin-top: 14px;
  }
  .award {
    background: #0f172a;
    border: 1px solid #1e293b;
    border-radius: 10px;
    padding: 12px 14px;
  }
  .award-title {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #fbbf24;
    font-weight: 700;
  }
  .award-winner { margin-top: 4px; font-size: 15px; font-weight: 700; color: #f8fafc; }
  .award-stat {
    margin-top: 2px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    color: #34d399;
  }
  .award-note { margin: 6px 0 0; font-size: 13px; color: #cbd5e1; }
  blockquote {
    margin: 12px 0;
    padding: 8px 14px;
    border-left: 3px solid #38bdf8;
    background: #0f172a;
    color: #cbd5e1;
    font-style: italic;
  }
  .badges { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0; }
  .badge {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 6px;
    font-size: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    background: #1e293b;
    border: 1px solid #334155;
    color: #e2e8f0;
  }
  .badge-emerald { background: rgba(16, 185, 129, 0.14); border-color: rgba(16, 185, 129, 0.35); color: #6ee7b7; }
  .badge-sky { background: rgba(56, 189, 248, 0.14); border-color: rgba(56, 189, 248, 0.35); color: #7dd3fc; }
  .badge-amber { background: rgba(245, 158, 11, 0.14); border-color: rgba(245, 158, 11, 0.35); color: #fcd34d; }
  .badge-rose { background: rgba(244, 63, 94, 0.14); border-color: rgba(244, 63, 94, 0.35); color: #fda4af; }
  .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; margin-top: 12px; }
  .panel { background: #0f172a; border: 1px solid #1e293b; border-radius: 10px; padding: 10px 12px; }
  .panel-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #94a3b8; margin-bottom: 6px; }
  .row { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; padding: 3px 0; border-bottom: 1px solid #1e293b; }
  .row:last-child { border-bottom: 0; }
  .stars { color: #fbbf24; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  .narrative p { margin: 8px 0; color: #e2e8f0; font-size: 14px; }
  footer { margin-top: 24px; text-align: center; font-size: 12px; color: #64748b; }
`;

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

export function buildSeasonRecapHtml(report: SeasonRecapReport): string {
  const title = `${report.clubName} — Season Recap & Awards`;
  const kpiHtml =
    report.record.played > 0
      ? `<div class="kpis">
          <div class="kpi"><div class="kpi-label">Record</div><div class="kpi-value">${report.record.wins}-${report.record.draws}-${report.record.losses}</div></div>
          <div class="kpi"><div class="kpi-label">PPG</div><div class="kpi-value">${report.record.ppg !== null ? report.record.ppg.toFixed(2) : '--'}</div></div>
          <div class="kpi"><div class="kpi-label">Goals</div><div class="kpi-value">${report.record.goalsFor}:${report.record.goalsAgainst}</div></div>
          <div class="kpi"><div class="kpi-label">Clean Sheets</div><div class="kpi-value">${report.record.cleanSheets}</div></div>
        </div>`
      : '';

  const awardsHtml =
    report.awards.length > 0
      ? `<div class="awards">${report.awards
          .map(
            (award) => `<article class="award">
              <div class="award-title">${escapeHtml(award.title)}</div>
              <div class="award-winner">${escapeHtml(award.winnerName)}${award.position ? ` (${escapeHtml(award.position)})` : ''}</div>
              <div class="award-stat">${escapeHtml(award.statHighlight)}</div>
              <p class="award-note">${escapeHtml(award.rationale)}</p>
            </article>`,
          )
          .join('')}</div>`
      : '<p class="meta">No season awards recorded yet.</p>';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>${OFFLINE_MAGAZINE_CSS}</style>
</head>
<body>
<main class="wrap">
  <section class="card">
    <div class="eyebrow">FM27 Command Hub · Season Recap &amp; Awards</div>
    <h1>${escapeHtml(report.clubName)}</h1>
    <div class="meta">Save Date: ${escapeHtml(report.saveDate)}${report.leagueLine ? ` · ${escapeHtml(report.leagueLine)}` : ''}${report.financeLine ? ` · ${escapeHtml(report.financeLine)}` : ''}</div>
    <p>${escapeHtml(report.headline)}</p>
    ${kpiHtml}
  </section>
  <section class="card">
    <h2>Season Awards</h2>
    ${awardsHtml}
  </section>
  <footer>Generated offline by FM27 Command Hub · Visible match stats, ratings, and star ratings only.</footer>
</main>
</body>
</html>`;
}

export function buildSeasonRecapMarkdown(report: SeasonRecapReport): string {
  const lines: string[] = [
    `# ${report.clubName} — Season Recap & Awards`,
    '',
    `- **Save Date:** ${report.saveDate}`,
  ];
  if (report.leagueLine) {
    lines.push(`- **League Standing:** ${report.leagueLine}`);
  }
  if (report.financeLine) {
    lines.push(`- **Finances:** ${report.financeLine}`);
  }
  lines.push('', report.headline, '');

  if (report.record.played > 0) {
    lines.push('## Competitive Record', '');
    lines.push('| Played | W-D-L | PPG | Goals | Clean Sheets |');
    lines.push('| --- | --- | --- | --- | --- |');
    lines.push(
      `| ${report.record.played} | ${report.record.wins}-${report.record.draws}-${report.record.losses} | ${report.record.ppg !== null ? report.record.ppg.toFixed(2) : '--'} | ${report.record.goalsFor}:${report.record.goalsAgainst} | ${report.record.cleanSheets} |`,
    );
    lines.push('');
  }

  lines.push('## Season Awards', '');
  if (report.awards.length === 0) {
    lines.push('_No season awards recorded yet._');
  } else {
    for (const award of report.awards) {
      const pos = award.position ? ` (${award.position})` : '';
      lines.push(`### ${award.title}: ${award.winnerName}${pos}`);
      lines.push(`- **Highlight:** ${award.statHighlight}`);
      lines.push(`- ${award.rationale}`);
      lines.push('');
    }
  }

  return `${lines.join('\n').trim()}\n`;
}

export interface SaveChronicleExportInput {
  clubName: string;
  saveDate: string;
  chapters: ReadonlyArray<EnrichedChronicleChapter>;
  recap?: SeasonRecapReport | null;
}

export function buildSaveChronicleHtml(input: SaveChronicleExportInput): string {
  const title = `${input.clubName} — Save Chronicle`;

  const recapBannerHtml =
    input.recap && input.recap.hasData
      ? `<section class="card">
          <div class="eyebrow">Current Season Snapshot · ${escapeHtml(input.recap.saveDate)}</div>
          <h2>${escapeHtml(input.recap.headline)}</h2>
          ${
            input.recap.record.played > 0
              ? `<div class="kpis">
                  <div class="kpi"><div class="kpi-label">Record</div><div class="kpi-value">${input.recap.record.wins}-${input.recap.record.draws}-${input.recap.record.losses}</div></div>
                  <div class="kpi"><div class="kpi-label">PPG</div><div class="kpi-value">${input.recap.record.ppg !== null ? input.recap.record.ppg.toFixed(2) : '--'}</div></div>
                  <div class="kpi"><div class="kpi-label">Goals</div><div class="kpi-value">${input.recap.record.goalsFor}:${input.recap.record.goalsAgainst}</div></div>
                  <div class="kpi"><div class="kpi-label">Clean Sheets</div><div class="kpi-value">${input.recap.record.cleanSheets}</div></div>
                </div>`
              : ''
          }
        </section>`
      : '';

  const chaptersHtml =
    input.chapters.length === 0
      ? `<section class="card"><p class="meta">No chronicle chapters written yet.</p></section>`
      : input.chapters
          .map((item) => {
            const { chapter } = item;
            const badgesHtml =
              item.milestones.length > 0
                ? `<div class="badges">${item.milestones
                    .map(
                      (m) =>
                        `<span class="badge${m.tone !== 'slate' ? ` badge-${m.tone}` : ''}">${escapeHtml(m.label)}</span>`,
                    )
                    .join('')}</div>`
                : '';

            const statsHtml = `<div class="kpis">
              <div class="kpi"><div class="kpi-label">League Finish</div><div class="kpi-value">${item.leagueFinish ? `#${item.leagueFinish.position}${item.leagueFinish.points !== null ? ` · ${item.leagueFinish.points} pts` : ''}` : '--'}</div></div>
              <div class="kpi"><div class="kpi-label">Goals For / Ag</div><div class="kpi-value">${item.record.played > 0 ? `${item.record.goalsFor} : ${item.record.goalsAgainst}` : '--'}</div></div>
              <div class="kpi"><div class="kpi-label">Clean Sheets</div><div class="kpi-value">${item.record.played > 0 ? String(item.record.cleanSheets) : '--'}</div></div>
            </div>`;

            const transfersHtml =
              item.arrivals.length > 0 || item.departures.length > 0
                ? `<div class="cols">
                    <div class="panel">
                      <div class="panel-title">Key Arrivals</div>
                      ${
                        item.arrivals.length > 0
                          ? item.arrivals
                              .slice(0, 6)
                              .map(
                                (p) =>
                                  `<div class="row"><span>${escapeHtml(p.name)} (${escapeHtml(p.position)}${p.marketValueLabel ? `, ${escapeHtml(p.marketValueLabel)}` : ''})</span><span class="stars">${escapeHtml(p.abilityStars)}</span></div>`,
                              )
                              .join('')
                          : '<div class="meta">None recorded</div>'
                      }
                    </div>
                    <div class="panel">
                      <div class="panel-title">Key Departures</div>
                      ${
                        item.departures.length > 0
                          ? item.departures
                              .slice(0, 6)
                              .map(
                                (p) =>
                                  `<div class="row"><span>${escapeHtml(p.name)} (${escapeHtml(p.position)}${p.marketValueLabel ? `, ${escapeHtml(p.marketValueLabel)}` : ''})</span><span class="stars">${escapeHtml(p.abilityStars)}</span></div>`,
                              )
                              .join('')
                          : '<div class="meta">None recorded</div>'
                      }
                    </div>
                  </div>`
                : '';

            return `<article class="card">
              <div class="eyebrow">${escapeHtml(chapter.kicker || 'Chapter')} · ${escapeHtml(item.dateRangeLabel)}</div>
              <h2>${escapeHtml(chapter.title || 'Untitled Chapter')}</h2>
              ${chapter.pullQuote.trim() ? `<blockquote>"${escapeHtml(chapter.pullQuote.trim())}"</blockquote>` : ''}
              ${renderParagraphsHtml(chapter.body)}
              ${badgesHtml}
              ${statsHtml}
              ${transfersHtml}
            </article>`;
          })
          .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>${OFFLINE_MAGAZINE_CSS}</style>
</head>
<body>
<main class="wrap">
  <header class="card">
    <div class="eyebrow">FM27 Command Hub · Save Chronicle</div>
    <h1>${escapeHtml(input.clubName)}</h1>
    <div class="meta">As of ${escapeHtml(input.saveDate)} · ${input.chapters.length} ${input.chapters.length === 1 ? 'Chapter' : 'Chapters'}</div>
  </header>
  ${recapBannerHtml}
  ${chaptersHtml}
  <footer>Generated offline by FM27 Command Hub · Visible match stats, star ratings, transfers, and finances only.</footer>
</main>
</body>
</html>`;
}

export function buildSaveChronicleMarkdown(input: SaveChronicleExportInput): string {
  const lines: string[] = [
    `# ${input.clubName} — Save Chronicle`,
    '',
    `- **As of:** ${input.saveDate}`,
    `- **Chapters:** ${input.chapters.length}`,
    '',
  ];

  if (input.recap && input.recap.hasData) {
    lines.push('## Season Snapshot', '', input.recap.headline, '');
  }

  if (input.chapters.length === 0) {
    lines.push('_No chronicle chapters written yet._');
    return `${lines.join('\n').trim()}\n`;
  }

  for (const item of input.chapters) {
    const { chapter } = item;
    lines.push(`## ${chapter.title || 'Untitled Chapter'}`);
    lines.push(`_${chapter.kicker ? `${chapter.kicker} · ` : ''}${item.dateRangeLabel}_`, '');
    if (chapter.pullQuote.trim()) {
      lines.push(`> "${chapter.pullQuote.trim()}"`, '');
    }
    if (chapter.body.trim()) {
      lines.push(chapter.body.trim(), '');
    }
    if (item.milestones.length > 0) {
      lines.push('### Auto-Enriched Milestones', '');
      for (const m of item.milestones) {
        lines.push(`- ${m.label}`);
      }
      lines.push('');
    }
    if (item.leagueFinish || item.record.played > 0) {
      lines.push('### Snapshot Stats', '');
      if (item.leagueFinish) {
        lines.push(
          `- **League Finish:** #${item.leagueFinish.position}${item.leagueFinish.points !== null ? ` (${item.leagueFinish.points} pts)` : ''}`,
        );
      }
      if (item.record.played > 0) {
        lines.push(
          `- **Record:** ${item.record.wins}W-${item.record.draws}D-${item.record.losses}L (${item.record.goalsFor}:${item.record.goalsAgainst}, ${item.record.cleanSheets} clean sheets)`,
        );
      }
      lines.push('');
    }
    if (item.arrivals.length > 0) {
      lines.push('### Key Arrivals', '');
      for (const p of item.arrivals.slice(0, 6)) {
        lines.push(
          `- ${p.name} (${p.position}${p.marketValueLabel ? `, ${p.marketValueLabel}` : ''}) — ${p.abilityStars}`,
        );
      }
      lines.push('');
    }
    if (item.departures.length > 0) {
      lines.push('### Key Departures', '');
      for (const p of item.departures.slice(0, 6)) {
        lines.push(
          `- ${p.name} (${p.position}${p.marketValueLabel ? `, ${p.marketValueLabel}` : ''}) — ${p.abilityStars}`,
        );
      }
      lines.push('');
    }
  }

  return `${lines.join('\n').trim()}\n`;
}
