/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure helpers for the FM27 Improvement Radar (R105).
 * Parses TOOLING-WATCHLIST.md, enforces the anti-bloat / zero-fake-data /
 * free-open-source rubric, deduplicates already-known or skipped items,
 * and formats concise radar dossiers.
 */

export type RadarBucket = 'fm27-community' | 'ai-skills-qa' | 'mobile-ai-web';

export type RadarVerdict = 'adopt' | 'watch' | 'skip';

export interface ParsedWatchlist {
  inUse: Set<string>;
  candidates: Set<string>;
  watchedRepos: Set<string>;
  rejected: Set<string>;
  allKnown: Set<string>;
}

export interface RadarCandidateInput {
  slug: string;
  name: string;
  url: string;
  bucket: RadarBucket;
  description: string;
  licence: string | null;
  stars: number;
  pushedAt: string | null;
  archived?: boolean;
  isPaidOnly?: boolean;
}

export interface EvaluatedRadarCandidate extends RadarCandidateInput {
  verdict: RadarVerdict;
  score: number;
  reasons: string[];
  alreadyWatched: boolean;
}

export interface WatchedRepoPulse {
  slug: string;
  pushedAt: string | null;
  stars: number;
  status: string;
  recentlyActive: boolean;
}

export interface RadarReportData {
  generatedAt: string;
  watchedPulses: WatchedRepoPulse[];
  shortlist: EvaluatedRadarCandidate[];
  skippedCount: number;
  lightHealthNotes: string[];
}

const PERMISSIVE_LICENCES = new Set([
  'mit',
  'apache-2.0',
  'isc',
  'bsd-2-clause',
  'bsd-3-clause',
  'mpl-2.0',
  'unlicense',
  'cc0-1.0',
  '0bsd',
]);

const BANNED_FM_PATTERNS: RegExp[] = [
  /\bmemory\s+editor\b/i,
  /\bin-game\s+editor\b/i,
  /\blive\s+editor\b/i,
  /\bcheat\s+engine\b/i,
  /\bfmrte\b/i,
  /\bsave\s+editor\b/i,
  /\bca\/pa\s+(?:editor|viewer|revealer|cheat)\b/i,
];

const GITHUB_SLUG_RE = /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i;
const BACKTICK_TOKEN_RE = /`([^`]+)`/g;

export function normalizeRadarKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/github\.com\//, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
}

function addTokensFromTableRow(line: string, target: Set<string>): void {
  const cells = line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim());
  if (cells.length === 0) return;

  const firstCell = cells[0] ?? '';
  if (!firstCell || firstCell === '---' || /^[-:\s]+$/.test(firstCell)) return;

  let match: RegExpExecArray | null;
  BACKTICK_TOKEN_RE.lastIndex = 0;
  while ((match = BACKTICK_TOKEN_RE.exec(firstCell)) !== null) {
    const token = normalizeRadarKey(match[1] ?? '');
    if (token) target.add(token);
  }

  const strippedFirst = normalizeRadarKey(firstCell.replace(/`/g, '').replace(/\([^)]*\)/g, ''));
  if (strippedFirst) target.add(strippedFirst);

  for (const cell of cells) {
    const ghMatch = GITHUB_SLUG_RE.exec(cell);
    if (ghMatch?.[1]) {
      target.add(normalizeRadarKey(ghMatch[1]));
    }
  }
}

