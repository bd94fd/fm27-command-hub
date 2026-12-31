/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Component, keyboard navigation, and axe-core accessibility tests for
 * ChartPointInspector and all five interactive SVG player analytics charts (R317).
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import axe from 'axe-core';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  within,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { PercentilePizzaSlice } from '../../utils/cardIntelligenceEngine';
import { CurrencyProvider } from '../../context/CurrencyContext';
import {
  buildMultiPlayerComparison,
  type MultiPlayerComparisonDataset,
} from '../../utils/playerComparisonEngine';
import type { PlayerProgressionPoint } from '../../utils/progressionDiff';
import { ChartPointInspector } from './ChartPointInspector';
import { MultiPlayerComparisonChart } from './MultiPlayerComparisonChart';
import {
  AttributeRadarChart,
  PercentilePizzaChart,
  PlayerProgressionSparkline,
  RolePercentilePizzaChart,
} from './PlayerRadarAndPizzaCharts';
import {
  InteractiveScatterExplorer,
  MAX_SCATTER_SVG_TARGETS,
} from './SquadScatterAndPlannerCharts';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    number: 9,
    name: 'Joran Triest',
    position: 'STC',
    apps: '20',
    minutes: 1650,
    rating: 7.32,
    goals: 14,
    xG: 11.4,
    xGPer90: 0.62,
    assists: 4,
    xA: 3.1,
    xAPer90: 0.17,
    drbPer90: 1.9,
    prPassesPer90: 2.8,
    hdrPct: 54,
    intPer90: 0.5,
    tckPct: 68,
    personality: 'Resolute',
    age: 24,
    ability: 3.5,
    potential: 4.5,
    heightCm: 181,
    expires: '30/06/2029',
    nation: 'Belgium',
    wagePw: 1200,
    status: 'Starter',
    attributes: {
      pace: 16,
      acceleration: 15,
      stamina: 14,
      jumpingReach: 12,
      strength: 13,
      passing: 12,
      finishing: 15,
      firstTouch: 14,
      dribbling: 13,
      tackling: 7,
      marking: 6,
      heading: 12,
      decisions: 13,
      composure: 14,
      offTheBall: 15,
      anticipation: 14,
      vision: 11,
      positioning: 8,
      concentration: 12,
      workRate: 13,
      determination: 15,
      naturalFitness: 14,
    },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

function makeComparisonDataset(): MultiPlayerComparisonDataset {
  const p1 = makePlayer({ id: 'p-1', name: 'Joran Triest' });
  const p2 = makePlayer({
    id: 'p-2',
    name: 'Wolf Ackx',
    attributes: {
      ...p1.attributes,
      pace: 13,
      stamina: 11,
      passing: 14,
      finishing: 12,
      tackling: 9,
      decisions: 15,
    },
  });
  return buildMultiPlayerComparison([p1, p2]);
}

function makePercentileSlices(): PercentilePizzaSlice[] {
  return [
    {
      key: 'pace',
      label: 'Pace',
      shortLabel: 'PAC',
      category: 'physical',
      value: 16,
      percentile: 92,
      benchmarkValue: 12.1,
    },
    {
      key: 'finishing',
      label: 'Finishing',
      shortLabel: 'FIN',
      category: 'technical',
      value: 15,
      percentile: 88,
      benchmarkValue: 11.4,
    },
    {
      key: 'decisions',
      label: 'Decisions',
      shortLabel: 'DEC',
      category: 'mental',
      value: 13,
      percentile: 74,
      benchmarkValue: 11.8,
    },
    {
      key: 'longThrows',
      label: 'Long Throws',
      shortLabel: 'LTH',
      category: 'technical',
      value: null,
      percentile: null,
    },
  ];
}

