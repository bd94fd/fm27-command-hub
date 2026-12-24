/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-dependency Best XI lineup selector, inline SVG pitch renderer, and
 * Markdown table formatter for Season Recap and Save Chronicle (R716).
 * Strictly independent of `bestXiSolver.ts` and `fm27Roles.json`, using only
 * visible decoded FM27 fields (zero raw CA/PA or hidden attributes).
 */

import { FORMATION_SLOT_COORDS, type FormationSlotCoord } from './formationCoords';

export const DEFAULT_BEST_XI_FORMATION = '4-3-3 DM Wide';

export interface BestXiCandidateInput {
  uid: number;
  name: string;
  position: string;
  rating?: number | null;
  minutes?: number;
  goals?: number;
  assists?: number;
  ability?: number;
  onLoan?: boolean;
  onTrial?: boolean;
}

export interface BestXiSlotPlayer {
  slotId: string;
  label: string;
  x: number;
  y: number;
  uid: number;
  name: string;
  shortName: string;
  position: string;
  rating: number | null;
  minutes: number;
  goals: number;
  assists: number;
  isNewArrival: boolean;
}

export interface BestXiLineup {
  formation: string;
  slots: BestXiSlotPlayer[];
  hasNewArrivals: boolean;
  newArrivalCount: number;
  totalScore?: number;
}

export interface BestXiFormationRank {
  formation: string;
  lineup: BestXiLineup;
  totalScore: number;
  deltaVsActive: number;
  isOptimal: boolean;
  isActiveTactic: boolean;
}

export interface BestXiFormationComparison {
  activeFormation: string;
  optimalFormation: string;
  rankings: BestXiFormationRank[];
  activeLineup: BestXiLineup;
  optimalLineup: BestXiLineup;
}

export interface SelectBestXiOptions {
  tacticFormation?: string | null;
  arrivalUids?: ReadonlySet<number>;
}

export interface RenderBestXiSvgOptions {
  title?: string;
  showLegend?: boolean;
}

export function escapeBestXiHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveBestXiFormation(tacticFormation?: string | null): string {
  const raw = (tacticFormation ?? '').trim();
  if (!raw) return DEFAULT_BEST_XI_FORMATION;
  if (FORMATION_SLOT_COORDS[raw]) return raw;
  const lower = raw.toLowerCase();
  for (const key of Object.keys(FORMATION_SLOT_COORDS)) {
    if (key.toLowerCase() === lower) return key;
  }
  return DEFAULT_BEST_XI_FORMATION;
}

export function formatShortPitchName(fullName: string): string {
  const trimmed = (fullName || '').trim();
  if (!trimmed) return 'Player';
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) {
    return trimmed.length > 14 ? `${trimmed.slice(0, 13)}…` : trimmed;
  }
  const initial = parts[0].charAt(0).toUpperCase();
  const surname = parts.slice(1).join(' ');
  const combined = `${initial}. ${surname}`;
  return combined.length > 15 ? `${combined.slice(0, 14)}…` : combined;
}

type SlotBucket = 'GK' | 'CB' | 'FB_R' | 'FB_L' | 'DM' | 'CM' | 'W_R' | 'W_L' | 'AM' | 'ST';

function classifySlotBucket(slotId: string): SlotBucket {
  const id = slotId.toUpperCase();
  if (id === 'GK') return 'GK';
  if (id === 'DC' || id === 'DCL' || id === 'DCR') return 'CB';
  if (id === 'DR' || id === 'WBR') return 'FB_R';
  if (id === 'DL' || id === 'WBL') return 'FB_L';
  if (id === 'DM' || id === 'DML' || id === 'DMR') return 'DM';
  if (id === 'MC' || id === 'MCL' || id === 'MCR') return 'CM';
  if (id === 'MR' || id === 'AMR') return 'W_R';
  if (id === 'ML' || id === 'AML') return 'W_L';
  if (id === 'AMC' || id === 'AMCL' || id === 'AMCR') return 'AM';
  return 'ST';
}

interface ParsedPositionFlags {
  isGk: boolean;
  isCb: boolean;
  isRb: boolean;
  isLb: boolean;
  isDm: boolean;
  isCm: boolean;
  isRw: boolean;
  isLw: boolean;
  isAm: boolean;
  isSt: boolean;
}

