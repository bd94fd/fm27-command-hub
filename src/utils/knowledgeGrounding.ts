/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selector for R123: Live FM27 Knowledge Hub Grounding.
 * Connects the verified FM27 Patch 27.1.0 Knowledge Base directly into the
 * live AI Analyst context using both the manager's question and live save
 * signals (zero raw CA/PA, strictly bounded to stay inside the prompt budget).
 */

import {
  searchFm27KnowledgeBase,
  type Fm27KnowledgeEntry,
} from '../data/fm27KnowledgeBase';

export interface LiveKnowledgeSignals {
  hasTacticalMismatch?: boolean;
  hasPressingIssue?: boolean;
  hasMentoringBadInfluences?: boolean;
  hasContractOrWagePressure?: boolean;
  hasPromiseOrMoraleRisk?: boolean;
  hasSetPieceRoutines?: boolean;
  hasFixtureCongestion?: boolean;
}

export interface LiveKnowledgeGroundingInput {
  userQuery?: string;
  signals?: LiveKnowledgeSignals;
  maxEntries?: number;
  maxChars?: number;
}

export const FM27_SECTION_KNOWLEDGE_TOPICS = {
  tactics: {
    query: 'dual-phase pressing',
    label: 'FM27 Why',
    ariaLabel: 'Open FM27 Knowledge Base for Dual-Phase Tactics & Pressing',
  },
  mentoring: {
    query: 'mentoring personality',
    label: 'FM27 Why',
    ariaLabel: 'Open FM27 Knowledge Base for Mentoring & Squad Dynamics',
  },
  transfers: {
    query: 'recruitment SCR contracts',
    label: 'FM27 Why',
    ariaLabel: 'Open FM27 Knowledge Base for Recruitment, SCR & Contracts',
  },
  matches: {
    query: 'match engine attacking',
    label: 'FM27 Why',
    ariaLabel: 'Open FM27 Knowledge Base for Match Engine & Patch 27.1.0',
  },
  setpieces: {
    query: 'set pieces corners',
    label: 'FM27 Why',
    ariaLabel: 'Open FM27 Knowledge Base for Set Pieces',
  },
} as const;

function buildSignalQueryTerms(signals?: LiveKnowledgeSignals): string[] {
  if (!signals) return [];
  const terms: string[] = [];
  if (signals.hasTacticalMismatch) terms.push('dual-phase IP OOP tactical effectiveness');
  if (signals.hasPressingIssue) terms.push('pressing defending tracking winger 27.1.0');
  if (signals.hasMentoringBadInfluences) terms.push('mentoring personality dynamics');
  if (signals.hasContractOrWagePressure) terms.push('recruitment SCR contracts wages');
  if (signals.hasPromiseOrMoraleRisk) terms.push('morale promises squad dynamics');
  if (signals.hasSetPieceRoutines) terms.push('set pieces corners');
  if (signals.hasFixtureCongestion) terms.push('training fatigue substitution windows');
  return terms;
}

function formatEntryCompact(entry: Fm27KnowledgeEntry, maxFacts: number): string {
  const facts = entry.keyFacts
    .slice(0, maxFacts)
    .map((f) => `  - ${f}`)
    .join('\n');
  return `[${entry.category} · ${entry.patchVerified}] ${entry.title}:\n${facts}`;
}

/**
 * Retrieves and formats the top verified FM27 Knowledge Base rules matching
 * the manager's question and live save signals, strictly capped at `maxChars`.
 */
export function buildLiveKnowledgeGroundingBlock({
  userQuery = '',
  signals,
  maxEntries = 2,
  maxChars = 1100,
}: LiveKnowledgeGroundingInput): string | null {
  const cleanedQuery = userQuery.trim();
  const signalTerms = buildSignalQueryTerms(signals);
  const combinedQuery = [cleanedQuery, ...signalTerms].filter(Boolean).join(' ').trim();

  // Only emit when we have a concrete user question or at least one live save signal
  if (!combinedQuery) {
    return null;
  }

  const entries = searchFm27KnowledgeBase(combinedQuery, Math.max(1, maxEntries));
  if (entries.length === 0) return null;

  const header = '=== VERIFIED FM27 KNOWLEDGE BASE (LIVE GROUNDING) ===';
  const renderedEntries: string[] = [];
  let used = header.length;

  for (const entry of entries) {
    const fullText = formatEntryCompact(entry, 3);
    if (used + fullText.length + 2 <= maxChars) {
      renderedEntries.push(fullText);
      used += fullText.length + 2;
      continue;
    }
    const shortText = formatEntryCompact(entry, 1);
    if (used + shortText.length + 2 <= maxChars) {
      renderedEntries.push(shortText);
      used += shortText.length + 2;
    }
  }

  if (renderedEntries.length === 0) {
    const fallback = `${header}\n[${entries[0].category}] ${entries[0].title}: ${entries[0].summary}`;
    return fallback.length <= maxChars ? fallback : fallback.slice(0, maxChars - 1) + '…';
  }

  return `${header}\n${renderedEntries.join('\n')}`;
}
