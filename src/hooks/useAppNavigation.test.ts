import assert from 'node:assert/strict';
import test from 'node:test';
import { createDomTestEnv, renderHook } from '../testUtils/hookTestHarness.ts';
import { resolveInitialSection, resolveTabTarget, useAppNavigation } from './useAppNavigation.ts';

test('resolveInitialSection reads ?tab= and ?panel= before the first render', () => {
  assert.deepEqual(resolveInitialSection(''), {
    tab: 'sync',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
  });

  assert.deepEqual(resolveInitialSection('?tab=squad'), {
    tab: 'squad',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
  });

  assert.deepEqual(resolveInitialSection('?tab=sync&panel=finances'), {
    tab: 'sync',
    hubPanel: 'finances',
    tacticsSubTab: 'pitch',
  });

  assert.deepEqual(resolveInitialSection('?tab=tactics&panel=setpieces'), {
    tab: 'tactics',
    hubPanel: 'analyst',
    tacticsSubTab: 'setpieces',
  });
});

test('resolveInitialSection keeps old setpieces links and PWA shortcuts working', () => {
  assert.deepEqual(resolveInitialSection('?tab=setpieces'), {
    tab: 'tactics',
    hubPanel: 'analyst',
    tacticsSubTab: 'setpieces',
  });

  assert.deepEqual(resolveInitialSection('?action=sync'), {
    tab: 'sync',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
  });

  assert.equal(resolveInitialSection('?tab=nowhere').tab, 'sync');
});

test('a panel from the other tab never leaks into the hub or tactics state', () => {
  const sync = resolveInitialSection('?tab=sync&panel=pitch');
  assert.equal(sync.hubPanel, 'analyst');
  assert.equal(sync.tacticsSubTab, 'pitch');

  const tactics = resolveInitialSection('?tab=tactics&panel=finances');
  assert.equal(tactics.tacticsSubTab, 'pitch');
  assert.equal(tactics.hubPanel, 'analyst');
});

test('resolveTabTarget maps a tab to the section the address bar should show', () => {
  assert.deepEqual(resolveTabTarget('setpieces', 'analyst'), {
    tab: 'tactics',
    panel: 'setpieces',
  });
  assert.deepEqual(resolveTabTarget('tactics', 'analyst'), { tab: 'tactics', panel: 'pitch' });
  assert.deepEqual(resolveTabTarget('tactics', 'analyst', 'prep'), {
    tab: 'tactics',
    panel: 'prep',
  });
  assert.deepEqual(resolveTabTarget('tactics', 'analyst', 'setpieces'), {
    tab: 'tactics',
    panel: 'setpieces',
  });
  assert.deepEqual(resolveTabTarget('tactics', 'analyst', 'finances' as unknown as 'pitch'), {
    tab: 'tactics',
    panel: 'pitch',
  });
  assert.deepEqual(resolveTabTarget('sync', 'journey'), { tab: 'sync', panel: 'journey' });
  assert.deepEqual(resolveTabTarget('squad', 'journey'), { tab: 'squad', panel: null });
  assert.deepEqual(resolveTabTarget('staff', 'journey'), { tab: 'staff', panel: null });
});

