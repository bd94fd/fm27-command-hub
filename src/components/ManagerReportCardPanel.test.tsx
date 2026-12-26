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
});
