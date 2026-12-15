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
