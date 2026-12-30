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
import type { TacticalSynergyReport } from '../../utils/tacticalSynergyEngine';
import type { PlaybookGuardrailAlert } from '../InteractivePitchBuilder';
import { PreMatchDiagnosticsPanel } from './PreMatchDiagnosticsPanel';

function makeSynergyReport(alerts: TacticalSynergyReport['alerts'] = []): TacticalSynergyReport {
  const contradictionCount = alerts.filter((a) => a.kind === 'contradiction').length;
  return {
    shape: '4-3-3 DM Wide',
    mentality: 'Positive',
    summary: {
      contradictionCount,
      roleConflictCount: 0,
      partnershipCount: 0,
      totalAlerts: alerts.length,
      verdict:
        contradictionCount > 0
          ? 'Tactical Conflicts'
          : alerts.length > 0
            ? 'Minor Tensions'
            : 'Balanced',
    },
    channels: [
      {
        channel: 'Left',
        penetration: 'Healthy',
        solidity: 'Healthy',
        support: 'Healthy',
        summary: 'Balanced wing support',
      },
      {
        channel: 'Center',
        penetration: 'Healthy',
        solidity: 'Healthy',
        support: 'Healthy',
        summary: 'Balanced central progression',
      },
      {
        channel: 'Right',
        penetration: 'Healthy',
        solidity: 'Healthy',
        support: 'Healthy',
        summary: 'Balanced right flank',
      },
    ],
    alerts,
  };
}

describe('R877 PreMatchDiagnosticsPanel StatusBadge tone mapping', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders positive emerald ALL CLEAR badge when there are 0 alerts', () => {
    render(
      <PreMatchDiagnosticsPanel
        synergyReport={makeSynergyReport([])}
        guardrails={[]}
        avgFitPct={88}
      />,
    );
    const badge = screen.getByText('ALL CLEAR');
    assert.match(badge.className, /emerald-/);
  });

  test('renders warning amber badge when only warning alerts are present', () => {
    const warningGuardrail: PlaybookGuardrailAlert = {
      id: 'warn-1',
      severity: 'warning',
      category: 'rest-defence',
      title: 'High Line Exposure',
      detail: 'Slow center backs with a high line.',
    };
    render(
      <PreMatchDiagnosticsPanel
        synergyReport={makeSynergyReport([])}
        guardrails={[warningGuardrail]}
        avgFitPct={82}
      />,
    );
    const badge = screen.getByText('1 ALERT');
    assert.match(badge.className, /amber-/);
    assert.doesNotMatch(badge.className, /slate-800/);
  });

  test('renders critical rose badge when any contradiction or error alert is present', () => {
    render(
      <PreMatchDiagnosticsPanel
        synergyReport={makeSynergyReport([
          {
            id: 'contra-1',
            kind: 'contradiction',
            severity: 'warning',
            scope: 'In Possession',
            title: 'Counter-Press vs Regroup',
            detail: 'Conflicting transition instructions.',
            recommendation: 'Choose one transition trigger.',
          },
        ])}
        guardrails={[]}
        avgFitPct={74}
      />,
    );
    const badge = screen.getByText('1 ALERT');
    assert.match(badge.className, /rose-/);

    const rows = Array.from(document.querySelectorAll('tbody tr'));
    assert.ok(rows.length > 0);
    for (const tr of rows) {
      const rowHeaders = tr.querySelectorAll('th[scope="row"]');
      assert.equal(rowHeaders.length, 1);
      assert.match(rowHeaders[0]!.className, /\bfont-normal\b/);
      assert.match(rowHeaders[0]!.className, /\btext-left\b/);
    }
  });
});
