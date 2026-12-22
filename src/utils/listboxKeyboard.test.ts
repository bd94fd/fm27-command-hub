import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getNavigableRoleItems,
  getNextEnabledIndex,
  getNextListboxIndex,
  getOptionTabIndex,
  handleListboxKeyDown,
  handleVerticalNavKeyDown,
  isListboxSelectionKey,
  isNavigableItemDisabled,
  syncRovingTabIndex,
  type NavigableContainerLike,
  type NavigableItemLike,
} from './listboxKeyboard.ts';

function makeKeyEvent(key: string) {
  const ev = {
    key,
    prevented: 0,
    preventDefault: () => {
      ev.prevented += 1;
    },
  };
  return ev;
}

test('getNextListboxIndex handles ArrowDown, ArrowUp, Home, End, wrap-around, and empty lists', () => {
  assert.equal(getNextListboxIndex(0, 3, 'ArrowDown'), 1);
  assert.equal(getNextListboxIndex(2, 3, 'ArrowDown'), 0);
  assert.equal(getNextListboxIndex(-1, 3, 'ArrowDown'), 0);

  assert.equal(getNextListboxIndex(2, 3, 'ArrowUp'), 1);
  assert.equal(getNextListboxIndex(0, 3, 'ArrowUp'), 2);
  assert.equal(getNextListboxIndex(-1, 3, 'ArrowUp'), 2);

  assert.equal(getNextListboxIndex(2, 3, 'Home'), 0);
  assert.equal(getNextListboxIndex(0, 3, 'End'), 2);
  assert.equal(getNextListboxIndex(2, 3, 'Home', { includeHomeEnd: true }), 0);
  assert.equal(getNextListboxIndex(0, 3, 'End', { includeHomeEnd: true }), 2);

  // Editable combobox opt-out preserves Home/End for text caret movement while keeping Arrow navigation
  assert.equal(getNextListboxIndex(2, 3, 'Home', { includeHomeEnd: false }), null);
  assert.equal(getNextListboxIndex(0, 3, 'End', { includeHomeEnd: false }), null);
  assert.equal(getNextListboxIndex(0, 3, 'ArrowDown', { includeHomeEnd: false }), 1);
  assert.equal(getNextListboxIndex(0, 3, 'ArrowUp', { includeHomeEnd: false }), 2);

  assert.equal(getNextListboxIndex(0, 0, 'ArrowDown'), null);
  assert.equal(getNextListboxIndex(1, 3, 'Tab'), null);
});

test('isListboxSelectionKey and getOptionTabIndex enforce roving tabIndex semantics', () => {
  assert.equal(isListboxSelectionKey('Enter'), true);
  assert.equal(isListboxSelectionKey(' '), true);
  assert.equal(isListboxSelectionKey('Spacebar'), true);
  assert.equal(isListboxSelectionKey('Escape'), false);

  assert.equal(getOptionTabIndex(0, 1), -1);
  assert.equal(getOptionTabIndex(1, 1), 0);
  assert.equal(getOptionTabIndex(2, 1), -1);
});

