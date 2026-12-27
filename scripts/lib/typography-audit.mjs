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
const TITLE_INVERSION_TAGS = new Set(['div', 'p', 'span', 'button']);
const TEXT_XS_RX = /\btext-xs\b/;
const BOLD_OR_SEMIBOLD_RX = /\bfont-(?:bold|semibold)\b/;
const TYPE_BODY_RX = /\btype-body\b/;
const EXEMPT_TITLE_CLASS_RX =
  /\b(?:uppercase|type-label|font-mono|heading-card|heading-section|heading-page|heading-eyebrow|type-kpi-value|rounded-(?:md|lg|full)|border|bg-(?:emerald|sky|amber|rose|slate|white)-)\b/;
const TYPE_LABEL_RX = /\btype-label\b/;
const KPI_LABEL_TAGS = new Set(['div', 'dt']);
const KPI_VALUE_TAGS = new Set(['div', 'dd']);
const DESKTOP_KPI_STEP_UP_RX = /\b(?:sm|md|lg|xl|2xl|desktop-shell):text-(?:sm|base|lg|xl|2xl)\b/;
const KPI_VALUE_EXEMPT_CLASS_RX =
  /\b(?:type-meta|type-body|type-label|type-kpi-value|type-pitch-chip|heading-card|heading-section|heading-page|heading-eyebrow|rounded-full|border)\b/;
const KPI_VALUE_SIGNAL_RX = /\b(?:font-mono|tabular-nums)\b/;
const NON_KPI_DESCENDANT_TAGS = new Set([
  'button',
  'input',
  'select',
  'textarea',
  'table',
  'ul',
  'ol',
  'StatusBadge',
]);
const W_FULL_RX = /\bw-full\b/;
const H_AUTO_RX = /\bh-auto\b/;

function getJsxAttribute(opening, targetPropName) {
  for (const attr of opening?.attributes ?? []) {
    if (attr.type !== 'JSXAttribute' || !attr.value) continue;
    const propName = attr.name?.type === 'JSXIdentifier' ? attr.name.name : '';
    if (propName === targetPropName) return attr;
  }
  return null;
}

function hasNonKpiDescendant(children) {
  let found = false;
  walkAst(children, (child) => {
    if (found) return;
    if (child.type !== 'JSXOpeningElement') return;
    const childTag = child.name?.type === 'JSXIdentifier' ? child.name.name : '';
    if (NON_KPI_DESCENDANT_TAGS.has(childTag)) {
      found = true;
    }
  });
  return found;
}

function collectParamBindingNames(param, outSet) {
  if (!param || typeof param !== 'object') return;
  if (param.type === 'Identifier') {
    outSet.add(param.name);
    return;
  }
  if (param.type === 'AssignmentPattern') {
    collectParamBindingNames(param.left, outSet);
    return;
  }
  if (param.type === 'RestElement') {
    collectParamBindingNames(param.argument, outSet);
    return;
  }
  if (param.type === 'ObjectPattern') {
    for (const prop of param.properties ?? []) {
      if (prop.type === 'RestElement') {
        collectParamBindingNames(prop.argument, outSet);
      } else {
        collectParamBindingNames(prop.value, outSet);
      }
    }
    return;
  }
  if (param.type === 'ArrayPattern') {
    for (const el of param.elements ?? []) {
      if (el) collectParamBindingNames(el, outSet);
    }
  }
}

function hasIdentifierReference(node, names) {
  if (!node || typeof node !== 'object' || names.size === 0) return false;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (hasIdentifierReference(item, names)) return true;
    }
    return false;
  }
  if (node.type === 'Identifier') {
    return names.has(node.name);
  }
  if (node.type === 'MemberExpression') {
    if (hasIdentifierReference(node.object, names)) return true;
    if (node.computed && hasIdentifierReference(node.property, names)) return true;
    return false;
  }
  if (node.type === 'Property' || node.type === 'ObjectProperty') {
    if (node.computed && hasIdentifierReference(node.key, names)) return true;
    return hasIdentifierReference(node.value, names);
  }
  if (node.type === 'JSXAttribute') {
    return hasIdentifierReference(node.value, names);
  }
  if (node.type === 'VariableDeclarator') {
    return hasIdentifierReference(node.init, names);
  }
  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
    const value = node[key];
    if (value && typeof value === 'object') {
      if (hasIdentifierReference(value, names)) return true;
    }
  }
  return false;
}

