/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
} from '../test/domTestHarness';
import type { PlayerRecord } from '../types/fm27';
import type { BestXiLineup } from '../utils/bestXiPitch';
import type {
  GradedLoanedOutPlayer,
  GradedSquadPlayer,
  SeasonAwardCard,
} from '../utils/seasonRecapAwards';
import type { SeasonSpotlightScope } from '../utils/seasonPlayerCardExport';
import {
  SeasonPlayerSpotlightPanel,
  type SeasonPlayerSpotlightPanelProps,
} from './SeasonPlayerSpotlightPanel';

function makeSquadPlayer(
  id: string,
  name: string,
  overrides: Partial<GradedSquadPlayer> = {},
): GradedSquadPlayer {
  return {
    id,
    uid: Number(id.replace(/\D/g, '')) || 100,
    name,
    position: 'ST',
    positionGroup: 'FWD',
    age: 23,
    abilityStars: 4,
    potentialStars: 4.5,
    rating: 7.32,
    appearances: '28 (4)',
    minutes: 2540,
    goals: 19,
    assists: 7,
    xG: 16.4,
    onLoan: false,
    grade: 'A',
    score: 88,
    rationale: 'Clinical finisher who led the press across every league fixture.',
    ...overrides,
  };
}

function makeLoanee(
  uid: number,
  name: string,
  overrides: Partial<GradedLoanedOutPlayer> = {},
): GradedLoanedOutPlayer {
  return {
    uid,
    name,
    position: 'M (C)',
    positionGroup: 'MID',
    age: 19,
    abilityStars: 2.5,
    potentialStars: 4.5,
    rating: 6.95,
    appearances: '22 (3)',
    minutes: 1850,
    goals: 4,
    assists: 6,
    loanClub: 'KMSK Deinze',
    loanEnd: '30/06/2028',
    loanMonthsLeft: 1,
    grade: 'B',
    score: 76,
    rationale: 'Consistent starter on loan with strong ball progression.',
    ...overrides,
  };
}

const BEST_XI: BestXiLineup = {
  formation: '4-3-3 DM Wide',
  hasNewArrivals: false,
  newArrivalCount: 0,
  slots: [
    {
      slotId: 'ST',
      label: 'ST',
      x: 50,
      y: 15,
      uid: 101,
      name: 'Bram De Vries',
      shortName: 'De Vries',
      position: 'ST',
      rating: 7.32,
      minutes: 2540,
      goals: 19,
      assists: 7,
      isNewArrival: false,
    },
  ],
};

const AWARDS: SeasonAwardCard[] = [
  {
    id: 'pots',
    title: 'Player of the Season',
    playerId: 'p101',
    winnerName: 'Bram De Vries',
    position: 'ST',
    statHighlight: '7.32 Avg Rating',
    rationale: 'Standout league form.',
  },
];

function makeProps(
  overrides: Partial<SeasonPlayerSpotlightPanelProps> = {},
): SeasonPlayerSpotlightPanelProps {
  return {
    clubName: 'KVV Zelzate',
    saveDate: '20/05/2028',
    scope: 'squad',
    onScopeChange: () => {},
    squadPlayers: [
      makeSquadPlayer('p101', 'Bram De Vries', { grade: 'S', score: 94, onLoan: true }),
      makeSquadPlayer('p102', 'Niels Verheyen', {
        position: 'M (C)',
        grade: 'C',
        score: 64,
        rating: 6.72,
      }),
      makeSquadPlayer('p103', 'Joris Peeters', {
        position: 'D (C)',
        grade: 'D',
        score: 48,
        rating: null,
        xG: Number.NaN,
      }),
    ],
    totalSquadCount: 3,
    loanedOutPlayers: [
      makeLoanee(201, 'Tibo Maes'),
      makeLoanee(202, 'Senne Jacobs', { grade: 'A', score: 85, rating: 7.21 }),
    ],
    selectedSquadId: 'p101',
    selectedLoaneeUid: 201,
    onSelectSquadId: () => {},
    onSelectLoaneeUid: () => {},
    awards: AWARDS,
    bestXiLineup: BEST_XI,
    hasActiveSquadFilters: false,
    onResetSquadFilters: () => {},
    ...overrides,
  };
}

