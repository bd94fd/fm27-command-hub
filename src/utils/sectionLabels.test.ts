import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNavigationParams } from './navigationUrl';
import {
  CANONICAL_LABELS,
  PANEL_LABELS,
  sectionHref,
  sectionLabel,
  TAB_LABELS,
} from './sectionLabels';

test('every tab has a readable canonical name', () => {
  for (const tab of ['sync', 'squad', 'tactics', 'recruitment', 'matches', 'staff']) {
    const label = sectionLabel(tab);
    assert.ok(label.length > 0, tab);
    assert.doesNotMatch(label, /[._-]/, `${tab} should not leak an id`);
  }
  assert.equal(TAB_LABELS.sync, CANONICAL_LABELS.hub);
  assert.equal(TAB_LABELS.tactics, CANONICAL_LABELS.tactics);
  assert.equal(PANEL_LABELS.quality, CANONICAL_LABELS.diagnostics);
  assert.equal(PANEL_LABELS.playbook, CANONICAL_LABELS.knowledgeBase);
});

test('a named panel is appended, the default one is not', () => {
  assert.equal(sectionLabel('tactics', 'pitch'), 'Tactics');
  assert.equal(sectionLabel('tactics', 'prep'), 'Tactics · Match Prep');
  assert.equal(sectionLabel('tactics', 'setpieces'), 'Tactics · Set Pieces');
  assert.equal(sectionLabel('sync', 'analyst'), 'Hub');
  assert.equal(sectionLabel('sync', 'finances'), 'Hub · Finances');
  assert.equal(sectionLabel('sync', 'quality'), 'Hub · Diagnostics');
  assert.equal(sectionLabel('recruitment', 'decisions'), 'Transfers');
  assert.equal(sectionLabel('recruitment', 'shortlist'), 'Transfers · Shortlist');
  assert.equal(sectionLabel('recruitment', 'audit'), 'Transfers · Depth Audit');
  assert.equal(sectionLabel('recruitment', 'raids'), 'Transfers · Relegated Raids');
  assert.equal(sectionLabel('squad', 'table'), 'Squad');
  assert.equal(sectionLabel('squad', 'analytics'), 'Squad · Analytics');
  assert.equal(sectionLabel('squad', 'compare'), 'Squad · Compare');
  assert.equal(sectionLabel('squad', 'training'), 'Squad · Training');
  assert.equal(sectionLabel('squad', 'progression'), 'Squad · Progression');
  assert.equal(sectionLabel('matches', 'matches'), 'Matches');
  assert.equal(sectionLabel('matches', 'trends'), 'Matches · Trends & xG');
  assert.equal(sectionLabel('staff', 'directory'), 'Staff');
  assert.equal(sectionLabel('staff', 'matrix'), 'Staff · Matrix');
  assert.equal(sectionLabel('staff', 'chart'), 'Staff · Org Chart');
  assert.equal(sectionLabel('staff', 'jobs'), 'Staff · Job Market');
  assert.equal(sectionLabel('staff', 'targets'), 'Staff · Hire Targets');
});

test('an in-app href round trips back to the same section', () => {
  assert.deepEqual(parseNavigationParams(sectionHref('tactics', 'setpieces')), {
    tab: 'tactics',
    panel: 'setpieces',
  });
  assert.deepEqual(parseNavigationParams(sectionHref('recruitment', 'shortlist')), {
    tab: 'recruitment',
    panel: 'shortlist',
  });
  assert.deepEqual(parseNavigationParams(sectionHref('recruitment', 'decisions')), {
    tab: 'recruitment',
    panel: null,
  });
  assert.deepEqual(parseNavigationParams(sectionHref('squad', 'training')), {
    tab: 'squad',
    panel: 'training',
  });
  assert.deepEqual(parseNavigationParams(sectionHref('squad', 'table')), {
    tab: 'squad',
    panel: null,
  });
  assert.deepEqual(parseNavigationParams(sectionHref('squad', 'pitch')), {
    tab: 'squad',
    panel: null,
  });
  assert.deepEqual(parseNavigationParams(sectionHref('matches', 'trends')), {
    tab: 'matches',
    panel: 'trends',
  });
  assert.deepEqual(parseNavigationParams(sectionHref('matches', 'matches')), {
    tab: 'matches',
    panel: null,
  });
  assert.deepEqual(parseNavigationParams(sectionHref('staff', 'targets')), {
    tab: 'staff',
    panel: 'targets',
  });
  assert.deepEqual(parseNavigationParams(sectionHref('staff', 'directory')), {
    tab: 'staff',
    panel: null,
  });
  // The Hub's analyst view is the default, so it is restored without a panel id.
  assert.deepEqual(parseNavigationParams(sectionHref('sync', 'analyst')), {
    tab: 'sync',
    panel: null,
  });
  assert.deepEqual(parseNavigationParams(sectionHref('sync', 'finances')), {
    tab: 'sync',
    panel: 'finances',
  });
});

test('an href always starts with a query marker so storage can validate it', () => {
  assert.match(sectionHref('matches'), /^\?tab=matches$/);
});
