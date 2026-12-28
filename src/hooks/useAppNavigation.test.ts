import assert from 'node:assert/strict';
import test from 'node:test';
import { createDomTestEnv, renderHook } from '../testUtils/hookTestHarness.ts';
import { resolveInitialSection, resolveTabTarget, useAppNavigation } from './useAppNavigation.ts';

test('resolveInitialSection reads ?tab= and ?panel= before the first render', () => {
  assert.deepEqual(resolveInitialSection(''), {
    tab: 'sync',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
    recruitmentPanel: 'decisions',
    squadPanel: 'table',
    matchesPanel: 'matches',
    staffPanel: 'directory',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: null,
    explicitMatchesPanel: null,
    explicitStaffPanel: null,
  });

  assert.deepEqual(resolveInitialSection('?tab=squad'), {
    tab: 'squad',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
    recruitmentPanel: 'decisions',
    squadPanel: 'table',
    matchesPanel: 'matches',
    staffPanel: 'directory',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: null,
    explicitMatchesPanel: null,
    explicitStaffPanel: null,
  });

  assert.deepEqual(resolveInitialSection('?tab=sync&panel=finances'), {
    tab: 'sync',
    hubPanel: 'finances',
    tacticsSubTab: 'pitch',
    recruitmentPanel: 'decisions',
    squadPanel: 'table',
    matchesPanel: 'matches',
    staffPanel: 'directory',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: null,
    explicitMatchesPanel: null,
    explicitStaffPanel: null,
  });

  assert.deepEqual(resolveInitialSection('?tab=tactics&panel=setpieces'), {
    tab: 'tactics',
    hubPanel: 'analyst',
    tacticsSubTab: 'setpieces',
    recruitmentPanel: 'decisions',
    squadPanel: 'table',
    matchesPanel: 'matches',
    staffPanel: 'directory',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: null,
    explicitMatchesPanel: null,
    explicitStaffPanel: null,
  });

  assert.deepEqual(resolveInitialSection('?tab=recruitment&panel=shortlist'), {
    tab: 'recruitment',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
    recruitmentPanel: 'shortlist',
    squadPanel: 'table',
    matchesPanel: 'matches',
    staffPanel: 'directory',
    explicitRecruitmentPanel: 'shortlist',
    explicitSquadPanel: null,
    explicitMatchesPanel: null,
    explicitStaffPanel: null,
  });

  assert.deepEqual(resolveInitialSection('?tab=squad&panel=training'), {
    tab: 'squad',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
    recruitmentPanel: 'decisions',
    squadPanel: 'training',
    matchesPanel: 'matches',
    staffPanel: 'directory',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: 'training',
    explicitMatchesPanel: null,
    explicitStaffPanel: null,
  });

  assert.deepEqual(resolveInitialSection('?tab=matches&panel=trends'), {
    tab: 'matches',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
    recruitmentPanel: 'decisions',
    squadPanel: 'table',
    matchesPanel: 'trends',
    staffPanel: 'directory',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: null,
    explicitMatchesPanel: 'trends',
    explicitStaffPanel: null,
  });

  assert.deepEqual(resolveInitialSection('?tab=staff&panel=targets'), {
    tab: 'staff',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
    recruitmentPanel: 'decisions',
    squadPanel: 'table',
    matchesPanel: 'matches',
    staffPanel: 'targets',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: null,
    explicitMatchesPanel: null,
    explicitStaffPanel: 'targets',
  });
});

