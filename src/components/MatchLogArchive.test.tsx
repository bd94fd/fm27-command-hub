/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import { makeComponentHydratedSave } from '../test/componentFixtures';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { CurrencyProvider } from '../context/CurrencyContext';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import {
  browserViewStorage,
  readViewPreference,
  writeViewPreference,
} from '../utils/viewPreferences';
import { MatchLogArchive, buildDeterministicPostMatchDebrief } from './MatchLogArchive';
import { createSavedMatchTable, writeSavedMatchTables } from '../utils/savedMatchTables';
import type { MatchLogEntry } from '../types/fm27';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';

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
    await act(async () => {
      await Promise.all([
        import('./charts/MatchXgMomentumChart'),
        import('./charts/WageValueAndPulseCharts'),
        import('./charts/RollingXgTrendChart'),
      ]);
      await harness.flushMicrotasks(10);
    });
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
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R440: emits AI Match Debrief requested, completed, incomplete, and failed telemetry with zero PII', async () => {
    const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r440_debrief' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            events.push({ event, properties });
          },
        }),
      },
    );

    try {
      const hydrated = makeComponentHydratedSave();
      const singleMatch = hydrated.updatedMatches.slice(0, 1);

      // 1. Incomplete response (missing headlineVerdict / primaryTacticalFlaws)
      harness.fetchStub.respondJson('/api/fm27/match-debrief', {
        xgAndExecutionAudit: 'Partial payload only',
      });

      render(
        <MatchLogArchive
          matches={singleMatch}
          clubName="KVV Zelzate"
          saveDate={hydrated.saveDateLabel}
          activeTacticSummary="4-3-3 DM Wide high press"
          importCoverage="full_save"
        />,
      );

      fireEvent.click(screen.getAllByRole('button', { name: /Debrief/i })[0]);
      fireEvent.click(await screen.findByRole('button', { name: /Deep AI Debrief/i }));

      await waitFor(() => {
        assert.ok(events.some((e) => e.event === 'ai_match_debrief_incomplete'));
      });
      assert.deepEqual(events, [
        {
          event: 'match_log_debrief_toggled',
          properties: { app_version: '1.0.0', expanded: true, has_ai_debrief: false },
        },
        {
          event: 'ai_match_debrief_requested',
          properties: { app_version: '1.0.0', has_tactic_summary: true },
        },
        { event: 'ai_match_debrief_incomplete', properties: { app_version: '1.0.0' } },
      ]);

      // 2. HTTP 404 failure
      events.length = 0;
      harness.fetchStub.reset();
      harness.fetchStub.respondJson(
        '/api/fm27/match-debrief',
        { error: 'Not found for KVV Zelzate' },
        { status: 404 },
      );
      fireEvent.click(screen.getByRole('button', { name: /Deep AI Debrief/i }));

      await waitFor(() => {
        assert.ok(events.some((e) => e.event === 'ai_match_debrief_failed'));
      });
      assert.deepEqual(events, [
        {
          event: 'ai_match_debrief_requested',
          properties: { app_version: '1.0.0', has_tactic_summary: true },
        },
        {
          event: 'ai_match_debrief_failed',
          properties: { app_version: '1.0.0', reason: 'endpoint_not_found', http_status: 404 },
        },
      ]);

      // 3. Successful completed response
      events.length = 0;
      harness.fetchStub.reset();
      harness.fetchStub.respondJson('/api/fm27/match-debrief', {
        headlineVerdict: 'Controlled win with high press',
        xgAndExecutionAudit: 'Outperformed xG cleanly.',
        primaryTacticalFlaws: ['Transition gap behind LB', 'Late fatigue in midfield'],
        subOptimalRoleCombinations: [],
        inGameAdjustmentRecommendations: ['Drop line of engagement after 70m'],
        sourceCitations: [
          {
            title: 'FM27 Pressing Guide',
            sourceType: 'knowledge_base',
            reference: 'Playbook v2.0',
          },
        ],
      });
      fireEvent.click(screen.getByRole('button', { name: /Deep AI Debrief/i }));

      await waitFor(() => {
        assert.ok(events.some((e) => e.event === 'ai_match_debrief_completed'));
      });
      const completed = (
        events as Array<{ event: string; properties?: Record<string, unknown> }>
      ).find((e) => e.event === 'ai_match_debrief_completed');
      assert.equal(completed?.properties?.flaw_count, 2);
      assert.equal(completed?.properties?.recommendation_count, 1);
      assert.ok(typeof completed?.properties?.citation_count === 'number');

      const serialized = JSON.stringify(events);
      assert.doesNotMatch(serialized, /Zelzate|RWDM|Partial payload/i);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R446: omits activeShape/activeTacticSummary when tactic data is absent and forwards activeBuild, division, squad, and playbook context', async () => {
    const hydrated = makeComponentHydratedSave();
    const singleMatch = hydrated.updatedMatches.slice(0, 1);
    harness.fetchStub.respondJson('/api/fm27/match-debrief', {
      headlineVerdict: 'Solid away point.',
      xgAndExecutionAudit: 'xG 1.2 vs 1.1.',
      primaryTacticalFlaws: ['Slow buildup on turnovers.'],
      subOptimalRoleCombinations: [],
      inGameAdjustmentRecommendations: ['Keep midfield compact after 70m.'],
    });

    render(
      <MatchLogArchive
        matches={singleMatch}
        clubName="KVV Zelzate"
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
        activeBuild="27.2.1+2511875"
        divisionLevel="Eerste Nationale (4/16) | 22 pts from 12 played"
        squadProfileSummary="23 squad players, avg age 23.4, avg 3.2★"
        activePlaybookRules="[ACTIVE MANAGER PLAYBOOK: High-Press Youth Developer (Template)]"
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: /Debrief/i })[0]);
    fireEvent.click(await screen.findByRole('button', { name: /Deep AI Debrief/i }));

    await waitFor(() => {
      assert.ok(harness.fetchStub.calls.some((c) => c.url.includes('/api/fm27/match-debrief')));
      assert.ok(screen.getByText(/Solid away point\./));
    });
    const call = harness.fetchStub.calls.find((c) => c.url.includes('/api/fm27/match-debrief'));
    assert.ok(call);
    const body = JSON.parse(String(call.init?.body ?? '{}')) as Record<string, unknown>;
    assert.equal('activeShape' in body, false, 'must not inject default 4-3-3 DM Wide');
    assert.equal('activeTacticSummary' in body, false);
    assert.equal(body.activeBuild, '27.2.1+2511875');
    assert.equal(body.divisionLevel, 'Eerste Nationale (4/16) | 22 pts from 12 played');
    assert.equal(body.squadProfileSummary, '23 squad players, avg age 23.4, avg 3.2★');
    assert.equal(
      body.activePlaybookRules,
      '[ACTIVE MANAGER PLAYBOOK: High-Press Youth Developer (Template)]',
    );
  });

  test('R448: renders compact Upcoming Run-In strip alongside played match history while preserving mobile sub-tabs', async () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch);
    const twoMatches = [
      baseMatch,
      {
        ...baseMatch,
        id: 'match-r448-2',
        eventNumber: (baseMatch.eventNumber ?? 1) + 1,
        date: '14/09/2026',
        opponent: 'RWDM',
        venue: 'A' as const,
        result: 'W' as const,
        score: '2 - 0',
      },
    ];

    render(
      <MatchLogArchive
        matches={twoMatches}
        upcomingFixtures={[
          {
            dateIso: '2026-09-20',
            dateDmy: '20/09/2026',
            competitionId: 11,
            competition: 'Premier League',
            opponent: 'Arsenal',
            venue: 'A',
          },
          {
            dateIso: '2026-09-23',
            dateDmy: '23/09/2026',
            competitionId: 99,
            competition: 'FA Cup',
            opponent: 'Newcastle',
            venue: 'H',
          },
        ]}
        leagueStanding={hydrated.decodedPayload?.leagueStanding ?? null}
        clubName="Brighton"
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
      />,
    );

    const runInToggle = screen.getByRole('button', { name: /Run-In \(2\)/i });
    assert.equal(runInToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(runInToggle.getAttribute('aria-controls'), null);
    fireEvent.click(runInToggle);
    assert.equal(runInToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(runInToggle.getAttribute('aria-controls'), 'match-run-in-desktop-panel');

    const runIn = screen.getByTestId('match-log-upcoming-run-in');
    assert.ok(runIn);
    assert.match(runIn.textContent ?? '', /Upcoming Run-In \(Next 2 Matches\)/);
    assert.match(runIn.textContent ?? '', /Arsenal/);
    assert.match(runIn.textContent ?? '', /Newcastle/);
    assert.match(runIn.textContent ?? '', /1 Congested Turnaround/);
    assert.match(runIn.textContent ?? '', /3d rest/);

    // Desktop Formation compact select filters match log cleanly
    const formationSelect = screen.getByLabelText('Formation:') as HTMLSelectElement;
    assert.equal(formationSelect.tagName, 'SELECT');
    assert.equal(formationSelect.value, 'all');
    const firstNonAllOption = Array.from(formationSelect.options).find((o) => o.value !== 'all');
    if (firstNonAllOption) {
      fireEvent.change(formationSelect, { target: { value: firstNonAllOption.value } });
      assert.equal(formationSelect.value, firstNonAllOption.value);
      fireEvent.change(formationSelect, { target: { value: 'all' } });
      assert.equal(formationSelect.value, 'all');
    }

    // Mobile sub-tabs remain intact
    assert.ok(harness.document.getElementById('matches-views-tab-matches'));
    assert.ok(harness.document.getElementById('matches-views-tab-trends'));
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R595: collapses desktop Match Analytics by default into a one-row summary strip, persists toggle preference, and fixes Sample Club subtitle', async () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch);
    const matches = [
      {
        ...baseMatch,
        id: 'm-r595-1',
        opponent: 'Chelsea',
        venue: 'H' as const,
        result: 'W' as const,
        score: '2 - 1',
        xGFor: 2.1,
        xGAgainst: 0.9,
      },
      {
        ...baseMatch,
        id: 'm-r595-2',
        eventNumber: (baseMatch.eventNumber ?? 1) + 1,
        date: '14/09/2026',
        opponent: 'Liverpool',
        venue: 'A' as const,
        result: 'D' as const,
        score: '1 - 1',
        xGFor: 1.4,
        xGAgainst: 1.1,
      },
    ];

    const firstRender = render(
      <MatchLogArchive
        matches={matches}
        clubName="Arsenal"
        isDemoMode={true}
        liveSaveFileName={null}
        saveDate={hydrated.saveDateLabel}
        importCoverage="none"
      />,
    );

    const commandBar = firstRender.container.querySelector(
      '[data-purpose="match-log-desktop-command-bar"]',
    );
    assert.ok(commandBar, 'Expected unified desktop command bar');
    assert.equal(commandBar.className.includes('desktop-shell:flex'), true);
    assert.match(commandBar.textContent ?? '', /1W-1D-0L/);
    assert.match(commandBar.textContent ?? '', /2\.00 PPG/);
    assert.match(commandBar.textContent ?? '', /Goals 3:2/);
    assert.match(commandBar.textContent ?? '', /xGD \+1\.50/);

    const toggleBtn = screen.getByRole('button', { name: /^Analytics$/i });
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(toggleBtn.getAttribute('aria-controls'), null);
    assert.equal(toggleBtn.className.includes('min-h-[32px]'), true);
    assert.equal(toggleBtn.className.includes('[@media(pointer:coarse)]:min-h-[44px]'), true);

    assert.equal(harness.document.getElementById('match-analytics-desktop-panel'), null);

    // Sample Club subtitle does not say "No save loaded yet"
    assert.doesNotMatch(firstRender.container.textContent ?? '', /No save loaded yet/i);
    assert.match(firstRender.container.textContent ?? '', /Arsenal sample match log/i);

    // Clicking toggles Analytics drawer open with valid aria-expanded and aria-controls
    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(toggleBtn.getAttribute('aria-controls'), 'match-analytics-desktop-panel');
    const detailsPanel = harness.document.getElementById('match-analytics-desktop-panel');
    assert.ok(detailsPanel);
    assert.equal(detailsPanel.className.includes('desktop-shell:block'), true);
    const innerHeading = detailsPanel.querySelector('h2');
    assert.ok(innerHeading, 'Expected Match Analytics h2 inside expanded analytics panel');
    assert.equal(innerHeading.textContent?.trim(), 'Match Analytics');

    // Unmount and remount defaults collapsed on desktop load (R948)
    firstRender.unmount();
    const secondRender = render(
      <MatchLogArchive
        matches={matches}
        clubName="Arsenal"
        isDemoMode={false}
        liveSaveFileName={null}
        saveDate={hydrated.saveDateLabel}
        importCoverage="none"
      />,
    );
    const remountedAnalyticsBtn = screen.getByRole('button', { name: /^Analytics$/i });
    assert.equal(remountedAnalyticsBtn.getAttribute('aria-expanded'), 'false');
    assert.match(secondRender.container.textContent ?? '', /2 loaded matches/i);

    // Open and collapse cleanly
    fireEvent.click(remountedAnalyticsBtn);
    assert.equal(remountedAnalyticsBtn.getAttribute('aria-expanded'), 'true');
    fireEvent.click(remountedAnalyticsBtn);
    assert.equal(remountedAnalyticsBtn.getAttribute('aria-expanded'), 'false');
    secondRender.unmount();

    // Empty matches renders EmptyStatePanel copy cleanly
    const emptyRender = render(
      <MatchLogArchive matches={[]} liveSaveFileName={null} importCoverage="none" />,
    );
    assert.match(emptyRender.container.textContent ?? '', /No matches loaded yet/i);

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R671: syncs externalViewRequest, notifies onViewChange, and stays safe for ?tab=matches&panel=trends with < 2 matches', async () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch);
    const twoMatches = [
      baseMatch,
      {
        ...baseMatch,
        id: 'match-r670-2',
        eventNumber: (baseMatch.eventNumber ?? 1) + 1,
        date: '21/09/2026',
        opponent: 'Beerschot',
        venue: 'H' as const,
        result: 'W' as const,
        score: '2 - 0',
        xGFor: 1.9,
        xGAgainst: 0.5,
      },
    ];
    const viewChanges: string[] = [];

    const { rerender, unmount } = render(
      <MatchLogArchive
        matches={twoMatches}
        clubName="KVV Zelzate"
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
        externalViewRequest={{ view: 'trends', requestId: 1 }}
        onViewChange={(view) => viewChanges.push(view)}
      />,
    );

    const trendsTab = harness.document.getElementById('matches-views-tab-trends');
    const matchesTab = harness.document.getElementById('matches-views-tab-matches');
    assert.ok(trendsTab);
    assert.ok(matchesTab);
    assert.equal(trendsTab.getAttribute('aria-selected'), 'true');

    fireEvent.click(matchesTab);
    assert.deepEqual(viewChanges, ['matches']);
    assert.equal(matchesTab.getAttribute('aria-selected'), 'true');

    // Incoming externalViewRequest with incremented requestId switches back to trends
    rerender(
      <MatchLogArchive
        matches={twoMatches}
        clubName="KVV Zelzate"
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
        externalViewRequest={{ view: 'trends', requestId: 2 }}
        onViewChange={(view) => viewChanges.push(view)}
      />,
    );
    assert.equal(trendsTab.getAttribute('aria-selected'), 'true');
    unmount();

    // < 2 matches (0 matches and 1 match) with externalViewRequest='trends' must render safely
    const zeroRender = render(
      <MatchLogArchive
        matches={[]}
        importCoverage="none"
        externalViewRequest={{ view: 'trends', requestId: 1 }}
      />,
    );
    assert.match(zeroRender.container.textContent ?? '', /No matches loaded yet/i);
    zeroRender.unmount();

    const oneRender = render(
      <MatchLogArchive
        matches={[baseMatch]}
        clubName="KVV Zelzate"
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
        externalViewRequest={{ view: 'trends', requestId: 1 }}
      />,
    );
    assert.equal(harness.document.querySelector('[role="tablist"]'), null);
    oneRender.unmount();

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R689: sends active currencySymbol and AbortSignal to /api/fm27/match-debrief, aborts and clears verdicts on club switch without error telemetry, and preserves user filters', async () => {
    const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r689_debrief' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            events.push({ event, properties });
          },
        }),
      },
    );

    try {
      const hydrated = makeComponentHydratedSave();
      const matchA = {
        ...hydrated.updatedMatches[0],
        id: 'shared-match-1',
        opponent: 'Club A Rival',
        date: '14/09/2026',
      };
      const matchA2 = {
        ...hydrated.updatedMatches[0],
        id: 'shared-match-2',
        opponent: 'Club A Second Rival',
        date: '21/09/2026',
      };
      const matchB = {
        ...hydrated.updatedMatches[0],
        id: 'shared-match-1',
        opponent: 'Club B Rival',
        date: '14/09/2026',
      };

      const capturedSignals: AbortSignal[] = [];
      const capturedBodies: Array<Record<string, unknown>> = [];
      let resolveFirstFetch: ((res: Response) => void) | null = null;
      let rejectSecondFetch: ((err: Error) => void) | null = null;
      let fetchCallCount = 0;

      harness.fetchStub.setHandler((url, init) => {
        if (!url.includes('/api/fm27/match-debrief')) return undefined;
        fetchCallCount += 1;
        if (init?.signal) {
          capturedSignals.push(init.signal);
        }
        capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        if (fetchCallCount === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve;
          });
        }
        return new Promise<Response>((_resolve, reject) => {
          rejectSecondFetch = reject;
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      });

      const { rerender } = render(
        <CurrencyProvider currencySymbol="€">
          <MatchLogArchive
            matches={[matchA, matchA2]}
            clubName="Club Alpha"
            saveDate={hydrated.saveDateLabel}
            importCoverage="full_save"
          />
        </CurrencyProvider>,
      );

      // Open debrief drawer on match 1 and request AI debrief for Club Alpha
      fireEvent.click(screen.getAllByRole('button', { name: /Debrief/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /Deep AI Debrief/i }));

      await waitFor(() => {
        assert.equal(fetchCallCount, 1);
      });
      assert.equal(capturedBodies[0].currencySymbol, '€');
      assert.equal(capturedSignals.length, 1);
      assert.equal(capturedSignals[0].aborted, false);

      // Complete first debrief so Club Alpha verdict is displayed
      await act(async () => {
        resolveFirstFetch?.(
          new Response(
            JSON.stringify({
              headlineVerdict: 'Club Alpha dominant central press',
              xgAndExecutionAudit: 'Solid 2.1 xG.',
              primaryTacticalFlaws: ['Transition gap'],
              subOptimalRoleCombinations: [],
              inGameAdjustmentRecommendations: ['Hold line'],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
        await harness.flushMicrotasks(10);
      });
      await screen.findByText('Club Alpha dominant central press');

      // Open match 2 debrief and start an in-flight request, then switch clubName -> must abort & clear stale verdict
      const debriefButtons = screen.getAllByRole('button', { name: /Debrief/i });
      fireEvent.click(debriefButtons[debriefButtons.length - 1]);
      fireEvent.click(screen.getByRole('button', { name: /Deep AI Debrief/i }));
      await waitFor(() => {
        assert.equal(fetchCallCount, 2);
      });
      assert.equal(capturedSignals[1].aborted, false);

      await act(async () => {
        rerender(
          <CurrencyProvider currencySymbol="£">
            <MatchLogArchive
              matches={[matchB]}
              clubName="Club Beta"
              saveDate={hydrated.saveDateLabel}
              importCoverage="full_save"
            />
          </CurrencyProvider>,
        );
        await harness.flushMicrotasks(10);
      });

      assert.equal(capturedSignals[1].aborted, true, 'Club switch must abort in-flight debrief');
      assert.equal(
        Boolean(screen.queryByText('Club Alpha dominant central press')),
        false,
        'Stale Club Alpha verdict must be cleared after switching to Club Beta',
      );
      assert.equal(
        events.some((e) => e.event === 'ai_match_debrief_failed'),
        false,
        'Client-initiated abort must not emit ai_match_debrief_failed telemetry',
      );
      assert.equal(
        Boolean(rejectSecondFetch),
        true,
        'Second fetch handler should have been registered',
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R695: falls back to currentSeason when persisted matchesSeason is absent without overwriting browserViewStorage on mount, and resets filters on remount', async () => {
    harness.cleanup();
    harness = createComponentTestHarness({ width: 1280, height: 900 });

    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch);
    const clubBMatch = {
      ...baseMatch,
      id: 'club-b-match-1',
      date: '14/09/2026',
      opponent: 'Club B Opponent',
      venue: 'H' as const,
      competition: 'League',
    };
    const clubBMatch2 = {
      ...baseMatch,
      id: 'club-b-match-2',
      date: '21/09/2026',
      opponent: 'Club B Away Opponent',
      venue: 'A' as const,
      competition: 'League',
    };

    // Persist an invalid season from another save and an expanded desktop analytics preference
    writeViewPreference(browserViewStorage(), 'matchesSeason', '2029/30');
    writeViewPreference(browserViewStorage(), 'matchesDesktopAnalytics', 'expanded');

    const { rerender } = render(
      <MatchLogArchive
        key={0}
        matches={[clubBMatch, clubBMatch2]}
        clubName="Club B"
        saveDate="25/09/2026"
        importCoverage="full_save"
      />,
    );

    // Must fall back to Club B's currentSeason (2026/27) and show matches instead of empty list
    const matchCards = harness.document.querySelector('[data-purpose="match-log-cards"]');
    assert.ok(matchCards instanceof harness.window.HTMLElement);
    assert.ok(within(matchCards).getByText(/Club B Opponent/));
    assert.ok(within(matchCards).getByText(/Club B Away Opponent/));

    // Must NOT overwrite the stored matchesSeason during mount hydration
    assert.equal(readViewPreference(browserViewStorage(), 'matchesSeason'), '2029/30');
    assert.equal(readViewPreference(browserViewStorage(), 'matchesDesktopAnalytics'), 'expanded');

    // Apply a venue filter ('Home'), then remount with a new key (simulating snapshotResetNonce)
    fireEvent.click(screen.getAllByRole('button', { name: /^Home/i })[0]);
    const filteredCards = harness.document.querySelector('[data-purpose="match-log-cards"]');
    assert.ok(filteredCards instanceof harness.window.HTMLElement);
    assert.equal(within(filteredCards).queryByText(/Club B Away Opponent/), null);
    assert.ok(within(filteredCards).getByText(/Club B Opponent/));

    rerender(
      <MatchLogArchive
        key={1}
        matches={[clubBMatch, clubBMatch2]}
        clubName="Club C"
        saveDate="25/09/2026"
        importCoverage="full_save"
      />,
    );

    // Venue filter is reset to 'all' and durable matchesDesktopAnalytics preference is preserved
    const remountedCards = harness.document.querySelector('[data-purpose="match-log-cards"]');
    assert.ok(remountedCards instanceof harness.window.HTMLElement);
    assert.ok(within(remountedCards).getByText(/Club B Opponent/));
    assert.ok(within(remountedCards).getByText(/Club B Away Opponent/));
    assert.equal(
      screen.getByRole('button', { name: /^Analytics$/i }).getAttribute('aria-expanded'),
      'false',
    );
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R713: emits workspace_subtab_viewed for Matches and Trends transitions and deep links while staying silent on default mount', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r713_matches_subtab_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const hydrated = makeComponentHydratedSave();
      const baseMatch = hydrated.updatedMatches[0];
      assert.ok(baseMatch);
      const twoMatches = [
        baseMatch,
        {
          ...baseMatch,
          id: 'm-r713-2',
          eventNumber: (baseMatch.eventNumber ?? 1) + 1,
          date: '21/09/2026',
          opponent: 'Lommel SK',
        },
      ];

      // 1. Default mount emits nothing; manual switches emit once per real change
      const first = render(
        <MatchLogArchive
          matches={twoMatches}
          clubName="KVV Zelzate"
          saveDate={hydrated.saveDateLabel}
          importCoverage="full_save"
        />,
      );
      assert.equal(captured.length, 0);

      const trendsTab = harness.document.getElementById('matches-views-tab-trends');
      const matchesTab = harness.document.getElementById('matches-views-tab-matches');
      assert.ok(trendsTab);
      assert.ok(matchesTab);

      fireEvent.click(matchesTab);
      assert.equal(captured.length, 0);

      fireEvent.click(trendsTab);
      fireEvent.click(trendsTab);
      fireEvent.click(matchesTab);
      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'matches', subtab: 'trends' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'matches', subtab: 'matches' },
        },
      ]);
      first.unmount();

      // 2. Explicit externalViewRequest deep link emits once on mount and on update
      const { rerender } = render(
        <MatchLogArchive
          matches={twoMatches}
          clubName="KVV Zelzate"
          saveDate={hydrated.saveDateLabel}
          importCoverage="full_save"
          externalViewRequest={{ view: 'trends', requestId: 1 }}
        />,
      );
      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'matches', subtab: 'trends' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'matches', subtab: 'matches' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'matches', subtab: 'trends' },
        },
      ]);

      rerender(
        <MatchLogArchive
          matches={twoMatches}
          clubName="KVV Zelzate"
          saveDate={hydrated.saveDateLabel}
          importCoverage="full_save"
          externalViewRequest={{ view: 'matches', requestId: 2 }}
        />,
      );
      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'matches', subtab: 'trends' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'matches', subtab: 'matches' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'matches', subtab: 'trends' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'matches', subtab: 'matches' },
        },
      ]);

      await act(async () => {
        await harness.flushMicrotasks(10);
      });
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R759: shows PartialSaveNotice when Fast Sync has 0 matches, preserves cold-start EmptyStatePanel otherwise, and renders FilteredEmptyState with Reset filters', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r759_match_log' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      let fullSyncClicks = 0;
      const hydrated = makeComponentHydratedSave();

      // 1. Fast Sync with 0 matches -> PartialSaveNotice with Run Full Sync CTA
      const { rerender } = render(
        <MatchLogArchive
          matches={[]}
          clubName="KVV Zelzate"
          saveDate={hydrated.saveDateLabel}
          importCoverage="full_save"
          isFastSync={true}
          onRequestFullSync={() => {
            fullSyncClicks += 1;
          }}
        />,
      );

      assert.ok(screen.getByTestId('match-log-fast-sync-notice'));
      fireEvent.click(screen.getByRole('button', { name: 'Run Full Sync' }));
      assert.equal(fullSyncClicks, 1);
      assert.deepEqual(captured, [
        {
          event: 'full_sync_cta_clicked',
          properties: { app_version: '1.0.0', source: 'match_log_archive' },
        },
      ]);

      // 2. Non-Fast Sync with 0 matches -> cold-start EmptyStatePanel preserved
      rerender(
        <MatchLogArchive
          matches={[]}
          clubName="KVV Zelzate"
          saveDate={hydrated.saveDateLabel}
          importCoverage="full_save"
          isFastSync={false}
        />,
      );
      assert.equal(screen.queryByTestId('match-log-fast-sync-notice'), null);
      assert.ok(screen.getByText(/No matches loaded yet/i));

      // 3. Matches present but filtered to 0 -> FilteredEmptyState with Reset filters
      const homeOnlyMatch = [{ ...hydrated.updatedMatches[0]!, venue: 'H' as const }];
      rerender(
        <MatchLogArchive
          matches={homeOnlyMatch}
          clubName="KVV Zelzate"
          saveDate={hydrated.saveDateLabel}
          importCoverage="full_save"
          isFastSync={false}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Away' }));
      assert.ok(screen.getByText('No matches match these filters'));
      assert.ok(screen.getByText('Venue: Away'));
      const resetBtn = screen.getByRole('button', { name: 'Reset filters' });
      fireEvent.click(resetBtn);
      assert.equal(screen.queryByText('No matches match these filters'), null);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R761: competition scope cards stack below sm, wrap stat rows, keep 44px touch floor, and preserve aria-pressed filtering', () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0]!;
    const matches = [
      {
        ...baseMatch,
        id: 'league-1',
        competition: 'Belgian First National',
        result: 'W' as const,
        score: '3 - 1',
        xGFor: 2.45,
        xGAgainst: 0.72,
      },
      {
        ...baseMatch,
        id: 'cup-1',
        eventNumber: (baseMatch.eventNumber ?? 1) + 1,
        competition: 'Belgian Cup',
        result: 'D' as const,
        score: '1 - 1',
        xGFor: 1.2,
        xGAgainst: 1.05,
      },
    ];

    render(
      <MatchLogArchive
        matches={matches}
        clubName="KVV Zelzate"
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
      />,
    );

    // R872/R948: Match Analytics panel mounts on demand when Analytics command toggle is clicked
    fireEvent.click(screen.getByRole('button', { name: /^Analytics$/i }));

    const friendliesCard = screen.getByRole('button', { name: /Friendlies.*0 GP/i });
    const scopeGrid = friendliesCard.parentElement;
    assert.ok(scopeGrid, 'Expected competition scope card grid');
    const gridTokens = scopeGrid.className.split(/\s+/);
    assert.ok(gridTokens.includes('grid-cols-1'), 'Scope cards must stack on narrow mobile');
    assert.ok(gridTokens.includes('sm:grid-cols-3'), 'Scope cards must stay 3-column from sm+');
    assert.equal(gridTokens.includes('grid-cols-3'), false);

    const scopeCards = Array.from(scopeGrid.querySelectorAll('button')) as HTMLButtonElement[];
    assert.equal(scopeCards.length, 3, 'Expected League, Cup, and Friendlies scope cards');
    const [leagueCard, cupCard] = scopeCards;
    assert.ok(leagueCard && cupCard);

    for (const card of scopeCards) {
      const tokens = card.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-[44px]'), 'Scope card must keep 44px touch height floor');
      assert.ok(tokens.includes('min-w-0'), 'Scope card must include min-w-0');
    }

    // Stat row wraps safely on narrow/zoomed screens
    const xgdSpan = screen.getByText(/xGD \+1\.73/);
    const statRow = xgdSpan.parentElement;
    assert.ok(statRow);
    const statTokens = statRow.className.split(/\s+/);
    assert.ok(statTokens.includes('flex-wrap'));
    assert.ok(statTokens.includes('gap-x-2'));
    assert.ok(statTokens.includes('gap-y-0.5'));

    // Match count badge stays shrink-0
    const countSpan = leagueCard.querySelector('.shrink-0');
    assert.ok(countSpan);

    // Interactive aria-pressed filtering still toggles cleanly
    assert.equal(leagueCard.getAttribute('aria-pressed'), 'false');
    fireEvent.click(leagueCard);
    assert.equal(leagueCard.getAttribute('aria-pressed'), 'true');
    fireEvent.click(leagueCard);
    assert.equal(leagueCard.getAttribute('aria-pressed'), 'false');
  });

  test('R795: fast-fails AI Match Debrief when offline without calling fetch', async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
      writable: true,
    });

    try {
      const hydrated = makeComponentHydratedSave();
      let fetchCalls = 0;
      harness.fetchStub.reset();
      harness.fetchStub.setHandler((url) => {
        if (!url.includes('/api/fm27/match-debrief')) return undefined;
        fetchCalls += 1;
        return new Response(JSON.stringify({}), { status: 200 });
      });

      render(
        <CurrencyProvider currencySymbol="€">
          <MatchLogArchive
            matches={[hydrated.updatedMatches[0]]}
            clubName="KVV Zelzate"
            saveDate={hydrated.saveDateLabel}
            importCoverage="full_save"
          />
        </CurrencyProvider>,
      );

      fireEvent.click(screen.getAllByRole('button', { name: /Debrief/i })[0]);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Deep AI Debrief/i }));
        await harness.flushMicrotasks(8);
      });

      assert.equal(fetchCalls, 0, 'Offline AI Match Debrief must not call fetch');
      assert.ok(screen.getByText(/appear to be offline/i));
    } finally {
      if (originalNavigator) {
        Object.defineProperty(globalThis, 'navigator', originalNavigator);
      } else {
        delete (globalThis as { navigator?: unknown }).navigator;
      }
    }
  });

  test('R872: isolates MatchLogCard debrief toggles and preserves opponent scope on Trends when match list unmounts', () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch);

    let siblingScoreReads = 0;
    const match1 = {
      ...baseMatch,
      id: 'r872-m1',
      eventNumber: 1,
      date: '10/08/2026',
      opponent: 'Club NXT',
      venue: 'H' as const,
      result: 'W' as const,
      score: '2 - 0',
      keyNotes: 'First match notes',
    };
    const match2 = {
      ...baseMatch,
      id: 'r872-m2',
      eventNumber: 2,
      date: '17/08/2026',
      opponent: 'Anderlecht',
      venue: 'A' as const,
      result: 'D' as const,
      score: '1 - 1',
      keyNotes: 'Second match notes',
    };
    Object.defineProperty(match2, 'score', {
      enumerable: true,
      configurable: true,
      get() {
        siblingScoreReads += 1;
        return '1 - 1';
      },
    });

    const view = render(
      <CurrencyProvider currencySymbol="€">
        <MatchLogArchive
          matches={[match1, match2]}
          clubName="KVV Zelzate"
          saveDate={hydrated.saveDateLabel}
          importCoverage="full_save"
        />
      </CurrencyProvider>,
    );

    // Desktop analytics panel starts unmounted and desktop toggle omits aria-controls
    assert.equal(harness.document.getElementById('match-analytics-desktop-panel'), null);
    const analyticsToggle = view.getByRole('button', { name: /^Analytics$/i });
    assert.equal(analyticsToggle.getAttribute('aria-controls'), null);

    // Expanding debrief on match 1 must not re-render unchanged sibling match 2
    const readsAfterMount = siblingScoreReads;
    assert.ok(readsAfterMount > 0);
    const debriefButtons = view.getAllByRole('button', { name: /Debrief/i });
    fireEvent.click(debriefButtons[0]!);
    assert.equal(
      siblingScoreReads,
      readsAfterMount,
      'Toggling debrief on one match must not re-render unchanged sibling MatchLogCard rows',
    );

    // Apply opponent filter via Conquest Dex, then switch to Trends -> match list unmounts while opponent scope stays intact
    fireEvent.click(view.getByRole('button', { name: /Conquest Dex/i }));
    fireEvent.click(view.getByRole('button', { name: 'Club NXT' }));
    const activeOpponentBar = harness.document.querySelector(
      '[data-purpose="opponent-filter-active-bar"]',
    );
    assert.ok(activeOpponentBar, 'Expected opponent-filter-active-bar after selecting opponent');
    assert.match(activeOpponentBar.textContent ?? '', /filtered to\s+Club NXT/i);

    fireEvent.click(view.getByRole('tab', { name: /Trends/i }));
    assert.equal(harness.document.getElementById('matches-views-panel-matches'), null);
    assert.ok(
      view.getAllByText(/vs Club NXT/i).length > 0,
      'Active opponent scope label must stay intact on Trends after match list unmounts',
    );
  });

  test('R800: renders Opponent Conquest Dex with filters, sorting, Nemesis spotlight, streak chips, and click-to-filter match log', async () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch);

    const fixtureMatches = [
      {
        ...baseMatch,
        id: 'conq-1',
        eventNumber: 1,
        date: '10/08/2026',
        competition: 'Belgian First Division B',
        opponent: 'Club NXT',
        venue: 'H' as const,
        result: 'L' as const,
        score: '0 - 2',
      },
      {
        ...baseMatch,
        id: 'conq-2',
        eventNumber: 2,
        date: '17/08/2026',
        competition: 'Belgian First Division B',
        opponent: 'Club NXT',
        venue: 'A' as const,
        result: 'D' as const,
        score: '1 - 1',
      },
      {
        ...baseMatch,
        id: 'conq-3',
        eventNumber: 3,
        date: '24/08/2026',
        competition: 'Belgian First Division B',
        opponent: 'KVK Tienen',
        venue: 'A' as const,
        result: 'W' as const,
        score: '3 - 0',
      },
      {
        ...baseMatch,
        id: 'conq-4',
        eventNumber: 4,
        date: '31/08/2026',
        competition: 'Belgian First Division B',
        opponent: 'Royal Knokke FC',
        venue: 'H' as const,
        result: 'W' as const,
        score: '2 - 1',
      },
      {
        ...baseMatch,
        id: 'conq-5',
        eventNumber: 5,
        date: '07/09/2026',
        competition: 'Club Friendly',
        opponent: 'Friendly XI',
        venue: 'H' as const,
        result: 'W' as const,
        score: '4 - 0',
      },
    ];

    render(
      <CurrencyProvider currencySymbol="€">
        <MatchLogArchive
          matches={fixtureMatches}
          clubName="KSC Lokeren-Temse"
          saveDate="15/09/2026"
          importCoverage="full_save"
        />
      </CurrencyProvider>,
    );

    // R948: Conquest Dex starts collapsed in the desktop command bar with live beaten/total badge
    const dexCmdToggle = screen.getByRole('button', { name: /Conquest Dex \(2\/3\)/i });
    assert.equal(dexCmdToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(
      harness.document.querySelector('[data-purpose="nemesis-spotlight"]'),
      null,
      'Expanded Conquest Dex body should be hidden while collapsed',
    );

    fireEvent.click(dexCmdToggle);
    assert.equal(dexCmdToggle.getAttribute('aria-expanded'), 'true');
    const dexBodyId = dexCmdToggle.getAttribute('aria-controls');
    assert.ok(dexBodyId && harness.document.getElementById(dexBodyId));
    const dexSection = harness.document.querySelector('[data-purpose="opponent-conquest-dex"]');
    assert.ok(dexSection, 'Expected Opponent Conquest Dex panel to mount when toggled open');

    // Default competitive scope excludes Friendly XI -> 3 opponents (2 beaten, 1 unbeaten, 1 away conquered)
    assert.ok(screen.getByText(/1 Away Grounds Conquered/));

    // Nemesis spotlight shows Club NXT (0W-1D-1L, -2 GD, 2 meetings)
    const nemesisCard = harness.document.querySelector('[data-purpose="nemesis-spotlight"]');
    assert.ok(nemesisCard, 'Expected Nemesis spotlight card');
    assert.match(nemesisCard.textContent ?? '', /Club NXT/);
    assert.match(nemesisCard.textContent ?? '', /0W-1D-1L/);
    assert.match(nemesisCard.textContent ?? '', /Winless in 2 meetings/);

    // Streak chips: chronological W/D/L = L, D, W, W -> 3 unbeaten, 2 winless
    const unbeatenChip = harness.document.querySelector('[data-purpose="longest-unbeaten-chip"]');
    const winlessChip = harness.document.querySelector('[data-purpose="longest-winless-chip"]');
    assert.ok(unbeatenChip && winlessChip);
    assert.match(unbeatenChip.textContent ?? '', /Longest Unbeaten/);
    assert.match(unbeatenChip.textContent ?? '', /3 matches/);
    assert.match(winlessChip.textContent ?? '', /2 matches/);

    // Filter chips work (zero-win label uses "Not Yet Beaten" while Longest Unbeaten stays unchanged)
    fireEvent.click(screen.getByRole('button', { name: 'Not Yet Beaten (1)' }));
    assert.equal(harness.document.querySelectorAll('[data-opponent-row]').length, 1);
    const clubNxtRow = harness.document.querySelector('[data-opponent-row="club nxt"]');
    assert.ok(clubNxtRow);
    assert.match(clubNxtRow.textContent ?? '', /Not Yet Beaten/);

    fireEvent.click(screen.getByRole('button', { name: 'Away Conquered (1)' }));
    assert.equal(harness.document.querySelectorAll('[data-opponent-row]').length, 1);
    assert.ok(harness.document.querySelector('[data-opponent-row="kvk tienen"]'));

    fireEvent.click(screen.getByRole('button', { name: 'All (3)' }));
    assert.equal(harness.document.querySelectorAll('[data-opponent-row]').length, 3);

    // Sorting by Opponent ascending puts Club NXT first, then toggling puts Royal Knokke FC first
    const sortLabels = ['Opponent', 'Status', 'Home / Away', 'GP', 'W-D-L', 'GD', 'PPG'];
    for (const label of sortLabels) {
      const sortBtn = screen.getByRole('button', { name: label });
      assert.match(sortBtn.className, /\bmin-h-\[44px\]/);
      assert.match(sortBtn.className, /\bmin-w-\[44px\]/);
      assert.match(sortBtn.className, /\bdesktop-shell:min-w-0\b/);
      assert.match(sortBtn.className, /\bpx-1\.5\b/);
      const th = sortBtn.closest('th');
      assert.ok(th, `Expected <th> parent for sort button ${label}`);
      assert.match(th.className, /\bpx-1\.5\b/);
      assert.match(th.className, /\bpy-1\b/);
      assert.match(th.className, /\bdesktop-shell:py-2\b/);
    }

    const oppSortBtn = screen.getByRole('button', { name: 'Opponent' });
    fireEvent.click(oppSortBtn);
    const ascRows = Array.from(harness.document.querySelectorAll('[data-opponent-row]')).map((el) =>
      el.getAttribute('data-opponent-row'),
    );
    assert.deepEqual(ascRows, ['club nxt', 'kvk tienen', 'royal knokke fc']);

    fireEvent.click(oppSortBtn);
    const descRows = Array.from(harness.document.querySelectorAll('[data-opponent-row]')).map(
      (el) => el.getAttribute('data-opponent-row'),
    );
    assert.deepEqual(descRows, ['royal knokke fc', 'kvk tienen', 'club nxt']);

    // R821/R948: Clicking an opponent row filters the match list, auto-collapses Conquest Dex,
    // and displays the active filter bar outside the collapsed panel body
    const clubNxtBtn = screen.getByRole('button', { name: 'Club NXT' });
    fireEvent.click(clubNxtBtn);
    assert.equal(
      screen.getByRole('button', { name: /Conquest Dex \(2\/3\)/i }).getAttribute('aria-expanded'),
      'false',
      'Conquest Dex should auto-collapse after selecting an opponent filter',
    );
    const activeBar = harness.document.querySelector('[data-purpose="opponent-filter-active-bar"]');
    assert.ok(activeBar, 'Expected active opponent filter bar outside collapsed panel');
    assert.match(activeBar.textContent ?? '', /Club NXT/);

    // Clearing via Clear opponent filter button clears the filter while keeping Conquest Dex collapsed
    fireEvent.click(screen.getByRole('button', { name: /Clear opponent filter/i }));
    assert.ok(
      harness.document.querySelector('[data-purpose="opponent-filter-active-bar"]') === null,
    );
    assert.equal(
      screen.getByRole('button', { name: /Conquest Dex \(2\/3\)/i }).getAttribute('aria-expanded'),
      'false',
      'Clearing opponent filter should keep Conquest Dex collapsed',
    );

    // Re-expanding Conquest Dex, toggling an opponent row on and then off clears the filter
    fireEvent.click(screen.getByRole('button', { name: /Conquest Dex \(2\/3\)/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Club NXT' }));
    fireEvent.click(screen.getByRole('button', { name: /Conquest Dex \(2\/3\)/i }));
    const clubNxtBtn2 = screen.getByRole('button', { name: 'Club NXT' });
    assert.equal(clubNxtBtn2.getAttribute('aria-pressed'), 'true');
    fireEvent.click(clubNxtBtn2);
    assert.equal(clubNxtBtn2.getAttribute('aria-pressed'), 'false');
    assert.ok(
      harness.document.querySelector('[data-purpose="opponent-filter-active-bar"]') === null,
      'Expected opponent filter bar to clear on second click',
    );

    // Switching competition scope to All includes Friendly XI
    const compAllBtn = screen.getByRole('button', { name: /^All \(5\)$/ });
    fireEvent.click(compAllBtn);
    assert.ok(screen.getByText(/3 \/ 4 Clubs Beaten/));
    assert.ok(screen.getByText(/1 Away Grounds Conquered/));
  });

  test('R821: persists Conquest Dex expand/collapse preference across remounts', () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch);
    const fixture = [
      {
        ...baseMatch,
        id: 'persist-1',
        eventNumber: 1,
        date: '10/08/2026',
        opponent: 'KVK Tienen',
        venue: 'H' as const,
        result: 'W' as const,
        score: '2 - 0',
      },
    ];

    const first = render(
      <CurrencyProvider currencySymbol="€">
        <MatchLogArchive
          matches={fixture}
          clubName="KSC Lokeren-Temse"
          saveDate="15/08/2026"
          importCoverage="full_save"
        />
      </CurrencyProvider>,
    );

    const firstDexToggle = screen.getByRole('button', { name: /Conquest Dex \(1\/1\)/i });
    assert.equal(firstDexToggle.getAttribute('aria-expanded'), 'false');
    fireEvent.click(firstDexToggle);
    assert.equal(firstDexToggle.getAttribute('aria-expanded'), 'true');
    const expandedBodyId = firstDexToggle.getAttribute('aria-controls');
    assert.ok(expandedBodyId && harness.document.getElementById(expandedBodyId));
    first.unmount();

    render(
      <CurrencyProvider currencySymbol="€">
        <MatchLogArchive
          matches={fixture}
          clubName="KSC Lokeren-Temse"
          saveDate="15/08/2026"
          importCoverage="full_save"
        />
      </CurrencyProvider>,
    );

    // R948: Desktop utility drawers default to collapsed on load so MatchLogCard stays above the fold
    const remountedDexToggle = screen.getByRole('button', { name: /Conquest Dex \(1\/1\)/i });
    assert.equal(remountedDexToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(remountedDexToggle.getAttribute('aria-controls'), null);
  });

  test('R800: renders neutral Nemesis state when no opponent meets the 2-meeting winless threshold', () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch);

    render(
      <CurrencyProvider currencySymbol="€">
        <MatchLogArchive
          matches={[
            {
              ...baseMatch,
              id: 'solo-1',
              eventNumber: 1,
              date: '10/08/2026',
              opponent: 'KVK Tienen',
              venue: 'H',
              result: 'W',
              score: '2 - 0',
            },
          ]}
          clubName="KSC Lokeren-Temse"
          saveDate="15/08/2026"
          importCoverage="full_save"
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Conquest Dex/i }));

    assert.ok(
      harness.document.querySelector('[data-purpose="nemesis-spotlight"]') === null,
      'Should not render Nemesis spotlight with fewer than 2 matches',
    );
    const neutral = harness.document.querySelector('[data-purpose="nemesis-neutral-state"]');
    assert.ok(neutral, 'Expected neutral Nemesis state');
    assert.match(neutral.textContent ?? '', /Play at least 2 matches/i);
  });

  test('R830: runs client-side FM27 accuracy warning fallback on Match Debrief and merges deduplicated warnings with server warnings', async () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch);

    harness.fetchStub.reset();
    harness.fetchStub.setHandler((url) => {
      if (!url.includes('/api/fm27/match-debrief')) return undefined;
      return new Response(
        JSON.stringify({
          headlineVerdict: 'Strong **2 - 0** win despite £500K rotation cost.',
          xgAndExecutionAudit: 'xG 2.1 vs 0.6.',
          primaryTacticalFlaws: ['Used Mezzala in midfield.'],
          subOptimalRoleCombinations: ['Balanced wings.'],
          inGameAdjustmentRecommendations: ['Keep mid block compact.'],
          accuracyWarnings: ['Server notice: review midfield shape.'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(
      <CurrencyProvider currencySymbol="€">
        <MatchLogArchive
          matches={[
            {
              ...baseMatch,
              id: 'r830-debrief-match',
              eventNumber: 1,
              date: '10/08/2026',
              opponent: 'KVK Tienen',
              venue: 'H',
              result: 'W',
              score: '2 - 0',
            },
          ]}
          clubName="KSC Lokeren-Temse"
          saveDate="15/08/2026"
          importCoverage="full_save"
        />
      </CurrencyProvider>,
    );

    const debriefToggle = screen.getAllByRole('button', { name: /Debrief/i })[0];
    fireEvent.click(debriefToggle);
    const deepBtn = screen.getByRole('button', { name: /Deep AI Debrief/i });
    fireEvent.click(deepBtn);

    const notice = await screen.findByText(/Notice:/);
    const noticeText = notice.textContent ?? '';
    assert.match(noticeText, /Server notice: review midfield shape\./);
    assert.match(noticeText, /Mezzala/);
    assert.match(noticeText, /foreign currency symbol "£"/);
  });

  test('R833: Nemesis Spotlight toggles Match Log filter with aria-pressed even beyond 8-row cap, while neutral state stays non-interactive', () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch);

    // 8 clubs played 3 times each (all beaten) + 1 Nemesis club played 2 times (0W-0D-2L) -> sits at row 9 (below 8-row default cap)
    const manyMatches: typeof hydrated.updatedMatches = [];
    let eventCounter = 1;
    const beatenClubs = [
      'Alpha FC',
      'Beta United',
      'Gamma Town',
      'Delta City',
      'Epsilon Rovers',
      'Zeta Athletic',
      'Eta Sporting',
      'Theta Wanderers',
    ];
    for (const club of beatenClubs) {
      for (let i = 0; i < 3; i += 1) {
        manyMatches.push({
          ...baseMatch,
          id: `r833-b-${eventCounter}`,
          eventNumber: eventCounter,
          date: `${String(10 + (eventCounter % 18)).padStart(2, '0')}/08/2026`,
          competition: 'Belgian First Division B',
          opponent: club,
          venue: i % 2 === 0 ? ('H' as const) : ('A' as const),
          result: 'W' as const,
          score: '2 - 0',
        });
        eventCounter += 1;
      }
    }
    // Hidden Nemesis at row 9 (2 meetings, 0 wins)
    manyMatches.push(
      {
        ...baseMatch,
        id: 'r833-nem-1',
        eventNumber: eventCounter++,
        date: '25/09/2026',
        competition: 'Belgian First Division B',
        opponent: 'Hidden Nemesis FC',
        venue: 'H' as const,
        result: 'L' as const,
        score: '0 - 2',
      },
      {
        ...baseMatch,
        id: 'r833-nem-2',
        eventNumber: eventCounter++,
        date: '02/10/2026',
        competition: 'Belgian First Division B',
        opponent: 'Hidden Nemesis FC',
        venue: 'A' as const,
        result: 'L' as const,
        score: '1 - 3',
      },
    );

    const view = render(
      <CurrencyProvider currencySymbol="€">
        <MatchLogArchive
          matches={manyMatches}
          clubName="KSC Lokeren-Temse"
          saveDate="15/10/2026"
          importCoverage="full_save"
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Conquest Dex \(8\/9\)/i }));

    // Confirm Nemesis is not in the default first 8 table rows
    assert.equal(harness.document.querySelectorAll('[data-opponent-row]').length, 8);
    assert.ok(
      harness.document.querySelector('[data-opponent-row="hidden nemesis fc"]') === null,
      'Hidden Nemesis FC should sit below the 8-row default cap',
    );

    const nemesisBtn = harness.document.querySelector(
      '[data-purpose="nemesis-spotlight"]',
    ) as HTMLElement | null;
    assert.ok(nemesisBtn, 'Expected Nemesis Spotlight element');
    assert.equal(nemesisBtn.tagName, 'BUTTON');
    assert.equal(nemesisBtn.getAttribute('aria-pressed'), 'false');

    // Clicking Nemesis Spotlight filters Match Log to Hidden Nemesis FC
    fireEvent.click(nemesisBtn);
    const activeBar = harness.document.querySelector('[data-purpose="opponent-filter-active-bar"]');
    assert.ok(activeBar, 'Expected active opponent filter bar after clicking Nemesis Spotlight');
    assert.match(activeBar.textContent ?? '', /Hidden Nemesis FC/);

    // Re-expand Conquest Dex -> Nemesis Spotlight reflects pressed & active highlight state
    fireEvent.click(screen.getByRole('button', { name: /Conquest Dex \(8\/9\)/i }));
    const activeNemesisBtn = harness.document.querySelector(
      '[data-purpose="nemesis-spotlight"]',
    ) as HTMLElement | null;
    assert.ok(activeNemesisBtn);
    assert.equal(activeNemesisBtn.getAttribute('aria-pressed'), 'true');
    assert.match(activeNemesisBtn.className, /bg-emerald-500\/15/);

    // Clicking again clears the filter
    fireEvent.click(activeNemesisBtn);
    assert.equal(activeNemesisBtn.getAttribute('aria-pressed'), 'false');
    assert.ok(
      harness.document.querySelector('[data-purpose="opponent-filter-active-bar"]') === null,
    );

    // Rerender with no Nemesis -> neutral state is a non-interactive div
    view.rerender(
      <CurrencyProvider currencySymbol="€">
        <MatchLogArchive
          matches={manyMatches.slice(0, 6)}
          clubName="KSC Lokeren-Temse"
          saveDate="15/10/2026"
          importCoverage="full_save"
        />
      </CurrencyProvider>,
    );
    const neutralState = harness.document.querySelector(
      '[data-purpose="nemesis-neutral-state"]',
    ) as HTMLElement | null;
    assert.ok(neutralState, 'Expected neutral Nemesis state when no active Nemesis exists');
    assert.notEqual(neutralState.tagName, 'BUTTON');
    assert.equal(neutralState.getAttribute('aria-pressed'), null);
  });

  test('R837: emits privacy-safe Conquest Dex control and single-fire opponent cross-filter telemetry without opponent names', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r837_conquest_dex' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const hydrated = makeComponentHydratedSave();
    const base = hydrated.updatedMatches[0];
    assert.ok(base);
    // 9 opponents: 8 beaten at home only (never away) + 1 Nemesis ("Club NXT") unbeaten in 2 home games
    const matches = [
      ...Array.from({ length: 8 }, (_, idx) => ({
        ...base,
        id: `dex-beaten-${idx}`,
        date: `0${(idx % 9) + 1}/09/2026`,
        opponent: `Beaten Club ${idx + 1}`,
        venue: 'H' as const,
        result: 'W' as const,
        score: '2 - 0',
      })),
      {
        ...base,
        id: 'dex-nem-1',
        date: '20/09/2026',
        opponent: 'Club NXT',
        venue: 'H' as const,
        result: 'L' as const,
        score: '0 - 1',
      },
      {
        ...base,
        id: 'dex-nem-2',
        date: '27/09/2026',
        opponent: 'Club NXT',
        venue: 'H' as const,
        result: 'D' as const,
        score: '1 - 1',
      },
    ];

    render(
      <CurrencyProvider currencySymbol="€">
        <MatchLogArchive
          matches={matches}
          clubName="KSC Lokeren-Temse"
          saveDate="30/09/2026"
          importCoverage="full_save"
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Conquest Dex \(8\/9\)/i }));
    const dexSection = harness.document.querySelector(
      '[data-purpose="opponent-conquest-dex"]',
    ) as HTMLElement;
    assert.ok(dexSection);
    const dex = within(dexSection);
    captured.length = 0;

    // 1. Clicking already-active "All" chip is a no-op (zero events)
    fireEvent.click(dex.getByRole('button', { name: /^All \(\d+\)$/ }));
    assert.equal(
      captured.filter((e) => e.event === 'conquest_dex_controls_changed').length,
      0,
      'Clicking the active status filter chip must not emit a duplicate event',
    );

    // 2. Switching to "Away Conquered" (0 matches) emits status_filter, then empty-filter reset emits filter_reset
    fireEvent.click(dex.getByRole('button', { name: /^Away Conquered \(0\)$/ }));
    fireEvent.click(dex.getByRole('button', { name: 'Show all opponents' }));

    // 3. Sorting by Opponent column emits sort with direction 'asc', clicking again flips to 'desc'
    const opponentSortBtn = dex.getByRole('button', { name: 'Opponent' });
    fireEvent.click(opponentSortBtn);
    fireEvent.click(opponentSortBtn);

    // 4. Full-ledger toggle expands from 8 to 9 and collapses back to 8
    fireEvent.click(dex.getByRole('button', { name: 'Show all 9 opponents' }));
    fireEvent.click(dex.getByRole('button', { name: 'Show fewer opponents' }));

    const stripAppVersion = (props?: Record<string, unknown>) => {
      const { app_version: _appVersion, ...rest } = props ?? {};
      return rest;
    };
    const controlEvents = captured.filter((e) => e.event === 'conquest_dex_controls_changed');
    assert.deepEqual(
      controlEvents.map((e) => stripAppVersion(e.properties)),
      [
        {
          control: 'status_filter',
          status_filter: 'away_conquered',
          visible_count: 0,
        },
        {
          control: 'filter_reset',
          status_filter: 'all',
          visible_count: 9,
        },
        {
          control: 'sort',
          status_filter: 'all',
          sort_key: 'opponent',
          direction: 'asc',
          visible_count: 9,
        },
        {
          control: 'sort',
          status_filter: 'all',
          sort_key: 'opponent',
          direction: 'desc',
          visible_count: 9,
        },
        {
          control: 'ledger_expand',
          status_filter: 'all',
          expanded: true,
          visible_count: 9,
        },
        {
          control: 'ledger_expand',
          status_filter: 'all',
          expanded: false,
          visible_count: 8,
        },
      ],
    );

    // 5. Cross-filter via table row button (single event, no duplicate from <tr>) + clear via active filter bar
    captured.length = 0;
    const rowBtn = dex.getByRole('button', { name: 'Club NXT' });
    fireEvent.click(rowBtn);
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Clear opponent filter' }), {
      label: 'MatchLogArchive Clear opponent filter',
      expectTarget: (el) => /Conquest Dex/i.test(el.textContent ?? ''),
      expectedDescription: 'Conquest Dex toggle button',
    });

    // 6. Cross-filter via Nemesis Spotlight apply + clear via empty-state badge when Away venue produces 0 matches
    fireEvent.click(screen.getByRole('button', { name: /Conquest Dex \(8\/9\)/i }));
    const nemesisBtn = harness.document.querySelector(
      '[data-purpose="nemesis-spotlight"]',
    ) as HTMLElement;
    fireEvent.click(nemesisBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Away' }));
    const removeOpponentBadge = screen.getByRole('button', { name: /Remove Opponent: Club NXT/i });
    fireEvent.click(removeOpponentBadge);

    // 7. Re-apply Nemesis Spotlight with Away venue still active -> clear via empty-state Reset Filters
    fireEvent.click(screen.getByRole('button', { name: /Conquest Dex \(8\/9\)/i }));
    fireEvent.click(
      harness.document.querySelector('[data-purpose="nemesis-spotlight"]') as HTMLElement,
    );
    fireEvent.click(screen.getByRole('button', { name: /Reset filters/i }));

    const filterEvents = captured.filter((e) => e.event === 'conquest_dex_opponent_filter_changed');
    assert.deepEqual(
      filterEvents.map((e) => stripAppVersion(e.properties)),
      [
        {
          action: 'apply',
          source: 'table_row',
          is_nemesis: true,
          opponent_status: 'unbeaten',
          visible_count: 2,
        },
        {
          action: 'clear',
          source: 'active_filter_bar',
          is_nemesis: true,
          opponent_status: 'unbeaten',
          visible_count: 10,
        },
        {
          action: 'apply',
          source: 'nemesis_spotlight',
          is_nemesis: true,
          opponent_status: 'unbeaten',
          visible_count: 2,
        },
        {
          action: 'clear',
          source: 'empty_state_badge',
          is_nemesis: true,
          opponent_status: 'unbeaten',
          visible_count: 0,
        },
        {
          action: 'apply',
          source: 'nemesis_spotlight',
          is_nemesis: true,
          opponent_status: 'unbeaten',
          visible_count: 0,
        },
        {
          action: 'clear',
          source: 'empty_state_reset',
          is_nemesis: true,
          opponent_status: 'unbeaten',
          visible_count: 10,
        },
      ],
    );

    // Ensure zero opponent club names appear anywhere in captured telemetry payloads
    const serialized = JSON.stringify(captured);
    assert.equal(serialized.includes('Club NXT'), false);
    assert.equal(serialized.includes('Beaten Club'), false);
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });
});

