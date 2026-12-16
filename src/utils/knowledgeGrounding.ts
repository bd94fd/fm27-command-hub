/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selector for R123 / R224: Live FM27 Knowledge Hub Grounding.
 * Connects the verified FM27 Knowledge Base directly into the live AI Analyst
 * context using the manager's question, live save signals, and active save build
 * (zero raw CA/PA, strictly bounded to stay inside the prompt budget).
 */

import {
  FM27_KNOWLEDGE_BASE,
  searchFm27KnowledgeBase,
  type Fm27KnowledgeEntry,
  type VerificationTier,
} from '../data/fm27KnowledgeBase';
import {
  compareFm27Builds,
  isBuildAtOrAfter,
  parseFm27BuildSemver,
  type SaveCompatibilityLevel,
} from './fm27SaveCompatibility';

export const VERIFIED_GROUNDING_TIERS: readonly VerificationTier[] = [
  'developer-primary',
  'reproducible-test',
  'community-benchmark',
];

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
  activeBuild?: string | null;
  compatibilityLevel?: SaveCompatibilityLevel | null;
  allowedTiers?: readonly VerificationTier[];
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
    query: 'match engine attacking 27.2.1',
    label: 'FM27 Why',
    ariaLabel: 'Open FM27 Knowledge Base for Match Engine & Patch Notes',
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
  if (signals.hasPressingIssue) terms.push('pressing defending tracking winger 27.1');
  if (signals.hasMentoringBadInfluences) terms.push('mentoring personality dynamics');
  if (signals.hasContractOrWagePressure) terms.push('recruitment SCR contracts wages');
  if (signals.hasPromiseOrMoraleRisk) terms.push('morale promises squad dynamics');
  if (signals.hasSetPieceRoutines) terms.push('set pieces corners');
  if (signals.hasFixtureCongestion) terms.push('training fatigue congestion recovery concussion');
  return terms;
}

/**
 * Pure filter for knowledge grounding: enforces allowed verification tiers,
 * excludes non-active/deprecated entries on unknown builds, excludes entries
 * introduced after `activeBuild`, and excludes entries deprecated at or before
 * `activeBuild`.
 */
export function filterKnowledgeEntriesForGrounding(
  entries: readonly Fm27KnowledgeEntry[],
  options: {
    activeBuild?: string | null;
    allowedTiers?: readonly VerificationTier[];
  } = {},
): Fm27KnowledgeEntry[] {
  const allowed = new Set<VerificationTier>(options.allowedTiers ?? VERIFIED_GROUNDING_TIERS);
  const rawBuild = options.activeBuild ?? null;
  const hasKnownBuild = rawBuild !== null && parseFm27BuildSemver(rawBuild) !== null;

  return entries.filter((entry) => {
    if (!allowed.has(entry.verificationTier)) return false;

    if (!hasKnownBuild) {
      if (entry.status !== 'active' || entry.deprecatedInBuild) {
        return false;
      }
      return true;
    }

    if (!isBuildAtOrAfter(rawBuild, entry.introducedInBuild)) {
      return false;
    }

    if (entry.deprecatedInBuild) {
      if (isBuildAtOrAfter(rawBuild, entry.deprecatedInBuild)) {
        return false;
      }
    } else if (entry.status !== 'active') {
      return false;
    }

    return true;
  });
}

function isBuildNewerThanVerified(
  activeBuild: string | null | undefined,
  lastVerifiedBuild: string,
): boolean {
  const cmp = compareFm27Builds(activeBuild, lastVerifiedBuild);
  return cmp !== null && cmp > 0;
}

function formatEntryHeader(entry: Fm27KnowledgeEntry, activeBuild: string | null): string {
  const verifiedTag =
    activeBuild && isBuildNewerThanVerified(activeBuild, entry.lastVerifiedBuild)
      ? `verified ${entry.lastVerifiedBuild} · unconfirmed on ${activeBuild}`
      : `verified ${entry.lastVerifiedBuild}`;
  return `[${entry.category} · ${entry.verificationTier} · ${verifiedTag}] ${entry.title}`;
}

function formatEntryCompact(
  entry: Fm27KnowledgeEntry,
  maxFacts: number,
  activeBuild: string | null,
): string {
  const facts = entry.keyFacts
    .slice(0, maxFacts)
    .map((f) => `  - ${f}`)
    .join('\n');
  return `${formatEntryHeader(entry, activeBuild)}:\n${facts}`;
}

/**
 * Retrieves and formats the top verified FM27 Knowledge Base rules matching
 * the manager's question, live save signals, and active save build, strictly
 * capped at `maxChars`.
 */
export function buildLiveKnowledgeGroundingBlock({
  userQuery = '',
  signals,
  activeBuild = null,
  compatibilityLevel = null,
  allowedTiers = VERIFIED_GROUNDING_TIERS,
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

  const rawEntries = searchFm27KnowledgeBase(combinedQuery, FM27_KNOWLEDGE_BASE.length);
  const entries = filterKnowledgeEntriesForGrounding(rawEntries, {
    activeBuild,
    allowedTiers,
  }).slice(0, Math.max(1, maxEntries));

  if (entries.length === 0) return null;

  const buildTag = activeBuild ? ` · build ${activeBuild}` : '';
  const header = `=== VERIFIED FM27 KNOWLEDGE BASE (LIVE GROUNDING${buildTag}) ===`;
  const untestedNote =
    compatibilityLevel === 'untested'
      ? `Note: Active save build (${activeBuild || 'unknown'}) is untested; verified mechanics below are unconfirmed on newer builds.`
      : null;

  const prefix = untestedNote ? `${header}\n${untestedNote}` : header;
  const renderedEntries: string[] = [];
  let used = prefix.length;

  for (const entry of entries) {
    const fullText = formatEntryCompact(entry, 3, activeBuild);
    if (used + fullText.length + 2 <= maxChars) {
      renderedEntries.push(fullText);
      used += fullText.length + 2;
      continue;
    }
    const shortText = formatEntryCompact(entry, 1, activeBuild);
    if (used + shortText.length + 2 <= maxChars) {
      renderedEntries.push(shortText);
      used += shortText.length + 2;
    }
  }

  if (renderedEntries.length === 0) {
    const fallback = `${prefix}\n${formatEntryHeader(entries[0], activeBuild)}: ${entries[0].summary}`;
    return fallback.length <= maxChars ? fallback : fallback.slice(0, maxChars - 1) + '…';
  }

  return `${prefix}\n${renderedEntries.join('\n')}`;
}
