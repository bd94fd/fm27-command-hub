/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import {
  DetailEntitySwitcherBar,
  type SwitcherOption,
} from '../components/DetailEntitySwitcherBar';
import { CommandPaletteModal } from '../components/CommandPaletteModal';
import { AnalystComposer } from '../components/analyst/AnalystComposer';
import {
  getModalStackDepth,
  isTopModalLayer,
  pushModalLayer,
  removeModalLayer,
  resetModalStackForTests,
} from '../hooks/useModalDialog';

const PLAYERS: SwitcherOption[] = [
  { id: 'p1', name: 'Alex Morgan', subtitle: 'ST · 24', badge: '4.5★' },
  { id: 'p2', name: 'Bruno Silva', subtitle: 'CM · 26', badge: '4.0★' },
  { id: 'p3', name: 'Carlos Diaz', subtitle: 'CB · 27', badge: '4.0★' },
  { id: 'p4', name: 'David Kim', subtitle: 'GK · 29', badge: '3.5★' },
  { id: 'p5', name: 'Ethan Cole', subtitle: 'RB · 22', badge: '3.5★' },
  { id: 'p6', name: 'Felix Brandt', subtitle: 'LW · 25', badge: '4.0★' },
  { id: 'p7', name: 'Gareth Owen', subtitle: 'DM · 28', badge: '4.0★' },
];