export function parseWatchlistEntries(markdown: string): ParsedWatchlist {
  const inUse = new Set<string>();
  const candidates = new Set<string>();
  const watchedRepos = new Set<string>();
  const rejected = new Set<string>();

  type Section = 'none' | 'inUse' | 'candidates' | 'watchedRepos' | 'rejected';
  let current: Section = 'none';

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('## ')) {
      const heading = line.slice(3).toLowerCase();
      if (heading.startsWith('in use')) current = 'inUse';
      else if (heading.startsWith('add at a specific roadmap item')) current = 'candidates';
      else if (heading.startsWith('fm27 ecosystem github watchlist')) current = 'watchedRepos';
      else if (heading.startsWith('rejected for now')) current = 'rejected';
      else current = 'none';
      continue;
    }

    if (current === 'none' || !line.startsWith('|')) continue;
    if (/^\|\s*Tool or skill\b/i.test(line) || /^\|\s*Repository\b/i.test(line)) continue;
    if (/^\|\s*[-:]+/.test(line)) continue;

    if (current === 'inUse') addTokensFromTableRow(line, inUse);
    else if (current === 'candidates') addTokensFromTableRow(line, candidates);
    else if (current === 'watchedRepos') addTokensFromTableRow(line, watchedRepos);
    else if (current === 'rejected') addTokensFromTableRow(line, rejected);
  }

  const allKnown = new Set<string>([...inUse, ...candidates, ...watchedRepos, ...rejected]);
  return { inUse, candidates, watchedRepos, rejected, allKnown };
}

export function isRecentlyPushed(pushedAt: string | null, nowMs: number, windowDays = 90): boolean {
  if (!pushedAt) return false;
  const parsed = Date.parse(pushedAt);
  if (Number.isNaN(parsed)) return false;
  const ageMs = nowMs - parsed;
  return ageMs >= 0 && ageMs <= windowDays * 24 * 60 * 60 * 1000;
}

export function evaluateRadarCandidate(
  candidate: RadarCandidateInput,
  watchlist: ParsedWatchlist,
  nowMs = Date.now(),
): EvaluatedRadarCandidate {
  const slugKey = normalizeRadarKey(candidate.slug);
  const nameKey = normalizeRadarKey(candidate.name);
  const reasons: string[] = [];

  const isInUse = watchlist.inUse.has(slugKey) || watchlist.inUse.has(nameKey);
  const isRejected = watchlist.rejected.has(slugKey) || watchlist.rejected.has(nameKey);
  const alreadyWatched =
    watchlist.watchedRepos.has(slugKey) ||
    watchlist.candidates.has(slugKey) ||
    watchlist.candidates.has(nameKey);

  if (isInUse) {
    return {
      ...candidate,
      verdict: 'skip',
      score: 0,
      reasons: ['Already in use in TOOLING-WATCHLIST.md.'],
      alreadyWatched: true,
    };
  }

  if (isRejected) {
    return {
      ...candidate,
      verdict: 'skip',
      score: 0,
      reasons: ['Previously skipped/rejected in TOOLING-WATCHLIST.md.'],
      alreadyWatched: true,
    };
  }

  if (candidate.archived) {
    return {
      ...candidate,
      verdict: 'skip',
      score: 0,
      reasons: ['Repository is archived and no longer maintained.'],
      alreadyWatched,
    };
  }

  if (candidate.isPaidOnly) {
    return {
      ...candidate,
      verdict: 'skip',
      score: 0,
      reasons: ['Paid-only tool; excluded by the free/open-source rule.'],
      alreadyWatched,
    };
  }

  const combinedText = `${candidate.name} ${candidate.slug} ${candidate.description}`;
  for (const pattern of BANNED_FM_PATTERNS) {
    if (pattern.test(combinedText)) {
      return {
        ...candidate,
        verdict: 'skip',
        score: 0,
        reasons: ['Matches memory-editor / cheat / raw-CA-PA exclusion rule.'],
        alreadyWatched,
      };
    }
  }

  let score = 10;
  const licenceNorm = (candidate.licence ?? '').trim().toLowerCase();
  const hasPermissiveLicence = licenceNorm.length > 0 && PERMISSIVE_LICENCES.has(licenceNorm);

  if (hasPermissiveLicence) {
    score += 25;
    reasons.push(`Permissive open-source licence (${candidate.licence}).`);
  } else if (!licenceNorm || licenceNorm === 'noassertion') {
    reasons.push('No clear open-source licence — watch/reference only.');
  } else {
    score += 5;
    reasons.push(`Non-permissive licence (${candidate.licence}) — check before adopting.`);
  }

  if (isRecentlyPushed(candidate.pushedAt, nowMs, 30)) {
    score += 30;
    reasons.push('Actively updated in the last 30 days.');
  } else if (isRecentlyPushed(candidate.pushedAt, nowMs, 120)) {
    score += 15;
    reasons.push('Updated within the last 4 months.');
  } else {
    reasons.push('No recent pushes in the last 4 months.');
  }

  if (candidate.stars >= 500) {
    score += 20;
  } else if (candidate.stars >= 50) {
    score += 12;
  } else if (candidate.stars >= 5) {
    score += 6;
  }

  if (candidate.bucket === 'fm27-community') {
    score += 15;
    reasons.push('Direct FM27/FM26 ecosystem relevance.');
  }

  if (alreadyWatched) {
    score -= 10;
    reasons.push('Already listed on TOOLING-WATCHLIST.md (check for new updates only).');
  }

  const verdict: RadarVerdict =
    hasPermissiveLicence && score >= 65 && !alreadyWatched ? 'adopt' : 'watch';

  return {
    ...candidate,
    verdict,
    score,
    reasons,
    alreadyWatched,
  };
}