function getJsxClassNameText(opening, bindings) {
  for (const attr of opening?.attributes ?? []) {
    if (attr.type !== 'JSXAttribute' || !attr.value) continue;
    const propName = attr.name?.type === 'JSXIdentifier' ? attr.name.name : '';
    if (propName !== 'className') continue;
    const segments = [];
    collectStringSegments(attr.value, segments, bindings, new Set(), { skipNonComputedKeys: true });
    return segments.map((seg) => seg.text).join(' ');
  }
  return '';
}

function isSmallBoldCardTitle(tagName, classText) {
  if (!TITLE_INVERSION_TAGS.has(tagName)) return false;
  if (!TEXT_XS_RX.test(classText) || !BOLD_OR_SEMIBOLD_RX.test(classText)) return false;
  if (EXEMPT_TITLE_CLASS_RX.test(classText)) return false;
  return true;
}

function findInvertedTitleInSibling(sibling, bindings) {
  const opening = sibling.openingElement;
  const tagName = opening?.name?.type === 'JSXIdentifier' ? opening.name.name : '';
  const classText = getJsxClassNameText(opening, bindings);
  if (isSmallBoldCardTitle(tagName, classText)) {
    return { tagName, start: opening.start ?? 0 };
  }
  if (tagName === 'div' && /\bflex\b/.test(classText) && !TYPE_BODY_RX.test(classText)) {
    for (const kid of sibling.children ?? []) {
      if (kid.type !== 'JSXElement') continue;
      const kidOpening = kid.openingElement;
      const kidTag = kidOpening?.name?.type === 'JSXIdentifier' ? kidOpening.name.name : '';
      const kidClass = getJsxClassNameText(kidOpening, bindings);
      if (isSmallBoldCardTitle(kidTag, kidClass)) {
        return { tagName: kidTag, start: kidOpening.start ?? 0 };
      }
    }
  }
  return null;
}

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
  const enforceSvgFontSizeFloor =
    !isPitchFile && normalizedRel.startsWith('src/components/') && normalizedRel.endsWith('.tsx');
  const lineStarts = buildLineStarts(sourceText);

  const parsed = parseSync(normalizedRel, sourceText);
  const violations = [];
  if (parsed.errors && parsed.errors.length > 0) {
    violations.push(`${normalizedRel}: AST parse error (${parsed.errors[0].message})`);
  }

  const localBindings = collectLocalStringBindings(parsed.program);
  const reportedTitleInversions = new Set();
  const reportedFlatKpiValues = new Set();
  const measuredChartSvgStarts = new Set();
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

    if (enforceSvgFontSizeFloor && (node.type === 'JSXElement' || node.type === 'JSXFragment')) {
      const jsxChildren = (node.children ?? []).filter((child) => child.type === 'JSXElement');
      for (let i = 0; i < jsxChildren.length; i += 1) {
        const child = jsxChildren[i];
        const childClass = getJsxClassNameText(child.openingElement, localBindings);
        if (!TYPE_BODY_RX.test(childClass)) continue;
        for (let j = i - 1; j >= 0; j -= 1) {
          const inverted = findInvertedTitleInSibling(jsxChildren[j], localBindings);
          if (!inverted) continue;
          if (!reportedTitleInversions.has(inverted.start)) {
            reportedTitleInversions.add(inverted.start);
            const titleLine = getLineNumber(lineStarts, inverted.start);
            violations.push(
              `${normalizedRel}:${titleLine}: <${inverted.tagName}> uses text-xs bold/semibold title above type-body prose (use heading-card instead)`,
            );
          }
          break;
        }
      }
      for (let i = 0; i < jsxChildren.length - 1; i += 1) {
        const labelEl = jsxChildren[i];
        const valueEl = jsxChildren[i + 1];
        const labelOpening = labelEl.openingElement;
        const valueOpening = valueEl.openingElement;
        const labelTag = labelOpening?.name?.type === 'JSXIdentifier' ? labelOpening.name.name : '';
        const valueTag = valueOpening?.name?.type === 'JSXIdentifier' ? valueOpening.name.name : '';
        if (!KPI_LABEL_TAGS.has(labelTag) || !KPI_VALUE_TAGS.has(valueTag)) continue;

        const labelClass = getJsxClassNameText(labelOpening, localBindings);
        if (!TYPE_LABEL_RX.test(labelClass)) continue;

        const valueClass = getJsxClassNameText(valueOpening, localBindings);
        if (
          !TEXT_XS_RX.test(valueClass) ||
          DESKTOP_KPI_STEP_UP_RX.test(valueClass) ||
          KPI_VALUE_EXEMPT_CLASS_RX.test(valueClass) ||
          !KPI_VALUE_SIGNAL_RX.test(valueClass)
        ) {
          continue;
        }
        if (hasNonKpiDescendant(valueEl.children)) continue;

        const valueStart = valueOpening?.start ?? 0;
        if (!reportedFlatKpiValues.has(valueStart)) {
          reportedFlatKpiValues.add(valueStart);
          const valueLine = getLineNumber(lineStarts, valueStart);
          violations.push(
            `${normalizedRel}:${valueLine}: <${valueTag}> pairs a text-xs KPI value with a type-label header (use type-kpi-value, KpiTile, InlineMetricStrip, or sm:text-base)`,
          );
        }
      }
    }

    if (node.type === 'JSXElement') {
      const opening = node.openingElement;
      const tagName = opening?.name?.type === 'JSXIdentifier' ? opening.name.name : '';

      if (enforceSvgFontSizeFloor && tagName === 'ResponsiveChartFrame') {
        for (const child of node.children ?? []) {
          if (child.type !== 'JSXExpressionContainer') continue;
          const expr = child.expression;
          if (expr?.type !== 'ArrowFunctionExpression' && expr?.type !== 'FunctionExpression') {
            continue;
          }
          const fnLine = getLineNumber(lineStarts, expr.start ?? opening.start ?? 0);
          const paramNames = new Set();
          if ((expr.params ?? []).length === 0) {
            violations.push(
              `${normalizedRel}:${fnLine}: <ResponsiveChartFrame> render callback takes zero parameters (destructure { width, height } to render 1:1 CSS pixels)`,
            );
          } else {
            collectParamBindingNames(expr.params[0], paramNames);
            if (paramNames.size === 0 || !hasIdentifierReference(expr.body, paramNames)) {
              violations.push(
                `${normalizedRel}:${fnLine}: <ResponsiveChartFrame> render callback ignores measured dimensions parameter`,
              );
            }
          }

          walkAst(expr.body, (inner) => {
            if (inner.type !== 'JSXElement') return;
            const innerOpening = inner.openingElement;
            const innerTag =
              innerOpening?.name?.type === 'JSXIdentifier' ? innerOpening.name.name : '';
            if (innerTag !== 'svg') return;
            const viewBoxAttr = getJsxAttribute(innerOpening, 'viewBox');
            if (viewBoxAttr && hasIdentifierReference(viewBoxAttr.value, paramNames)) {
              measuredChartSvgStarts.add(innerOpening.start ?? 0);
            }
          });
        }
      }

      if (enforceSvgFontSizeFloor && tagName === 'svg') {
        const svgStart = opening?.start ?? 0;
        if (!measuredChartSvgStarts.has(svgStart)) {
          const svgClass = getJsxClassNameText(opening, localBindings);
          const viewBoxAttr = getJsxAttribute(opening, 'viewBox');
          if (viewBoxAttr && W_FULL_RX.test(svgClass) && H_AUTO_RX.test(svgClass)) {
            const svgLine = getLineNumber(lineStarts, svgStart);
            violations.push(
              `${normalizedRel}:${svgLine}: <svg> pairs fixed viewBox with w-full h-auto (consume measured { width, height } from ResponsiveChartFrame)`,
            );
          }
        }
      }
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

        if (enforceSvgFontSizeFloor && propName === 'fontSize') {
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
      const hasEntry = Object.hasOwn(baselineCaps, relPath);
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
