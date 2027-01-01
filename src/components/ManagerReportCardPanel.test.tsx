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
import type { ManagerReportCard } from '../utils/managerReportCard';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { ManagerReportCardPanel } from './ManagerReportCardPanel';

function makeFullReportCard(): ManagerReportCard {
  return {
    statsPending: false,
    overallScore: 84,
    overallGrade: 'A',
    availableSubjectCount: 6,
    totalSubjectCount: 6,
    strongest: {
      id: 'youth_pathway',
      label: 'Youth Pathway',
      weight: 0.16,
      available: true,
      score: 91,
      grade: 'S',
      rationale: '30% U21 minutes share across 5 youth players.',
    },
    weakest: {
      id: 'loanees',
      label: 'Loanees',
      weight: 0.12,
      available: true,
      score: 72,
      grade: 'B',
      rationale: '2 loanees averaged 7.02 rating across 2,100 mins.',
    },
    subjects: [
      {
        id: 'youth_pathway',
        label: 'Youth Pathway',
        weight: 0.16,
        available: true,
        score: 91,
        grade: 'S',
        rationale: '30% U21 minutes share across 5 youth players.',
      },
      {
        id: 'loanees',
        label: 'Loanees',
        weight: 0.12,
        available: true,
        score: 72,
        grade: 'B',
        rationale: '2 loanees averaged 7.02 rating across 2,100 mins.',
      },
    ],
    fingerprint: {
      archetype: 'Academy Architect',
      summary: 'Develops U21 talent with heavy competitive minutes.',
      axes: [
        {
          id: 'youth_recruitment',
          label: 'Youth Recruitment',
          shortLabel: 'Youth Rec.',
          value: 78,
        },
        { id: 'signing_hit_rate', label: 'Signing Hit Rate', shortLabel: 'Hit Rate', value: 84 },
        { id: 'squad_growth', label: 'Squad Growth', shortLabel: 'Growth', value: 72 },
        { id: 'u21_minutes_share', label: 'U21 Minutes Share', shortLabel: 'U21 Mins', value: 89 },
        { id: 'core_retention', label: 'Core Retention', shortLabel: 'Retention', value: 80 },
        {
          id: 'veteran_minutes_share',
          label: 'Veteran Minutes Share',
          shortLabel: 'Vet. Mins',
          value: 35,
        },
      ],
    },
  };
}

function makeFastSyncReportCard(): ManagerReportCard {
  return {
    statsPending: true,
    overallScore: null,
    overallGrade: null,
    availableSubjectCount: 1,
    totalSubjectCount: 6,
    strongest: null,
    weakest: null,
    subjects: [
      {
        id: 'loanees',
        label: 'Loanees',
        weight: 0.12,
        available: false,
        score: null,
        grade: null,
        rationale: '2 loaned-out players detected — loanee season stats await a Full Sync.',
      },
      {
        id: 'finances_and_wages',
        label: 'Finances & Wages',
        weight: 0.15,
        available: true,
        score: 86,
        grade: 'A',
        rationale: '80% wage budget used, healthy runway.',
      },
    ],
    fingerprint: {
      archetype: 'Balanced Builder',
      summary: 'Style fingerprint awaits match minutes and ratings from a Full Sync.',
      statsPending: true,
      axes: [
        {
          id: 'youth_recruitment',
          label: 'Youth Recruitment',
          shortLabel: 'Youth Rec.',
          value: 74,
        },
        {
          id: 'signing_hit_rate',
          label: 'Signing Hit Rate',
          shortLabel: 'Hit Rate',
          value: 0,
          pending: true,
        },
        { id: 'squad_growth', label: 'Squad Growth', shortLabel: 'Growth', value: 68 },
        {
          id: 'u21_minutes_share',
          label: 'U21 Minutes Share',
          shortLabel: 'U21 Mins',
          value: 0,
          pending: true,
        },
        { id: 'core_retention', label: 'Core Retention', shortLabel: 'Retention', value: 82 },
        {
          id: 'veteran_minutes_share',
          label: 'Veteran Minutes Share',
          shortLabel: 'Vet. Mins',
          value: 0,
          pending: true,
        },
      ],
    },
  };
}