describe('MatchLogArchive R857 LazyBoundary chart isolation', () => {
  let harness: ComponentTestHarness;
  let originalConsoleError: typeof console.error;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
    originalConsoleError = console.error;
  });

  afterEach(() => {
    console.error = originalConsoleError;
    harness.cleanup();
  });

  test('isolates a render error in RollingXgTrendChart while keeping MatchdayXgPulseRibbon and MatchXgMomentumChart mounted and interactive', async () => {
    await Promise.all([
      import('./charts/MatchXgMomentumChart'),
      import('./charts/WageValueAndPulseCharts'),
      import('./charts/RollingXgTrendChart'),
      import('./AppErrorBoundaryFallback'),
    ]);

    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch, 'Fixture should provide at least 1 match');

    const failingRollingMatch = {
      ...baseMatch,
      id: 'r857-match-1',
      eventNumber: 1,
      date: '07/09/2026',
      opponent: 'Club Brugge',
      venue: 'H' as const,
      result: 'W' as const,
      score: '2 - 0',
      xGAgainst: 0.45,
    };
    Object.defineProperty(failingRollingMatch, 'xGFor', {
      enumerable: true,
      get() {
        if ((new Error().stack ?? '').includes('rollingXgTrend')) {
          throw new Error('Simulated RollingXgTrendChart render failure');
        }
        return 1.95;
      },
    });

    const healthySecondMatch = {
      ...baseMatch,
      id: 'r857-match-2',
      eventNumber: 2,
      date: '14/09/2026',
      opponent: 'RWDM',
      venue: 'A' as const,
      result: 'D' as const,
      score: '1 - 1',
      xGFor: 1.45,
      xGAgainst: 1.12,
    };

    console.error = () => {};

    render(
      <MatchLogArchive
        matches={[failingRollingMatch, healthySecondMatch]}
        clubName={hydrated.decodedPayload?.meta.clubName ?? 'KVV Zelzate'}
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
      />,
    );

    const trendsTab = harness.document.getElementById('matches-views-tab-trends');
    assert.ok(trendsTab, 'Expected #matches-views-tab-trends to render');
    fireEvent.click(trendsTab);

    await act(async () => {
      await harness.flushMicrotasks(10);
    });

    // RollingXgTrendChart boundary catches its error with its dedicated scopeLabel
    await waitFor(() => {
      const alert = harness.document.querySelector('[role="alert"]');
      assert.ok(alert, 'Expected Rolling xG Trend LazyBoundary alert to render');
      assert.match(
        alert.textContent ?? '',
        /Rolling xG Trend encountered an unexpected data issue/,
      );
    });

    // Sibling MatchdayXgPulseRibbon stays mounted and interactive
    const pulseHeading = screen.getByText('Matchday xG Pulse');
    assert.ok(pulseHeading, 'Expected MatchdayXgPulseRibbon to stay mounted');
    const pulseBarButton = screen.getByRole('button', { name: /Club Brugge 2 - 0/i });
    fireEvent.click(pulseBarButton);
    assert.equal(pulseBarButton.getAttribute('aria-pressed'), 'true');

    // Sibling MatchXgMomentumChart stays mounted
    assert.ok(
      screen.getByText('Match xG Momentum & Finishing Trends'),
      'Expected MatchXgMomentumChart to stay mounted',
    );
  });

  test('omits MatchXgMomentumChart and its boundary when matches.length < 2', async () => {
    await Promise.all([
      import('./charts/WageValueAndPulseCharts'),
      import('./charts/RollingXgTrendChart'),
    ]);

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

    await act(async () => {
      await harness.flushMicrotasks(10);
    });

    assert.ok(screen.getByText('Matchday xG Pulse'));
    assert.ok(screen.queryByText('Match xG Momentum & Finishing Trends') === null);
  });
});

