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

  // 2. AttributesTab IP/OOP role highlight selects via LabeledSelect (useId() inside FormField)
  const attrSrc = readFileSync(
    new URL('../components/player-detail/AttributesTab.tsx', import.meta.url),
    'utf8'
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
    'utf8'
  );
  const kbMechanicsInput = kbSrc.match(/<LabeledInput[\s\S]*?value=\{query\}[\s\S]*?\/>/);
  assert.ok(kbMechanicsInput, 'Expected mechanics search LabeledInput in KnowledgeBasePanel.tsx');
  assert.match(kbMechanicsInput[0], /\blabel="[^"]+"/);

  const kbAccuracyTextarea = kbSrc.match(/<LabeledTextarea[\s\S]*?value=\{verifyInput\}[\s\S]*?\/>/);
  assert.ok(
    kbAccuracyTextarea,
    'Expected accuracy-checker LabeledTextarea in KnowledgeBasePanel.tsx'
  );
  assert.match(kbAccuracyTextarea[0], /\blabel="[^"]+"/);
  assert.match(kbAccuracyTextarea[0], /\blabelledById=\{accuracyCheckerHeadingId\}/);

  const kbRoleInput = kbSrc.match(/<LabeledInput[\s\S]*?value=\{roleSearch\}[\s\S]*?\/>/);
  assert.ok(kbRoleInput, 'Expected role search LabeledInput in KnowledgeBasePanel.tsx');
  assert.match(kbRoleInput[0], /\blabel="[^"]+"/);

  // 4. Fm27BinaryCalibrationLab team-instruction binder selects
  const calLabSrc = readFileSync(
    new URL('../components/Fm27BinaryCalibrationLab.tsx', import.meta.url),
    'utf8'
  );
  for (const stateVar of ['tiBindPhase', 'tiBindCategory', 'tiBindLabel', 'tiBindMatchType']) {
    const selectTag = calLabSrc.match(
      new RegExp(`<LabeledSelect[^>]*value=\\{${stateVar}\\}[^>]*>`, 's')
    );
    assert.ok(
      selectTag,
      `Expected <LabeledSelect> bound to ${stateVar} in Fm27BinaryCalibrationLab.tsx`
    );
    assert.match(
      selectTag[0],
      /\blabel="[^"]+"/,
      `Missing label on ${stateVar} <LabeledSelect> in Fm27BinaryCalibrationLab.tsx`
    );
  }

  // 5. CalibrationGovernanceTab JSON dictionary textarea
  const govSrc = readFileSync(
    new URL('../components/calibration/CalibrationGovernanceTab.tsx', import.meta.url),
    'utf8'
  );
  const govTextarea = govSrc.match(
    /<LabeledTextarea[\s\S]*?value=\{importJsonText\}[\s\S]*?\/>/
  );
  assert.ok(
    govTextarea,
    'Expected JSON dictionary LabeledTextarea in CalibrationGovernanceTab.tsx'
  );
  assert.match(govTextarea[0], /\blabel="[^"]+"/);
});