describe('ManagerReportCardPanel (R834)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders full overall grade, radar SVG, and / 100 axis inspection under Full Sync', () => {
    render(<ManagerReportCardPanel reportCard={makeFullReportCard()} clubName="KVV Zelzate" />);

    assert.ok(screen.getByText('84 / 100 Overall Manager Grade'));
    assert.ok(screen.getByText('Academy Architect'));
    assert.ok(screen.getByRole('img', { name: /KVV Zelzate Manager Style Fingerprint/i }));
    assert.equal(screen.queryByTestId('manager-fingerprint-fast-sync-pending'), null);

    fireEvent.click(screen.getByRole('button', { name: /Signing Hit Rate/i }));
    assert.ok(screen.getByText('84 / 100'));
  });

  test('withholds single-subject overall grade and collapsed radar SVG under Fast Sync', () => {
    render(<ManagerReportCardPanel reportCard={makeFastSyncReportCard()} clubName="KVV Zelzate" />);

    assert.ok(screen.getByText('Manager Report Card — Fast Sync'));
    assert.equal(screen.queryByText(/\/ 100 Overall Manager Grade/i)?.textContent ?? null, null);
    assert.equal(
      screen.queryByText(/No club-owned players currently out on loan\./i)?.textContent ?? null,
      null,
    );
    assert.ok(
      screen.getByText(/2 loaned-out players detected — loanee season stats await a Full Sync\./i),
    );

    // Radar SVG is withheld and replaced by the Fast Sync pending notice
    assert.equal(
      screen.queryByRole('img', { name: /Manager Style Fingerprint/i })?.tagName ?? null,
      null,
    );
    assert.ok(screen.getByTestId('manager-fingerprint-fast-sync-pending'));

    // Inspecting a pending axis displays Pending (Full Sync) instead of 0 / 100
    fireEvent.click(screen.getByRole('button', { name: /Signing Hit Rate/i }));
    assert.ok(screen.getByText('Pending (Full Sync)'));
    assert.equal(screen.queryByText('0 / 100')?.textContent ?? null, null);
  });

  test('R839: wraps archetype badge and axis rows and keeps radar labels inside SVG bounds at 200px width', () => {
    const proto = harness.window.HTMLElement.prototype;
    const origGetRect = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function mockNarrowRect() {
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        bottom: 200,
        right: 200,
        width: 200,
        height: 200,
        toJSON() {
          return this;
        },
      } as DOMRect;
    };

    try {
      render(<ManagerReportCardPanel reportCard={makeFullReportCard()} clubName="KVV Zelzate" />);

      const archetypeBadge = screen.getByText('Academy Architect');
      assert.match(archetypeBadge.className, /\bwhitespace-normal\b/);
      assert.match(archetypeBadge.className, /\bbreak-words\b/);
      assert.match(archetypeBadge.className, /\bmax-w-full\b/);

      const headerRow = archetypeBadge.parentElement;
      assert.ok(headerRow);
      assert.match(headerRow.className, /\bmin-w-0\b/);

      const youthAxisBtn = screen.getByRole('button', { name: /Youth Recruitment/i });
      const labelSpan = youthAxisBtn.querySelector('span');
      assert.ok(labelSpan);
      assert.match(labelSpan.className, /\bmin-w-0\b/);
      assert.match(labelSpan.className, /\bbreak-words\b/);
      assert.match(labelSpan.parentElement?.className ?? '', /\bflex-wrap\b/);
      assert.match(labelSpan.parentElement?.className ?? '', /\bmin-w-0\b/);

      const radarSvg = screen.getByRole('img', { name: /KVV Zelzate Manager Style Fingerprint/i });
      assert.equal(radarSvg.getAttribute('width'), '200');
      assert.equal(radarSvg.getAttribute('class')?.includes('overflow-visible') ?? false, false);

      const width = Number(radarSvg.getAttribute('width'));
      const height = Number(radarSvg.getAttribute('height'));
      const labels = Array.from(radarSvg.querySelectorAll('text')).filter(
        (node): node is Element => node instanceof Element,
      );
      assert.equal(labels.length, 6);
      for (const label of labels) {
        const x = Number(label.getAttribute('x'));
        const y = Number(label.getAttribute('y'));
        const anchor = label.getAttribute('text-anchor');
        assert.ok(x >= 0 && x <= width, `Label ${label.textContent} x=${x} outside 0..${width}`);
        assert.ok(
          y >= 12 && y <= height - 4,
          `Label ${label.textContent} y=${y} outside vertical bounds 12..${height - 4}`,
        );
        if (anchor === 'end') {
          assert.ok(x >= 68, `Left label ${label.textContent} x=${x} lacks left reserve`);
        } else if (anchor === 'start') {
          assert.ok(x <= width - 68, `Right label ${label.textContent} x=${x} lacks right reserve`);
        }
      }
    } finally {
      proto.getBoundingClientRect = origGetRect;
    }
  });

  test('R840: exposes non-null overallGrade via sr-only heading text and mounts persistent radar status live region', () => {
    const { rerender } = render(
      <ManagerReportCardPanel reportCard={makeFullReportCard()} clubName="KVV Zelzate" />,
    );

    // Overall letter grade is exposed to assistive technology inside the heading while tile stays aria-hidden
    const heading = screen.getByRole('heading', {
      level: 3,
      name: /84 \/ 100 Overall Manager Grade.*Grade A/i,
    });
    assert.ok(heading);

    // Persistent sr-only live region is mounted even before any axis is selected
    const liveStatus = screen.getByTestId('manager-fingerprint-axis-status');
    assert.equal(liveStatus.getAttribute('role'), 'status');
    assert.equal(liveStatus.getAttribute('aria-live'), 'polite');
    assert.equal(liveStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(liveStatus.textContent, '');

    // Clicking an axis updates the persistent live region; clicking again clears it
    const hitRateBtn = screen.getByRole('button', { name: /Signing Hit Rate/i });
    fireEvent.click(hitRateBtn);
    assert.equal(liveStatus.textContent, 'Signing Hit Rate: 84 out of 100');

    fireEvent.click(hitRateBtn);
    assert.equal(liveStatus.textContent, '');

    // Fast Sync (overallGrade === null) omits grade text and never announces MISSING_VALUE
    rerender(
      <ManagerReportCardPanel reportCard={makeFastSyncReportCard()} clubName="KVV Zelzate" />,
    );
    const fastSyncHeading = screen.getByRole('heading', {
      level: 3,
      name: 'Manager Report Card — Fast Sync',
    });
    assert.equal(fastSyncHeading.textContent?.includes('Grade'), false);
    assert.equal(fastSyncHeading.textContent?.includes('--'), false);
  });

  test('R846: renders style archetype badge with neutral tone across both A and F overall grades', () => {
    const highGradeCard = makeFullReportCard();
    const { rerender } = render(
      <ManagerReportCardPanel reportCard={highGradeCard} clubName="KVV Zelzate" />,
    );
    const highBadge = screen.getByText('Academy Architect');
    assert.match(highBadge.className, /\bbg-slate-/);
    assert.doesNotMatch(highBadge.className, /\bbg-emerald-/);

    const lowGradeCard: ManagerReportCard = {
      ...highGradeCard,
      overallScore: 32,
      overallGrade: 'F',
      fingerprint: {
        ...highGradeCard.fingerprint,
        archetype: 'Win-Now Tactician',
      },
    };
    rerender(<ManagerReportCardPanel reportCard={lowGradeCard} clubName="KVV Zelzate" />);
    const lowBadge = screen.getByText('Win-Now Tactician');
    assert.match(lowBadge.className, /\bbg-slate-/);
    assert.doesNotMatch(lowBadge.className, /\bbg-emerald-/);
  });

  test('R875: wraps grade tile and overall manager grade heading row cleanly under mobile text zoom', () => {
    render(<ManagerReportCardPanel reportCard={makeFullReportCard()} clubName="KVV Zelzate" />);

    const heading = screen.getByRole('heading', {
      level: 3,
      name: /84 \/ 100 Overall Manager Grade/i,
    });
    assert.match(heading.className, /\bmin-w-0\b/);
    assert.match(heading.className, /\bbreak-words\b/);

    const headingRow = heading.parentElement as HTMLElement;
    const textCol = headingRow.parentElement as HTMLElement;
    const tileAndTextRow = textCol.parentElement as HTMLElement;

    assert.match(tileAndTextRow.className, /\bflex-wrap\b/);
    assert.match(textCol.className, /\bmin-w-\[min\(100%,12rem\)\]/);
    assert.match(textCol.className, /\bmax-w-full\b/);
  });

  test('R981: emits season_recap_chart_interacted on SVG vertex click, axis button, and Escape clear, never on hover or focus', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_manager_report_card_test' },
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
      const { container } = render(
        <ManagerReportCardPanel reportCard={makeFullReportCard()} clubName="KVV Zelzate" />,
      );

      const axisBtn = screen.getByRole('button', { name: /Youth Recruitment/i });

      // Hover, focus, and Escape without pin must stay silent
      fireEvent.mouseEnter(axisBtn);
      fireEvent.focus(axisBtn);
      fireEvent.keyDown(axisBtn, { key: 'Escape' });
      assert.equal(captured.length, 0);

      // Axis button click -> pin
      fireEvent.click(axisBtn);
      assert.equal(captured.length, 1);
      assert.equal(captured[0].event, 'season_recap_chart_interacted');
      assert.deepEqual(
        {
          chart_kind: captured[0].properties?.chart_kind,
          action: captured[0].properties?.action,
          input_method: captured[0].properties?.input_method,
          axis_id: captured[0].properties?.axis_id,
        },
        {
          chart_kind: 'manager_fingerprint',
          action: 'pin',
          input_method: 'axis_button',
          axis_id: 'youth_recruitment',
        },
      );

      // Escape while pinned -> unpin via keyboard
      fireEvent.keyDown(axisBtn, { key: 'Escape' });
      assert.equal(captured.length, 2);
      assert.deepEqual(
        {
          chart_kind: captured[1].properties?.chart_kind,
          action: captured[1].properties?.action,
          input_method: captured[1].properties?.input_method,
          axis_id: captured[1].properties?.axis_id,
        },
        {
          chart_kind: 'manager_fingerprint',
          action: 'unpin',
          input_method: 'keyboard',
          axis_id: 'youth_recruitment',
        },
      );

      // SVG vertex click -> pin via chart_click, second click -> unpin
      const vertexGroup = container.querySelector('svg circle.cursor-pointer');
      assert.ok(vertexGroup, 'Expected clickable SVG fingerprint vertex');
      fireEvent.click(vertexGroup);
      assert.equal(captured.length, 3);
      assert.equal(captured[2].properties?.action, 'pin');
      assert.equal(captured[2].properties?.input_method, 'chart_click');

      fireEvent.click(vertexGroup);
      assert.equal(captured.length, 4);
      assert.equal(captured[3].properties?.action, 'unpin');
      assert.equal(captured[3].properties?.input_method, 'chart_click');
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
