/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentHydratedSave } from '../test/componentFixtures';
import { MatchLogArchive } from './MatchLogArchive';

describe('MatchLogArchive R329 tablist-to-tabpanel contract', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('binds #matches-views-panel-matches and mounts #matches-views-panel-trends when matches.length >= 2', async () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch, 'Fixture should provide at least 1 match');
    const twoMatches = [
      baseMatch,
      {
        ...baseMatch,
        id: 'match-2',
        eventNumber: (baseMatch.eventNumber ?? 1) + 1,
        date: '14/09/2026',
        opponent: 'RWDM',
        venue: 'A' as const,
        result: 'D' as const,
        score: '1 - 1',
        xGFor: 1.45,
        xGAgainst: 1.12,
      },
    ];

    render(
      <MatchLogArchive
        matches={twoMatches}
        clubName={hydrated.decodedPayload?.meta.clubName ?? 'KVV Zelzate'}
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
      />,
    );

    const matchesTab = harness.document.getElementById('matches-views-tab-matches');
    const trendsTab = harness.document.getElementById('matches-views-tab-trends');
    assert.ok(matchesTab, 'Expected #matches-views-tab-matches to render');
    assert.ok(trendsTab, 'Expected #matches-views-tab-trends to render');
    assert.equal(matchesTab.getAttribute('aria-controls'), 'matches-views-panel-matches');
    assert.equal(trendsTab.getAttribute('aria-controls'), 'matches-views-panel-trends');

    const matchesPanel = harness.document.getElementById('matches-views-panel-matches');
    assert.ok(matchesPanel, 'Expected #matches-views-panel-matches to be mounted');
    assert.equal(matchesPanel.getAttribute('role'), 'tabpanel');
    assert.equal(matchesPanel.getAttribute('aria-labelledby'), 'matches-views-tab-matches');

    fireEvent.click(trendsTab);
    await waitFor(() => {
      const trendsPanel = harness.document.getElementById('matches-views-panel-trends');
      assert.ok(trendsPanel, 'Expected #matches-views-panel-trends to mount when Trends is active');
      assert.equal(trendsPanel.getAttribute('role'), 'tabpanel');
      assert.equal(trendsPanel.getAttribute('aria-labelledby'), 'matches-views-tab-trends');
    });
    await harness.flushMicrotasks(10);
  });

  test('omits MobileSubTabBar and orphaned tabpanel attributes when matches.length < 2', async () => {
    const hydrated = makeComponentHydratedSave();
    const singleMatch = hydrated.updatedMatches.slice(0, 1);

    render(
      <MatchLogArchive
        matches={singleMatch}
        clubName={hydrated.decodedPayload?.meta.clubName ?? 'KVV Zelzate'}
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
      />,
    );

    assert.equal(harness.document.querySelector('[role="tablist"]'), null);
    assert.equal(harness.document.querySelector('[role="tabpanel"]'), null);
    assert.equal(harness.document.getElementById('matches-views-panel-matches'), null);
    assert.equal(harness.document.getElementById('matches-views-panel-trends'), null);
    assert.equal(harness.document.querySelector('[aria-labelledby^="matches-views-"]'), null);
    await harness.flushMicrotasks(10);
  });
});
