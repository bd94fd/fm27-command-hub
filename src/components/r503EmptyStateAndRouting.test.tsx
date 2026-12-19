/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentSquad } from '../test/componentFixtures';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { SquadAnalyticsTable } from './SquadAnalyticsTable';
import { RecruitmentWorkspace } from './RecruitmentWorkspace';
import { StaffDirectory } from './StaffDirectory';

describe('R503 empty-state chrome gating & Analyst import routing', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('SquadAnalyticsTable hides count pills and 5-tab bar when empty, and restores them when players load', () => {
    const squad = makeComponentSquad();
    const { container, rerender } = render(
      <CompareTrayProvider>
        <SquadAnalyticsTable players={[]} matches={[]} clubName="Awaiting .fm Save" />
      </CompareTrayProvider>,
    );

    // Empty state: heading + EmptyStatePanel visible, zeroed pills & 5 sub-tabs hidden
    assert.ok(screen.getByRole('heading', { level: 1 }));
    assert.equal(container.querySelector('[aria-label="Squad views"]'), null);
    assert.equal(screen.queryByText(/0 1st Team/), null);
    assert.equal(screen.queryByText(/0 Pool/), null);

    // Loaded state: pills and 5-tab bar restored
    rerender(
      <CompareTrayProvider>
        <SquadAnalyticsTable players={squad} matches={[]} clubName="KVV Zelzate" />
      </CompareTrayProvider>,
    );
    assert.ok(container.querySelector('[aria-label="Squad views"]'));
    assert.ok(screen.getByText(/1st Team/));
    assert.ok(screen.getByText(/Pool/));
  });

  test('RecruitmentWorkspace hides 3-tab bar when empty with no shortlists/targets, and restores it when a shortlist exists', () => {
    const baseProps = {
      cases: [],
      shortlists: [],
      players: [],
      staff: [],
      saveDate: '--',
      loansOut: null,
      wageSpend: '--',
      balance: '--',
      scoutedTargets: [],
      trackedTargets: [],
      onToggleTrackTarget: () => false,
      onAddCase: () => {},
      onUpdateCase: () => {},
      onDeleteCase: () => {},
      onCreateShortlist: () => {},
      onDeleteShortlist: () => {},
      onAddToShortlist: () => {},
      onRemoveFromShortlist: () => {},
      onSelectPlayer: () => {},
    };

    const { container, rerender } = render(
      <CompareTrayProvider>
        <RecruitmentWorkspace {...baseProps} />
      </CompareTrayProvider>,
    );
    assert.equal(container.querySelector('[aria-label="Transfers views"]'), null);

    // Having a saved shortlist keeps the 3-tab bar visible even with 0 players
    rerender(
      <CompareTrayProvider>
        <RecruitmentWorkspace
          {...baseProps}
          shortlists={[
            {
              id: 'sl-1',
              name: 'Summer Targets',
              description: '',
              createdAt: '2026-12-01T00:00:00.000Z',
              playerIds: [],
            },
          ]}
        />
      </CompareTrayProvider>,
    );
    assert.ok(container.querySelector('[aria-label="Transfers views"]'));
  });

  test('StaffDirectory omits StaffMetrics when staff is empty while keeping page heading and EmptyStatePanel', () => {
    render(<StaffDirectory staff={[]} saveDate="--" onSelectStaff={() => {}} />);
    assert.ok(screen.getByRole('heading', { level: 1, name: 'Backroom Staff' }));
    assert.equal(screen.queryByText('Total Staff'), null);
    assert.equal(screen.queryByText('Expiring Soon'), null);
  });

  test('AppMainContent wires onRequestImport to onSelectTab("sync", "analyst") across all five non-Hub tabs', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/shell/AppMainContent.tsx'),
      'utf8',
    );
    assert.match(
      source,
      /const handleRequestImport = useCallback\(\(\) => onSelectTab\('sync', 'analyst'\), \[onSelectTab\]\)/,
      'AppMainContent must define memoized handleRequestImport routing to sync/analyst',
    );
    const tabs = [
      'TacticalWarRoom',
      'SquadAnalyticsTable',
      'RecruitmentWorkspace',
      'StaffDirectory',
      'MatchLogArchive',
    ];
    for (const componentName of tabs) {
      const pattern = new RegExp(
        `<${componentName}[\\s\\S]{0,160}onRequestImport=\\{handleRequestImport\\}`,
      );
      assert.match(
        source,
        pattern,
        `${componentName} must wire onRequestImport to handleRequestImport`,
      );
    }
  });
});
