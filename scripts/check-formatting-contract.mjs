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
import { join, relative, resolve } from 'node:path';

const REPO_ROOT = process.cwd();
const SCAN_ROOTS = [join(REPO_ROOT, 'src', 'components'), join(REPO_ROOT, 'src', 'utils')];

/**
 * Known non-UI exceptions (e.g. input-sanitization regexes that strip currency
 * symbols from user-typed numeric fields).
 */
const ALLOWLIST_PATTERNS = [/raw\.replace\(\/\[\s*,\\s£\$€\]\/g/, /replace\(\/\[,\\s£\$€\]\/g/];

const CURRENCY_DEFINITION_ALLOWLIST = new Set([
  'src/utils/formatting.ts',
  'src/utils/moneyFormat.ts',
  'src/utils/dateFormat.ts',
  'src/utils/fmFileImporter.ts',
  'src/utils/uiSanityChecks.ts',
]);

const PERIOD_SUFFIX_DEFINITION_ALLOWLIST = new Set([
  'src/utils/formatting.ts',
  'src/utils/moneyFormat.ts',
]);

const RAW_DATE_UTIL_ALLOWLIST = new Set(['src/utils/dateFormat.ts']);

const ONE_DECIMAL_XG_ALLOWLIST = new Set([]);

const RAW_MINUTES_UNIT_ALLOWLIST = new Set([]);

const XG_ONE_DECIMAL_RX =
  /(?:\b(?:x[gGaA]\w*|expected(?:Goals|Assists)\w*)|\b[a-zA-Z_$][\w$]*(?:Xg|Xa|XG|XA)\w*)\.toFixed\(\s*1\s*\)/;
const XG_CASE_LABEL_RX =
  /^\s*case\s+['"`][^'"`]*(?:xg|xa|expected_?goals|expected_?assists)[^'"`]*['"`]\s*:/i;
const XG_FN_DECL_RX =
  /\b(?:function\s+(?:[a-zA-Z_$][\w$]*(?:Xg|Xa|XG|XA|ExpectedGoals|ExpectedAssists)\w*|x[gGaA]\w*)\s*\(|(?:const|let|var)\s+(?:[a-zA-Z_$][\w$]*(?:Xg|Xa|XG|XA|ExpectedGoals|ExpectedAssists)\w*|x[gGaA]\w*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>)/;
const XG_TERNARY_ONE_DECIMAL_RX =
  /['"`][^'"`]*(?:xg|xa|expected_?goals|expected_?assists)[^'"`]*['"`]\s*\?\s*1\b/i;

function countCodeBraces(code) {
  let delta = 0;
  let inStr = null;
  let escaped = false;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inStr = ch;
    } else if (ch === '{') {
      delta += 1;
    } else if (ch === '}') {
      delta -= 1;
    }
  }
  return delta;
}

function computeXgContextLines(lines) {
  const ctx = new Set();
  let braceDepth = 0;
  let fnXgDepth = null;
  let caseXgActive = false;
  let caseXgBlockDepth = null;
  let prevWasCaseLabel = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (isCommentLine(line)) continue;
    const codeOnly = line.replace(/\/\/.*$/, '');
    const trimmed = codeOnly.trim();
    const depthBefore = braceDepth;
    const braceDelta = countCodeBraces(codeOnly);
    braceDepth += braceDelta;

    const isAnyCaseOrDefault = /^(?:case\s+.+|default)\s*:/.test(trimmed);
    const isXgCase = XG_CASE_LABEL_RX.test(codeOnly);

    if (
      caseXgActive &&
      caseXgBlockDepth === null &&
      isAnyCaseOrDefault &&
      !prevWasCaseLabel &&
      !isXgCase
    ) {
      caseXgActive = false;
    }

    if (isXgCase) {
      caseXgActive = true;
      caseXgBlockDepth = braceDelta > 0 ? depthBefore + 1 : null;
    } else if (caseXgActive && caseXgBlockDepth === null && braceDelta > 0 && prevWasCaseLabel) {
      caseXgBlockDepth = depthBefore + 1;
    }

    if (fnXgDepth === null && XG_FN_DECL_RX.test(codeOnly)) {
      ctx.add(i);
      if (braceDelta > 0) {
        fnXgDepth = depthBefore + 1;
      }
    }

    if (fnXgDepth !== null || caseXgActive) {
      ctx.add(i);
    }

    if (fnXgDepth !== null && braceDepth < fnXgDepth) {
      fnXgDepth = null;
    }

    if (caseXgActive) {
      if (caseXgBlockDepth !== null) {
        if (braceDepth < caseXgBlockDepth) {
          caseXgActive = false;
          caseXgBlockDepth = null;
        }
      } else if (!isAnyCaseOrDefault && /\b(?:break|return)\b/.test(trimmed)) {
        caseXgActive = false;
      }
    }

    if (trimmed.length > 0) {
      prevWasCaseLabel =
        isAnyCaseOrDefault && !trimmed.includes('{') && !/\b(?:break|return)\b/.test(trimmed);
    }
  }

  return ctx;
}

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
  'formatSignedWeeklyWageDelta',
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

const HARDCODED_CURRENCY_RX =
  /[£€]|(?<!\\)\$(?=\s*(?:\d{2,}|0\b|\d+(?:\.\d+)?[KkMm]\b|\d+,\d+))|['"`]\$['"`]|(?<=[\s'"`(])\$(?=[\s'"`),])/;

