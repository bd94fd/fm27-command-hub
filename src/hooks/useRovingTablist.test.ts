import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildTabElementIds,
  createRovingTablistController,
  getTabPanelProps,
  resolveRovingTabIndex,
  sanitizeTabIdSegment,
  useRovingTablist,
} from './useRovingTablist.ts';

function makeKeyEvent(key: string): {
  key: string;
  prevented: boolean;
  preventDefault: () => void;
} {
  const ev = {
    key,
    prevented: false,
    preventDefault() {
      ev.prevented = true;
    },
  };
  return ev;
}

test('sanitizeTabIdSegment and buildTabElementIds produce deterministic valid IDs', () => {
  assert.equal(sanitizeTabIdSegment(':r1:'), 'r1');
  assert.equal(sanitizeTabIdSegment('  squad views / 1  '), 'squad-views-1');
  assert.equal(sanitizeTabIdSegment('   '), 'item');

  const ids = buildTabElementIds('squad-views', 'analytics');
  assert.deepEqual(ids, {
    tabId: 'squad-views-tab-analytics',
    panelId: 'squad-views-panel-analytics',
  });

  assert.deepEqual(getTabPanelProps('squad-views', 'analytics'), {
    role: 'tabpanel',
    id: 'squad-views-panel-analytics',
    'aria-labelledby': 'squad-views-tab-analytics',
  });
});

test('resolveRovingTabIndex wraps ArrowRight, ArrowLeft, Home, and End cleanly', () => {
  assert.equal(resolveRovingTabIndex(0, 'ArrowRight', 3), 1);
  assert.equal(resolveRovingTabIndex(2, 'ArrowRight', 3), 0);
  assert.equal(resolveRovingTabIndex(0, 'ArrowLeft', 3), 2);
  assert.equal(resolveRovingTabIndex(2, 'ArrowLeft', 3), 1);
  assert.equal(resolveRovingTabIndex(2, 'Home', 3), 0);
  assert.equal(resolveRovingTabIndex(0, 'End', 3), 2);
  assert.equal(resolveRovingTabIndex(1, 'Tab', 3), null);
  assert.equal(resolveRovingTabIndex(0, 'ArrowRight', 0), null);
});

test('createRovingTablistController enforces roving tabIndex, aria-controls, and automatic activation', () => {
  const items = ['table', 'analytics', 'compare'] as const;
  const focused: string[] = [];
  const selected: string[] = [];
  const tabRefs = items.map((id) => ({
    focus: () => {
      focused.push(id);
    },
  }));

  const ctrl = createRovingTablistController({
    items,
    activeId: 'table',
    ariaLabel: 'Squad views',
    idPrefix: 'squad-views',
    activationMode: 'automatic',
    onChange: (next) => selected.push(next),
    tabRefs,
  });

  assert.deepEqual(ctrl.getTablistProps(), {
    role: 'tablist',
    'aria-label': 'Squad views',
  });

  const t0 = ctrl.getTabProps('table', 0);
  const t1 = ctrl.getTabProps('analytics', 1);
  const t2 = ctrl.getTabProps('compare', 2);

  assert.equal(t0.tabIndex, 0);
  assert.equal(t0['aria-selected'], true);
  assert.equal(t0['aria-controls'], 'squad-views-panel-table');
  assert.equal(t1.tabIndex, -1);
  assert.equal(t1['aria-selected'], false);
  assert.equal(t2.tabIndex, -1);

  assert.deepEqual(ctrl.getPanelProps('table'), {
    role: 'tabpanel',
    id: 'squad-views-panel-table',
    'aria-labelledby': 'squad-views-tab-table',
  });

  // ArrowRight moves focus and activates next tab
  const evRight = makeKeyEvent('ArrowRight');
  t0.onKeyDown(evRight as unknown as React.KeyboardEvent<HTMLButtonElement>);
  assert.equal(evRight.prevented, true);
  assert.deepEqual(focused, ['analytics']);
  assert.deepEqual(selected, ['analytics']);

  // ArrowLeft from first tab wraps to last tab
  const evLeft = makeKeyEvent('ArrowLeft');
  t0.onKeyDown(evLeft as unknown as React.KeyboardEvent<HTMLButtonElement>);
  assert.equal(evLeft.prevented, true);
  assert.equal(focused[focused.length - 1], 'compare');
  assert.equal(selected[selected.length - 1], 'compare');

  // End jumps to last tab; Home jumps to first tab
  const evEnd = makeKeyEvent('End');
  t1.onKeyDown(evEnd as unknown as React.KeyboardEvent<HTMLButtonElement>);
  assert.equal(evEnd.prevented, true);
  assert.equal(focused[focused.length - 1], 'compare');

  const evHome = makeKeyEvent('Home');
  t2.onKeyDown(evHome as unknown as React.KeyboardEvent<HTMLButtonElement>);
  assert.equal(evHome.prevented, true);
  assert.equal(focused[focused.length - 1], 'table');

  // Unhandled key does not preventDefault
  const evOther = makeKeyEvent('Tab');
  t0.onKeyDown(evOther as unknown as React.KeyboardEvent<HTMLButtonElement>);
  assert.equal(evOther.prevented, false);

  // Clicking a tab invokes onChange
  t2.onClick();
  assert.equal(selected[selected.length - 1], 'compare');

  // Ref callback assigns element slot
  t0.ref(null);
  assert.equal(tabRefs[0], null);
});

