import type { ChatTurnPayload } from '../services/chatStorage';
import { stripInlineCitations } from './analystCitations';

/**
 * Returns the ID of the most recent assistant turn in the conversation,
 * or null if the Analyst has not replied yet.
 */
export function findLatestAssistantTurnId(turns: readonly ChatTurnPayload[]): string | null {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (turns[i].role === 'assistant') {
      return turns[i].id;
    }
  }
  return null;
}

/**
 * Decides whether an assistant turn should render in collapsed summary form.
 *
 * - User turns are never collapsed.
 * - Explicit user expand/collapse overrides always win (`true` = expanded, `false` = collapsed).
 * - In compact (mobile) mode, only the latest assistant turn stays open by default;
 *   earlier assistant turns fold down so multi-turn threads stay scannable.
 * - On desktop (`isCompactMode = false`), all turns stay open unless manually collapsed.
 */
export function isAssistantTurnCollapsed(
  turn: ChatTurnPayload,
  latestAssistantTurnId: string | null,
  isCompactMode: boolean,
  manualExpandState: Readonly<Record<string, boolean>>,
): boolean {
  if (turn.role !== 'assistant') return false;
  const override = manualExpandState[turn.id];
  if (typeof override === 'boolean') {
    return !override;
  }
  if (!isCompactMode) return false;
  return latestAssistantTurnId !== null && turn.id !== latestAssistantTurnId;
}

/**
 * Follow-up prompt buttons only belong on the newest Analyst reply so older
 * turns do not repeat tall stacks of stale suggestion buttons.
 */
export function shouldShowTurnFollowUps(
  turn: ChatTurnPayload,
  latestAssistantTurnId: string | null,
): boolean {
  if (turn.role !== 'assistant') return false;
  if (!latestAssistantTurnId || turn.id !== latestAssistantTurnId) return false;
  return Boolean(turn.followUpQuestions && turn.followUpQuestions.length > 0);
}

/**
 * Strips inline citations and any existing leading numeric list prefix
 * (e.g. `1. `, `2) `) from an Immediate In-Game Action item so rendered `<ol>`
 * lists and copied numbered lists never double-number (`1. 1. ...`).
 */
export function normalizeImmediateClickText(clickItem: string): string {
  return stripInlineCitations(clickItem)
    .replace(/^\s*\d+[.)]\s+/, '')
    .trim();
}

/**
 * Produces a concise plain-text preview for a collapsed Analyst reply by
 * stripping markdown syntax and truncating cleanly at a word boundary.
 */
export function buildCollapsedTurnPreview(turn: ChatTurnPayload, maxChars = 140): string {
  const raw = stripInlineCitations(turn.analysisMarkdown).trim();
  if (!raw) {
    return turn.screenDetected
      ? `Previous Analyst reply · ${turn.screenDetected}`
      : 'Previous Analyst reply';
  }

  const cleaned = raw
    .replace(/^\s*`{3,}[^\n`]*$/gm, ' ')
    .replace(/^\s*\|?(?:\s*:?-{1,}:?\s*\|)+\s*:?-{1,}:?\s*\|?\s*$/gm, ' ')
    .replace(/^\s*(?:>\s*)+/gm, '')
    .replace(/^\s*[-*_]{3,}\s*$/gm, ' ')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/\|/g, ' ')
    .replace(/\*\*\*(.+?)\*\*\*/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(?<![\p{L}\p{N}*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\p{L}\p{N}*])/gu, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return turn.screenDetected
      ? `Previous Analyst reply · ${turn.screenDetected}`
      : 'Previous Analyst reply';
  }

  if (cleaned.length <= maxChars) return cleaned;
  const sliced = cleaned.slice(0, maxChars).trimEnd();
  const lastSpace = sliced.lastIndexOf(' ');
  const cutoff = lastSpace >= Math.floor(maxChars * 0.6) ? sliced.slice(0, lastSpace) : sliced;
  return `${cutoff.replace(/[,:;.\-–—]+$/, '')}…`;
}

/**
 * Decides whether the Hub should display the Pre-Flight "Re-import Required" warning.
 * Suppressed while a `.fm` save import/background stage (e.g. Stage 4/4 fixtures &
 * match results) is still running so incomplete in-flight data never triggers a false
 * extraction-failure alert.
 */
export function buildPreFlightFailureSignature(
  missingFields: readonly string[],
  saveDate: string,
  playerCount: number,
): string {
  return `${missingFields.join(',')}:${saveDate}:${playerCount}`;
}

export function shouldShowPreFlightWarningBanner(options: {
  validation: { valid: boolean } | null | undefined;
  isImportInProgress: boolean;
  dismissedSignature: string | null;
  currentSignature: string | null;
  hasHydratedFmSave?: boolean;
}): boolean {
  if (options.hasHydratedFmSave === false) return false;
  if (options.isImportInProgress) return false;
  if (!options.validation || options.validation.valid) return false;
  return options.dismissedSignature !== options.currentSignature;
}

/**
 * Decides whether AutoSyncWorkspace should schedule a live pre-flight analyst
 * validation pass. Skips hidden tabs and hidden mobile views so edits on other
 * workspaces do not synchronously rebuild the full AI analyst context off-screen.
 */
export function shouldRunPreFlightAnalystValidation(options: {
  hasLoadedSave: boolean;
  isActive: boolean;
  isDesktopViewport: boolean;
  isMobileHomeOpen: boolean;
  mobileHubView: 'chat' | 'league' | 'finances' | 'journey' | 'data';
}): boolean {
  if (!options.hasLoadedSave) return false;
  if (!options.isActive) return false;
  if (
    !options.isDesktopViewport &&
    (options.isMobileHomeOpen || options.mobileHubView !== 'chat')
  ) {
    return false;
  }
  return true;
}
