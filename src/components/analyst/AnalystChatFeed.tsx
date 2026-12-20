import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { ChatTurnPayload } from '../../services/chatStorage';
import { PrimaryButton } from '../ui/PrimaryButton';
import { mergeAnalystCitations, stripInlineCitations } from '../../utils/analystCitations';
import {
  buildCollapsedTurnPreview,
  findLatestAssistantTurnId,
  isAssistantTurnCollapsed,
  normalizeImmediateClickText,
  shouldShowTurnFollowUps,
} from '../../utils/analystFeedHelpers';
import {
  groupAnalystMarkdownBlocks,
  parseAnalystInlineTokens,
  parseAnalystMarkdownBlocks,
  type AnalystBulletListItem,
  type AnalystMarkdownRenderGroup,
} from '../../utils/analystMarkdown';
import { checkFm27ResponseWarnings } from '../../utils/fm27AccuracyCheck';
import { ScrollableTableRegion } from '../ScrollableTableRegion';
import { StatusBanner } from '../StatusBanner';
import { SectionHeading } from '../ui/SectionHeading';

export function buildMarkdownTableLabel(headers: string[]): string {
  const cleaned = headers
    .map((header) =>
      parseAnalystInlineTokens(header)
        .map((token) => token.text)
        .join('')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
  if (cleaned.length === 0) {
    return 'Analyst response table';
  }
  const preview = cleaned.slice(0, 4).join(', ');
  return cleaned.length > 4 ? `${preview} (${cleaned.length} columns)` : preview;
}

function renderBulletList(items: AnalystBulletListItem[], nested = false): React.ReactNode {
  return (
    <ul
      className={
        nested
          ? 'mt-1 list-[circle] pl-5 space-y-1 marker:text-emerald-500'
          : 'list-disc pl-5 space-y-1 marker:text-emerald-500'
      }
    >
      {items.map((item, idx) => (
        <li key={idx}>
          <span>{renderInlineMarkdown(item.text)}</span>
          {item.children.length > 0 && renderBulletList(item.children, true)}
        </li>
      ))}
    </ul>
  );
}

function renderInlineMarkdown(text: string): React.ReactNode {
  return parseAnalystInlineTokens(text).map((token, idx) => {
    if (token.type === 'bold-italic') {
      return (
        <strong key={idx} className="font-semibold text-slate-950 dark:text-white">
          <em className="italic">{token.text}</em>
        </strong>
      );
    }
    if (token.type === 'bold') {
      return (
        <strong key={idx} className="font-semibold text-slate-950 dark:text-white">
          {token.text}
        </strong>
      );
    }
    if (token.type === 'italic') {
      return (
        <em key={idx} className="italic text-slate-700 dark:text-slate-300">
          {token.text}
        </em>
      );
    }
    if (token.type === 'code') {
      return (
        <code
          key={idx}
          className="rounded-md bg-slate-200/80 dark:bg-slate-800 px-1 py-0.5 font-mono type-meta text-emerald-700 dark:text-emerald-300"
        >
          {token.text}
        </code>
      );
    }
    return <span key={idx}>{token.text}</span>;
  });
}

const EMPTY_STRING_LIST: string[] = [];
const EMPTY_MARKDOWN_BLOCKS: AnalystMarkdownRenderGroup[] = [];

interface UserChatTurnProps {
  turn: ChatTurnPayload;
  displayManagerLabel: string;
  isCopied: boolean;
  onCopyTurn: (turn: ChatTurnPayload) => void;
}

const UserChatTurn = React.memo(function UserChatTurn({
  turn,
  displayManagerLabel,
  isCopied,
  onCopyTurn,
}: UserChatTurnProps) {
  return (
    <div className="ml-auto max-w-2xl p-2.5 sm:p-3.5 rounded-xl bg-emerald-950/50 border border-emerald-500/30 text-slate-100">
      <div className="flex items-center justify-between gap-2 type-meta font-mono text-emerald-400 mb-1">
        <span>{displayManagerLabel}</span>
        <div className="flex items-center gap-2 min-w-0">
          {turn.imageNames && turn.imageNames.length > 0 && (
            <span className="truncate">{turn.imageNames.join(', ')}</span>
          )}
          {turn.userText && (
            <button
              type="button"
              aria-label={isCopied ? 'Copied message' : 'Copy message'}
              onClick={() => onCopyTurn(turn)}
              title="Copy message"
              className="inline-flex items-center gap-1 min-h-[36px] desktop-shell:min-h-[24px] px-2 rounded-md bg-emerald-900/60 hover:bg-emerald-800/70 text-emerald-200 transition cursor-pointer shrink-0"
            >
              {isCopied ? (
                <>
                  <Check className="w-3 h-3" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" aria-hidden="true" />
                  Copy
                </>
              )}
            </button>
          )}
        </div>
      </div>
      <p className="text-xs leading-relaxed whitespace-pre-wrap">{turn.userText}</p>
    </div>
  );
});

interface AssistantChatTurnProps {
  turn: ChatTurnPayload;
  collapsed: boolean;
  isCopied: boolean;
  showFollowUps: boolean;
  showCollapseButton: boolean;
  citationsExpanded: boolean;
  followUpsDisabled: boolean;
  expectedCurrencySymbol?: string | null;
  onExpand: (turnId: string) => void;
  onCollapse: (turnId: string) => void;
  onToggleCitations: (turnId: string) => void;
  onCopyTurn: (turn: ChatTurnPayload) => void;
  onAsk: (prompt: string) => void;
}

const AssistantChatTurn = React.memo(function AssistantChatTurn({
  turn,
  collapsed,
  isCopied,
  showFollowUps,
  showCollapseButton,
  citationsExpanded,
  followUpsDisabled,
  expectedCurrencySymbol,
  onExpand,
  onCollapse,
  onToggleCitations,
  onCopyTurn,
  onAsk,
}: AssistantChatTurnProps) {
  const collapsedPreview = useMemo(
    () => (collapsed ? buildCollapsedTurnPreview(turn) : ''),
    [collapsed, turn],
  );

  const turnCitations = useMemo(
    () =>
      collapsed
        ? EMPTY_STRING_LIST
        : mergeAnalystCitations(
            turn.sourceCitations,
            turn.analysisMarkdown,
            turn.immediateClicks,
            turn.followUpQuestions,
          ),
    [
      collapsed,
      turn.sourceCitations,
      turn.analysisMarkdown,
      turn.immediateClicks,
      turn.followUpQuestions,
    ],
  );

  const cleanedImmediateClicks = useMemo(
    () =>
      collapsed
        ? EMPTY_STRING_LIST
        : (turn.immediateClicks ?? [])
            .map((clickItem) => normalizeImmediateClickText(clickItem))
            .filter(Boolean),
    [collapsed, turn.immediateClicks],
  );

  const cleanedFollowUpQuestions = useMemo(
    () =>
      collapsed
        ? EMPTY_STRING_LIST
        : (turn.followUpQuestions ?? [])
            .map((question) => stripInlineCitations(question).trim())
            .filter(Boolean),
    [collapsed, turn.followUpQuestions],
  );

  const warnings = useMemo(() => {
    if (collapsed) return EMPTY_STRING_LIST;
    if (turn.accuracyWarnings && turn.accuracyWarnings.length > 0) {
      return turn.accuracyWarnings;
    }
    const fallbackText = [
      turn.analysisMarkdown,
      ...(turn.immediateClicks ?? []),
      ...(turn.followUpQuestions ?? []),
    ]
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .join('\n');
    return fallbackText
      ? checkFm27ResponseWarnings(fallbackText, { expectedCurrencySymbol }).warnings
      : EMPTY_STRING_LIST;
  }, [
    collapsed,
    expectedCurrencySymbol,
    turn.accuracyWarnings,
    turn.analysisMarkdown,
    turn.immediateClicks,
    turn.followUpQuestions,
  ]);

  const markdownBlocks = useMemo(
    () =>
      collapsed
        ? EMPTY_MARKDOWN_BLOCKS
        : groupAnalystMarkdownBlocks(parseAnalystMarkdownBlocks(turn.analysisMarkdown)),
    [collapsed, turn.analysisMarkdown],
  );

  const renderedMarkdown = useMemo(
    () =>
      markdownBlocks.map((block, blockIdx) => {
        if (block.type === 'spacer') {
          return <div key={blockIdx} className="h-1" />;
        }
        if (block.type === 'divider') {
          return (
            <hr key={blockIdx} className="my-2 border-t border-slate-200 dark:border-slate-800" />
          );
        }
        if (block.type === 'h2') {
          return (
            <SectionHeading
              key={blockIdx}
              level={2}
              scale="section"
              className="text-emerald-700 dark:text-emerald-300 pt-1"
            >
              {renderInlineMarkdown(block.text)}
            </SectionHeading>
          );
        }
        if (block.type === 'h3') {
          return (
            <SectionHeading
              key={blockIdx}
              level={3}
              scale="card"
              className="text-emerald-700 dark:text-emerald-400 pt-1.5"
            >
              {renderInlineMarkdown(block.text)}
            </SectionHeading>
          );
        }
        if (block.type === 'h4') {
          return (
            <SectionHeading
              key={blockIdx}
              level={4}
              scale="eyebrow"
              className="text-slate-900 dark:text-slate-100 pt-1.5"
            >
              {renderInlineMarkdown(block.text)}
            </SectionHeading>
          );
        }
        if (block.type === 'blockquote') {
          return (
            <blockquote
              key={blockIdx}
              className="my-1 border-l-2 border-emerald-500/70 bg-emerald-500/5 dark:bg-emerald-500/10 rounded-r-lg px-3 py-1.5 text-slate-700 dark:text-slate-300"
            >
              {renderInlineMarkdown(block.text)}
            </blockquote>
          );
        }
        if (block.type === 'code-block') {
          return (
            <pre
              key={blockIdx}
              className="my-1.5 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200"
            >
              <code className="whitespace-pre">{block.code}</code>
            </pre>
          );
        }
        if (block.type === 'table') {
          const tableLabel = buildMarkdownTableLabel(block.headers);
          return (
            <ScrollableTableRegion
              key={blockIdx}
              label={tableLabel}
              className="my-1.5 rounded-lg border border-slate-200 dark:border-slate-800"
            >
              <table className="w-full border-collapse text-left text-xs">
                <caption className="sr-only">{tableLabel}</caption>
                <thead className="bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    {block.headers.map((header, colIdx) => (
                      <th
                        key={colIdx}
                        scope="col"
                        className="px-2 py-1.5 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap"
                      >
                        {renderInlineMarkdown(header)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-950">
                  {block.rows.map((row, rowIdx) => (
                    <tr key={rowIdx}>
                      {row.map((cell, cellIdx) => (
                        <td
                          key={cellIdx}
                          className="px-2 py-1.5 text-slate-700 dark:text-slate-300 align-top"
                        >
                          {renderInlineMarkdown(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollableTableRegion>
          );
        }
        if (block.type === 'bullet-list') {
          return <React.Fragment key={blockIdx}>{renderBulletList(block.items)}</React.Fragment>;
        }
        if (block.type === 'numbered-list') {
          return (
            <ol
              key={blockIdx}
              start={block.start > 1 ? block.start : undefined}
              className="list-decimal pl-5 space-y-1 marker:text-emerald-600 dark:marker:text-emerald-400 marker:font-mono marker:font-semibold"
            >
              {block.items.map((item, itemIdx) => {
                const parsedValue = Number.parseInt(item.index, 10);
                return (
                  <li
                    key={itemIdx}
                    value={
                      Number.isFinite(parsedValue) && parsedValue > 0 ? parsedValue : undefined
                    }
                  >
                    {renderInlineMarkdown(item.text)}
                  </li>
                );
              })}
            </ol>
          );
        }
        return <p key={blockIdx}>{renderInlineMarkdown(block.text)}</p>;
      }),
    [markdownBlocks],
  );

  if (collapsed) {
    return (
      <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400 truncate">
            Tactical Analyst{turn.screenDetected ? ` · ${turn.screenDetected}` : ''}
          </span>
          <button
            type="button"
            aria-expanded={false}
            onClick={() => onExpand(turn.id)}
            className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg type-meta font-semibold bg-slate-200/80 dark:bg-slate-800 hover:bg-emerald-500/20 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition cursor-pointer shrink-0"
          >
            <span>Expand</span>
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-snug line-clamp-2">
          {collapsedPreview}
        </p>
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5 sm:space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <span className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400">
          Tactical Analyst{turn.screenDetected ? ` · ${turn.screenDetected}` : ''}
        </span>
        <div className="flex items-center gap-1.5 sm:gap-2">
          {turn.inGameDate && turn.inGameDate !== '--' && (
            <span className="hidden sm:inline type-meta font-mono text-slate-500">
              {turn.inGameDate}
            </span>
          )}
          {showCollapseButton && (
            <button
              type="button"
              aria-expanded={true}
              onClick={() => onCollapse(turn.id)}
              title="Collapse this reply"
              className="inline-flex items-center gap-1 min-h-[36px] desktop-shell:min-h-[24px] px-2 rounded-md type-meta font-medium bg-slate-200/80 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition cursor-pointer"
            >
              <ChevronUp className="w-3 h-3" />
              <span>Collapse</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onCopyTurn(turn)}
            title="Copy this Analyst reply"
            className="inline-flex items-center gap-1 min-h-[36px] desktop-shell:min-h-[24px] px-2 rounded-md type-meta font-medium bg-slate-200/80 dark:bg-slate-800 hover:bg-emerald-500/20 text-slate-700 dark:text-slate-200 hover:text-emerald-300 border border-slate-300 dark:border-slate-700 transition cursor-pointer"
          >
            {isCopied ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" aria-hidden="true" />
                Copy
              </>
            )}
          </button>
        </div>
      </div>

      {turn.playerUpdatesApplied && turn.playerUpdatesApplied.length > 0 && (
        <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 type-meta text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0 break-words">
            Updated Squad:{' '}
            <strong>
              {turn.playerUpdatesApplied.slice(0, 8).join(', ')}
              {turn.playerUpdatesApplied.length > 8
                ? ` (+${turn.playerUpdatesApplied.length - 8} more)`
                : ''}
            </strong>
          </span>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 type-meta text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0 break-words">Notice: {warnings.join(' · ')}</span>
        </div>
      )}

      <div className="space-y-1.5 text-xs text-slate-800 dark:text-slate-200 leading-relaxed min-w-0 break-words">
        {renderedMarkdown}
      </div>

      {cleanedImmediateClicks.length > 0 && (
        <div className="p-2.5 sm:p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400 mb-1.5 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Immediate In-Game Actions
          </div>
          <ol className="list-decimal pl-4 space-y-1 text-xs text-slate-700 dark:text-slate-300">
            {cleanedImmediateClicks.map((clickItem, idx) => (
              <li key={idx}>{renderInlineMarkdown(clickItem)}</li>
            ))}
          </ol>
        </div>
      )}

      {turnCitations.length > 0 && (
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
          <button
            type="button"
            aria-expanded={citationsExpanded}
            onClick={() => onToggleCitations(turn.id)}
            className="md:hidden inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 type-meta font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            <span>
              Grounded in {turnCitations.length} {turnCitations.length === 1 ? 'source' : 'sources'}
            </span>
            {citationsExpanded ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>

          <div className="hidden md:flex type-label font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 items-center gap-1">
            <BookOpen className="h-3 w-3 shrink-0" />
            Grounded in
          </div>

          <div className={`${citationsExpanded ? 'flex' : 'hidden md:flex'} flex-wrap gap-1`}>
            {turnCitations.map((citation) => (
              <span
                key={citation}
                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 type-meta text-slate-600 dark:text-slate-300"
              >
                {citation}
              </span>
            ))}
          </div>
        </div>
      )}

      {showFollowUps && cleanedFollowUpQuestions.length > 0 && (
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5">
          {cleanedFollowUpQuestions.map((q, qIdx) => (
            <button
              key={qIdx}
              type="button"
              disabled={followUpsDisabled}
              onClick={() => onAsk(q)}
              className="min-h-[44px] desktop-shell:min-h-0 px-3 py-2 sm:px-2.5 sm:py-1.5 type-meta font-medium text-left text-emerald-800 dark:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 rounded-lg transition cursor-pointer disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

export interface AnalystChatFeedProps {
  turns: ChatTurnPayload[];
  isSending: boolean;
  copiedId: string | null;
  displayManagerLabel: string;
  expectedCurrencySymbol?: string | null;
  feedEndRef: React.RefObject<HTMLDivElement | null>;
  onCopyTurn: (turn: ChatTurnPayload) => void;
  onAsk: (prompt: string) => void;
  onCancel: () => void;
}

/** The scrollable Analyst conversation, from the first question to the stop button. */
const AnalystChatFeedInner: React.FC<AnalystChatFeedProps> = ({
  turns,
  isSending,
  copiedId,
  displayManagerLabel,
  expectedCurrencySymbol,
  feedEndRef,
  onCopyTurn,
  onAsk,
  onCancel,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  );
  const [manualExpandState, setManualExpandState] = useState<Record<string, boolean>>({});
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (event: MediaQueryListEvent) => setIsMobileViewport(event.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const latestAssistantTurnId = useMemo(() => findLatestAssistantTurnId(turns), [turns]);

  const assistantTurnCount = useMemo(
    () => turns.filter((t) => t.role === 'assistant').length,
    [turns],
  );

  const handleExpandTurn = useCallback((turnId: string) => {
    setManualExpandState((prev) => ({ ...prev, [turnId]: true }));
  }, []);

  const handleCollapseTurn = useCallback((turnId: string) => {
    setManualExpandState((prev) => ({ ...prev, [turnId]: false }));
  }, []);

  const handleToggleCitations = useCallback((turnId: string) => {
    setExpandedCitations((prev) => ({ ...prev, [turnId]: !prev[turnId] }));
  }, []);

  const handleFeedScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowJumpToLatest(distanceFromBottom > 120);
  }, []);

  const handleJumpToLatest = useCallback(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    setShowJumpToLatest(false);
  }, [feedEndRef]);

  if (turns.length === 0 && !isSending) return null;

  return (
    <div className="relative">
      <div
        ref={scrollContainerRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-atomic="false"
        aria-label="Tactical Analyst conversation"
        onScroll={handleFeedScroll}
        className="space-y-2.5 sm:space-y-3 max-h-[62dvh] md:max-h-[55dvh] overflow-y-auto pr-1"
      >
        {turns.map((turn) => {
          if (turn.role === 'user') {
            return (
              <UserChatTurn
                key={turn.id}
                turn={turn}
                displayManagerLabel={displayManagerLabel}
                isCopied={copiedId === turn.id}
                onCopyTurn={onCopyTurn}
              />
            );
          }

          const collapsed = isAssistantTurnCollapsed(
            turn,
            latestAssistantTurnId,
            isMobileViewport,
            manualExpandState,
          );
          const showFollowUps = shouldShowTurnFollowUps(turn, latestAssistantTurnId);

          return (
            <AssistantChatTurn
              key={turn.id}
              turn={turn}
              collapsed={collapsed}
              isCopied={copiedId === turn.id}
              showFollowUps={showFollowUps}
              showCollapseButton={assistantTurnCount > 1}
              citationsExpanded={Boolean(expandedCitations[turn.id])}
              followUpsDisabled={showFollowUps ? isSending : false}
              expectedCurrencySymbol={expectedCurrencySymbol}
              onExpand={handleExpandTurn}
              onCollapse={handleCollapseTurn}
              onToggleCitations={handleToggleCitations}
              onCopyTurn={onCopyTurn}
              onAsk={onAsk}
            />
          );
        })}

        <StatusBanner
          severity="status"
          persistent
          className="p-3 sm:p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2.5 text-xs text-slate-600 dark:text-slate-300"
          bodyClassName="flex items-center gap-2.5 min-w-0 flex-1"
          icon={
            <Sparkles className="w-4 h-4 text-emerald-500 animate-spin motion-reduce:animate-none shrink-0" />
          }
          message={
            isSending ? (
              <span className="min-w-0 break-words">
                Analysing your club &amp; preparing tactical advice...
              </span>
            ) : null
          }
          actions={
            <button
              type="button"
              onClick={() => onCancel()}
              className="min-h-[44px] desktop-shell:min-h-[32px] px-3 sm:px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-200/80 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 transition cursor-pointer shrink-0"
            >
              Cancel
            </button>
          }
        />
        <div ref={feedEndRef} />
      </div>

      {showJumpToLatest && turns.length > 2 && (
        <div className="mt-1.5 flex justify-center">
          <PrimaryButton
            size="sm"
            shape="pill"
            onClick={handleJumpToLatest}
            className="shadow-md border border-emerald-500/40"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            <span>Jump to latest</span>
          </PrimaryButton>
        </div>
      )}
    </div>
  );
};

export const AnalystChatFeed = React.memo(AnalystChatFeedInner);