test('resolveInitialSection keeps old setpieces links and PWA shortcuts working', () => {
  assert.deepEqual(resolveInitialSection('?tab=setpieces'), {
    tab: 'tactics',
    hubPanel: 'analyst',
    tacticsSubTab: 'setpieces',
    recruitmentPanel: 'decisions',
    squadPanel: 'table',
    matchesPanel: 'matches',
    staffPanel: 'directory',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: null,
    explicitMatchesPanel: null,
    explicitStaffPanel: null,
  });

  assert.deepEqual(resolveInitialSection('?action=sync'), {
    tab: 'sync',
    hubPanel: 'analyst',
    tacticsSubTab: 'pitch',
    recruitmentPanel: 'decisions',
    squadPanel: 'table',
    matchesPanel: 'matches',
    staffPanel: 'directory',
    explicitRecruitmentPanel: null,
    explicitSquadPanel: null,
    explicitMatchesPanel: null,
    explicitStaffPanel: null,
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
  assert.deepEqual(resolveTabTarget('squad', 'journey'), { tab: 'squad', panel: 'table' });
  assert.deepEqual(resolveTabTarget('squad', 'journey', 'pitch', 'decisions', 'training'), {
    tab: 'squad',
    panel: 'training',
  });
  assert.deepEqual(resolveTabTarget('recruitment', 'journey', 'pitch', 'shortlist'), {
    tab: 'recruitment',
    panel: 'shortlist',
  });
  assert.deepEqual(resolveTabTarget('matches', 'journey'), { tab: 'matches', panel: 'matches' });
  assert.deepEqual(
    resolveTabTarget('matches', 'journey', 'pitch', 'decisions', 'table', 'trends'),
    { tab: 'matches', panel: 'trends' },
  );
  assert.deepEqual(resolveTabTarget('staff', 'journey'), { tab: 'staff', panel: 'directory' });
  assert.deepEqual(
    resolveTabTarget('staff', 'journey', 'pitch', 'decisions', 'table', 'matches', 'targets'),
    { tab: 'staff', panel: 'targets' },
  );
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

test('R641: useAppNavigation persists recruitment and squad sub-panels across URL, Recent Views, and popstate', (t) => {
  const env = createDomTestEnv({ url: 'https://fm27.test/?tab=recruitment&panel=shortlist' });
  t.after(env.cleanup);
  env.window.scrollTo = () => {};

  const { result, unmount, act } = renderHook(() => useAppNavigation(() => false, false), { env });
  t.after(unmount);

  assert.equal(result.current.activeTab, 'recruitment');
  assert.equal(result.current.recruitmentSubTab, 'shortlist');
  assert.equal(result.current.recruitmentPanelRequest?.view, 'shortlist');
  assert.equal(result.current.navSection.panel, 'shortlist');
  assert.equal(result.current.recentViews[0]?.href, '?tab=recruitment&panel=shortlist');
  assert.equal(result.current.recentViews[0]?.label, 'Transfers · Shortlist');

  act(() => {
    result.current.changeRecruitmentSubTab('audit');
  });
  assert.equal(result.current.recruitmentSubTab, 'audit');
  assert.equal(env.window.location.search, '?tab=recruitment&panel=audit');
  assert.equal(result.current.recentViews[0]?.label, 'Transfers · Depth Audit');

  act(() => {
    result.current.selectTab({ tab: 'squad', panel: 'training' });
  });
  assert.equal(result.current.activeTab, 'squad');
  assert.equal(result.current.squadSubTab, 'training');
  assert.equal(env.window.location.search, '?tab=squad&panel=training');
  assert.equal(result.current.recentViews[0]?.label, 'Squad · Training');

  act(() => {
    result.current.changeSquadSubTab('progression');
  });
  assert.equal(result.current.squadSubTab, 'progression');
  assert.equal(env.window.location.search, '?tab=squad&panel=progression');

  act(() => {
    result.current.openRecentView('?tab=recruitment&panel=shortlist');
  });
  assert.equal(result.current.activeTab, 'recruitment');
  assert.equal(result.current.recruitmentSubTab, 'shortlist');
  assert.equal(result.current.recruitmentPanelRequest?.view, 'shortlist');

  act(() => {
    env.window.dispatchEvent(
      new env.window.PopStateEvent('popstate', {
        state: { __fm27Tab: 'squad', __fm27Panel: 'training', __fm27MobileHome: false },
      }),
    );
  });
  assert.equal(result.current.activeTab, 'squad');
  assert.equal(result.current.squadSubTab, 'training');
  assert.equal(result.current.squadPanelRequest?.view, 'training');
});

test('R671: useAppNavigation persists matches and staff sub-panels across URL, Recent Views, and popstate', (t) => {
  const env = createDomTestEnv({ url: 'https://fm27.test/?tab=matches&panel=trends' });
  t.after(env.cleanup);
  env.window.scrollTo = () => {};

  const { result, unmount, act } = renderHook(() => useAppNavigation(() => false, false), { env });
  t.after(unmount);

  assert.equal(result.current.activeTab, 'matches');
  assert.equal(result.current.matchesSubTab, 'trends');
  assert.equal(result.current.matchesPanelRequest?.view, 'trends');
  assert.equal(result.current.navSection.panel, 'trends');
  assert.equal(result.current.recentViews[0]?.href, '?tab=matches&panel=trends');
  assert.equal(result.current.recentViews[0]?.label, 'Matches · Trends & xG');

  act(() => {
    result.current.changeMatchesSubTab('matches');
  });
  assert.equal(result.current.matchesSubTab, 'matches');
  assert.equal(env.window.location.search, '?tab=matches&panel=matches');
  assert.equal(result.current.recentViews[0]?.label, 'Matches');

  act(() => {
    result.current.selectTab({ tab: 'staff', panel: 'chart' });
  });
  assert.equal(result.current.activeTab, 'staff');
  assert.equal(result.current.staffSubTab, 'chart');
  assert.equal(result.current.staffPanelRequest?.view, 'chart');
  assert.equal(env.window.location.search, '?tab=staff&panel=chart');
  assert.equal(result.current.recentViews[0]?.label, 'Staff · Org Chart');

  act(() => {
    result.current.changeStaffSubTab('targets');
  });
  assert.equal(result.current.staffSubTab, 'targets');
  assert.equal(env.window.location.search, '?tab=staff&panel=targets');
  assert.equal(result.current.recentViews[0]?.label, 'Staff · Hire Targets');

  act(() => {
    env.window.dispatchEvent(
      new env.window.PopStateEvent('popstate', {
        state: { __fm27Tab: 'matches', __fm27Panel: 'trends', __fm27MobileHome: false },
      }),
    );
  });
  assert.equal(result.current.activeTab, 'matches');
  assert.equal(result.current.matchesSubTab, 'trends');
  assert.equal(result.current.matchesPanelRequest?.view, 'trends');
});

test('R901: selectTab forwards conquest-dex focus to matchesPanelRequest without changing URL or calling scrollToTop', (t) => {
  const env = createDomTestEnv({ url: 'https://fm27.test/?tab=sync&panel=journey' });
  t.after(env.cleanup);
  let scrollCalls = 0;
  env.window.scrollTo = () => {
    scrollCalls += 1;
  };

  const { result, unmount, act } = renderHook(() => useAppNavigation(() => false, false), { env });
  t.after(unmount);

  act(() => {
    result.current.selectTab({ tab: 'matches', panel: 'matches', focus: 'conquest-dex' });
  });

  assert.equal(result.current.activeTab, 'matches');
  assert.equal(result.current.matchesSubTab, 'matches');
  assert.equal(env.window.location.search, '?tab=matches&panel=matches');
  assert.equal(result.current.matchesPanelRequest?.view, 'matches');
  assert.equal(result.current.matchesPanelRequest?.focus, 'conquest-dex');
  assert.equal(scrollCalls, 0, 'Conquest Dex focus navigation must skip scrollToTop');

  // Normal Matches navigation leaves focus unset and restores scrollToTop
  act(() => {
    result.current.selectTab('matches', 'matches');
  });

  assert.equal(result.current.activeTab, 'matches');
  assert.equal(result.current.matchesSubTab, 'matches');
  assert.equal(env.window.location.search, '?tab=matches&panel=matches');
  assert.equal(result.current.matchesPanelRequest?.view, 'matches');
  assert.equal(result.current.matchesPanelRequest?.focus, undefined);
  assert.equal(scrollCalls, 1, 'Normal Matches navigation must call scrollToTop');
});

test('useAppNavigation clears subPanelRequest on plain selectTab, non-subpanel applySection, and manual sub-tab changes with monotonic requestIds', (t) => {
  const env = createDomTestEnv({ url: 'https://fm27.test/?tab=matches&panel=trends' });
  t.after(env.cleanup);
  env.window.scrollTo = () => {};

  const { result, unmount, act } = renderHook(() => useAppNavigation(() => false, false), { env });
  t.after(unmount);
  const current = () => result.current;

  // Initial deep link creates requestId 1
  assert.equal(current().matchesPanelRequest?.view, 'trends');
  assert.equal(current().matchesPanelRequest?.requestId, 1);

  // Plain selectTab to Hub clears subPanelRequest
  act(() => {
    current().selectTab('sync');
  });
  assert.equal(current().activeTab, 'sync');
  assert.equal(current().matchesPanelRequest, null);
  assert.equal(current().squadPanelRequest, null);
  assert.equal(current().recruitmentPanelRequest, null);
  assert.equal(current().staffPanelRequest, null);

  // Plain selectTab back to Matches leaves matchesPanelRequest null
  act(() => {
    current().selectTab('matches');
  });
  assert.equal(current().activeTab, 'matches');
  assert.equal(current().matchesPanelRequest, null);

  // Next explicit panel request gets strictly increasing requestId (2, never reusing 1)
  act(() => {
    current().selectTab({ tab: 'squad', panel: 'analytics' });
  });
  assert.equal(current().squadPanelRequest?.view, 'analytics');
  assert.equal(current().squadPanelRequest?.requestId, 2);

  // Manual squad sub-tab change clears squadPanelRequest
  act(() => {
    current().changeSquadSubTab('training');
  });
  assert.equal(current().squadSubTab, 'training');
  assert.equal(current().squadPanelRequest, null);

  // Explicit recruitment request gets requestId 3; manual recruitment change clears it
  act(() => {
    current().selectTab({ tab: 'recruitment', panel: 'shortlist' });
  });
  assert.equal(current().recruitmentPanelRequest?.requestId, 3);
  act(() => {
    current().changeRecruitmentSubTab('audit');
  });
  assert.equal(current().recruitmentPanelRequest, null);

  // Explicit matches request gets requestId 4; manual matches change clears it
  act(() => {
    current().selectTab({ tab: 'matches', panel: 'matches' });
  });
  assert.equal(current().matchesPanelRequest?.requestId, 4);
  act(() => {
    current().changeMatchesSubTab('trends');
  });
  assert.equal(current().matchesPanelRequest, null);

  // Explicit staff request gets requestId 5; manual staff change clears it
  act(() => {
    current().selectTab({ tab: 'staff', panel: 'chart' });
  });
  assert.equal(current().staffPanelRequest?.requestId, 5);
  act(() => {
    current().changeStaffSubTab('targets');
  });
  assert.equal(current().staffPanelRequest, null);

  // Explicit request followed by applySection (popstate) outside the 4 workspaces clears subPanelRequest
  act(() => {
    current().selectTab({ tab: 'staff', panel: 'matrix' });
  });
  assert.equal(current().staffPanelRequest?.requestId, 6);
  act(() => {
    env.window.dispatchEvent(
      new env.window.PopStateEvent('popstate', {
        state: { __fm27Tab: 'tactics', __fm27Panel: 'pitch', __fm27MobileHome: false },
      }),
    );
  });
  assert.equal(current().activeTab, 'tactics');
  assert.equal(current().staffPanelRequest, null);

  // Subsequent openRecentView gets requestId 7
  act(() => {
    current().openRecentView('?tab=matches&panel=trends');
  });
  assert.equal(current().matchesPanelRequest?.requestId, 7);
});
