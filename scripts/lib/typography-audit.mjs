import { readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { parseSync } from 'oxc-parser';
import {
  buildLineStarts,
  collectLocalStringBindings,
  collectNonTestSourceFiles,
  collectStringSegments,
  getLineNumber,
  walkAst,
} from './ast-audit-helpers.mjs';

export const PITCH_ALLOWED_FILES = new Set(['InteractivePitchBuilder.tsx', 'PitchBenchRail.tsx']);
export const SVG_CHART_FILES = new Set([
  'AgeMinutesCurveChart.tsx',
  'FinishingDumbbellChart.tsx',
  'LeagueTrajectoryChart.tsx',
  'MatchXgMomentumChart.tsx',
  'MentoringInfluenceMap.tsx',
  'MultiPlayerComparisonChart.tsx',
  'OutputPercentilePizzaChart.tsx',
  'PitchZoneHeatmap.tsx',
  'PlayerRadarAndPizzaCharts.tsx',
  'PressingLeadersCard.tsx',
  'RollingXgTrendChart.tsx',
  'SaveSnapshotDiffPanel.tsx',
  'SquadScatterAndPlannerCharts.tsx',
  'WageValueAndPulseCharts.tsx',
]);

const STRICT_TEXT_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'p', 'td']);
const STRICT_NON_PITCH_TAGS = new Set(['th', 'dt', 'label', 'button', 'select', 'input', 'a']);
const STRICT_INHERITING_CONTAINER_TAGS = new Set(['table', 'thead', 'tbody', 'tr', 'dl']);
const STRICT_NON_PITCH_COMPONENTS = new Set(['ToggleButton']);
const STRICT_CLASSNAME_PROPS = new Set([
  'tbodyClassName',
  'theadClassName',
  'tableClassName',
  'rowClassName',
  'trClassName',
  'cellClassName',
  'tdClassName',
  'thClassName',
  'labelClassName',
  'buttonClassName',
  'inputClassName',
  'selectClassName',
  'linkClassName',
  'headingClassName',
  'titleClassName',
]);
const VARIANT_PREFIX_PATTERN =
  '(?:(?:sm|md|lg|xl|2xl|dark|hover|focus|focus-visible|group-hover|desktop-shell|compact-shell|short-viewport):)*';
const SUB12_TOKEN_RX = new RegExp(`\\b${VARIANT_PREFIX_PATTERN}text-(?:3xs|2xs|micro)\\b`, 'g');
const TEXT_3XS_RX = new RegExp(`\\b${VARIANT_PREFIX_PATTERN}text-3xs\\b`, 'g');

function countRegexMatches(text, regex) {
  const rx = new RegExp(regex.source, regex.flags);
  let count = 0;
  while (rx.exec(text) !== null) {
    count += 1;
  }
  return count;
}

function attrHasSub12Token(attrValue, bindings) {
  const segments = [];
  collectStringSegments(attrValue, segments, bindings, new Set(), { skipNonComputedKeys: true });
  for (const seg of segments) {
    if (countRegexMatches(seg.text, SUB12_TOKEN_RX) > 0) {
      return true;
    }
  }
  return false;
}

function findStrictDescendantTag(children, isPitchFile) {
  let found = null;
  walkAst(children, (child) => {
    if (found) return;
    if (child.type !== 'JSXOpeningElement') return;
    const childTag = child.name?.type === 'JSXIdentifier' ? child.name.name : '';
    if (
      STRICT_TEXT_TAGS.has(childTag) ||
      (!isPitchFile &&
        (STRICT_NON_PITCH_TAGS.has(childTag) || STRICT_NON_PITCH_COMPONENTS.has(childTag)))
    ) {
      found = childTag;
    }
  });
  return found;
}

