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
  waitFor,
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import {
  activateAndAssertFocusPreserved,
  assertFocusNotDroppedToBody,
} from '../test/focusPreservation';
import { makeComponentMatch } from '../test/componentFixtures';
import type { MatchLogEntry } from '../types/fm27';
import type { PostMatchDebriefData } from './MatchLogArchive';
import { MatchLogCard } from './MatchLogCard';
import { MISSING_VALUE } from '../utils/formatting';
import { PRIVACY_COPY } from '../utils/privacyCopy';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';

function makeDebrief(overrides: Partial<PostMatchDebriefData> = {}): PostMatchDebriefData {
  return {
    headlineVerdict: 'Clinical home control',
    xgAndExecutionAudit: '2.10 xG vs 0.70 xGA (+1.40)',
    source: 'Tactical Playbook',
    primaryTacticalFlaws: ['High line exposed once on transition'],
    subOptimalRoleCombinations: ['Channel Forward drifted wide'],
    inGameAdjustmentRecommendations: ['Drop defensive line to Standard after 75m'],
    accuracyWarnings: ['Shots on target estimated from summary'],
    sourceCitations: ['FM27 Tactical Guide', 'Match Engine Notes'],
    ...overrides,
  };
}

describe('MatchLogCard interactive handlers', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('opens inline editor, guards dirty cancel with Discard Changes, and resets draft values', async () => {
    const match = makeComponentMatch({
      opponent: 'RWDM',
      score: '2-1',
      formation: '4-3-3 DM Wide',
    });
    const updates: MatchLogEntry[] = [];

    render(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={false}
        onToggleDebrief={() => {}}
        debrief={null}
        hasAiDebrief={false}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
        onUpdateMatch={(updated) => updates.push(updated)}
        formationSuggestions={['4-3-3 DM Wide', '4-2-3-1 DM AM Wide']}
      />,
    );

    const editButtons = screen.getAllByRole('button', { name: /Edit/i });
    assert.ok(editButtons.length > 0);
    assert.equal(editButtons[0].getAttribute('aria-expanded'), 'false');

    // Clean cancel closes immediately in one click
    fireEvent.click(editButtons[0]);
    const cleanForm = harness.document.querySelector('form[data-purpose="inline-edit-panel"]');
    assert.ok(cleanForm, 'Expected inline edit form to open');
    assert.equal(editButtons[0].getAttribute('aria-expanded'), 'true');
    fireEvent.click(within(cleanForm as HTMLElement).getByRole('button', { name: 'Cancel' }));
    assert.equal(harness.document.querySelector('form[data-purpose="inline-edit-panel"]'), null);

    // Reopen, dirty the draft, then verify Cancel arms inline confirmation
    fireEvent.click(editButtons[0]);
    const form = harness.document.querySelector('form[data-purpose="inline-edit-panel"]');
    assert.ok(form, 'Expected inline edit form to reopen');

    const opponentInput = within(form as HTMLElement).getByLabelText(
      'Opponent',
    ) as HTMLInputElement;
    fireEvent.change(opponentInput, { target: { value: 'Temporary FC' } });
    assert.equal(opponentInput.value, 'Temporary FC');

    const cancelBtn = within(form as HTMLElement).getByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelBtn);
    assert.ok(
      harness.document.querySelector('form[data-purpose="inline-edit-panel"]'),
      'Dirty form must stay open until discard is confirmed',
    );
    assert.ok(within(form as HTMLElement).getByRole('button', { name: 'Discard Changes' }));
    assert.ok(within(form as HTMLElement).getByRole('button', { name: 'Keep Editing' }));

    // Confirm discard closes form and drops edits
    fireEvent.click(within(form as HTMLElement).getByRole('button', { name: 'Discard Changes' }));
    assert.equal(harness.document.querySelector('form[data-purpose="inline-edit-panel"]'), null);
    assert.equal(updates.length, 0);

    // Reopen and verify draft was reset back to original opponent
    fireEvent.click(editButtons[0]);
    const reopenedForm = harness.document.querySelector('form[data-purpose="inline-edit-panel"]');
    assert.ok(reopenedForm);
    const reopenedOpponent = within(reopenedForm as HTMLElement).getByLabelText(
      'Opponent',
    ) as HTMLInputElement;
    assert.equal(reopenedOpponent.value, 'RWDM');
    await harness.flushMicrotasks(5);
  });

  test('R695: guards Close Edit, supports Keep Editing and Escape, disarms on revert-to-clean, and resets on session reset', async () => {
    const match = makeComponentMatch({
      opponent: 'RWDM',
      score: '2-1',
      formation: '4-3-3 DM Wide',
    });

    const { rerender } = render(
      <WorkspaceSessionProvider clubKey="club:kvv-zelzate" isDemoMode={false} sessionResetNonce={0}>
        <MatchLogCard
          match={match}
          seasonLabel="2026/27"
          compBucket="league"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={() => {}}
        />
      </WorkspaceSessionProvider>,
    );

    const editBtn = screen.getAllByRole('button', { name: /^Edit$/i })[0];
    fireEvent.click(editBtn);
    const form = harness.document.querySelector(
      'form[data-purpose="inline-edit-panel"]',
    ) as HTMLElement;
    assert.ok(form);

    // Mutate score and click Close Edit -> arms inline confirm
    fireEvent.change(within(form).getByLabelText('Score'), { target: { value: '3-0' } });
    fireEvent.click(screen.getByRole('button', { name: /Close Edit/i }));
    assert.ok(within(form).getByRole('button', { name: 'Discard Changes' }));

    // Keep Editing disarms without losing edits
    fireEvent.click(within(form).getByRole('button', { name: 'Keep Editing' }));
    assert.equal(within(form).queryByRole('button', { name: 'Discard Changes' }), null);
    assert.equal((within(form).getByLabelText('Score') as HTMLInputElement).value, '3-0');

    // Escape disarms without losing edits
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    assert.ok(within(form).getByRole('button', { name: 'Discard Changes' }));
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(within(form).queryByRole('button', { name: 'Discard Changes' }), null);
    assert.equal((within(form).getByLabelText('Score') as HTMLInputElement).value, '3-0');

    // Reverting back to clean disarms silently
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    assert.ok(within(form).getByRole('button', { name: 'Discard Changes' }));
    fireEvent.change(within(form).getByLabelText('Score'), { target: { value: '2-1' } });
    assert.equal(within(form).queryByRole('button', { name: 'Discard Changes' }), null);

    // Dirty again, arm confirm, then trigger sessionResetNonce -> closes and disarms silently
    fireEvent.change(within(form).getByLabelText('Shots For'), { target: { value: '20 (9)' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    assert.ok(within(form).getByRole('button', { name: 'Discard Changes' }));

    rerender(
      <WorkspaceSessionProvider clubKey="club:kvv-zelzate" isDemoMode={false} sessionResetNonce={1}>
        <MatchLogCard
          match={match}
          seasonLabel="2026/27"
          compBucket="league"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={() => {}}
        />
      </WorkspaceSessionProvider>,
    );
    assert.equal(harness.document.querySelector('form[data-purpose="inline-edit-panel"]'), null);
    await harness.flushMicrotasks(5);
  });

  test('saves edited match details with decimals, zero, and normalized formation', async () => {
    const match = makeComponentMatch({
      opponent: 'RWDM',
      venue: 'H',
      result: 'W',
      score: '2-1',
      xGFor: 2.1,
      xGAgainst: 0.7,
      possession: 56,
      passCompletion: 84,
      shotsFor: '15 (7)',
      shotsAgainst: '6 (2)',
    });
    const updates: MatchLogEntry[] = [];

    render(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="cup"
        isDebriefOpen={false}
        onToggleDebrief={() => {}}
        debrief={null}
        hasAiDebrief={false}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
        onUpdateMatch={(updated) => updates.push(updated)}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: /Edit/i })[0]);
    const form = harness.document.querySelector(
      'form[data-purpose="inline-edit-panel"]',
    ) as HTMLElement;
    assert.ok(form);

    fireEvent.change(within(form).getByLabelText('Opponent'), {
      target: { value: '  Club NXT  ' },
    });
    fireEvent.change(within(form).getByLabelText('Score'), {
      target: { value: ' 0 - 0 ' },
    });
    fireEvent.change(within(form).getByLabelText('Venue'), {
      target: { value: 'A' },
    });
    fireEvent.change(within(form).getByLabelText('Result'), {
      target: { value: 'D' },
    });
    fireEvent.change(within(form).getByLabelText('Formation'), {
      target: { value: '  4-2-3-1 DM AM Wide  ' },
    });
    fireEvent.change(within(form).getByLabelText('xG For'), {
      target: { value: '0' },
    });
    fireEvent.change(within(form).getByLabelText('xG Against'), {
      target: { value: '1.35' },
    });
    fireEvent.change(within(form).getByLabelText('Possession %'), {
      target: { value: '51.5' },
    });
    fireEvent.change(within(form).getByLabelText('Pass Acc. %'), {
      target: { value: '0' },
    });
    fireEvent.change(within(form).getByLabelText('Shots For'), {
      target: { value: ' 8 (3) ' },
    });
    fireEvent.change(within(form).getByLabelText('Shots Against'), {
      target: { value: ' 9 (4) ' },
    });

    fireEvent.submit(form);

    assert.equal(updates.length, 1);
    const saved = updates[0];
    assert.equal(saved.opponent, 'Club NXT');
    assert.equal(saved.score, '0 - 0');
    assert.equal(saved.venue, 'A');
    assert.equal(saved.result, 'D');
    assert.equal(saved.formation, '4-2-3-1 DM AM Wide');
    assert.equal(saved.xGFor, 0);
    assert.equal(saved.xGAgainst, 1.35);
    assert.equal(saved.possession, 51.5);
    assert.equal(saved.passCompletion, 0);
    assert.equal(saved.shotsFor, '8 (3)');
    assert.equal(saved.shotsAgainst, '9 (4)');
    assert.equal(harness.document.querySelector('form[data-purpose="inline-edit-panel"]'), null);
    await harness.flushMicrotasks(5);
  });

  test('parseOptionalNumber converts blank/negative to null, keeps opponent/score fallbacks, and clears formation', async () => {
    const match = makeComponentMatch({
      opponent: 'Lommel SK',
      score: '1-2',
      result: 'L',
      venue: 'A',
      formation: '4-3-3 DM Wide',
      xGFor: 1.2,
      xGAgainst: 1.8,
      possession: 48,
      passCompletion: 80,
      shotsFor: '10 (4)',
      shotsAgainst: '12 (5)',
    });
    const updates: MatchLogEntry[] = [];

    render(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="friendly"
        isDebriefOpen={false}
        onToggleDebrief={() => {}}
        debrief={null}
        hasAiDebrief={false}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
        onUpdateMatch={(updated) => updates.push(updated)}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: /Edit/i })[0]);
    const form = harness.document.querySelector(
      'form[data-purpose="inline-edit-panel"]',
    ) as HTMLElement;

    // Whitespace-only opponent & score should fall back to original values
    fireEvent.change(within(form).getByLabelText('Opponent'), { target: { value: '   ' } });
    fireEvent.change(within(form).getByLabelText('Score'), { target: { value: '  ' } });
    fireEvent.change(within(form).getByLabelText('Result'), { target: { value: 'L' } });
    // Blank formation should delete formation property
    fireEvent.change(within(form).getByLabelText('Formation'), { target: { value: '   ' } });
    // Negative and blank numbers should become null
    fireEvent.change(within(form).getByLabelText('xG For'), { target: { value: '-0.5' } });
    fireEvent.change(within(form).getByLabelText('xG Against'), { target: { value: '' } });
    fireEvent.change(within(form).getByLabelText('Possession %'), { target: { value: '-10' } });
    fireEvent.change(within(form).getByLabelText('Pass Acc. %'), { target: { value: '   ' } });
    fireEvent.change(within(form).getByLabelText('Shots For'), { target: { value: '  ' } });
    fireEvent.change(within(form).getByLabelText('Shots Against'), { target: { value: '' } });

    fireEvent.submit(form);

    assert.equal(updates.length, 1);
    const saved = updates[0];
    assert.equal(saved.opponent, 'Lommel SK');
    assert.equal(saved.score, '1-2');
    assert.equal(saved.xGFor, null);
    assert.equal(saved.xGAgainst, null);
    assert.equal(saved.possession, null);
    assert.equal(saved.passCompletion, null);
    assert.equal(saved.shotsFor, MISSING_VALUE);
    assert.equal(saved.shotsAgainst, MISSING_VALUE);
    assert.equal('formation' in saved, false);
    await harness.flushMicrotasks(5);
  });

  test('triggers delete callback, debrief disclosure toggle, and AI debrief retry/dismiss paths', async () => {
    const match = makeComponentMatch({ id: 'match-42' });
    const deletedIds: string[] = [];
    let debriefToggles = 0;
    let aiRequests = 0;
    let aiDismissals = 0;

    render(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={true}
        onToggleDebrief={() => {
          debriefToggles += 1;
        }}
        debrief={makeDebrief()}
        hasAiDebrief={false}
        isLoadingAi={false}
        aiError="Analyst service rate-limited"
        onRequestAiDebrief={() => {
          aiRequests += 1;
        }}
        onDismissAiError={() => {
          aiDismissals += 1;
        }}
        onUpdateMatch={() => {}}
        onDeleteMatch={(id) => deletedIds.push(id)}
      />,
    );

    // Delete buttons (mobile + desktop)
    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' });
    fireEvent.click(deleteButtons[0]);
    fireEvent.click(deleteButtons[deleteButtons.length - 1]);
    assert.deepEqual(deletedIds, ['match-42', 'match-42']);

    // Debrief disclosure toggle
    const hideButtons = screen.getAllByRole('button', { name: /Hide/i });
    fireEvent.click(hideButtons[0]);
    assert.equal(debriefToggles, 1);

    // Debrief panel content, accuracy warning, and citations (lazy-loaded via Suspense)
    assert.ok(await screen.findByText('Clinical home control'));
    assert.ok(screen.getByText(/Shots on target estimated from summary/));
    assert.ok(screen.getByText('FM27 Tactical Guide'));

    // Deep AI Debrief button
    fireEvent.click(screen.getByRole('button', { name: 'Deep AI Debrief' }));
    assert.equal(aiRequests, 1);

    // AI error banner Retry + Dismiss
    assert.ok(screen.getByText('Analyst service rate-limited'));
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    assert.equal(aiRequests, 2);

    fireEvent.click(screen.getByRole('button', { name: /Dismiss/i }));
    assert.equal(aiDismissals, 1);
    await harness.flushMicrotasks(5);
  });

  test('renders no-metrics fallback row and allows editing/deleting/debriefing when stats are unavailable', async () => {
    const match = makeComponentMatch({
      id: 'match-no-metrics',
      date: '14/09/2026',
      xGFor: null,
      xGAgainst: null,
      possession: null,
      passCompletion: null,
      shotsFor: '—',
      shotsAgainst: '—',
      result: 'D',
      score: '1-1',
      competition: 'Belgian Cup',
    });
    const deletedIds: string[] = [];
    let debriefToggles = 0;

    render(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="cup"
        isDebriefOpen={false}
        onToggleDebrief={() => {
          debriefToggles += 1;
        }}
        debrief={null}
        hasAiDebrief={true}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
        onUpdateMatch={() => {}}
        onDeleteMatch={(id) => deletedIds.push(id)}
      />,
    );

    assert.ok(screen.getByText('2026-09-14'));
    assert.equal(screen.queryByText('14/09/2026'), null);
    assert.ok(screen.getByText('Scoreline recorded · Detailed stats unavailable in save'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    assert.deepEqual(deletedIds, ['match-no-metrics']);

    fireEvent.click(screen.getAllByRole('button', { name: /Debrief/i })[0]);
    assert.equal(debriefToggles, 1);

    fireEvent.click(screen.getAllByRole('button', { name: /Edit/i })[0]);
    assert.ok(harness.document.querySelector('form[data-purpose="inline-edit-panel"]'));
    await harness.flushMicrotasks(5);
  });

  test('R703: desktop stat tile values (xG Battle, Shots, Possession, Pass Acc.) render at text-base with strong ink and never text-xs', async () => {
    const match = makeComponentMatch({
      opponent: 'Nottingham Forest',
      score: '2-0',
      xGFor: 2.15,
      xGAgainst: 0.64,
      shotsFor: '18 (7)',
      shotsAgainst: '6 (2)',
      possession: 61,
      passCompletion: 88,
    });

    render(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={false}
        onToggleDebrief={() => {}}
        debrief={null}
        hasAiDebrief={false}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
      />,
    );

    for (const label of ['xG Battle', 'Shots', 'Possession', 'Pass Acc.']) {
      const labelEl = screen.getByText(label);
      const tile = labelEl.parentElement as HTMLElement | null;
      assert.ok(tile, `Expected parent tile for ${label}`);
      const valueEl = labelEl.nextElementSibling as HTMLElement | null;
      assert.ok(valueEl, `Expected value element next to ${label}`);
      const cls = valueEl.className;
      assert.ok(
        /\b(?:text-sm|text-base)\b/.test(cls),
        `Expected ${label} value to use text-sm or text-base, got: ${cls}`,
      );
      assert.ok(
        !/\btext-xs\b/.test(cls),
        `Expected ${label} value not to use text-xs, got: ${cls}`,
      );
      assert.ok(
        cls.includes('text-white'),
        `Expected ${label} value to use strong value ink (text-white), got: ${cls}`,
      );
    }
    await harness.flushMicrotasks(5);
  });

  test('R830: renders inline Markdown across all five Match Debrief fields without leaking raw punctuation and shows accuracyWarnings banner', async () => {
    const match = makeComponentMatch({ id: 'm-r830-md' });
    const { container } = render(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={true}
        onToggleDebrief={() => {}}
        debrief={{
          headlineVerdict: '**Clinical** win via *late* pressing [Hub · Matches]',
          xgAndExecutionAudit: 'Logged `2.14` xG vs ~~0.90~~ baseline',
          primaryTacticalFlaws: ['Slow __right-flank__ recovery [Matches · Archive]'],
          subOptimalRoleCombinations: ['Pair `Inside Forward` with _Tracking Winger_'],
          inGameAdjustmentRecommendations: [
            'Review [Tactical Guide](https://example.com/guide) before next match',
          ],
          accuracyWarnings: [
            'Mentioned retired FM24 role "Mezzala" — use an authentic FM27 IP/OOP role instead.',
          ],
          source: 'Tactical Analyst',
        }}
        hasAiDebrief={true}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
      />,
    );

    const strongTexts = Array.from(container.querySelectorAll('strong')).map(
      (el) => el.textContent,
    );
    assert.ok(strongTexts.includes('Clinical'));
    assert.ok(strongTexts.includes('right-flank'));
    assert.equal(container.querySelector('del')?.textContent, '0.90');
    assert.ok(container.querySelector('code'));
    const link = container.querySelector('a');
    assert.equal(link?.getAttribute('href'), 'https://example.com/guide');
    assert.equal(link?.getAttribute('target'), '_blank');
    assert.equal(link?.getAttribute('rel'), 'noopener noreferrer');
    const text = container.textContent ?? '';
    assert.ok(!text.includes('**Clinical**'));
    assert.ok(!text.includes('~~0.90~~'));
    assert.ok(!text.includes('__right-flank__'));
    assert.ok(!text.includes('[Hub · Matches]'));
    assert.match(text, /Notice:.*Mezzala/);
    await harness.flushMicrotasks(5);
  });

  test('R882: inline Manager Note quick-edit adds, updates, clears, cancels on Escape, enforces 160-char limit, and syncs with MatchEditDraft', async () => {
    const saved: MatchLogEntry[] = [];
    const baseMatch = makeComponentMatch({ id: 'match-note-ui', managerNote: undefined });

    const { rerender } = render(
      <MatchLogCard
        match={baseMatch}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={false}
        onToggleDebrief={() => {}}
        debrief={null}
        hasAiDebrief={false}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
        onUpdateMatch={(updated) => saved.push(updated)}
      />,
    );

    // Initially prompts to add a one-line takeaway
    const addBtn = screen.getByRole('button', { name: 'Add Note' });
    fireEvent.click(addBtn);

    const quickInput = screen.getByRole('textbox', { name: 'Manager Note' }) as HTMLInputElement;
    assert.equal(quickInput.maxLength, 160);
    fireEvent.change(quickInput, {
      target: { value: '  Inverted RB shut down their left half-space after 60m sub.  ' },
    });
    // Cancel via Escape does not save
    fireEvent.keyDown(quickInput, { key: 'Escape' });
    assert.equal(saved.length, 0);

    // Re-open and save
    fireEvent.click(screen.getByRole('button', { name: 'Add Note' }));
    const quickInput2 = screen.getByRole('textbox', { name: 'Manager Note' });
    fireEvent.change(quickInput2, {
      target: { value: 'Inverted RB shut down their left half-space after 60m sub.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    assert.equal(saved.length, 1);
    assert.equal(
      saved[0].managerNote,
      'Inverted RB shut down their left half-space after 60m sub.',
    );

    // Rerender with saved note -> displays read state with Edit Note button
    rerender(
      <MatchLogCard
        match={saved[0]}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={false}
        onToggleDebrief={() => {}}
        debrief={null}
        hasAiDebrief={false}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
        onUpdateMatch={(updated) => saved.push(updated)}
      />,
    );
    assert.ok(
      screen.getByText('Inverted RB shut down their left half-space after 60m sub.'),
      'Expected saved manager note to display on card',
    );

    // Clear note via quick-edit removes managerNote property
    fireEvent.click(screen.getByRole('button', { name: 'Edit Note' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Manager Note' }), {
      target: { value: '   ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    assert.equal(saved.length, 2);
    assert.equal(saved[1].managerNote, undefined);

    // Full MatchEditDraft edit form also edits and saves managerNote
    const editButtons = screen.getAllByRole('button', { name: 'Edit' });
    fireEvent.click(editButtons[0]);
    const form = harness.document.querySelector('form[data-purpose="inline-edit-panel"]');
    assert.ok(form, 'Expected full inline edit form to open');
    const draftNoteInput = form.querySelector(
      'input[placeholder*="One-line tactical takeaway"]',
    ) as HTMLInputElement | null;
    assert.ok(draftNoteInput, 'Expected Manager Note input inside MatchEditDraft form');
    fireEvent.change(draftNoteInput, { target: { value: 'Pressed their CBs aggressively.' } });
    fireEvent.submit(form);

    assert.equal(saved.length, 3);
    assert.equal(saved[2].managerNote, 'Pressed their CBs aggressively.');

    // Read-only card (without onUpdateMatch) shows existing note without Edit Note button
    rerender(
      <MatchLogCard
        match={saved[2]}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={false}
        onToggleDebrief={() => {}}
        debrief={null}
        hasAiDebrief={false}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
      />,
    );
    assert.ok(screen.getByText('Pressed their CBs aggressively.'));
    assert.equal(screen.queryByRole('button', { name: 'Edit Note' }), null);
    await harness.flushMicrotasks(5);
  });

  test('defers MatchLogDebriefPanel until expanded and renders markdown, warnings, and citations on open', async () => {
    const match = makeComponentMatch({ id: 'match-lazy-debrief' });
    const debrief = makeDebrief({
      headlineVerdict: 'Dominant **pressing** win',
      accuracyWarnings: ['Check opposition xG'],
      sourceCitations: ['FM27 Tactical Guide'],
    });

    const { rerender } = render(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={false}
        onToggleDebrief={() => {}}
        debrief={debrief}
        hasAiDebrief={true}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
      />,
    );

    assert.equal(screen.queryByText(/Primary Tactical Flaws/), null);
    assert.equal(screen.queryByText('FM27 Tactical Guide'), null);

    rerender(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={true}
        onToggleDebrief={() => {}}
        debrief={debrief}
        hasAiDebrief={true}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
      />,
    );

    assert.ok(await screen.findByText('Primary Tactical Flaws'));
    assert.ok(screen.getByText(/Check opposition xG/));
    assert.ok(screen.getByText('FM27 Tactical Guide'));
    assert.equal(
      screen.queryByText(PRIVACY_COPY.matchDebriefCloudNotice),
      null,
      'Match debrief cloud notice must stay hidden once AI debrief is already generated',
    );
    await harness.flushMicrotasks(5);
  });

  test('renders inline cloud AI disclosure in MatchLogDebriefPanel while Deep AI Debrief is visible and triggers in one click', async () => {
    const match = makeComponentMatch({ id: 'match-cloud-notice' });
    const debrief = makeDebrief({ headlineVerdict: 'Tight away draw' });
    let requestedCount = 0;

    const { rerender } = render(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={true}
        onToggleDebrief={() => {}}
        debrief={debrief}
        hasAiDebrief={false}
        isLoadingAi={false}
        onRequestAiDebrief={() => {
          requestedCount += 1;
        }}
      />,
    );

    assert.ok(
      await screen.findByText(PRIVACY_COPY.matchDebriefCloudNotice),
      'Expected inline Match Debrief cloud notice whenever Deep AI Debrief button is visible',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Deep AI Debrief' }));
    assert.equal(requestedCount, 1, 'Deep AI Debrief must remain one-click without blocking modal');

    rerender(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={true}
        onToggleDebrief={() => {}}
        debrief={debrief}
        hasAiDebrief={true}
        isLoadingAi={false}
        onRequestAiDebrief={() => {
          requestedCount += 1;
        }}
      />,
    );

    assert.equal(screen.queryByText(PRIVACY_COPY.matchDebriefCloudNotice), null);
    await harness.flushMicrotasks(5);
  });

  test('R905: emits match_log_manager_note_updated across quick_note and edit_form only on note changes without leaking note text', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r905_match_log_notes' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const match = makeComponentMatch({
      id: 'r905-note-match',
      opponent: 'RWDM',
      score: '2-1',
    });
    const saved: MatchLogEntry[] = [];

    try {
      const { rerender } = render(
        <MatchLogCard
          match={match}
          seasonLabel="2026/27"
          compBucket="league"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={(updated) => saved.push(updated)}
        />,
      );

      // 1. Add medium note via quick_note (40-99 chars)
      fireEvent.click(screen.getByRole('button', { name: 'Add Note' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Manager Note' }), {
        target: { value: 'Secret tactical note: inverted RB shut down their left wing.' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      assert.equal(saved.length, 1);

      rerender(
        <MatchLogCard
          match={saved[0]}
          seasonLabel="2026/27"
          compBucket="league"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={(updated) => saved.push(updated)}
        />,
      );

      // 2. Save a non-note edit in edit_form (unchanged note) -> must NOT emit
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
      const formUnchanged = harness.document.querySelector(
        'form[data-purpose="inline-edit-panel"]',
      ) as HTMLElement;
      fireEvent.change(within(formUnchanged).getByLabelText('Opponent'), {
        target: { value: 'Club Brugge' },
      });
      fireEvent.submit(formUnchanged);
      assert.equal(saved.length, 2);

      // 3. Clear note via quick_note
      fireEvent.click(screen.getByRole('button', { name: 'Edit Note' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Manager Note' }), {
        target: { value: '   ' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      assert.equal(saved.length, 3);

      rerender(
        <MatchLogCard
          match={saved[2]}
          seasonLabel="2026/27"
          compBucket="league"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={(updated) => saved.push(updated)}
        />,
      );

      // 4. Save a long note via edit_form (>= 100 chars)
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
      const formLong = harness.document.querySelector(
        'form[data-purpose="inline-edit-panel"]',
      ) as HTMLElement;
      const draftNoteInput = formLong.querySelector(
        'input[placeholder*="One-line tactical takeaway"]',
      ) as HTMLInputElement;
      const longNote =
        'Private note over one hundred characters describing how our double pivot screened their striker and controlled transitions.';
      fireEvent.change(draftNoteInput, { target: { value: longNote } });
      fireEvent.submit(formLong);

      // 5. Save a short note via quick_note (< 40 chars)
      rerender(
        <MatchLogCard
          match={saved[3]}
          seasonLabel="2026/27"
          compBucket="league"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={(updated) => saved.push(updated)}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Edit Note' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Manager Note' }), {
        target: { value: 'Short note' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      const noteEvents = captured.filter(
        (entry) => entry.event === 'match_log_manager_note_updated',
      );
      assert.deepEqual(
        noteEvents.map((entry) => entry.properties),
        [
          {
            app_version: '1.0.0',
            action: 'saved',
            surface: 'quick_note',
            had_existing_note: false,
            note_length_bucket: 'medium',
          },
          {
            app_version: '1.0.0',
            action: 'cleared',
            surface: 'quick_note',
            had_existing_note: true,
            note_length_bucket: 'empty',
          },
          {
            app_version: '1.0.0',
            action: 'saved',
            surface: 'edit_form',
            had_existing_note: false,
            note_length_bucket: 'long',
          },
          {
            app_version: '1.0.0',
            action: 'saved',
            surface: 'quick_note',
            had_existing_note: true,
            note_length_bucket: 'short',
          },
        ],
      );

      const serialized = JSON.stringify(noteEvents);
      assert.equal(serialized.includes('Secret tactical note'), false);
      assert.equal(serialized.includes('Private note'), false);
      assert.equal(serialized.includes('Short note'), false);
      await harness.flushMicrotasks(5);
    } finally {
      resetTelemetryStateForTests();
    }
  });

  test('stacks manager note forms and strips vertically on mobile, uses single-column edit grid with min-w-0 labels, and wraps debrief header and audit cards', async () => {
    const match = makeComponentMatch({
      id: 'match-mobile-reflow',
      managerNote:
        'Switched to mid-block after 65m to protect the lead against counter-pressing transitions.',
    });
    const debrief = makeDebrief({
      source: 'Tactical Playbook',
      headlineVerdict: 'Controlled mid-block win',
      primaryTacticalFlaws: ['Superlongunbrokenflawtokenoverridingnarrowcardwidth'],
      subOptimalRoleCombinations: ['InvertedWingbackPlusMezzalaOverlap'],
      inGameAdjustmentRecommendations: ['DropLineOfEngagementAndTightenRestDefense'],
      sourceCitations: ['FM27 Tactical Playbook — Mid-Block Transitions'],
    });

    render(
      <MatchLogCard
        match={match}
        seasonLabel="2026/27"
        compBucket="league"
        isDebriefOpen={true}
        onToggleDebrief={() => {}}
        debrief={debrief}
        hasAiDebrief={false}
        isLoadingAi={false}
        onRequestAiDebrief={() => {}}
        onUpdateMatch={() => {}}
      />,
    );

    // 1. Read-state Manager Note strip stacks vertically on mobile and wraps text
    const noteStrip = harness.document.querySelector('[data-purpose="manager-note-strip"]');
    assert.ok(noteStrip, 'Expected manager-note-strip');
    assert.match(noteStrip.className, /\bflex-col\b/);
    assert.match(noteStrip.className, /\bsm:flex-row\b/);
    const noteText = screen.getByText(match.managerNote ?? '');
    assert.match(noteText.className, /\bbreak-words\b/);
    assert.match(noteText.className, /\bsm:truncate\b/);
    const editNoteBtn = screen.getByRole('button', { name: 'Edit Note' });
    assert.match(editNoteBtn.className, /\bself-end\b/);
    assert.match(editNoteBtn.className, /\bsm:self-auto\b/);
    assert.match(editNoteBtn.className, /\bmin-h-\[44px\]/);

    // 2. Inline quick-edit Manager Note form stacks input full-width with wrapping right-aligned actions
    fireEvent.click(editNoteBtn);
    const quickForm = harness.document.querySelector(
      'form[data-purpose="inline-manager-note-form"]',
    );
    assert.ok(quickForm, 'Expected inline-manager-note-form');
    assert.match(quickForm.className, /\bflex-col\b/);
    assert.match(quickForm.className, /\bsm:flex-row\b/);
    const quickInput = screen.getByRole('textbox', { name: 'Manager Note' });
    assert.match(quickInput.className, /\bw-full\b/);
    assert.match(quickInput.className, /\bsm:flex-1\b/);
    assert.match(quickInput.className, /\bmin-w-0\b/);
    assert.match(quickInput.className, /\bmin-h-\[44px\]/);
    assert.match(quickInput.className, /\bdesktop-shell:min-h-\[36px\]/);
    const quickCancelBtn = screen.getByRole('button', { name: 'Cancel' });
    assert.match(quickCancelBtn.className, /\bmin-h-\[44px\]/);
    assert.match(quickCancelBtn.className, /\bdesktop-shell:min-h-\[36px\]/);
    assert.match(quickCancelBtn.className, /\bpy-1\.5\b/);
    assert.match(quickCancelBtn.className, /\brounded-lg\b/);
    const quickActionsRow = quickCancelBtn.parentElement;
    assert.ok(quickActionsRow, 'Expected quick-note actions row');
    assert.match(quickActionsRow.className, /\bflex-wrap\b/);
    assert.match(quickActionsRow.className, /\bjustify-end\b/);
    assert.match(quickActionsRow.className, /\bsm:shrink-0\b/);
    assert.doesNotMatch(quickActionsRow.className, /(?<![a-z]:)shrink-0/);
    fireEvent.click(quickCancelBtn);

    // 3. Edit Match Details form uses single-column mobile grid, min-w-0 on all labels, and safe mobile spans
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    const editPanel = harness.document.querySelector('form[data-purpose="inline-edit-panel"]');
    assert.ok(editPanel, 'Expected inline-edit-panel');
    const editGrid = editPanel.querySelector('div.grid');
    assert.ok(editGrid, 'Expected edit fields grid');
    assert.match(editGrid.className, /\bgrid-cols-1\b/);
    assert.match(editGrid.className, /\bsm:grid-cols-3\b/);
    assert.match(editGrid.className, /\blg:grid-cols-5\b/);
    assert.doesNotMatch(editGrid.className, /\bgrid-cols-2\b/);

    const labels = Array.from(editGrid.querySelectorAll('label'));
    assert.equal(labels.length, 12, 'Expected 12 edit field labels');
    for (const label of labels) {
      assert.match(
        label.className,
        /\bmin-w-0\b/,
        `Expected min-w-0 on edit label: ${label.textContent}`,
      );
      assert.doesNotMatch(
        label.className,
        /\bcol-span-2\b/,
        'Mobile grid-cols-1 must not use col-span-2',
      );
    }
    const formationLabel = labels.find((el) => el.textContent?.includes('Formation'));
    assert.ok(formationLabel);
    assert.match(formationLabel.className, /\bcol-span-1\b/);
    const managerNoteLabel = labels.find((el) => el.textContent?.includes('Manager Note'));
    assert.ok(managerNoteLabel);
    assert.match(managerNoteLabel.className, /\bcol-span-1\b/);
    assert.match(managerNoteLabel.className, /\bsm:col-span-3\b/);
    assert.match(managerNoteLabel.className, /\blg:col-span-5\b/);

    // 4. Expanded MatchLogDebriefPanel wraps header actions, button text, audit cards, and citations
    const deepAiBtn = await screen.findByRole('button', { name: 'Deep AI Debrief' });
    assert.match(deepAiBtn.className, /\bwhitespace-normal\b/);
    assert.match(deepAiBtn.className, /\btext-center\b/);
    assert.match(deepAiBtn.className, /\bmax-w-full\b/);
    assert.doesNotMatch(deepAiBtn.className, /\bwhitespace-nowrap\b/);

    const debriefActionRow = deepAiBtn.parentElement;
    assert.ok(debriefActionRow, 'Expected debrief header action row');
    assert.match(debriefActionRow.className, /\bflex-wrap\b/);
    assert.match(debriefActionRow.className, /\bmin-w-0\b/);
    assert.match(debriefActionRow.className, /\bmax-w-full\b/);
    assert.doesNotMatch(debriefActionRow.className, /(?<![a-z]:)shrink-0/);

    const sourceLabel = screen.getByText('Tactical Playbook');
    assert.match(sourceLabel.className, /\bmin-w-0\b/);
    assert.match(sourceLabel.className, /\bbreak-words\b/);

    for (const heading of [
      'Primary Tactical Flaws',
      'Dual-Phase Role Audit',
      'In-Game Adjustments',
    ]) {
      const card = screen.getByText(heading).parentElement;
      assert.ok(card, `Expected audit card for ${heading}`);
      assert.match(card.className, /\bmin-w-0\b/);
      assert.match(card.className, /\bbreak-words\b/);
    }

    const citationChip = screen.getByText('FM27 Tactical Playbook — Mid-Block Transitions');
    assert.match(citationChip.className, /\bmax-w-full\b/);
    assert.match(citationChip.className, /\bbreak-words\b/);

    await harness.flushMicrotasks(5);
  });

  test('WCAG 2.2 SC 4.1.3: announces saved match edits, saved manager notes, cleared notes, and repeated saves via persistent polite role="status"', () => {
    let currentMatch = makeComponentMatch({ opponent: 'Everton', managerNote: 'Initial note' });
    const view = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:arsenal" sessionResetNonce={1}>
        <MatchLogCard
          match={currentMatch}
          seasonLabel="2026/27"
          compBucket="league"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={(next) => {
            currentMatch = next;
          }}
        />
      </WorkspaceSessionProvider>,
    );

    const statusRegion = screen.getByTestId('match-log-card-save-status');
    assert.equal(statusRegion.getAttribute('role'), 'status');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(statusRegion.textContent, '', 'Save status must be quiet on initial mount');
    assert.equal(statusRegion.querySelectorAll('button').length, 0);

    // 1. Save full match edit
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
    const form1 = harness.document.querySelector(
      'form[data-purpose="inline-edit-panel"]',
    ) as HTMLElement;
    assert.ok(form1);
    fireEvent.submit(form1);
    const firstEditAnnouncement = statusRegion.textContent ?? '';
    assert.equal(firstEditAnnouncement.trim(), 'Saved match edits for Everton.');

    // 2. Repeated identical save mutates text node so assistive tech re-announces
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
    const form2 = harness.document.querySelector(
      'form[data-purpose="inline-edit-panel"]',
    ) as HTMLElement;
    assert.ok(form2);
    fireEvent.submit(form2);
    const secondEditAnnouncement = statusRegion.textContent ?? '';
    assert.equal(secondEditAnnouncement.trim(), 'Saved match edits for Everton.');
    assert.notEqual(secondEditAnnouncement, firstEditAnnouncement);

    // 3. Save manager note via quick edit
    fireEvent.click(screen.getByRole('button', { name: 'Edit Note' }));
    const noteInput = screen.getByRole('textbox', { name: 'Manager Note' });
    fireEvent.change(noteInput, { target: { value: 'Pressed high in second half' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    assert.equal((statusRegion.textContent ?? '').trim(), 'Saved manager note for Everton.');

    // 4. Clear manager note via quick edit
    fireEvent.click(screen.getByRole('button', { name: 'Edit Note' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Manager Note' }), {
      target: { value: '   ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    assert.equal((statusRegion.textContent ?? '').trim(), 'Cleared manager note for Everton.');

    view.unmount();
  });

  test('WCAG 2.2 SC 2.4.3: inline edit Cancel, Discard Changes, and Save Changes return focus to the Edit disclosure button', () => {
    const match = makeComponentMatch({ id: 'match-focus-edit', opponent: 'Everton' });
    const view = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:arsenal" sessionResetNonce={1}>
        <MatchLogCard
          match={match}
          seasonLabel="2026/27"
          compBucket="league"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={() => {}}
        />
      </WorkspaceSessionProvider>,
    );

    const desktopEditBtn = screen.getAllByRole('button', { name: 'Edit' })[0]!;

    // 1. Clean Cancel returns focus to Edit button
    fireEvent.click(desktopEditBtn);
    const cleanCancelBtn = screen.getByRole('button', { name: 'Cancel' });
    activateAndAssertFocusPreserved(cleanCancelBtn, {
      label: 'MatchLogCard clean Cancel',
      expectTarget: (el) => el === desktopEditBtn,
      expectedDescription: 'Edit disclosure button',
    });

    // 2. Dirty Discard Changes returns focus to Edit button
    fireEvent.click(desktopEditBtn);
    const opponentInput = screen.getByLabelText('Opponent');
    fireEvent.change(opponentInput, { target: { value: 'Everton Modified' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const confirmDiscardBtn = screen.getByRole('button', { name: 'Discard Changes' });
    activateAndAssertFocusPreserved(confirmDiscardBtn, {
      label: 'MatchLogCard Discard Changes',
      expectTarget: (el) => el === desktopEditBtn,
      expectedDescription: 'Edit disclosure button',
    });

    // 3. Save Changes returns focus to Edit button
    fireEvent.click(desktopEditBtn);
    const saveChangesBtn = screen.getByRole('button', { name: 'Save Changes' });
    const editForm = harness.document.querySelector(
      'form[data-purpose="inline-edit-panel"]',
    ) as HTMLFormElement;
    assert.ok(editForm);
    saveChangesBtn.focus();
    assert.equal(document.activeElement, saveChangesBtn);
    fireEvent.submit(editForm);
    assertFocusNotDroppedToBody({
      label: 'MatchLogCard Save Changes',
      expectTarget: (el) => el === desktopEditBtn,
      expectedDescription: 'Edit disclosure button',
    });

    view.unmount();
  });

  test('emits privacy-safe match_log_match_edited on non-note edits, skips no-ops and quick-note saves', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_matchlog_card_edit_test' },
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
      const match = makeComponentMatch({
        id: 'match-telemetry-edit',
        opponent: 'Club Brugge',
        venue: 'H',
        result: 'W',
        score: '2 - 1',
        formation: '4-3-3 DM Wide',
        xGFor: 1.8,
        xGAgainst: 0.9,
        possession: 55,
        passCompletion: 84,
        shotsFor: '14',
        shotsAgainst: '7',
        managerNote: '',
      });
      const view = render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:zelzate" sessionResetNonce={1}>
          <MatchLogCard
            match={match}
            seasonLabel="2026/27"
            compBucket="league"
            isDebriefOpen={false}
            onToggleDebrief={() => {}}
            debrief={null}
            hasAiDebrief={false}
            isLoadingAi={false}
            onRequestAiDebrief={() => {}}
            onUpdateMatch={() => {}}
          />
        </WorkspaceSessionProvider>,
      );

      // 1. No-op submit emits nothing
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
      const form1 = harness.document.querySelector(
        'form[data-purpose="inline-edit-panel"]',
      ) as HTMLFormElement;
      fireEvent.submit(form1);
      assert.equal(captured.length, 0, 'Unchanged match form submit must emit zero events');

      // 2. Quick-note save emits only match_log_manager_note_updated, never match_log_match_edited
      fireEvent.click(screen.getByRole('button', { name: 'Add Note' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Manager Note' }), {
        target: { value: 'Pressed well' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      assert.equal(
        captured.filter((e) => e.event === 'match_log_match_edited').length,
        0,
        'Quick note save must not emit match_log_match_edited',
      );
      assert.equal(captured.filter((e) => e.event === 'match_log_manager_note_updated').length, 1);

      // 3. Note-only edit inside full edit form emits only match_log_manager_note_updated
      captured.length = 0;
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
      const form2 = harness.document.querySelector(
        'form[data-purpose="inline-edit-panel"]',
      ) as HTMLFormElement;
      fireEvent.change(within(form2).getByLabelText(/Manager Note/i), {
        target: { value: 'Adjusted full-backs' },
      });
      fireEvent.submit(form2);
      assert.equal(
        captured.filter((e) => e.event === 'match_log_match_edited').length,
        0,
        'Note-only submit in edit form must not emit match_log_match_edited',
      );
      assert.equal(captured.filter((e) => e.event === 'match_log_manager_note_updated').length, 1);

      // 4. Multi-field edit (score + xG + formation + note) emits both events with zero PII
      captured.length = 0;
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]!);
      const form3 = harness.document.querySelector(
        'form[data-purpose="inline-edit-panel"]',
      ) as HTMLFormElement;
      fireEvent.change(within(form3).getByLabelText('Score'), { target: { value: '3 - 1' } });
      fireEvent.change(within(form3).getByLabelText('xG For'), { target: { value: '2.45' } });
      fireEvent.change(within(form3).getByLabelText('Formation'), {
        target: { value: '4-2-3-1 DM AM Wide' },
      });
      fireEvent.change(within(form3).getByLabelText(/Manager Note/i), {
        target: { value: 'Clinical counters' },
      });
      fireEvent.submit(form3);

      const editEvents = captured.filter((e) => e.event === 'match_log_match_edited');
      assert.equal(editEvents.length, 1);
      assert.deepEqual(editEvents[0].properties, {
        app_version: '1.0.0',
        edited_result_or_score: true,
        edited_stats: true,
        edited_formation: true,
        edited_manager_note: true,
      });
      assert.equal(
        JSON.stringify(editEvents[0].properties).includes('Club Brugge'),
        false,
        'Opponent name must never leak into match_log_match_edited',
      );
      assert.equal(captured.filter((e) => e.event === 'match_log_manager_note_updated').length, 1);

      view.unmount();
    } finally {
      resetTelemetryStateForTests();
    }
  });

  test('R949: Match of the Season star toggle pins, unpins, highlights pinned cards, and respects read-only mode', () => {
    const updates: MatchLogEntry[] = [];
    const baseMatch = makeComponentMatch({
      id: 'match-mots-ui',
      opponent: 'Arsenal',
      score: '3 - 2',
      isMatchOfTheSeason: undefined,
    });

    const view = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:brighton" sessionResetNonce={1}>
        <MatchLogCard
          match={baseMatch}
          seasonLabel="2026/27"
          compBucket="cup"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={(next) => updates.push(next)}
        />
      </WorkspaceSessionProvider>,
    );

    const pinButtons = screen.getAllByRole('button', {
      name: 'Match of Season — Arsenal',
    });
    assert.ok(pinButtons.length >= 2, 'Expected both desktop and mobile pin toggles');
    assert.equal(pinButtons[0].getAttribute('aria-pressed'), 'false');
    assert.equal(screen.queryByTestId('match-of-the-season-badge'), null);

    // Click to pin
    fireEvent.click(pinButtons[0]);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].isMatchOfTheSeason, true);

    // Re-render in pinned state -> shows badge, highlight attribute, and aria-pressed="true"
    view.rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:brighton" sessionResetNonce={1}>
        <MatchLogCard
          match={updates[0]}
          seasonLabel="2026/27"
          compBucket="cup"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
          onUpdateMatch={(next) => updates.push(next)}
        />
      </WorkspaceSessionProvider>,
    );

    assert.ok(harness.document.querySelector('[data-pinned-match-of-season="true"]'));
    assert.ok(screen.getByTestId('match-of-the-season-badge'));
    const unpinButtons = screen.getAllByRole('button', {
      name: 'Match of Season — Arsenal',
    });
    assert.equal(unpinButtons[0].getAttribute('aria-pressed'), 'true');

    // Click again to unpin
    fireEvent.click(unpinButtons[0]);
    assert.equal(updates.length, 2);
    assert.equal(updates[1].isMatchOfTheSeason, undefined);
    assert.equal(Object.hasOwn(updates[1], 'isMatchOfTheSeason'), false);

    // Read-only mode without onUpdateMatch omits toggle buttons
    view.rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:brighton" sessionResetNonce={1}>
        <MatchLogCard
          match={baseMatch}
          seasonLabel="2026/27"
          compBucket="cup"
          isDebriefOpen={false}
          onToggleDebrief={() => {}}
          debrief={null}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
        />
      </WorkspaceSessionProvider>,
    );
    assert.equal(
      harness.document.querySelector('[data-purpose="match-of-the-season-toggle"]'),
      null,
    );

    view.unmount();
  });

  test('R959: injectLazyModuleFault catches MatchLogCard:MatchLogDebriefPanel in LazyBoundary and recovers via Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'MatchLogCard:MatchLogDebriefPanel',
        error: new Error('Simulated MatchLogDebriefPanel chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      const match = makeComponentMatch({ opponent: 'RWDM', score: '2-1' });
      render(
        <MatchLogCard
          match={match}
          seasonLabel="2026/27"
          compBucket="league"
          isDebriefOpen={true}
          onToggleDebrief={() => {}}
          debrief={makeDebrief()}
          hasAiDebrief={false}
          isLoadingAi={false}
          onRequestAiDebrief={() => {}}
        />,
      );

      await screen.findByText(/Match Debrief encountered an unexpected data issue/i, undefined, {
        timeout: 5000,
      });

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(
        () => {
          assert.equal(
            screen.queryByText(/Match Debrief encountered an unexpected data issue/i),
            null,
          );
          assert.ok(screen.getByText('Clinical home control'));
        },
        { timeout: 5000 },
      );
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });
});
