/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Roadmap R527 unit/DOM accessibility tests (WCAG 2.2 SC 1.4.1 Use of Color):
 * - AttributesTab: Key/Pref StatusBadge labels, sr-only role meaning without
 *   duplication, matching legend badges, and unclipped GK/narrow rows.
 * - LastMatchTacticBlueprintCard: Confirmed StatusBadge with CheckCircle2 icon
 *   and sr-only IP/OOP context replacing the bare emerald dot.
 * - MatchXgMomentumChart: distinct SVG shapes (circle/square/triangle) + W/D/L
 *   text glyphs, geometric-only fallback on dense match counts, SVG <title> per
 *   match group, and matching legend markers.
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  getAccessibleName,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer } from '../test/componentFixtures';
import type { MatchLogEntry } from '../types/fm27';
import type { LastMatchTacticBlueprint } from '../types/fmSave';
import { AttributesTab } from './player-detail/AttributesTab';
import { LastMatchTacticBlueprintCard } from './LastMatchTacticBlueprintCard';
import { MatchXgMomentumChart } from './charts/MatchXgMomentumChart';

function makeMatch(idx: number, result: 'W' | 'D' | 'L', opponent: string): MatchLogEntry {
  const day = String(((idx - 1) % 28) + 1).padStart(2, '0');
  const month = String(Math.floor((idx - 1) / 28) + 8).padStart(2, '0');
  const score = result === 'W' ? '2-0' : result === 'D' ? '1-1' : '0-2';
  return {
    id: `r527-m-${idx}`,
    eventNumber: idx,
    date: `${day}/${month}/2026`,
    opponent,
    venue: idx % 2 === 0 ? 'A' : 'H',
    competition: 'Premier League',
    score,
    result,
    xGFor: result === 'W' ? 2.1 : result === 'D' ? 1.2 : 0.6,
    xGAgainst: result === 'W' ? 0.5 : result === 'D' ? 1.1 : 2.3,
    possession: 56,
    shotsFor: '14 (6)',
    shotsAgainst: '8 (3)',
    cccFor: 2,
    cccAgainst: 1,
    passCompletion: 85,
    goalTimeline: '',
    potm: 'Bukayo Saka',
    defensiveWatchpoints: '',
    tacticalAudit: '',
  };
}

function makeBlueprint(): LastMatchTacticBlueprint {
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
        inPossessionRole: 'Advanced Forward',
        outOfPossessionRole: 'Pressing Forward',
        ipRoleSource: 'confirmed',
        oopRoleSource: 'confirmed',
        inPossessionInstructions: [],
        outOfPossessionInstructions: [],
        lastMatchRating: 7.8,
        lastMatchMinutes: 90,
      },
      {
        slotIndex: 1,
        position: 'MC',
        outOfPossessionPosition: 'MC',
        playerUid: 102,
        playerName: 'Declan Rice',
        inPossessionRole: 'Box-to-Box Midfielder',
        outOfPossessionRole: 'Central Midfielder',
        ipRoleSource: 'inferred',
        oopRoleSource: 'inferred',
        inPossessionInstructions: [],
        outOfPossessionInstructions: [],
        lastMatchRating: 7.2,
        lastMatchMinutes: 90,
      },
    ],
    substitutes: [],
    hasDecodedInstructions: true,
    tacticalEffectivenessScore: 84,
    tacticalEffectivenessNotes: [],
  };
}

