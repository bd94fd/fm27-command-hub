/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Transfer Window countdown formatter for FM27 Command Hub (R71).
 * Used by both RecruitmentHeader (Transfers tab) and the AI Analyst context
 * so both surfaces always report the exact same window status and dates.
 */

import type { TransferWindowInfo } from '../types/fmSave';

const MS_PER_DAY = 86_400_000;

function parseIsoDayMs(value?: string | null): number | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(ms) ? ms : null;
}

function formatShortDayMonth(ms: number): string {
  const d = new Date(ms);
  const day = d.getUTCDate();
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return `${day} ${months[d.getUTCMonth()]}`;
}

/**
 * Formats the club's decoded transfer window status with a live day countdown
 * relative to the save's in-game date (`referenceDateIso`).
 */
export function formatTransferWindowCountdown(
  transferWindows: TransferWindowInfo | null | undefined,
  referenceDateIso?: string | null,
): string {
  if (!transferWindows || typeof transferWindows.isOpen !== 'boolean') {
    return 'Window: --';
  }

  const refMs = parseIsoDayMs(referenceDateIso);
  const windows = Array.isArray(transferWindows.windows) ? transferWindows.windows : [];

  if (transferWindows.isOpen) {
    const activeWin = windows.find((w) => w.isOpen && parseIsoDayMs(w.endDate) !== null);
    const endMs = parseIsoDayMs(activeWin?.endDate ?? transferWindows.endDate);
    if (endMs !== null && refMs !== null) {
      const daysLeft = Math.max(0, Math.round((endMs - refMs) / MS_PER_DAY));
      if (daysLeft === 0) return `Window: OPEN · closes today (${formatShortDayMonth(endMs)})`;
      return `Window: OPEN · closes in ${daysLeft}d (${formatShortDayMonth(endMs)})`;
    }
    if (endMs !== null) {
      return `Window: OPEN · closes ${formatShortDayMonth(endMs)}`;
    }
    return 'Window: OPEN';
  }

  // Closed: find the earliest upcoming startDate after referenceDateIso
  const candidateStarts: number[] = [];
  for (const w of windows) {
    const startMs = parseIsoDayMs(w.startDate);
    if (startMs !== null && (refMs === null || startMs >= refMs)) {
      candidateStarts.push(startMs);
    }
  }
  const topStart = parseIsoDayMs(transferWindows.startDate);
  if (topStart !== null && (refMs === null || topStart >= refMs)) {
    candidateStarts.push(topStart);
  }
  candidateStarts.sort((a, b) => a - b);
  const nextStartMs = candidateStarts[0] ?? null;

  if (nextStartMs !== null && refMs !== null) {
    const daysUntil = Math.max(0, Math.round((nextStartMs - refMs) / MS_PER_DAY));
    if (daysUntil === 0)
      return `Window: Closed · opens today (${formatShortDayMonth(nextStartMs)})`;
    return `Window: Closed · opens in ${daysUntil}d (${formatShortDayMonth(nextStartMs)})`;
  }
  if (nextStartMs !== null) {
    return `Window: Closed · opens ${formatShortDayMonth(nextStartMs)}`;
  }
  return 'Window: Closed';
}
