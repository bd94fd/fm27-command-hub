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
    description: 'non-canonical "N/A" placeholder (use MISSING_VALUE from src/utils/formatting)',
    test(line, rel) {
      if (isCommentLine(line)) return false;
      if (!/\bN\/A\b/.test(line)) return false;
      // Allow defensive comparisons against incoming/legacy 'N/A' strings and sanity-check diagnostics
      if (rel === 'src/utils/uiSanityChecks.ts') return false;
      if (/(?:===|!==|==|!=)\s*['"]N\/A['"]/.test(line)) return false;
      return /['"`][^'"`]*\bN\/A\b[^'"`]*['"`]/.test(line);
    },
  },
  {
    id: 'non-canonical-em-dash-fallback',
    scope: 'all',
    description: 'non-canonical em-dash "—" fallback (use MISSING_VALUE from src/utils/formatting)',
    test(line) {
      if (isCommentLine(line)) return false;
      return /(?:\?\?|\|\||:)\s*['"]—['"]/.test(line);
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

const offenders = [];
const scannedFiles = SCAN_ROOTS.flatMap((dir) => collectFiles(dir));

for (const file of scannedFiles) {
  const rel = relative(REPO_ROOT, file);
  const isComponent = rel.startsWith('src/components/');
  const lines = readFileSync(file, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const rule of RULES) {
      if (rule.scope === 'components' && !isComponent) continue;
      if (rule.test(line, rel)) {
        offenders.push(`${rel}:${i + 1} [${rule.id}]: ${rule.description}`);
      }
    }
  }
  for (const hit of findSingleArgMoneyCalls(lines)) {
    offenders.push(
      `${rel}:${hit.line} [single-arg-money-formatter]: ${hit.fn}() called without explicit currencySymbol`,
    );
  }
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
