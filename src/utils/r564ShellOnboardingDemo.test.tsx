/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R564 regression tests:
 * 1. Quick-import and PWA file-launch routing to Hub Analyst (`selectTab('sync', 'analyst')`).
 * 2. Share-link `try_sample_club` onboarding gating (no `onboarding_viewed` flash before Demo Mode).
 * 3. Desktop Demo Mode `hasData` wiring to `AppHeader` and nameless Squad View fallback (`Imported Squad`).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { resetSampleClubFixtureCacheForTests } from '../data/sampleClubFixture';
import { useAppNavigation } from '../hooks/useAppNavigation';
import { resetActivationFunnelStateForTests } from './activationFunnel';
import { initTelemetry, resetTelemetryStateForTests } from './telemetry';
import { resetUsageSignalStateForTests } from './usageSignals';

const ROOT = process.cwd();
const readRepoFile = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('R564 shell, onboarding, and Demo Mode regression tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('R564: useAppNavigation selectTab("sync", "analyst") resets non-Analyst hubPanel while plain selectTab("sync") preserves it', () => {
    const navRef: { current: ReturnType<typeof useAppNavigation> | null } = { current: null };
    function Probe() {
      navRef.current = useAppNavigation(() => false, true);
      return null;
    }

    render(<Probe />);
    assert.ok(navRef.current);

    for (const startPanel of ['finances', 'league', 'journey', 'quality'] as const) {
      act(() => {
        navRef.current!.changeHubPanel(startPanel);
      });
      assert.equal(navRef.current!.hubPanel, startPanel);

      // Ordinary selectTab('sync') preserves the current hubPanel
      act(() => {
        navRef.current!.selectTab('sync');
      });
      assert.equal(navRef.current!.hubPanel, startPanel);

      // Quick-import override selectTab('sync', 'analyst') always routes to Analyst
      act(() => {
        navRef.current!.selectTab('sync', 'analyst');
      });
      assert.equal(navRef.current!.activeTab, 'sync');
      assert.equal(navRef.current!.hubPanel, 'analyst');
    }
  });

  test('R564: CommandHubApp routes quick imports and PWA launches to Hub Analyst, removes isMobileMd, passes Demo Mode hasData to AppHeader, and handles nameless Squad View fallback on demo exit', () => {
    const appSrc = readRepoFile('src/CommandHubApp.tsx');
    const workspaceSrc = readRepoFile('src/components/AutoSyncWorkspace.tsx');

    // 1. All quick-import and PWA launch handlers route to Hub Analyst
    assert.match(
      appSrc,
      /if\s*\(pwa\.launchedFmFile\)\s*\{[\s\S]{0,120}selectTab\('sync',\s*'analyst'\);/,
    );
    assert.match(
      appSrc,
      /const handleQuickFmFilePicked = useCallback\([\s\S]{0,240}selectTab\('sync',\s*'analyst'\);/,
    );
    assert.match(
      appSrc,
      /const handleMobileQuickSyncClick = useCallback\([\s\S]{0,240}selectTab\('sync',\s*'analyst'\);/,
    );

    // 2. isMobileMd alias is removed from AutoSyncWorkspace
    assert.doesNotMatch(workspaceSrc, /\bisMobileMd\b/);

    // 3. AppHeader receives data presence without !isDemoMode
    assert.match(
      appSrc,
      /<AppHeaderChrome[\s\S]{0,600}hasData=\{players\.length > 0 \|\| recruitmentCases\.length > 0\}/,
    );

    // 4. handleApplyExportMetadata treats Demo Mode exit as having no real hydrated save
    assert.match(
      appSrc,
      /else if\s*\(!hydratedFmSave \|\| isDemoMode\)\s*\{[\s\S]{0,200}setClubName\(\(prev\) => \(isDemoMode \? 'Imported Squad' : prev \|\| 'Imported Squad'\)\);/,
    );
  });

  test('R564: CommandHubApp with shareEntryIntent try_sample_club recovers onboarding on fixture failure, and on success suppresses onboarding_viewed, exposes desktop More actions with Share, and applies Imported Squad on nameless Squad View exit', async () => {
    const sampleClubJson = JSON.parse(readRepoFile('public/sample-club-fixture.json')) as Record<
      string,
      unknown
    >;

    // 1. Failure recovery: if loadSampleClubFixture rejects, pending flag clears and onboarding_viewed fires once
    resetSampleClubFixtureCacheForTests();
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    harness.fetchStub.respondJson(
      '/sample-club-fixture.json',
      { error: 'unavailable' },
      { status: 500 },
    );
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r564_share_sample_club_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      const { CommandHubApp } = await import('../CommandHubApp');
      let consumed = 0;

      const failedMount = render(
        <CommandHubApp
          shareEntryIntent={{ mode: 'club', action: 'try_sample_club' }}
          onConsumeShareEntryIntent={() => {
            consumed += 1;
          }}
        />,
      );

      await waitFor(
        () => {
          assert.equal(consumed, 1);
          assert.equal(
            captured.filter((e) => e.event === 'onboarding_viewed').length,
            1,
            'Onboarding must recover and emit onboarding_viewed once when sample club load fails',
          );
        },
        { timeout: 5000 },
      );
      failedMount.unmount();

      // 2. Success path: suppresses onboarding_viewed until Demo Mode activates and exposes desktop More actions
      resetActivationFunnelStateForTests();
      captured.length = 0;
      consumed = 0;
      harness.fetchStub.reset();
      harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
      harness.fetchStub.respondJson('/sample-club-fixture.json', sampleClubJson, { status: 200 });

      const { unmount } = render(
        <CommandHubApp
          shareEntryIntent={{ mode: 'club', action: 'try_sample_club' }}
          onConsumeShareEntryIntent={() => {
            consumed += 1;
          }}
        />,
      );

      await waitFor(
        () => {
          assert.equal(consumed, 1);
          const moreActionsBtn = screen.getByRole('button', { name: 'More actions' });
          assert.equal(moreActionsBtn.getAttribute('title'), 'More actions: Share, Restore');
        },
        { timeout: 5000 },
      );

      // Zero onboarding_viewed events fired during the share-link Sample Club launch
      assert.deepEqual(
        captured.filter((e) => e.event === 'onboarding_viewed'),
        [],
      );

      // 3. Nameless Squad View CSV import exiting Demo Mode applies 'Imported Squad' fallback
      const quickFileInput = harness.document.getElementById(
        'header-quick-fm-upload',
      ) as HTMLInputElement | null;
      assert.ok(quickFileInput, 'Expected header-quick-fm-upload input in AppHeader');
      const namelessSquadCsv = new harness.window.File(
        [
          'Name,Position,Age,Pac,Acc,Pas,Fin,Wage\n' +
            'Sam Peeters,DM / M (C),22,14,13,15,11,£4,500 p/w\n' +
            'Lukas De Vries,D (C),24,13,12,12,8,£5,000 p/w\n' +
            'Noah Janssens,ST (C),21,15,15,11,14,£3,800 p/w\n',
        ],
        'squad-export.csv',
        { type: 'text/csv' },
      );
      fireEvent.change(quickFileInput, { target: { files: [namelessSquadCsv] } });

      await waitFor(
        () => {
          assert.ok(
            screen.getAllByText('Imported Squad').length >= 1,
            'Expected Imported Squad club name fallback after nameless Squad View exits Demo Mode',
          );
        },
        { timeout: 5000 },
      );
      unmount();
    } finally {
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