export function rankRadarShortlist(
  evaluated: EvaluatedRadarCandidate[],
  limit = 5,
): EvaluatedRadarCandidate[] {
  const safeLimit = Math.max(1, Math.min(limit, 5));
  return evaluated
    .filter((item) => item.verdict !== 'skip')
    .sort((a, b) => {
      if (a.verdict !== b.verdict) {
        return a.verdict === 'adopt' ? -1 : 1;
      }
      if (b.score !== a.score) return b.score - a.score;
      return b.stars - a.stars;
    })
    .slice(0, safeLimit);
}

const BUCKET_LABELS: Record<RadarBucket, string> = {
  'fm27-community': 'FM27 Community & Save Readers',
  'ai-skills-qa': 'AI Skills & QA Tools',
  'mobile-ai-web': 'Mobile / AI Web & Pyodide',
};

export function formatRadarMarkdownReport(report: RadarReportData): string {
  const lines: string[] = [
    '# FM27 Improvement Radar Dossier',
    '',
    `Generated: ${report.generatedAt}`,
    '',
    '## 1. Watched Ecosystem Pulse',
    '',
  ];

  if (report.watchedPulses.length === 0) {
    lines.push('_No watched repositories checked._', '');
  } else {
    lines.push('| Repository | Status | Stars | Recent (30d) |', '| --- | --- | ---: | --- |');
    for (const repo of report.watchedPulses) {
      lines.push(
        `| \`${repo.slug}\` | ${repo.status} | ${repo.stars} | ${repo.recentlyActive ? 'Yes' : 'No'} |`,
      );
    }
    lines.push('');
  }

  lines.push(`## 2. Top External Candidates (capped at ${report.shortlist.length})`, '');
  if (report.shortlist.length === 0) {
    lines.push('_No new external candidates passed the filter in this sweep._', '');
  } else {
    for (const [idx, item] of report.shortlist.entries()) {
      const verdictTag = item.verdict.toUpperCase();
      lines.push(
        `${idx + 1}. **[${verdictTag}] \`${item.slug}\`** (${BUCKET_LABELS[item.bucket]}, ${item.stars}★, licence: ${item.licence ?? 'unknown'})`,
      );
      if (item.description) {
        lines.push(`   - Summary: ${item.description}`);
      }
      lines.push(`   - Why: ${item.reasons.join(' ')}`);
      lines.push(`   - Link: ${item.url}`);
    }
    lines.push('');
  }

  lines.push(`Filtered out / skipped: ${report.skippedCount}`, '');
  lines.push('## 3. Light Internal Health Snapshot', '');
  if (report.lightHealthNotes.length === 0) {
    lines.push('_No internal health notes recorded._', '');
  } else {
    for (const note of report.lightHealthNotes) {
      lines.push(`- ${note}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