describe('R327: Popover menu and listbox accessibility', () => {
  let harness: ComponentTestHarness;
  let originalGetClientRects: typeof Element.prototype.getClientRects;

  beforeEach(() => {
    resetModalStackForTests();
    harness = createComponentTestHarness();
    originalGetClientRects = globalThis.Element.prototype.getClientRects;
    globalThis.Element.prototype.getClientRects = function () {
      return [{} as DOMRect] as unknown as DOMRectList;
    };
  });

  afterEach(() => {
    globalThis.Element.prototype.getClientRects = originalGetClientRects;
    harness.cleanup();
    resetModalStackForTests();
  });

  test('DetailEntitySwitcherBar keeps search input & empty status outside role="listbox", supports Arrow/Home/End, and isolates Escape above parent modal', () => {
    const parentModalId = Symbol('parent-player-modal');
    pushModalLayer(parentModalId);
    let selectedId = 'p2';
    let parentEscapes = 0;
    const onParentKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') parentEscapes += 1;
    };
    window.addEventListener('keydown', onParentKeyDown);

    try {
      render(
        <DetailEntitySwitcherBar
          entityLabel="player"
          items={PLAYERS}
          currentId={selectedId}
          onSelectId={(id) => {
            selectedId = id;
          }}
        />,
      );

      const trigger = screen.getByRole('button', { name: /Bruno Silva/i });
      fireEvent.click(trigger);

      // Pushed above parent modal layer
      assert.equal(getModalStackDepth(), 2);
      assert.equal(isTopModalLayer(parentModalId), false);

      // Search input is rendered outside role="listbox" and receives initial focus
      const searchInput = screen.getByLabelText('Filter player list');
      const listbox = screen.getByRole('listbox', { name: 'Choose player' });
      assert.equal(listbox.contains(searchInput), false);
      assert.equal(document.activeElement, searchInput);

      // R678: Picker renders as a portalled viewport-clamped floating overlay above MobileSheetFrame (z-50) with 44px mobile controls
      const popoverPanel = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
      assert.ok(popoverPanel, 'Expected portalled popover panel by aria-controls');
      assert.equal(popoverPanel.parentElement, document.body);
      assert.equal(popoverPanel.style.position, 'fixed');
      assert.ok(popoverPanel.className.includes('z-[70]'));
      assert.ok(searchInput.className.includes('min-h-[44px]'));
      assert.ok(searchInput.className.includes('desktop-shell:min-h-[36px]'));
      const firstOption = screen.getAllByRole('option')[0];
      assert.ok(firstOption.className.includes('min-h-[44px]'));
      assert.ok(firstOption.className.includes('desktop-shell:min-h-[38px]'));

      // Pressing Home inside search input does NOT hijack caret movement
      fireEvent.keyDown(window, { key: 'Home' });
      assert.equal(document.activeElement, searchInput);

      // Pressing ArrowDown from search input moves focus to first option
      fireEvent.keyDown(window, { key: 'ArrowDown' });
      const options = screen.getAllByRole('option');
      assert.equal(document.activeElement, options[0]);
      assert.equal(options[0].tabIndex, 0);
      assert.equal(options[1].tabIndex, -1);

      // End jumps to last option, Home jumps back to first option
      fireEvent.keyDown(window, { key: 'End' });
      assert.equal(document.activeElement, options[options.length - 1]);
      fireEvent.keyDown(window, { key: 'Home' });
      assert.equal(document.activeElement, options[0]);

      // Unmatched filter removes role="listbox" and shows sibling role="status"
      fireEvent.change(searchInput, { target: { value: 'zzzz-no-match' } });
      assert.equal(screen.queryByRole('listbox'), null);
      const status = screen.getByRole('status');
      assert.match(status.textContent ?? '', /No matching player found/);

      // Escape closes only the picker, does not bubble to parent modal, and restores focus to trigger
      fireEvent.keyDown(window, { key: 'Escape' });
      assert.equal(parentEscapes, 0);
      assert.equal(screen.queryByLabelText('Filter player list'), null);
      assert.equal(isTopModalLayer(parentModalId), true);
      assert.equal(document.activeElement, trigger);
    } finally {
      window.removeEventListener('keydown', onParentKeyDown);
      removeModalLayer(parentModalId);
    }
  });

  test('DetailEntitySwitcherBar keeps keyboard focus on Previous/Next buttons at boundaries using aria-disabled and click guards', () => {
    const selections: string[] = [];
    function StatefulSwitcher() {
      const [currentId, setCurrentId] = React.useState('p2');
      return (
        <DetailEntitySwitcherBar
          entityLabel="player"
          items={PLAYERS.slice(0, 3)}
          currentId={currentId}
          onSelectId={(id) => {
            selections.push(id);
            setCurrentId(id);
          }}
        />
      );
    }

    render(<StatefulSwitcher />);
    const prevBtn = screen.getByRole('button', { name: 'Previous player' });
    const nextBtn = screen.getByRole('button', { name: 'Next player' });

    assert.equal(prevBtn.hasAttribute('disabled'), false);
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'false');
    assert.equal(nextBtn.hasAttribute('disabled'), false);
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'false');

    // Step to first player: focus stays on Previous button, aria-disabled becomes true, further click is blocked
    prevBtn.focus();
    fireEvent.click(prevBtn);
    assert.deepEqual(selections, ['p1']);
    assert.equal(prevBtn.hasAttribute('disabled'), false);
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(document.activeElement, prevBtn);

    fireEvent.click(prevBtn);
    assert.deepEqual(selections, ['p1']);

    // Step to last player: focus stays on Next button, aria-disabled becomes true, further click is blocked
    nextBtn.focus();
    fireEvent.click(nextBtn);
    fireEvent.click(nextBtn);
    assert.deepEqual(selections, ['p1', 'p2', 'p3']);
    assert.equal(nextBtn.hasAttribute('disabled'), false);
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(document.activeElement, nextBtn);

    fireEvent.click(nextBtn);
    assert.deepEqual(selections, ['p1', 'p2', 'p3']);
  });

  test('CommandPaletteModal scopes combobox keys to input, preserves Home/End caret navigation, sets tabIndex=-1 on options, and handles empty search', () => {
    let selectTabCalls = 0;
    let closeCount = 0;

    render(
      <CommandPaletteModal
        isOpen={true}
        onClose={() => {
          closeCount += 1;
        }}
        players={[]}
        staff={[]}
        scoutTargets={[]}
        activeShape="4-3-3 DM Wide"
        onSelectTab={() => {
          selectTabCalls += 1;
        }}
        onSelectPlayer={() => {}}
        onSelectStaff={() => {}}
        onChangeShape={() => {}}
        onOpenKnowledgeBase={() => {}}
        usageSignalsEnabled={false}
        onToggleUsageSignals={() => {}}
        developerDiagnosticsEnabled={false}
        onToggleDeveloperDiagnostics={() => {}}
      />,
    );

    const combobox = screen.getByRole('combobox');
    assert.equal(combobox.getAttribute('aria-expanded'), 'true');
    assert.equal(combobox.getAttribute('aria-controls'), 'command-palette-listbox');
    const initialOptions = screen.getAllByRole('option');
    assert.ok(initialOptions.length > 2);

    // Every option button must stay out of sequential Tab order under aria-activedescendant
    for (const option of initialOptions) {
      assert.equal(option.tabIndex, -1);
    }

    // ArrowDown and ArrowUp move aria-activedescendant and wrap cleanly
    assert.equal(combobox.getAttribute('aria-activedescendant'), initialOptions[0].id);
    fireEvent.keyDown(combobox, { key: 'ArrowDown' });
    assert.equal(combobox.getAttribute('aria-activedescendant'), initialOptions[1].id);
    fireEvent.keyDown(combobox, { key: 'ArrowUp' });
    assert.equal(combobox.getAttribute('aria-activedescendant'), initialOptions[0].id);
    fireEvent.keyDown(combobox, { key: 'ArrowUp' });
    assert.equal(
      combobox.getAttribute('aria-activedescendant'),
      initialOptions[initialOptions.length - 1].id,
    );

    // Home and End must NOT hijack option selection so text caret navigation works in the input
    const activeBeforeHomeEnd = combobox.getAttribute('aria-activedescendant');
    fireEvent.keyDown(combobox, { key: 'Home' });
    assert.equal(combobox.getAttribute('aria-activedescendant'), activeBeforeHomeEnd);
    fireEvent.keyDown(combobox, { key: 'End' });
    assert.equal(combobox.getAttribute('aria-activedescendant'), activeBeforeHomeEnd);

    // Pressing Enter on the Close button must not bubble into combobox option selection
    const closeBtn = screen.getByRole('button', { name: 'Close Command Palette' });
    fireEvent.keyDown(closeBtn, { key: 'Enter' });
    assert.equal(selectTabCalls, 0);
    fireEvent.click(closeBtn);
    assert.equal(closeCount, 1);

    // IME composition Enter must not trigger option selection
    fireEvent.keyDown(combobox, { key: 'ArrowDown' }); // wraps back to index 0
    const composingEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(composingEvent, 'isComposing', { value: true });
    combobox.dispatchEvent(composingEvent);
    assert.equal(selectTabCalls, 0);

    // Unmatched query removes role="listbox", clears aria-controls, sets aria-expanded="false", and renders role="status"
    fireEvent.change(combobox, { target: { value: 'xyznomatch999' } });
    assert.equal(screen.queryByRole('listbox'), null);
    assert.equal(combobox.getAttribute('aria-expanded'), 'false');
    assert.equal(combobox.getAttribute('aria-controls'), null);
    assert.equal(combobox.getAttribute('aria-activedescendant'), null);
    fireEvent.keyDown(combobox, { key: 'Enter' });
    assert.equal(selectTabCalls, 0);
    const status = screen.getByRole('status');
    assert.match(status.textContent ?? '', /No matching players, staff, formations, or tabs/);
  });

  test('AnalystComposer mobile attach menu focuses first menuitem, supports Arrow/Home/End, and restores focus to trigger on Escape', async () => {
    render(
      <AnalystComposer
        onSubmit={() => {}}
        isSending={false}
        isDecoding={false}
        hasLoadedSave={true}
        decodeTarget="local"
        onDecodeTargetChange={() => {}}
        fastSync={false}
        onFastSyncToggle={() => {}}
        onFilesSelected={() => {}}
        onPasteButtonClick={() => {}}
        onTextareaPaste={() => {}}
        syncStatusLabel="On-device Sync Selected"
        syncStatusWarning={false}
      />,
    );

    const attachTrigger = screen.getByRole('button', {
      name: /Attach \.fm save, squad view, image, or paste/i,
    });
    fireEvent.click(attachTrigger);

    const items = screen.getAllByRole('menuitem');
    assert.equal(items.length, 2);
    await waitFor(() => {
      assert.equal(document.activeElement, items[0]);
    });
    assert.equal(items[0].tabIndex, 0);
    assert.equal(items[1].tabIndex, -1);

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    assert.equal(document.activeElement, items[1]);
    assert.equal(items[1].tabIndex, 0);
    assert.equal(items[0].tabIndex, -1);

    fireEvent.keyDown(window, { key: 'Home' });
    assert.equal(document.activeElement, items[0]);

    fireEvent.keyDown(window, { key: 'End' });
    assert.equal(document.activeElement, items[1]);

    // Escape closes menu and restores focus to attachTrigger
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(screen.queryByRole('menu'), null);
    assert.equal(document.activeElement, attachTrigger);
  });
});
