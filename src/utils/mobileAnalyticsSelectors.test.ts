import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANALYTICS_DECK_TABS,
  resolveInitialAnalyticsDeckTab,
} from './mobileAnalyticsSelectors';

test('ANALYTICS_DECK_TABS defines unique focused analytics deck views (R85)', () => {
  const ids = ANALYTICS_DECK_TABS.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('radar'));
  assert.ok(ids.includes('scatter'));
  assert.ok(ids.includes('xg'));
  assert.ok(ids.includes('depth'));
  assert.equal(resolveInitialAnalyticsDeckTab(true), 'radar');
  assert.equal(resolveInitialAnalyticsDeckTab(false), 'radar');
});
