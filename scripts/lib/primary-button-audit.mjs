import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseSync } from 'oxc-parser';
import {
  buildLineStarts,
  collectLocalStringBindings,
  collectNonTestSourceFiles,
  collectStringSegments,
  getLineNumber,
  walkAst,
} from './ast-audit-helpers.mjs';

const EXEMPT_FILES = new Set(['src/components/ui/PrimaryButton.tsx']);

const AUDITED_BUTTON_TAGS = new Set(['button', 'ToggleButton', 'DisclosureButton', 'IconButton']);
const CANONICAL_ACTION_BUTTON_TAGS = new Set(['PrimaryButton', 'ActionButton']);
const TOGGLE_WRAPPER_TAGS = new Set(['ToggleButton', 'DisclosureButton']);

const TOGGLE_TAB_RADIO_ATTRS = new Set(['aria-pressed', 'aria-selected', 'aria-checked']);
const TOGGLE_TAB_RADIO_ROLES = new Set(['tab', 'radio', 'option']);

const VARIANT_PREFIX_PATTERN =
  '(?:(?:sm|md|lg|xl|2xl|dark|focus|focus-visible|desktop-shell|compact-shell|short-viewport):)*';

// Solid emerald fills (excluding hover: variants and translucent tints like bg-emerald-500/15)
const BG_EMERALD_400_RX = new RegExp(`(?:^|\\s)${VARIANT_PREFIX_PATTERN}bg-emerald-400(?=\\s|$)`);
const BG_EMERALD_500_RX = new RegExp(`(?:^|\\s)${VARIANT_PREFIX_PATTERN}bg-emerald-500(?=\\s|$)`);
const BG_EMERALD_600_RX = new RegExp(`(?:^|\\s)${VARIANT_PREFIX_PATTERN}bg-emerald-600(?=\\s|$)`);
const BG_EMERALD_700_RX = new RegExp(`(?:^|\\s)${VARIANT_PREFIX_PATTERN}bg-emerald-700(?=\\s|$)`);
const SOLID_EMERALD_RX = new RegExp(
  `(?:^|\\s)${VARIANT_PREFIX_PATTERN}bg-emerald-(?:400|500|600|700)(?=\\s|$)`,
);
const SOLID_SEMANTIC_ACTION_RX = new RegExp(
  `(?:^|\\s)${VARIANT_PREFIX_PATTERN}bg-(rose|sky|amber)-(?:400|500|600|700|800)(?=\\s|$)`,
);
const TEXT_WHITE_RX = new RegExp(`(?:^|\\s)${VARIANT_PREFIX_PATTERN}text-white(?=\\s|$)`);
const DARK_TEXT_SLATE_950_RX = /(?:^|\s)(?:dark:)?text-slate-950(?=\s|$)/;
const NON_STATE_VARIANT_PREFIX_PATTERN =
  '(?:(?:sm|md|lg|xl|2xl|dark|desktop-shell|compact-shell|short-viewport):)*';
const COLOR_SCALE_NAMES =
  '(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)';
const RESTING_BG_COLOR_OVERRIDE_RX = new RegExp(
  `^${NON_STATE_VARIANT_PREFIX_PATTERN}bg-(?:transparent|current|black|white|${COLOR_SCALE_NAMES}-\\d+(?:/\\d+)?|\\[[^\\]]+\\])$`,
);
const RESTING_TEXT_COLOR_OVERRIDE_RX = new RegExp(
  `^${NON_STATE_VARIANT_PREFIX_PATTERN}text-(?:transparent|current|inherit|black|white|${COLOR_SCALE_NAMES}-\\d+(?:/\\d+)?|\\[(?:#|rgb|hsl|oklch)[^\\]]+\\])$`,
);

const SEMANTIC_VARIANT_BY_HUE = {
  rose: 'danger',
  amber: 'warning',
  sky: 'info',
};