function makeProgressionPoints(): PlayerProgressionPoint[] {
  return [
    {
      saveDate: '2026-08-01',
      capturedAt: '2026-08-01T12:00:00Z',
      age: 24,
      abilityStars: 3.0,
      potentialStars: 4.5,
      avgCoreAttr: 12.1,
      netDeltaFromStart: 0,
    },
    {
      saveDate: '2026-10-15',
      capturedAt: '2026-10-15T12:00:00Z',
      age: 24,
      abilityStars: 3.5,
      potentialStars: 4.5,
      avgCoreAttr: 12.8,
      netDeltaFromStart: 4,
    },
    {
      saveDate: '2026-12-10',
      capturedAt: '2026-12-10T12:00:00Z',
      age: 24,
      abilityStars: 4.0,
      potentialStars: 4.5,
      avgCoreAttr: 13.4,
      netDeltaFromStart: 7,
    },
  ];
}

function assertSvgHasNoFocusableDescendants(container: HTMLElement): SVGSVGElement {
  const svg = container.querySelector('svg[role="img"]');
  assert.ok(svg, 'Expected an <svg role="img"> element');
  assert.ok(svg.getAttribute('aria-label'), 'Expected descriptive aria-label on <svg role="img">');
  const focusableInsideSvg = svg.querySelectorAll(
    '[tabindex], button, a[href], input, select, textarea, [role="button"], [role="tab"]',
  );
  assert.equal(
    focusableInsideSvg.length,
    0,
    'Expected zero focusable or interactive descendants inside <svg role="img">',
  );
  return svg as SVGSVGElement;
}

async function assertAxeClean(container: HTMLElement): Promise<void> {
  const results = await axe.run(container, {
    runOnly: {
      type: 'rule',
      values: [
        'nested-interactive',
        'button-name',
        'aria-allowed-attr',
        'label-content-name-mismatch',
      ],
    },
  });
  assert.deepEqual(
    results.violations.map((v) => `${v.id}: ${v.help}`),
    [],
    `Unexpected axe-core violations: ${JSON.stringify(results.violations)}`,
  );
}

