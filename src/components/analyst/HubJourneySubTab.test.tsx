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
  screen,
  waitFor,
  within,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { CurrencyProvider } from '../../context/CurrencyContext';
import type { MatchLogEntry, PlayerRecord } from '../../types/fm27';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';
import { LazyBoundary } from '../LazyBoundary';
import { HubJourneySubTab, HubLeagueSubTab } from './HubJourneySubTab';

const SAMPLE_PLAYER: PlayerRecord = {
  id: 'p-1',
  name: 'Martin Odegaard',
  number: 8,
  position: 'M/AM (C)',
  apps: '20',
  minutes: 1750,
  rating: 7.45,
  goals: 7,
  xG: 5.8,
  xGPer90: 0.3,
  assists: 9,
  xA: 7.2,
  xAPer90: 0.37,
  drbPer90: 1.9,
  prPassesPer90: 7.1,
  hdrPct: 48,
  intPer90: 1.1,
  tckPct: 68,
  personality: 'Model Professional',
  age: 27,
  ability: 4.5,
  potential: 4.5,
  expires: '2029',
  nation: 'NOR',
  wagePw: 240_000,
  status: 'Starter',
  squadUnit: 'First Team',
  ipRole: 'Advanced Playmaker',
  oopRole: 'Central Midfielder',
  notes: '',
  attributes: {},
};

const SAMPLE_MATCH: MatchLogEntry = {
  id: 'm-1',
  eventNumber: 1,
  date: '14/03/2027',
  opponent: 'Chelsea',
  venue: 'H',
  competition: 'Premier League',
  score: '2-0',
  result: 'W',
  xGFor: 2.3,
  xGAgainst: 0.7,
  possession: 58,
  shotsFor: '15 (6)',
  shotsAgainst: '7 (2)',
  cccFor: 3,
  cccAgainst: 1,
  passCompletion: 86,
  goalTimeline: '',
  potm: 'Martin Odegaard',
  defensiveWatchpoints: '',
  tacticalAudit: '',
};

const LAZY_SUBVIEWS = [
  {
    key: 'SeasonRecapAwardsCard',
    scopeLabel: 'Season Recap',
  },
  {
    key: 'SaveChroniclePanel',
    scopeLabel: 'Save Chronicle',
  },
  {
    key: 'SaveSnapshotDiffPanel',
    scopeLabel: 'Save Diff',
  },
];

describe('HubJourneySubTab Demo Mode Turning Points wiring', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('passes effectiveIsDemoMode and onRequestImport through SeasonRecapAwardsCard into SeasonTurningPointsPanel', async () => {
    let importRequests = 0;

    render(
      <CurrencyProvider currencySymbol="£">
        <HubJourneySubTab
          clubName="Arsenal FC"
          decodedSavePayload={null}
          hydratedFmSave={null}
          liveGovernance={null}
          players={[SAMPLE_PLAYER]}
          matches={[SAMPLE_MATCH]}
          hasLoadedSave={false}
          effectiveIsDemoMode
          snapshotResetNonce={0}
          snapshotHistoryRevision={0}
          onAskAnalyst={() => {}}
          onRequestImport={() => {
            importRequests += 1;
          }}
        />
      </CurrencyProvider>,
    );

    const turningPointsTab = await screen.findByRole('tab', { name: 'Turning Points' });
    fireEvent.click(turningPointsTab);

    const notice = await screen.findByTestId('season-recap-turning-points-notice');
    assert.ok(notice.className.includes('border-sky-500/35'));
    assert.match(notice.textContent ?? '', /real \.fm save/i);
    assert.equal(screen.queryByTestId('season-recap-turning-points-empty'), null);

    fireEvent.click(within(notice).getByRole('button', { name: /Import \.fm Save/i }));
    assert.equal(importRequests, 1);
  });
});

describe('HubJourneySubTab lazy sub-view fault recovery tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    resetLazyModuleFaults();
    harness.cleanup();
  });

  for (const subview of LAZY_SUBVIEWS) {
    test(`R888: ${subview.key} chunk rejection triggers ${subview.scopeLabel} LazyBoundary and recovers on Reload View`, async () => {
      const origError = console.error;
      console.error = () => {};
      try {
        const clearFault = injectLazyModuleFault({
          kind: 'component',
          key: subview.key,
          error: new Error(`Simulated ${subview.key} chunk failure`),
          times: Number.POSITIVE_INFINITY,
        });

        render(
          <CurrencyProvider currencySymbol="£">
            <HubJourneySubTab
              clubName="Arsenal FC"
              decodedSavePayload={null}
              hydratedFmSave={null}
              liveGovernance={null}
              players={[SAMPLE_PLAYER]}
              matches={[SAMPLE_MATCH]}
              hasLoadedSave
              effectiveIsDemoMode={false}
              snapshotResetNonce={0}
              snapshotHistoryRevision={0}
              onAskAnalyst={() => {}}
              onRequestImport={() => {}}
            />
          </CurrencyProvider>,
        );

        const fallbackPattern = new RegExp(
          `${subview.scopeLabel} encountered an unexpected data issue`,
          'i',
        );
        await waitFor(() => {
          assert.ok(screen.getByText(fallbackPattern));
        });

        clearFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(() => {
          assert.equal(screen.queryByText(fallbackPattern), null);
          assert.equal(screen.queryByRole('button', { name: 'Reload View' }), null);
        });
      } finally {
        console.error = origError;
        resetLazyModuleFaults();
      }
    });
  }

  test('R959: HubJourneySubTab:LeagueReportPanel chunk rejection triggers League Report LazyBoundary and recovers on Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'HubJourneySubTab:LeagueReportPanel',
        error: new Error('Simulated HubJourneySubTab:LeagueReportPanel chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      render(
        <CurrencyProvider currencySymbol="£">
          <LazyBoundary scopeLabel="League Report" fallback={<div>Loading…</div>}>
            <HubLeagueSubTab
              clubName="Arsenal FC"
              decodedSavePayload={null}
              hydratedFmSave={null}
              players={[SAMPLE_PLAYER]}
              customSlots={[]}
              snapshotResetNonce={0}
              leagueRelegatedClubsCount={0}
              onAskAnalyst={() => {}}
              onRequestImport={() => {}}
            />
          </LazyBoundary>
        </CurrencyProvider>,
      );

      const fallbackPattern = /League Report encountered an unexpected data issue/i;
      await waitFor(() => {
        assert.ok(screen.getByText(fallbackPattern));
      });

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(() => {
        assert.equal(screen.queryByText(fallbackPattern), null);
        assert.equal(screen.queryByRole('button', { name: 'Reload View' }), null);
      });
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });
});