function getButtonClassification(openingElement) {
  let isToggleTabOrRadio = false;
  let isSwitch = false;
  let isNavCurrent = false;
  let isPitchMarker = false;

  for (const attr of openingElement.attributes ?? []) {
    if (attr.type === 'JSXSpreadAttribute') {
      if (
        attr.argument?.type === 'CallExpression' &&
        attr.argument.callee?.type === 'Identifier' &&
        /getTabProps/i.test(attr.argument.callee.name)
      ) {
        isToggleTabOrRadio = true;
      }
      continue;
    }
    if (attr.type !== 'JSXAttribute' || attr.name?.type !== 'JSXIdentifier') continue;
    const name = attr.name.name;
    if (name === 'aria-current') {
      isNavCurrent = true;
    } else if (name === 'data-pitch-slot-id') {
      isPitchMarker = true;
    } else if (
      name === 'role' &&
      attr.value?.type === 'Literal' &&
      typeof attr.value.value === 'string'
    ) {
      if (attr.value.value === 'switch') {
        isSwitch = true;
      } else if (TOGGLE_TAB_RADIO_ROLES.has(attr.value.value)) {
        isToggleTabOrRadio = true;
      }
    } else if (TOGGLE_TAB_RADIO_ATTRS.has(name)) {
      isToggleTabOrRadio = true;
    }
  }

  return {
    isSwitch,
    isNavCurrent,
    isPitchMarker,
    isToggleTabOrRadio: isToggleTabOrRadio && !isSwitch,
  };
}

function getPropertyKeyName(propNode) {
  if (!propNode || propNode.computed) return null;
  if (propNode.key?.type === 'Identifier') return propNode.key.name;
  if (propNode.key?.type === 'Literal' && typeof propNode.key.value === 'string') {
    return propNode.key.value;
  }
  return null;
}

function collectPropertyValues(node, propName, out, bindings, visited) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) {
    let matched = false;
    for (const item of node) {
      if (collectPropertyValues(item, propName, out, bindings, visited)) matched = true;
    }
    return matched;
  }
  if (node.type === 'Identifier' && bindings?.has(node.name) && !visited.has(node.name)) {
    visited.add(node.name);
    let matched = false;
    for (const expr of bindings.get(node.name)) {
      if (collectPropertyValues(expr, propName, out, bindings, visited)) matched = true;
    }
    return matched;
  }
  if (node.type === 'MemberExpression' && node.computed) {
    return collectPropertyValues(node.object, propName, out, bindings, visited);
  }
  if (node.type === 'ObjectExpression') {
    let matched = false;
    for (const prop of node.properties ?? []) {
      if (prop.type !== 'Property' && prop.type !== 'ObjectProperty') continue;
      if (getPropertyKeyName(prop) === propName) {
        collectStringSegments(prop.value, out, bindings, new Set(visited));
        matched = true;
      } else if (prop.value?.type === 'ObjectExpression') {
        if (collectPropertyValues(prop.value, propName, out, bindings, visited)) {
          matched = true;
        }
      }
    }
    return matched;
  }
  return false;
}

function collectButtonClassSegments(node, out, bindings, visited = new Set()) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectButtonClassSegments(item, out, bindings, visited);
    return;
  }
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.property?.type === 'Identifier' &&
    bindings
  ) {
    const matched = collectPropertyValues(
      node.object,
      node.property.name,
      out,
      bindings,
      new Set(visited),
    );
    if (matched) return;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    out.push({ text: node.value, offset: node.start ?? 0 });
    return;
  }
  if (node.type === 'TemplateElement') {
    const text = node.value?.cooked ?? node.value?.raw ?? '';
    out.push({ text, offset: node.start ?? 0 });
    return;
  }
  if (
    node.type === 'Identifier' &&
    bindings &&
    bindings.has(node.name) &&
    !visited.has(node.name)
  ) {
    visited.add(node.name);
    for (const expr of bindings.get(node.name)) {
      collectButtonClassSegments(expr, out, bindings, visited);
    }
    return;
  }
  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
    const value = node[key];
    if (value && typeof value === 'object') {
      collectButtonClassSegments(value, out, bindings, visited);
    }
  }
}

/**
 * Parses a single TSX file into an AST and enforces R539/R647 button hierarchy rules:
 * 1. Rejects solid emerald fills (`bg-emerald-400|500|600|700`) on toggle, tab, and
 *    radio `<button>` elements so solid emerald stays reserved for primary CTAs.
 * 2. Rejects raw `<button>` elements using non-canonical primary emerald styles
 *    (`bg-emerald-400`, `bg-emerald-600`, `bg-emerald-700`, or `bg-emerald-500`
 *    paired with `text-white`) outside `PrimaryButton.tsx`.
 * 3. Rejects raw solid `bg-rose-*`, `bg-sky-*`, and `bg-amber-*` action `<button>`
 *    elements outside `PrimaryButton.tsx`.
 * Toggle switches (`role="switch"`), active nav items (`aria-current`), and pitch
 * markers (`data-pitch-slot-id`) remain exempt.
 */