const RAW_DATE_PROP_NAMES =
  'dateDmy|saveDateLabel|saveDate|baselineSaveDate|latestSaveDate|fromDate|toDate|lastFacedDate|loanEnd|inGameDate|contractEnd|dueDateDmy|dueDate|expectedReturn|expectedReturnRaw|priorSnapshotDate|previousExpires|currentExpires|expires|latestSnapshotDate|verifiedDate';
const RAW_DATE_BARE_NAMES = 'saveDate|fromDate|toDate|previousExpires|currentExpires';
const RAW_DATE_EXPR_RX = new RegExp(
  `(?:\\.(?:${RAW_DATE_PROP_NAMES})|\\b(?<!\\.)(?:${RAW_DATE_BARE_NAMES}))\\b`,
  'g',
);
const RAW_DATE_PROP_FORWARD_RX = new RegExp(
  `^\\s*[a-zA-Z_$][\\w$-]*=\\{\\s*(?:[\\w$.?]+\\.(?:${RAW_DATE_PROP_NAMES})|(?:${RAW_DATE_BARE_NAMES}))\\b`,
);

function hasUnformattedRawDateDisplay(line, prevLine = '', nextLine = '') {
  if (isCommentLine(line)) return false;
  RAW_DATE_EXPR_RX.lastIndex = 0;
  if (!RAW_DATE_EXPR_RX.test(line)) return false;
  // Ignore React keys, cache/status/dedup keys, pipe/double-colon scalar keys, and non-display prop forwarding (e.g. `saveDate={x.saveDate}` or `saveDate={saveDate}`).
  if (/(?:\b(?:key|refreshKey|refreshToken)|[a-zA-Z_$][\w$]*Key)\s*[:=]/.test(line)) return false;
  if (/(?:\b(?:key|refreshKey|refreshToken)|[a-zA-Z_$][\w$]*Key)\s*[:=]/.test(prevLine))
    return false;
  if (/(?:\|\$\{|\$\{[^}]*\}\||::\$\{|\$\{[^}]*\}::|\$\{[^}]+\}:\$\{[^}]+\}:\$\{)/.test(line))
    return false;
  if (RAW_DATE_PROP_FORWARD_RX.test(line)) {
    return false;
  }
  // Check each raw date property or bare identifier occurrence on the line: flag when inside a JSX `{...}` or template `${...}` display expression
  // and not already wrapped in `formatDisplayDate(...)`, `formatShortChartDate(...)`, `formatContractExpiry(...)`, or `formatContractYear(...)`.
  RAW_DATE_EXPR_RX.lastIndex = 0;
  let match;
  while ((match = RAW_DATE_EXPR_RX.exec(line)) !== null) {
    const isPropAccess = match[0].startsWith('.');
    const before = line.slice(0, match.index);
    const wrappedInFormatter =
      /\bformat(?:DisplayDate|ShortChartDate|ContractExpiry|ContractYear)\s*\([^)]*$/.test(before);
    if (wrappedInFormatter) continue;
    // Detect template interpolation `${...prop...}` or JSX child expression `{...prop...}` (not object literal or prop assignment).
    const inTemplateInterpolation = /\$\{[^}]*$/.test(before);
    const lastBraceIdx = before.lastIndexOf('{');
    const beforeBrace = lastBraceIdx >= 0 ? before.slice(0, lastBraceIdx) : '';
    const insideBraceText = lastBraceIdx >= 0 ? before.slice(lastBraceIdx + 1) : '';
    const isObjectLiteralProp = /(?:^|,)\s*[a-zA-Z_$][\w$]*\s*:/.test(insideBraceText);
    const after = line.slice(match.index + match[0].length);
    const isBareDestructureOrObject =
      !isPropAccess &&
      !inTemplateInterpolation &&
      (/\b(?:const|let|var|return|import|export|function|type|interface)\s*$/.test(
        beforeBrace.trimEnd(),
      ) ||
        /(?:=>\s*\(|^\s*[a-zA-Z_$][\w$]*\s*:|\?\s*)\s*$/.test(beforeBrace) ||
        /,/.test(insideBraceText) ||
        /^\s*(?:,|:(?!:)|=(?!=))/.test(after) ||
        /^\s*\}\s*(?:=|:(?!:)|\)\s*(?::|=>|\{))/.test(after));
    const inJsxExpression =
      /(?:^|[\s>([[])\{[^{}]*$/.test(before) &&
      !/\b[a-zA-Z_$][\w$-]*=\s*\{[^{}]*$/.test(before) &&
      !isObjectLiteralProp &&
      !isBareDestructureOrObject;
    if (inTemplateInterpolation || inJsxExpression) {
      // Allow ternary/boolean/comparison guard conditions like `{nem.lastFacedDate ? ... : ''}`, `{turn.inGameDate !== '--' && ...}`, or `${saveDate && saveDate !== '--' ? ... : ''}`.
      if (
        /^\s*(?:\?(?!\?)|&&|===|!==|==|!=)/.test(after) ||
        (!inTemplateInterpolation && /^\s*$/.test(after) && /^\s*(?:\?(?!\?)|&&)/.test(nextLine))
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
    scope: 'all',
    description:
      'hardcoded currency symbol ("£", "€", or "$") outside canonical formatters (use src/utils/formatting + resolveCurrencySymbol / useCurrency)',
    test(line, rel) {
      if (CURRENCY_DEFINITION_ALLOWLIST.has(rel)) return false;
      if (isCommentLine(line)) return false;
      const codeOnly = line.replace(/\/\/.*$/, '');
      if (!HARDCODED_CURRENCY_RX.test(codeOnly)) return false;
      if (ALLOWLIST_PATTERNS.some((rx) => rx.test(codeOnly))) return false;
      // Allow currency-symbol character classes used by money/wage parsers (e.g. /[£€$]/).
      const withoutCharClasses = codeOnly.replace(/\[[^\]]*[£€$][^\]]*\]/g, '');
      // Allow defensive equality checks validating currency-symbol union values (e.g. `value === '£'`).
      const withoutUnionChecks = withoutCharClasses.replace(/(?:===|!==)\s*['"`][£€$]['"`]/g, '');
      if (!HARDCODED_CURRENCY_RX.test(withoutUnionChecks)) return false;
      return true;
    },
  },
  {
    id: 'manual-period-suffix',
    scope: 'all',
    description:
      'manual "/wk", "/yr", "/mo", or prose "per week" suffix concatenation (use formatCompactWeeklyWage, formatSignedWeeklyWageDelta, formatMonthlyMoney, or formatCompactAnnualMoney)',
    test(line, rel, prevLine) {
      if (PERIOD_SUFFIX_DEFINITION_ALLOWLIST.has(rel)) return false;
      if (isCommentLine(line)) return false;
      const codeOnly = line.replace(/\/\/.*$/, '');
      // Ignore unit labels such as `Wage (${currencySymbol}/wk)` that only display the currency unit, not a formatted amount.
      const withoutUnitLabels = codeOnly.replace(
        /\$\{\s*(?:currencySymbol|resolvedCurrency|symbol)\s*\}\s*\/(?:wk|yr|mo)\b/g,
        '',
      );
      if (
        /\$\{[^}]+\}\s*\/(?:wk|yr)\b/.test(withoutUnitLabels) ||
        /\+\s*['"`]\/(?:wk|yr|mo)\b/.test(withoutUnitLabels) ||
        /\}\s*\/(?:wk|yr)\b/.test(withoutUnitLabels)
      ) {
        return true;
      }
      // Flag raw `/mo` concatenation while allowing compact `formatClubMoney`/`formatSignedClubMoney` + `/mo`.
      const withoutCompactMonthly = withoutUnitLabels.replace(
        /\$\{\s*format(?:Signed)?ClubMoney\([^}]+\)\s*\}\s*\/mo\b/g,
        '',
      );
      if (/\$\{[^}]+\}\s*\/mo\b/.test(withoutCompactMonthly)) {
        return true;
      }
      if (
        /\}\s*\/mo\b/.test(withoutCompactMonthly) &&
        !/\bformat(?:Signed)?ClubMoney\s*\(/.test(prevLine) &&
        !/^\s*\)\}\s*\/mo\b/.test(withoutCompactMonthly)
      ) {
        return true;
      }
      // Flag prose `per week` appended to interpolated values (e.g. `${formatWeeklyWage(...)} less per week`, `${delta} per week`).
      if (/(?:\$\{[^}]+\}|\})\s*(?:(?:more|less)\s+)?per\s+week\b/i.test(withoutUnitLabels)) {
        return true;
      }
      return false;
    },
  },
  {
    id: 'locale-date-string',
    scope: 'all',
    description:
      'toLocaleDateString() call (use formatDisplayDate from src/utils/dateFormat for canonical YYYY-MM-DD)',
    test(line) {
      if (isCommentLine(line)) return false;
      return /\.toLocaleDateString\s*\(/.test(line);
    },
  },
  {
    id: 'one-decimal-xg',
    scope: 'all',
    description:
      'one-decimal .toFixed(1) on xG/xA field (use .toFixed(2) to match sibling xG charts)',
    test(line, rel, _prevLine, _nextLine, inXgContext) {
      if (ONE_DECIMAL_XG_ALLOWLIST.has(rel)) return false;
      if (isCommentLine(line)) return false;
      const codeOnly = line.replace(/\/\/.*$/, '');
      if (XG_ONE_DECIMAL_RX.test(codeOnly)) return true;
      if (
        /\.expected\.toFixed\(\s*1\s*\)/.test(codeOnly) &&
        /\b(?:xG|xA|expectedLabel)\b/.test(codeOnly)
      ) {
        return true;
      }
      if (
        /\.toFixed\(\s*1\s*\)\}?\s*(?:[a-zA-Z]+\s+){0,3}(?:xG|xA)\b/.test(codeOnly) ||
        /\b(?:xG|xA)\b[^.]{0,30}\.toFixed\(\s*1\s*\)/.test(codeOnly)
      ) {
        return true;
      }
      if (inXgContext && /\.toFixed\(\s*1\s*\)/.test(codeOnly)) {
        return true;
      }
      if (inXgContext && XG_TERNARY_ONE_DECIMAL_RX.test(codeOnly)) {
        return true;
      }
      return false;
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
    scope: 'all',
    description:
      'raw date property rendered without formatDisplayDate or formatShortChartDate (use src/utils/dateFormat)',
    test(line, rel, prevLine, nextLine) {
      if (RAW_DATE_UTIL_ALLOWLIST.has(rel)) return false;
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
  {
    id: 'manual-currency-interpolation',
    scope: 'all',
    description:
      'manual "${currencySymbol}..." amount interpolation outside canonical formatters (use formatExactMoney, formatClubMoney, formatExactWeeklyWage, or formatCappedMarketValueLabel)',
    test(line, rel) {
      if (CURRENCY_DEFINITION_ALLOWLIST.has(rel)) return false;
      if (isCommentLine(line)) return false;
      const codeOnly = line.replace(/\/\/.*$/, '');
      // Flag `${currencySymbol}${...}` or `${currencySymbol}300M` / `${currencySymbol}0` (allow unit labels like `${currencySymbol}/wk` or `(${currencySymbol})`).
      return /\$\{\s*(?:currencySymbol|resolvedCurrency|symbol)\s*\}(?:\$\{|\d)/.test(codeOnly);
    },
  },
  {
    id: 'variable-period-suffix',
    scope: 'all',
    description:
      'variable-held "/wk" suffix concatenation (use formatCompactWeeklyWage, formatExactWeeklyWage, or formatSignedWeeklyWageDelta)',
    test(line, rel) {
      if (PERIOD_SUFFIX_DEFINITION_ALLOWLIST.has(rel)) return false;
      if (isCommentLine(line)) return false;
      const codeOnly = line.replace(/\/\/.*$/, '');
      return /\b(?:const|let|var)\s+[a-zA-Z_$][\w$]*\s*=\s*[^;]*['"`]\/wk['"`]/.test(codeOnly);
    },
  },
  {
    id: 'non-canonical-single-dash-fallback',
    scope: 'all',
    description:
      'non-canonical single-dash "-" fallback (use MISSING_VALUE from src/utils/formatting)',
    test(line, rel) {
      if (isCommentLine(line)) return false;
      if (
        rel === 'src/utils/displayValue.ts' ||
        rel === 'src/utils/dateFormat.ts' ||
        rel === 'src/utils/uiSanityChecks.ts' ||
        rel === 'src/utils/moneyFormat.ts' ||
        rel === 'src/utils/formatting.ts'
      ) {
        return false;
      }
      const codeOnly = line.replace(/\/\/.*$/, '');
      // Ignore sign ternaries like `amount < 0 ? '-' : ''` or `delta >= 0 ? '+' : '-'` and explicit negative/minus signs.
      if (/[<>]=?\s*0\s*\?\s*['"][+-]['"]\s*:\s*['"][+-]?['"]/.test(codeOnly)) return false;
      if (/\?\s*['"]\+['"]\s*:\s*['"]-['"]/.test(codeOnly)) return false;
      if (/\?\s*['"]-['"]\s*:\s*['"]['"]/.test(codeOnly)) return false;
      return /(?:\?\?|\|\|)\s*['"]-['"]/.test(codeOnly);
    },
  },
  {
    id: 'raw-minutes-unit',
    scope: 'all',
    description:
      'raw "mins", "minutes", or "\'" played-minutes suffix (use formatPlayedMinutes from src/utils/formatting)',
    test(line, rel, _prevLine, nextLine) {
      if (RAW_MINUTES_UNIT_ALLOWLIST.has(rel)) return false;
      if (isCommentLine(line)) return false;
      const codeOnly = line.replace(/\/\/.*$/, '');
      if (/(?:\$\{[^}]+\}|\})\+?\s+(?:[a-z]+\s+)?(?:mins|minutes)\b/i.test(codeOnly)) {
        return true;
      }
      if (
        /(?:\$\{[^}]*(?:\bmin(?:ute)?s?|Min(?:ute)?s?)\b[^}]*\}|\{[^}]*(?:\bmin(?:ute)?s?|Min(?:ute)?s?)\b[^}]*\})(?:'|&apos;|&#39;)/.test(
          codeOnly,
        )
      ) {
        return true;
      }
      if (
        /\{[^}]*(?:\bmin(?:ute)?s?|Min(?:ute)?s?)\b[^}]*\}\s*$/.test(codeOnly) &&
        /^\s*(?:'|&apos;|&#39;)/.test(nextLine)
      ) {
        return true;
      }
      return false;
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
  const xgContextLines = computeXgContextLines(lines);
  const hits = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const prevLine = i > 0 ? lines[i - 1] : '';
    const nextLine = i + 1 < lines.length ? lines[i + 1] : '';
    const inXgContext = xgContextLines.has(i);
    for (const rule of RULES) {
      if (rule.scope === 'components' && !isComponent) continue;
      if (rule.test(line, normalizedRel, prevLine, nextLine, inXgContext)) {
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
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === import.meta.filename;
if (isDirectCli) {
  runCli();
}