describe('R865: buildDeterministicPostMatchDebrief missing xG guard', () => {
  const makeMatch = (overrides: Partial<MatchLogEntry> = {}): MatchLogEntry => ({
    id: 'm-r865',
    eventNumber: 1,
    date: '15/09/2026',
    opponent: 'Club NXT',
    venue: 'H',
    competition: 'Challenger Pro League',
    score: '2 - 1',
    result: 'W',
    xGFor: null,
    xGAgainst: null,
    possession: 54,
    passCompletion: 84,
    shotsFor: '12',
    shotsAgainst: '8',
    cccFor: null,
    cccAgainst: null,
    goalTimeline: '',
    potm: '',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  });

  test('never fabricates xG wording when xGFor and xGAgainst are null across W, AET W, D, and L', () => {
    const win = buildDeterministicPostMatchDebrief(
      makeMatch({ score: '2 - 1', result: 'W', venue: 'H', xGFor: null, xGAgainst: null }),
    );
    assert.equal(win.headlineVerdict, '2 - 1 win vs Club NXT (Home).');
    assert.doesNotMatch(win.headlineVerdict, /xG/i);

    const aetWin = buildDeterministicPostMatchDebrief(
      makeMatch({
        score: '1 - 1',
        result: 'W',
        venue: 'A',
        wentToExtraTime: true,
        xGFor: null,
        xGAgainst: null,
      }),
    );
    assert.equal(aetWin.headlineVerdict, '1 - 1 AET win vs Club NXT (Away).');
    assert.doesNotMatch(aetWin.headlineVerdict, /xG/i);

    const draw = buildDeterministicPostMatchDebrief(
      makeMatch({ score: '1 - 1', result: 'D', venue: 'H', xGFor: null, xGAgainst: null }),
    );
    assert.equal(draw.headlineVerdict, 'Hard-fought 1 - 1 draw vs Club NXT (Home).');
    assert.doesNotMatch(draw.headlineVerdict, /xG/i);

    const loss = buildDeterministicPostMatchDebrief(
      makeMatch({ score: '0 - 2', result: 'L', venue: 'A', xGFor: null, xGAgainst: null }),
    );
    assert.equal(loss.headlineVerdict, '0 - 2 defeat vs Club NXT (Away).');
    assert.doesNotMatch(loss.headlineVerdict, /xG/i);
  });

  test('treats partial and non-finite (NaN/Infinity) xG inputs as unavailable without emitting NaN or xG claims', () => {
    const partialOnlyFor = buildDeterministicPostMatchDebrief(
      makeMatch({ score: '3 - 0', result: 'W', xGFor: 2.1, xGAgainst: null }),
    );
    assert.equal(partialOnlyFor.headlineVerdict, '3 - 0 win vs Club NXT (Home).');
    assert.doesNotMatch(partialOnlyFor.headlineVerdict, /xG|NaN/i);

    const partialOnlyAgainst = buildDeterministicPostMatchDebrief(
      makeMatch({ score: '0 - 1', result: 'L', venue: 'A', xGFor: null, xGAgainst: 0.4 }),
    );
    assert.equal(partialOnlyAgainst.headlineVerdict, '0 - 1 defeat vs Club NXT (Away).');
    assert.doesNotMatch(partialOnlyAgainst.headlineVerdict, /xG|NaN/i);

    const nanXg = buildDeterministicPostMatchDebrief(
      makeMatch({ score: '2 - 1', result: 'W', xGFor: Number.NaN, xGAgainst: 1.0 }),
    );
    assert.equal(nanXg.headlineVerdict, '2 - 1 win vs Club NXT (Home).');
    assert.doesNotMatch(nanXg.headlineVerdict, /xG|NaN/i);

    const infXg = buildDeterministicPostMatchDebrief(
      makeMatch({ score: '1 - 2', result: 'L', xGFor: Number.POSITIVE_INFINITY, xGAgainst: 0.9 }),
    );
    assert.equal(infXg.headlineVerdict, '1 - 2 defeat vs Club NXT (Home).');
    assert.doesNotMatch(infXg.headlineVerdict, /xG|NaN|Infinity/i);
  });

  test('preserves all six existing finite-xG headlineVerdict branches unchanged', () => {
    assert.equal(
      buildDeterministicPostMatchDebrief(
        makeMatch({ score: '3 - 0', result: 'W', xGFor: 2.2, xGAgainst: 0.7 }),
      ).headlineVerdict,
      'Dominant 3 - 0 win vs Club NXT (+1.50 xG margin).',
    );

    assert.equal(
      buildDeterministicPostMatchDebrief(
        makeMatch({ score: '1 - 0', result: 'W', xGFor: 0.95, xGAgainst: 0.85 }),
      ).headlineVerdict,
      'Clinical 1 - 0 win vs Club NXT overcoming tight xG margins.',
    );

    assert.equal(
      buildDeterministicPostMatchDebrief(
        makeMatch({ score: '1 - 1', result: 'D', xGFor: 2.1, xGAgainst: 0.8 }),
      ).headlineVerdict,
      'Frustrating 1 - 1 draw vs Club NXT despite creating +1.30 xG superiority.',
    );

    assert.equal(
      buildDeterministicPostMatchDebrief(
        makeMatch({ score: '1 - 1', result: 'D', venue: 'A', xGFor: 1.1, xGAgainst: 1.0 }),
      ).headlineVerdict,
      'Hard-fought 1 - 1 draw vs Club NXT (Away).',
    );

    assert.equal(
      buildDeterministicPostMatchDebrief(
        makeMatch({ score: '0 - 1', result: 'L', xGFor: 1.85, xGAgainst: 0.65 }),
      ).headlineVerdict,
      'Unlucky 0 - 1 defeat vs Club NXT despite winning the xG battle (1.85 vs 0.65).',
    );

    assert.equal(
      buildDeterministicPostMatchDebrief(
        makeMatch({ score: '0 - 2', result: 'L', xGFor: 0.55, xGAgainst: 2.1 }),
      ).headlineVerdict,
      'Deserved 0 - 2 defeat vs Club NXT; defensive transition structure conceded high-quality chances.',
    );
  });
});

