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
const TITLE_INVERSION_TAGS = new Set(['div', 'p', 'span', 'button', 'summary']);
const TEXT_XS_RX = /(?:^|\s)text-xs(?=\s|$)/;
const TEXT_SM_RX = /(?:^|\s)text-sm(?=\s|$)/;
const TYPE_META_RX = /\btype-meta\b/;
const BOLD_OR_SEMIBOLD_RX = /\bfont-(?:bold|semibold)\b/;
const TYPE_BODY_RX = /\btype-body\b/;
const HEADING_CARD_RX = /\bheading-card\b/;
const EXEMPT_TITLE_CLASS_RX =
  /\b(?:uppercase|type-label|font-mono|heading-card|heading-section|heading-page|heading-eyebrow|type-kpi-value|rounded-(?:md|lg|full)|border|bg-(?:emerald|sky|amber|rose|slate|white)-)\b/;
const EXEMPT_NESTED_HEADER_CLASS_RX =
  /\b(?:type-label|font-mono|heading-card|heading-section|heading-page|heading-eyebrow|type-kpi-value|rounded-(?:md|lg|full)|border|bg-(?:emerald|sky|amber|rose|slate|white)-)\b/;
const FLEX_OR_GRID_RX = /\b(?:flex|grid)\b/;
const TYPE_LABEL_RX = /\btype-label\b/;
const KPI_LABEL_TAGS = new Set(['div', 'dt', 'span', 'p']);
const KPI_VALUE_TAGS = new Set(['div', 'dd', 'span', 'p']);
const DESKTOP_KPI_STEP_UP_RX = /\b(?:sm|md|lg|xl|2xl|desktop-shell):text-(?:sm|base|lg|xl|2xl)\b/;
const DESKTOP_KPI_SM_STEP_UP_RX = /\b(?:sm|md|lg|xl|2xl|desktop-shell):text-(?:base|lg|xl|2xl)\b/;
const EXPLICIT_STEPPED_VALUE_SIZE_RX =
  /\b(?:type-kpi-value|text-(?:base|lg|xl|2xl)|(?:sm|md|lg|xl|2xl|desktop-shell):text-(?:base|lg|xl|2xl))\b/;
const EXPLICIT_FONT_SIZE_CLASS_RX =
  /\b(?:text-(?:3xs|2xs|micro|xs|sm|base|lg|xl|[2-9]xl)|heading-(?:page|section|card|eyebrow)|type-(?:kpi-value|body|label|meta|pitch-chip))\b/;
const KPI_VALUE_EXEMPT_CLASS_RX =
  /\b(?:type-meta|type-body|type-label|type-kpi-value|type-pitch-chip|heading-card|heading-section|heading-page|heading-eyebrow|rounded-full|border)\b/;
const KPI_VALUE_EXEMPT_NON_META_CLASS_RX =
  /\b(?:type-body|type-label|type-kpi-value|type-pitch-chip|heading-card|heading-section|heading-page|heading-eyebrow|rounded-full|border)\b/;
const KPI_VALUE_SIGNAL_RX = /\b(?:font-mono|tabular-nums)\b/;
const EXEMPT_TYPE_LABEL_HEADER_CLASS_RX =
  /\b(?:heading-card|heading-section|heading-page|heading-eyebrow|type-kpi-value|border|bg-(?:emerald|sky|amber|rose|slate|white)-)\b/;
const NON_KPI_ANCESTOR_TAGS = new Set([
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'form',
]);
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
const MOBILE_ONLY_HIDDEN_RX = /\b(?:sm|md|lg|xl|2xl|desktop-shell):hidden\b/;
const STACKED_BLOCK_RX = /\b(?:block|sm:block|md:block|lg:block|flex-col|sm:flex-col)\b/;
const INLINE_FLEX_ROW_RX = /\b(?:inline-flex|flex)\b/;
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

function getStaticJsxText(node) {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'JSXText') return node.value ?? '';
  if (node.type === 'JSXExpressionContainer' && node.expression?.type === 'Literal') {
    return typeof node.expression.value === 'string' ? node.expression.value : '';
  }
  if (Array.isArray(node.children)) {
    return node.children.map((child) => getStaticJsxText(child)).join('');
  }
  return '';
}