function parsePositionFlags(rawPosition: string): ParsedPositionFlags {
  const pos = (rawPosition || '').toUpperCase().trim();
  const flags: ParsedPositionFlags = {
    isGk: false,
    isCb: false,
    isRb: false,
    isLb: false,
    isDm: false,
    isCm: false,
    isRw: false,
    isLw: false,
    isAm: false,
    isSt: false,
  };
  if (!pos) return flags;

  if (/\bGK\b/.test(pos)) flags.isGk = true;

  // Handle standard FM27 notation like "D/WB (RL)", "AM (RLC)", "M/AM (C)", "ST (C)"
  const segments = pos.split(/[,;]+/);
  for (const seg of segments) {
    const trimmed = seg.trim();
    if (!trimmed) continue;
    const parenMatch = trimmed.match(/\(([^)]+)\)/);
    const sides = parenMatch ? parenMatch[1] : '';
    const hasC =
      sides.includes('C') || (!sides && /\b(DC|CB|DM|MC|CM|AMC|AM|ST|STC)\b/.test(trimmed));
    const hasR = sides.includes('R') || /\b(DR|RB|WBR|RWB|MR|RM|AMR|RW)\b/.test(trimmed);
    const hasL = sides.includes('L') || /\b(DL|LB|WBL|LWB|ML|LM|AML|LW)\b/.test(trimmed);

    const prefix = trimmed.replace(/\([^)]*\)/g, '').trim();
    const tokens = prefix.split(/[\s/]+/).filter(Boolean);

    for (const tok of tokens) {
      if (tok === 'GK') flags.isGk = true;
      else if (tok === 'D' || tok === 'DC' || tok === 'CB') {
        if (hasC || tok === 'DC' || tok === 'CB') flags.isCb = true;
        if (hasR) flags.isRb = true;
        if (hasL) flags.isLb = true;
      } else if (tok === 'DR' || tok === 'RB' || tok === 'WBR' || tok === 'RWB') {
        flags.isRb = true;
      } else if (tok === 'DL' || tok === 'LB' || tok === 'WBL' || tok === 'LWB') {
        flags.isLb = true;
      } else if (tok === 'WB') {
        if (hasR) flags.isRb = true;
        if (hasL) flags.isLb = true;
        if (!hasR && !hasL) {
          flags.isRb = true;
          flags.isLb = true;
        }
      } else if (tok === 'DM' || tok === 'DML' || tok === 'DMR') {
        flags.isDm = true;
      } else if (tok === 'M' || tok === 'MC' || tok === 'CM') {
        if (hasC || tok === 'MC' || tok === 'CM') flags.isCm = true;
        if (hasR) flags.isRw = true;
        if (hasL) flags.isLw = true;
      } else if (tok === 'MR' || tok === 'RM' || tok === 'AMR' || tok === 'RW') {
        flags.isRw = true;
      } else if (tok === 'ML' || tok === 'LM' || tok === 'AML' || tok === 'LW') {
        flags.isLw = true;
      } else if (tok === 'AM' || tok === 'AMC') {
        if (hasC || tok === 'AMC') flags.isAm = true;
        if (hasR) flags.isRw = true;
        if (hasL) flags.isLw = true;
        if (!hasC && !hasR && !hasL) flags.isAm = true;
      } else if (tok === 'ST' || tok === 'STC' || tok === 'CF' || tok === 'F') {
        flags.isSt = true;
      }
    }
  }

  return flags;
}

function computePositionFitScore(flags: ParsedPositionFlags, bucket: SlotBucket): number {
  if (bucket === 'GK') return flags.isGk ? 100 : -120;
  if (flags.isGk) return -120;

  switch (bucket) {
    case 'CB':
      if (flags.isCb) return 100;
      if (flags.isDm || flags.isRb || flags.isLb) return 58;
      return 15;
    case 'FB_R':
      if (flags.isRb) return 100;
      if (flags.isLb || flags.isCb || flags.isRw) return 60;
      return 18;
    case 'FB_L':
      if (flags.isLb) return 100;
      if (flags.isRb || flags.isCb || flags.isLw) return 60;
      return 18;
    case 'DM':
      if (flags.isDm) return 100;
      if (flags.isCm || flags.isCb) return 72;
      if (flags.isAm) return 42;
      return 18;
    case 'CM':
      if (flags.isCm) return 100;
      if (flags.isDm || flags.isAm) return 75;
      if (flags.isRw || flags.isLw) return 45;
      return 20;
    case 'W_R':
      if (flags.isRw) return 100;
      if (flags.isLw || flags.isAm || flags.isSt || flags.isRb) return 64;
      if (flags.isCm) return 42;
      return 18;
    case 'W_L':
      if (flags.isLw) return 100;
      if (flags.isRw || flags.isAm || flags.isSt || flags.isLb) return 64;
      if (flags.isCm) return 42;
      return 18;
    case 'AM':
      if (flags.isAm) return 100;
      if (flags.isCm || flags.isSt || flags.isRw || flags.isLw) return 72;
      if (flags.isDm) return 45;
      return 20;
    case 'ST':
      if (flags.isSt) return 100;
      if (flags.isAm || flags.isRw || flags.isLw) return 68;
      return 18;
  }
}

