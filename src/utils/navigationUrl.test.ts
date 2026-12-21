import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HUB_PANEL_TO_VIEW,
  HUB_PANELS,
  MATCHES_PANELS,
  NAV_TABS,
  RECRUITMENT_PANELS,
  SQUAD_PANELS,
  STAFF_PANELS,
  TACTICS_PANELS,
  VIEW_TO_HUB_PANEL,
  buildSectionHistoryState,
  buildSectionUrl,
  defaultPanelForTab,
  isValidPanel,
  panelsForTab,
  parseNavigationParams,
  resolveHubPanelForDiagnostics,
} from './navigationUrl';

const KEYS = { tab: '__t', panel: '__p', sheet: '__s' };

test('parseNavigationParams reads a panel it recognises', () => {
  assert.deepEqual(parseNavigationParams('?tab=tactics&panel=setpieces'), {
    tab: 'tactics',
    panel: 'setpieces',
  });
  assert.deepEqual(parseNavigationParams('?tab=sync&panel=league'), {
    tab: 'sync',
    panel: 'league',
  });
  assert.deepEqual(parseNavigationParams('?tab=sync&panel=finances'), {
    tab: 'sync',
    panel: 'finances',
  });
});

test('?tab=setpieces keeps working as a link to the Set Pieces panel', () => {
  assert.deepEqual(parseNavigationParams('?tab=setpieces'), {
    tab: 'tactics',
    panel: 'setpieces',
  });
});

test('a panel that does not belong to the tab is dropped, not trusted', () => {
  assert.deepEqual(parseNavigationParams('?tab=staff&panel=finances'), {
    tab: 'staff',
    panel: null,
  });
  assert.deepEqual(parseNavigationParams('?tab=sync&panel=nonsense'), {
    tab: 'sync',
    panel: null,
  });
});

test('an unknown or absent tab leaves the app on its default', () => {
  assert.deepEqual(parseNavigationParams('?tab=nope'), { tab: null, panel: null });
  assert.deepEqual(parseNavigationParams(''), { tab: null, panel: null });
});

test('buildSectionUrl keeps the path, the hash and other parameters', () => {
  assert.equal(
    buildSectionUrl('https://example.test/app?action=sync#top', 'squad'),
    '/app?action=sync&tab=squad#top',
  );
  assert.equal(
    buildSectionUrl('https://example.test/app?tab=squad&panel=nonsense', 'tactics', 'prep'),
    '/app?tab=tactics&panel=prep',
  );
});

test('buildSectionUrl removes a panel when the next tab has none', () => {
  assert.equal(
    buildSectionUrl('https://example.test/?tab=tactics&panel=playbook', 'matches'),
    '/?tab=matches',
  );
});

test('buildSectionUrl refuses a panel that belongs to another tab', () => {
  assert.equal(buildSectionUrl('https://example.test/', 'staff', 'finances'), '/?tab=staff');
});