export function scanPrimaryButtons(relPath, sourceText) {
  const normalizedRel = relPath.replace(/\\/g, '/');
  if (EXEMPT_FILES.has(normalizedRel)) {
    return { violations: [] };
  }

  const lineStarts = buildLineStarts(sourceText);
  const parsed = parseSync(normalizedRel, sourceText);
  const violations = [];
  if (parsed.errors && parsed.errors.length > 0) {
    violations.push(`${normalizedRel}: AST parse error (${parsed.errors[0].message})`);
    return { violations };
  }

  const localBindings = collectLocalStringBindings(parsed.program);

  walkAst(parsed.program, (node) => {
    if (node.type !== 'JSXOpeningElement') return;
    const tagName = node.name?.type === 'JSXIdentifier' ? node.name.name : '';
    const isCanonicalActionButton = CANONICAL_ACTION_BUTTON_TAGS.has(tagName);
    if (!AUDITED_BUTTON_TAGS.has(tagName) && !isCanonicalActionButton) return;

    const classAttr = (node.attributes ?? []).find(
      (attr) =>
        attr.type === 'JSXAttribute' &&
        attr.name?.type === 'JSXIdentifier' &&
        attr.name.name === 'className',
    );
    if (!classAttr || !classAttr.value) return;

    const segments = [];
    collectButtonClassSegments(classAttr.value, segments, localBindings, new Set());
    const combined = segments.map((segment) => segment.text).join(' ');
    const lineNo = getLineNumber(lineStarts, node.start ?? 0);

    if (isCanonicalActionButton) {
      const restingOverrides = combined
        .split(/\s+/)
        .filter(
          (token) =>
            token.length > 0 &&
            (RESTING_BG_COLOR_OVERRIDE_RX.test(token) ||
              RESTING_TEXT_COLOR_OVERRIDE_RX.test(token)),
        );
      if (restingOverrides.length > 0) {
        const uniqueOverrides = [...new Set(restingOverrides)];
        violations.push(
          `${normalizedRel}:${lineNo}: <${tagName}> overrides variant color at rest (${uniqueOverrides.join(', ')}); use a canonical variant, state-scoped classes (e.g. disabled:*), or a separate <button> instead`,
        );
      }
      return;
    }

    const classification = getButtonClassification(node);
    if (classification.isSwitch || classification.isNavCurrent || classification.isPitchMarker) {
      return;
    }

    const isToggleControl = classification.isToggleTabOrRadio || TOGGLE_WRAPPER_TAGS.has(tagName);

    if (isToggleControl) {
      const solidEmeraldMatch = combined.match(SOLID_EMERALD_RX);
      if (solidEmeraldMatch) {
        violations.push(
          `${normalizedRel}:${lineNo}: toggle/tab/radio <${tagName}> uses solid emerald (${solidEmeraldMatch[0].trim()}); use translucent bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 instead`,
        );
      }
      const solidSemanticMatch = combined.match(SOLID_SEMANTIC_ACTION_RX);
      if (solidSemanticMatch) {
        const hue = solidSemanticMatch[1];
        violations.push(
          `${normalizedRel}:${lineNo}: toggle/tab/radio <${tagName}> uses solid ${solidSemanticMatch[0].trim()}; use translucent bg-${hue}-500/15 border-${hue}-500/40 instead`,
        );
      }
      return;
    }

    if (BG_EMERALD_400_RX.test(combined)) {
      violations.push(
        `${normalizedRel}:${lineNo}: <${tagName}> uses bg-emerald-400; use <PrimaryButton> instead`,
      );
    }
    if (BG_EMERALD_600_RX.test(combined)) {
      violations.push(
        `${normalizedRel}:${lineNo}: <${tagName}> uses bg-emerald-600; use <PrimaryButton> instead`,
      );
    }
    if (BG_EMERALD_700_RX.test(combined)) {
      violations.push(
        `${normalizedRel}:${lineNo}: <${tagName}> uses bg-emerald-700; use <PrimaryButton> instead`,
      );
    }
    if (
      BG_EMERALD_500_RX.test(combined) &&
      TEXT_WHITE_RX.test(combined) &&
      !DARK_TEXT_SLATE_950_RX.test(combined)
    ) {
      violations.push(
        `${normalizedRel}:${lineNo}: <${tagName}> uses bg-emerald-500 with text-white; use <PrimaryButton> instead`,
      );
    }

    const semanticMatch = combined.match(SOLID_SEMANTIC_ACTION_RX);
    if (semanticMatch) {
      const hue = semanticMatch[1];
      const variant = SEMANTIC_VARIANT_BY_HUE[hue];
      violations.push(
        `${normalizedRel}:${lineNo}: <${tagName}> uses solid ${semanticMatch[0].trim()}; use <ActionButton variant="${variant}"> (or <PrimaryButton variant="${variant}">) instead`,
      );
    }
  });

  return { violations };
}