function computePerformanceScore(candidate: BestXiCandidateInput): number {
  const rating =
    typeof candidate.rating === 'number' &&
    Number.isFinite(candidate.rating) &&
    candidate.rating > 0
      ? candidate.rating
      : null;
  const minutes =
    typeof candidate.minutes === 'number' && Number.isFinite(candidate.minutes)
      ? Math.max(0, candidate.minutes)
      : 0;
  const goals =
    typeof candidate.goals === 'number' && Number.isFinite(candidate.goals)
      ? Math.max(0, candidate.goals)
      : 0;
  const assists =
    typeof candidate.assists === 'number' && Number.isFinite(candidate.assists)
      ? Math.max(0, candidate.assists)
      : 0;
  const ability =
    typeof candidate.ability === 'number' && Number.isFinite(candidate.ability)
      ? Math.max(0, Math.min(5, candidate.ability))
      : 0;

  // Rating dominates when available; minutes and G/A reward regulars; visible star ability breaks ties.
  const ratingScore = rating !== null ? (rating - 5.5) * 18 : 0;
  const minutesScore = Math.min(35, minutes / 65);
  const outputScore = Math.min(18, goals * 1.1 + assists * 0.8);
  const starScore = ability * 5.5;
  return ratingScore + minutesScore + outputScore + starScore;
}

/**
 * Deterministically selects an 11-player Best XI lineup from read-only player
 * or snapshot records. Returns null when fewer than 11 active players exist.
 */
export function selectBestXiLineup(
  candidates: ReadonlyArray<BestXiCandidateInput>,
  options: SelectBestXiOptions = {},
): BestXiLineup | null {
  const eligible = candidates
    .filter((c) => c && !c.onTrial && typeof c.uid === 'number' && Number.isFinite(c.uid))
    .map((c) => ({
      candidate: c,
      flags: parsePositionFlags(c.position),
      perfScore: computePerformanceScore(c),
    }));

  if (eligible.length < 11) return null;

  const formation = resolveBestXiFormation(options.tacticFormation);
  const coordList: ReadonlyArray<FormationSlotCoord> =
    FORMATION_SLOT_COORDS[formation] ?? FORMATION_SLOT_COORDS[DEFAULT_BEST_XI_FORMATION];

  const arrivalUids = options.arrivalUids ?? new Set<number>();

  // Assign constrained slots first (GK, then fewest natural fits) for deterministic optimal coverage.
  const slotDescriptors = coordList.map((coord, originalIndex) => {
    const bucket = classifySlotBucket(coord.slotId);
    const naturalCount = eligible.filter(
      (item) => computePositionFitScore(item.flags, bucket) >= 100,
    ).length;
    return {
      coord,
      originalIndex,
      bucket,
      priority: bucket === 'GK' ? -1 : naturalCount,
    };
  });

  const orderedSlots = [...slotDescriptors].sort(
    (a, b) => a.priority - b.priority || a.originalIndex - b.originalIndex,
  );

  const usedUids = new Set<number>();
  const assignedByIndex = new Map<number, BestXiSlotPlayer>();
  let totalScoreSum = 0;

  for (const slot of orderedSlots) {
    let bestItem: (typeof eligible)[number] | null = null;
    let bestTotal = -Infinity;

    for (const item of eligible) {
      if (usedUids.has(item.candidate.uid)) continue;
      const fit = computePositionFitScore(item.flags, slot.bucket);
      const total = fit + item.perfScore;
      if (
        total > bestTotal ||
        (total === bestTotal && bestItem !== null && item.candidate.uid < bestItem.candidate.uid)
      ) {
        bestTotal = total;
        bestItem = item;
      }
    }

    if (!bestItem) return null;
    totalScoreSum += bestTotal;
    const c = bestItem.candidate;
    usedUids.add(c.uid);
    const cleanRating =
      typeof c.rating === 'number' && Number.isFinite(c.rating) && c.rating > 0 ? c.rating : null;
    assignedByIndex.set(slot.originalIndex, {
      slotId: slot.coord.slotId,
      label: slot.coord.label,
      x: slot.coord.x,
      y: slot.coord.y,
      uid: c.uid,
      name: c.name,
      shortName: formatShortPitchName(c.name),
      position: c.position,
      rating: cleanRating,
      minutes: typeof c.minutes === 'number' && Number.isFinite(c.minutes) ? c.minutes : 0,
      goals: typeof c.goals === 'number' && Number.isFinite(c.goals) ? c.goals : 0,
      assists: typeof c.assists === 'number' && Number.isFinite(c.assists) ? c.assists : 0,
      isNewArrival: arrivalUids.has(c.uid),
    });
  }

  const slots = coordList
    .map((_, idx) => assignedByIndex.get(idx))
    .filter((s): s is BestXiSlotPlayer => Boolean(s));

  if (slots.length !== 11) return null;

  const newArrivalCount = slots.filter((s) => s.isNewArrival).length;
  return {
    formation,
    slots,
    hasNewArrivals: newArrivalCount > 0,
    newArrivalCount,
    totalScore: Math.round(totalScoreSum),
  };
}

