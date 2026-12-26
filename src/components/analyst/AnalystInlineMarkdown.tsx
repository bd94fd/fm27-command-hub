import React from 'react';
import { stripInlineCitations } from '../../utils/analystCitations';
import { parseAnalystInlineTokens } from '../../utils/analystMarkdown';

export interface AnalystInlineMarkdownProps {
  text?: string | null;
  stripCitations?: boolean;
  inheritTone?: boolean;
  className?: string;
}

export function renderAnalystInlineMarkdown(
  text?: string | null,
  options?: { stripCitations?: boolean; inheritTone?: boolean },
): React.ReactNode {
  const source = options?.stripCitations === false ? (text ?? '') : stripInlineCitations(text);
  if (!source) return null;
  const inheritTone = options?.inheritTone === true;
  const strongClass = inheritTone
    ? 'font-semibold'
    : 'font-semibold text-slate-950 dark:text-white';
  const italicClass = inheritTone ? 'italic' : 'italic text-slate-700 dark:text-slate-300';

  return parseAnalystInlineTokens(source).map((token, idx) => {
    if (token.type === 'bold-italic') {
      return (
        <strong key={idx} className={strongClass}>
          <em className="italic">{token.text}</em>
        </strong>
      );
    }
    if (token.type === 'bold') {
      return (
        <strong key={idx} className={strongClass}>
          {token.text}
        </strong>
      );
    }
    if (token.type === 'italic') {
      return (
        <em key={idx} className={italicClass}>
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
    if (token.type === 'strikethrough') {
      return (
        <del key={idx} className="line-through opacity-75">
          {token.text}
        </del>
      );
    }
    if (token.type === 'link') {
      return (
        <a
          key={idx}
          href={token.href}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-emerald-500/60 underline-offset-2 text-emerald-700 dark:text-emerald-300 hover:text-emerald-600 dark:hover:text-emerald-200 transition"
        >
          {token.text}
        </a>
      );
    }
    return <span key={idx}>{token.text}</span>;
  });
}

export function AnalystInlineMarkdown({
  text,
  stripCitations = true,
  inheritTone = false,
  className,
}: AnalystInlineMarkdownProps) {
  const rendered = renderAnalystInlineMarkdown(text, { stripCitations, inheritTone });
  if (className) {
    return <span className={className}>{rendered}</span>;
  }
  return <>{rendered}</>;
}
