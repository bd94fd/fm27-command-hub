/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Client-side HTML5 canvas PNG season recap card exporter for Player Spotlight (R884).
 * Strictly read-only: consumes GradedSquadPlayer, GradedLoanedOutPlayer,
 * SeasonAwardCard, and BestXiLineup fields with zero raw CA or PA values.
 * Zero dependency on fm27RoleMatcher / fm27Roles.json so lazy bundles stay lean.
 */

import { formatAge } from './displayValue';
import {
  MISSING_VALUE,
  formatDisplayDate,
  formatPlayedMinutes,
  formatStarRating,
} from './formatting';
import type {
  GradedLoanedOutPlayer,
  GradedSquadPlayer,
  SeasonAwardCard,
  SeasonGradeLetter,
} from './seasonRecapAwards';

export const SEASON_PLAYER_CARD_WIDTH = 800;
export const SEASON_PLAYER_CARD_HEIGHT = 540;

export type SeasonSpotlightScope = 'squad' | 'loaned_out';

export interface SeasonPlayerCardStatTile {
  label: string;
  value: string;
  accent?: 'emerald' | 'sky' | 'amber' | 'neutral';
}

export interface SeasonPlayerCardModel {
  title: string;
  clubLine: string;
  name: string;
  position: string;
  ageLabel: string;
  scopeLabel: string;
  starLine: string;
  grade: SeasonGradeLetter;
  score: number;
  scoreLabel: string;
  awardsLine: string | null;
  bestXiLabel: string | null;
  loanLine: string | null;
  stats: SeasonPlayerCardStatTile[];
  rationaleLines: string[];
  footerLine: string;
  slug: string;
  isDemoMode: boolean;
}

export interface SeasonPlayerCardInput {
  clubName: string;
  saveDate: string;
  scope: SeasonSpotlightScope;
  player: GradedSquadPlayer | GradedLoanedOutPlayer;
  awards?: ReadonlyArray<SeasonAwardCard>;
  bestXiFormation?: string | null;
  isDemoMode?: boolean;
}

export function slugifySeasonPlayerName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'fm27-player'
  );
}

/**
 * Deterministic word wrapper for fixed-width canvas rationale lines.
 */
export function wrapCanvasText(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned || maxCharsPerLine <= 0 || maxLines <= 0) return [];

  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
      continue;
    }

    if (lines.length === maxLines - 1) {
      const remaining = current ? `${current} ${word}` : word;
      lines.push(`${remaining.slice(0, Math.max(1, maxCharsPerLine - 1)).trimEnd()}…`);
      return lines;
    }

    if (current) {
      lines.push(current);
      current = word;
    } else {
      lines.push(`${word.slice(0, Math.max(1, maxCharsPerLine - 1))}…`);
      current = '';
    }
  }

  if (current) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

function isLoanedOutPlayer(
  scope: SeasonSpotlightScope,
  player: GradedSquadPlayer | GradedLoanedOutPlayer,
): player is GradedLoanedOutPlayer {
  return scope === 'loaned_out' && 'loanClub' in player;
}

function gradeAccentColor(grade: SeasonGradeLetter): string {
  if (grade === 'S' || grade === 'A') return '#34d399';
  if (grade === 'B') return '#38bdf8';
  if (grade === 'C') return '#fbbf24';
  return '#fb7185';
}

function statAccentColor(accent?: SeasonPlayerCardStatTile['accent']): string {
  if (accent === 'emerald') return '#34d399';
  if (accent === 'sky') return '#38bdf8';
  if (accent === 'amber') return '#fbbf24';
  return '#f8fafc';
}

/**
 * Builds a deterministic, pure season card model so every rendered string can be
 * verified in unit tests without a browser canvas.
 */