/**
 * Evaluates all 7 formation presets in `FORMATION_SLOT_COORDS`, ranks them by
 * total lineup score descending (preferring the active tactic on exact ties,
 * then canonical preset order), and flags both the optimal and active tactic
 * formations. Returns null when fewer than 11 eligible players exist.
 */
export function compareBestXiFormations(
  candidates: ReadonlyArray<BestXiCandidateInput>,
  options: SelectBestXiOptions = {},
): BestXiFormationComparison | null {
  const presetFormations = Object.keys(FORMATION_SLOT_COORDS);
  const activeFormation = resolveBestXiFormation(options.tacticFormation);

  const rawEntries: Array<{
    formation: string;
    lineup: BestXiLineup;
    totalScore: number;
    isActiveTactic: boolean;
    presetIndex: number;
  }> = [];

  for (let i = 0; i < presetFormations.length; i += 1) {
    const formation = presetFormations[i];
    const lineup = selectBestXiLineup(candidates, {
      ...options,
      tacticFormation: formation,
    });
    if (!lineup) return null;
    rawEntries.push({
      formation,
      lineup,
      totalScore: lineup.totalScore ?? 0,
      isActiveTactic: formation === activeFormation,
      presetIndex: i,
    });
  }

  if (rawEntries.length === 0) return null;

  const activeEntry = rawEntries.find((entry) => entry.isActiveTactic) ?? rawEntries[0];
  const activeScore = activeEntry.totalScore;

  rawEntries.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (a.isActiveTactic !== b.isActiveTactic) return a.isActiveTactic ? -1 : 1;
    return a.presetIndex - b.presetIndex;
  });

  const rankings: BestXiFormationRank[] = rawEntries.map((entry, idx) => ({
    formation: entry.formation,
    lineup: entry.lineup,
    totalScore: entry.totalScore,
    deltaVsActive: entry.totalScore - activeScore,
    isOptimal: idx === 0,
    isActiveTactic: entry.isActiveTactic,
  }));

  const optimalEntry = rankings[0];
  return {
    activeFormation: activeEntry.formation,
    optimalFormation: optimalEntry.formation,
    rankings,
    activeLineup: activeEntry.lineup,
    optimalLineup: optimalEntry.lineup,
  };
}

/**
 * Renders a self-contained, escaped dark-theme inline SVG pitch for offline
 * HTML exports (zero external requests, zero raw CA/PA).
 */
