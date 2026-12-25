import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('form controls in CommandPaletteModal, AttributesTab, KnowledgeBasePanel, Fm27BinaryCalibrationLab, and CalibrationGovernanceTab have programmatic accessible labels', () => {
  // 1. CommandPaletteModal search input
  const paletteSrc = readFileSync(
    new URL('../components/CommandPaletteModal.tsx', import.meta.url),
    'utf8',
  );
  const paletteInput = paletteSrc.match(/<input[\s\S]*?value=\{query\}[\s\S]*?\/>/);
  assert.ok(paletteInput, 'Expected search input in CommandPaletteModal.tsx');
  assert.match(paletteInput[0], /\baria-label="Search players, staff, tabs, or status"/);
  assert.match(paletteInput[0], /\bid="[^"]+"/);
  assert.match(paletteInput[0], /\bname="[^"]+"/);

  // 2. AttributesTab IP/OOP role highlight selects via LabeledSelect (useId() inside FormField)
  const attrSrc = readFileSync(
    new URL('../components/player-detail/AttributesTab.tsx', import.meta.url),
    'utf8',
  );
  const ipSelect = attrSrc.match(/<LabeledSelect[\s\S]*?value=\{effectiveIpRole\}[\s\S]*?>/);
  assert.ok(ipSelect, 'Expected LabeledSelect for IP role in AttributesTab.tsx');
  assert.match(ipSelect[0], /\blabel="[^"]+"/);
  const oopSelect = attrSrc.match(/<LabeledSelect[\s\S]*?value=\{effectiveOopRole\}[\s\S]*?>/);
  assert.ok(oopSelect, 'Expected LabeledSelect for OOP role in AttributesTab.tsx');
  assert.match(oopSelect[0], /\blabel="[^"]+"/);

  // 3. KnowledgeBasePanel mechanics search, accuracy checker, and role search
  const kbSrc = readFileSync(
    new URL('../components/KnowledgeBasePanel.tsx', import.meta.url),
    'utf8',
  );
  const kbMechanicsInput = kbSrc.match(/<LabeledInput[\s\S]*?value=\{query\}[\s\S]*?\/>/);
  assert.ok(kbMechanicsInput, 'Expected mechanics search LabeledInput in KnowledgeBasePanel.tsx');
  assert.match(kbMechanicsInput[0], /\blabel="[^"]+"/);

  const kbAccuracyTextarea = kbSrc.match(
    /<LabeledTextarea[\s\S]*?value=\{verifyInput\}[\s\S]*?\/>/,
  );
  assert.ok(
    kbAccuracyTextarea,
    'Expected accuracy-checker LabeledTextarea in KnowledgeBasePanel.tsx',
  );
  assert.match(kbAccuracyTextarea[0], /\blabel="[^"]+"/);
  assert.match(kbAccuracyTextarea[0], /\blabelledById=\{accuracyCheckerHeadingId\}/);

  const kbRolesSrc = readFileSync(
    new URL('../components/knowledge-base/KnowledgeBaseRolesTab.tsx', import.meta.url),
    'utf8',
  );
  const kbRoleInput = kbRolesSrc.match(/<LabeledInput[\s\S]*?value=\{roleSearch\}[\s\S]*?\/>/);
  assert.ok(kbRoleInput, 'Expected role search LabeledInput in KnowledgeBaseRolesTab.tsx');
  assert.match(kbRoleInput[0], /\blabel="[^"]+"/);

  // 4. Fm27BinaryCalibrationLab team-instruction binder selects
  const calLabSrc = readFileSync(
    new URL('../components/Fm27BinaryCalibrationLab.tsx', import.meta.url),
    'utf8',
  );
  for (const stateVar of ['tiBindPhase', 'tiBindCategory', 'tiBindLabel', 'tiBindMatchType']) {
    const selectTag = calLabSrc.match(
      new RegExp(`<LabeledSelect[^>]*value=\\{${stateVar}\\}[^>]*>`, 's'),
    );
    assert.ok(
      selectTag,
      `Expected <LabeledSelect> bound to ${stateVar} in Fm27BinaryCalibrationLab.tsx`,
    );
    assert.match(
      selectTag[0],
      /\blabel="[^"]+"/,
      `Missing label on ${stateVar} <LabeledSelect> in Fm27BinaryCalibrationLab.tsx`,
    );
  }

  // 5. CalibrationGovernanceTab JSON dictionary textarea
  const govSrc = readFileSync(
    new URL('../components/calibration/CalibrationGovernanceTab.tsx', import.meta.url),
    'utf8',
  );
  const govTextarea = govSrc.match(/<LabeledTextarea[\s\S]*?value=\{importJsonText\}[\s\S]*?\/>/);
  assert.ok(
    govTextarea,
    'Expected JSON dictionary LabeledTextarea in CalibrationGovernanceTab.tsx',
  );
  assert.match(govTextarea[0], /\blabel="[^"]+"/);
});