describe('ChartPointInspector & accessible SVG charts (R317)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('ChartPointInspector renders null when discrete items are empty', () => {
    const { container } = render(
      <ChartPointInspector
        mode="discrete"
        groupLabel="Empty group"
        items={[]}
        pinnedId={null}
        activeId={null}
        onPinChange={() => {}}
      />,
    );
    assert.equal(container.innerHTML, '');
  });

  test('AttributeRadarChart supports roving keyboard navigation, Enter/Space pinning, Escape clearing, pointer sync, and passes axe-core', async () => {
    const primary = makePlayer();
    const compare = makePlayer({
      id: 'p-2',
      name: 'Wolf Ackx',
      attributes: { ...primary.attributes, pace: 13, stamina: 16 },
    });

    const { container } = render(<AttributeRadarChart player={primary} comparePlayer={compare} />);
    const svg = assertSvgHasNoFocusableDescendants(container);

    const group = screen.getByRole('group', { name: 'Inspect Joran Triest radar attributes' });
    const buttons = within(group).getAllByRole('button');
    assert.equal(buttons.length, 6);
    assert.equal(buttons[0].getAttribute('tabindex'), '0');
    assert.equal(buttons[1].getAttribute('tabindex'), '-1');
    assert.equal(buttons[0].getAttribute('aria-pressed'), 'false');

    const liveRegion = container.querySelector('[aria-live="polite"][aria-atomic="true"]');
    assert.ok(liveRegion, 'Expected polite atomic live region');

    // Focus first button and arrow right to Stamina
    act(() => {
      buttons[0].focus();
    });
    assert.match(liveRegion.textContent ?? '', /Pace.*16\/20.*13\/20.*\+3/);

    fireEvent.keyDown(buttons[0], { key: 'ArrowRight' });
    assert.equal(document.activeElement, buttons[1]);
    assert.equal(buttons[1].getAttribute('tabindex'), '0');
    assert.match(liveRegion.textContent ?? '', /Stamina.*14\/20.*16\/20.*-2/);

    // End jumps to Decisions, Home jumps back to Pace, ArrowLeft wraps to Decisions
    fireEvent.keyDown(buttons[1], { key: 'End' });
    assert.equal(document.activeElement, buttons[5]);
    fireEvent.keyDown(buttons[5], { key: 'Home' });
    assert.equal(document.activeElement, buttons[0]);
    fireEvent.keyDown(buttons[0], { key: 'ArrowLeft' });
    assert.equal(document.activeElement, buttons[5]);

    // Enter pins Decisions, Space unpins it
    fireEvent.keyDown(buttons[5], { key: 'Enter' });
    assert.equal(buttons[5].getAttribute('aria-pressed'), 'true');
    const highlightedSpoke = svg.querySelector('line.text-emerald-400\\/80');
    assert.ok(highlightedSpoke, 'Expected matching SVG spoke to highlight when pinned');

    fireEvent.keyDown(buttons[5], { key: ' ' });
    assert.equal(buttons[5].getAttribute('aria-pressed'), 'false');

    // Pin again via Space, then clear via Escape
    fireEvent.keyDown(buttons[5], { key: ' ' });
    assert.equal(buttons[5].getAttribute('aria-pressed'), 'true');
    fireEvent.keyDown(buttons[5], { key: 'Escape' });
    assert.equal(buttons[5].getAttribute('aria-pressed'), 'false');
    assert.match(liveRegion.textContent ?? '', /Joran Triest/);

    // Pointer click on first SVG <g> spoke syncs pinned state with companion button
    const svgGroups = svg.querySelectorAll('g');
    fireEvent.click(svgGroups[0]);
    assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');

    await assertAxeClean(container);
  });

  test('RolePercentilePizzaChart supports keyboard inspection, device-neutral copy, live readout, and passes axe-core', async () => {
    const player = makePlayer();
    const { container } = render(
      <RolePercentilePizzaChart
        player={player}
        highlightedPrimaryKeys={new Set(['pace', 'finishing'])}
      />,
    );
    const svg = assertSvgHasNoFocusableDescendants(container);

    // Instructional copy should not be pointer-only ("Tap any slice")
    assert.doesNotMatch(container.textContent ?? '', /Tap any slice/i);
    assert.match(container.textContent ?? '', /Select any slice or button below to inspect/i);

    const group = screen.getByRole('group', {
      name: 'Inspect Joran Triest role percentile slices',
    });
    const buttons = within(group).getAllByRole('button');
    assert.equal(buttons.length, 12);

    const liveRegion = container.querySelector('[aria-live="polite"][aria-atomic="true"]');
    assert.ok(liveRegion);

    // Focus and pin first slice (Pace)
    act(() => {
      buttons[0].focus();
    });
    fireEvent.keyDown(buttons[0], { key: 'Enter' });
    assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
    assert.match(liveRegion.textContent ?? '', /Pace.*Physical.*Key Role Attr.*16\/20/);

    // Matching SVG wedge reflects selected opacity
    const selectedWedge = svg.querySelector('path[fill-opacity="0.95"]');
    assert.ok(selectedWedge, 'Expected SVG wedge to highlight when selected');

    // Escape clears pin
    fireEvent.keyDown(buttons[0], { key: 'Escape' });
    assert.equal(buttons[0].getAttribute('aria-pressed'), 'false');

    // Pointer click on second SVG wedge syncs aria-pressed on button 1
    const wedges = svg.querySelectorAll('g');
    fireEvent.click(wedges[1]);
    assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');

    await assertAxeClean(container);
  });

  test('PlayerProgressionSparkline supports Previous/Next snapshot stepping, live announcements, pointer sync, and passes axe-core', async () => {
    const points = makeProgressionPoints();
    const { container } = render(
      <PlayerProgressionSparkline points={points} playerName="Joran Triest" />,
    );
    const svg = assertSvgHasNoFocusableDescendants(container);

    const liveRegion = container.querySelector('[aria-live="polite"][aria-atomic="true"]');
    assert.ok(liveRegion);
    assert.match(liveRegion.textContent ?? '', /2026-12-10.*\+7 net attr.*4\.0★.*Avg Core 13\.4/);

    const prevBtn = screen.getByRole('button', { name: 'Previous snapshot' });
    const nextBtn = screen.getByRole('button', { name: 'Next snapshot' });
    assert.equal(nextBtn.hasAttribute('disabled'), false);
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(prevBtn.hasAttribute('disabled'), false);
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'false');

    // Step backward to middle snapshot
    act(() => {
      prevBtn.focus();
    });
    fireEvent.click(prevBtn);
    assert.match(liveRegion.textContent ?? '', /2026-10-15.*\+4 net attr.*3\.5★.*Avg Core 12\.8/);
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'false');

    // Step backward to earliest snapshot: focus remains on Previous button with aria-disabled="true"
    fireEvent.click(prevBtn);
    assert.match(liveRegion.textContent ?? '', /2026-08-01.*0 net attr.*3\.0★.*Avg Core 12\.1/);
    assert.equal(prevBtn.hasAttribute('disabled'), false);
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(document.activeElement, prevBtn);

    // Clicking boundary-disabled Previous button is a no-op
    fireEvent.click(prevBtn);
    assert.match(liveRegion.textContent ?? '', /2026-08-01.*0 net attr.*3\.0★.*Avg Core 12\.1/);

    // Step forward via Next button
    fireEvent.click(nextBtn);
    assert.match(liveRegion.textContent ?? '', /2026-10-15/);

    // Keyboard End / Home / ArrowLeft / ArrowRight / Escape on stepper group
    const group = screen.getByRole('group', {
      name: 'Step through Joran Triest progression snapshots',
    });
    fireEvent.keyDown(group, { key: 'End' });
    assert.match(liveRegion.textContent ?? '', /2026-12-10/);
    fireEvent.keyDown(group, { key: 'Home' });
    assert.match(liveRegion.textContent ?? '', /2026-08-01/);
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    assert.match(liveRegion.textContent ?? '', /2026-10-15/);
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    assert.match(liveRegion.textContent ?? '', /2026-08-01/);
    fireEvent.keyDown(group, { key: 'Escape' });
    assert.match(liveRegion.textContent ?? '', /2026-12-10/);

    // Pointer click on first SVG point syncs stepper
    const pointGroups = svg.querySelectorAll('g');
    fireEvent.click(pointGroups[0]);
    assert.match(liveRegion.textContent ?? '', /2026-08-01/);
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'true');

    await assertAxeClean(container);
  });

  test('PercentilePizzaChart supports keyboard navigation, unrated slice readout, pointer sync, and passes axe-core', async () => {
    const slices = makePercentileSlices();
    const { container } = render(
      <PercentilePizzaChart
        slices={slices}
        playerName="Joran Triest"
        subtitle="Compared vs division"
      />,
    );
    const svg = assertSvgHasNoFocusableDescendants(container);

    const group = screen.getByRole('group', { name: 'Inspect Joran Triest percentile slices' });
    const buttons = within(group).getAllByRole('button');
    assert.equal(buttons.length, 4);

    // R379: Percentile chips expose visible text with literal whitespace as accessible name
    // and link the expanded metric readout via aria-describedby (no aria-label override).
    const expectedChips = [
      { visible: 'PAC 92p', description: 'Pace: 92th percentile' },
      { visible: 'FIN 88p', description: 'Finishing: 88th percentile' },
      { visible: 'DEC 74p', description: 'Decisions: 74th percentile' },
      { visible: 'LTH --', description: 'Long Throws: Unrated' },
    ];
    buttons.forEach((btn, idx) => {
      assert.equal(btn.hasAttribute('aria-label'), false);
      assert.equal(btn.textContent?.replace(/\s+/g, ' ').trim(), expectedChips[idx].visible);
      const descId = btn.getAttribute('aria-describedby');
      assert.ok(descId, `Expected aria-describedby on chip ${idx}`);
      const descEl = document.getElementById(descId);
      assert.ok(descEl, `Expected sr-only description element #${descId}`);
      assert.equal(descEl.classList.contains('sr-only'), true);
      assert.equal(btn.contains(descEl), false, 'Description span must live outside the button');
      assert.equal(descEl.textContent, expectedChips[idx].description);
    });

    const liveRegion = container.querySelector('[aria-live="polite"][aria-atomic="true"]');
    assert.ok(liveRegion);

    // Navigate to last slice (unrated Long Throws) and pin
    act(() => {
      buttons[0].focus();
    });
    fireEvent.keyDown(buttons[0], { key: 'End' });
    assert.equal(document.activeElement, buttons[3]);
    fireEvent.keyDown(buttons[3], { key: 'Enter' });
    assert.equal(buttons[3].getAttribute('aria-pressed'), 'true');
    assert.match(liveRegion.textContent ?? '', /Long Throws.*Unrated/);

    // Blur outside group keeps pinned slice active
    fireEvent.blur(group, { relatedTarget: null });
    assert.match(liveRegion.textContent ?? '', /Long Throws.*Unrated/);

    // Click first slice button to switch pin to Pace
    fireEvent.click(buttons[0]);
    assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
    assert.equal(buttons[3].getAttribute('aria-pressed'), 'false');
    assert.match(liveRegion.textContent ?? '', /Pace.*16\/20.*92th pct.*Div avg 12\.1/);

    // Pointer click on second SVG slice syncs companion button
    const svgSlices = svg.querySelectorAll('g');
    fireEvent.click(svgSlices[1]);
    assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');

    await assertAxeClean(container);
  });

  test('MultiPlayerComparisonChart radar view supports keyboard navigation, device-neutral copy, live readout, and passes axe-core', async () => {
    const dataset = makeComparisonDataset();
    const { container } = render(<MultiPlayerComparisonChart dataset={dataset} />);
    const svg = assertSvgHasNoFocusableDescendants(container);

    assert.doesNotMatch(container.textContent ?? '', /Tap any axis label/i);
    assert.match(
      container.textContent ?? '',
      /Select any axis label or button below to inspect exact scores side-by-side/i,
    );

    const group = screen.getByRole('group', { name: 'Inspect comparison radar axes' });
    const buttons = within(group).getAllByRole('button');
    assert.equal(buttons.length, 6);

    const liveRegion = container.querySelector('[aria-live="polite"][aria-atomic="true"]');
    assert.ok(liveRegion);

    // Focus and step to Finishing, then pin with Enter
    act(() => {
      buttons[0].focus();
    });
    fireEvent.keyDown(buttons[0], { key: 'ArrowRight' });
    fireEvent.keyDown(buttons[1], { key: 'ArrowRight' });
    fireEvent.keyDown(buttons[2], { key: 'ArrowRight' });
    assert.equal(document.activeElement, buttons[3]);
    fireEvent.keyDown(buttons[3], { key: 'Enter' });
    assert.equal(buttons[3].getAttribute('aria-pressed'), 'true');
    assert.match(liveRegion.textContent ?? '', /Finishing.*Triest: 15.*Ackx: 12/);

    // Matching SVG spoke is highlighted
    assert.ok(svg.querySelector('line[stroke="#34d399"]'));

    // Escape clears pinned axis
    fireEvent.keyDown(buttons[3], { key: 'Escape' });
    assert.equal(buttons[3].getAttribute('aria-pressed'), 'false');

    // Pointer click on first SVG axis group syncs companion button
    const axisGroups = svg.querySelectorAll('g');
    fireEvent.click(axisGroups[0]);
    assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
    assert.match(liveRegion.textContent ?? '', /Pace.*Triest: 16.*Ackx: 13/);

    await assertAxeClean(container);
  });

  test('InteractiveScatterExplorer supports keyboard stepping across squad players and shortlist targets, live readout, Open Profile, and passes axe-core', async () => {
    const p1 = makePlayer({
      id: 'p-1',
      name: 'Joran Triest',
      position: 'STC',
      age: 22,
      wagePw: 1200,
      rating: 7.45,
      ability: 3.5,
      status: 'Starter',
    });
    const p2 = makePlayer({
      id: 'p-2',
      name: 'Wolf Ackx',
      position: 'MC',
      age: 27,
      wagePw: 2400,
      rating: 7.12,
      ability: 3.0,
      status: 'Rotation',
    });
    const target: RecruitmentTarget = {
      uid: 9001,
      name: 'Luka Target',
      primaryPosition: 'STC',
      age: 20,
      nationality: 'Belgium',
      isFreeAgent: false,
      contractExpiryMonths: 24,
      demandedWageEur: 900,
      currentClub: 'KRC Genk',
      currentWagePw: 900,
      transferValue: 500_000,
      personality: 'Model Citizen',
      attributes: { pace: 15, stamina: 15 },
    };

    const selectedPlayers: PlayerRecord[] = [];
    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <InteractiveScatterExplorer
          players={[p1, p2]}
          recruitmentTargets={[target]}
          onSelectPlayer={(player) => selectedPlayers.push(player)}
          scatterState={{
            xAxisId: 'age',
            yAxisId: 'wagePw',
            posGroup: 'ALL',
            showTargetOverlay: true,
            benchmarkMode: 'squad',
          }}
        />
      </CurrencyProvider>,
    );

    const svg = assertSvgHasNoFocusableDescendants(container);
    const liveRegion = container.querySelector('[aria-live="polite"][aria-atomic="true"]');
    assert.ok(liveRegion, 'Expected polite atomic live region in InteractiveScatterExplorer');
    assert.match(
      liveRegion.textContent ?? '',
      /Select any marker to inspect player or target details/i,
    );

    const group = screen.getByRole('group', { name: 'Step through scatter plot entries' });
    assert.equal(
      liveRegion.contains(group),
      false,
      'ChartPointInspector must live outside the polite live region',
    );
    const prevBtn = screen.getByRole('button', { name: 'Previous scatter entry' });
    const nextBtn = screen.getByRole('button', { name: 'Next scatter entry' });
    assert.equal(prevBtn.hasAttribute('disabled'), false);
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(nextBtn.hasAttribute('disabled'), false);
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'false');

    // Step to first ranked entry via Next
    fireEvent.click(nextBtn);
    assert.match(liveRegion.textContent ?? '', /Age:/);
    assert.ok(
      svg.querySelector('circle[stroke="#ffffff"], polygon[stroke="#ffffff"]'),
      'Expected active scatter marker to be highlighted on SVG',
    );

    // Step through remaining entries via ArrowRight and verify shortlist target + squad player
    const seenTexts: string[] = [liveRegion.textContent ?? ''];
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    seenTexts.push(liveRegion.textContent ?? '');
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    seenTexts.push(liveRegion.textContent ?? '');
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'true');

    const combined = seenTexts.join('\n');
    assert.match(combined, /Joran Triest/);
    assert.match(combined, /Wolf Ackx/);
    assert.match(combined, /Luka Target/);

    // Home jumps to #1, End jumps to #3, ArrowLeft steps back to #2
    fireEvent.keyDown(group, { key: 'Home' });
    const firstText = liveRegion.textContent ?? '';
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'true');
    fireEvent.keyDown(group, { key: 'End' });
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'true');
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'false');
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'false');

    // Navigate until a squad player is pinned and activate Open Profile
    fireEvent.keyDown(group, { key: 'Home' });
    let openProfileBtn = screen.queryByRole('button', { name: /Open Profile/i });
    let steps = 0;
    while (!openProfileBtn && steps < 3) {
      fireEvent.click(nextBtn);
      openProfileBtn = screen.queryByRole('button', { name: /Open Profile/i });
      steps += 1;
    }
    assert.ok(openProfileBtn, 'Expected Open Profile button when a squad player is pinned');
    fireEvent.click(openProfileBtn);
    assert.equal(selectedPlayers.length, 1);
    assert.ok(
      selectedPlayers[0]?.id === 'p-1' || selectedPlayers[0]?.id === 'p-2',
      'Expected onSelectPlayer to be invoked with the pinned squad player',
    );

    // Escape clears pinned selection back to default prompt
    fireEvent.keyDown(group, { key: 'Escape' });
    assert.match(
      liveRegion.textContent ?? '',
      /Select any marker to inspect player or target details/i,
    );
    assert.equal(prevBtn.getAttribute('aria-disabled'), 'true');
    assert.equal(nextBtn.getAttribute('aria-disabled'), 'false');

    // Home selects first ranked entry again cleanly after Escape
    fireEvent.keyDown(group, { key: 'Home' });
    assert.equal(liveRegion.textContent ?? '', firstText);

    await assertAxeClean(container);
  });

  test('R753: InteractiveScatterExplorer gates target filter while overlay is off, caps SVG target markers to 150, isolates hover highlight, and virtualizes Ranked List at 2,100 targets', () => {
    const squadPlayers = Array.from({ length: 12 }, (_, i) =>
      makePlayer({
        id: `sq-${i}`,
        name: `Squad Player ${i}`,
        position: i % 2 === 0 ? 'MC' : 'DC',
        age: 20 + (i % 10),
        wagePw: 1000 + i * 250,
        rating: 7.0 + (i % 5) * 0.1,
        ability: 3.5,
        status: i < 6 ? 'Starter' : 'Rotation',
      }),
    );

    const largeTargets: RecruitmentTarget[] = Array.from({ length: 2100 }, (_, i) => ({
      uid: 50000 + i,
      name: `Shortlist Target ${i}`,
      primaryPosition: i % 3 === 0 ? 'DC' : 'STC',
      age: 18 + (i % 14),
      nationality: 'Belgium',
      isFreeAgent: false,
      contractExpiryMonths: 18,
      demandedWageEur: 800 + (i % 40) * 100,
      currentClub: 'KRC Genk',
      currentWagePw: 800 + (i % 40) * 100,
      transferValue: 250_000 + i * 1000,
      personality: 'Professional',
      attributes: { pace: 10 + (i % 10), stamina: 10 + ((i * 3) % 10) },
    }));

    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <InteractiveScatterExplorer players={squadPlayers} recruitmentTargets={largeTargets} />
      </CurrencyProvider>,
    );

    // 1. With overlay off, switching position filters keeps total recruitmentTargets count on toggle
    const overlayBtn = screen.getByRole('button', { name: /Overlay Shortlist Targets/i });
    assert.equal(overlayBtn.getAttribute('aria-pressed'), 'false');
    assert.match(overlayBtn.textContent ?? '', /Overlay Shortlist Targets \(2100\)/);

    fireEvent.click(screen.getByRole('button', { name: 'DEF' }));
    assert.match(
      overlayBtn.textContent ?? '',
      /Overlay Shortlist Targets \(2100\)/,
      'Overlay toggle should retain total targets count without filtering while overlay is off',
    );
    assert.equal(container.querySelectorAll('[data-scatter-node="target"]').length, 0);

    // 2. Enabling overlay filters to DEF targets (700) and caps SVG diamonds to 150 while preserving all DEF squad dots
    fireEvent.click(overlayBtn);
    assert.equal(overlayBtn.getAttribute('aria-pressed'), 'true');
    assert.match(overlayBtn.textContent ?? '', /Overlay Shortlist Targets \(700\)/);
    assert.equal(
      container.querySelectorAll('[data-scatter-node="target"]').length,
      MAX_SCATTER_SVG_TARGETS,
    );
    assert.equal(container.querySelectorAll('[data-scatter-node="squad"]').length, 6);

    const statusNotice = container.querySelector('[role="status"]');
    assert.ok(statusNotice, 'Expected non-blocking status notice when targets exceed 150 cap');
    assert.match(
      statusNotice.textContent ?? '',
      /Showing top 150 of 700 matching shortlist targets/,
    );

    // 3. Hovering a squad dot renders the active highlight overlay and updates live region without recreating static layer
    const staticLayerBefore = container.querySelector('[data-scatter-static-layer="true"]');
    const firstSquadNode = container.querySelector('[data-scatter-node="squad"]');
    assert.ok(staticLayerBefore && firstSquadNode);
    fireEvent.mouseEnter(firstSquadNode);
    assert.ok(
      container.querySelector('[data-scatter-active-highlight="squad"]'),
      'Expected active squad highlight circle on hover',
    );
    assert.equal(
      container.querySelector('[data-scatter-static-layer="true"]'),
      staticLayerBefore,
      'Static SVG layer node should remain intact across hover transitions',
    );
    fireEvent.mouseLeave(firstSquadNode);
    assert.equal(container.querySelector('[data-scatter-active-highlight="squad"]'), null);

    // 4. Stepping to the last ranked entry (beyond top-150 cap) still highlights it on the SVG
    const stepperGroup = screen.getByRole('group', { name: 'Step through scatter plot entries' });
    fireEvent.keyDown(stepperGroup, { key: 'End' });
    assert.ok(
      container.querySelector(
        '[data-scatter-active-highlight="target"], [data-scatter-active-highlight="squad"]',
      ),
      'Expected active SVG highlight even for entries ranked beyond the top-150 cap',
    );

    // 5. Switching to Ranked List with all 2,100 targets mounts a virtualized VList with < 30 row cards
    fireEvent.click(screen.getByRole('button', { name: 'ALL' }));
    assert.match(overlayBtn.textContent ?? '', /Overlay Shortlist Targets \(2100\)/);
    const rankedListTab = screen.getByRole('tab', { name: /Ranked List/i });
    fireEvent.click(rankedListTab);

    const virtualList = container.querySelector('[data-testid="scatter-ranked-virtual-list"]');
    assert.ok(virtualList, 'Expected virtualized VList container in Ranked List mode');
    const mountedRows = virtualList.querySelectorAll('.rounded-xl');
    assert.ok(
      mountedRows.length > 0 && mountedRows.length < 30,
      `Expected < 30 mounted row cards in virtualized Ranked List, got ${mountedRows.length}`,
    );
  });

  test('R839: discrete inspector buttons wrap cleanly on narrow and zoomed mobile viewports', () => {
    render(
      <ChartPointInspector
        mode="discrete"
        groupLabel="Inspect fingerprint axes"
        pinnedId={null}
        activeId={null}
        onPinChange={() => {}}
        items={[
          { id: 'youth', label: 'Youth Rec.', valueLabel: '100' },
          { id: 'retention', label: 'Retention', valueLabel: '71' },
        ]}
      />,
    );

    const buttons = screen.getAllByRole('button');
    assert.equal(buttons.length, 2);
    for (const button of buttons) {
      assert.match(button.className, /\bmax-w-full\b/);
      assert.match(button.className, /\bflex-wrap\b/);
      const spans = button.querySelectorAll('span');
      assert.equal(spans.length, 2);
      assert.match(spans[0].className, /\bmin-w-0\b/);
      assert.match(spans[0].className, /\bbreak-words\b/);
      assert.match(spans[1].className, /\bshrink-0\b/);
    }
  });
});