export function renderBestXiPitchSvgString(
  lineup: BestXiLineup,
  options: RenderBestXiSvgOptions = {},
): string {
  const width = 360;
  const height = 420;
  const title = escapeBestXiHtml(options.title || 'Best XI');
  const formation = escapeBestXiHtml(lineup.formation);
  const showLegend = options.showLegend ?? lineup.hasNewArrivals;

  const nodes = lineup.slots
    .map((slot) => {
      const cx = Math.round((slot.x / 100) * (width - 48) + 24);
      const cy = Math.round((slot.y / 100) * (height - 56) + 22);
      const stroke = slot.isNewArrival ? '#f59e0b' : '#4edea3';
      const labelColor = slot.isNewArrival ? '#fcd34d' : '#6ee7b7';
      const safeLabel = escapeBestXiHtml(slot.label);
      const safeName = escapeBestXiHtml(slot.shortName);
      const ratingText = slot.rating !== null ? slot.rating.toFixed(2) : '';
      const pillWidth = Math.max(54, Math.min(92, slot.shortName.length * 6.2 + 12));

      return `<g><circle cx="${cx}" cy="${cy}" r="14" fill="#131b2e" stroke="${stroke}" stroke-width="2.2" /><text x="${cx}" y="${cy + 3.5}" text-anchor="middle" fill="${slot.isNewArrival ? '#fcd34d' : '#f8fafc'}" font-size="9.5" font-weight="700" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${safeLabel}</text><rect x="${cx - pillWidth / 2}" y="${cy + 17}" width="${pillWidth}" height="15" rx="4" fill="rgba(6,14,32,0.88)" /><text x="${cx}" y="${cy + 27.5}" text-anchor="middle" fill="#f8fafc" font-size="9.5" font-weight="600" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif">${safeName}</text>${
        ratingText
          ? `<text x="${cx}" y="${cy + 41}" text-anchor="middle" fill="${labelColor}" font-size="9.5" font-weight="700" font-family="ui-monospace,SFMono-Regular,Menlo,monospace">${ratingText}</text>`
          : ''
      }</g>`;
    })
    .join('');

  const legendHtml = showLegend
    ? `<div class="pitch-legend"><span class="pitch-legend-item"><span class="pitch-dot pitch-dot-ret"></span>Returning starter</span><span class="pitch-legend-item"><span class="pitch-dot pitch-dot-new"></span>New arrival (${lineup.newArrivalCount})</span></div>`
    : '';

  return `<div class="pitch-card"><div class="pitch-head"><div class="pitch-title-wrap"><span class="pitch-title">${title}</span><span class="badge badge-sky">${formation}</span></div>${legendHtml}</div><svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${title} (${formation})" class="pitch-svg" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="fm27-pitch-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0b2b22" /><stop offset="50%" stop-color="#0e3328" /><stop offset="100%" stop-color="#0b2b22" /></linearGradient></defs><rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="url(#fm27-pitch-bg)" stroke="#334155" stroke-width="1" /><rect x="14" y="14" width="${width - 28}" height="${height - 28}" rx="4" fill="none" stroke="rgba(218,226,253,0.18)" stroke-width="1.2" /><line x1="14" y1="${height / 2}" x2="${width - 14}" y2="${height / 2}" stroke="rgba(218,226,253,0.18)" stroke-width="1.2" /><circle cx="${width / 2}" cy="${height / 2}" r="42" fill="none" stroke="rgba(218,226,253,0.18)" stroke-width="1.2" /><rect x="${width / 2 - 76}" y="14" width="152" height="58" fill="none" stroke="rgba(218,226,253,0.18)" stroke-width="1.2" /><rect x="${width / 2 - 76}" y="${height - 72}" width="152" height="58" fill="none" stroke="rgba(218,226,253,0.18)" stroke-width="1.2" />${nodes}</svg></div>`;
}

export function formatBestXiMarkdownTable(
  lineup: BestXiLineup,
  options: { heading?: string; includeArrivalColumn?: boolean } = {},
): string[] {
  const heading = options.heading || `### Best XI (${lineup.formation})`;
  const includeArrival = options.includeArrivalColumn ?? lineup.hasNewArrivals;
  const lines: string[] = [heading, ''];

  if (includeArrival) {
    lines.push(
      '| Pos | Player | Rating | Mins | G/A | Arrival |',
      '| --- | --- | --- | --- | --- | --- |',
    );
    for (const s of lineup.slots) {
      const rating = s.rating !== null ? s.rating.toFixed(2) : '--';
      const ga = `${s.goals}G / ${s.assists}A`;
      const marker = s.isNewArrival ? 'New Arrival' : 'Returning';
      lines.push(`| ${s.label} | ${s.name} | ${rating} | ${s.minutes} | ${ga} | ${marker} |`);
    }
  } else {
    lines.push('| Pos | Player | Rating | Mins | G/A |', '| --- | --- | --- | --- | --- |');
    for (const s of lineup.slots) {
      const rating = s.rating !== null ? s.rating.toFixed(2) : '--';
      const ga = `${s.goals}G / ${s.assists}A`;
      lines.push(`| ${s.label} | ${s.name} | ${rating} | ${s.minutes} | ${ga} |`);
    }
  }

  lines.push('');
  return lines;
}