interface ParsedFormControlTag {
  tagName: 'input' | 'select' | 'textarea' | 'LabeledInput' | 'LabeledSelect' | 'LabeledTextarea';
  openingTag: string;
  startIndex: number;
  line: number;
}

function extractInteractiveFormControls(source: string): ParsedFormControlTag[] {
  const results: ParsedFormControlTag[] = [];
  const tagRegex = /<(input|select|textarea|LabeledInput|LabeledSelect|LabeledTextarea)(?=[\s/>])/g;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(source)) !== null) {
    const startIndex = match.index;
    const tagName = match[1] as ParsedFormControlTag['tagName'];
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
  const { tagName, openingTag, startIndex } = control;

  // 0. Labeled form primitives bind a required `label` prop via useId() <label htmlFor={id}>
  if (tagName === 'LabeledInput' || tagName === 'LabeledSelect' || tagName === 'LabeledTextarea') {
    return /\blabel=(?:"[^"]+"|\{[^}]+\})/.test(openingTag);
  }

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
    'utf8',
  );
  const controls = extractInteractiveFormControls(calLabSrc);

  assert.ok(
    controls.length >= 15,
    `Expected at least 15 interactive form controls in Fm27BinaryCalibrationLab.tsx, found ${controls.length}`,
  );

  for (const control of controls) {
    assert.ok(
      hasProgrammaticAccessibleName(calLabSrc, control),
      `Missing programmatic accessible name on <${control.tagName}> at line ${control.line} in Fm27BinaryCalibrationLab.tsx:\n${control.openingTag}`,
    );
  }

  // Explicitly verify the 6 PI & Diff tab selects carry descriptive labels via LabeledSelect
  const selectControls = controls.filter(
    (c) => c.tagName === 'select' || c.tagName === 'LabeledSelect',
  );
  for (const stateVar of [
    'selectedPiSlotIdx',
    'currentLabel',
    'govBindTarget',
    'govBindEncoding',
  ]) {
    const match = selectControls.find((c) => c.openingTag.includes(`value={${stateVar}}`));
    assert.ok(
      match,
      `Expected <LabeledSelect> bound to ${stateVar} in Fm27BinaryCalibrationLab.tsx`,
    );
    assert.match(
      match.openingTag,
      /\blabel=(?:"[^"]+"|\{[^}]+\})/,
      `Missing label on ${stateVar} <LabeledSelect>`,
    );
  }

  const defaultEmptySelects = selectControls.filter((c) =>
    c.openingTag.includes('defaultValue=""'),
  );
  assert.equal(
    defaultEmptySelects.length,
    2,
    'Expected 2 Diff tab binding <LabeledSelect defaultValue=""> controls',
  );
  for (const sel of defaultEmptySelects) {
    assert.match(
      sel.openingTag,
      /\blabel=\{`[\s\S]+`\}/,
      `Missing contextual label on Diff tab <LabeledSelect defaultValue=""> at line ${sel.line}`,
    );
  }
});
