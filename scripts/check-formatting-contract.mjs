#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Static formatting contract guard (`npm run check:formatting`).
 * Prevents regressions back to hardcoded £ strings in UI components, legacy `p/w`
 * wage suffixes, lowercase `£300m` currency caps, embedded `N/A` placeholders,
 * em-dash fallbacks, two-decimal star ratings, or single-argument money-formatter
 * calls across `src/components/` and `src/utils/`.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = process.cwd();
const SCAN_ROOTS = [join(REPO_ROOT, 'src', 'components'), join(REPO_ROOT, 'src', 'utils')];

/**
 * Known non-UI exceptions (e.g. input-sanitization regexes that strip currency
 * symbols from user-typed numeric fields).
 */
const ALLOWLIST_PATTERNS = [/raw\.replace\(\/\[\s*,\\s£\$€\]\/g/, /replace\(\/\[,\\s£\$€\]\/g/];

const MONEY_FORMATTER_NAMES = [
  'formatClubMoney',
  'formatSignedClubMoney',
  'formatWeeklyAmount',
  'formatCompactMoney',
  'formatCompactCurrency',
  'formatExactMoney',
  'formatAnnualMoney',
  'formatCompactAnnualMoney',
  'formatMonthlyMoney',
  'formatCompactWeeklyWage',
  'formatWeeklyWage',
  'formatExactWeeklyWage',
  'formatSignedMoneyDelta',
  'formatSignedWeeklyWageDelta',
  'formatSignedCurrency',
];

const MONEY_CALL_RX = new RegExp(`\\b(${MONEY_FORMATTER_NAMES.join('|')})\\s*\\(`, 'g');

function isCommentLine(line) {
  const trimmed = line.trim();
  return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');
}

function findSingleArgMoneyCalls(lines) {
  const hits = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (
      isCommentLine(line) ||
      trimmed.startsWith('export function ') ||
      trimmed.startsWith('function ') ||
      trimmed.startsWith('import ') ||
      trimmed.startsWith('export {')
    ) {
      continue;
    }
    MONEY_CALL_RX.lastIndex = 0;
    let match;
    while ((match = MONEY_CALL_RX.exec(line)) !== null) {
      const openParenIndex = match.index + match[0].length - 1;
      let depth = 0;
      let argCount = 1;
      let hasNonWhitespaceArg = false;
      let inStr = null;
      let escaped = false;
      let li = i;
      let ci = openParenIndex;

      outer: while (li < lines.length) {
        const curLine = lines[li];
        for (; ci < curLine.length; ci += 1) {
          const ch = curLine[ci];
          if (inStr) {
            if (escaped) {
              escaped = false;
              continue;
            }
            if (ch === '\\') {
              escaped = true;
              continue;
            }
            if (ch === inStr) {
              inStr = null;
            }
            continue;
          }
          if (ch === '"' || ch === "'" || ch === '`') {
            inStr = ch;
            if (depth === 1) hasNonWhitespaceArg = true;
          } else if (ch === '(' || ch === '[' || ch === '{') {
            if (depth === 1) hasNonWhitespaceArg = true;
            depth += 1;
          } else if (ch === ')' || ch === ']' || ch === '}') {
            depth -= 1;
            if (depth === 0) break outer;
          } else if (ch === ',' && depth === 1) {
            argCount += 1;
          } else if (depth === 1 && !/\s/.test(ch)) {
            hasNonWhitespaceArg = true;
          }
        }
        li += 1;
        ci = 0;
      }

      if (depth === 0 && hasNonWhitespaceArg && argCount === 1) {
        hits.push({ line: i + 1, fn: match[1] });
      }
    }
  }
  return hits;
}

const HARDCODED_CURRENCY_RX = /[£€]|\$(?=\s*\d)|['"`]\$['"`]|(?<=[\s'"`(])\$(?=[\s'"`),])/;

const RAW_DATE_PROP_RX =
  /\.(?:dateDmy|saveDateLabel|saveDate|baselineSaveDate|latestSaveDate|fromDate|toDate|lastFacedDate)\b/g;