function findFlatKpiSpanChild(valueEl, bindings) {
  const jsxKids = (valueEl.children ?? []).filter((child) => child.type === 'JSXElement');
  if (jsxKids.length === 0) return null;
  const firstKid = jsxKids[0];
  const kidOpening = firstKid.openingElement;
  const kidTag = kidOpening?.name?.type === 'JSXIdentifier' ? kidOpening.name.name : '';
  if (kidTag !== 'span') return null;
  const kidClass = getJsxClassNameText(kidOpening, bindings);
  if (KPI_VALUE_EXEMPT_CLASS_RX.test(kidClass) || hasNonKpiDescendant(firstKid.children)) {
    return null;
  }
  if (TEXT_XS_RX.test(kidClass) && !DESKTOP_KPI_STEP_UP_RX.test(kidClass)) {
    return { sizeToken: 'text-xs', start: kidOpening.start ?? 0 };
  }
  if (
    TEXT_SM_RX.test(kidClass) &&
    BOLD_OR_SEMIBOLD_RX.test(kidClass) &&
    !DESKTOP_KPI_SM_STEP_UP_RX.test(kidClass)
  ) {
    return { sizeToken: 'text-sm', start: kidOpening.start ?? 0 };
  }
  return null;
}

function walkJsxWithKpiContext(node, ctx, visitor) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkJsxWithKpiContext(item, ctx, visitor);
    return;
  }

  let nextCtx = ctx;
  if (node.type === 'JSXElement') {
    const opening = node.openingElement;
    const tagName = opening?.name?.type === 'JSXIdentifier' ? opening.name.name : '';
    const classText = getJsxClassNameText(opening, ctx.bindings);
    const inNonKpiAncestor = ctx.inNonKpiAncestor || NON_KPI_ANCESTOR_TAGS.has(tagName);
    const inButtonAncestor = ctx.inButtonAncestor || tagName === 'button';
    const inMobileOnlyAncestor = ctx.inMobileOnlyAncestor || MOBILE_ONLY_HIDDEN_RX.test(classText);
    const inMonoKpiContainer =
      !inNonKpiAncestor &&
      !inButtonAncestor &&
      (ctx.inMonoKpiContainer || KPI_VALUE_SIGNAL_RX.test(classText));
    const inTextXsKpiContainer =
      !inNonKpiAncestor &&
      !inButtonAncestor &&
      (ctx.inTextXsKpiContainer ||
        (TEXT_XS_RX.test(classText) && KPI_VALUE_SIGNAL_RX.test(classText)));
    const inTextXsAncestor = TEXT_XS_RX.test(classText)
      ? true
      : EXPLICIT_FONT_SIZE_CLASS_RX.test(classText)
        ? false
        : ctx.inTextXsAncestor;
    nextCtx = {
      bindings: ctx.bindings,
      inNonKpiAncestor,
      inButtonAncestor,
      inMobileOnlyAncestor,
      inMonoKpiContainer,
      inTextXsKpiContainer,
      inTextXsAncestor,
    };
    visitor(node, nextCtx);
  } else if (node.type === 'JSXFragment') {
    visitor(node, ctx);
  }

  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
    const value = node[key];
    if (value && typeof value === 'object') {
      walkJsxWithKpiContext(value, nextCtx, visitor);
    }
  }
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

function getStaticJsxPropString(opening, targetPropName) {
  const attr = getJsxAttribute(opening, targetPropName);
  if (!attr?.value) return null;
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return attr.value.value;
  }
  if (
    attr.value.type === 'JSXExpressionContainer' &&
    attr.value.expression?.type === 'Literal' &&
    typeof attr.value.expression.value === 'string'
  ) {
    return attr.value.expression.value;
  }
  return null;
}

function getStaticJsxPropNumber(opening, targetPropName) {
  const attr = getJsxAttribute(opening, targetPropName);
  if (!attr?.value) return null;
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'number') {
    return attr.value.value;
  }
  if (
    attr.value.type === 'JSXExpressionContainer' &&
    attr.value.expression?.type === 'Literal' &&
    typeof attr.value.expression.value === 'number'
  ) {
    return attr.value.expression.value;
  }
  return null;
}

function isEyebrowSectionHeading(opening) {
  const tagName = opening?.name?.type === 'JSXIdentifier' ? opening.name.name : '';
  if (tagName !== 'SectionHeading') return false;
  const scale = getStaticJsxPropString(opening, 'scale');
  if (scale === 'eyebrow') return true;
  if (!getJsxAttribute(opening, 'scale') && getStaticJsxPropNumber(opening, 'level') === 4) {
    return true;
  }
  return false;
}