/**
 * Parses a single TypeScript / TSX source file into an AST and audits sub-12px
 * typography token usage without regex tag-boundary blind spots (such as arrow
 * functions inside JSX attributes), local constant indirection, container
 * inheritance onto strict elements, or desktop-shell/compact-shell/short-viewport
 * variant prefixes.
 */
export function scanSourceTypography(relPath, sourceText) {
  const normalizedRel = relPath.replace(/\\/g, '/');
  const fileName = basename(normalizedRel);
  const isPitchFile = PITCH_ALLOWED_FILES.has(fileName);
  const isSvgChartFile =
    !isPitchFile &&
    (SVG_CHART_FILES.has(fileName) || normalizedRel.startsWith('src/components/charts/'));
  const lineStarts = buildLineStarts(sourceText);

  const parsed = parseSync(normalizedRel, sourceText);
  const violations = [];
  if (parsed.errors && parsed.errors.length > 0) {
    violations.push(`${normalizedRel}: AST parse error (${parsed.errors[0].message})`);
  }

  const localBindings = collectLocalStringBindings(parsed.program);
  let sub12Count = 0;
  let text3xsCount = 0;

  walkAst(parsed.program, (node) => {
    if (node.type === 'Literal' && typeof node.value === 'string') {
      const tokenHits = countRegexMatches(node.value, SUB12_TOKEN_RX);
      if (tokenHits > 0) sub12Count += tokenHits;

      const hits3xs = countRegexMatches(node.value, TEXT_3XS_RX);
      if (hits3xs > 0) {
        text3xsCount += hits3xs;
        if (!isPitchFile) {
          const lineNo = getLineNumber(lineStarts, node.start ?? 0);
          violations.push(
            `${normalizedRel}:${lineNo}: contains forbidden non-pitch text-3xs token`,
          );
        }
      }
      return;
    }

    if (node.type === 'TemplateElement') {
      const text = node.value?.cooked ?? node.value?.raw ?? '';
      const tokenHits = countRegexMatches(text, SUB12_TOKEN_RX);
      if (tokenHits > 0) sub12Count += tokenHits;

      const hits3xs = countRegexMatches(text, TEXT_3XS_RX);
      if (hits3xs > 0) {
        text3xsCount += hits3xs;
        if (!isPitchFile) {
          const lineNo = getLineNumber(lineStarts, node.start ?? 0);
          violations.push(
            `${normalizedRel}:${lineNo}: contains forbidden non-pitch text-3xs token`,
          );
        }
      }
      return;
    }

    if (node.type === 'JSXElement') {
      const opening = node.openingElement;
      const tagName = opening?.name?.type === 'JSXIdentifier' ? opening.name.name : '';
      const isStrictTag =
        STRICT_TEXT_TAGS.has(tagName) ||
        (!isPitchFile &&
          (STRICT_NON_PITCH_TAGS.has(tagName) || STRICT_NON_PITCH_COMPONENTS.has(tagName)));

      for (const attr of opening?.attributes ?? []) {
        if (attr.type !== 'JSXAttribute' || !attr.value) continue;
        const propName = attr.name?.type === 'JSXIdentifier' ? attr.name.name : '';

        if (propName === 'className' && attrHasSub12Token(attr.value, localBindings)) {
          const lineNo = getLineNumber(lineStarts, opening.start ?? 0);
          if (isStrictTag) {
            violations.push(
              `${normalizedRel}:${lineNo}: <${tagName}> uses sub-12px typography token`,
            );
          } else if (!isPitchFile && STRICT_INHERITING_CONTAINER_TAGS.has(tagName)) {
            violations.push(
              `${normalizedRel}:${lineNo}: <${tagName}> container inherits sub-12px typography onto strict descendants`,
            );
          } else if (node.children && node.children.length > 0) {
            const strictDescendant = findStrictDescendantTag(node.children, isPitchFile);
            if (strictDescendant) {
              violations.push(
                `${normalizedRel}:${lineNo}: <${tagName}> container inherits sub-12px typography onto nested <${strictDescendant}>`,
              );
            }
          }
        }

        if (
          !isPitchFile &&
          STRICT_CLASSNAME_PROPS.has(propName) &&
          attrHasSub12Token(attr.value, localBindings)
        ) {
          const lineNo = getLineNumber(lineStarts, attr.start ?? 0);
          violations.push(
            `${normalizedRel}:${lineNo}: ${propName} on <${tagName || 'Component'}> uses sub-12px typography token`,
          );
        }

        if (isSvgChartFile && propName === 'fontSize') {
          let numericValue = null;
          if (attr.value.type === 'Literal') {
            const parsedNum = Number(attr.value.value);
            if (Number.isFinite(parsedNum)) numericValue = parsedNum;
          } else if (
            attr.value.type === 'JSXExpressionContainer' &&
            attr.value.expression?.type === 'Literal' &&
            typeof attr.value.expression.value === 'number'
          ) {
            numericValue = attr.value.expression.value;
          }
          if (numericValue !== null && numericValue < 12) {
            const lineNo = getLineNumber(lineStarts, attr.start ?? 0);
            violations.push(
              `${normalizedRel}:${lineNo}: SVG fontSize={${numericValue}} is below 12px`,
            );
          }
        }
      }
    }
  });

  return {
    relPath: normalizedRel,
    sub12Count,
    text3xsCount,
    violations,
  };
}