describe('R527: Accessible non-color status indicators (WCAG 2.2 SC 1.4.1)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('AttributesTab renders compact Key and Pref StatusBadges with sr-only labels, matching legend, and unclipped GK rows', () => {
    const gk = makeComponentPlayer({
      id: 'gk-1',
      name: 'David Raya',
      position: 'GK',
    });

    const { container } = render(
      <AttributesTab
        player={gk}
        scoutBadges={[]}
        traits={[]}
        formTrend={null}
        isGoalkeeper
        gkAttrs={[
          { label: 'Reflexes', value: 17 },
          { label: 'Command of Area', value: 15 },
          { label: 'Eccentricity', value: 11 },
        ]}
        technicalAttrs={[
          { label: 'Passing', value: 16 },
          { label: 'First Touch', value: 14 },
        ]}
        mentalAttrs={[{ label: 'Vision', value: 15 }]}
        physicalAttrs={[{ label: 'Agility', value: 16 }]}
        highlightedKeys={{
          keySet: new Set(['reflexes', 'passing']),
          prefSet: new Set(['vision', 'commandofarea']),
        }}
        scopedIpRoles={[]}
        scopedOopRoles={[]}
        effectiveIpRole="Ball-Playing Goalkeeper"
        effectiveOopRole="Goalkeeper"
        naturalDefaults={{ ipRole: 'Ball-Playing Goalkeeper', oopRole: 'Goalkeeper' }}
        mobileAttrGroup="all"
        onMobileAttrGroupChange={() => {}}
        onSelectIpRole={() => {}}
        onSelectOopRole={() => {}}
      />,
    );

    // No bare 6px/8px circular status dots remain
    assert.equal(container.querySelectorAll('.w-1\\.5.h-1\\.5.rounded-full').length, 0);
    assert.equal(container.querySelectorAll('.w-2.h-2.rounded-full').length, 0);

    // Key role badges (Reflexes + Passing in GK technical grid)
    const keyBadges = Array.from(container.querySelectorAll('[title="Key role attribute"]'));
    assert.equal(keyBadges.length, 2);
    for (const badge of keyBadges) {
      assert.match(badge.className, /bg-emerald-500\/15/);
      assert.equal(getAccessibleName(badge), 'Key role attribute');
      // Accessible name does not duplicate "Key"
      assert.equal(getAccessibleName(badge).match(/Key/g)?.length, 1);
    }

    // Preferable role badges (Command of Area + Vision)
    const prefBadges = Array.from(
      container.querySelectorAll('[title="Preferable role attribute"]'),
    );
    assert.equal(prefBadges.length, 2);
    for (const badge of prefBadges) {
      assert.match(badge.className, /bg-sky-500\/15/);
      const visiblePref = badge.querySelector('[aria-hidden="true"]');
      assert.equal(visiblePref?.textContent?.trim(), 'Pref');
      // Accessible name reads full meaning without duplicating "Pref"
      assert.equal(getAccessibleName(badge), 'Preferable role attribute');
      assert.equal(getAccessibleName(badge).match(/Pref/g)?.length, 1);
    }

    // Legend shows matching Key and Pref StatusBadges next to descriptions
    const legendText = container.textContent ?? '';
    assert.match(legendText, /Key\s*Key role attribute/);
    assert.match(legendText, /Pref\s*Preferable role attribute/);

    // Narrow / goalkeeper rows keep min-w-0 + shrink-0 value so ratings are not clipped
    const passingLabel = Array.from(container.querySelectorAll('span')).find(
      (el) => el.textContent?.trim() === 'Passing',
    );
    assert.ok(passingLabel);
    assert.match(passingLabel.className, /\btruncate\b/);
    const passingRow = passingLabel.parentElement?.parentElement;
    assert.ok(passingRow);
    assert.match(passingRow.className, /\bmin-w-0\b/);
    const valueSpan = passingRow.lastElementChild;
    assert.ok(valueSpan);
    assert.match(valueSpan.className, /\bshrink-0\b/);
    assert.equal(valueSpan.textContent?.trim(), '16');
  });

  test('LastMatchTacticBlueprintCard renders Confirmed StatusBadge with CheckCircle2 icon and sr-only context only for confirmed slots', () => {
    const blueprint = makeBlueprint();
    const { container } = render(
      <LastMatchTacticBlueprintCard defaultBlueprint={blueprint} players={[]} />,
    );

    // No bare emerald dot remains
    assert.equal(container.querySelectorAll('.h-1\\.5.w-1\\.5.rounded-full').length, 0);

    const confirmedBadges = Array.from(
      container.querySelectorAll('[title="Confirmed IP/OOP role"]'),
    );
    assert.equal(confirmedBadges.length, 1, 'Only the confirmed slot should render the badge');

    const badge = confirmedBadges[0];
    assert.match(badge.className, /bg-emerald-500\/15/);
    assert.ok(
      badge.querySelector('span[aria-hidden="true"] svg'),
      'Expected decorative CheckCircle2 SVG icon inside aria-hidden wrapper',
    );
    assert.equal(getAccessibleName(badge), 'Confirmed IP/OOP tactical role');
    assert.equal(getAccessibleName(badge).match(/Confirmed/g)?.length, 1);
  });

  test('MatchXgMomentumChart renders distinct W/D/L shapes, text glyphs, SVG titles, and matching legend', () => {
    // Match log is newest-first; chart reverses to chronological order (W, D, L)
    const matches: MatchLogEntry[] = [
      makeMatch(3, 'L', 'Man City'),
      makeMatch(2, 'D', 'Tottenham'),
      makeMatch(1, 'W', 'Chelsea'),
    ];

    const { container } = render(
      <MatchXgMomentumChart matches={matches} controlledScope="all" hideRankedListToggle />,
    );

    const svg = container.querySelector('svg[role="img"]');
    assert.ok(svg, 'Expected chart SVG');

    const winMarker = svg.querySelector('[data-result-marker="W"]');
    const drawMarker = svg.querySelector('[data-result-marker="D"]');
    const lossMarker = svg.querySelector('[data-result-marker="L"]');

    assert.ok(winMarker && winMarker.tagName.toLowerCase() === 'circle');
    assert.equal(winMarker.getAttribute('data-result-shape'), 'circle');
    assert.ok(drawMarker && drawMarker.tagName.toLowerCase() === 'rect');
    assert.equal(drawMarker.getAttribute('data-result-shape'), 'square');
    assert.ok(lossMarker && lossMarker.tagName.toLowerCase() === 'polygon');
    assert.equal(lossMarker.getAttribute('data-result-shape'), 'triangle');

    // Text glyphs rendered when spacing is wide
    const glyphTexts = Array.from(svg.querySelectorAll('text[aria-hidden="true"]')).map((el) =>
      el.textContent?.trim(),
    );
    assert.deepEqual(glyphTexts, ['W', 'D', 'L']);

    // Each match group includes an accessible SVG <title>
    const titles = Array.from(svg.querySelectorAll('g > title')).map((el) => el.textContent ?? '');
    assert.equal(titles.length, 3);
    assert.match(titles[0], /Chelsea.*Win 2-0/);
    assert.match(titles[1], /Tottenham.*Draw 1-1/);
    assert.match(titles[2], /Man City.*Loss 0-2/);

    // Legend displays matching W/D/L shape markers
    const legendW = container.querySelector('[data-testid="legend-result-W"]');
    const legendD = container.querySelector('[data-testid="legend-result-D"]');
    const legendL = container.querySelector('[data-testid="legend-result-L"]');
    assert.ok(legendW?.querySelector('circle') && /Win/.test(legendW.textContent ?? ''));
    assert.ok(legendD?.querySelector('rect') && /Draw/.test(legendD.textContent ?? ''));
    assert.ok(legendL?.querySelector('polygon') && /Loss/.test(legendL.textContent ?? ''));
  });

  test('MatchXgMomentumChart falls back to distinct geometric shapes without crowded glyphs when match spacing is tight', () => {
    const results: Array<'W' | 'D' | 'L'> = ['W', 'D', 'L'];
    const denseMatches: MatchLogEntry[] = Array.from({ length: 30 }, (_, i) =>
      makeMatch(i + 1, results[i % 3], `Opponent ${i + 1}`),
    );

    const { container } = render(
      <MatchXgMomentumChart matches={denseMatches} controlledScope="all" hideRankedListToggle />,
    );

    const svg = container.querySelector('svg[role="img"]');
    assert.ok(svg, 'Expected chart SVG');

    // Distinct shapes still rendered for all 30 matches
    assert.equal(svg.querySelectorAll('circle[data-result-shape="circle"]').length, 10);
    assert.equal(svg.querySelectorAll('rect[data-result-shape="square"]').length, 10);
    assert.equal(svg.querySelectorAll('polygon[data-result-shape="triangle"]').length, 10);

    // No crowded W/D/L text glyphs when rawStep < 22
    assert.equal(svg.querySelectorAll('text[aria-hidden="true"]').length, 0);

    // Every match group still includes an SVG <title>
    assert.equal(svg.querySelectorAll('g > title').length, 30);
  });

  test('MatchXgMomentumChart covers empty scope summary, Previous/Next stepping, and paginated Match List mode', () => {
    const emptyView = render(
      <MatchXgMomentumChart
        matches={[makeMatch(1, 'W', 'Arsenal')]}
        controlledScope="all"
        controlledVenue="A"
        controlledFormation="4-2-3-1"
      />,
    );
    assert.match(
      emptyView.container.textContent ?? '',
      /Need at least 2 played matches with xG in this scope/,
    );
    assert.match(emptyView.container.textContent ?? '', /Away/);
    assert.match(emptyView.container.textContent ?? '', /4-2-3-1/);
    emptyView.unmount();

    const results: Array<'W' | 'D' | 'L'> = ['W', 'D', 'L'];
    const manyMatches: MatchLogEntry[] = Array.from({ length: 34 }, (_, i) => {
      const idx = 34 - i;
      const res = results[idx % 3];
      return {
        ...makeMatch(idx, res, `Club ${idx}`),
        xGFor: res === 'W' ? 2.4 : res === 'D' ? 1.5 : 0.4,
        xGAgainst: res === 'W' ? 0.5 : res === 'D' ? 1.3 : 2.1,
        score: res === 'W' ? '3-0' : res === 'D' ? '1-1' : '0-2',
      };
    });

    const { container, getByRole } = render(
      <MatchXgMomentumChart matches={manyMatches} controlledScope="all" />,
    );

    // Step Previous then Next in the inspector card and verify polite live region & boundary-safe aria-disabled
    const liveStatus = container.querySelector(
      '[role="status"][aria-live="polite"][aria-atomic="true"]',
    );
    assert.ok(
      liveStatus,
      'Expected polite atomic status live region on MatchXgMomentumChart summary',
    );
    const stepperGroup = getByRole('group', { name: 'Step through match xG momentum entries' });
    assert.equal(
      liveStatus.contains(stepperGroup),
      false,
      'ChartPointInspector controls must remain outside the polite status live region',
    );

    const prevBtn = getByRole('button', { name: 'Previous match' });
    const nextBtn = getByRole('button', { name: 'Next match' });
    assert.equal(nextBtn.hasAttribute('disabled'), false);
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'true');
    fireEvent.click(prevBtn);
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'false');
    nextBtn.focus();
    fireEvent.click(nextBtn);
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(document.activeElement, nextBtn);

    // Switch to Match List mode and exercise pagination buttons
    const listTab = getByRole('tab', { name: /Match List/i });
    fireEvent.click(listTab);
    assert.match(container.textContent ?? '', /Showing \d+ of 34 matches in this chart list/);

    const showMoreBtn = getByRole('button', { name: 'Show 4 more' });
    assert.doesNotMatch(container.textContent ?? '', /Show all \(34\)/);
    fireEvent.click(showMoreBtn);
    assert.doesNotMatch(container.textContent ?? '', /Show 4 more/);
  });
});
