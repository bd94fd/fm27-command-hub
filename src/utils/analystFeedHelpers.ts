import type { ChatTurnPayload } from '../services/chatStorage';
import { extractAnalystMarkdownPlainText } from './analystMarkdown';
export {
  buildPreFlightFailureSignature,
  normalizeImmediateClickText,
  shouldRunPreFlightAnalystValidation,
  shouldShowPreFlightWarningBanner,
} from './analystPreflightHelpers';

/**
 * Returns the ID of the most recent assistant turn in the conversation,
 * or null if the Analyst has not replied yet.
 */
export function findLatestAssistantTurnId(turns: readonly ChatTurnPayload[]): string | null {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (turns[i].role === 'assistant') return turns[i].id;
  }
  return null;
}

export function isAssistantTurnCollapsed(
  turn: ChatTurnPayload,
  latestAssistantTurnId: string | null,
  isCompactMode: boolean,
  manualExpandState: Readonly<Record<string, boolean>>,
): boolean {
  if (turn.role !== 'assistant') return false;
  const override = manualExpandState[turn.id];
  return typeof override === 'boolean'
    ? !override
    : isCompactMode && latestAssistantTurnId !== null && turn.id !== latestAssistantTurnId;
}

export function shouldShowTurnFollowUps(
  turn: ChatTurnPayload,
  latestAssistantTurnId: string | null,
): boolean {
  return (
    turn.role === 'assistant' &&
    Boolean(
      latestAssistantTurnId && turn.id === latestAssistantTurnId && turn.followUpQuestions?.length,
    )
  );
}

export function buildCollapsedTurnPreview(turn: ChatTurnPayload, maxChars = 140): string {
  const cleaned = extractAnalystMarkdownPlainText(turn.analysisMarkdown);
  if (!cleaned) {
    return `Previous Analyst reply${turn.screenDetected ? ` · ${turn.screenDetected}` : ''}`;
  }
  if (cleaned.length <= maxChars) return cleaned;
  const sliced = cleaned.slice(0, maxChars).trimEnd();
  const lastSpace = sliced.lastIndexOf(' ');
  const cutoff = lastSpace >= Math.floor(maxChars * 0.6) ? sliced.slice(0, lastSpace) : sliced;
  return `${cutoff.replace(/[,:;.\-–—]+$/, '')}…`;
}