function extractJsxElementsFromExpr(expr, out) {
  if (!expr || typeof expr !== 'object') return;
  if (expr.type === 'JSXElement') {
    out.push(expr);
    return;
  }
  if (expr.type === 'JSXFragment') {
    for (const child of expr.children ?? []) {
      if (child.type === 'JSXElement') out.push(child);
      else if (child.type === 'JSXExpressionContainer') {
        extractJsxElementsFromExpr(child.expression, out);
      }
    }
    return;
  }
  if (expr.type === 'ParenthesizedExpression') {
    extractJsxElementsFromExpr(expr.expression, out);
    return;
  }
  if (expr.type === 'LogicalExpression') {
    extractJsxElementsFromExpr(expr.right, out);
    return;
  }
  if (expr.type === 'ConditionalExpression') {
    extractJsxElementsFromExpr(expr.consequent, out);
    extractJsxElementsFromExpr(expr.alternate, out);
  }
}

function getSiblingJsxElements(child) {
  if (child.type === 'JSXElement') return [child];
  if (child.type === 'JSXExpressionContainer' && child.expression?.type !== 'JSXEmptyExpression') {
    const out = [];
    extractJsxElementsFromExpr(child.expression, out);
    return out;
  }
  return [];
}

function hasTypeLabelHeader(el, bindings) {
  const opening = el?.openingElement;
  const tagName = opening?.name?.type === 'JSXIdentifier' ? opening.name.name : '';
  const classText = getJsxClassNameText(opening, bindings);
  if (KPI_LABEL_TAGS.has(tagName) && TYPE_LABEL_RX.test(classText)) {
    return true;
  }
  if (tagName === 'div' && FLEX_OR_GRID_RX.test(classText) && !hasNonKpiDescendant(el.children)) {
    for (const kid of el.children ?? []) {
      if (kid.type !== 'JSXElement') continue;
      const kidOpening = kid.openingElement;
      const kidTag = kidOpening?.name?.type === 'JSXIdentifier' ? kidOpening.name.name : '';
      const kidClass = getJsxClassNameText(kidOpening, bindings);
      if (KPI_LABEL_TAGS.has(kidTag) && TYPE_LABEL_RX.test(kidClass)) {
        return true;
      }
    }
  }
  return false;
}

function findFlatKpiInNestedWrapper(wrapperEl, bindings) {
  const wrapperOpening = wrapperEl?.openingElement;
  const wrapperTag = wrapperOpening?.name?.type === 'JSXIdentifier' ? wrapperOpening.name.name : '';
  const wrapperClass = getJsxClassNameText(wrapperOpening, bindings);
  if (
    wrapperTag !== 'div' ||
    !FLEX_OR_GRID_RX.test(wrapperClass) ||
    KPI_VALUE_EXEMPT_CLASS_RX.test(wrapperClass) ||
    hasNonKpiDescendant(wrapperEl.children)
  ) {
    return null;
  }
  for (const kid of wrapperEl.children ?? []) {
    if (kid.type !== 'JSXElement') continue;
    const kidOpening = kid.openingElement;
    const kidTag = kidOpening?.name?.type === 'JSXIdentifier' ? kidOpening.name.name : '';
    if (!KPI_VALUE_TAGS.has(kidTag)) continue;
    const kidClass = getJsxClassNameText(kidOpening, bindings);
    if (
      KPI_VALUE_EXEMPT_CLASS_RX.test(kidClass) ||
      !KPI_VALUE_SIGNAL_RX.test(kidClass) ||
      hasNonKpiDescendant(kid.children)
    ) {
      continue;
    }
    if (TEXT_XS_RX.test(kidClass) && !DESKTOP_KPI_STEP_UP_RX.test(kidClass)) {
      return { tagName: kidTag, sizeToken: 'text-xs', start: kidOpening.start ?? 0 };
    }
    if (
      TEXT_SM_RX.test(kidClass) &&
      BOLD_OR_SEMIBOLD_RX.test(kidClass) &&
      !DESKTOP_KPI_SM_STEP_UP_RX.test(kidClass)
    ) {
      return { tagName: kidTag, sizeToken: 'text-sm', start: kidOpening.start ?? 0 };
    }
  }
  return null;
}

function hasEffectiveTextXs(classText, inheritedTextXs) {
  if (TEXT_XS_RX.test(classText)) {
    return !DESKTOP_KPI_STEP_UP_RX.test(classText);
  }
  if (inheritedTextXs && !EXPLICIT_FONT_SIZE_CLASS_RX.test(classText)) return true;
  return false;
}

function isSmallBoldCardTitle(tagName, classText, inheritedTextXs = false) {
  if (!TITLE_INVERSION_TAGS.has(tagName)) return false;
  if (!hasEffectiveTextXs(classText, inheritedTextXs) || !BOLD_OR_SEMIBOLD_RX.test(classText)) {
    return false;
  }
  if (EXEMPT_TITLE_CLASS_RX.test(classText)) return false;
  return true;
}