export function collectSourceFiles(srcRoot) {
  return collectNonTestSourceFiles(srcRoot, /\.(?:ts|tsx)$/);
}

export function runTypographyAudit({
  repoRoot = process.cwd(),
  baselinePath = join(repoRoot, 'scripts', 'typography-baseline.json'),
} = {}) {
  const srcRoot = join(repoRoot, 'src');
  const files = collectSourceFiles(srcRoot);
  const violations = [];
  const fileCounts = {};
  let totalSub12 = 0;

  let baselineCaps = null;
  if (baselinePath) {
    const raw = JSON.parse(readFileSync(baselinePath, 'utf8'));
    baselineCaps = raw.files || {};
  }

  const scannedRelPaths = new Set();

  for (const fullPath of files) {
    const relPath = relative(repoRoot, fullPath).replace(/\\/g, '/');
    scannedRelPaths.add(relPath);
    const sourceText = readFileSync(fullPath, 'utf8');
    const result = scanSourceTypography(relPath, sourceText);
    violations.push(...result.violations);

    if (result.sub12Count > 0) {
      fileCounts[relPath] = result.sub12Count;
      totalSub12 += result.sub12Count;
    }

    if (baselineCaps !== null) {
      const hasEntry = Object.prototype.hasOwnProperty.call(baselineCaps, relPath);
      const cap = hasEntry ? baselineCaps[relPath] : 0;
      if (result.sub12Count > cap) {
        violations.push(
          `${relPath}: has ${result.sub12Count} sub-12px token(s), exceeding baseline cap of ${cap} (use 12px type-label/type-meta instead of text-micro/text-2xs/text-3xs)`,
        );
      } else if (hasEntry && cap > result.sub12Count) {
        violations.push(
          `${relPath}: baseline cap ${cap} exceeds actual sub-12px token count ${result.sub12Count} (prune stale slack in scripts/typography-baseline.json)`,
        );
      } else if (hasEntry && cap <= 0) {
        violations.push(
          `${relPath}: baseline cap ${cap} is zero or negative (remove redundant entry from scripts/typography-baseline.json)`,
        );
      }
    }
  }

  if (baselineCaps !== null) {
    for (const relPath of Object.keys(baselineCaps)) {
      if (!scannedRelPaths.has(relPath)) {
        violations.push(
          `${relPath}: stale baseline entry for missing source file (remove from scripts/typography-baseline.json)`,
        );
      }
    }
  }

  return {
    scannedFiles: files.length,
    totalSub12,
    fileCounts,
    violations,
  };
}
