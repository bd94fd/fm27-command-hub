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
  type ComponentTestHarness,
} from '../test/domTestHarness';
import type { LastMatchTacticBlueprint } from '../types/fmSave';
import { LastMatchTacticBlueprintCard } from './LastMatchTacticBlueprintCard';

function makeBlueprintWithCandidates(): LastMatchTacticBlueprint {
  return {
    source: 'active_save_tactic',
    matchDate: '15/09/2026',
    opponent: 'Liverpool',
    competition: 'Premier League',
    venue: 'H',
    score: '2-1',
    result: 'W',
    xGFor: 2.05,
    xGAgainst: 0.85,
    possession: 59,
    tacticName: '4-3-3 High Press',
    styleName: 'Gegenpress',
    mentality: 'Positive',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-4-2',
    teamInstructions: {
      inPossession: ['Shorter Passing'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['High Press'],
    },
    starters: [
      {
        slotIndex: 0,
        position: 'ST',
        outOfPossessionPosition: 'ST',
        playerUid: 101,
        playerName: 'Viktor Gyokeres',
        inPossessionRole: 'Centre Forward',
        outOfPossessionRole: 'Centre Forward',
        ipRoleSource: 'confirmed',
        oopRoleSource: 'confirmed',
        ipRoleCandidates: [
          { name: 'Centre Forward', fitPct: 92, score: 17.4 },
          { name: 'Poacher', fitPct: 88, score: 16.8 },
        ],
        oopRoleCandidates: [
          { name: 'Centre Forward', fitPct: 90, score: 17.0 },
          { name: 'Channel Forward', fitPct: 85, score: 16.2 },
        ],
        inPossessionInstructions: [],
        outOfPossessionInstructions: [],
        lastMatchRating: 7.8,
        lastMatchMinutes: 90,
      },
    ],
    substitutes: [],
    hasDecodedInstructions: true,
    tacticalEffectivenessScore: 84,
    tacticalEffectivenessNotes: [],
  };
}

describe('LastMatchTacticBlueprintCard mobile touch target ergonomics (R533)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('R533: enforces 44px mobile touch target heights on header buttons, IP/OOP role candidates, and selects', () => {
    render(
      <LastMatchTacticBlueprintCard
        defaultBlueprint={makeBlueprintWithCandidates()}
        players={[]}
        onAskAnalyst={() => {}}
      />,
    );

    // Header buttons: Reset and Audit Tactic in Analyst
    const resetBtn = screen.getByRole('button', { name: /Reset \(1\)/i });
    const auditBtn = screen.getByRole('button', { name: /Audit Tactic in Analyst/i });
    for (const btn of [resetBtn, auditBtn]) {
      assert.ok(
        btn.className.includes('min-h-[44px]'),
        `Expected min-h-[44px] on ${btn.textContent}`,
      );
      assert.ok(
        btn.className.includes('desktop-shell:min-h-[36px]'),
        `Expected desktop-shell:min-h-[36px] on ${btn.textContent}`,
      );
    }

    // Expand the starter slot detail to inspect IP/OOP role candidates and selects
    const starterBtn = screen.getByRole('button', { name: /Viktor Gyokeres/i });
    fireEvent.click(starterBtn);

    const ipSelect = screen.getByLabelText(
      'Select In-Possession role for Viktor Gyokeres',
    ) as HTMLSelectElement;
    const oopSelect = screen.getByLabelText(
      'Select Out-of-Possession role for Viktor Gyokeres',
    ) as HTMLSelectElement;

    for (const select of [ipSelect, oopSelect]) {
      assert.ok(select.className.includes('min-h-[44px]'));
      assert.ok(select.className.includes('desktop-shell:min-h-0'));
    }

    const poacherBtn = screen.getByRole('button', { name: /Poacher/i });
    const channelBtn = screen.getByRole('button', { name: /Channel Forward/i });
    for (const candBtn of [poacherBtn, channelBtn]) {
      assert.ok(candBtn.className.includes('inline-flex'));
      assert.ok(candBtn.className.includes('items-center'));
      assert.ok(candBtn.className.includes('min-h-[44px]'));
      assert.ok(candBtn.className.includes('desktop-shell:min-h-0'));
    }
  });

  test('R592: exercises audit callback, role candidate selection, and role select change handlers', () => {
    const prompts: string[] = [];
    render(
      <LastMatchTacticBlueprintCard
        defaultBlueprint={makeBlueprintWithCandidates()}
        players={[]}
        onAskAnalyst={(prompt) => prompts.push(prompt)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Audit Tactic in Analyst/i }));
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /4-3-3 High Press/);

    fireEvent.click(screen.getByRole('button', { name: /Viktor Gyokeres/i }));
    fireEvent.click(screen.getByRole('button', { name: /Poacher/i }));
    fireEvent.click(screen.getByRole('button', { name: /Channel Forward/i }));

    const ipSelect = screen.getByLabelText(
      'Select In-Possession role for Viktor Gyokeres',
    ) as HTMLSelectElement;
    const oopSelect = screen.getByLabelText(
      'Select Out-of-Possession role for Viktor Gyokeres',
    ) as HTMLSelectElement;
    fireEvent.change(ipSelect, { target: { value: 'Poacher' } });
    fireEvent.change(oopSelect, { target: { value: 'Channel Forward' } });
  });
});