test('createRovingTablistController supports manual activation and fallback tab stop when activeId is absent', () => {
  const items = ['radar', 'pizza', 'bars'] as const;
  const focused: string[] = [];
  const selected: string[] = [];
  const tabRefs = items.map((id) => ({
    focus: () => {
      focused.push(id);
    },
  }));

  const ctrl = createRovingTablistController({
    items,
    activeId: 'h2h' as unknown as (typeof items)[number],
    ariaLabel: 'Compare tray view mode',
    idPrefix: 'compare-tray',
    activationMode: 'manual',
    onChange: (next) => selected.push(next),
    tabRefs,
  });

  // Fallback: when activeId is not in items, first tab remains keyboard reachable
  assert.equal(ctrl.getTabProps('radar', 0).tabIndex, 0);
  assert.equal(ctrl.getTabProps('pizza', 1).tabIndex, -1);

  // Manual mode: ArrowRight moves focus without calling onChange
  const evRight = makeKeyEvent('ArrowRight');
  ctrl
    .getTabProps('radar', 0)
    .onKeyDown(evRight as unknown as React.KeyboardEvent<HTMLButtonElement>);
  assert.equal(evRight.prevented, true);
  assert.deepEqual(focused, ['pizza']);
  assert.deepEqual(selected, []);

  // Manual mode: Enter activates focused tab
  const evEnter = makeKeyEvent('Enter');
  ctrl
    .getTabProps('pizza', 1)
    .onKeyDown(evEnter as unknown as React.KeyboardEvent<HTMLButtonElement>);
  assert.equal(evEnter.prevented, true);
  assert.deepEqual(selected, ['pizza']);

  // Manual mode: Space activates focused tab
  const evSpace = makeKeyEvent(' ');
  ctrl
    .getTabProps('bars', 2)
    .onKeyDown(evSpace as unknown as React.KeyboardEvent<HTMLButtonElement>);
  assert.equal(evSpace.prevented, true);
  assert.deepEqual(selected, ['pizza', 'bars']);
});