test('SeasonPlayerSpotlightPanel switches scopes, picks players, and steps via buttons and keyboard arrows', () => {
  const harness = createComponentTestHarness();
  try {
    const scopeChanges: SeasonSpotlightScope[] = [];
    const selectedSquad: string[] = [];
    const selectedLoanees: number[] = [];

    const { rerender } = render(
      <SeasonPlayerSpotlightPanel
        {...makeProps({
          onScopeChange: (s) => scopeChanges.push(s),
          onSelectSquadId: (id) => selectedSquad.push(id),
          onSelectLoaneeUid: (uid) => selectedLoanees.push(uid),
        })}
      />,
    );

    // Renders first squad player with awards, Best XI, and Loan In badge
    assert.ok(screen.getByRole('heading', { name: 'Bram De Vries' }));
    assert.ok(screen.getByText('Player of the Season'));
    assert.ok(screen.getByText('Best XI 4-3-3 DM Wide'));
    assert.ok(screen.getByText('Loan In'));
    assert.equal(screen.getByTestId('season-recap-spotlight-counter').textContent, '1 of 3');

    const prevBtn = screen.getByRole('button', { name: /Previous/i }) as HTMLButtonElement;
    const nextBtn = screen.getByRole('button', { name: /Next/i }) as HTMLButtonElement;
    assert.equal(prevBtn.disabled, true);
    assert.equal(nextBtn.disabled, false);

    // Step Next via button
    fireEvent.click(nextBtn);
    assert.deepEqual(selectedSquad, ['p102']);

    // Select via picker dropdown
    const picker = screen.getByLabelText('Select player in spotlight') as HTMLSelectElement;
    fireEvent.change(picker, { target: { value: 'p103' } });
    assert.deepEqual(selectedSquad, ['p102', 'p103']);

    // Keyboard ArrowRight on panel (not on select) steps forward; ArrowRight on select is ignored
    const root = screen.getByTestId('season-recap-player-spotlight');
    fireEvent.keyDown(picker, { key: 'ArrowRight' });
    assert.equal(selectedSquad.length, 2, 'ArrowRight on SELECT must be ignored');
    fireEvent.keyDown(root, { key: 'ArrowRight', ctrlKey: true });
    assert.equal(selectedSquad.length, 2, 'Ctrl+ArrowRight must be ignored');
    fireEvent.keyDown(root, { key: 'ArrowRight' });
    assert.deepEqual(selectedSquad, ['p102', 'p103', 'p102']);

    // Rerender at last squad player (grade D, null rating, NaN xG) and step back via ArrowLeft
    rerender(
      <SeasonPlayerSpotlightPanel
        {...makeProps({
          selectedSquadId: 'p103',
          onScopeChange: (s) => scopeChanges.push(s),
          onSelectSquadId: (id) => selectedSquad.push(id),
          onSelectLoaneeUid: (uid) => selectedLoanees.push(uid),
        })}
      />,
    );
    assert.equal(
      (screen.getByRole('button', { name: /Next/i }) as HTMLButtonElement).disabled,
      true,
    );
    fireEvent.keyDown(screen.getByTestId('season-recap-player-spotlight'), { key: 'ArrowLeft' });
    assert.equal(selectedSquad[selectedSquad.length - 1], 'p102');

    // Switch scope to Loaned Out
    fireEvent.click(screen.getByRole('button', { name: /Loaned Out \(2\)/i }));
    assert.deepEqual(scopeChanges, ['loaned_out']);

    // Render in loaned_out scope, verify loan details, picker, and stepping
    rerender(
      <SeasonPlayerSpotlightPanel
        {...makeProps({
          scope: 'loaned_out',
          onScopeChange: (s) => scopeChanges.push(s),
          onSelectSquadId: (id) => selectedSquad.push(id),
          onSelectLoaneeUid: (uid) => selectedLoanees.push(uid),
        })}
      />,
    );
    assert.ok(screen.getByTestId('season-recap-spotlight-loan-info'));
    assert.ok(screen.getByText('KMSK Deinze'));
    fireEvent.click(screen.getByRole('button', { name: /Next/i }));
    assert.deepEqual(selectedLoanees, [202]);

    const loaneePicker = screen.getByLabelText('Select player in spotlight') as HTMLSelectElement;
    fireEvent.change(loaneePicker, { target: { value: '202' } });
    assert.deepEqual(selectedLoanees, [202, 202]);
  } finally {
    harness.cleanup();
  }
});

