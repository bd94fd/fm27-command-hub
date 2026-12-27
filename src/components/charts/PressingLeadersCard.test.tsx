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
import type { PlayerRecord } from '../../types/fm27';
import { MISSING_VALUE } from '../../utils/formatting';
import { PressingLeadersCard } from './PressingLeadersCard';

function makePressingSquad(): PlayerRecord[] {
  return [
    makeComponentPlayer({
      id: 'press-high',
      name: 'Seppe Claes',
      position: 'DM',
      minutes: 900,
      pressuresAttempted: 180,
      pressuresPer90: 18.0,
      pressureSuccessPct: 44,
    }),
    makeComponentPlayer({
      id: 'press-mid',
      name: 'Milo Vermeulen',
      position: 'M (C)',
      minutes: 810,
      pressuresAttempted: 120,
      pressuresPer90: 13.3,
      pressureSuccessPct: 31,
    }),
    makeComponentPlayer({
      id: 'press-low',
      name: 'Sam Peeters',
      position: 'ST (C)',
      minutes: 720,
      pressuresAttempted: 72,
      pressuresPer90: 9.0,
      pressureSuccessPct: 20,
    }),
    makeComponentPlayer({
      id: 'press-null-pct',
      name: 'Yannick Bogaert',
      position: 'AM (R)',
      minutes: 540,
      pressuresAttempted: 36,
      pressuresPer90: 6.0,
      pressuresCompleted: undefined,
      pressureSuccessPct: undefined,
    }),
  ];
}

describe('R591 PressingLeadersCard behavioral DOM suite', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders empty state when no players have decoded pressing stats', () => {
    render(<PressingLeadersCard players={[makeComponentPlayer({ pressuresAttempted: 0 })]} />);

    assert.ok(screen.getByText(/No competitive pressing stats decoded yet/i));
    assert.ok(screen.queryByText(/Avg /i) === null);
  });

  test('R868: renders Fast Sync empty-state copy without claiming zero competitive matches or repeating Run Full Sync buttons', () => {
    render(
      <PressingLeadersCard
        players={[makeComponentPlayer({ pressuresAttempted: 0 })]}
        isFastSync={true}
      />,
    );

    assert.ok(screen.getByText(/Fast Sync skipped season match stats/i));
    assert.ok(screen.getByText(/Pressing stats were skipped during Fast Sync/i));
    assert.ok(screen.queryByText(/No competitive pressing stats decoded yet/i) === null);
    assert.ok(screen.queryByText(/play competitive matches on FM27/i) === null);
    assert.ok(screen.queryByRole('button', { name: /Run Full Sync/i }) === null);
  });

  test('renders ordered leaderboard, team average pills, bar tone thresholds, and clickable rows', () => {
    const selected: PlayerRecord[] = [];
    const players = makePressingSquad();
    const { container } = render(
      <PressingLeadersCard players={players} onSelectPlayer={(p) => selected.push(p)} />,
    );

    assert.ok(screen.getByText(/Avg \d+\.\d+\/90/));
    assert.ok(screen.getAllByText(/\d+% won/).length >= 4);

    const buttons = Array.from(container.querySelectorAll('button')).filter((btn) =>
      /Seppe Claes|Milo Vermeulen|Sam Peeters|Yannick Bogaert/.test(btn.textContent || ''),
    );
    assert.equal(buttons.length, 4);
    assert.match(buttons[0].textContent || '', /^1\.Seppe Claes/);
    assert.match(buttons[1].textContent || '', /^2\.Milo Vermeulen/);
    assert.match(buttons[2].textContent || '', /^3\.Sam Peeters/);
    assert.match(buttons[3].textContent || '', /^4\.Yannick Bogaert/);

    // Verify bar tones: >=40% emerald, 25-39% sky, <25% amber, null pct amber + MISSING_VALUE
    assert.ok(buttons[0].querySelector('.bg-emerald-500'));
    assert.ok(buttons[1].querySelector('.bg-sky-500'));
    assert.ok(buttons[2].querySelector('.bg-amber-500'));
    assert.ok(buttons[3].querySelector('.bg-amber-500'));
    assert.ok((buttons[3].textContent || '').includes(MISSING_VALUE));

    fireEvent.click(buttons[1]);
    assert.equal(selected.length, 1);
    assert.equal(selected[0].id, 'press-mid');
  });

  test('renders static non-button rows when onSelectPlayer is omitted', () => {
    const { container } = render(<PressingLeadersCard players={makePressingSquad()} />);

    const playerRowButtons = Array.from(container.querySelectorAll('button')).filter((btn) =>
      /Seppe Claes|Milo Vermeulen/.test(btn.textContent || ''),
    );
    assert.equal(playerRowButtons.length, 0);
    assert.ok(screen.getByText('Seppe Claes'));
    assert.ok(screen.getByText('Milo Vermeulen'));
  });
});
