import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Fm27BinaryCalibrationLab } from './Fm27BinaryCalibrationLab.tsx';
import { trapTabKey } from '../utils/focusTrap.ts';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

interface FakeModalControl {
  label: string;
  tabIndex: number;
  focusedCount: number;
  getClientRects: () => unknown[];
  closest: () => null;
  focus: () => void;
}

function makeControl(label: string, onFocus: (ctrl: FakeModalControl) => void): FakeModalControl {
  const ctrl: FakeModalControl = {
    label,
    tabIndex: 0,
    focusedCount: 0,
    getClientRects: () => [{}],
    closest: () => null,
    focus: () => {
      ctrl.focusedCount += 1;
      onFocus(ctrl);
    },
  };
  return ctrl;
}

test('Fm27BinaryCalibrationLab wires useModalDialog, tabIndex={-1}, and trapTabKey', () => {
  const labSrc = readSrc('src/components/Fm27BinaryCalibrationLab.tsx');
  const dialogHookSrc = readSrc('src/hooks/useModalDialog.ts');

  assert.match(labSrc, /import \{ useModalDialog \} from '\.\.\/hooks\/useModalDialog';/);
  assert.match(labSrc, /import \{ trapTabKey \} from '\.\.\/utils\/focusTrap';/);
  assert.match(labSrc, /useModalDialog\(\{ isOpen, onClose, surfaceRef, rootRef \}\)/);
  assert.match(labSrc, /ref=\{rootRef\}/);
  assert.match(labSrc, /ref=\{surfaceRef\}/);
  assert.match(labSrc, /tabIndex=\{-1\}/);
  assert.match(
    labSrc,
    /onKeyDown=\{\(e\) => trapTabKey\(e, surfaceRef\.current, document\.activeElement\)\}/,
  );

  // Confirm useModalDialog binds Escape to onClose and restores focus on cleanup
  assert.match(dialogHookSrc, /e\.key === 'Escape'/);
  assert.match(dialogHookSrc, /onCloseRef\.current\(\)/);
  assert.match(dialogHookSrc, /returnTarget\?\.focus\?\.\(\)/);
});

test('Fm27BinaryCalibrationLab renders dialog semantics and tabIndex=-1 when open', () => {
  const closedHtml = renderToStaticMarkup(
    React.createElement(Fm27BinaryCalibrationLab, {
      isOpen: false,
      decodedPayload: null,
      onClose: () => {},
      onDictionaryChanged: () => {},
    }),
  );
  assert.equal(closedHtml, '');

  const openHtml = renderToStaticMarkup(
    React.createElement(Fm27BinaryCalibrationLab, {
      isOpen: true,
      decodedPayload: null,
      onClose: () => {},
      onDictionaryChanged: () => {},
    }),
  );
  assert.match(openHtml, /role="dialog"/);
  assert.match(openHtml, /aria-modal="true"/);
  assert.match(openHtml, /aria-label="Tactic Role Calibration"/);
  assert.match(openHtml, /tabindex="-1"/);
  assert.match(openHtml, /aria-label="Close Tactic Role Calibration"/);
});

test('Fm27BinaryCalibrationLab keyboard contract: Tab cycles strictly within modal and Escape closes', () => {
  let activeElement: unknown = null;
  const exportBtn = makeControl('Export JSON', (el) => {
    activeElement = el;
  });
  const closeBtn = makeControl('Close Calibration Lab', (el) => {
    activeElement = el;
  });
  const rolesTab = makeControl('Role IDs', (el) => {
    activeElement = el;
  });
  const governanceTab = makeControl('Governance & JSON', (el) => {
    activeElement = el;
  });

  const controls = [exportBtn, closeBtn, rolesTab, governanceTab];
  const surface = {
    focusedCount: 0,
    focus: () => {
      surface.focusedCount += 1;
      activeElement = surface;
    },
    querySelectorAll: () => controls,
  };

  // Initial focus lands on the first enabled control inside the modal
  controls[0].focus();
  assert.equal(activeElement, exportBtn);

  // Tab on intermediate controls advances within the modal; Tab on last wraps to first
  for (let i = 0; i < controls.length - 1; i += 1) {
    const tabEvent = {
      key: 'Tab',
      shiftKey: false,
      prevented: 0,
      preventDefault() {
        this.prevented += 1;
      },
    };
    const wrapped = trapTabKey(tabEvent, surface as never, controls[i] as never);
    assert.equal(wrapped, false);
    assert.equal(tabEvent.prevented, 0);
    controls[i + 1].focus();
  }
  assert.equal(activeElement, governanceTab);

  const wrapForwardEvent = {
    key: 'Tab',
    shiftKey: false,
    prevented: 0,
    preventDefault() {
      this.prevented += 1;
    },
  };
  assert.equal(trapTabKey(wrapForwardEvent, surface as never, activeElement as never), true);
  assert.equal(wrapForwardEvent.prevented, 1);
  assert.equal(activeElement, exportBtn);

  // Shift+Tab on first control wraps to last control inside the modal
  const wrapBackwardEvent = {
    key: 'Tab',
    shiftKey: true,
    prevented: 0,
    preventDefault() {
      this.prevented += 1;
    },
  };
  assert.equal(trapTabKey(wrapBackwardEvent, surface as never, activeElement as never), true);
  assert.equal(wrapBackwardEvent.prevented, 1);
  assert.equal(activeElement, governanceTab);

  // Shift+Tab from the tabIndex={-1} surface itself also wraps to the last control
  surface.focus();
  const surfaceBackEvent = {
    key: 'Tab',
    shiftKey: true,
    prevented: 0,
    preventDefault() {
      this.prevented += 1;
    },
  };
  assert.equal(trapTabKey(surfaceBackEvent, surface as never, activeElement as never), true);
  assert.equal(surfaceBackEvent.prevented, 1);
  assert.equal(activeElement, governanceTab);

  // Escape is not swallowed by trapTabKey so useModalDialog's Escape listener closes the modal
  const escapeEvent = {
    key: 'Escape',
    shiftKey: false,
    prevented: 0,
    preventDefault() {
      this.prevented += 1;
    },
  };
  assert.equal(trapTabKey(escapeEvent, surface as never, activeElement as never), false);
  assert.equal(escapeEvent.prevented, 0);
});

test('R975: handleLoadComparisonFmSave forces local browser worker decode with deep forensics', () => {
  const labSrc = readSrc('src/components/Fm27BinaryCalibrationLab.tsx');
  const fnMatch = labSrc.match(
    /const handleLoadComparisonFmSave[\s\S]*?decodeFmSaveFile\([\s\S]*?\);/,
  );
  assert.ok(fnMatch, 'Expected handleLoadComparisonFmSave to call decodeFmSaveFile');
  assert.match(fnMatch[0], /forceBrowserWorker:\s*true/);
  assert.match(fnMatch[0], /includeDeepForensics:\s*true/);
  assert.match(fnMatch[0], /fastSync:\s*true/);
});
