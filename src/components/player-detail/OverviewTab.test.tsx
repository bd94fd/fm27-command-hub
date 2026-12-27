/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import type { PlayerRecord } from '../../types/fm27';
import { analyzePlayerCard } from '../../utils/playerCardAnalysis';
import { OverviewTab } from './OverviewTab';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    number: 10,
    name: 'Sam Peeters',
    age: 24,
    position: 'AM (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 8000,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.3,
    apps: '20',
    minutes: 1700,
    goals: 8,
    assists: 7,
    xG: 6.5,
    xGPer90: 0.35,
    xA: 6.0,
    xAPer90: 0.32,
    drbPer90: 2.0,
    prPassesPer90: 4.0,
    hdrPct: 45,
    intPer90: 0.6,
    tckPct: 55,
    attributes: {
      passing: 16,
      vision: 15,
      technique: 15,
      decisions: 14,
      pace: 14,
      stamina: 13,
    },
    last5Ratings: [],
    ipRole: 'Advanced Playmaker',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

describe('R877 OverviewTab Club DNA Fit badge tones', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('maps Club DNA Fit badge tone semantically across positive, info, warning, critical, and neutral scores', () => {
    const player = makePlayer();
    const baseAnalysis = analyzePlayerCard(player, [player]);

    const cases: Array<{ score: number | null; expectedText: string; expectedHue: RegExp }> = [
      { score: 85, expectedText: '85/100', expectedHue: /\btext-emerald-/ },
      { score: 72, expectedText: '72/100', expectedHue: /\btext-sky-/ },
      { score: 58, expectedText: '58/100', expectedHue: /\btext-amber-/ },
      { score: 41, expectedText: '41/100', expectedHue: /\btext-rose-/ },
      { score: null, expectedText: 'Unrated', expectedHue: /\btext-slate-/ },
    ];

    const { rerender } = render(
      <OverviewTab
        player={player}
        analysis={{
          ...baseAnalysis,
          clubDna: { ...baseAnalysis.clubDna, overallDnaScore: cases[0].score },
        }}
        cardIntel={null}
        shortlistUpgrades={[]}
        onClose={() => {}}
      />,
    );

    for (const c of cases) {
      rerender(
        <OverviewTab
          player={player}
          analysis={{
            ...baseAnalysis,
            clubDna: { ...baseAnalysis.clubDna, overallDnaScore: c.score },
          }}
          cardIntel={null}
          shortlistUpgrades={[]}
          onClose={() => {}}
        />,
      );
      const badge = screen.getByText(c.expectedText);
      assert.match(badge.className, c.expectedHue);
    }
  });
});