function isTypeLabelSectionHeader(tagName, classText) {
  if (!TITLE_INVERSION_TAGS.has(tagName)) return false;
  if (!TYPE_LABEL_RX.test(classText)) return false;
  if (EXEMPT_TYPE_LABEL_HEADER_CLASS_RX.test(classText)) return false;
  if (tagName !== 'summary' && /\brounded-(?:md|lg|full)\b/.test(classText)) return false;
  return true;
}

function isSmallBoldNestedContainerHeader(tagName, classText, inheritedTextXs = false) {
  if (!TITLE_INVERSION_TAGS.has(tagName)) return false;
  if (!hasEffectiveTextXs(classText, inheritedTextXs) || !BOLD_OR_SEMIBOLD_RX.test(classText)) {
    return false;
  }
  if (tagName === 'summary') {
    return !EXEMPT_TYPE_LABEL_HEADER_CLASS_RX.test(classText);
  }
  if (EXEMPT_NESTED_HEADER_CLASS_RX.test(classText)) return false;
  return true;
}

function findInvertedNestedHeaderInSibling(sibling, bindings, inheritedTextXs = false) {
  const opening = sibling.openingElement;
  const tagName = opening?.name?.type === 'JSXIdentifier' ? opening.name.name : '';
  const classText = getJsxClassNameText(opening, bindings);
  const effectiveTextXs = TEXT_XS_RX.test(classText)
    ? true
    : EXPLICIT_FONT_SIZE_CLASS_RX.test(classText)
      ? false
      : inheritedTextXs;
  if (isSmallBoldNestedContainerHeader(tagName, classText, inheritedTextXs)) {
    return { tagName, start: opening.start ?? 0, kind: 'text-xs' };
  }
  if (isTypeLabelSectionHeader(tagName, classText)) {
    return { tagName, start: opening.start ?? 0, kind: 'type-label' };
  }
  if (tagName === 'div' && /\bflex\b/.test(classText) && !TYPE_BODY_RX.test(classText)) {
    for (const kid of sibling.children ?? []) {
      if (kid.type !== 'JSXElement') continue;
      const found = findInvertedNestedHeaderInSibling(kid, bindings, effectiveTextXs);
      if (found) return found;
    }
  }
  return null;
}

function containerHasNestedBodyOrCardHeading(
  node,
  bindings,
  { includeDisclosureContent = false } = {},
) {
  let hasTarget = false;
  let hasLargerLeading = false;
  walkAst(node, (inner) => {
    if (hasTarget || hasLargerLeading) return;
    if (inner.type !== 'JSXOpeningElement') return;
    const innerClass = getJsxClassNameText(inner, bindings);
    if (/\b(?:heading-page|heading-section|type-kpi-value)\b/.test(innerClass)) {
      hasLargerLeading = true;
      return;
    }
    if (TYPE_BODY_RX.test(innerClass) || HEADING_CARD_RX.test(innerClass)) {
      hasTarget = true;
      return;
    }
    if (
      includeDisclosureContent &&
      (/\btext-base\b/.test(innerClass) ||
        (TEXT_SM_RX.test(innerClass) && BOLD_OR_SEMIBOLD_RX.test(innerClass)))
    ) {
      hasTarget = true;
    }
  });
  return hasTarget && !hasLargerLeading;
}