export function runPrimaryButtonAudit({ repoRoot = process.cwd() } = {}) {
  const componentsDir = join(repoRoot, 'src', 'components');
  const files = collectNonTestSourceFiles(componentsDir, /\.tsx$/);
  const violations = [];

  for (const absPath of files) {
    const relPath = relative(repoRoot, absPath).replace(/\\/g, '/');
    const sourceText = readFileSync(absPath, 'utf8');
    const result = scanPrimaryButtons(relPath, sourceText);
    violations.push(...result.violations);
  }

  return {
    scannedFiles: files.length,
    violations,
  };
}

const ASK_ANALYST_EXEMPT_PREFIXES = ['src/components/mobile/'];
const ASK_ANALYST_EXEMPT_FILES = new Set(['src/components/shell/MobileClubHome.tsx']);
const ASK_ANALYST_BUTTON_TAGS = new Set(['button', 'PrimaryButton', 'ActionButton']);
const ASK_ANALYST_HANDLER_RX = /^(?:onAskAnalyst|handleAskAnalyst|handleAuditTactic)/i;
const ASK_ANALYST_LABEL_RX =
  /\b(?:Ask Analyst|Audit\s+.+\s+in\s+Analyst|AI Season Story|Scout Raid Targets)\b/i;
const ASK_ANALYST_SKY_BG_RX = /\bbg-sky-(?:400|500)\/\d+\b/;
const ASK_ANALYST_SKY_BORDER_RX = /\bborder-sky-\d+(?:\/\d+)?\b/;
const ASK_ANALYST_SKY_TEXT_RX = /\btext-sky-\d+\b/;
const ASK_ANALYST_NON_INFO_TONE_RX =
  /\b(?:(?:hover|focus|focus-visible):)*(?:bg|border|text|ring)-(?:emerald|amber|rose)-\d+(?:\/\d+)?\b|\bbg-slate-(?:800|900|950)(?:\/\d+)?\b/;