test('handleListboxKeyDown moves focus on navigation keys and selects on Enter/Space', () => {
  let activeIndex = 1;
  const focused: number[] = [];
  const selected: number[] = [];

  const down = makeKeyEvent('ArrowDown');
  assert.equal(
    handleListboxKeyDown({
      event: down,
      activeIndex,
      count: 3,
      onActiveIndexChange: (next) => {
        activeIndex = next;
      },
      onSelect: (idx) => selected.push(idx),
      focusOption: (idx) => focused.push(idx),
    }),
    true,
  );
  assert.equal(down.prevented, 1);
  assert.equal(activeIndex, 2);
  assert.deepEqual(focused, [2]);

  const home = makeKeyEvent('Home');
  assert.equal(
    handleListboxKeyDown({
      event: home,
      activeIndex,
      count: 3,
      onActiveIndexChange: (next) => {
        activeIndex = next;
      },
      onSelect: (idx) => selected.push(idx),
      focusOption: (idx) => focused.push(idx),
    }),
    true,
  );
  assert.equal(activeIndex, 0);
  assert.deepEqual(focused, [2, 0]);

  const space = makeKeyEvent(' ');
  assert.equal(
    handleListboxKeyDown({
      event: space,
      activeIndex,
      count: 3,
      onActiveIndexChange: (next) => {
        activeIndex = next;
      },
      onSelect: (idx) => selected.push(idx),
    }),
    true,
  );
  assert.equal(space.prevented, 1);
  assert.deepEqual(selected, [0]);

  const enter = makeKeyEvent('Enter');
  assert.equal(
    handleListboxKeyDown({
      event: enter,
      activeIndex: 2,
      count: 3,
      onActiveIndexChange: () => {},
      onSelect: (idx) => selected.push(idx),
    }),
    true,
  );
  assert.equal(enter.prevented, 1);
  assert.deepEqual(selected, [0, 2]);

  const tab = makeKeyEvent('Tab');
  assert.equal(
    handleListboxKeyDown({
      event: tab,
      activeIndex: 0,
      count: 3,
      onActiveIndexChange: () => {},
      onSelect: (idx) => selected.push(idx),
    }),
    false,
  );
  assert.equal(tab.prevented, 0);
});

interface FakeNavItem extends NavigableItemLike {
  name: string;
  focused: number;
  visible: boolean;
  ariaHidden: boolean;
  ariaDisabled: boolean;
  disabledAttr: boolean;
}

function makeNavItem(
  name: string,
  opts: Partial<
    Pick<FakeNavItem, 'disabled' | 'ariaDisabled' | 'disabledAttr' | 'visible' | 'ariaHidden'>
  > = {},
): FakeNavItem {
  const item: FakeNavItem = {
    name,
    tabIndex: 0,
    focused: 0,
    disabled: opts.disabled ?? false,
    ariaDisabled: opts.ariaDisabled ?? false,
    disabledAttr: opts.disabledAttr ?? false,
    visible: opts.visible ?? true,
    ariaHidden: opts.ariaHidden ?? false,
    getAttribute: (attr) => {
      if (attr === 'aria-disabled') return item.ariaDisabled ? 'true' : null;
      if (attr === 'disabled') return item.disabledAttr ? '' : null;
      return null;
    },
    getClientRects: () => (item.visible ? [{}] : []),
    closest: (sel) => (sel === '[aria-hidden="true"]' && item.ariaHidden ? ({} as Element) : null),
    focus: () => {
      item.focused += 1;
    },
  };
  return item;
}

