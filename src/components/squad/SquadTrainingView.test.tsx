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
