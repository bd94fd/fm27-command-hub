/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import {
  AnalystComposer,
  type AnalystComposerHandle,
  type AnalystComposerProps,
} from './AnalystComposer';
import { PRIVACY_COPY } from '../../utils/privacyCopy';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';

function buildProps(overrides: Partial<AnalystComposerProps> = {}): AnalystComposerProps {
  return {
    onSubmit: (e) => {
      e?.preventDefault();
    },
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
    syncStatusLabel: 'On-device decode ready',
    syncStatusWarning: false,
    ...overrides,
  };
}

describe('AnalystComposer interactive messaging, attach menu, and sync options', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('supports uncontrolled typing, imperative ref handle, Enter submission, and Shift+Enter newline', () => {
    const composerRef = React.createRef<AnalystComposerHandle>();
    let submits = 0;

    render(
      <AnalystComposer
        {...buildProps({
          composerRef,
          onSubmit: (e) => {
            e?.preventDefault();
            submits += 1;
          },
        })}
      />,
    );

    const textarea = screen.getByLabelText(
      'Message your FM27 Tactical Analyst',
    ) as HTMLTextAreaElement;
    assert.equal(textarea.value, '');
    assert.equal(composerRef.current?.getValue(), '');

    act(() => {
      composerRef.current?.setValue('Initial');
    });
    assert.equal(textarea.value, 'Initial');
    assert.equal(composerRef.current?.getValue(), 'Initial');

    act(() => {
      composerRef.current?.setValue((prev) => `${prev} draft`);
    });
    assert.equal(textarea.value, 'Initial draft');

    fireEvent.change(textarea, { target: { value: 'Check wingbacks' } });
    assert.equal(composerRef.current?.getValue(), 'Check wingbacks');

    // Shift+Enter does NOT submit
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });
    assert.equal(submits, 0);

    // Plain Enter submits
    fireEvent.keyDown(textarea, { key: 'Enter' });
    assert.equal(submits, 1);

    // Clear via imperative ref
    act(() => {
      composerRef.current?.clear();
    });
    assert.equal(textarea.value, '');
    assert.equal(composerRef.current?.getValue(), '');
  });

  test('toggles compact attach menu, triggers import/paste callbacks, and toggles sync options & recovery nonce', () => {
    let pasteClicks = 0;
    const decodeTargets: Array<'local' | 'server'> = [];
    const fastSyncValues: boolean[] = [];

    const { rerender } = render(
      <AnalystComposer
        {...buildProps({
          onPasteButtonClick: () => {
            pasteClicks += 1;
          },
          onDecodeTargetChange: (t) => decodeTargets.push(t),
          onFastSyncToggle: (v) => fastSyncValues.push(v),
          syncStatusWarning: true,
        })}
      />,
    );

    // Open compact attach menu and click Paste menuitem
    const attachTrigger = screen.getByRole('button', {
      name: 'Attach .fm save, squad view, image, or paste',
    });
    fireEvent.click(attachTrigger);
    assert.ok(screen.getByRole('menu', { name: 'Attach or paste' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Paste text or screenshot' }));
    assert.equal(pasteClicks, 1);
    assert.equal(screen.queryByRole('menu', { name: 'Attach or paste' }), null);

    // Reopen attach menu and click Import menuitem
    fireEvent.click(attachTrigger);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Import .fm / View / Image' }));
    assert.equal(screen.queryByRole('menu', { name: 'Attach or paste' }), null);

    // Toggle sync options open and interact with checkboxes
    const syncBtn = screen.getByRole('button', { name: 'Sync options' });
    assert.equal(syncBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(syncBtn);
    assert.equal(
      screen.getByRole('button', { name: 'Hide sync options' }).getAttribute('aria-expanded'),
      'true',
    );

    fireEvent.click(screen.getByLabelText('On-device decode'));
    fireEvent.click(screen.getByLabelText('Fast Sync on next .fm upload'));
    assert.deepEqual(decodeTargets, ['server']);
    assert.deepEqual(fastSyncValues, [true]);

    // Collapse then bump fullSyncRecoveryNonce with server decodeTarget to auto-open
    fireEvent.click(screen.getByRole('button', { name: 'Hide sync options' }));
    assert.equal(
      screen.getByRole('button', { name: 'Sync options' }).getAttribute('aria-expanded'),
      'false',
    );

    rerender(
      <AnalystComposer
        {...buildProps({
          decodeTarget: 'server',
          fullSyncRecoveryNonce: 1,
          fullSyncHighlighted: true,
        })}
      />,
    );
    assert.equal(
      screen.getByRole('button', { name: 'Hide sync options' }).getAttribute('aria-expanded'),
      'true',
    );
  });

  test('R828: local Import .fm click opens file input and guards fmSaveReader warmup with .catch()', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      render(
        <AnalystComposer
          {...buildProps({
            decodeTarget: 'local',
          })}
        />,
      );

      const fileInput = document.getElementById(
        'chat-multi-file-upload',
      ) as HTMLInputElement | null;
      assert.ok(fileInput, 'rendered file input should exist in the DOM');
      let inputClicks = 0;
      fileInput.click = () => {
        inputClicks += 1;
      };

      injectLazyModuleFault({
        kind: 'module',
        key: 'AnalystComposer:fmSaveReader',
        error: new Error('Offline fmSaveReader chunk failure'),
        times: 1,
      });

      fireEvent.click(
        screen.getByRole('button', {
          name: 'Attach .fm save, squad view, image, or paste',
        }),
      );
      fireEvent.click(screen.getByRole('menuitem', { name: 'Import .fm / View / Image' }));
      assert.equal(inputClicks, 1);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(unhandled.length, 0);
    } finally {
      resetLazyModuleFaults();
      process.off('unhandledRejection', onUnhandled);
    }
  });

  test('R843: desktop Import and Paste buttons use desktop-shell:min-h-[36px], rounded-lg, and py-2 px-3 while keeping min-h-[44px]', () => {
    render(<AnalystComposer {...buildProps()} />);

    const importBtn = screen.getByRole('button', { name: 'Import .fm / View / Image' });
    const pasteBtn = screen.getByRole('button', { name: 'Paste text or screenshot' });

    for (const btn of [importBtn, pasteBtn]) {
      const tokens = btn.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-[44px]'), `Expected min-h-[44px] on ${btn.textContent}`);
      assert.ok(
        tokens.includes('desktop-shell:min-h-[36px]'),
        `Expected desktop-shell:min-h-[36px] on ${btn.textContent}`,
      );
      assert.ok(tokens.includes('rounded-lg'), `Expected rounded-lg on ${btn.textContent}`);
      assert.ok(!tokens.includes('rounded-xl'), `Must not use rounded-xl on ${btn.textContent}`);
      assert.ok(tokens.includes('py-2'), `Expected py-2 on ${btn.textContent}`);
      assert.ok(tokens.includes('px-3'), `Expected px-3 on ${btn.textContent}`);
    }
  });

  test('R869: renders inline cloud save summary notice only when hasLoadedSave is true without blocking submission', () => {
    let submits = 0;
    const { rerender } = render(
      <AnalystComposer
        {...buildProps({
          hasLoadedSave: false,
          onSubmit: (e) => {
            e?.preventDefault();
            submits += 1;
          },
        })}
      />,
    );

    assert.ok(
      screen.getByText(PRIVACY_COPY.analystPreSaveCloudNotice),
      'Pre-save cloud AI notice must be visible before a save is loaded',
    );
    assert.ok(
      screen.queryByText(PRIVACY_COPY.analystCloudNotice) === null,
      'Loaded-save cloud summary notice must stay hidden when no save is loaded',
    );

    rerender(
      <AnalystComposer
        {...buildProps({
          hasLoadedSave: true,
          onSubmit: (e) => {
            e?.preventDefault();
            submits += 1;
          },
        })}
      />,
    );

    assert.ok(
      screen.queryByText(PRIVACY_COPY.analystPreSaveCloudNotice) === null,
      'Pre-save notice must switch to loaded-save notice once a save loads',
    );
    const notice = screen.getByText(PRIVACY_COPY.analystCloudNotice);
    assert.ok(notice, 'Expected inline cloud save summary notice when hasLoadedSave is true');
    assert.match(notice.textContent ?? '', /club save summary/i);
    assert.match(notice.textContent ?? '', /raw CA\/PA removed/i);
    assert.match(notice.textContent ?? '', /cloud AI/i);
    assert.match(notice.textContent ?? '', /\.fm file decode stays on-device/i);

    // Submitting still works immediately with zero extra clicks or blocking dialogs
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    assert.equal(submits, 1);
  });

  test('renders server-decode privacy notice for decodeTarget="server" and updates reactively on toggle without blocking submission', () => {
    let submits = 0;
    const decodeTargetChanges: Array<'local' | 'server'> = [];
    const onSubmit = (e?: React.SubmitEvent<HTMLFormElement>) => {
      e?.preventDefault();
      submits += 1;
    };

    const { rerender } = render(
      <AnalystComposer
        {...buildProps({
          hasLoadedSave: false,
          decodeTarget: 'server',
          onSubmit,
        })}
      />,
    );

    assert.ok(
      screen.getByText(PRIVACY_COPY.analystPreSaveCloudNotice),
      'Pre-save cloud notice must render before a save loads even when decodeTarget is server',
    );
    assert.equal(
      screen.queryByText(PRIVACY_COPY.analystCloudServerDecodeNotice),
      null,
      'Server-decode notice must stay hidden when hasLoadedSave is false',
    );

    rerender(
      <AnalystComposer
        {...buildProps({
          hasLoadedSave: true,
          decodeTarget: 'server',
          onDecodeTargetChange: (next) => decodeTargetChanges.push(next),
          onSubmit,
        })}
      />,
    );

    assert.ok(
      screen.getByText(PRIVACY_COPY.analystCloudServerDecodeNotice),
      'Expected server-decode notice when decodeTarget is server and a save is loaded',
    );
    assert.equal(
      screen.queryByText(PRIVACY_COPY.analystCloudNotice),
      null,
      'On-device claim must not render while decodeTarget is server',
    );

    // Toggling On-device decode inside Sync options emits 'local' and rerendering updates notice immediately
    fireEvent.click(screen.getByRole('button', { name: 'Sync options' }));
    fireEvent.click(screen.getByLabelText('On-device decode'));
    assert.deepEqual(decodeTargetChanges, ['local']);

    rerender(
      <AnalystComposer
        {...buildProps({
          hasLoadedSave: true,
          decodeTarget: 'local',
          onDecodeTargetChange: (next) => decodeTargetChanges.push(next),
          onSubmit,
        })}
      />,
    );

    assert.ok(screen.getByText(PRIVACY_COPY.analystCloudNotice));
    assert.equal(screen.queryByText(PRIVACY_COPY.analystCloudServerDecodeNotice), null);

    // Toggle back to server while Sync options stays open and confirm submission is never blocked
    fireEvent.click(screen.getByLabelText('On-device decode'));
    assert.deepEqual(decodeTargetChanges, ['local', 'server']);

    rerender(
      <AnalystComposer
        {...buildProps({
          hasLoadedSave: true,
          decodeTarget: 'server',
          onDecodeTargetChange: (next) => decodeTargetChanges.push(next),
          onSubmit,
        })}
      />,
    );

    assert.ok(screen.getByText(PRIVACY_COPY.analystCloudServerDecodeNotice));
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    assert.equal(submits, 1);
  });

  test('R875: uses 44px minimum height on short landscape viewports while keeping 44px touch targets', () => {
    const origMatchMedia = harness.window.matchMedia;
    harness.window.matchMedia = ((query: string) => ({
      matches: query === '(max-height: 500px)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof harness.window.matchMedia;

    try {
      render(<AnalystComposer {...buildProps({ isMobileViewport: true })} />);
      const textarea = screen.getByLabelText(
        'Message your FM27 Tactical Analyst',
      ) as HTMLTextAreaElement;
      assert.match(textarea.className, /\bshort-viewport:min-h-\[44px\]/);
      assert.equal(textarea.style.height, '44px');
    } finally {
      harness.window.matchMedia = origMatchMedia;
    }
  });
});