test('runtime: useAppNavigation persists recentViews, handles overlay-aware selectTab, openRecentView, and popstate', (t) => {
  const env = createDomTestEnv({ url: 'https://fm27.test/?tab=squad' });
  t.after(env.cleanup);

  let pushCalls = 0;
  let replaceCalls = 0;
  let scrollCalls = 0;
  const origPush = env.window.history.pushState.bind(env.window.history);
  const origReplace = env.window.history.replaceState.bind(env.window.history);
  env.window.history.pushState = (data, unused, url) => {
    pushCalls += 1;
    origPush(data, unused, url);
  };
  env.window.history.replaceState = (data, unused, url) => {
    replaceCalls += 1;
    origReplace(data, unused, url);
  };
  env.window.scrollTo = () => {
    scrollCalls += 1;
  };

  let overlayOpen = false;
  const { result, unmount, act } = renderHook(() => useAppNavigation(() => overlayOpen, false), {
    env,
  });
  t.after(unmount);

  // Explicit ?tab=squad starts with mobileHomeOpen = false and records recent view
  assert.equal(result.current.activeTab, 'squad');
  assert.equal(result.current.mobileHomeOpen, false);
  assert.equal(result.current.recentViews[0]?.href, '?tab=squad');
  assert.ok(env.window.localStorage.getItem('fm27_recent_views_v1')?.includes('?tab=squad'));

  // selectTab without overlay pushes history
  act(() => {
    result.current.selectTab('tactics', 'prep');
  });
  assert.equal(result.current.activeTab, 'tactics');
  assert.equal(result.current.tacticsSubTab, 'prep');
  assert.equal(pushCalls, 1);
  assert.equal(scrollCalls, 1);

  // selectTab with overlay open replaces history instead of pushing
  overlayOpen = true;
  const replaceBeforeOverlaySelect = replaceCalls;
  act(() => {
    result.current.selectTab('setpieces');
  });
  assert.equal(result.current.activeTab, 'tactics');
  assert.equal(result.current.tacticsSubTab, 'setpieces');
  assert.equal(pushCalls, 1);
  assert.ok(replaceCalls > replaceBeforeOverlaySelect);

  // openMobileHome and changeHubPanel / changeTacticsSubTab
  overlayOpen = false;
  act(() => {
    result.current.openMobileHome();
  });
  assert.equal(result.current.mobileHomeOpen, true);

  act(() => {
    result.current.changeHubPanel('finances');
  });
  assert.equal(result.current.hubPanel, 'finances');
  assert.equal(result.current.mobileHomeOpen, false);

  act(() => {
    result.current.changeTacticsSubTab('pitch');
  });
  assert.equal(result.current.tacticsSubTab, 'pitch');

  // openRecentView ignores invalid href and navigates on valid href
  const pushBeforeRecent = pushCalls;
  act(() => {
    result.current.openRecentView('?tab=unknown');
  });
  assert.equal(pushCalls, pushBeforeRecent);

  act(() => {
    result.current.openRecentView('?tab=sync&panel=journey');
  });
  assert.equal(result.current.activeTab, 'sync');
  assert.equal(result.current.hubPanel, 'journey');
  assert.equal(pushCalls, pushBeforeRecent + 1);

  // popstate restores tab, panel, and mobileHomeOpen
  act(() => {
    env.window.dispatchEvent(
      new env.window.PopStateEvent('popstate', {
        state: { __fm27Tab: 'tactics', __fm27Panel: 'setpieces', __fm27MobileHome: true },
      }),
    );
  });
  assert.equal(result.current.activeTab, 'tactics');
  assert.equal(result.current.tacticsSubTab, 'setpieces');
  assert.equal(result.current.mobileHomeOpen, true);
});

test('runtime: useAppNavigation redirects quality panel to analyst when developerDiagnosticsEnabled turns off', (t) => {
  const env = createDomTestEnv({ url: 'https://fm27.test/?tab=sync&panel=quality' });
  t.after(env.cleanup);

  env.window.scrollTo = () => {};

  const { result, rerender, unmount, act } = renderHook(
    (diagnosticsEnabled: boolean) => useAppNavigation(() => false, diagnosticsEnabled),
    { env, initialProps: true },
  );
  t.after(unmount);

  assert.equal(result.current.activeTab, 'sync');
  assert.equal(result.current.hubPanel, 'quality');

  // Disabling developerDiagnosticsEnabled redirects quality -> analyst
  rerender(false);
  assert.equal(result.current.hubPanel, 'analyst');

  // Requesting quality while disabled stays on analyst
  act(() => {
    result.current.selectTab('sync', 'quality');
  });
  assert.equal(result.current.hubPanel, 'analyst');

  act(() => {
    result.current.openRecentView('?tab=sync&panel=quality');
  });
  assert.equal(result.current.hubPanel, 'analyst');
});