describe('MatchLogArchive R882 Saved Record Tables bar & debrief managerNote', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  function buildSampleMatches(): MatchLogEntry[] {
    const base = makeComponentHydratedSave().updatedMatches[0];
    return [
      {
        ...base,
        id: 'r882-m1',
        eventNumber: 1,
        date: '15/09/2026',
        competition: 'Premier League',
        opponent: 'Arsenal',
        venue: 'H',
        result: 'W',
        score: '3 - 1',
        formation: '4-3-3 DM Wide',
        xGFor: 2.45,
        xGAgainst: 0.88,
        managerNote: 'Inverted RB shut down their left half-space after 60m sub.',
      },
      {
        ...base,
        id: 'r882-m2',
        eventNumber: 2,
        date: '22/09/2026',
        competition: 'Premier League',
        opponent: 'Liverpool',
        venue: 'H',
        result: 'D',
        score: '1 - 1',
        formation: '4-3-3 DM Wide',
        xGFor: 1.42,
        xGAgainst: 1.38,
      },
      {
        ...base,
        id: 'r882-m3',
        eventNumber: 3,
        date: '29/09/2026',
        competition: 'FA Cup',
        opponent: 'Chelsea',
        venue: 'A',
        result: 'L',
        score: '0 - 2',
        formation: '4-2-3-1',
        xGFor: 0.7,
        xGAgainst: 1.9,
      },
    ];
  }

  test('saves current view, persists across reload, restores filters with one click, recalculates on match updates, renames, and deletes with focus handoff', async () => {
    const matches = buildSampleMatches();
    const { unmount, rerender } = render(
      <MatchLogArchive
        matches={matches}
        clubName="Arsenal"
        saveDate="01/10/2026"
        importCoverage="full_save"
      />,
    );

    // Filter to League + Home + 4-3-3 DM Wide
    fireEvent.click(screen.getByRole('button', { name: /League \(2\)/i }));
    const venueGroup = harness.document.querySelector(
      '[data-purpose="venue-filter"]',
    ) as HTMLElement;
    fireEvent.click(within(venueGroup).getByRole('button', { name: 'Home' }));
    const formationGroup = harness.document.querySelector(
      '[data-purpose="formation-filter"]',
    ) as HTMLElement;
    fireEvent.click(within(formationGroup).getByRole('button', { name: '4-3-3 DM Wide' }));

    // Open Saved Tables desktop drawer and Save Current View form
    fireEvent.click(screen.getByRole('button', { name: /Saved Tables \(0\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
    const nameInput = screen.getByLabelText('Saved record table name');
    fireEvent.change(nameInput, { target: { value: 'Home League 4-3-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    // Persisted in fm27_saved_match_tables_v1, while fm27_view_prefs_v1 stays clean
    const rawSaved = harness.window.localStorage.getItem('fm27_saved_match_tables_v1');
    assert.ok(rawSaved, 'Expected saved tables in fm27_saved_match_tables_v1');
    assert.match(rawSaved, /Home League 4-3-3/);
    assert.equal(readViewPreference(browserViewStorage(), 'matchesCompetition'), null);

    // Live record shows 2 GP · 1W-1D-0L · 50% · 2.00 PPG · xGD +1.61
    const card = harness.document.querySelector(
      '[data-purpose="saved-record-table-card"]',
    ) as HTMLElement;
    assert.ok(card);
    assert.equal(card.getAttribute('data-active'), 'true');
    assert.match(card.textContent ?? '', /2 GP/);
    assert.match(card.textContent ?? '', /1W-1D-0L/);
    assert.match(card.textContent ?? '', /50%/);
    assert.match(card.textContent ?? '', /2\.00 PPG/);
    assert.match(card.textContent ?? '', /xGD \+1\.61/);

    // Recalculates automatically when matches array updates
    const updatedMatches: MatchLogEntry[] = [
      ...matches,
      {
        ...matches[0],
        id: 'r882-m4',
        eventNumber: 4,
        date: '05/10/2026',
        opponent: 'Spurs',
        venue: 'H',
        result: 'W',
        score: '2 - 0',
        formation: '4-3-3 DM Wide',
        xGFor: 2.0,
        xGAgainst: 0.4,
      },
    ];
    rerender(
      <MatchLogArchive
        matches={updatedMatches}
        clubName="Arsenal"
        saveDate="06/10/2026"
        importCoverage="full_save"
      />,
    );
    assert.match(card.textContent ?? '', /3 GP/);
    assert.match(card.textContent ?? '', /2W-1D-0L/);
    assert.match(card.textContent ?? '', /67%/);
    assert.match(card.textContent ?? '', /2\.33 PPG/);
    assert.match(card.textContent ?? '', /xGD \+3\.21/);

    // Unmount and remount to simulate browser reload -> Saved Tables stays collapsed on desktop with count badge (R948)
    unmount();
    render(
      <MatchLogArchive
        matches={updatedMatches}
        clubName="Arsenal"
        saveDate="06/10/2026"
        importCoverage="full_save"
      />,
    );
    const savedTablesToggleAfterReload = screen.getByRole('button', {
      name: /Saved Tables \(1\)/i,
    });
    assert.equal(savedTablesToggleAfterReload.getAttribute('aria-expanded'), 'false');
    fireEvent.click(savedTablesToggleAfterReload);
    const restoredCardBtn = screen.getByRole('button', { name: /^Home League 4-3-3/i });
    assert.equal(restoredCardBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(restoredCardBtn);
    assert.equal(restoredCardBtn.getAttribute('aria-pressed'), 'true');

    // Rename saved table
    fireEvent.click(screen.getByRole('button', { name: 'Rename Home League 4-3-3' }));
    const renameInput = screen.getByLabelText('Rename Home League 4-3-3');
    fireEvent.change(renameInput, { target: { value: 'Fortress 4-3-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    assert.ok(screen.getByRole('button', { name: /^Fortress 4-3-3/i }));

    // Collapse and re-expand Saved Record Tables bar
    const toggleBtn = screen.getByRole('button', { name: /Saved Record Tables \(1\)/i });
    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByRole('button', { name: /^Fortress 4-3-3/i }), null);
    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');

    // Delete saved table requires two-step confirmation with Cancel/Escape focus restoration
    const deleteBtn = screen.getByRole('button', { name: 'Delete Fortress 4-3-3' });
    fireEvent.click(deleteBtn);
    assert.ok(screen.getByRole('button', { name: /^Fortress 4-3-3/i }));
    const confirmDeleteBtn = screen.getByRole('button', { name: 'Confirm Delete' });
    assert.equal(harness.document.activeElement, confirmDeleteBtn);

    // Cancel disarms and restores focus to the Delete button
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.ok(screen.queryByRole('button', { name: 'Confirm Delete' }) === null);
    assert.equal(
      harness.document.activeElement,
      screen.getByRole('button', { name: 'Delete Fortress 4-3-3' }),
    );

    // Escape disarms and restores focus to the Delete button
    fireEvent.click(screen.getByRole('button', { name: 'Delete Fortress 4-3-3' }));
    assert.equal(
      harness.document.activeElement,
      screen.getByRole('button', { name: 'Confirm Delete' }),
    );
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.ok(screen.queryByRole('button', { name: 'Confirm Delete' }) === null);
    assert.equal(
      harness.document.activeElement,
      screen.getByRole('button', { name: 'Delete Fortress 4-3-3' }),
    );

    // Confirming delete removes the table and hands focus to Save Current View
    fireEvent.click(screen.getByRole('button', { name: 'Delete Fortress 4-3-3' }));
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Confirm Delete' }), {
      expectTarget: () => screen.getByRole('button', { name: /Save Current View/i }),
    });
    assert.ok(screen.queryByRole('button', { name: /^Fortress 4-3-3/i }) === null);
    await harness.flushMicrotasks(5);
  });

  test('guards multi-card saved table deletion with per-card focus restoration and neighbor handoff', async () => {
    const matches = buildSampleMatches();
    render(
      <MatchLogArchive
        matches={matches}
        clubName="Arsenal"
        saveDate="01/10/2026"
        importCoverage="full_save"
      />,
    );

    // Open Saved Tables desktop drawer and create two saved tables (newest appears first in the grid)
    fireEvent.click(screen.getByRole('button', { name: /Saved Tables \(0\)/i }));
    for (const tableName of ['Table Alpha', 'Table Beta']) {
      fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
      fireEvent.change(screen.getByLabelText('Saved record table name'), {
        target: { value: tableName },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    }

    // Arm delete on Table Beta, then switch arming to Table Alpha
    fireEvent.click(screen.getByRole('button', { name: 'Delete Table Beta' }));
    assert.equal(
      harness.document.activeElement,
      screen.getByRole('button', { name: 'Confirm Delete' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete Table Alpha' }));
    assert.ok(screen.getByRole('button', { name: 'Delete Table Beta' }));
    assert.equal(
      harness.document.activeElement,
      screen.getByRole('button', { name: 'Confirm Delete' }),
    );

    // Escape restores focus to Table Alpha's Delete button (not Table Beta's)
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(
      harness.document.activeElement,
      screen.getByRole('button', { name: 'Delete Table Alpha' }),
    );

    // Confirming delete on Table Beta hands focus to neighbor Table Alpha's Delete button
    fireEvent.click(screen.getByRole('button', { name: 'Delete Table Beta' }));
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Confirm Delete' }), {
      expectTarget: () => screen.getByRole('button', { name: 'Delete Table Alpha' }),
    });
    assert.ok(screen.queryByRole('button', { name: /^Table Beta/i }) === null);
    assert.ok(screen.getByRole('button', { name: /^Table Alpha/i }));
    await harness.flushMicrotasks(5);
  });

  test('stacks Save Current View form and saved table cards vertically on mobile with wrapping action rows and 44px touch targets', async () => {
    harness.matchMedia.setMatches(() => true);
    const matches = buildSampleMatches();
    render(
      <MatchLogArchive
        matches={matches}
        clubName="Arsenal"
        saveDate="01/10/2026"
        importCoverage="full_save"
      />,
    );

    // 1. Save Current View create form stacks input and right-aligned wrapping Save/Cancel row
    fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
    const createForm = harness.document.querySelector(
      'form[data-purpose="save-record-table-form"]',
    );
    assert.ok(createForm, 'Expected save-record-table-form');
    const nameInput = screen.getByLabelText('Saved record table name');
    const createRow = nameInput.parentElement;
    assert.ok(createRow, 'Expected create form layout row');
    assert.match(createRow.className, /\bflex-col\b/);
    assert.match(createRow.className, /\bsm:flex-row\b/);
    assert.match(nameInput.className, /\bw-full\b/);
    assert.match(nameInput.className, /\bsm:flex-1\b/);
    assert.match(nameInput.className, /\bmin-w-0\b/);

    const createCancelBtn = screen.getByRole('button', { name: 'Cancel' });
    const createActionsRow = createCancelBtn.parentElement;
    assert.ok(createActionsRow, 'Expected create form actions row');
    assert.match(createActionsRow.className, /\bflex-wrap\b/);
    assert.match(createActionsRow.className, /\bjustify-end\b/);
    assert.match(createActionsRow.className, /\bsm:shrink-0\b/);
    assert.match(createActionsRow.className, /\bmin-w-0\b/);
    assert.doesNotMatch(createActionsRow.className, /(?<![a-z]:)shrink-0/);

    // Save a table with a long title to inspect saved card and inline rename layout
    fireEvent.change(nameInput, {
      target: { value: 'All Competitive Away 4-3-3 DM Wide High Press' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const card = harness.document.querySelector(
      '[data-purpose="saved-record-table-card"]',
    ) as HTMLElement | null;
    assert.ok(card, 'Expected saved-record-table-card');
    const tableBtn = screen.getByRole('button', {
      name: /^All Competitive Away 4-3-3 DM Wide High Press/i,
    });
    assert.match(tableBtn.className, /\bw-full\b/);
    assert.match(tableBtn.className, /\bsm:flex-1\b/);
    assert.match(tableBtn.className, /\bmin-w-0\b/);

    const cardRow = tableBtn.parentElement;
    assert.ok(cardRow, 'Expected saved table card row');
    assert.match(cardRow.className, /\bflex-col\b/);
    assert.match(cardRow.className, /\bsm:flex-row\b/);

    const titleEl = within(tableBtn).getByText('All Competitive Away 4-3-3 DM Wide High Press');
    assert.match(titleEl.className, /\bbreak-words\b/);
    assert.match(titleEl.className, /\bsm:truncate\b/);

    const renameBtn = screen.getByRole('button', {
      name: 'Rename All Competitive Away 4-3-3 DM Wide High Press',
    });
    const iconGroup = renameBtn.parentElement;
    assert.ok(iconGroup, 'Expected Rename/Delete icon group');
    assert.match(iconGroup.className, /\bself-end\b/);
    assert.match(iconGroup.className, /\bsm:self-auto\b/);
    assert.match(renameBtn.className, /\bmin-h-\[44px\]/);
    assert.match(renameBtn.className, /\bmin-w-\[44px\]/);

    // 2. Inline rename form action row wraps safely inside narrow cards
    fireEvent.click(renameBtn);
    const renameCancelBtn = screen.getByRole('button', { name: 'Cancel' });
    const renameActionsRow = renameCancelBtn.parentElement;
    assert.ok(renameActionsRow, 'Expected rename form actions row');
    assert.match(renameActionsRow.className, /\bflex-wrap\b/);
    assert.match(renameActionsRow.className, /\bmin-w-0\b/);
    await harness.flushMicrotasks(5);
  });

  test('shows accessible role="alert" validation on blank saved table rename and clears it on typing', async () => {
    const matches = buildSampleMatches();
    render(
      <MatchLogArchive
        matches={matches}
        clubName="Arsenal"
        saveDate="01/10/2026"
        importCoverage="full_save"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Saved Tables \(0\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
    fireEvent.change(screen.getByLabelText('Saved record table name'), {
      target: { value: 'Away Cup Runs' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    fireEvent.click(screen.getByRole('button', { name: 'Rename Away Cup Runs' }));
    const renameInput = screen.getByLabelText('Rename Away Cup Runs');
    fireEvent.change(renameInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    // Form stays open with role="alert" error and aria-invalid/aria-describedby bindings
    const alert = screen.getByRole('alert');
    assert.equal(alert.textContent, 'Enter a name for this saved record table.');
    assert.equal(renameInput.getAttribute('aria-invalid'), 'true');
    assert.equal(renameInput.getAttribute('aria-describedby'), alert.getAttribute('id'));
    assert.equal(harness.document.activeElement, renameInput);

    // Typing clears the alert and allows saving
    fireEvent.change(renameInput, { target: { value: 'Cup Fortress' } });
    assert.ok(screen.queryByRole('alert') === null);
    assert.equal(renameInput.getAttribute('aria-invalid'), null);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    assert.ok(screen.getByRole('button', { name: /^Cup Fortress/i }));
    await harness.flushMicrotasks(5);
  });

  test('preserves Demo Mode isolation by keeping saved record tables out of window.localStorage', async () => {
    const matches = buildSampleMatches();
    render(
      <MatchLogArchive
        matches={matches}
        clubName="Sample Club"
        saveDate="01/10/2026"
        importCoverage="full_save"
        isDemoMode={true}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Saved Tables \(0\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
    const nameInput = screen.getByLabelText('Saved record table name');
    fireEvent.change(nameInput, { target: { value: 'Demo View' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    assert.ok(screen.getByRole('button', { name: /^Demo View/i }));
    assert.equal(harness.window.localStorage.getItem('fm27_saved_match_tables_v1'), null);
    await harness.flushMicrotasks(5);
  });

  test('includes managerNote in /api/fm27/match-debrief matchSummary when non-empty and omits it when empty', async () => {
    const matches = buildSampleMatches();
    harness.fetchStub.respondJson('/api/fm27/match-debrief', {
      headlineVerdict: 'Strong tactical response.',
      xgAndExecutionAudit: 'Controlled xG cleanly.',
      primaryTacticalFlaws: ['Minor late-game fatigue'],
      subOptimalRoleCombinations: ['None'],
      inGameAdjustmentRecommendations: ['Keep inverted RB instruction'],
    });

    render(
      <MatchLogArchive
        matches={matches}
        clubName="Arsenal"
        saveDate="01/10/2026"
        importCoverage="full_save"
      />,
    );

    // Open debrief on first match (has managerNote) and trigger live AI debrief
    const debriefButtons = screen.getAllByRole('button', { name: /Post-Match Debrief/i });
    fireEvent.click(debriefButtons[0]);
    fireEvent.click(screen.getByRole('button', { name: /Deep AI Debrief/i }));

    await waitFor(() => {
      assert.equal(
        harness.fetchStub.calls.filter((c) => c.url.includes('/api/fm27/match-debrief')).length,
        1,
      );
    });
    const firstPayload = JSON.parse(
      String(
        harness.fetchStub.calls.find((c) => c.url.includes('/api/fm27/match-debrief'))?.init
          ?.body ?? '{}',
      ),
    );
    assert.equal(
      firstPayload.matchSummary?.managerNote,
      'Inverted RB shut down their left half-space after 60m sub.',
    );

    // Open debrief on second match (no managerNote) and trigger live AI debrief
    fireEvent.click(debriefButtons[1]);
    fireEvent.click(screen.getByRole('button', { name: /Deep AI Debrief/i }));

    await waitFor(() => {
      assert.equal(
        harness.fetchStub.calls.filter((c) => c.url.includes('/api/fm27/match-debrief')).length,
        2,
      );
    });
    const secondCall = harness.fetchStub.calls.filter((c) =>
      c.url.includes('/api/fm27/match-debrief'),
    )[1];
    const secondPayload = JSON.parse(String(secondCall?.init?.body ?? '{}'));
    assert.equal(Object.hasOwn(secondPayload.matchSummary ?? {}, 'managerNote'), false);
    await harness.flushMicrotasks(5);
  });

  test('R901: expands, scrolls, and focuses Conquest Dex on mount and re-navigation without persisting expanded state to localStorage', async () => {
    const matches = buildSampleMatches();
    const scrollCalls: ScrollIntoViewOptions[] = [];
    const originalScrollIntoView = harness.window.HTMLElement.prototype.scrollIntoView;
    const originalMatchMedia = harness.window.matchMedia;

    harness.window.HTMLElement.prototype.scrollIntoView = function (
      arg?: boolean | ScrollIntoViewOptions,
    ) {
      if (typeof arg === 'object' && arg !== null) {
        scrollCalls.push(arg);
      } else {
        scrollCalls.push({});
      }
    };

    try {
      // 1. Clean-storage normal visit stays collapsed
      const normalView = render(
        <MatchLogArchive
          matches={matches}
          clubName="Arsenal"
          saveDate="01/10/2026"
          importCoverage="full_save"
          externalViewRequest={{ view: 'matches', requestId: 1 }}
        />,
      );
      const normalToggle = normalView.getByRole('button', { name: /Conquest Dex/i });
      assert.equal(normalToggle.getAttribute('aria-expanded'), 'false');
      assert.equal(scrollCalls.length, 0);
      normalView.unmount();

      // 2. Mount with focus: 'conquest-dex' and reduced motion off -> smooth scroll, expanded, focused, not persisted
      harness.window.matchMedia = ((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as typeof window.matchMedia;

      const { rerender, unmount } = render(
        <MatchLogArchive
          matches={matches}
          clubName="Arsenal"
          saveDate="01/10/2026"
          importCoverage="full_save"
          externalViewRequest={{ view: 'matches', requestId: 2, focus: 'conquest-dex' }}
        />,
      );

      const expandedToggle = screen.getByRole('button', { name: /Conquest Dex \(1\/3\)/i });
      assert.equal(expandedToggle.getAttribute('aria-expanded'), 'true');
      assert.equal(harness.document.activeElement, expandedToggle);
      assert.equal(scrollCalls.length, 1);
      assert.deepEqual(scrollCalls[0], { behavior: 'smooth', block: 'start' });
      assert.equal(
        harness.window.localStorage.getItem('fm27_view_prefs_v1'),
        null,
        'External Conquest Dex focus must not persist expanded preference to localStorage',
      );

      // Collapse manually, switch to Trends, then re-navigate with reduced motion on -> switches to matches, expands, auto scrolls, focuses toggle
      fireEvent.click(expandedToggle);
      assert.equal(expandedToggle.getAttribute('aria-expanded'), 'false');
      fireEvent.click(screen.getByRole('tab', { name: /Trends/i }));

      harness.window.matchMedia = ((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as typeof window.matchMedia;

      rerender(
        <MatchLogArchive
          matches={matches}
          clubName="Arsenal"
          saveDate="01/10/2026"
          importCoverage="full_save"
          externalViewRequest={{ view: 'matches', requestId: 3, focus: 'conquest-dex' }}
        />,
      );

      const reExpandedToggle = screen.getByRole('button', { name: /Conquest Dex \(1\/3\)/i });
      assert.equal(reExpandedToggle.getAttribute('aria-expanded'), 'true');
      assert.equal(harness.document.activeElement, reExpandedToggle);
      assert.equal(scrollCalls.length, 2);
      assert.deepEqual(scrollCalls[1], { behavior: 'auto', block: 'start' });
      unmount();

      // 3. Guarded cleanly when matches.length === 0
      const emptyView = render(
        <MatchLogArchive
          matches={[]}
          clubName="Arsenal"
          saveDate="01/10/2026"
          importCoverage="none"
          externalViewRequest={{ view: 'matches', requestId: 4, focus: 'conquest-dex' }}
        />,
      );
      assert.equal(
        emptyView.container.querySelector('[data-purpose="opponent-conquest-dex"]'),
        null,
      );
      assert.equal(scrollCalls.length, 2);
      emptyView.unmount();
    } finally {
      harness.window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      harness.window.matchMedia = originalMatchMedia;
    }
  });

  test('lazy-loads AI debrief helpers on click, surfaces offline errors cleanly, and renders citations and accuracy warnings', async () => {
    const hydrated = makeComponentHydratedSave();
    const singleMatch = hydrated.updatedMatches.slice(0, 1);
    const originalOnLineDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'onLine');

    try {
      render(
        <MatchLogArchive
          matches={singleMatch}
          clubName="KVV Zelzate"
          saveDate={hydrated.saveDateLabel}
          importCoverage="full_save"
        />,
      );

      // Expand debrief lazily
      fireEvent.click(screen.getAllByRole('button', { name: /Debrief/i })[0]);
      const aiBtn = await screen.findByRole('button', { name: /Deep AI Debrief/i });

      // 1. Offline click surfaces an offline error without calling fetch
      Object.defineProperty(globalThis.navigator, 'onLine', {
        configurable: true,
        value: false,
      });
      fireEvent.click(aiBtn);
      await waitFor(() => {
        assert.ok(screen.getByText(/offline/i));
      });
      assert.equal(harness.fetchStub.calls.length, 0);

      // 2. Back online -> clicking Deep AI Debrief dynamically loads helpers & renders response
      Object.defineProperty(globalThis.navigator, 'onLine', {
        configurable: true,
        value: true,
      });
      harness.fetchStub.respondJson('/api/fm27/match-debrief', {
        headlineVerdict: 'Sharp vertical counters broke the mid-block',
        xgAndExecutionAudit: '2.40 xG vs 0.65 xGA',
        primaryTacticalFlaws: ['Right half-space left open on transition'],
        subOptimalRoleCombinations: ['Inverted Wing-Back overlapped into Winger lane'],
        inGameAdjustmentRecommendations: ['Switch to Counter-Press after 65m'],
        sourceCitations: ['FM27 Pressing Guide'],
        accuracyWarnings: ['Estimated xG split from match summary'],
      });
      fireEvent.click(aiBtn);

      await waitFor(() => {
        assert.ok(screen.getByText(/Sharp vertical counters broke the mid-block/));
      });
      assert.ok(screen.getByText(/Estimated xG split from match summary/));
      assert.ok(screen.getByText(/FM27 Pressing Guide/));
    } finally {
      if (originalOnLineDesc) {
        Object.defineProperty(globalThis.navigator, 'onLine', originalOnLineDesc);
      } else {
        Object.defineProperty(globalThis.navigator, 'onLine', {
          configurable: true,
          value: true,
        });
      }
    }
  });

  test('R905: emits match_log_saved_table_action for save/apply/rename/delete without table names and reports saved_match_tables storage failures', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r905_match_log_tables' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const hydrated = makeComponentHydratedSave();
    const base = hydrated.updatedMatches[0];
    assert.ok(base);
    const matches: MatchLogEntry[] = [
      {
        ...base,
        id: 'r905-m1',
        eventNumber: 1,
        date: '10/09/2026',
        competition: 'Premier League',
        opponent: 'Secret Opponent FC',
        venue: 'H',
        result: 'W',
        score: '2 - 0',
        formation: '4-3-3 DM Wide',
        xGFor: 2.1,
        xGAgainst: 0.6,
      },
      {
        ...base,
        id: 'r905-m2',
        eventNumber: 2,
        date: '17/09/2026',
        competition: 'Premier League',
        opponent: 'Chelsea',
        venue: 'A',
        result: 'D',
        score: '1 - 1',
        formation: '4-2-3-1 DM AM Wide',
        xGFor: 1.4,
        xGAgainst: 1.2,
      },
    ];

    try {
      const { unmount } = render(
        <MatchLogArchive
          matches={matches}
          clubName="Arsenal"
          saveDate="20/09/2026"
          importCoverage="full_save"
        />,
      );

      // Apply venue + formation filters before saving
      const venueGroup = harness.document.querySelector(
        '[data-purpose="venue-filter"]',
      ) as HTMLElement;
      fireEvent.click(within(venueGroup).getByRole('button', { name: 'Home' }));
      const formationGroup = harness.document.querySelector(
        '[data-purpose="formation-filter"]',
      ) as HTMLElement;
      fireEvent.click(within(formationGroup).getByRole('button', { name: '4-3-3 DM Wide' }));

      // Open Saved Tables desktop drawer and Save
      fireEvent.click(screen.getByRole('button', { name: /Saved Tables \(0\)/i }));
      fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
      fireEvent.change(screen.getByLabelText('Saved record table name'), {
        target: { value: 'Secret Fortress Table' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      // Apply
      const savedCardBtn = screen.getByRole('button', { name: /^Secret Fortress Table/i });
      fireEvent.click(savedCardBtn);

      // Rename
      fireEvent.click(screen.getByRole('button', { name: 'Rename Secret Fortress Table' }));
      fireEvent.change(screen.getByLabelText('Rename Secret Fortress Table'), {
        target: { value: 'Renamed Secret Table' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      // Delete (two-step inline confirmation)
      fireEvent.click(screen.getByRole('button', { name: 'Delete Renamed Secret Table' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

      const tableEvents = captured.filter(
        (entry) => entry.event === 'match_log_saved_table_action',
      );
      assert.deepEqual(
        tableEvents.map((entry) => entry.properties),
        [
          {
            app_version: '1.0.0',
            action: 'saved',
            saved_count: 1,
            has_formation_filter: true,
            has_opponent_filter: false,
          },
          {
            app_version: '1.0.0',
            action: 'applied',
            saved_count: 1,
            has_formation_filter: true,
            has_opponent_filter: false,
          },
          {
            app_version: '1.0.0',
            action: 'renamed',
            saved_count: 1,
            has_formation_filter: true,
            has_opponent_filter: false,
          },
          {
            app_version: '1.0.0',
            action: 'deleted',
            saved_count: 0,
            has_formation_filter: true,
            has_opponent_filter: false,
          },
        ],
      );

      // Verify zero table names or opponent names leaked
      const serialized = JSON.stringify(tableEvents);
      assert.equal(serialized.includes('Secret Fortress Table'), false);
      assert.equal(serialized.includes('Renamed Secret Table'), false);
      assert.equal(serialized.includes('Secret Opponent FC'), false);

      unmount();

      // Simulate storage quota failure on save -> reports storage_write_failed for saved_match_tables
      const failingStorage = {
        getItem: () => null,
        setItem: () => {
          const err = new Error('Storage quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        },
        removeItem: () => {},
      };
      const failedView = render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="club:r905-quota"
          sessionResetNonce={0}
          storage={failingStorage}
        >
          <MatchLogArchive
            matches={matches}
            clubName="Arsenal"
            saveDate="20/09/2026"
            importCoverage="full_save"
          />
        </WorkspaceSessionProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: /Saved Tables \(0\)/i }));
      fireEvent.click(screen.getByRole('button', { name: /Save Current View/i }));
      fireEvent.change(screen.getByLabelText('Saved record table name'), {
        target: { value: 'Failing Table' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      const storageFailEvents = captured.filter((entry) => entry.event === 'storage_write_failed');
      assert.equal(storageFailEvents.length, 1);
      assert.deepEqual(storageFailEvents[0].properties, {
        app_version: '1.0.0',
        store: 'saved_match_tables',
        operation: 'put',
      });
      failedView.unmount();
    } finally {
      resetTelemetryStateForTests();
    }
  });

  test('emits privacy-safe match_log_debrief_toggled and match_log_filtered across toolbar, splits, empty-state badges, and consolidated reset', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_matchlog_archive_filter_test' },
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
      const hydrated = makeComponentHydratedSave();
      const base = hydrated.updatedMatches[0]!;
      const matches = [
        {
          ...base,
          id: 'mlf-1',
          opponent: 'Club Brugge',
          date: '14/09/2026',
          competition: 'Jupiler Pro League',
          venue: 'H' as const,
          formation: '4-3-3 DM Wide',
          score: '2 - 1',
        },
        {
          ...base,
          id: 'mlf-2',
          opponent: 'Anderlecht',
          date: '21/09/2026',
          competition: 'Belgian Cup',
          venue: 'A' as const,
          formation: '4-2-3-1',
          score: '1 - 0',
        },
        {
          ...base,
          id: 'mlf-3',
          opponent: 'Gent',
          date: '10/03/2026',
          competition: 'Jupiler Pro League',
          venue: 'H' as const,
          formation: '4-3-3 DM Wide',
          score: '3 - 0',
        },
      ];

      const view = render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:mlf-test" sessionResetNonce={0}>
          <MatchLogArchive
            matches={matches}
            clubName="KVV Zelzate"
            saveDate="25/09/2026"
            importCoverage="full_save"
          />
        </WorkspaceSessionProvider>,
      );

      // 1. Debrief toggle expand & collapse
      const debriefBtn = screen.getAllByRole('button', { name: /Debrief/i })[0]!;
      fireEvent.click(debriefBtn);
      fireEvent.click(debriefBtn);
      const debriefEvents = captured.filter((e) => e.event === 'match_log_debrief_toggled');
      assert.equal(debriefEvents.length, 2);
      assert.deepEqual(debriefEvents[0].properties, {
        app_version: '1.0.0',
        expanded: true,
        has_ai_debrief: false,
      });
      assert.deepEqual(debriefEvents[1].properties, {
        app_version: '1.0.0',
        expanded: false,
        has_ai_debrief: false,
      });

      // 2. Clicking already-active filter emits nothing
      captured.length = 0;
      const venueGroup = screen.getByRole('group', { name: 'Venue filter' });
      fireEvent.click(within(venueGroup).getByRole('button', { name: 'All' }));
      assert.equal(
        captured.filter((e) => e.event === 'match_log_filtered').length,
        0,
        'Clicking already-active venue filter must emit nothing',
      );

      // 3. Toolbar season (historical & all), competition, venue, and formation filters
      const seasonGroup = screen.getByRole('group', { name: 'Season filter' });
      fireEvent.click(within(seasonGroup).getByRole('button', { name: '2025/26' }));
      fireEvent.click(within(seasonGroup).getByRole('button', { name: 'All Seasons' }));
      fireEvent.click(within(seasonGroup).getByRole('button', { name: /2026\/27/i }));

      const compGroup = screen.getByRole('group', { name: 'Competition filter' });
      fireEvent.click(within(compGroup).getByRole('button', { name: /League/i }));

      fireEvent.click(within(venueGroup).getByRole('button', { name: 'Away' }));

      const filterEvents = captured.filter((e) => e.event === 'match_log_filtered');
      assert.equal(filterEvents.length, 5);
      assert.deepEqual(filterEvents[0].properties, {
        app_version: '1.0.0',
        control: 'season',
        surface: 'toolbar',
        season_scope: 'historical',
        competition: 'competitive',
        venue: 'all',
        has_formation_filter: false,
        result_count: 1,
      });
      assert.equal(filterEvents[1].properties?.season_scope, 'all');
      assert.equal(filterEvents[2].properties?.season_scope, 'current');
      assert.equal(filterEvents[3].properties?.control, 'competition');
      assert.equal(filterEvents[3].properties?.competition, 'league');
      assert.equal(filterEvents[4].properties?.control, 'venue');
      assert.equal(filterEvents[4].properties?.venue, 'A');
      assert.equal(filterEvents[4].properties?.result_count, 0);

      // 4. Empty state badge removal emits empty_state_badge
      captured.length = 0;
      const removeVenueChip = screen.getByRole('button', { name: /Remove Venue: Away/i });
      fireEvent.click(removeVenueChip);
      const badgeEvents = captured.filter((e) => e.event === 'match_log_filtered');
      assert.equal(badgeEvents.length, 1);
      assert.equal(badgeEvents[0].properties?.control, 'venue');
      assert.equal(badgeEvents[0].properties?.surface, 'empty_state_badge');
      assert.equal(badgeEvents[0].properties?.venue, 'all');

      // 5. Splits panel toggle emits splits_panel
      const expandAnalyticsBtn = screen.queryByRole('button', { name: /^Analytics$/i });
      if (expandAnalyticsBtn) {
        fireEvent.click(expandAnalyticsBtn);
      }
      captured.length = 0;
      const formationSelect = screen.getByLabelText('Formation:') as HTMLSelectElement;
      fireEvent.change(formationSelect, { target: { value: '4-3-3 DM Wide' } });
      const formationEvents = captured.filter((e) => e.event === 'match_log_filtered');
      assert.equal(formationEvents.length, 1);
      assert.equal(formationEvents[0].properties?.control, 'formation');
      assert.equal(formationEvents[0].properties?.surface, 'toolbar');
      assert.equal(formationEvents[0].properties?.has_formation_filter, true);
      assert.equal(
        JSON.stringify(formationEvents[0].properties).includes('4-3-3'),
        false,
        'Raw formation name must never leak into match_log_filtered',
      );

      // 6. Trigger empty state again and click Reset All Filters -> one consolidated reset event
      fireEvent.click(within(venueGroup).getByRole('button', { name: 'Away' }));
      captured.length = 0;
      fireEvent.click(screen.getByRole('button', { name: /Reset/i }));
      const resetEvents = captured.filter((e) => e.event === 'match_log_filtered');
      assert.equal(resetEvents.length, 1, 'Empty-state reset must emit one consolidated event');
      assert.deepEqual(resetEvents[0].properties, {
        app_version: '1.0.0',
        control: 'reset',
        surface: 'empty_state_reset',
        season_scope: 'current',
        competition: 'all',
        venue: 'all',
        has_formation_filter: false,
        result_count: 2,
      });

      view.unmount();
    } finally {
      resetTelemetryStateForTests();
    }
  });

  test('MobileSummaryBar wraps PPG and scope secondary text cleanly without single-line truncation', () => {
    const hydrated = makeComponentHydratedSave();
    const matches = hydrated.updatedMatches.slice(0, 2);

    render(
      <MatchLogArchive
        matches={matches}
        clubName="Arsenal"
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
      />,
    );

    const secondarySpan = screen.getByText(/PPG ·/i);
    const secondaryTokens = secondarySpan.className.split(/\s+/);
    assert.ok(secondaryTokens.includes('min-w-0'));
    assert.ok(secondaryTokens.includes('break-words'));
    assert.equal(secondaryTokens.includes('truncate'), false);

    const summaryBtn = secondarySpan.closest('button');
    assert.ok(summaryBtn);
    const btnTokens = summaryBtn.className.split(/\s+/);
    assert.ok(btnTokens.includes('flex-wrap'));
    assert.ok(btnTokens.includes('gap-x-2'));
    assert.ok(btnTokens.includes('gap-y-1'));
  });

  test('WCAG 2.2 SC 1.3.1 & 4.1.3: exposes all six labeled role="group" filter sets and persistent quiet-on-mount FilterResultsStatus', () => {
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0]!;
    const matches = [
      {
        ...baseMatch,
        id: 'a11y-match-1',
        opponent: 'Club Brugge',
        date: '14/09/2026',
        venue: 'H' as const,
        formation: '4-3-3 DM Wide',
        score: '2 - 1',
        xGFor: 2.1,
        xGAgainst: 0.8,
      },
      {
        ...baseMatch,
        id: 'a11y-match-2',
        opponent: 'Anderlecht',
        date: '21/09/2026',
        venue: 'A' as const,
        formation: '4-2-3-1',
        score: '1 - 0',
        xGFor: 1.7,
        xGAgainst: 0.6,
      },
    ];

    render(
      <MatchLogArchive
        matches={matches}
        clubName="Arsenal"
        saveDate={hydrated.saveDateLabel}
        importCoverage="full_save"
      />,
    );

    const statusRegion = screen.getByTestId('match-log-filter-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(statusRegion.textContent, '', 'Match log status must stay quiet on initial mount');

    // Matches-tab filter groups
    const matchTabGroups = [
      'Season filter',
      'Competition filter',
      'Venue filter',
      'Formation filter',
    ];
    for (const label of matchTabGroups) {
      const group = screen.getByRole('group', { name: label });
      assert.ok(group, `Expected role="group" with accessible name "${label}"`);
      assert.ok(
        group.querySelectorAll('button[aria-pressed]').length >= 1,
        `Expected toggle buttons inside "${label}"`,
      );
    }

    const seasonGroup = screen.getByRole('group', { name: 'Season filter' });
    const compGroup = screen.getByRole('group', { name: 'Competition filter' });
    assert.equal(seasonGroup.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
    assert.equal(compGroup.querySelector('svg')?.getAttribute('aria-hidden'), 'true');

    const venueGroup = screen.getByRole('group', { name: 'Venue filter' });
    fireEvent.click(within(venueGroup).getByRole('button', { name: 'Away' }));
    assert.match(statusRegion.textContent ?? '', /match(es)? shown|No matches match/i);

    // Reset venue filter back to All so momentumSummary & Season Chronicle render on Trends tab
    fireEvent.click(within(venueGroup).getByRole('button', { name: 'All' }));

    // Expand Analytics panel and switch to Trends tab to verify analytics scope filter groups
    const expandBtn = screen.queryByRole('button', { name: /^Analytics$/i });
    if (expandBtn) {
      fireEvent.click(expandBtn);
    }
    const trendsTab = harness.document.getElementById('matches-views-tab-trends');
    assert.ok(trendsTab, 'Expected Trends tab button');
    fireEvent.click(trendsTab);
    for (const label of ['Competition scope filter', 'Season chronicle competition scope']) {
      const group = screen.getByRole('group', { name: label });
      assert.ok(group, `Expected role="group" with accessible name "${label}"`);
      assert.ok(
        group.querySelectorAll('button[aria-pressed]').length >= 1,
        `Expected toggle buttons inside "${label}"`,
      );
    }
  });

  test('WCAG 2.2 SC 2.4.3: preserves focus across FilteredEmptyState chip removals/reset and Show More/Show All pagination', () => {
    const baseMatch = buildSampleMatches()[0]!;
    // 1. FilteredEmptyState chip removal & Reset filters
    const homeLeagueMatches = [
      {
        ...baseMatch,
        id: 'empty-m1',
        eventNumber: 1,
        date: '14/09/2026',
        opponent: 'Chelsea',
        venue: 'H' as const,
        competition: 'Premier League',
        formation: '4-3-3 DM Wide',
      },
      {
        ...baseMatch,
        id: 'empty-m2',
        eventNumber: 2,
        date: '21/09/2026',
        opponent: 'Everton',
        venue: 'H' as const,
        competition: 'Premier League',
        formation: '4-2-3-1',
      },
    ];

    const emptyView = render(
      <MatchLogArchive
        matches={homeLeagueMatches}
        clubName="Arsenal"
        saveDate="01/10/2026"
        importCoverage="full_save"
      />,
    );

    // Filter to Away + 4-2-3-1 so FilteredEmptyState shows 2 removable chips (Venue + Formation)
    const venueGroup = screen.getByRole('group', { name: 'Venue filter' });
    fireEvent.click(within(venueGroup).getByRole('button', { name: 'Away' }));
    const formationGroup = screen.getByRole('group', { name: 'Formation filter' });
    fireEvent.click(within(formationGroup).getByRole('button', { name: '4-2-3-1' }));

    const removeVenueChip = screen.getByRole('button', { name: /Remove Venue: Away filter/i });
    activateAndAssertFocusPreserved(removeVenueChip, {
      label: 'MatchLogArchive FilteredEmptyState chip removal',
      expectTarget: (el) => el.tagName === 'BUTTON' && el.isConnected,
      expectedDescription: 'neighbor filter chip or Competition All filter button',
    });

    // Re-apply Away so empty state returns, then activate Reset filters
    fireEvent.click(within(venueGroup).getByRole('button', { name: 'Away' }));
    const resetEmptyBtn = screen.getByRole('button', { name: 'Reset filters' });
    activateAndAssertFocusPreserved(resetEmptyBtn, {
      label: 'MatchLogArchive FilteredEmptyState Reset filters',
      expectTarget: (el) => el.tagName === 'BUTTON' && el.isConnected,
      expectedDescription: 'Competition All filter button',
    });
    emptyView.unmount();

    // 2. Pagination Show More (final page) with 13 matches (page size 10)
    const makePagedMatches = (count: number) =>
      Array.from({ length: count }, (_, idx) => ({
        ...baseMatch,
        id: `paged-m-${idx + 1}`,
        eventNumber: idx + 1,
        date: `${String((idx % 28) + 1).padStart(2, '0')}/09/2026`,
        opponent: `Opponent ${idx + 1}`,
        venue: 'H' as const,
        competition: 'Premier League',
      }));

    const moreView = render(
      <MatchLogArchive
        matches={makePagedMatches(13)}
        clubName="Arsenal"
        saveDate="01/10/2026"
        importCoverage="full_save"
      />,
    );
    const showMoreBtn = screen.getByRole('button', { name: 'Show 3 more' });
    activateAndAssertFocusPreserved(showMoreBtn, {
      label: 'MatchLogArchive Show 3 more (final page)',
      expectTarget: (el) => el.tagName === 'BUTTON' && el.isConnected,
      expectedDescription: 'first newly revealed match card button',
    });
    assert.equal(screen.queryByRole('button', { name: 'Show 3 more' }) === null, true);
    moreView.unmount();

    // 3. Pagination Show all with 25 matches (page size 10)
    const allView = render(
      <MatchLogArchive
        matches={makePagedMatches(25)}
        clubName="Arsenal"
        saveDate="01/10/2026"
        importCoverage="full_save"
      />,
    );
    const showAllBtn = screen.getByRole('button', { name: 'Show all (25)' });
    activateAndAssertFocusPreserved(showAllBtn, {
      label: 'MatchLogArchive Show all (25)',
      expectTarget: (el) => el.tagName === 'BUTTON' && el.isConnected,
      expectedDescription: 'first newly revealed match card button',
    });
    assert.equal(screen.queryByRole('button', { name: 'Show all (25)' }) === null, true);
    allView.unmount();
  });
});

describe('MatchLogArchive lazy chart chunk fault boundaries', () => {
  test('injectLazyModuleFault isolates chunk rejections in each chart and recovers via Reload View while keeping siblings mounted', async () => {
    const harness = createComponentTestHarness({ width: 1280, height: 800 });
    const originalConsoleError = console.error;
    const hydrated = makeComponentHydratedSave();
    const baseMatch = hydrated.updatedMatches[0];
    assert.ok(baseMatch, 'Fixture should provide at least 1 match');

    const matches: MatchLogEntry[] = [
      {
        ...baseMatch,
        id: 'fault-match-1',
        eventNumber: 1,
        date: '07/09/2026',
        opponent: 'Club Brugge',
        venue: 'H',
        result: 'W',
        score: '2 - 0',
        xGFor: 1.95,
        xGAgainst: 0.45,
      },
      {
        ...baseMatch,
        id: 'fault-match-2',
        eventNumber: 2,
        date: '14/09/2026',
        opponent: 'RWDM',
        venue: 'A',
        result: 'D',
        score: '1 - 1',
        xGFor: 1.45,
        xGAgainst: 1.12,
      },
    ];

    const chartCases = [
      {
        key: 'MatchLogArchive:RollingXgTrendChart',
        scopeLabel: 'Rolling xG Trend',
        siblingText: 'Matchday xG Pulse',
        recoveredText: /Rolling xG/i,
      },
      {
        key: 'MatchLogArchive:MatchdayXgPulseRibbon',
        scopeLabel: 'Matchday xG Pulse',
        siblingText: 'Match xG Momentum & Finishing Trends',
        recoveredText: 'Matchday xG Pulse',
      },
      {
        key: 'MatchLogArchive:MatchXgMomentumChart',
        scopeLabel: 'Match xG Momentum',
        siblingText: 'Matchday xG Pulse',
        recoveredText: 'Match xG Momentum & Finishing Trends',
      },
    ] as const;

    console.error = () => {};
    try {
      for (const chartCase of chartCases) {
        const disposeFault = injectLazyModuleFault({
          kind: 'component',
          key: chartCase.key,
          error: new Error(`Simulated chunk failure for ${chartCase.key}`),
          times: Infinity,
        });

        const view = render(
          <MatchLogArchive
            matches={matches}
            clubName={hydrated.decodedPayload?.meta.clubName ?? 'KVV Zelzate'}
            saveDate={hydrated.saveDateLabel}
            importCoverage="full_save"
          />,
        );

        const trendsTab = harness.document.getElementById('matches-views-tab-trends');
        assert.ok(trendsTab, 'Expected #matches-views-tab-trends to render');
        fireEvent.click(trendsTab);

        await waitFor(
          () => {
            const alert = harness.document.querySelector('[role="alert"]');
            assert.ok(alert, `Expected LazyBoundary alert for ${chartCase.key}`);
            assert.ok(
              (alert.textContent ?? '').includes(
                `${chartCase.scopeLabel} encountered an unexpected data issue`,
              ),
              `Expected scopeLabel "${chartCase.scopeLabel}" in alert`,
            );
          },
          { timeout: 4000 },
        );

        // Sibling chart stays mounted
        await waitFor(() => {
          assert.ok(screen.getByText(chartCase.siblingText));
        });

        // Clicking Reload View recovers the rejected chart chunk cleanly
        disposeFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(
          () => {
            assert.equal(
              harness.document.querySelector('[role="alert"]') === null,
              true,
              `Expected alert to clear after Reload View for ${chartCase.key}`,
            );
            assert.ok(screen.getAllByText(chartCase.recoveredText).length > 0);
          },
          { timeout: 4000 },
        );

        await act(async () => {
          await harness.flushMicrotasks(10);
        });
        view.unmount();
      }
    } finally {
      resetLazyModuleFaults();
      console.error = originalConsoleError;
      harness.cleanup();
    }
  });

  test('R948: desktop command bar toggles 4 mutually exclusive drawers collapsed by default (even with saved tables) while mobile preserves stacked layout', () => {
    const harness = createComponentTestHarness({ width: 1280, height: 800 });
    try {
      const hydrated = makeComponentHydratedSave();
      const matches = hydrated.updatedMatches.slice(0, 6);
      const upcomingFixtures = [
        {
          dateIso: '2026-08-20',
          dateDmy: '20/08/2026',
          opponent: 'Club Brugge',
          competition: 'Belgian First Division A',
          venue: 'H' as const,
          isHome: true,
          difficulty: 4,
        },
      ];

      // Pre-populate a saved table so we prove desktop Saved Tables stays collapsed by default
      const created = createSavedMatchTable([], {
        name: 'Home Wins',
        season: 'ALL',
        competition: 'competitive',
        venue: 'H',
        formation: 'all',
        opponent: null,
      });
      assert.ok(created.created, 'Expected saved table to be created');
      writeSavedMatchTables(created.tables, harness.window.localStorage);

      const view = render(
        <CurrencyProvider currencySymbol="€">
          <MatchLogArchive
            matches={matches}
            upcomingFixtures={upcomingFixtures}
            clubName="KSC Lokeren-Temse"
            saveDate="15/08/2026"
            importCoverage="full_save"
          />
        </CurrencyProvider>,
      );

      const commandBar = harness.document.querySelector(
        '[data-purpose="match-log-desktop-command-bar"]',
      );
      assert.ok(commandBar, 'Expected single-row desktop command bar');

      const analyticsBtn = harness.document.querySelector(
        '[data-purpose="desktop-drawer-toggle-analytics"]',
      ) as HTMLButtonElement | null;
      const runInBtn = harness.document.querySelector(
        '[data-purpose="desktop-drawer-toggle-run-in"]',
      ) as HTMLButtonElement | null;
      const savedTablesBtn = harness.document.querySelector(
        '[data-purpose="desktop-drawer-toggle-saved-tables"]',
      ) as HTMLButtonElement | null;
      const conquestDexBtn = harness.document.querySelector(
        '[data-purpose="desktop-drawer-toggle-conquest-dex"]',
      ) as HTMLButtonElement | null;

      assert.ok(analyticsBtn && runInBtn && savedTablesBtn && conquestDexBtn);

      // All 4 toggles start collapsed without dangling aria-controls
      for (const btn of [analyticsBtn, runInBtn, savedTablesBtn, conquestDexBtn]) {
        assert.equal(btn.getAttribute('aria-expanded'), 'false');
        assert.equal(btn.getAttribute('aria-controls'), null);
      }
      assert.match(savedTablesBtn.textContent ?? '', /Saved Tables \(1\)/i);
      assert.equal(
        harness.document.querySelector('[data-purpose="saved-record-tables-bar"]'),
        null,
        'Saved Tables drawer must stay collapsed by default on desktop even with saved items',
      );

      // Open Saved Tables -> mounts panel and sets matching aria-controls
      fireEvent.click(savedTablesBtn);
      assert.equal(savedTablesBtn.getAttribute('aria-expanded'), 'true');
      assert.equal(
        savedTablesBtn.getAttribute('aria-controls'),
        'match-saved-tables-desktop-panel',
      );
      assert.ok(
        harness.document.getElementById('match-saved-tables-desktop-panel'),
        'Expected Saved Tables drawer panel to mount',
      );
      assert.ok(harness.document.querySelector('[data-purpose="saved-record-tables-bar"]'));

      // Switching to Run-In closes Saved Tables mutually exclusively
      fireEvent.click(runInBtn);
      assert.equal(savedTablesBtn.getAttribute('aria-expanded'), 'false');
      assert.equal(runInBtn.getAttribute('aria-expanded'), 'true');
      assert.equal(runInBtn.getAttribute('aria-controls'), 'match-run-in-desktop-panel');
      assert.equal(harness.document.getElementById('match-saved-tables-desktop-panel'), null);
      assert.ok(harness.document.querySelector('[data-purpose="match-log-upcoming-run-in"]'));

      // Switching to Conquest Dex closes Run-In
      fireEvent.click(conquestDexBtn);
      assert.equal(runInBtn.getAttribute('aria-expanded'), 'false');
      assert.equal(conquestDexBtn.getAttribute('aria-expanded'), 'true');
      assert.equal(
        conquestDexBtn.getAttribute('aria-controls'),
        'match-conquest-dex-desktop-panel',
      );
      assert.ok(harness.document.querySelector('[data-purpose="opponent-conquest-dex"]'));

      // Switching to Analytics closes Conquest Dex
      fireEvent.click(analyticsBtn);
      assert.equal(conquestDexBtn.getAttribute('aria-expanded'), 'false');
      assert.equal(analyticsBtn.getAttribute('aria-expanded'), 'true');
      assert.equal(analyticsBtn.getAttribute('aria-controls'), 'match-analytics-desktop-panel');
      assert.ok(harness.document.getElementById('match-analytics-desktop-panel'));

      // Clicking venue and formation rows in MatchSplitsBreakdown toggles their filters
      const venueRowBtn = harness.document.querySelector(
        '[data-purpose="home-away-split"] button',
      ) as HTMLButtonElement | null;
      const formationRowBtn = harness.document.querySelector(
        '[data-purpose="formation-performance"] button',
      ) as HTMLButtonElement | null;
      assert.ok(venueRowBtn && formationRowBtn, 'Expected MatchSplitsBreakdown split rows');
      fireEvent.click(venueRowBtn);
      assert.equal(venueRowBtn.getAttribute('aria-pressed'), 'true');
      fireEvent.click(venueRowBtn);
      assert.equal(venueRowBtn.getAttribute('aria-pressed'), 'false');
      fireEvent.click(formationRowBtn);
      assert.equal(formationRowBtn.getAttribute('aria-pressed'), 'true');
      fireEvent.click(formationRowBtn);
      assert.equal(formationRowBtn.getAttribute('aria-pressed'), 'false');

      // Clicking active toggle again closes it back to null
      fireEvent.click(analyticsBtn);
      assert.equal(analyticsBtn.getAttribute('aria-expanded'), 'false');
      assert.equal(harness.document.getElementById('match-analytics-desktop-panel'), null);

      view.unmount();

      // Mobile viewport preserves stacked layout (SavedMatchTablesBar + Conquest Dex + Run-In mounted)
      harness.matchMedia.setMatches(() => true);
      const mobileView = render(
        <CurrencyProvider currencySymbol="€">
          <MatchLogArchive
            matches={matches}
            upcomingFixtures={upcomingFixtures}
            clubName="KSC Lokeren-Temse"
            saveDate="15/08/2026"
            importCoverage="full_save"
          />
        </CurrencyProvider>,
      );
      assert.ok(
        harness.document.querySelector('[data-purpose="saved-record-tables-bar"]'),
        'Expected mobile SavedMatchTablesBar to remain mounted',
      );
      assert.ok(
        harness.document.querySelector('[data-purpose="opponent-conquest-dex"]'),
        'Expected mobile OpponentConquestDexPanel to remain mounted',
      );
      assert.ok(
        harness.document.querySelector('[data-purpose="fixture-run-in-collapsed-summary"]'),
        'Expected mobile FixtureRunInStrip to remain mounted',
      );
      mobileView.unmount();
    } finally {
      harness.cleanup();
    }
  });

  test('R981: emits match_log_drawer_toggled across desktop drawers and mobile disclosures, splits_panel comp cards, xg_chart scope, and MatchXgMomentumChart controls', async () => {
    const harness = createComponentTestHarness({ width: 1280, height: 900 });
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_match_log_r981' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const hydrated = makeComponentHydratedSave();
      const baseMatch = hydrated.updatedMatches[0]!;
      const matches: MatchLogEntry[] = [
        {
          ...baseMatch,
          id: 'r981-m1',
          eventNumber: 1,
          date: '10/08/2026',
          competition: 'Belgian First Division B',
          opponent: 'KVK Tienen',
          venue: 'H',
          result: 'W',
          score: '2 - 0',
          xGFor: 2.1,
          xGAgainst: 0.7,
        },
        {
          ...baseMatch,
          id: 'r981-m2',
          eventNumber: 2,
          date: '17/08/2026',
          competition: 'Belgian Cup',
          opponent: 'RWDM',
          venue: 'A',
          result: 'D',
          score: '1 - 1',
          xGFor: 1.3,
          xGAgainst: 1.1,
        },
        {
          ...baseMatch,
          id: 'r981-m3',
          eventNumber: 3,
          date: '24/08/2026',
          competition: 'Friendly',
          opponent: 'Club Brugge',
          venue: 'H',
          result: 'L',
          score: '0 - 2',
          xGFor: 0.6,
          xGAgainst: 1.9,
        },
      ];
      const upcomingFixtures = [
        {
          dateIso: '2026-09-01',
          dateDmy: '01/09/2026',
          opponent: 'Deinze',
          venue: 'H' as const,
          competition: 'Belgian First Division B',
        },
      ];

      // Preload lazy chart chunks so React Suspense resolves cleanly inside act()
      await Promise.all([
        import('./charts/MatchXgMomentumChart'),
        import('./charts/WageValueAndPulseCharts'),
        import('./charts/RollingXgTrendChart'),
      ]);

      // 1. Desktop utility drawers emit match_log_drawer_toggled once per toggle
      const desktopView = render(
        <CurrencyProvider currencySymbol="€">
          <MatchLogArchive
            matches={matches}
            upcomingFixtures={upcomingFixtures}
            clubName="KSC Lokeren-Temse"
            saveDate="25/08/2026"
            importCoverage="full_save"
          />
        </CurrencyProvider>,
      );
      await act(async () => {
        await harness.flushMicrotasks(10);
      });

      fireEvent.click(screen.getByRole('button', { name: /Run-In/i }));
      fireEvent.click(screen.getByRole('button', { name: /Saved Tables/i }));
      fireEvent.click(screen.getByRole('button', { name: /Conquest Dex/i }));
      // Closing Conquest Dex via its own inner disclosure button must emit once (not double-count)
      const innerDexToggle = harness.document.querySelector(
        '#match-conquest-dex-desktop-panel [aria-expanded="true"]',
      ) as HTMLButtonElement | null;
      assert.ok(innerDexToggle, 'Expected inner Conquest Dex disclosure toggle');
      fireEvent.click(innerDexToggle);

      fireEvent.click(screen.getByRole('button', { name: /Analytics/i }));
      await act(async () => {
        await harness.flushMicrotasks(15);
      });

      const drawerEvents = captured.filter((e) => e.event === 'match_log_drawer_toggled');
      assert.equal(drawerEvents.length, 5);
      assert.deepEqual(
        drawerEvents.map((e) => [
          e.properties?.drawer,
          e.properties?.surface,
          e.properties?.expanded,
        ]),
        [
          ['run_in', 'desktop_bar', true],
          ['saved_tables', 'desktop_bar', true],
          ['conquest_dex', 'desktop_bar', true],
          ['conquest_dex', 'desktop_bar', false],
          ['analytics', 'desktop_bar', true],
        ],
      );

      // 2. Splits panel competition card emits match_log_filtered with surface: 'splits_panel'
      const cupCard = screen.getByRole('button', { name: /Cup\s+1\s+0W-1D-0L/i });
      fireEvent.click(cupCard);
      const splitsCompEvents = captured.filter(
        (e) =>
          e.event === 'match_log_filtered' &&
          e.properties?.control === 'competition' &&
          e.properties?.surface === 'splits_panel',
      );
      assert.equal(splitsCompEvents.length, 1);
      assert.equal(splitsCompEvents[0].properties?.competition, 'cup');

      desktopView.unmount();

      // 3. Mobile stacked disclosures emit match_log_drawer_toggled with surface: 'mobile_panel'
      captured.length = 0;
      harness.matchMedia.setMatches(() => true);
      const mobileView = render(
        <CurrencyProvider currencySymbol="€">
          <MatchLogArchive
            matches={matches}
            upcomingFixtures={upcomingFixtures}
            clubName="KSC Lokeren-Temse"
            saveDate="25/08/2026"
            importCoverage="full_save"
          />
        </CurrencyProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: /Expand Run-In/i }));
      fireEvent.click(screen.getByRole('button', { name: /Saved Record Tables/i }));
      fireEvent.click(screen.getByRole('button', { name: /Conquest Dex/i }));
      await act(async () => {
        await harness.flushMicrotasks(15);
      });

      const mobileDrawerEvents = captured.filter((e) => e.event === 'match_log_drawer_toggled');
      assert.equal(mobileDrawerEvents.length, 3);
      assert.deepEqual(
        mobileDrawerEvents.map((e) => [e.properties?.drawer, e.properties?.surface]),
        [
          ['run_in', 'mobile_panel'],
          ['saved_tables', 'mobile_panel'],
          ['conquest_dex', 'mobile_panel'],
        ],
      );
      mobileView.unmount();

      // 4. Standalone MatchXgMomentumChart emits match_xg_momentum_interacted across controls
      captured.length = 0;
      harness.matchMedia.setMatches(() => false);
      const { MatchXgMomentumChart } = await import('./charts/MatchXgMomentumChart');
      const chartView = render(<MatchXgMomentumChart matches={matches} saveDate="25/08/2026" />);

      // Point click
      const pointGroup = chartView.container.querySelector('svg g.cursor-pointer');
      assert.ok(pointGroup, 'Expected clickable xG chart point');
      fireEvent.click(pointGroup);

      // Stepper
      fireEvent.click(screen.getByRole('button', { name: /Next match/i }));

      // Uncontrolled scope switch
      fireEvent.click(screen.getByRole('button', { name: /^All \(3\)$/i }));

      // View mode toggle to Match List
      fireEvent.click(screen.getByRole('tab', { name: /Match List/i }));

      const xgEvents = captured.filter((e) => e.event === 'match_xg_momentum_interacted');
      assert.deepEqual(
        xgEvents.map((e) => e.properties?.control),
        ['point_selected', 'stepper', 'scope', 'view_mode'],
      );

      // Zero PII in any emitted event
      for (const entry of captured) {
        const json = JSON.stringify(entry.properties ?? {});
        assert.equal(json.includes('Tienen'), false);
        assert.equal(json.includes('RWDM'), false);
        assert.equal(json.includes('Brugge'), false);
      }

      chartView.unmount();
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