test('useRovingTablist renders matching tablist, tab, and tabpanel attributes via React SSR', () => {
  const tabs = ['chart', 'list'] as const;
  const Harness: React.FC<{ idPrefix?: string }> = ({ idPrefix }) => {
    const { getTablistProps, getTabProps, getPanelProps } = useRovingTablist({
      items: tabs,
      activeId: 'chart',
      onChange: () => {},
      ariaLabel: 'View mode',
      idPrefix,
    });
    return React.createElement(
      'div',
      null,
      React.createElement(
        'div',
        getTablistProps(),
        tabs.map((id, idx) =>
          React.createElement('button', { key: id, ...getTabProps(id, idx) }, id),
        ),
      ),
      React.createElement('div', getPanelProps('chart'), 'Panel content'),
    );
  };

  const withPrefix = renderToStaticMarkup(React.createElement(Harness, { idPrefix: 'xg-mode' }));
  assert.match(withPrefix, /role="tablist"/);
  assert.match(withPrefix, /aria-label="View mode"/);
  assert.match(withPrefix, /id="xg-mode-tab-chart"/);
  assert.match(withPrefix, /aria-controls="xg-mode-panel-chart"/);
  assert.match(withPrefix, /tabindex="0"/);
  assert.match(withPrefix, /tabindex="-1"/);
  assert.match(withPrefix, /role="tabpanel"/);
  assert.match(withPrefix, /id="xg-mode-panel-chart"/);
  assert.match(withPrefix, /aria-labelledby="xg-mode-tab-chart"/);

  // Without explicit idPrefix, React useId() produces valid matching IDs
  const autoHtml = renderToStaticMarkup(React.createElement(Harness));
  const controlsMatch = autoHtml.match(/aria-controls="([^"]+)"/);
  const panelIdMatch = autoHtml.match(/role="tabpanel"[^>]*id="([^"]+)"/);
  assert.ok(controlsMatch && panelIdMatch);
  assert.equal(controlsMatch[1], panelIdMatch[1]);
});

test('R814: createRovingTablistController.focusTab focuses valid tabs and skips unfocusable or unknown targets', () => {
  const items = ['overview', 'best_xi', 'loaned_out'] as const;
  const focused: string[] = [];

  const makeMockTab = (
    id: string,
    overrides: Partial<{
      isConnected: boolean;
      disabled: boolean;
      ariaDisabled: string | null;
      hidden: boolean;
    }> = {},
  ) =>
    ({
      isConnected: overrides.isConnected ?? true,
      disabled: overrides.disabled ?? false,
      hidden: overrides.hidden ?? false,
      getAttribute: (name: string) =>
        name === 'aria-disabled' ? (overrides.ariaDisabled ?? null) : null,
      closest: () => null,
      focus: () => {
        focused.push(id);
      },
    }) as unknown as HTMLButtonElement;

  const tabRefs: Array<HTMLButtonElement | null> = [
    makeMockTab('overview'),
    makeMockTab('best_xi'),
    makeMockTab('loaned_out', { disabled: true }),
  ];

  const ctrl = createRovingTablistController({
    items,
    activeId: 'overview',
    ariaLabel: 'Season recap sections',
    idPrefix: 'season-recap',
    activationMode: 'automatic',
    onChange: () => {},
    tabRefs,
  });

  // Valid focusable tab receives focus
  assert.equal(ctrl.focusTab('best_xi'), true);
  assert.deepEqual(focused, ['best_xi']);

  // Disabled tab is skipped
  assert.equal(ctrl.focusTab('loaned_out'), false);
  assert.deepEqual(focused, ['best_xi']);

  // Disconnected, aria-disabled, hidden, null, or unknown tabs are skipped
  tabRefs[1] = makeMockTab('best_xi', { isConnected: false });
  assert.equal(ctrl.focusTab('best_xi'), false);

  tabRefs[1] = makeMockTab('best_xi', { ariaDisabled: 'true' });
  assert.equal(ctrl.focusTab('best_xi'), false);

  tabRefs[1] = makeMockTab('best_xi', { hidden: true });
  assert.equal(ctrl.focusTab('best_xi'), false);

  tabRefs[1] = null;
  assert.equal(ctrl.focusTab('best_xi'), false);

  assert.equal(ctrl.focusTab('missing' as unknown as (typeof items)[number]), false);
  assert.deepEqual(focused, ['best_xi']);
});
