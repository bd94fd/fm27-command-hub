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

const TOGGLE_OR_TAB_ATTRS = new Set([
  'aria-pressed',
  'aria-checked',
  'aria-selected',
  'aria-current',
]);

const TOGGLE_OR_TAB_ROLES = new Set(['tab', 'radio', 'switch', 'option']);

const VARIANT_PREFIX_PATTERN =
  '(?:(?:sm|md|lg|xl|2xl|dark|focus|focus-visible|desktop-shell|compact-shell|short-viewport):)*';

// Solid bg-emerald-400 or bg-emerald-700 (excluding hover: variants and translucent tints like bg-emerald-400/20)
const BG_EMERALD_400_RX = new RegExp(`(?:^|\\s)${VARIANT_PREFIX_PATTERN}bg-emerald-400(?=\\s|$)`);
const BG_EMERALD_700_RX = new RegExp(`(?:^|\\s)${VARIANT_PREFIX_PATTERN}bg-emerald-700(?=\\s|$)`);
const BG_EMERALD_500_RX = new RegExp(`(?:^|\\s)${VARIANT_PREFIX_PATTERN}bg-emerald-500(?=\\s|$)`);
const TEXT_WHITE_RX = new RegExp(`(?:^|\\s)${VARIANT_PREFIX_PATTERN}text-white(?=\\s|$)`);
const DARK_TEXT_SLATE_950_RX = /(?:^|\s)(?:dark:)?text-slate-950(?=\s|$)/;

function isToggleOrTabButton(openingElement) {
  for (const attr of openingElement.attributes ?? []) {
    if (attr.type === 'JSXSpreadAttribute') {
      if (
        attr.argument?.type === 'CallExpression' &&
        attr.argument.callee?.type === 'Identifier' &&
        /getTabProps/i.test(attr.argument.callee.name)
      ) {
        return true;
      }
      continue;
    }
    if (attr.type !== 'JSXAttribute' || attr.name?.type !== 'JSXIdentifier') continue;
    const name = attr.name.name;
    if (TOGGLE_OR_TAB_ATTRS.has(name)) {
      return true;
    }
    if (
      name === 'role' &&
      attr.value?.type === 'Literal' &&
      typeof attr.value.value === 'string' &&
      TOGGLE_OR_TAB_ROLES.has(attr.value.value)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Parses a single TSX file into an AST and rejects raw `<button>` elements
 * using non-canonical primary emerald styles (`bg-emerald-400`, `bg-emerald-700`,
 * or `bg-emerald-500` paired with `text-white`) outside `PrimaryButton.tsx`.
 * Toggle, tab, radio, switch, and active nav-item pills are exempt.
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
    if (tagName !== 'button') return;
    if (isToggleOrTabButton(node)) return;

    const classAttr = (node.attributes ?? []).find(
      (attr) =>
        attr.type === 'JSXAttribute' &&
        attr.name?.type === 'JSXIdentifier' &&
        attr.name.name === 'className',
    );
    if (!classAttr || !classAttr.value) return;

    const segments = [];
    collectStringSegments(classAttr.value, segments, localBindings, new Set());
    const combined = segments.map((segment) => segment.text).join(' ');
    const lineNo = getLineNumber(lineStarts, node.start ?? 0);

    if (BG_EMERALD_400_RX.test(combined)) {
      violations.push(
        `${normalizedRel}:${lineNo}: raw <button> uses bg-emerald-400; use <PrimaryButton> instead`,
      );
    }
    if (BG_EMERALD_700_RX.test(combined)) {
      violations.push(
        `${normalizedRel}:${lineNo}: raw <button> uses bg-emerald-700; use <PrimaryButton> instead`,
      );
    }
    if (
      BG_EMERALD_500_RX.test(combined) &&
      TEXT_WHITE_RX.test(combined) &&
      !DARK_TEXT_SLATE_950_RX.test(combined)
    ) {
      violations.push(
        `${normalizedRel}:${lineNo}: raw <button> uses bg-emerald-500 with text-white; use <PrimaryButton> instead`,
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