test('SeasonPlayerSpotlightPanel handles filter notice, empty states, Fast Sync pending, full profile, and PNG export', async () => {
  const harness = createComponentTestHarness();
  try {
    let resetCalls = 0;
    let fullSyncCalls = 0;
    const openedProfiles: string[] = [];
    const scopeChanges: SeasonSpotlightScope[] = [];

    const fullProfile = { id: 'p101', name: 'Bram De Vries', position: 'ST' } as PlayerRecord;

    // 1. Filtered squad notice + Open Full Profile + PNG export (render fails cleanly in happy-dom without canvas 2d)
    const { rerender } = render(
      <SeasonPlayerSpotlightPanel
        {...makeProps({
          squadPlayers: [makeSquadPlayer('p101', 'Bram De Vries')],
          totalSquadCount: 5,
          hasActiveSquadFilters: true,
          onResetSquadFilters: () => {
            resetCalls += 1;
          },
          resolveFullProfile: () => fullProfile,
          onOpenFullProfile: (p) => openedProfiles.push(p.name),
        })}
      />,
    );

    assert.ok(screen.getByTestId('season-recap-spotlight-filter-notice'));
    fireEvent.click(screen.getByRole('button', { name: 'Reset squad filters' }));
    assert.equal(resetCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: /Open Full Profile/i }));
    assert.deepEqual(openedProfiles, ['Bram De Vries']);

    const exportBtn = screen.getByRole('button', { name: /Save Season Card PNG/i });
    fireEvent.click(exportBtn);
    await waitFor(() => {
      assert.equal(exportBtn.getAttribute('aria-busy'), 'false');
    });

    // 2. Empty filtered squad state with Reset + View Loaned Out switch
    rerender(
      <SeasonPlayerSpotlightPanel
        {...makeProps({
          squadPlayers: [],
          totalSquadCount: 5,
          hasActiveSquadFilters: true,
          onResetSquadFilters: () => {
            resetCalls += 1;
          },
          onScopeChange: (s) => scopeChanges.push(s),
        })}
      />,
    );
    assert.ok(screen.getByTestId('season-recap-spotlight-empty'));
    assert.ok(screen.getByText(/No squad players match your active Squad Grades filters/i));
    fireEvent.click(screen.getByRole('button', { name: 'Reset squad filters' }));
    assert.equal(resetCalls, 2);
    fireEvent.click(screen.getByRole('button', { name: /View Loaned Out \(2\)/i }));
    assert.deepEqual(scopeChanges, ['loaned_out']);

    // 3. Empty loaned-out state with View Active Squad switch
    rerender(
      <SeasonPlayerSpotlightPanel
        {...makeProps({
          scope: 'loaned_out',
          loanedOutPlayers: [],
          onScopeChange: (s) => scopeChanges.push(s),
        })}
      />,
    );
    assert.ok(screen.getByText(/No graded loaned-out players recorded/i));
    fireEvent.click(screen.getByRole('button', { name: /View Active Squad \(3\)/i }));
    assert.deepEqual(scopeChanges, ['loaned_out', 'squad']);

    // 4. Fast Sync pending state
    rerender(
      <SeasonPlayerSpotlightPanel
        {...makeProps({
          squadPlayers: [],
          totalSquadCount: 0,
          loanedOutPlayers: [],
          statsPending: true,
          onRequestFullSync: () => {
            fullSyncCalls += 1;
          },
        })}
      />,
    );
    assert.ok(screen.getByTestId('season-recap-spotlight-fast-sync-notice'));
    const fullSyncBtn = screen.queryByRole('button', { name: /Full Sync/i });
    if (fullSyncBtn) {
      fireEvent.click(fullSyncBtn);
      assert.equal(fullSyncCalls, 1);
    }
  } finally {
    harness.cleanup();
  }
});
