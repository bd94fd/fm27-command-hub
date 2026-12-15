import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getNextListboxIndex,
  getOptionTabIndex,
  handleListboxKeyDown,
  isListboxSelectionKey,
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