test('R327: isNavigableItemDisabled, getNavigableRoleItems, getNextEnabledIndex, and syncRovingTabIndex skip disabled and hidden items', () => {
  const enabledA = makeNavItem('a');
  const disabledProp = makeNavItem('b', { disabled: true });
  const ariaDisabled = makeNavItem('c', { ariaDisabled: true });
  const attrDisabled = makeNavItem('d', { disabledAttr: true });
  const hiddenItem = makeNavItem('hidden', { visible: false });
  const ariaHiddenItem = makeNavItem('aria-hidden', { ariaHidden: true });
  const enabledE = makeNavItem('e');

  assert.equal(isNavigableItemDisabled(enabledA), false);
  assert.equal(isNavigableItemDisabled(disabledProp), true);
  assert.equal(isNavigableItemDisabled(ariaDisabled), true);
  assert.equal(isNavigableItemDisabled(attrDisabled), true);

  let queriedSelector = '';
  const container: NavigableContainerLike = {
    querySelectorAll: <E extends Element = Element>(selector: string) => {
      queriedSelector = selector;
      return [
        enabledA,
        disabledProp,
        ariaDisabled,
        attrDisabled,
        hiddenItem,
        ariaHiddenItem,
        enabledE,
      ] as unknown as NodeListOf<E>;
    },
  };

  assert.deepEqual(getNavigableRoleItems(null, 'menu'), []);
  const visible = getNavigableRoleItems(container, 'menu');
  assert.match(queriedSelector, /menuitem/);
  assert.deepEqual(
    visible.map((item) => (item as FakeNavItem).name),
    ['a', 'b', 'c', 'd', 'e'],
  );

  // Navigation skips disabled/aria-disabled items and wraps cleanly
  assert.equal(getNextEnabledIndex(0, visible, 'ArrowDown'), 4);
  assert.equal(getNextEnabledIndex(4, visible, 'ArrowDown'), 0);
  assert.equal(getNextEnabledIndex(-1, visible, 'ArrowDown'), 0);
  assert.equal(getNextEnabledIndex(0, visible, 'ArrowUp'), 4);
  assert.equal(getNextEnabledIndex(4, visible, 'ArrowUp'), 0);
  assert.equal(getNextEnabledIndex(-1, visible, 'ArrowUp'), 4);
  assert.equal(getNextEnabledIndex(4, visible, 'Home'), 0);
  assert.equal(getNextEnabledIndex(0, visible, 'End'), 4);
  assert.equal(getNextEnabledIndex(0, visible, 'Tab'), null);
  assert.equal(getNextEnabledIndex(0, [], 'ArrowDown'), null);

  // All-disabled list returns null for all keys
  const allDisabled = [disabledProp, ariaDisabled];
  assert.equal(getNextEnabledIndex(0, allDisabled, 'ArrowDown'), null);
  assert.equal(getNextEnabledIndex(0, allDisabled, 'ArrowUp'), null);
  assert.equal(getNextEnabledIndex(0, allDisabled, 'Home'), null);
  assert.equal(getNextEnabledIndex(0, allDisabled, 'End'), null);

  // syncRovingTabIndex sets tabIndex=0 only on active enabled item
  assert.equal(syncRovingTabIndex(visible, 1), 0);
  assert.equal(enabledA.tabIndex, 0);
  assert.equal(disabledProp.tabIndex, -1);
  assert.equal(enabledE.tabIndex, -1);
  assert.equal(syncRovingTabIndex(allDisabled, 0), -1);
});

test('R327: handleVerticalNavKeyDown traverses role items, preserves Home/End in text inputs, and stops propagation', () => {
  const first = makeNavItem('first');
  const midDisabled = makeNavItem('mid', { disabled: true });
  const last = makeNavItem('last');
  const container: NavigableContainerLike = {
    querySelectorAll: <E extends Element = Element>() =>
      [first, midDisabled, last] as unknown as NodeListOf<E>,
  };

  let stopped = 0;
  const makeNavEvent = (key: string) => {
    const ev = {
      key,
      prevented: 0,
      preventDefault: () => {
        ev.prevented += 1;
      },
      stopPropagation: () => {
        stopped += 1;
      },
    };
    return ev;
  };

  // Text input preserves Home and End for caret editing, while ArrowDown moves into options
  const fakeInput = { tagName: 'INPUT' } as unknown as EventTarget;
  const inputHome = makeNavEvent('Home');
  assert.equal(
    handleVerticalNavKeyDown({
      event: inputHome,
      container,
      roleMode: 'listbox',
      activeElement: fakeInput,
    }),
    false,
  );
  assert.equal(inputHome.prevented, 0);

  const inputDown = makeNavEvent('ArrowDown');
  assert.equal(
    handleVerticalNavKeyDown({
      event: inputDown,
      container,
      roleMode: 'listbox',
      activeElement: fakeInput,
    }),
    true,
  );
  assert.equal(inputDown.prevented, 1);
  assert.equal(stopped, 1);
  assert.equal(first.focused, 1);
  assert.equal(first.tabIndex, 0);
  assert.equal(last.tabIndex, -1);

  // ArrowDown from first skips midDisabled and focuses last
  const downFromFirst = makeNavEvent('ArrowDown');
  assert.equal(
    handleVerticalNavKeyDown({
      event: downFromFirst,
      container,
      roleMode: 'listbox',
      activeElement: first as unknown as EventTarget,
    }),
    true,
  );
  assert.equal(last.focused, 1);
  assert.equal(last.tabIndex, 0);
  assert.equal(first.tabIndex, -1);

  // Unhandled key returns false
  assert.equal(
    handleVerticalNavKeyDown({
      event: makeNavEvent('Escape'),
      container,
      roleMode: 'listbox',
      activeElement: last as unknown as EventTarget,
    }),
    false,
  );
});