export function buildSeasonPlayerCardModel({
  clubName,
  saveDate,
  scope,
  player,
  awards = [],
  bestXiFormation = null,
  isDemoMode = false,
}: SeasonPlayerCardInput): SeasonPlayerCardModel {
  const safeClub = clubName.trim() || 'Club';
  const formattedDate = formatDisplayDate(saveDate);
  const clubLine = formattedDate !== MISSING_VALUE ? `${safeClub} · ${formattedDate}` : safeClub;
  const ageText = formatAge(player.age);
  const ageLabel = ageText === MISSING_VALUE ? `Age ${MISSING_VALUE}` : `Age ${ageText}`;
  const starLine = `${formatStarRating(player.abilityStars)} / ${formatStarRating(player.potentialStars)} Pot`;

  const loanedOut = isLoanedOutPlayer(scope, player);
  const loanClub = loanedOut ? player.loanClub?.trim() || 'Loan Club' : null;
  const rawLoanEnd = loanedOut ? player.loanEnd?.trim() || null : null;
  const formattedLoanEnd = rawLoanEnd ? formatDisplayDate(rawLoanEnd) : null;
  const loanEnd = formattedLoanEnd && formattedLoanEnd !== MISSING_VALUE ? formattedLoanEnd : null;
  const loanLine = loanedOut
    ? loanEnd
      ? `On Loan at ${loanClub} · Ends ${loanEnd}`
      : `On Loan at ${loanClub}`
    : null;

  const scopeLabel = loanedOut
    ? 'LOANED OUT'
    : 'onLoan' in player && player.onLoan
      ? 'ACTIVE SQUAD · LOAN IN'
      : 'ACTIVE SQUAD';

  const ratingDisplay = player.rating !== null ? player.rating.toFixed(2) : MISSING_VALUE;
  const appsDisplay = String(player.appearances ?? '').trim() || MISSING_VALUE;
  const minutesDisplay = formatPlayedMinutes(player.minutes);

  const stats: SeasonPlayerCardStatTile[] = [
    {
      label: 'Avg Rating',
      value: ratingDisplay,
      accent: player.rating !== null && player.rating >= 7.15 ? 'emerald' : 'neutral',
    },
    { label: 'Apps', value: appsDisplay, accent: 'neutral' },
    { label: 'Mins', value: minutesDisplay, accent: 'neutral' },
    { label: 'Goals', value: String(player.goals), accent: 'neutral' },
    { label: 'Assists', value: String(player.assists), accent: 'neutral' },
  ];

  if (!loanedOut && 'xG' in player) {
    stats.push({
      label: 'xG',
      value: Number.isFinite(player.xG) ? player.xG.toFixed(2) : MISSING_VALUE,
      accent: 'sky',
    });
  } else {
    stats.push({
      label: 'Loan End',
      value: loanEnd ?? MISSING_VALUE,
      accent: 'amber',
    });
  }

  const awardTitles = loanedOut ? [] : awards.map((a) => a.title).filter(Boolean);
  const awardsLine = awardTitles.length > 0 ? awardTitles.join(' · ').slice(0, 86) : null;
  const bestXiLabel = !loanedOut && bestXiFormation ? `Best XI (${bestXiFormation})` : null;

  const footerLine = isDemoMode
    ? 'Demo Mode · Sample club data (not from a personal FM27 save file)'
    : 'FM27 Command Hub · Read-Only Season Recap · Visible Stars & Stats Only';

  return {
    title: isDemoMode
      ? 'FM27 COMMAND HUB · DEMO SAMPLE CLUB · SEASON RECAP CARD'
      : 'FM27 COMMAND HUB · SEASON RECAP CARD',
    clubLine,
    name: player.name,
    position: player.position,
    ageLabel,
    scopeLabel,
    starLine,
    grade: player.grade,
    score: player.score,
    scoreLabel: `${player.score}/100`,
    awardsLine,
    bestXiLabel,
    loanLine,
    stats,
    rationaleLines: wrapCanvasText(player.rationale, 74, 3),
    footerLine,
    slug: slugifySeasonPlayerName(player.name),
    isDemoMode,
  };
}

