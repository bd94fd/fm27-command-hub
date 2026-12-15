import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('form controls in CommandPaletteModal, AttributesTab, KnowledgeBasePanel, Fm27BinaryCalibrationLab, and CalibrationGovernanceTab have programmatic accessible labels', () => {
  // 1. CommandPaletteModal search input
  const paletteSrc = readFileSync(
    new URL('../components/CommandPaletteModal.tsx', import.meta.url),
    'utf8'
  );
  const paletteInput = paletteSrc.match(/<input[\s\S]*?value=\{query\}[\s\S]*?\/>/);
  assert.ok(paletteInput, 'Expected search input in CommandPaletteModal.tsx');
  assert.match(paletteInput[0], /\baria-label="Search players, staff, tabs, or status"/);
  assert.match(paletteInput[0], /\bid="[^"]+"/);
  assert.match(paletteInput[0], /\bname="[^"]+"/);

  // 2. AttributesTab IP/OOP role highlight selects associated via useId()
  const attrSrc = readFileSync(
    new URL('../components/player-detail/AttributesTab.tsx', import.meta.url),
    'utf8'
  );
  assert.match(attrSrc, /\buseId\(/, 'Expected useId() in AttributesTab.tsx');
  assert.match(attrSrc, /htmlFor=\{ipRoleSelectId\}/);
  assert.match(attrSrc, /<select[\s\S]*?id=\{ipRoleSelectId\}[\s\S]*?value=\{effectiveIpRole\}/);
  assert.match(attrSrc, /htmlFor=\{oopRoleSelectId\}/);
  assert.match(attrSrc, /<select[\s\S]*?id=\{oopRoleSelectId\}[\s\S]*?value=\{effectiveOopRole\}/);

  // 3. KnowledgeBasePanel mechanics search, accuracy checker, and role search
  const kbSrc = readFileSync(
    new URL('../components/KnowledgeBasePanel.tsx', import.meta.url),
    'utf8'
  );
  const kbMechanicsInput = kbSrc.match(/<input[\s\S]*?value=\{query\}[\s\S]*?\/>/);
  assert.ok(kbMechanicsInput, 'Expected mechanics search input in KnowledgeBasePanel.tsx');
  assert.match(kbMechanicsInput[0], /\baria-label="[^"]+"/);

  const kbAccuracyTextarea = kbSrc.match(/<textarea[\s\S]*?value=\{verifyInput\}[\s\S]*?\/>/);
  assert.ok(kbAccuracyTextarea, 'Expected accuracy-checker textarea in KnowledgeBasePanel.tsx');
  assert.match(kbAccuracyTextarea[0], /\baria-label="[^"]+"/);

  const kbRoleInput = kbSrc.match(/<input[\s\S]*?value=\{roleSearch\}[\s\S]*?\/>/);
  assert.ok(kbRoleInput, 'Expected role search input in KnowledgeBasePanel.tsx');
  assert.match(kbRoleInput[0], /\baria-label="[^"]+"/);

  // 4. Fm27BinaryCalibrationLab team-instruction binder selects
  const calLabSrc = readFileSync(
    new URL('../components/Fm27BinaryCalibrationLab.tsx', import.meta.url),
    'utf8'
  );
  for (const stateVar of ['tiBindPhase', 'tiBindCategory', 'tiBindLabel', 'tiBindMatchType']) {
    const selectTag = calLabSrc.match(
      new RegExp(`<select[^>]*value=\\{${stateVar}\\}[^>]*>`, 's')
    );
    assert.ok(selectTag, `Expected <select> bound to ${stateVar} in Fm27BinaryCalibrationLab.tsx`);
    assert.match(
      selectTag[0],
      /\baria-label="[^"]+"/,
      `Missing aria-label on ${stateVar} <select> in Fm27BinaryCalibrationLab.tsx`
    );
  }

  // 5. CalibrationGovernanceTab JSON dictionary textarea
  const govSrc = readFileSync(
    new URL('../components/calibration/CalibrationGovernanceTab.tsx', import.meta.url),
    'utf8'
  );
  const govTextarea = govSrc.match(/<textarea[\s\S]*?value=\{importJsonText\}[\s\S]*?\/>/);
  assert.ok(govTextarea, 'Expected JSON dictionary textarea in CalibrationGovernanceTab.tsx');
  assert.match(govTextarea[0], /\baria-label="[^"]+"/);
});

interface ParsedFormControlTag {
  tagName: 'input' | 'select' | 'textarea';
  openingTag: string;
  startIndex: number;
  line: number;
}

