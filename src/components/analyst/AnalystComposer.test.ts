import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ANALYST_COMPOSER_DESKTOP_PLACEHOLDER,
  ANALYST_COMPOSER_MOBILE_PLACEHOLDER,
  AnalystComposer,
  getAnalystComposerPlaceholder,
  shouldSubmitComposerOnKeyDown,
  type ComposerKeyDownGuardInput,
} from './AnalystComposer.tsx';

function makeKeyInput(
  overrides: Partial<ComposerKeyDownGuardInput> = {},
): ComposerKeyDownGuardInput {
  return {
    key: 'Enter',
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 13,
    isSending: false,
    isDecoding: false,
    isCoarsePointer: false,
    ...overrides,
  };
}

test('shouldSubmitComposerOnKeyDown submits on plain desktop Enter only', () => {
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput()), true);
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput({ key: 'a' })), false);
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput({ shiftKey: true })), false);
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput({ ctrlKey: true })), false);
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput({ altKey: true })), false);
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput({ metaKey: true })), false);
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput({ isComposing: true })), false);
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput({ keyCode: 229 })), false);
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput({ isSending: true })), false);
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput({ isDecoding: true })), false);
  assert.equal(shouldSubmitComposerOnKeyDown(makeKeyInput({ isCoarsePointer: true })), false);
});

test('AnalystComposer renders accessible Send button tooltip and wires onKeyDown without hidden md:flex', () => {
  const html = renderToStaticMarkup(
    React.createElement(AnalystComposer, {
      messageInput: 'Check our 4-3-3 midfield',
      onMessageInputChange: () => {},
      onSubmit: () => {},
      isSending: false,
      isDecoding: false,
      hasLoadedSave: true,
      decodeTarget: 'local',
      onDecodeTargetChange: () => {},
      fastSync: false,
      onFastSyncToggle: () => {},
      onFilesSelected: () => {},
      onPasteButtonClick: () => {},
      onTextareaPaste: () => {},
      syncStatusLabel: 'On-device Sync Selected',
      syncStatusWarning: false,
    }),
  );

  assert.match(html, /id="analyst-chat-input"/);
  assert.match(html, /aria-label="Send message"/);
  assert.match(html, /title="Send message \(Enter\)"/);

  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/analyst/AnalystComposer.tsx'),
    'utf8',
  );
  assert.match(src, /id="analyst-chat-input"[\s\S]{0,400}onKeyDown=\{handleTextareaKeyDown\}/);
  assert.doesNotMatch(src, /hidden md:flex/);
});

test('R488: getAnalystComposerPlaceholder returns concise mobile copy and full desktop copy', () => {
  assert.equal(getAnalystComposerPlaceholder(true), ANALYST_COMPOSER_MOBILE_PLACEHOLDER);
  assert.equal(getAnalystComposerPlaceholder(false), ANALYST_COMPOSER_DESKTOP_PLACEHOLDER);
  assert.ok(
    ANALYST_COMPOSER_MOBILE_PLACEHOLDER.length <= 45,
    'Mobile placeholder must stay concise to avoid clipping or scrolling inside the empty input',
  );
  assert.match(ANALYST_COMPOSER_MOBILE_PLACEHOLDER, /\.fm save \/ view/);
});
