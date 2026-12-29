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
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { CurrencyProvider } from '../context/CurrencyContext';
import type { PlayerRecord } from '../types/fm27';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { SquadAnalyticsTable } from './SquadAnalyticsTable';

function makeSquadPlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string; position: string },
): PlayerRecord {
  return {
    number: 1,
    apps: '18',
    minutes: 1520,
    rating: 7.25,
    goals: 4,
    xG: 3.4,
    xGPer90: 0.2,
    assists: 5,
    xA: 4.1,
    xAPer90: 0.24,
    drbPer90: 1.6,
    prPassesPer90: 5.2,
    hdrPct: 62,
    intPer90: 1.4,
    tckPct: 74,
    personality: 'Resolute',
    age: 23,
    ability: 3.5,
    potential: 4.5,
    expires: '2029',
    nation: 'ENG',
    wagePw: 25_000,
    status: 'Starter',
    squadUnit: 'First Team',
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 15,
      passing: 15,
      vision: 14,
      tackling: 13,
      finishing: 13,
      decisions: 14,
    },
    ...overrides,
  };
}

const SAMPLE_SQUAD: PlayerRecord[] = [
  makeSquadPlayer({ id: 'p-1', name: 'Declan Rice', position: 'DM, M (C)', number: 41 }),
  makeSquadPlayer({
    id: 'p-2',
    name: 'Bukayo Saka',
    position: 'AM (R)',
    number: 7,
    goals: 11,
    assists: 9,
  }),
  makeSquadPlayer({
    id: 'p-3',
    name: 'William Saliba',
    position: 'D (C)',
    number: 2,
    goals: 2,
    assists: 1,
  }),
];

const LAZY_SUBVIEWS = [
  {
    key: 'SquadAnalyticsView',
    view: 'analytics' as const,
    scopeLabel: 'Squad Analytics',
  },
  {
    key: 'SquadCompareView',
    view: 'compare' as const,
    scopeLabel: 'Player Comparison',
  },
  {
    key: 'SquadTrainingView',
    view: 'training' as const,
    scopeLabel: 'Squad Training',
  },
  {
    key: 'SquadProgressionView',
    view: 'progression' as const,
    scopeLabel: 'Squad Progression',
  },
  {
    key: 'SquadMedicalFitnessView',
    view: 'medical' as const,
    scopeLabel: 'Squad Medical & Fitness',
  },
];

describe('SquadAnalyticsTable lazy sub-view fault recovery tests', () => {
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
            <CompareTrayProvider>
              <SquadAnalyticsTable
                players={SAMPLE_SQUAD}
                clubName="Arsenal FC"
                saveDate="14/03/2027"
                externalViewRequest={{ view: subview.view, requestId: 1 }}
              />
            </CompareTrayProvider>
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
});