test('panels and defaults describe what each tab can show', () => {
  assert.deepEqual(panelsForTab('sync'), HUB_PANELS);
  assert.deepEqual(panelsForTab('tactics'), TACTICS_PANELS);
  assert.deepEqual(panelsForTab('recruitment'), RECRUITMENT_PANELS);
  assert.deepEqual(panelsForTab('squad'), SQUAD_PANELS);
  assert.deepEqual(panelsForTab('matches'), MATCHES_PANELS);
  assert.deepEqual(panelsForTab('staff'), STAFF_PANELS);
  assert.equal(defaultPanelForTab('sync'), 'analyst');
  assert.equal(defaultPanelForTab('tactics'), 'pitch');
  assert.equal(defaultPanelForTab('recruitment'), 'decisions');
  assert.equal(defaultPanelForTab('squad'), 'table');
  assert.equal(defaultPanelForTab('matches'), 'matches');
  assert.equal(defaultPanelForTab('staff'), 'directory');
  assert.equal(isValidPanel('tactics', 'setpieces'), true);
  assert.equal(isValidPanel('recruitment', 'shortlist'), true);
  assert.equal(isValidPanel('squad', 'training'), true);
  assert.equal(isValidPanel('matches', 'trends'), true);
  assert.equal(isValidPanel('staff', 'targets'), true);
  assert.equal(isValidPanel('sync', 'setpieces'), false);
  assert.equal(isValidPanel('matches', 'targets'), false);
  assert.equal(isValidPanel('staff', 'trends'), false);
  assert.deepEqual(parseNavigationParams('?tab=recruitment&panel=shortlist'), {
    tab: 'recruitment',
    panel: 'shortlist',
  });
  assert.deepEqual(parseNavigationParams('?tab=squad&panel=training'), {
    tab: 'squad',
    panel: 'training',
  });
  assert.deepEqual(parseNavigationParams('?tab=matches&panel=trends'), {
    tab: 'matches',
    panel: 'trends',
  });
  assert.deepEqual(parseNavigationParams('?tab=staff&panel=targets'), {
    tab: 'staff',
    panel: 'targets',
  });
  assert.equal(
    buildSectionUrl('https://example.test/', 'recruitment', 'audit'),
    '/?tab=recruitment&panel=audit',
  );
  assert.equal(
    buildSectionUrl('https://example.test/', 'squad', 'progression'),
    '/?tab=squad&panel=progression',
  );
  assert.equal(
    buildSectionUrl('https://example.test/', 'matches', 'trends'),
    '/?tab=matches&panel=trends',
  );
  assert.equal(
    buildSectionUrl('https://example.test/', 'staff', 'chart'),
    '/?tab=staff&panel=chart',
  );
});

test('R671: all 24 sub-panels across all 6 tabs round-trip through buildSectionUrl and parseNavigationParams', () => {
  let totalPanels = 0;
  for (const tab of NAV_TABS) {
    const panels = panelsForTab(tab);
    assert.ok(panels.length > 0, `Tab ${tab} must register URL panels`);
    for (const panel of panels) {
      totalPanels += 1;
      const built = buildSectionUrl('https://example.test/', tab, panel);
      assert.equal(built, `/?tab=${tab}&panel=${panel}`);
      assert.deepEqual(parseNavigationParams(built.slice(1)), { tab, panel });
    }
  }
  assert.equal(totalPanels, 24);
  assert.equal(resolveHubPanelForDiagnostics('quality', false), 'analyst');
  assert.equal(resolveHubPanelForDiagnostics('quality', true), 'quality');
});

test('the Hub panel ids used in URLs map to the ones the Hub renders', () => {
  for (const panel of HUB_PANELS) {
    assert.equal(VIEW_TO_HUB_PANEL[HUB_PANEL_TO_VIEW[panel]], panel);
  }
});

test('a panel entry never inherits a closed overlay state', () => {
  assert.deepEqual(
    buildSectionHistoryState(
      'tactics',
      'setpieces',
      { __t: 'sync', __p: 'finances', __s: 'x' },
      KEYS,
    ),
    { __t: 'tactics', __p: 'setpieces' },
  );
  assert.deepEqual(buildSectionHistoryState('squad', null, { __t: 'tactics', __p: 'prep' }, KEYS), {
    __t: 'squad',
  });
});

test('hasExplicitNavigationTarget detects deep links and PWA shortcut params cleanly', async () => {
  const { hasExplicitNavigationTarget } = await import('./navigationUrl.ts');
  assert.equal(hasExplicitNavigationTarget(''), false);
  assert.equal(hasExplicitNavigationTarget('?utm_source=test'), false);
  assert.equal(hasExplicitNavigationTarget('?tab=squad'), true);
  assert.equal(hasExplicitNavigationTarget('?tab=sync&panel=chat'), true);
  assert.equal(hasExplicitNavigationTarget('?panel=finances'), true);
  assert.equal(hasExplicitNavigationTarget('?action=sync'), true);
  assert.equal(hasExplicitNavigationTarget('?action=open-fm'), true);
});
