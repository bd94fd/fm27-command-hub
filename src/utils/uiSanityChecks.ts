/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure UI text & cross-tab data coherence checks for FM27 Command Hub (R67).
 * Used by both unit tests and the real-save browser gate (`npm run sanity:check`).
 */

import { assertNoRawCaPa, assertNoRetiredFm24Roles } from './analystEvalAssertions';

export interface SanityIssue {
  screen: string;
  rule: 'raw-ca-pa' | 'retired-fm24-role' | 'broken-token' | 'empty-screen' | 'cross-tab-coherence';
  message: string;
}

export interface ScreenTextSnapshot {
  screen: string;
  text: string;
  headingCount?: number;
}

const BROKEN_TOKEN_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: 'NaN', re: /\bNaN\b/ },
  { label: 'undefined', re: /\bundefined\b/ },
  { label: '[object Object]', re: /\[object Object\]/ },
  { label: 'Invalid Date', re: /\bInvalid Date\b/i },
  { label: 'Infinity', re: /\b(?:Infinity|-Infinity)\b/ },
  { label: 'Lorem ipsum', re: /\blorem ipsum\b/i },
];

/** Rejects developer/runtime placeholder tokens in rendered UI text. */
export function assertNoBrokenTokens(text: string): { pass: boolean; reason: string } {
  for (const { label, re } of BROKEN_TOKEN_PATTERNS) {
    if (re.test(text)) {
      return {
        pass: false,
        reason: `Rendered broken/developer token "${label}".`,
      };
    }
  }
  return { pass: true, reason: 'No broken or placeholder tokens found.' };
}

/** Audits a single rendered screen or detail sheet for text and data sanity. */
export function auditScreenText(screen: string, text: string): SanityIssue[] {
  const issues: SanityIssue[] = [];
  const trimmed = text.trim();

  if (trimmed.length < 40) {
    issues.push({
      screen,
      rule: 'empty-screen',
      message: `Screen "${screen}" rendered too little text (${trimmed.length} chars).`,
    });
    return issues;
  }

  const broken = assertNoBrokenTokens(trimmed);
  if (!broken.pass) {
    issues.push({ screen, rule: 'broken-token', message: broken.reason });
  }

  const caPa = assertNoRawCaPa(trimmed);
  if (!caPa.pass) {
    issues.push({ screen, rule: 'raw-ca-pa', message: caPa.reason });
  }

  const fm24 = assertNoRetiredFm24Roles(trimmed);
  if (!fm24.pass) {
    issues.push({ screen, rule: 'retired-fm24-role', message: fm24.reason });
  }

  return issues;
}

/**
 * Audits a full set of rendered tabs/sheets from a loaded save, checking both
 * per-screen sanity and cross-tab coherence (e.g., club name present on core tabs).
 */
export function auditLoadedSaveScreens(
  snapshots: readonly ScreenTextSnapshot[],
  expectedClubName?: string,
): SanityIssue[] {
  const issues: SanityIssue[] = [];

  for (const snap of snapshots) {
    issues.push(...auditScreenText(snap.screen, snap.text));
  }

  if (expectedClubName && expectedClubName.trim().length > 0) {
    const clubNeedle = expectedClubName.trim().toLowerCase();
    const hubSnap = snapshots.find((s) => s.screen.toLowerCase().includes('hub'));
    if (hubSnap && !hubSnap.text.toLowerCase().includes(clubNeedle)) {
      issues.push({
        screen: hubSnap.screen,
        rule: 'cross-tab-coherence',
        message: `Expected club name "${expectedClubName}" missing from Hub screen.`,
      });
    }
  }

  return issues;
}