function hasUnformattedRawDateDisplay(line, prevLine = '', nextLine = '') {
  if (isCommentLine(line)) return false;
  RAW_DATE_PROP_RX.lastIndex = 0;
  if (!RAW_DATE_PROP_RX.test(line)) return false;
  // Ignore React keys, cache/status keys, and non-display prop forwarding (e.g. `saveDate={x.saveDate}`).
  if (/(?:\b(?:key|refreshKey|refreshToken)|StatusKey)\s*[:=]/.test(line)) return false;
  if (/(?:\b(?:key|refreshKey|refreshToken)|StatusKey)\s*[:=]/.test(prevLine)) return false;
  if (
    /^\s*[a-zA-Z_$][\w$-]*=\{\s*[\w$.?]+\.(?:dateDmy|saveDateLabel|saveDate|baselineSaveDate|latestSaveDate|fromDate|toDate|lastFacedDate)\b/.test(
      line,
    )
  ) {
    return false;
  }
  // Check each raw date property occurrence on the line: flag when inside a JSX `{...}` or template `${...}` display expression
  // and not already wrapped in `formatDisplayDate(...)` or `formatShortChartDate(...)`.
  RAW_DATE_PROP_RX.lastIndex = 0;
  let match;
  while ((match = RAW_DATE_PROP_RX.exec(line)) !== null) {
    const before = line.slice(0, match.index);
    const wrappedInFormatter = /\bformat(?:DisplayDate|ShortChartDate)\s*\([^)]*$/.test(before);
    if (wrappedInFormatter) continue;
    // Detect template interpolation `${...prop...}` or JSX child expression `{...prop...}` (not object literal or prop assignment).
    const inTemplateInterpolation = /\$\{[^}]*$/.test(before);
    const inJsxExpression =
      /(?:^|[\s>([[])\{[^{}]*$/.test(before) && !/\b[a-zA-Z_$][\w$-]*=\s*\{[^{}]*$/.test(before);
    if (inTemplateInterpolation || inJsxExpression) {
      // Allow ternary/boolean guard conditions like `{nem.lastFacedDate ? ... : ''}` (single-line or multi-line).
      const after = line.slice(match.index + match[0].length);
      if (
        !inTemplateInterpolation &&
        (/^\s*(?:\?|&&|\|\|)/.test(after) ||
          (/^\s*$/.test(after) && /^\s*(?:\?|&&|\|\|)/.test(nextLine)))
      ) {
        continue;
      }
      return true;
    }
  }
  return false;
}

const RULES = [
  {
    id: 'hardcoded-gbp',
    scope: 'components',
    description:
      'hardcoded currency symbol ("£", "€", or "$") in UI component (use src/utils/formatting + useCurrency)',
    test(line) {
      if (!HARDCODED_CURRENCY_RX.test(line)) return false;
      if (ALLOWLIST_PATTERNS.some((rx) => rx.test(line))) return false;
      if (isCommentLine(line)) return false;
      return true;
    },
  },
  {
    id: 'legacy-pw-suffix',
    scope: 'all',
    description: 'legacy "p/w" wage suffix (use canonical "/wk" via formatWeeklyWage)',
    test(line, rel) {
      if (isCommentLine(line)) return false;
      if (rel === 'src/utils/uiSanityChecks.ts') return false;
      return /(?:\$\{[^}]+\}|\d|['"`]\s*)\s*p\/w\b/.test(line);
    },
  },
  {
    id: 'lowercase-million-cap',
    scope: 'all',
    description: 'lowercase "m" currency suffix (use formatCappedMarketValue / uppercase "M")',
    test(line) {
      if (isCommentLine(line)) return false;
      return /[£€$]\d+(?:\.\d+)?m\b/.test(line);
    },
  },
  {
    id: 'non-canonical-na',
    scope: 'all',
    description:
      'non-canonical "N/A" / "n/a" placeholder (use MISSING_VALUE from src/utils/formatting)',
    test(line, rel) {
      if (isCommentLine(line)) return false;
      if (!/\bn\/a\b/i.test(line)) return false;
      // Allow defensive comparisons against incoming/legacy 'N/A' strings, placeholder Sets,
      // internal workload sentinels, and sanity-check diagnostics.
      if (
        rel === 'src/utils/uiSanityChecks.ts' ||
        rel === 'src/utils/displayValue.ts' ||
        rel === 'src/utils/dateFormat.ts'
      ) {
        return false;
      }
      if (/(?:===|!==|==|!=)\s*['"]n\/a['"]/i.test(line)) return false;
      if (/\bnew Set\s*\(\s*\[/.test(line)) return false;
      if (/\bworkload\s*:\s*(?:[^;]*\|\s*)?['"]n\/a['"]/.test(line)) return false;
      return (
        /['"`][^'"`]*\bn\/a\b[^'"`]*['"`]/i.test(line) ||
        /^\s*n\/a\s*$/i.test(line) ||
        />\s*[^<>{}]*\bn\/a\b[^<>{}]*</i.test(line)
      );
    },
  },
  {
    id: 'non-canonical-em-dash-fallback',
    scope: 'all',
    description: 'non-canonical em-dash "—" fallback (use MISSING_VALUE from src/utils/formatting)',
    test(line) {
      if (isCommentLine(line)) return false;
      return /(?:\?\?|\|\||:|\?)\s*['"]—['"]/.test(line);
    },
  },
  {
    id: 'raw-date-display',
    scope: 'components',
    description:
      'raw date property rendered without formatDisplayDate or formatShortChartDate (use src/utils/dateFormat)',
    test(line, _rel, prevLine, nextLine) {
      return hasUnformattedRawDateDisplay(line, prevLine, nextLine);
    },
  },
  {
    id: 'two-decimal-star-rating',
    scope: 'all',
    description: 'two-decimal star rating (use formatStarRating from src/utils/formatting)',
    test(line) {
      if (isCommentLine(line)) return false;
      return /\.toFixed\(2\)\}?\s*★/.test(line);
    },
  },
];

function collectFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full));
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      files.push(full);
    }
  }
  return files;
}

export function checkFormattingSource(source, rel) {
  const normalizedRel = rel.replace(/\\/g, '/');
  const isComponent = normalizedRel.startsWith('src/components/');
  const lines = source.split('\n');
  const hits = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const prevLine = i > 0 ? lines[i - 1] : '';
    const nextLine = i + 1 < lines.length ? lines[i + 1] : '';
    for (const rule of RULES) {
      if (rule.scope === 'components' && !isComponent) continue;
      if (rule.test(line, normalizedRel, prevLine, nextLine)) {
        hits.push(`${normalizedRel}:${i + 1} [${rule.id}]: ${rule.description}`);
      }
    }
  }
  for (const hit of findSingleArgMoneyCalls(lines)) {
    hits.push(
      `${normalizedRel}:${hit.line} [single-arg-money-formatter]: ${hit.fn}() called without explicit currencySymbol`,
    );
  }
  return hits;
}

function runCli() {
  const offenders = [];
  const scannedFiles = SCAN_ROOTS.flatMap((dir) => collectFiles(dir));

  for (const file of scannedFiles) {
    const rel = relative(REPO_ROOT, file);
    offenders.push(...checkFormattingSource(readFileSync(file, 'utf8'), rel));
  }

  if (offenders.length > 0) {
    console.error(`Formatting contract check failed (${offenders.length} violation(s)):`);
    for (const item of offenders.slice(0, 30)) {
      console.error(`  - ${item}`);
    }
    if (offenders.length > 30) {
      console.error(`  ...and ${offenders.length - 30} more`);
    }
    process.exit(1);
  }

  console.log(
    `Formatting contract check ok — ${scannedFiles.length} files scanned across src/components and src/utils, 0 violations.`,
  );
}

const isDirectCli =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectCli) {
  runCli();
}