export function drawSeasonPlayerCard(
  ctx: CanvasRenderingContext2D,
  model: SeasonPlayerCardModel,
): void {
  const bg = ctx.createLinearGradient(0, 0, SEASON_PLAYER_CARD_WIDTH, SEASON_PLAYER_CARD_HEIGHT);
  bg.addColorStop(0, '#020617');
  bg.addColorStop(0.55, '#0f172a');
  bg.addColorStop(1, '#022c22');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SEASON_PLAYER_CARD_WIDTH, SEASON_PLAYER_CARD_HEIGHT);

  ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, SEASON_PLAYER_CARD_WIDTH - 16, SEASON_PLAYER_CARD_HEIGHT - 16);

  ctx.fillStyle = '#10b981';
  ctx.fillRect(28, 26, SEASON_PLAYER_CARD_WIDTH - 56, 4);

  // Header branding & club/date
  ctx.fillStyle = '#34d399';
  ctx.font = 'bold 12px monospace';
  ctx.fillText(model.title, 28, 50, 744);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '13px sans-serif';
  ctx.fillText(`${model.clubLine}  ·  ${model.scopeLabel}`, 28, 72, 744);

  // Player identity & grade badge row
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText(model.name, 28, 112, 540);

  ctx.fillStyle = '#fbbf24';
  ctx.font = 'bold 16px monospace';
  ctx.fillText(`${model.starLine}  ·  ${model.position}  ·  ${model.ageLabel}`, 28, 138, 540);

  // Right-side Grade & Score panel
  const gradeColor = gradeAccentColor(model.grade);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
  ctx.fillRect(592, 86, 180, 78);
  ctx.strokeStyle = gradeColor;
  ctx.lineWidth = 2;
  ctx.strokeRect(592, 86, 180, 78);

  ctx.fillStyle = gradeColor;
  ctx.font = 'bold 26px monospace';
  ctx.fillText(`Grade ${model.grade}`, 608, 118, 150);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = 'bold 13px monospace';
  ctx.fillText(`Score ${model.scoreLabel}`, 608, 140, 150);

  // 0-100 score bar inside grade panel
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(608, 148, 148, 6);
  ctx.fillStyle = gradeColor;
  const clampedScore = Math.max(0, Math.min(100, model.score));
  ctx.fillRect(608, 148, Math.round((148 * clampedScore) / 100), 6);

  // Optional awards / Best XI / loan metadata strip
  let nextY = 178;
  const highlightTags: Array<{ text: string; color: string }> = [];
  if (model.awardsLine) {
    highlightTags.push({ text: `Awards: ${model.awardsLine}`, color: '#fbbf24' });
  }
  if (model.bestXiLabel) {
    highlightTags.push({ text: model.bestXiLabel, color: '#38bdf8' });
  }
  if (model.loanLine) {
    highlightTags.push({ text: model.loanLine, color: '#fbbf24' });
  }

  if (highlightTags.length > 0) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(28, nextY - 14, 744, 34);
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.85)';
    ctx.lineWidth = 1;
    ctx.strokeRect(28, nextY - 14, 744, 34);

    const combined = highlightTags.map((t) => t.text).join('  ·  ');
    ctx.fillStyle = highlightTags[0].color;
    ctx.font = 'bold 13px monospace';
    ctx.fillText(combined, 42, nextY + 8, 716);
    nextY += 34;
  }

  // 6-tile Season Output Summary (3 cols x 2 rows)
  const tileWidth = 238;
  const tileHeight = 62;
  const tileGapX = 15;
  const tileGapY = 12;
  const gridStartY = nextY + 8;

  model.stats.forEach((tile, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const x = 28 + col * (tileWidth + tileGapX);
    const y = gridStartY + row * (tileHeight + tileGapY);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(x, y, tileWidth, tileHeight);
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.85)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, tileWidth, tileHeight);

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(tile.label.toUpperCase(), x + 14, y + 22, tileWidth - 28);

    ctx.fillStyle = statAccentColor(tile.accent);
    ctx.font = 'bold 22px monospace';
    ctx.fillText(tile.value, x + 14, y + 48, tileWidth - 28);
  });

  // Season Rationale callout box
  const rationaleY = gridStartY + tileHeight * 2 + tileGapY + 16;
  const rationaleHeight = 104;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.fillRect(28, rationaleY, 744, rationaleHeight);
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.85)';
  ctx.lineWidth = 1;
  ctx.strokeRect(28, rationaleY, 744, rationaleHeight);

  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 12px monospace';
  ctx.fillText('SEASON RATIONALE', 42, rationaleY + 24);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '14px sans-serif';
  model.rationaleLines.forEach((line, lineIdx) => {
    ctx.fillText(line, 42, rationaleY + 48 + lineIdx * 20, 716);
  });

  // Footer branding
  ctx.fillStyle = '#34d399';
  ctx.font = 'bold 12px monospace';
  ctx.fillText(model.footerLine, 28, SEASON_PLAYER_CARD_HEIGHT - 26, 744);
}

/**
 * Renders the season player card to a PNG and triggers a browser download.
 * Returns false cleanly when canvas rendering or download is unavailable.
 */
export function exportSeasonPlayerCardPng(
  model: SeasonPlayerCardModel,
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
): boolean {
  if (!doc) return false;
  try {
    const canvas = doc.createElement('canvas');
    canvas.width = SEASON_PLAYER_CARD_WIDTH;
    canvas.height = SEASON_PLAYER_CARD_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    drawSeasonPlayerCard(ctx, model);

    const dataUrl = canvas.toDataURL('image/png');
    if (!dataUrl || !dataUrl.startsWith('data:image/png')) return false;

    const link = doc.createElement('a');
    link.download = model.isDemoMode
      ? `fm27-demo-${model.slug}-season-recap.png`
      : `${model.slug}-season-recap.png`;
    link.href = dataUrl;
    link.click();
    return true;
  } catch {
    return false;
  }
}