function collectJsxLabelText(children) {
  const parts = [];
  walkAst(children, (child) => {
    if (child.type === 'JSXText') {
      parts.push(child.value ?? '');
    } else if (child.type === 'Literal' && typeof child.value === 'string') {
      parts.push(child.value);
    } else if (child.type === 'TemplateElement') {
      parts.push(child.value?.cooked ?? child.value?.raw ?? '');
    }
  });
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function hasAskAnalystHandler(openingElement) {
  const onClickAttr = (openingElement.attributes ?? []).find(
    (attr) =>
      attr.type === 'JSXAttribute' &&
      attr.name?.type === 'JSXIdentifier' &&
      attr.name.name === 'onClick',
  );
  if (!onClickAttr || !onClickAttr.value) return false;
  let matched = false;
  walkAst(onClickAttr.value, (node) => {
    if (matched) return;
    if (node.type === 'Identifier' && ASK_ANALYST_HANDLER_RX.test(node.name)) {
      matched = true;
    }
  });
  return matched;
}

function isStaticDisabledFallbackButton(openingElement) {
  return (openingElement.attributes ?? []).some(
    (attr) =>
      attr.type === 'JSXAttribute' &&
      attr.name?.type === 'JSXIdentifier' &&
      attr.name.name === 'disabled' &&
      attr.value === null,
  );
}

/**
 * Parses a single TSX file into an AST and enforces the R937 Ask Analyst CTA
 * visual hierarchy rule across desktop components:
 * - `<PrimaryButton>` / `<ActionButton>` Analyst triggers must set `variant="info"`.
 * - Raw `<button>` Analyst triggers must use canonical translucent `sky` styling
 *   (`border-sky-500/40 bg-sky-500/15 text-sky-200`) without emerald, amber, rose,
 *   or dark slate fill overrides.
 * Mobile-shell triggers (`src/components/mobile/`) and static `disabled` fallback
 * buttons remain explicitly exempt.
 */
export function scanAskAnalystCtas(relPath, sourceText) {
  const normalizedRel = relPath.replace(/\\/g, '/');
  if (
    EXEMPT_FILES.has(normalizedRel) ||
    ASK_ANALYST_EXEMPT_FILES.has(normalizedRel) ||
    ASK_ANALYST_EXEMPT_PREFIXES.some((prefix) => normalizedRel.startsWith(prefix))
  ) {
    return { violations: [] };
  }

  const lineStarts = buildLineStarts(sourceText);
  const parsed = parseSync(normalizedRel, sourceText);
  const violations = [];
  if (parsed.errors && parsed.errors.length > 0) {
    violations.push(`${normalizedRel}: AST parse error (${parsed.errors[0].message})`);
    return { violations };
  }

  const localBindings = collectLocalStringBindings(parsed.program);

  walkAst(parsed.program, (node) => {
    if (node.type !== 'JSXElement') return;
    const opening = node.openingElement;
    if (!opening || opening.name?.type !== 'JSXIdentifier') return;
    const tagName = opening.name.name;
    if (!ASK_ANALYST_BUTTON_TAGS.has(tagName)) return;
    if (isStaticDisabledFallbackButton(opening)) return;

    const labelText = collectJsxLabelText(node.children ?? []);
    const isAskAnalystTrigger =
      hasAskAnalystHandler(opening) || ASK_ANALYST_LABEL_RX.test(labelText);
    if (!isAskAnalystTrigger) return;

    const lineNo = getLineNumber(lineStarts, opening.start ?? 0);

    if (CANONICAL_ACTION_BUTTON_TAGS.has(tagName)) {
      const variantAttr = (opening.attributes ?? []).find(
        (attr) =>
          attr.type === 'JSXAttribute' &&
          attr.name?.type === 'JSXIdentifier' &&
          attr.name.name === 'variant',
      );
      const isInfoVariant =
        variantAttr?.value?.type === 'Literal' && variantAttr.value.value === 'info';
      if (!isInfoVariant) {
        violations.push(
          `${normalizedRel}:${lineNo}: Ask Analyst <${tagName}> must use variant="info"`,
        );
      }
      return;
    }

    const classAttr = (opening.attributes ?? []).find(
      (attr) =>
        attr.type === 'JSXAttribute' &&
        attr.name?.type === 'JSXIdentifier' &&
        attr.name.name === 'className',
    );
    const segments = [];
    if (classAttr?.value) {
      collectButtonClassSegments(classAttr.value, segments, localBindings, new Set());
    }
    const combined = segments.map((segment) => segment.text).join(' ');

    const hasCanonicalSky =
      ASK_ANALYST_SKY_BG_RX.test(combined) &&
      ASK_ANALYST_SKY_BORDER_RX.test(combined) &&
      ASK_ANALYST_SKY_TEXT_RX.test(combined);
    const nonInfoMatch = combined.match(ASK_ANALYST_NON_INFO_TONE_RX);

    if (!hasCanonicalSky || nonInfoMatch) {
      const detail = nonInfoMatch
        ? `uses non-info token (${nonInfoMatch[0].trim()})`
        : 'missing canonical translucent sky tokens (border-sky-500/40 bg-sky-500/15 text-sky-200)';
      violations.push(
        `${normalizedRel}:${lineNo}: Ask Analyst <button> ${detail}; use canonical translucent sky styling or <PrimaryButton variant="info">`,
      );
    }
  });

  return { violations };
}

export function runAskAnalystCtaAudit({ repoRoot = process.cwd() } = {}) {
  const componentsDir = join(repoRoot, 'src', 'components');
  const files = collectNonTestSourceFiles(componentsDir, /\.tsx$/);
  const violations = [];

  for (const absPath of files) {
    const relPath = relative(repoRoot, absPath).replace(/\\/g, '/');
    const sourceText = readFileSync(absPath, 'utf8');
    const result = scanAskAnalystCtas(relPath, sourceText);
    violations.push(...result.violations);
  }

  return {
    scannedFiles: files.length,
    violations,
  };
}