function findInvertedTitleInSibling(sibling, bindings, inheritedTextXs = false) {
  const opening = sibling.openingElement;
  const tagName = opening?.name?.type === 'JSXIdentifier' ? opening.name.name : '';
  const classText = getJsxClassNameText(opening, bindings);
  const effectiveTextXs = TEXT_XS_RX.test(classText)
    ? true
    : EXPLICIT_FONT_SIZE_CLASS_RX.test(classText)
      ? false
      : inheritedTextXs;
  if (isSmallBoldCardTitle(tagName, classText, inheritedTextXs)) {
    return { tagName, start: opening.start ?? 0 };
  }
  if (tagName === 'div' && /\bflex\b/.test(classText) && !TYPE_BODY_RX.test(classText)) {
    for (const kid of sibling.children ?? []) {
      if (kid.type !== 'JSXElement') continue;
      const found = findInvertedTitleInSibling(kid, bindings, effectiveTextXs);
      if (found) return found;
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

    // Heading inversion checks are now run inside walkJsxWithKpiContext so ancestor text-xs context is tracked.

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

  const isMobileOnlyFile = normalizedRel.includes('/mobile/') || fileName.startsWith('Mobile');
  if (enforceSvgFontSizeFloor) {
    walkJsxWithKpiContext(
      parsed.program,
      {
        bindings: localBindings,
        inNonKpiAncestor: false,
        inButtonAncestor: false,
        inMobileOnlyAncestor: isMobileOnlyFile,
        inMonoKpiContainer: false,
        inTextXsKpiContainer: false,
        inTextXsAncestor: false,
      },
      (node, ctx) => {
        // Heading inversion checks with ancestor text-xs tracking and conditional JSX branch inspection
        const significantChildren = ctx.inMobileOnlyAncestor
          ? []
          : (node.children ?? []).filter(
              (child) =>
                child.type === 'JSXElement' ||
                (child.type === 'JSXExpressionContainer' &&
                  child.expression?.type !== 'JSXEmptyExpression'),
            );
        for (let i = 0; i < significantChildren.length; i += 1) {
          const childEls = getSiblingJsxElements(significantChildren[i]);
          const hasTypeBodySibling = childEls.some((el) =>
            TYPE_BODY_RX.test(getJsxClassNameText(el.openingElement, localBindings)),
          );
          if (!hasTypeBodySibling) continue;
          if (i > 0) {
            const prevEls = getSiblingJsxElements(significantChildren[i - 1]);
            let handledDirect = false;
            for (const prevEl of prevEls) {
              const prevOpening = prevEl.openingElement;
              if (isEyebrowSectionHeading(prevOpening)) {
                const headingStart = prevOpening.start ?? 0;
                if (!reportedTitleInversions.has(headingStart)) {
                  reportedTitleInversions.add(headingStart);
                  const titleLine = getLineNumber(lineStarts, headingStart);
                  violations.push(
                    `${normalizedRel}:${titleLine}: <SectionHeading scale="eyebrow"> is placed directly above type-body prose (use scale="card" instead)`,
                  );
                }
                handledDirect = true;
                continue;
              }
              const prevTag =
                prevOpening?.name?.type === 'JSXIdentifier' ? prevOpening.name.name : '';
              const prevClass = getJsxClassNameText(prevOpening, localBindings);
              if (isTypeLabelSectionHeader(prevTag, prevClass)) {
                const headingStart = prevOpening.start ?? 0;
                if (!reportedTitleInversions.has(headingStart)) {
                  reportedTitleInversions.add(headingStart);
                  const titleLine = getLineNumber(lineStarts, headingStart);
                  violations.push(
                    `${normalizedRel}:${titleLine}: <${prevTag}> uses type-label header directly above type-body prose (use SectionHeading scale="card" or heading-card instead)`,
                  );
                }
                handledDirect = true;
              }
            }
            if (handledDirect) continue;
          }
          for (let j = i - 1; j >= 0; j -= 1) {
            const prevEls = getSiblingJsxElements(significantChildren[j]);
            let foundInverted = false;
            for (const prevEl of prevEls) {
              const inverted = findInvertedTitleInSibling(
                prevEl,
                localBindings,
                ctx.inTextXsAncestor,
              );
              if (!inverted) continue;
              if (!reportedTitleInversions.has(inverted.start)) {
                reportedTitleInversions.add(inverted.start);
                const titleLine = getLineNumber(lineStarts, inverted.start);
                violations.push(
                  `${normalizedRel}:${titleLine}: <${inverted.tagName}> uses text-xs bold/semibold title above type-body prose (use heading-card instead)`,
                );
              }
              foundInverted = true;
            }
            if (foundInverted) break;
          }
        }

        // Check 12px text-xs or type-label headers placed above nested type-body or heading-card item containers
        for (let i = 0; i < significantChildren.length - 1; i += 1) {
          const headerCandidate = significantChildren[i];
          if (headerCandidate.type !== 'JSXElement') continue;
          const headerTag =
            headerCandidate.openingElement?.name?.type === 'JSXIdentifier'
              ? headerCandidate.openingElement.name.name
              : '';
          const invertedHeader = findInvertedNestedHeaderInSibling(
            headerCandidate,
            localBindings,
            ctx.inTextXsAncestor,
          );
          if (!invertedHeader) continue;
          const nextSibling = significantChildren[i + 1];
          const nextEls = getSiblingJsxElements(nextSibling);
          if (
            nextEls.length > 0 &&
            nextEls.every((el) => {
              const cls = getJsxClassNameText(el.openingElement, localBindings);
              return (
                TYPE_BODY_RX.test(cls) ||
                (invertedHeader.kind === 'type-label' && HEADING_CARD_RX.test(cls))
              );
            })
          ) {
            continue;
          }
          if (
            containerHasNestedBodyOrCardHeading(nextSibling, localBindings, {
              includeDisclosureContent: headerTag === 'summary',
            })
          ) {
            if (!reportedTitleInversions.has(invertedHeader.start)) {
              reportedTitleInversions.add(invertedHeader.start);
              const titleLine = getLineNumber(lineStarts, invertedHeader.start);
              const headerDesc =
                invertedHeader.kind === 'type-label'
                  ? 'uses type-label header'
                  : 'uses text-xs bold/semibold header';
              violations.push(
                `${normalizedRel}:${titleLine}: <${invertedHeader.tagName}> ${headerDesc} above nested type-body/heading-card items (use SectionHeading scale="card" or heading-card instead)`,
              );
            }
          }
        }

        if (ctx.inNonKpiAncestor) return;
        const jsxChildren = (node.children ?? []).filter((child) => child.type === 'JSXElement');
        if (jsxChildren.length < 2) return;

        const containerClass =
          node.type === 'JSXElement' ? getJsxClassNameText(node.openingElement, localBindings) : '';
        const isHorizontalFlexRow =
          INLINE_FLEX_ROW_RX.test(containerClass) && !STACKED_BLOCK_RX.test(containerClass);
        const isSingleLineFlexButtonRow = ctx.inButtonAncestor && isHorizontalFlexRow;

        for (let i = 0; i < jsxChildren.length - 1; i += 1) {
          const labelEl = jsxChildren[i];
          const valueEl = jsxChildren[i + 1];
          const labelOpening = labelEl.openingElement;
          const valueOpening = valueEl.openingElement;
          const labelTag =
            labelOpening?.name?.type === 'JSXIdentifier' ? labelOpening.name.name : '';
          const valueTag =
            valueOpening?.name?.type === 'JSXIdentifier' ? valueOpening.name.name : '';
          const labelClass = getJsxClassNameText(labelOpening, localBindings);
          const valueClass = getJsxClassNameText(valueOpening, localBindings);

          if (hasTypeLabelHeader(labelEl, localBindings)) {
            if (isSingleLineFlexButtonRow) continue;
            if (KPI_VALUE_TAGS.has(valueTag)) {
              const hasKpiSignal = KPI_VALUE_SIGNAL_RX.test(valueClass) || ctx.inMonoKpiContainer;
              const isDesktopSummaryTile =
                !ctx.inMobileOnlyAncestor && BOLD_OR_SEMIBOLD_RX.test(valueClass);
              const isTabularTypeMetaValue =
                !ctx.inButtonAncestor &&
                !isHorizontalFlexRow &&
                !INLINE_FLEX_ROW_RX.test(valueClass) &&
                TYPE_META_RX.test(valueClass) &&
                /\btabular-nums\b/.test(valueClass) &&
                !DESKTOP_KPI_STEP_UP_RX.test(valueClass) &&
                !KPI_VALUE_EXEMPT_NON_META_CLASS_RX.test(valueClass);
              if (
                (!KPI_VALUE_EXEMPT_CLASS_RX.test(valueClass) || isTabularTypeMetaValue) &&
                !hasNonKpiDescendant(valueEl.children)
              ) {
                let flatSizeToken = null;
                let reportStart = valueOpening?.start ?? 0;

                if (isTabularTypeMetaValue) {
                  flatSizeToken = 'type-meta';
                } else if (
                  TEXT_XS_RX.test(valueClass) &&
                  !DESKTOP_KPI_STEP_UP_RX.test(valueClass) &&
                  (hasKpiSignal || isDesktopSummaryTile)
                ) {
                  flatSizeToken = 'text-xs';
                } else if (
                  !ctx.inButtonAncestor &&
                  (hasKpiSignal || isDesktopSummaryTile) &&
                  TEXT_SM_RX.test(valueClass) &&
                  BOLD_OR_SEMIBOLD_RX.test(valueClass) &&
                  !DESKTOP_KPI_SM_STEP_UP_RX.test(valueClass)
                ) {
                  flatSizeToken = 'text-sm';
                } else if (!ctx.inButtonAncestor && hasKpiSignal) {
                  const nestedSpan = findFlatKpiSpanChild(valueEl, localBindings);
                  if (nestedSpan) {
                    flatSizeToken = nestedSpan.sizeToken;
                    reportStart = nestedSpan.start;
                  }
                }

                if (flatSizeToken) {
                  if (!reportedFlatKpiValues.has(reportStart)) {
                    reportedFlatKpiValues.add(reportStart);
                    const valueLine = getLineNumber(lineStarts, reportStart);
                    violations.push(
                      `${normalizedRel}:${valueLine}: <${valueTag}> pairs a ${flatSizeToken} KPI value with a type-label header (use type-kpi-value, KpiTile, InlineMetricStrip, or sm:text-base)`,
                    );
                  }
                  continue;
                }
              }
            }

            if (!ctx.inButtonAncestor) {
              const nestedWrapperHit = findFlatKpiInNestedWrapper(valueEl, localBindings);
              if (nestedWrapperHit && !reportedFlatKpiValues.has(nestedWrapperHit.start)) {
                reportedFlatKpiValues.add(nestedWrapperHit.start);
                const valueLine = getLineNumber(lineStarts, nestedWrapperHit.start);
                violations.push(
                  `${normalizedRel}:${valueLine}: <${nestedWrapperHit.tagName}> inside a nested flex/grid wrapper pairs a ${nestedWrapperHit.sizeToken} KPI value with a type-label header (use type-kpi-value, KpiTile, InlineMetricStrip, or sm:text-base)`,
                );
              }
            }
            continue;
          }

          if (ctx.inButtonAncestor) continue;
          if (!KPI_LABEL_TAGS.has(labelTag) || !KPI_VALUE_TAGS.has(valueTag)) continue;

          // Explicit text-xs, text-sm, or tabular type-meta summary value paired with a type-meta label outside inherited text-xs containers
          if (
            !ctx.inTextXsKpiContainer &&
            (labelTag === 'div' || labelTag === 'dt' || labelTag === 'p') &&
            (valueTag === 'div' || valueTag === 'dd' || valueTag === 'p') &&
            TYPE_META_RX.test(labelClass) &&
            !hasNonKpiDescendant(valueEl.children)
          ) {
            const hasKpiSignal = KPI_VALUE_SIGNAL_RX.test(valueClass) || ctx.inMonoKpiContainer;
            let flatMetaToken = null;
            if (
              TEXT_XS_RX.test(valueClass) &&
              BOLD_OR_SEMIBOLD_RX.test(valueClass) &&
              (!ctx.inMobileOnlyAncestor || hasKpiSignal) &&
              !DESKTOP_KPI_STEP_UP_RX.test(valueClass) &&
              !KPI_VALUE_EXEMPT_CLASS_RX.test(valueClass)
            ) {
              flatMetaToken = 'text-xs bold';
            } else if (
              TEXT_SM_RX.test(valueClass) &&
              BOLD_OR_SEMIBOLD_RX.test(valueClass) &&
              hasKpiSignal &&
              !DESKTOP_KPI_SM_STEP_UP_RX.test(valueClass) &&
              !KPI_VALUE_EXEMPT_CLASS_RX.test(valueClass)
            ) {
              flatMetaToken = 'text-sm bold';
            } else if (
              !isHorizontalFlexRow &&
              !INLINE_FLEX_ROW_RX.test(labelClass) &&
              !INLINE_FLEX_ROW_RX.test(valueClass) &&
              TYPE_META_RX.test(valueClass) &&
              KPI_VALUE_SIGNAL_RX.test(valueClass) &&
              BOLD_OR_SEMIBOLD_RX.test(labelClass) &&
              !KPI_VALUE_SIGNAL_RX.test(labelClass) &&
              !ctx.inMobileOnlyAncestor &&
              !DESKTOP_KPI_STEP_UP_RX.test(valueClass) &&
              !KPI_VALUE_EXEMPT_NON_META_CLASS_RX.test(valueClass)
            ) {
              flatMetaToken = 'type-meta';
            }
            if (flatMetaToken) {
              const valueStart = valueOpening?.start ?? 0;
              if (!reportedFlatKpiValues.has(valueStart)) {
                reportedFlatKpiValues.add(valueStart);
                const valueLine = getLineNumber(lineStarts, valueStart);
                violations.push(
                  `${normalizedRel}:${valueLine}: <${valueTag}> pairs a ${flatMetaToken} tabular KPI value with a type-meta label (use type-label + type-kpi-value or InlineMetricStrip)`,
                );
              }
              continue;
            }
          }

          // Compact breakdown tile: text-xs flex header row with <span> children followed by a text-xs bold mono value
          if (
            labelTag === 'div' &&
            valueTag === 'div' &&
            TEXT_XS_RX.test(labelClass) &&
            /\bflex\b/.test(labelClass) &&
            !hasNonKpiDescendant(labelEl.children) &&
            (labelEl.children ?? []).some(
              (kid) =>
                kid.type === 'JSXElement' &&
                kid.openingElement?.name?.type === 'JSXIdentifier' &&
                kid.openingElement.name.name === 'span',
            ) &&
            TEXT_XS_RX.test(valueClass) &&
            KPI_VALUE_SIGNAL_RX.test(valueClass) &&
            BOLD_OR_SEMIBOLD_RX.test(valueClass) &&
            !DESKTOP_KPI_STEP_UP_RX.test(valueClass) &&
            !KPI_VALUE_EXEMPT_CLASS_RX.test(valueClass) &&
            !hasNonKpiDescendant(valueEl.children)
          ) {
            const valueStart = valueOpening?.start ?? 0;
            if (!reportedFlatKpiValues.has(valueStart)) {
              reportedFlatKpiValues.add(valueStart);
              const valueLine = getLineNumber(lineStarts, valueStart);
              violations.push(
                `${normalizedRel}:${valueLine}: <${valueTag}> pairs a text-xs KPI value with a text-xs tile header (use type-label + type-kpi-value or InlineMetricStrip)`,
              );
            }
          }
        }

        if (!ctx.inTextXsKpiContainer) return;

        // 1. type-meta label paired with inherited text-xs bold value inside a text-xs mono/tabular container
        for (let i = 0; i < jsxChildren.length - 1; i += 1) {
          const labelEl = jsxChildren[i];
          const valueEl = jsxChildren[i + 1];
          const labelOpening = labelEl.openingElement;
          const valueOpening = valueEl.openingElement;
          const labelTag =
            labelOpening?.name?.type === 'JSXIdentifier' ? labelOpening.name.name : '';
          const valueTag =
            valueOpening?.name?.type === 'JSXIdentifier' ? valueOpening.name.name : '';
          if (!KPI_LABEL_TAGS.has(labelTag) || !KPI_VALUE_TAGS.has(valueTag)) continue;

          const labelClass = getJsxClassNameText(labelOpening, localBindings);
          if (!TYPE_META_RX.test(labelClass)) continue;

          const valueClass = getJsxClassNameText(valueOpening, localBindings);
          if (
            !BOLD_OR_SEMIBOLD_RX.test(valueClass) ||
            EXPLICIT_STEPPED_VALUE_SIZE_RX.test(valueClass) ||
            KPI_VALUE_EXEMPT_CLASS_RX.test(valueClass) ||
            hasNonKpiDescendant(valueEl.children)
          ) {
            continue;
          }

          const valueStart = valueOpening?.start ?? 0;
          if (!reportedFlatKpiValues.has(valueStart)) {
            reportedFlatKpiValues.add(valueStart);
            const valueLine = getLineNumber(lineStarts, valueStart);
            violations.push(
              `${normalizedRel}:${valueLine}: <${valueTag}> pairs an inherited text-xs bold KPI value with a type-meta label (use type-label + type-kpi-value or InlineMetricStrip)`,
            );
          }
        }

        // 2. Inline <span> label-value siblings inside a text-xs mono/tabular container
        if (node.type === 'JSXElement' && jsxChildren.length === 2) {
          const parentOpening = node.openingElement;
          const parentTag =
            parentOpening?.name?.type === 'JSXIdentifier' ? parentOpening.name.name : '';
          if (parentTag === 'div' && !hasNonKpiDescendant(node.children)) {
            const parentClass = getJsxClassNameText(parentOpening, localBindings);
            if (!EXPLICIT_STEPPED_VALUE_SIZE_RX.test(parentClass)) {
              const [labelEl, valueEl] = jsxChildren;
              const labelOpening = labelEl.openingElement;
              const valueOpening = valueEl.openingElement;
              const labelTag =
                labelOpening?.name?.type === 'JSXIdentifier' ? labelOpening.name.name : '';
              const valueTag =
                valueOpening?.name?.type === 'JSXIdentifier' ? valueOpening.name.name : '';
              if (labelTag === 'span' && valueTag === 'span') {
                const labelText = getStaticJsxText(labelEl).trim();
                const labelClass = getJsxClassNameText(labelOpening, localBindings);
                const valueClass = getJsxClassNameText(valueOpening, localBindings);
                if (
                  labelText.endsWith(':') &&
                  !KPI_VALUE_EXEMPT_CLASS_RX.test(labelClass) &&
                  BOLD_OR_SEMIBOLD_RX.test(valueClass) &&
                  !EXPLICIT_STEPPED_VALUE_SIZE_RX.test(valueClass) &&
                  !KPI_VALUE_EXEMPT_CLASS_RX.test(valueClass) &&
                  !hasNonKpiDescendant(valueEl.children)
                ) {
                  const valueStart = valueOpening?.start ?? 0;
                  if (!reportedFlatKpiValues.has(valueStart)) {
                    reportedFlatKpiValues.add(valueStart);
                    const valueLine = getLineNumber(lineStarts, valueStart);
                    violations.push(
                      `${normalizedRel}:${valueLine}: inline <span> KPI label-value pair inherits text-xs container scale (use InlineMetricStrip size="summary" or type-label + type-kpi-value)`,
                    );
                  }
                }
              }
            }
          }
        }
      },
    );
  }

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