function extractInteractiveFormControls(source: string): ParsedFormControlTag[] {
  const results: ParsedFormControlTag[] = [];
  const tagRegex = /<(input|select|textarea)(?=[\s/>])/g;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(source)) !== null) {
    const startIndex = match.index;
    const tagName = match[1] as 'input' | 'select' | 'textarea';
    let i = startIndex + match[0].length;
    let braceDepth = 0;
    let quote: '"' | "'" | '`' | null = null;

    while (i < source.length) {
      const ch = source[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === '>' && braceDepth === 0) {
        const openingTag = source.slice(startIndex, i + 1);
        if (tagName !== 'input' || !/\btype="hidden"/.test(openingTag)) {
          const line = source.slice(0, startIndex).split('\n').length;
          results.push({ tagName, openingTag, startIndex, line });
        }
        break;
      }
      i += 1;
    }
  }

  return results;
}

function isWrappedInLabel(source: string, index: number): boolean {
  const prefix = source.slice(0, index);
  const labelTokenRegex = /<(\/)?label(?=[\s>])/g;
  let depth = 0;
  let match: RegExpExecArray | null;
  while ((match = labelTokenRegex.exec(prefix)) !== null) {
    if (match[1] === '/') {
      depth = Math.max(0, depth - 1);
    } else {
      depth += 1;
    }
  }
  return depth > 0;
}

function hasProgrammaticAccessibleName(source: string, control: ParsedFormControlTag): boolean {
  const { openingTag, startIndex } = control;

  // 1. aria-label (string literal or non-empty JSX expression)
  if (/\baria-label=(?:"[^"]+"|\{[^}]+\})/.test(openingTag)) {
    return true;
  }

  // 2. aria-labelledby
  if (/\baria-labelledby=(?:"[^"]+"|\{[^}]+\})/.test(openingTag)) {
    return true;
  }

  // 3. Associated <label htmlFor="..."> matching id="..." (string literal or identifier)
  const idMatch = openingTag.match(/\bid=(?:"([^"]+)"|\{([^}]+)\})/);
  if (idMatch) {
    const literalId = idMatch[1];
    const exprId = idMatch[2]?.trim();
    if (literalId && source.includes(`htmlFor="${literalId}"`)) {
      return true;
    }
    if (exprId && source.includes(`htmlFor={${exprId}}`)) {
      return true;
    }
  }

  // 4. Wrapped inside an ancestor <label>...</label>
  return isWrappedInLabel(source, startIndex);
}

test('WCAG 2.2 4.1.2: every interactive input, select, and textarea in Fm27BinaryCalibrationLab has a programmatic accessible name', () => {
  const calLabSrc = readFileSync(
    new URL('../components/Fm27BinaryCalibrationLab.tsx', import.meta.url),
    'utf8'
  );
  const controls = extractInteractiveFormControls(calLabSrc);

  assert.ok(
    controls.length >= 16,
    `Expected at least 16 interactive form controls in Fm27BinaryCalibrationLab.tsx, found ${controls.length}`
  );

  for (const control of controls) {
    assert.ok(
      hasProgrammaticAccessibleName(calLabSrc, control),
      `Missing programmatic accessible name on <${control.tagName}> at line ${control.line} in Fm27BinaryCalibrationLab.tsx:\n${control.openingTag}`
    );
  }

  // Explicitly verify the 6 PI & Diff tab selects carry descriptive aria-labels
  const selectControls = controls.filter((c) => c.tagName === 'select');
  for (const stateVar of ['selectedPiSlotIdx', 'currentLabel', 'govBindTarget', 'govBindEncoding']) {
    const match = selectControls.find((c) => c.openingTag.includes(`value={${stateVar}}`));
    assert.ok(match, `Expected <select> bound to ${stateVar} in Fm27BinaryCalibrationLab.tsx`);
    assert.match(
      match.openingTag,
      /\baria-label=(?:"[^"]+"|\{[^}]+\})/,
      `Missing aria-label on ${stateVar} <select>`
    );
  }

  const defaultEmptySelects = selectControls.filter((c) =>
    c.openingTag.includes('defaultValue=""')
  );
  assert.equal(
    defaultEmptySelects.length,
    2,
    'Expected 2 Diff tab binding <select defaultValue=""> controls'
  );
  for (const sel of defaultEmptySelects) {
    assert.match(
      sel.openingTag,
      /\baria-label=\{`[^`]+`\}/,
      `Missing contextual aria-label on Diff tab <select defaultValue=""> at line ${sel.line}`
    );
  }
});
