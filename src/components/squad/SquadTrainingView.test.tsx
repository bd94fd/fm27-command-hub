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
} from '../../test/domTestHarness';
import { makeComponentPlayer } from '../../test/componentFixtures';
import { parseFm27TrainerSchedule } from '../../utils/trainingPlanner';
import { SquadTrainingView } from './SquadTrainingView';

describe('SquadTrainingView empty state Sample Club parity (R497)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders both import and Try Sample Club buttons when players is empty and invokes callbacks', () => {
    let importCalls = 0;
    let sampleClubCalls = 0;

    render(
      <SquadTrainingView
        players={[]}
        saveDate="--"
        upcomingFixtures={[]}
        onRequestImport={() => {
          importCalls += 1;
        }}
        onTrySampleClub={() => {
          sampleClubCalls += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Open Hub to import/i }));
    assert.equal(importCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Try Sample Club' }));
    assert.equal(sampleClubCalls, 1);
  });

  test('disables Try Sample Club button while isLoadingSampleClub is true', () => {
    let sampleClubCalls = 0;

    render(
      <SquadTrainingView
        players={[]}
        saveDate="--"
        upcomingFixtures={[]}
        onRequestImport={() => {}}
        onTrySampleClub={() => {
          sampleClubCalls += 1;
        }}
        isLoadingSampleClub
      />,
    );

    const loadingBtn = screen.getByRole('button', {
      name: 'Loading Sample Club…',
    }) as HTMLButtonElement;
    assert.equal(loadingBtn.disabled, true);
    fireEvent.click(loadingBtn);
    assert.equal(sampleClubCalls, 0);
  });
});

describe('SquadTrainingView mobile touch targets and slot header wrapping (R535)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('enforces 44px mobile touch targets on schedule controls and wraps mobile day-slot headers', () => {
    const csv = [
      'Day,Session 1,Session 2,Session 3',
      'Mon,Tactical Shadow Play,Attacking Movement,Recovery',
      'Tue,High Pressing,Finishing,Rest',
      'Wed,Match Preview,Attacking Corners,Rest',
      'Thu,Matchday vs Test FC,Rest,Rest',
      'Fri,Recovery,Match Review,Rest',
      'Sat,Ball Retention,Defensive Shape,Rest',
      'Sun,Rest,Rest,Rest',
    ].join('\n');
    const parsed = parseFm27TrainerSchedule(csv);
    assert.ok(parsed !== null, 'Sample training schedule CSV should parse cleanly');

    const { container } = render(
      <SquadTrainingView
        players={[makeComponentPlayer({ id: 'p-1', name: 'Test Player', position: 'MC' })]}
        saveDate="15/02/2027"
        upcomingFixtures={[]}
        importedSchedule={{
          days: parsed.days,
          sourceLabel: `${parsed.sourceLabel} (weekly.csv)`,
        }}
        onChangeImportedSchedule={() => {}}
      />,
    );

    const importLabel = container.querySelector('label[for="fm27-trainer-import"]');
    assert.ok(importLabel !== null, 'Import Schedule JSON/CSV label should render');
    assert.ok(importLabel.className.includes('min-h-[44px]'));
    assert.ok(importLabel.className.includes('desktop-shell:min-h-[38px]'));

    const resetAutoBtn = screen.getByRole('button', { name: /Reset Auto/i });
    assert.ok(resetAutoBtn.className.includes('min-h-[44px]'));
    assert.ok(resetAutoBtn.className.includes('desktop-shell:min-h-[38px]'));

    for (const slotLabel of ['Slot 1 (Morning)', 'Slot 2 (Afternoon)', 'Slot 3 (Extra / Rest)']) {
      const slotSpan = screen.getByText(slotLabel);
      const slotHeader = slotSpan.parentElement;
      assert.ok(slotHeader !== null, `${slotLabel} header container should exist`);
      assert.ok(slotHeader.className.includes('flex-wrap'));
      assert.ok(slotHeader.className.includes('gap-x-2'));
      assert.ok(slotHeader.className.includes('gap-y-0.5'));
    }
  });
});
