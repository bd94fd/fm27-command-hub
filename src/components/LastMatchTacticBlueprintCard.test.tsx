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

  test('R645: normalizes matchDate to YYYY-MM-DD, omits empty/-- prefix, renders 2-decimal starter and bench ratings with tabular-nums', () => {
    const bp = makeBlueprintWithCandidates();
    bp.substitutes = [
      {
        slot: 1,
        position: 'AM',
        playerUid: 202,
        playerName: 'Leandro Trossard',
        lastMatchRating: 6.9,
        lastMatchMinutes: 25,
      },
    ];

    const { rerender } = render(
      <LastMatchTacticBlueprintCard defaultBlueprint={bp} players={[]} onAskAnalyst={() => {}} />,
    );

    // Date normalized from 15/09/2026 -> 2026-09-15
    assert.ok(screen.getByText(/2026-09-15 vs Liverpool/));
    assert.equal(screen.queryByText(/15\/09\/2026/), null);

    // Starter card rating renders to 2 decimals with tabular-nums
    const starterRating = screen.getByText('7.80');
    assert.ok(starterRating.className.includes('tabular-nums'));

    // Bench rating renders to 2 decimals with tabular-nums
    const benchRating = screen.getByText('6.90');
    assert.ok(benchRating.className.includes('tabular-nums'));

    // Expand starter detail and verify detail rating has tabular-nums and 2 decimals
    fireEvent.click(screen.getByRole('button', { name: /Viktor Gyokeres/i }));
    const detailRating = screen.getByText(/Last Match: 7\.80 rt/);
    assert.ok(detailRating.className.includes('tabular-nums'));

    // Empty / '--' matchDate omits prefix so header never renders '-- vs'
    rerender(
      <LastMatchTacticBlueprintCard
        defaultBlueprint={{ ...bp, matchDate: '--' }}
        players={[]}
        onAskAnalyst={() => {}}
      />,
    );
    const bodyText = harness.document.body.textContent ?? '';
    assert.ok(bodyText.includes('vs Liverpool'));
    assert.ok(!bodyText.includes('-- vs'));
  });

  test('R723: handles null blueprint, role source badges, effectiveness tones, IP/OOP phase toggle, role confirm, and Audit Tactic', () => {
    const prompts: string[] = [];
    const bp = makeBlueprintWithCandidates();
    bp.tacticalEffectivenessScore = 48;
    bp.starters = [
      { ...bp.starters[0]!, ipRoleSource: 'dictionary_decoded', oopRoleSource: 'save_decoded' },
      {
        ...bp.starters[0]!,
        slotIndex: 1,
        position: 'MC',
        outOfPossessionPosition: 'MC',
        playerUid: 102,
        playerName: 'Declan Rice',
        ipRoleSource: 'fingerprint_matched',
        oopRoleSource: 'inferred',
        oopRoleConfidence: 82,
        lastMatchRating: undefined,
      },
    ];

    const view = render(
      <LastMatchTacticBlueprintCard
        defaultBlueprint={null}
        players={[]}
        onAskAnalyst={(p) => prompts.push(p)}
      />,
    );
    assert.equal(view.container.textContent, '');

    view.rerender(
      <LastMatchTacticBlueprintCard
        defaultBlueprint={bp}
        players={[]}
        onAskAnalyst={(p) => prompts.push(p)}
      />,
    );
    assert.ok(screen.getByText(/48\/100 Effectiveness/));

    // Toggle to Out of Possession phase and back
    const oopBtn = screen.getByRole('button', { name: /OOP Roles/i });
    fireEvent.click(oopBtn);
    const ipBtn = screen.getByRole('button', { name: /IP Roles/i });
    fireEvent.click(ipBtn);

    // Click Audit Tactic in Analyst
    fireEvent.click(screen.getByRole('button', { name: /Audit Tactic in Analyst/i }));
    assert.equal(prompts.length, 1);
    assert.match(prompts[0]!, /4-3-3 High Press/);

    // Expand starter and confirm an IP and OOP candidate role
    fireEvent.click(screen.getByRole('button', { name: /Viktor Gyokeres/i }));
    fireEvent.click(screen.getByRole('button', { name: /Poacher/i }));
    fireEvent.change(screen.getByLabelText('Select Out-of-Possession role for Viktor Gyokeres'), {
      target: { value: 'Channel Forward' },
    });

    // Medium effectiveness tone (amber)
    view.rerender(
      <LastMatchTacticBlueprintCard
        defaultBlueprint={{ ...bp, tacticalEffectivenessScore: 62 }}
        players={[]}
      />,
    );
    assert.ok(screen.getByText(/62\/100 Effectiveness/));
  });

  test('R759: gates technical jargon behind developerDiagnosticsEnabled, makes matched substitutes clickable, and expands >9 substitutes via DisclosureButton', () => {
    const bp = makeBlueprintWithCandidates();
    bp.starters = [
      {
        ...bp.starters[0]!,
        ipRoleSource: 'dictionary_decoded',
        inPossessionInstructions: ['Move Into Channels', 'Roam From Position'],
        ipBinaryFingerprint: 'abcdef12',
      },
    ];
    bp.substitutes = Array.from({ length: 11 }, (_, idx) => ({
      slot: idx + 1,
      position: 'MC',
      playerUid: 300 + idx,
      playerName: `Bench Player ${idx + 1}`,
      lastMatchRating: 6.75,
      lastMatchMinutes: 15,
    }));

    const selectedPlayers: string[] = [];
    const matchedSquad = [
      {
        id: 'bench-1',
        uid: 300,
        name: 'Bench Player 1',
        number: 14,
        position: 'MC',
        age: 22,
        ability: 3.0,
        potential: 4.0,
        wagePw: 10_000,
        expires: '2028-06-30',
        nation: 'England',
        personality: 'Balanced',
        status: 'Rotation' as const,
        squadUnit: 'First Team' as const,
        rating: 6.8,
        apps: '5',
        minutes: 200,
        goals: 0,
        assists: 1,
        xG: 0.2,
        xGPer90: 0.1,
        xA: 0.3,
        xAPer90: 0.1,
        drbPer90: 0.5,
        prPassesPer90: 3.0,
        hdrPct: 50,
        intPer90: 1.0,
        tckPct: 70,
        attributes: {},
        ipRole: 'Central Midfielder',
        oopRole: 'Central Midfielder',
        notes: '',
      },
    ];

    // 1. Default (developerDiagnosticsEnabled=false): plain language, no Binary Decoded / decoded PIs / FP
    const { rerender } = render(
      <LastMatchTacticBlueprintCard
        defaultBlueprint={bp}
        players={matchedSquad}
        developerDiagnosticsEnabled={false}
        onSelectPlayer={(p) => selectedPlayers.push(p.id)}
      />,
    );

    assert.ok(screen.getByText(/2 custom instructions/));
    assert.equal(screen.queryByText(/decoded PIs/), null);
    fireEvent.click(screen.getByRole('button', { name: /Viktor Gyokeres/i }));
    assert.ok(screen.getByText('From Save'));
    assert.equal(screen.queryByText('Binary Decoded'), null);
    assert.equal(screen.queryByText(/FP abcdef12/), null);

    // 2. Matched substitute renders as interactive button invoking onSelectPlayer
    const subBtn = screen.getByRole('button', { name: /Bench Player 1/i });
    fireEvent.click(subBtn);
    assert.deepEqual(selectedPlayers, ['bench-1']);

    // 3. >9 substitutes truncated initially, DisclosureButton reveals all 11
    assert.ok(screen.getByText('Bench Player 9'));
    assert.equal(screen.queryByText('Bench Player 10'), null);
    fireEvent.click(screen.getByRole('button', { name: /Show all substitutes \(11\)/i }));
    assert.ok(screen.getByText('Bench Player 11'));
    fireEvent.click(screen.getByRole('button', { name: /Show fewer substitutes/i }));
    assert.equal(screen.queryByText('Bench Player 11'), null);

    // 4. developerDiagnosticsEnabled=true restores Binary Decoded, decoded PIs, and FP hash
    rerender(
      <LastMatchTacticBlueprintCard
        defaultBlueprint={bp}
        players={matchedSquad}
        developerDiagnosticsEnabled={true}
        onSelectPlayer={(p) => selectedPlayers.push(p.id)}
      />,
    );

    assert.ok(screen.getByText('Binary Decoded'));
    assert.ok(screen.getByText(/2 decoded PIs/));
    assert.ok(screen.getByText(/FP abcdef12/));
  });
});
