/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import {
  activateAndAssertFocusPreserved,
  assertFocusNotDroppedToBody,
} from '../test/focusPreservation';
import type { PlayerRecord } from '../types/fm27';
import { buildProgressionSnapshot, computeProgressionDiff } from '../utils/progressionDiff';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus';
import { normalizeMentoringClubKey, readClubMentoringPlan } from '../services/mentoringPlan';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { createMemoryStorage, type StorageLike } from '../utils/browserStorage';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { MentoringOptimizerCard } from './MentoringOptimizerCard';
import { SquadProgressionView } from './squad/SquadProgressionView';

function makeSquadPlayer(
  overrides: Partial<PlayerRecord> & { id: string; uid: number; name: string },
): PlayerRecord {
  return {
    number: 10,
    position: 'MC',
    age: 24,
    ability: 3.0,
    potential: 4.0,
    wagePw: 1000,
    expires: '2028-06-30',
    nation: 'England',
    personality: 'Balanced',
    status: 'Starter',
    squadUnit: 'First Team',
    rating: 7.0,
    apps: '12',
    minutes: 960,
    goals: 2,
    assists: 2,
    xG: 1.4,
    xGPer90: 0.14,
    xA: 1.5,
    xAPer90: 0.15,
    drbPer90: 1.1,
    prPassesPer90: 4.8,
    hdrPct: 50,
    intPer90: 1.3,
    tckPct: 74,
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 13,
      jumpingReach: 12,
      determination: 12,
      passing: 13,
      finishing: 11,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 12,
      leadership: 12,
    },
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    ...overrides,
  };
}

describe('R373: MentoringOptimizerCard inline editor & SquadProgressionView mentoring progress', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    window.localStorage.clear();
    __resetFeedbackBusForTests();
  });

  afterEach(() => {
    __resetFeedbackBusForTests();
    harness.cleanup();
  });

  test('inline editor supports live Determination slip guard, persistence across reload, Applied in FM27 checklist, and Reset to auto', () => {
    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-1',
        uid: 101,
        name: 'Veteran Captain',
        position: 'MC',
        age: 29,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 17,
          leadership: 16,
        },
      }),
      makeSquadPlayer({
        id: 'm-2',
        uid: 102,
        name: 'Steady Mid',
        position: 'DC',
        age: 28,
        personality: 'Fairly Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 12,
          leadership: 14,
        },
      }),
      makeSquadPlayer({
        id: 'y-1',
        uid: 103,
        name: 'Driven Kid',
        position: 'MC',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 16,
          leadership: 8,
        },
      }),
      makeSquadPlayer({
        id: 'y-2',
        uid: 104,
        name: 'Academy Wing',
        position: 'DC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 10,
          leadership: 7,
        },
      }),
      makeSquadPlayer({
        id: 'y-3',
        uid: 105,
        name: 'Young Fullback',
        position: 'DC',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
          leadership: 7,
        },
      }),
      makeSquadPlayer({
        id: 'y-4',
        uid: 106,
        name: 'Youth Anchor',
        position: 'MC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
          leadership: 7,
        },
      }),
    ];

    const firstRender = render(<MentoringOptimizerCard players={squad} clubName="Zelzate FC" />);

    const editBtn = screen.getByRole('button', { name: /Edit groups/i });
    assert.ok(editBtn.className.includes('min-h-[44px]'));
    assert.ok(editBtn.className.includes('desktop-shell:min-h-[36px]'));

    fireEvent.click(editBtn);

    // Edit mode controls appear
    assert.ok(screen.getByRole('button', { name: /Save my plan/i }));
    assert.ok(screen.getByRole('button', { name: /Done editing/i }));
    assert.ok(screen.getByRole('button', { name: /Add group/i }));

    // Reassign Driven Kid (Det 16) into the Defenders group (Steady Mid, Det 12) to trigger slip guard
    const drivenSelect = screen.getByLabelText(/Reassign Driven Kid/i) as HTMLSelectElement;
    assert.ok(drivenSelect.className.includes('min-h-[44px]'));
    // WCAG 2.2 SC 1.4.3: reassignment selects must omit conflicting text-slate-900 on bg-slate-900
    const allReassignSelects = screen.getAllByLabelText(/^Reassign /i) as HTMLSelectElement[];
    assert.ok(allReassignSelects.length >= 2, 'Expected mentor and mentee reassignment selects');
    for (const sel of allReassignSelects) {
      assert.ok(
        sel.className.includes('bg-slate-900'),
        `${sel.getAttribute('aria-label')} keeps dark bg`,
      );
      assert.equal(
        /\btext-slate-900\b/.test(sel.className),
        false,
        `${sel.getAttribute('aria-label')} must not apply text-slate-900 on bg-slate-900`,
      );
    }
    const mentorSelect = screen.getByLabelText(/Reassign Steady Mid/i) as HTMLSelectElement;
    assert.match(mentorSelect.className, /\btext-emerald-200\b/);
    assert.match(drivenSelect.className, /\btext-sky-200\b/);
    const otherGroupOption = Array.from(drivenSelect.options).find(
      (opt) => opt.value !== drivenSelect.value && opt.value !== 'unassigned',
    );
    assert.ok(otherGroupOption, 'Expected another group option in reassignment select');
    fireEvent.change(drivenSelect, { target: { value: otherGroupOption.value } });
    assert.ok(screen.getByRole('button', { name: /Reset to auto/i }));

    // Live Determination slip warning appears
    const bodyTextAfterMove = document.body.textContent || '';
    assert.match(bodyTextAfterMove, /Det slip risk|Determination slip/i);
    assert.match(bodyTextAfterMove, /Driven Kid/i);

    // Tick Applied in FM27 checkbox on the first group and save
    const checkboxes = screen.getAllByRole('checkbox', {
      name: /Applied in FM27/i,
    }) as HTMLInputElement[];
    assert.ok(checkboxes.length >= 1);
    fireEvent.click(checkboxes[0]!);
    assert.equal(checkboxes[0]!.checked, true);

    fireEvent.click(screen.getByRole('button', { name: /Save my plan/i }));

    const clubKey = normalizeMentoringClubKey('Zelzate FC');
    const saved = readClubMentoringPlan(window.localStorage, clubKey);
    assert.ok(saved, 'Expected custom mentoring plan to be persisted');
    assert.equal(saved.groups[0]?.applied, true);

    // Remount to confirm persistence across reloads
    firstRender.unmount();
    render(<MentoringOptimizerCard players={squad} clubName="Zelzate FC" />);
    assert.ok(screen.getByText(/Custom Plan Saved/i));
    const reloadedCheckboxes = screen.getAllByRole('checkbox', {
      name: /Applied in FM27/i,
    }) as HTMLInputElement[];
    assert.equal(reloadedCheckboxes[0]!.checked, true);

    // Reset to auto clears saved plan after inline confirmation
    fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));
    fireEvent.click(screen.getByRole('button', { name: /Reset to auto/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm reset/i }));
    assert.equal(readClubMentoringPlan(window.localStorage, clubKey), null);

    // Strict zero raw CA/PA check
    assert.doesNotMatch(
      document.body.textContent || '',
      /\b(currentAbility|potentialAbility|raw CA|raw PA)\b/i,
    );
  });

  test('SquadProgressionView renders Mentored vs Unmentored comparison and visible personality transitions', () => {
    const baselineSquad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'p-1',
        uid: 501,
        name: 'Veteran Mentor',
        age: 30,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 17,
        },
      }),
      makeSquadPlayer({
        id: 'p-2',
        uid: 502,
        name: 'Mentored Prospect',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 10,
        },
      }),
      makeSquadPlayer({
        id: 'p-3',
        uid: 503,
        name: 'Unmentored Prospect',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
    ];
    const latestSquad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'p-1',
        uid: 501,
        name: 'Veteran Mentor',
        age: 30,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 17,
        },
      }),
      makeSquadPlayer({
        id: 'p-2',
        uid: 502,
        name: 'Mentored Prospect',
        age: 19,
        personality: 'Resolute',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 13,
        },
      }),
      makeSquadPlayer({
        id: 'p-3',
        uid: 503,
        name: 'Unmentored Prospect',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
    ];

    const groups = [
      {
        groupNumber: 1,
        label: 'Group 1 — Core',
        members: ['Veteran Mentor', 'Mentored Prospect'],
      },
    ];
    const snap1 = buildProgressionSnapshot(
      '2026-09-01',
      'Zelzate FC',
      baselineSquad,
      '2026-09-01T00:00:00Z',
      undefined,
      groups,
    );
    const snap2 = buildProgressionSnapshot(
      '2026-12-01',
      'Zelzate FC',
      latestSquad,
      '2026-12-01T00:00:00Z',
      undefined,
      groups,
    );
    const diff = computeProgressionDiff(snap1, snap2);

    render(
      <SquadProgressionView
        progressionArchive={[snap1, snap2]}
        progressionDiff={diff}
        baselineIdx={0}
        setBaselineIdx={() => {}}
        confirmClearProgression={false}
        handleClearProgressionSnapshots={() => {}}
        progressionDirection="ALL"
        setProgressionDirection={() => {}}
        showMinorProgressionShifts={false}
        setShowMinorProgressionShifts={() => {}}
        expandedMinorUids={{}}
        setExpandedMinorUids={() => {}}
        players={latestSquad}
      />,
    );

    const collapsedText = document.body.textContent || '';
    assert.match(collapsedText, /Mentoring & Personality Shifts/i);
    assert.match(collapsedText, /1 Det jump/i);
    assert.match(collapsedText, /\+3\.00 avg Det/i);
    assert.match(collapsedText, /1 personality shift/i);
    assert.doesNotMatch(collapsedText, /Mentoring Progress & Personality Shifts/i);

    const mentoringToggle = screen.getByRole('button', { name: /^Expand$/i });
    assert.equal(mentoringToggle.getAttribute('aria-expanded'), 'false');
    fireEvent.click(mentoringToggle);
    assert.equal(mentoringToggle.getAttribute('aria-expanded'), 'true');
    const panelId = mentoringToggle.getAttribute('aria-controls');
    assert.ok(panelId && document.getElementById(panelId));

    const text = document.body.textContent || '';
    assert.match(text, /Mentoring Progress & Personality Shifts/i);
    assert.match(text, /Mentored Youngsters \(U22\)/i);
    assert.match(text, /Unmentored Youngsters \(U22\)/i);
    assert.match(text, /Mentored Prospect/i);
    assert.match(text, /Balanced/i);
    assert.match(text, /Resolute/i);
    assert.doesNotMatch(text, /\b(currentAbility|potentialAbility|CA\s*\d|PA\s*\d)\b/i);
  });

  test('SquadProgressionView filters decliners, toggles minor shifts, selects players, and renders empty archive state', () => {
    const emptyRender = render(
      <SquadProgressionView
        progressionArchive={[]}
        progressionDiff={null}
        baselineIdx={0}
        setBaselineIdx={() => {}}
        confirmClearProgression={false}
        handleClearProgressionSnapshots={() => {}}
        progressionDirection="ALL"
        setProgressionDirection={() => {}}
        showMinorProgressionShifts={false}
        setShowMinorProgressionShifts={() => {}}
        expandedMinorUids={{}}
        setExpandedMinorUids={() => {}}
        players={[]}
      />,
    );
    assert.match(document.body.textContent || '', /Sync at least two \.fm saves/i);
    emptyRender.unmount();

    const baseAttrs = makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes;
    const baselineSquad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'p-10',
        uid: 610,
        name: 'Declining Veteran',
        age: 32,
        attributes: { ...baseAttrs, pace: 14, acceleration: 13, stamina: 12 },
      }),
    ];
    const latestSquad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'p-10',
        uid: 610,
        name: 'Declining Veteran',
        age: 33,
        attributes: { ...baseAttrs, pace: 12, acceleration: 12, stamina: 12 },
      }),
    ];
    const snap1 = buildProgressionSnapshot(
      '2026-09-01',
      'Zelzate FC',
      baselineSquad,
      '2026-09-01T00:00:00Z',
    );
    const snap2 = buildProgressionSnapshot(
      '2026-12-01',
      'Zelzate FC',
      latestSquad,
      '2026-12-01T00:00:00Z',
    );
    const diff = computeProgressionDiff(snap1, snap2);

    const directions: string[] = [];
    const selected: string[] = [];
    let toggledMinor = false;

    const { getByRole, getByText } = render(
      <SquadProgressionView
        progressionArchive={[snap1, snap2]}
        progressionDiff={diff}
        baselineIdx={0}
        setBaselineIdx={() => {}}
        confirmClearProgression={false}
        handleClearProgressionSnapshots={() => {}}
        progressionDirection="FALLERS"
        setProgressionDirection={(next) => {
          directions.push(typeof next === 'function' ? next('FALLERS') : next);
        }}
        showMinorProgressionShifts={true}
        setShowMinorProgressionShifts={(next) => {
          toggledMinor = typeof next === 'function' ? next(true) : next;
        }}
        expandedMinorUids={{ 610: true }}
        setExpandedMinorUids={() => {}}
        players={latestSquad}
        onSelectPlayer={(p) => selected.push(p.name)}
      />,
    );

    assert.match(document.body.textContent || '', /Declining Veteran/i);
    const minorShiftsBtn = getByRole('button', { name: 'Include Minor Shifts (±1)' });
    assert.equal(minorShiftsBtn.getAttribute('aria-pressed'), 'true');
    fireEvent.click(getByRole('button', { name: 'Net Risers' }));
    fireEvent.click(minorShiftsBtn);
    fireEvent.click(getByText('Declining Veteran'));
    assert.deepEqual(directions, ['RISERS']);
    assert.equal(toggledMinor, false);
    assert.deepEqual(selected, ['Declining Veteran']);
  });

  test('R449: renders Lifecycle Alerts (Mentor Succession, Low Minutes, Dropped From Group), Kept from Save badge, and clipboard checklist export', async () => {
    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-modric',
        uid: 901,
        name: 'L. Modric',
        position: 'MC',
        age: 34,
        expires: '',
        contractExpiryMonths: 4,
        minutes: 1400,
        personality: 'Model Citizen',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 18,
          leadership: 17,
        },
      }),
      makeSquadPlayer({
        id: 'y-diallo',
        uid: 902,
        name: 'M. Diallo',
        position: 'AMR',
        age: 19,
        minutes: 110,
        ability: 2.0,
        potential: 4.0,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 14,
        },
      }),
      makeSquadPlayer({
        id: 'y-nyoni',
        uid: 903,
        name: 'T. Nyoni',
        position: 'MC',
        age: 18,
        minutes: 620,
        ability: 2.0,
        potential: 4.5,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 14,
        },
      }),
      makeSquadPlayer({
        id: 'y-ndiaye',
        uid: 904,
        name: 'T. Ndiaye',
        position: 'DC',
        age: 18,
        minutes: 550,
        ability: 2.0,
        potential: 4.0,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 13,
        },
      }),
    ];

    // First save load records active group membership including T. Ndiaye
    const load1 = render(
      <MentoringOptimizerCard
        players={squad}
        clubName="Lifecycle FC"
        saveDate="2026-12-01"
        existingGroups={[
          { groupNumber: 1, label: 'Group 1', members: ['L. Modric', 'M. Diallo', 'T. Nyoni'] },
          { groupNumber: 2, label: 'Group 2', members: ['T. Ndiaye'] },
        ]}
      />,
    );
    load1.unmount();

    // Newer save reload drops T. Ndiaye from active groups
    let copiedText = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          copiedText = text;
        },
      },
    });

    render(
      <MentoringOptimizerCard
        players={squad}
        clubName="Lifecycle FC"
        saveDate="2026-12-15"
        existingGroups={[
          { groupNumber: 1, label: 'Group 1', members: ['L. Modric', 'M. Diallo', 'T. Nyoni'] },
        ]}
      />,
    );

    const bodyText = document.body.textContent || '';
    assert.match(bodyText, /Lifecycle Alerts \(3\)/i);
    assert.match(bodyText, /Mentor Succession/i);
    assert.match(bodyText, /Age 33\+ · <6m/i);
    assert.match(bodyText, /L\. Modric/i);
    assert.match(bodyText, /Low Minutes/i);
    assert.match(bodyText, /Under 15%/i);
    assert.match(bodyText, /M\. Diallo/i);
    assert.match(bodyText, /Dropped From Group/i);
    assert.match(bodyText, /Was in Group 2/i);
    assert.match(bodyText, /T\. Ndiaye/i);
    assert.match(bodyText, /Kept from Save/i);
    assert.match(bodyText, /3 players · Trio valid/i);
    assert.match(bodyText, /No Det slip risk/i);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Copy plan/i }));
      await harness.flushMicrotasks(4);
    });
    assert.match(copiedText, /FM27 Mentoring Plan — Lifecycle FC/);
    assert.match(copiedText, /3 players, Trio valid/);
  });

  test('R456: inline group renaming, numbered Custom Group labels, and empty-label fallback persist across reload', () => {
    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-1',
        uid: 201,
        name: 'Senior Leader',
        position: 'MC',
        age: 29,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 17,
          leadership: 16,
        },
      }),
      makeSquadPlayer({
        id: 'y-1',
        uid: 202,
        name: 'Youth Mid A',
        position: 'MC',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 12,
        },
      }),
      makeSquadPlayer({
        id: 'y-2',
        uid: 203,
        name: 'Youth Mid B',
        position: 'MC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
    ];

    const firstRender = render(<MentoringOptimizerCard players={squad} clubName="Rename FC" />);
    fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));

    // Add two custom groups -> numbered labels Custom Group 2 and Custom Group 3
    const addBtn = screen.getByRole('button', { name: /Add group/i });
    fireEvent.click(addBtn);
    fireEvent.click(addBtn);

    const group1Input = screen.getByLabelText('Group 1 name') as HTMLInputElement;
    const group2Input = screen.getByLabelText('Group 2 name') as HTMLInputElement;
    const group3Input = screen.getByLabelText('Group 3 name') as HTMLInputElement;

    assert.equal(group1Input.maxLength, 80);
    assert.ok(group1Input.className.includes('min-h-[44px]'));
    assert.ok(group1Input.className.includes('desktop-shell:min-h-[36px]'));
    assert.equal(group2Input.value, 'Custom Group 2');
    assert.equal(group3Input.value, 'Custom Group 3');

    // Rename Group 1 inline and clear Group 2 to trigger Group 2 fallback
    fireEvent.change(group1Input, { target: { value: 'Midfield Leadership Core' } });
    fireEvent.change(group2Input, { target: { value: '   ' } });
    fireEvent.blur(group2Input);
    assert.equal(group2Input.value, 'Group 2');

    fireEvent.click(screen.getByRole('button', { name: /Save my plan/i }));

    const clubKey = normalizeMentoringClubKey('Rename FC');
    const saved = readClubMentoringPlan(window.localStorage, clubKey);
    assert.ok(saved);
    assert.equal(saved.groups[0]?.label, 'Midfield Leadership Core');
    assert.equal(saved.groups[1]?.label, 'Group 2');
    assert.equal(saved.groups[2]?.label, 'Custom Group 3');

    // Remount and verify persisted custom label renders in read mode
    firstRender.unmount();
    render(<MentoringOptimizerCard players={squad} clubName="Rename FC" />);
    assert.match(document.body.textContent || '', /Midfield Leadership Core/);
  });

  test('R456: single-group deletion preserves other edits, returns members to Unassigned Pool, and keeps Reset/Save available at 0 groups', () => {
    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-1',
        uid: 301,
        name: 'Cap Mid',
        position: 'MC',
        age: 30,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 16,
          leadership: 16,
        },
      }),
      makeSquadPlayer({
        id: 'm-2',
        uid: 302,
        name: 'Cap Def',
        position: 'DC',
        age: 29,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 15,
          leadership: 15,
        },
      }),
      makeSquadPlayer({
        id: 'y-1',
        uid: 303,
        name: 'Mid Kid A',
        position: 'MC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
      makeSquadPlayer({
        id: 'y-2',
        uid: 304,
        name: 'Mid Kid B',
        position: 'MC',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 12,
        },
      }),
      makeSquadPlayer({
        id: 'y-3',
        uid: 305,
        name: 'Def Kid A',
        position: 'DC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
      makeSquadPlayer({
        id: 'y-4',
        uid: 306,
        name: 'Def Kid B',
        position: 'DC',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
    ];

    render(<MentoringOptimizerCard players={squad} clubName="Delete FC" />);
    fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));

    // Rename Group 1, then delete Group 2
    fireEvent.change(screen.getByLabelText('Group 1 name'), {
      target: { value: 'Keep This Group' },
    });

    const deleteButtons = screen.getAllByRole('button', { name: /Delete group/i });
    assert.equal(deleteButtons.length, 2);
    assert.ok(deleteButtons[0]!.className.includes('min-h-[44px]'));
    assert.ok(deleteButtons[0]!.className.includes('desktop-shell:min-h-[36px]'));

    fireEvent.click(deleteButtons[1]!);

    // Group 1 edit remains intact while deleted group members return to Unassigned Pool
    assert.equal(
      (screen.getByLabelText('Group 1 name') as HTMLInputElement).value,
      'Keep This Group',
    );
    assert.equal(screen.getAllByRole('button', { name: /Delete group/i }).length, 1);
    const assignSelects = screen.getAllByLabelText(/^Assign /i);
    assert.ok(assignSelects.length >= 3, 'Expected deleted group members in Unassigned Pool');

    // Delete the remaining group -> Reset to auto and Save my plan remain available at 0 groups
    fireEvent.click(screen.getByRole('button', { name: /Delete group/i }));
    assert.ok(screen.getByRole('button', { name: /Reset to auto/i }));
    assert.ok(screen.getByRole('button', { name: /Save my plan/i }));

    // Reset to auto restores auto recommendations after inline confirmation
    fireEvent.click(screen.getByRole('button', { name: /Reset to auto/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm reset/i }));
    assert.equal(screen.getAllByRole('button', { name: /Delete group/i }).length, 2);
  });

  test('R456: manual mentor/mentee role toggle recomputes group health immediately and preserves role across group reassignment', () => {
    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-1',
        uid: 401,
        name: 'Veteran Anchor',
        position: 'MC',
        age: 30,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 17,
          leadership: 16,
        },
      }),
      makeSquadPlayer({
        id: 'y-1',
        uid: 402,
        name: 'Young Leader',
        position: 'MC',
        age: 20,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 16,
          leadership: 12,
        },
      }),
      makeSquadPlayer({
        id: 'y-2',
        uid: 403,
        name: 'Quiet Prospect',
        position: 'MC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 10,
          leadership: 7,
        },
      }),
    ];

    render(<MentoringOptimizerCard players={squad} clubName="Role FC" />);
    fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));

    // Toggle sole mentor Veteran Anchor to Mentee -> live health immediately reports No senior mentor assigned
    const setAsMenteeBtn = screen.getByRole('button', { name: /Set as Mentee: Veteran Anchor/i });
    assert.ok(setAsMenteeBtn.className.includes('min-h-[44px]'));
    assert.ok(setAsMenteeBtn.className.includes('desktop-shell:min-h-[36px]'));
    fireEvent.click(setAsMenteeBtn);

    assert.match(document.body.textContent || '', /No senior mentor assigned/i);
    assert.ok(screen.getByRole('button', { name: /Set as Mentor: Veteran Anchor/i }));

    // Promote Young Leader (age 20) to Mentor -> health recovers (valid trio with mentor + mentees)
    const promoteBtn = screen.getByRole('button', { name: /Set as Mentor: Young Leader/i });
    fireEvent.click(promoteBtn);
    assert.doesNotMatch(document.body.textContent || '', /No senior mentor assigned/i);
    assert.ok(screen.getByRole('button', { name: /Set as Mentee: Young Leader/i }));

    // Add a second group and move Young Leader into it -> overridden mentor role is preserved
    fireEvent.click(screen.getByRole('button', { name: /Add group/i }));
    const reassignYoungLeader = screen.getByLabelText(
      /Reassign Young Leader/i,
    ) as HTMLSelectElement;
    const secondGroupOpt = Array.from(reassignYoungLeader.options).find(
      (opt) => opt.value !== reassignYoungLeader.value && opt.value !== 'unassigned',
    );
    assert.ok(secondGroupOpt);
    fireEvent.change(reassignYoungLeader, { target: { value: secondGroupOpt.value } });

    // Still a mentor in Group 2 (button says Set as Mentee)
    assert.ok(screen.getByRole('button', { name: /Set as Mentee: Young Leader/i }));

    // Strict zero raw CA/PA check
    assert.doesNotMatch(
      document.body.textContent || '',
      /\b(currentAbility|potentialAbility|raw CA|raw PA)\b/i,
    );
  });

  test('R456: Applied in FM27 is decoupled from persistence during edit/unsaved state and persists immediately in read mode', () => {
    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-1',
        uid: 501,
        name: 'Veteran One',
        position: 'MC',
        age: 29,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 16,
          leadership: 16,
        },
      }),
      makeSquadPlayer({
        id: 'y-1',
        uid: 502,
        name: 'Prospect One',
        position: 'MC',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
      makeSquadPlayer({
        id: 'y-2',
        uid: 503,
        name: 'Prospect Two',
        position: 'MC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 10,
        },
      }),
    ];

    const clubKey = normalizeMentoringClubKey('Applied FC');
    const view = render(<MentoringOptimizerCard players={squad} clubName="Applied FC" />);

    // Enter edit mode and toggle Applied in FM27 -> must NOT write to localStorage yet
    fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));
    const checkboxInEdit = screen.getByRole('checkbox', {
      name: /Applied in FM27/i,
    }) as HTMLInputElement;
    fireEvent.click(checkboxInEdit);
    assert.equal(checkboxInEdit.checked, true);
    assert.equal(readClubMentoringPlan(window.localStorage, clubKey), null);
    assert.ok(screen.getByRole('button', { name: /Save my plan/i }));

    // Clicking Done editing with unsaved changes opens the Save/Discard exit guard
    fireEvent.click(screen.getByRole('button', { name: /Done editing/i }));
    assert.ok(screen.getByRole('button', { name: /Save & exit/i }));
    assert.ok(screen.getByRole('button', { name: /Discard changes/i }));
    assert.equal(readClubMentoringPlan(window.localStorage, clubKey), null);

    // Discarding exits edit mode and clears unsaved state; now read-mode toggle persists immediately
    fireEvent.click(screen.getByRole('button', { name: /Discard changes/i }));
    const checkboxInRead = screen.getByRole('checkbox', {
      name: /Applied in FM27/i,
    }) as HTMLInputElement;
    assert.equal(checkboxInRead.checked, false);
    fireEvent.click(checkboxInRead);
    assert.equal(checkboxInRead.checked, true);

    const saved = readClubMentoringPlan(window.localStorage, clubKey);
    assert.ok(saved, 'Expected read-mode Applied in FM27 toggle to persist immediately');
    assert.equal(saved.groups[0]?.applied, true);

    // Remount to verify read-mode toggle survived reload
    view.unmount();
    render(<MentoringOptimizerCard players={squad} clubName="Applied FC" />);
    const reloadedCheckbox = screen.getByRole('checkbox', {
      name: /Applied in FM27/i,
    }) as HTMLInputElement;
    assert.equal(reloadedCheckbox.checked, true);
  });

  test('R456: zero auto-recommended groups still shows Edit groups and Create custom group CTA to build and save a custom group', () => {
    // Only 2 eligible players -> auto-recommender returns 0 groups (requires >=3)
    const smallSquad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-small',
        uid: 601,
        name: 'Lone Veteran',
        position: 'MC',
        age: 29,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 16,
          leadership: 16,
        },
      }),
      makeSquadPlayer({
        id: 'y-small',
        uid: 602,
        name: 'Lone Prospect',
        position: 'MC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
    ];

    const firstRender = render(
      <MentoringOptimizerCard players={smallSquad} clubName="Small Squad FC" />,
    );

    // Both Edit groups and empty-state Create custom group CTA are visible
    assert.ok(screen.getByRole('button', { name: /Edit groups/i }));
    const createBtn = screen.getByRole('button', { name: /Create custom group/i });
    assert.ok(createBtn.className.includes('min-h-[44px]'));
    assert.ok(createBtn.className.includes('desktop-shell:min-h-[36px]'));

    // Click Create custom group -> enters edit mode, creates Custom Group 1, reveals Unassigned Pool
    fireEvent.click(createBtn);
    assert.ok(screen.getByRole('button', { name: /Done editing/i }));
    const groupInput = screen.getByLabelText('Group 1 name') as HTMLInputElement;
    assert.equal(groupInput.value, 'Custom Group 1');

    // Assign both players from Unassigned Pool into Custom Group 1 and save
    const assignVet = screen.getByLabelText(/Assign Lone Veteran/i) as HTMLSelectElement;
    const targetGroupId = assignVet.options[1]?.value;
    assert.ok(targetGroupId);
    fireEvent.change(assignVet, { target: { value: targetGroupId } });

    const assignKid = screen.getByLabelText(/Assign Lone Prospect/i) as HTMLSelectElement;
    fireEvent.change(assignKid, { target: { value: targetGroupId } });

    fireEvent.click(screen.getByRole('button', { name: /Save my plan/i }));

    const clubKey = normalizeMentoringClubKey('Small Squad FC');
    const saved = readClubMentoringPlan(window.localStorage, clubKey);
    assert.ok(saved);
    assert.equal(saved.groups.length, 1);
    assert.equal(saved.groups[0]?.label, 'Custom Group 1');
    assert.deepEqual(saved.groups[0]?.mentorIds, ['m-small']);
    assert.deepEqual(saved.groups[0]?.menteeIds, ['y-small']);

    // Remount and confirm custom group loads
    firstRender.unmount();
    render(<MentoringOptimizerCard players={smallSquad} clubName="Small Squad FC" />);
    assert.match(document.body.textContent || '', /Custom Group 1/);
  });

  test('R502: deleting a group emits feedback.undo and restores the group at its original index', () => {
    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-1',
        uid: 701,
        name: 'Senior Alpha',
        position: 'MC',
        age: 30,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 17,
          leadership: 16,
        },
      }),
      makeSquadPlayer({
        id: 'm-2',
        uid: 702,
        name: 'Senior Beta',
        position: 'DC',
        age: 29,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 16,
          leadership: 15,
        },
      }),
      makeSquadPlayer({
        id: 'y-1',
        uid: 703,
        name: 'Kid Alpha 1',
        position: 'MC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
      makeSquadPlayer({
        id: 'y-2',
        uid: 704,
        name: 'Kid Alpha 2',
        position: 'MC',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 12,
        },
      }),
      makeSquadPlayer({
        id: 'y-3',
        uid: 705,
        name: 'Kid Beta 1',
        position: 'DC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
      makeSquadPlayer({
        id: 'y-4',
        uid: 706,
        name: 'Kid Beta 2',
        position: 'DC',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
    ];

    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    try {
      render(<MentoringOptimizerCard players={squad} clubName="Undo Delete FC" />);
      fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));

      const firstLabelBefore = (screen.getByLabelText('Group 1 name') as HTMLInputElement).value;
      const deleteButtons = screen.getAllByRole('button', { name: /Delete group/i });
      assert.equal(deleteButtons.length, 2);

      fireEvent.click(deleteButtons[0]!);
      assert.equal(screen.getAllByRole('button', { name: /Delete group/i }).length, 1);
      assert.ok(screen.getByText(/Unsaved changes/i));

      const undoMsg = messages.find((m) => m.action?.label === 'Undo');
      assert.ok(undoMsg?.action, 'Expected feedback.undo toast after deleting group');
      act(() => {
        undoMsg.action!.run();
      });

      assert.equal(screen.getAllByRole('button', { name: /Delete group/i }).length, 2);
      assert.equal(
        (screen.getByLabelText('Group 1 name') as HTMLInputElement).value,
        firstLabelBefore,
      );
    } finally {
      unsubscribe();
    }
  });

  test('R502: Reset to auto uses inline confirm (Cancel, Escape, club disarm) and undo restores state and storage with quota fallback', () => {
    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-1',
        uid: 711,
        name: 'Veteran Guard',
        position: 'MC',
        age: 29,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 16,
          leadership: 15,
        },
      }),
      makeSquadPlayer({
        id: 'y-1',
        uid: 712,
        name: 'Youth One',
        position: 'MC',
        age: 19,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 11,
        },
      }),
      makeSquadPlayer({
        id: 'y-2',
        uid: 713,
        name: 'Youth Two',
        position: 'MC',
        age: 18,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 10,
        },
      }),
    ];

    const messages: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => messages.push(msg));
    const clubKey = normalizeMentoringClubKey('Confirm FC');

    try {
      const view = render(
        <MentoringOptimizerCard players={squad} clubName="Confirm FC" snapshotResetNonce={0} />,
      );
      assert.match(document.body.textContent || '', /Recommended First-Team Groups \(1\)/);

      // Edit, rename, and save custom plan
      fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));
      fireEvent.change(screen.getByLabelText('Group 1 name'), {
        target: { value: 'My Custom Core' },
      });
      assert.ok(screen.getByText(/Unsaved changes/i));
      assert.match(document.body.textContent || '', /Custom First-Team Groups \(1\)/);

      // Done editing with unsaved changes -> Save & exit persists and allows Applied in FM27 persistence
      fireEvent.click(screen.getByRole('button', { name: /Done editing/i }));
      fireEvent.click(screen.getByRole('button', { name: /Save & exit/i }));
      assert.equal(screen.queryByText(/Unsaved changes/i) === null, true);
      assert.match(document.body.textContent || '', /Custom First-Team Groups \(1\)/);

      // Applied in FM27 persists immediately after Save & exit
      const appliedCheckbox = screen.getByRole('checkbox', {
        name: /Applied in FM27/i,
      }) as HTMLInputElement;
      fireEvent.click(appliedCheckbox);
      assert.equal(readClubMentoringPlan(window.localStorage, clubKey)?.groups[0]?.applied, true);

      // Arm Reset to auto, then Cancel -> plan stays intact
      fireEvent.click(screen.getByRole('button', { name: /Reset to auto/i }));
      assert.ok(screen.getByRole('button', { name: /Confirm reset/i }));
      fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
      assert.ok(screen.getByRole('button', { name: /Reset to auto/i }));
      assert.ok(readClubMentoringPlan(window.localStorage, clubKey));

      // Arm Reset to auto, then press Escape -> disarms without resetting
      fireEvent.click(screen.getByRole('button', { name: /Reset to auto/i }));
      assert.ok(screen.getByRole('button', { name: /Confirm reset/i }));
      fireEvent.keyDown(window, { key: 'Escape' });
      assert.ok(screen.getByRole('button', { name: /Reset to auto/i }));

      // Arm Reset to auto, then increment snapshotResetNonce -> disarms silently
      fireEvent.click(screen.getByRole('button', { name: /Reset to auto/i }));
      assert.ok(screen.getByRole('button', { name: /Confirm reset/i }));
      view.rerender(
        <MentoringOptimizerCard players={squad} clubName="Confirm FC" snapshotResetNonce={1} />,
      );
      assert.ok(screen.getByRole('button', { name: /Reset to auto/i }));

      // Confirm Reset to auto -> clears storage and emits feedback.undo
      fireEvent.click(screen.getByRole('button', { name: /Reset to auto/i }));
      fireEvent.click(screen.getByRole('button', { name: /Confirm reset/i }));
      assert.equal(readClubMentoringPlan(window.localStorage, clubKey), null);
      assert.match(document.body.textContent || '', /Recommended First-Team Groups \(1\)/);

      const undoMsg = [...messages].reverse().find((m) => m.action?.label === 'Undo');
      assert.ok(undoMsg?.action, 'Expected feedback.undo toast after Reset to auto');
      act(() => {
        undoMsg.action!.run();
      });

      const restored = readClubMentoringPlan(window.localStorage, clubKey);
      assert.ok(restored, 'Expected Undo to restore custom plan in storage');
      assert.equal(restored.groups[0]?.label, 'My Custom Core');
      assert.match(document.body.textContent || '', /Custom First-Team Groups \(1\)/);

      // Verify Undo handles storage quota failure gracefully
      let failWrites = false;
      const backing = createMemoryStorage();
      const flakyStorage: StorageLike = {
        getItem: (key) => backing.getItem(key),
        setItem: (key, value) => {
          if (failWrites) {
            const err = new Error('QuotaExceededError');
            err.name = 'QuotaExceededError';
            throw err;
          }
          backing.setItem(key, value);
        },
        removeItem: (key) => backing.removeItem(key),
      };
      view.unmount();
      render(
        <WorkspaceSessionProvider
          isDemoMode={false}
          clubKey="Quota FC"
          sessionResetNonce={0}
          storage={flakyStorage}
        >
          <MentoringOptimizerCard players={squad} clubName="Quota FC" />
        </WorkspaceSessionProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));
      fireEvent.change(screen.getByLabelText('Group 1 name'), {
        target: { value: 'Quota Custom Core' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Save my plan/i }));
      fireEvent.click(screen.getByRole('button', { name: /Reset to auto/i }));
      fireEvent.click(screen.getByRole('button', { name: /Confirm reset/i }));
      const undoQuotaMsg = [...messages].reverse().find((m) => m.action?.label === 'Undo');
      assert.ok(undoQuotaMsg?.action);

      failWrites = true;
      act(() => {
        undoQuotaMsg.action!.run();
      });

      const quotaWarning = messages.find(
        (m) => m.tone === 'error' && /browser storage is full/i.test(m.text),
      );
      assert.ok(quotaWarning, 'Expected storage quota warning when undo write fails');
      assert.ok(screen.getByText(/Unsaved changes/i));
    } finally {
      unsubscribe();
    }
  });

  test('R502: renders all invalid warnings, neutral Determination unavailable banner, audit statuses, and keeps risk-tier youngsters in Unassigned Pool', () => {
    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-bad',
        uid: 801,
        name: 'Slack Senior',
        position: 'MC',
        age: 30,
        personality: 'Slack',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 6,
          leadership: 15,
        },
      }),
      makeSquadPlayer({
        id: 'm-nodet',
        uid: 802,
        name: 'Unknown Det Mentor',
        position: 'DC',
        age: 29,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 0,
          leadership: 15,
        },
      }),
      makeSquadPlayer({
        id: 'y-risk',
        uid: 803,
        name: 'Casual Prospect',
        position: 'DC',
        age: 18,
        ability: 2.0,
        potential: 4.5,
        personality: 'Casual',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 0,
          leadership: 7,
        },
      }),
      makeSquadPlayer({
        id: 'y-nodet',
        uid: 804,
        name: 'Quiet Prospect',
        position: 'DC',
        age: 19,
        ability: 2.0,
        potential: 4.0,
        personality: 'Balanced',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 0,
          leadership: 7,
        },
      }),
    ];

    render(
      <MentoringOptimizerCard
        players={squad}
        clubName="Rules FC"
        existingGroups={[
          {
            groupNumber: 1,
            label: 'Short Group',
            members: ['Unknown Det Mentor', 'Quiet Prospect'],
          },
        ]}
      />,
    );

    // Existing 2-player group audit shows Undersized (<3), never Already Set Up
    const initialText = document.body.textContent || '';
    assert.match(initialText, /Undersized \(<3\)/);
    assert.doesNotMatch(initialText, /Already Set Up/);

    // Healthy trio with missing Determination shows neutral Determination data unavailable banner
    assert.match(initialText, /Determination data unavailable/);
    assert.doesNotMatch(initialText, /No Det slip risk/);

    // Enter edit mode and unassign risk-tier youngster -> stays visible in Unassigned Pool as mentee
    fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));
    const reassignRisk = screen.getByLabelText(/Reassign Casual Prospect/i) as HTMLSelectElement;
    fireEvent.change(reassignRisk, { target: { value: 'unassigned' } });
    assert.ok(
      screen.getByLabelText(/Assign Casual Prospect/i),
      'Expected risk-tier youngster to remain visible in Unassigned Pool',
    );

    // Create a group with multiple defects (undersized + no mentor + no mentee) and confirm all warnings render
    fireEvent.click(screen.getByRole('button', { name: /Add group/i }));
    const multiWarningText = document.body.textContent || '';
    assert.match(multiWarningText, /Undersized group \(0\/3 players\)/);
    assert.match(multiWarningText, /No senior mentor assigned/);
    assert.match(multiWarningText, /No youngster assigned/);
  });

  test('R579: custom mentoring group names appear in Reassign and Assign dropdowns with Group N fallback, and saving 0 groups restores auto recommendations', () => {
    const toasts: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => {
      toasts.push(msg);
    });

    try {
      const squad: PlayerRecord[] = [
        makeSquadPlayer({
          id: 'm-1',
          uid: 901,
          name: 'Captain Leader',
          position: 'MC',
          age: 29,
          personality: 'Model Professional',
          attributes: {
            ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
            determination: 17,
            leadership: 16,
          },
        }),
        makeSquadPlayer({
          id: 'm-2',
          uid: 902,
          name: 'Backline Anchor',
          position: 'DC',
          age: 28,
          personality: 'Fairly Professional',
          attributes: {
            ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
            determination: 15,
            leadership: 15,
          },
        }),
        makeSquadPlayer({
          id: 'y-1',
          uid: 903,
          name: 'Midfield Prospect',
          position: 'MC',
          age: 19,
          personality: 'Balanced',
          attributes: {
            ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
            determination: 13,
            leadership: 8,
          },
        }),
        makeSquadPlayer({
          id: 'y-2',
          uid: 904,
          name: 'Academy Wing',
          position: 'MC',
          age: 18,
          personality: 'Balanced',
          attributes: {
            ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
            determination: 12,
            leadership: 7,
          },
        }),
        makeSquadPlayer({
          id: 'y-3',
          uid: 905,
          name: 'Defender Kid',
          position: 'DC',
          age: 19,
          personality: 'Balanced',
          attributes: {
            ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
            determination: 12,
            leadership: 7,
          },
        }),
        makeSquadPlayer({
          id: 'y-4',
          uid: 906,
          name: 'Fullback Kid',
          position: 'DC',
          age: 18,
          personality: 'Balanced',
          attributes: {
            ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
            determination: 12,
            leadership: 7,
          },
        }),
      ];

      render(<MentoringOptimizerCard players={squad} clubName="Custom Labels FC" />);
      fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));

      // Move one player to Unassigned Pool so both Reassign and Assign selects are visible
      const initialReassign = screen.getByLabelText(/Reassign Academy Wing/i) as HTMLSelectElement;
      fireEvent.change(initialReassign, { target: { value: 'unassigned' } });

      // Rename Group 1 to a custom name
      const group1Input = screen.getByLabelText(/Group 1 name/i) as HTMLInputElement;
      fireEvent.change(group1Input, { target: { value: 'Midfield Engine' } });

      const reassignSelect = screen.getByLabelText(
        /Reassign Midfield Prospect/i,
      ) as HTMLSelectElement;
      const assignSelect = screen.getByLabelText(/Assign Academy Wing/i) as HTMLSelectElement;
      assert.ok(
        Array.from(reassignSelect.options).some((opt) => opt.textContent === 'Midfield Engine'),
        'Expected Reassign select to show custom group name',
      );
      assert.ok(
        Array.from(assignSelect.options).some((opt) => opt.textContent === 'Midfield Engine'),
        'Expected Assign select to show custom group name',
      );

      // Blank/whitespace group name falls back to Group 1
      fireEvent.change(group1Input, { target: { value: '   ' } });
      assert.ok(
        Array.from(reassignSelect.options).some((opt) => opt.textContent === 'Group 1'),
        'Expected blank group name to fall back to Group 1 in Reassign select',
      );
      assert.ok(
        Array.from(assignSelect.options).some((opt) => opt.textContent === 'Group 1'),
        'Expected blank group name to fall back to Group 1 in Assign select',
      );

      // Delete all groups and save -> restores auto recommendations and emits accurate toast
      while (screen.queryAllByRole('button', { name: /Delete group/i }).length > 0) {
        fireEvent.click(screen.getAllByRole('button', { name: /Delete group/i })[0]!);
      }
      assert.equal(screen.queryAllByLabelText(/Group \d+ name/i).length, 0);

      fireEvent.click(screen.getByRole('button', { name: /Save my plan/i }));

      const clubKey = normalizeMentoringClubKey('Custom Labels FC');
      assert.equal(readClubMentoringPlan(window.localStorage, clubKey), null);
      assert.equal(screen.queryByText(/Custom Plan Saved/i), null);
      assert.ok(
        screen.queryAllByLabelText(/Group \d+ name/i).length > 0,
        'Expected auto-recommended groups to be restored into draftGroups',
      );
      assert.ok(
        toasts.some(
          (t) =>
            t.tone === 'success' &&
            t.text === 'Cleared custom mentoring plan and restored auto recommendations',
        ),
        'Expected clear-and-restore toast copy instead of 0 groups saved',
      );
      assert.equal(
        toasts.some((t) => /0 groups/i.test(t.text)),
        false,
      );
    } finally {
      unsubscribe();
    }
  });

  test('R849: emits mentoring editor, save, reset, copy, analyst handoff, and storage_write_failed telemetry without PII', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    try {
      await initTelemetry(
        { posthogKey: 'phc_r849_mentoring' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const squad: PlayerRecord[] = [
        makeSquadPlayer({
          id: 'm-1',
          uid: 101,
          name: 'Veteran Captain',
          position: 'MC',
          age: 31,
          personality: 'Model Citizen',
          status: 'Starter',
          attributes: { determination: 18, leadership: 17, teamwork: 16, passing: 15 },
        }),
        makeSquadPlayer({
          id: 'p-1',
          uid: 201,
          name: 'Young Prospect A',
          position: 'MC',
          age: 19,
          personality: 'Balanced',
          status: 'Rotation',
          attributes: { determination: 11, leadership: 8, teamwork: 12, passing: 13 },
        }),
        makeSquadPlayer({
          id: 'p-2',
          uid: 202,
          name: 'Young Prospect B',
          position: 'AMC',
          age: 18,
          personality: 'Fairly Ambitious',
          status: 'Rotation',
          attributes: { determination: 10, leadership: 7, teamwork: 11, passing: 14 },
        }),
      ];

      const memoryStorage = createMemoryStorage();
      const { rerender } = render(
        <WorkspaceSessionProvider
          storage={memoryStorage}
          clubKey="telemetry-fc"
          isDemoMode={false}
          sessionResetNonce={0}
        >
          <MentoringOptimizerCard players={squad} clubName="Telemetry FC" onAskAnalyst={() => {}} />
        </WorkspaceSessionProvider>,
      );

      // Ask Analyst handoff
      fireEvent.click(screen.getByRole('button', { name: /Ask Analyst/i }));

      // Copy plan success
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async () => {} },
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Copy plan/i }));
      });

      // Copy plan failure
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async () => {
            throw new Error('NotAllowedError');
          },
        },
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Copied|Copy plan/i }));
      });

      // Enter edit mode, add group, rename on blur only (change must not emit per keystroke), save
      fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));
      fireEvent.click(screen.getByRole('button', { name: /Add group/i }));

      const group1Input = screen.getByLabelText(/Group 1 name/i) as HTMLInputElement;
      const beforeRenameCount = captured.length;
      fireEvent.change(group1Input, { target: { value: 'Secret Custom' } });
      fireEvent.change(group1Input, { target: { value: 'Secret Custom Label' } });
      assert.equal(
        captured.length,
        beforeRenameCount,
        'Group rename must not emit on keystroke before blur',
      );
      fireEvent.blur(group1Input);

      // Toggle applied, toggle member role, reassign player, delete custom group, save
      const appliedCheckboxes = screen.getAllByRole('checkbox');
      fireEvent.click(appliedCheckboxes[0]!);
      fireEvent.click(screen.getAllByRole('button', { name: /Set as Mentee|Set as Mentor/i })[0]!);
      const reassignSelect = screen.getByLabelText(/Reassign Young Prospect A/i);
      const options = Array.from((reassignSelect as HTMLSelectElement).options);
      if (options.length > 1) {
        fireEvent.change(reassignSelect, { target: { value: options[1]!.value } });
      }
      fireEvent.click(screen.getAllByRole('button', { name: /Delete group/i }).at(-1)!);
      fireEvent.click(screen.getByRole('button', { name: /Save my plan/i }));

      // Confirmed reset (arming alone must not emit mentoring_plan_reset)
      const countBeforeArm = captured.length;
      fireEvent.click(screen.getByRole('button', { name: /Reset to auto/i }));
      assert.equal(captured.length, countBeforeArm);
      fireEvent.click(screen.getByRole('button', { name: /Confirm reset/i }));

      // Discard draft
      fireEvent.click(screen.getByRole('button', { name: /Add group/i }));
      fireEvent.click(screen.getByRole('button', { name: /Done editing/i }));
      fireEvent.click(screen.getByRole('button', { name: /Discard changes/i }));

      const eventNames = captured.map((e) => e.event);
      assert.ok(eventNames.includes('mentoring_plan_analyst_handoff'));
      assert.ok(eventNames.includes('mentoring_plan_saved'));
      assert.ok(eventNames.includes('mentoring_plan_reset'));
      assert.deepEqual(
        captured
          .filter((e) => e.event === 'mentoring_plan_copied')
          .map((e) => e.properties?.succeeded),
        [true, false],
      );
      const editActions = captured
        .filter((e) => e.event === 'mentoring_plan_edited')
        .map((e) => e.properties?.action);
      for (const expectedAction of [
        'enter_edit',
        'group_added',
        'group_renamed',
        'applied_toggled',
        'member_role_toggled',
        'player_reassigned',
        'group_deleted',
        'draft_discarded',
      ]) {
        assert.ok(editActions.includes(expectedAction), `Expected edit action ${expectedAction}`);
      }
      assert.equal(
        JSON.stringify(captured).includes('Secret Custom Label'),
        false,
        'Custom group label must never appear in telemetry',
      );

      // Storage write failure emits storage_write_failed and suppresses mentoring_plan_saved
      captured.length = 0;
      const throwingStorage: StorageLike = {
        getItem: () => null,
        setItem: () => {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        },
        removeItem: () => {
          throw new Error('Blocked');
        },
      };
      rerender(
        <WorkspaceSessionProvider
          storage={throwingStorage}
          clubKey="telemetry-fc"
          isDemoMode={false}
          sessionResetNonce={0}
        >
          <MentoringOptimizerCard players={squad} clubName="Telemetry FC" />
        </WorkspaceSessionProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));
      fireEvent.click(screen.getByRole('button', { name: /Save my plan/i }));
      assert.ok(
        captured.some(
          (e) =>
            e.event === 'storage_write_failed' &&
            e.properties?.store === 'mentoring_plan' &&
            e.properties?.operation === 'put',
        ),
      );
      assert.equal(
        captured.some((e) => e.event === 'mentoring_plan_saved'),
        false,
      );
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, 'clipboard', origClipboard);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R854: MentoringOptimizerCard refreshes on same-tab write, clear, and backup restore in both persistent and Demo Mode storage with strict isolation', async () => {
    const { clearClubMentoringPlan, writeClubMentoringPlan } =
      await import('../services/mentoringPlan');
    const { replaceCompanionStores } = await import('../services/companionStores');

    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-1',
        uid: 101,
        name: 'Veteran Leader',
        age: 30,
        personality: 'Model Citizen',
        attributes: {
          pace: 12,
          acceleration: 12,
          stamina: 13,
          jumpingReach: 13,
          determination: 18,
          passing: 14,
          finishing: 11,
          tackling: 14,
          firstTouch: 14,
          decisions: 16,
          workRate: 16,
          offTheBall: 13,
          leadership: 18,
        },
      }),
      makeSquadPlayer({
        id: 'y-1',
        uid: 102,
        name: 'Young Prospect',
        age: 19,
        personality: 'Balanced',
        attributes: {
          pace: 15,
          acceleration: 15,
          stamina: 13,
          jumpingReach: 11,
          determination: 11,
          passing: 13,
          finishing: 12,
          tackling: 11,
          firstTouch: 14,
          decisions: 12,
          workRate: 13,
          offTheBall: 14,
          leadership: 8,
        },
      }),
      makeSquadPlayer({
        id: 'y-2',
        uid: 103,
        name: 'Second Prospect',
        age: 18,
        personality: 'Balanced',
        attributes: {
          pace: 14,
          acceleration: 14,
          stamina: 13,
          jumpingReach: 11,
          determination: 10,
          passing: 12,
          finishing: 12,
          tackling: 11,
          firstTouch: 13,
          decisions: 12,
          workRate: 13,
          offTheBall: 13,
          leadership: 7,
        },
      }),
    ];

    const persistentBacking = new Map<string, string>();
    const persistentStorage: StorageLike = {
      getItem: (key: string) => persistentBacking.get(key) ?? null,
      setItem: (key: string, value: string) => {
        persistentBacking.set(key, value);
      },
      removeItem: (key: string) => {
        persistentBacking.delete(key);
      },
    };
    const demoStorage = createMemoryStorage();
    const clubKey = normalizeMentoringClubKey('Sync FC');

    const { unmount } = render(
      <WorkspaceSessionProvider
        storage={persistentStorage}
        clubKey={clubKey}
        isDemoMode={false}
        sessionResetNonce={0}
      >
        <MentoringOptimizerCard players={squad} clubName="Sync FC" />
      </WorkspaceSessionProvider>,
    );

    assert.ok(screen.queryByText(/Custom Plan Saved/i) === null);

    // 1. External same-tab writeClubMentoringPlan refreshes mounted card immediately
    act(() => {
      writeClubMentoringPlan(persistentStorage, clubKey, {
        groups: [
          {
            id: 'custom-1',
            label: 'Same-Tab Custom Unit',
            mentorIds: ['m-1'],
            menteeIds: ['y-1', 'y-2'],
            applied: true,
          },
        ],
        updatedAt: '2026-12-26T12:00:00.000Z',
      });
    });
    assert.ok(screen.getByText(/Custom Plan Saved/i));
    fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));
    assert.ok(screen.getAllByDisplayValue('Same-Tab Custom Unit').length >= 1);

    // 2. Demo Mode writes do not leak into persistent card
    act(() => {
      writeClubMentoringPlan(demoStorage, clubKey, {
        groups: [
          {
            id: 'demo-1',
            label: 'Demo Only Unit',
            mentorIds: ['m-1'],
            menteeIds: ['y-1', 'y-2'],
            applied: false,
          },
        ],
        updatedAt: '2026-12-26T12:01:00.000Z',
      });
    });
    assert.equal(screen.queryAllByDisplayValue('Demo Only Unit').length, 0);
    assert.ok(screen.getAllByDisplayValue('Same-Tab Custom Unit').length >= 1);

    // 3. External replaceCompanionStores refreshes mounted card
    act(() => {
      replaceCompanionStores(
        {
          mentoringPlan: {
            v: 1,
            clubs: {
              [clubKey]: {
                groups: [
                  {
                    id: 'backup-1',
                    label: 'Restored Backup Unit',
                    mentorIds: ['m-1'],
                    menteeIds: ['y-1', 'y-2'],
                    applied: false,
                  },
                ],
                updatedAt: '2026-12-26T12:02:00.000Z',
              },
            },
          },
        },
        persistentStorage,
        { silentCrossTab: true },
      );
    });
    assert.ok(screen.getAllByDisplayValue('Restored Backup Unit').length >= 1);

    // 4. External clearClubMentoringPlan resets card back to auto recommendations
    act(() => {
      clearClubMentoringPlan(persistentStorage, clubKey);
    });
    assert.ok(screen.queryByText(/Custom Plan Saved/i) === null);
    assert.equal(screen.queryAllByDisplayValue('Restored Backup Unit').length, 0);
    unmount();

    // 5. Demo Mode card refreshes on Demo Mode same-tab writes and clears
    render(
      <WorkspaceSessionProvider
        storage={demoStorage}
        clubKey={clubKey}
        isDemoMode={true}
        sessionResetNonce={0}
      >
        <MentoringOptimizerCard players={squad} clubName="Sync FC" />
      </WorkspaceSessionProvider>,
    );
    assert.ok(screen.getByText(/Custom Plan Saved/i));
    fireEvent.click(screen.getByRole('button', { name: /Edit groups/i }));
    assert.ok(screen.getAllByDisplayValue('Demo Only Unit').length >= 1);

    act(() => {
      writeClubMentoringPlan(demoStorage, clubKey, {
        groups: [
          {
            id: 'demo-2',
            label: 'Demo Updated Unit',
            mentorIds: ['m-1'],
            menteeIds: ['y-1', 'y-2'],
            applied: true,
          },
        ],
        updatedAt: '2026-12-26T12:03:00.000Z',
      });
    });
    assert.ok(screen.getAllByDisplayValue('Demo Updated Unit').length >= 1);
  });

  test('R880 WCAG 2.2 SC 2.4.3: unsaved-exit prompt, Delete group, role toggle, and Reassign preserve keyboard focus', () => {
    const squad: PlayerRecord[] = [
      makeSquadPlayer({
        id: 'm-1',
        uid: 101,
        name: 'Veteran Captain',
        position: 'MC',
        age: 29,
        personality: 'Model Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 17,
          leadership: 16,
        },
      }),
      makeSquadPlayer({
        id: 'm-2',
        uid: 102,
        name: 'Senior Leader',
        position: 'DC',
        age: 28,
        personality: 'Professional',
        attributes: {
          ...makeSquadPlayer({ id: 'x', uid: 1, name: 'x' }).attributes,
          determination: 16,
          leadership: 15,
        },
      }),
      makeSquadPlayer({
        id: 'y-1',
        uid: 103,
        name: 'Young Prospect A',
        position: 'MC',
        age: 19,
        personality: 'Balanced',
      }),
      makeSquadPlayer({
        id: 'y-2',
        uid: 104,
        name: 'Young Prospect B',
        position: 'DC',
        age: 18,
        personality: 'Balanced',
      }),
      makeSquadPlayer({
        id: 'y-3',
        uid: 105,
        name: 'Young Prospect C',
        position: 'ST',
        age: 19,
        personality: 'Balanced',
      }),
    ];

    render(<MentoringOptimizerCard players={squad} clubName="Focus FC" />);

    // Enter edit mode
    const editToggleBtn = screen.getByRole('button', { name: /Edit groups/i });
    fireEvent.click(editToggleBtn);

    // Ensure we have 2 groups so we can test reassign & neighbor group deletion
    fireEvent.click(screen.getByRole('button', { name: /Add group/i }));

    // 1. Role toggle moves player between Mentor and Mentee sections and focuses their new toggle button
    const roleToggleBtn = screen.getByRole('button', { name: /Set as Mentee: Veteran Captain/i });
    activateAndAssertFocusPreserved(roleToggleBtn, {
      label: 'toggling Veteran Captain role to Mentee',
      expectTarget: (el) => el.getAttribute('aria-label') === 'Set as Mentor: Veteran Captain',
      expectedDescription: 'Veteran Captain updated role toggle button',
    });

    // 2. Reassign moves player to Unassigned Pool and focuses their new Assign select (or neighbor)
    const reassignSelect = screen.getByLabelText('Reassign Veteran Captain') as HTMLSelectElement;
    reassignSelect.focus();
    fireEvent.change(reassignSelect, { target: { value: 'unassigned' } });
    assertFocusNotDroppedToBody({
      label: 'reassigning Veteran Captain to Unassigned',
      expectTarget: (el) => el.getAttribute('aria-label') === 'Assign Veteran Captain',
      expectedDescription: 'Assign Veteran Captain select in Unassigned Pool',
    });

    // 3. Delete group focuses neighbor group Delete button, then header Done editing when last group deleted
    const deleteButtons = screen.getAllByRole('button', { name: /^Delete group /i });
    assert.ok(deleteButtons.length >= 2, 'Expected at least 2 groups before deletion');
    const secondDeleteLabel = deleteButtons[1].getAttribute('aria-label');
    activateAndAssertFocusPreserved(deleteButtons[0], {
      label: 'deleting first mentoring group',
      expectTarget: (el) => el.getAttribute('aria-label') === secondDeleteLabel,
      expectedDescription: `neighbor group delete button (${secondDeleteLabel})`,
    });

    // Delete remaining groups until none remain -> focuses header edit toggle
    while (screen.queryAllByRole('button', { name: /^Delete group /i }).length > 0) {
      const remaining = screen.getAllByRole('button', { name: /^Delete group /i });
      const isLast = remaining.length === 1;
      activateAndAssertFocusPreserved(remaining[0], {
        label: isLast ? 'deleting final mentoring group' : 'deleting mentoring group',
        expectTarget: isLast ? (el) => el === editToggleBtn : undefined,
        expectedDescription: isLast ? 'header Done editing button' : undefined,
      });
    }

    // 4. Unsaved-exit prompt: Keep editing returns focus to Done editing
    fireEvent.click(editToggleBtn);
    const keepEditingBtn = screen.getByRole('button', { name: 'Keep editing' });
    activateAndAssertFocusPreserved(keepEditingBtn, {
      label: 'clicking Keep editing in unsaved-exit prompt',
      expectTarget: (el) => el === editToggleBtn,
      expectedDescription: 'Done editing button',
    });

    // 5. Unsaved-exit prompt: Discard changes returns focus to Edit groups
    fireEvent.click(editToggleBtn);
    const discardBtn = screen.getByRole('button', { name: 'Discard changes' });
    activateAndAssertFocusPreserved(discardBtn, {
      label: 'clicking Discard changes in unsaved-exit prompt',
      expectTarget: (el) => el === editToggleBtn,
      expectedDescription: 'Edit groups button',
    });

    // 6. Unsaved-exit prompt: Save & exit returns focus to Edit groups
    fireEvent.click(editToggleBtn);
    fireEvent.click(screen.getByRole('button', { name: /Add group/i }));
    fireEvent.click(editToggleBtn);
    const saveAndExitBtn = screen.getByRole('button', { name: /Save & exit/i });
    activateAndAssertFocusPreserved(saveAndExitBtn, {
      label: 'clicking Save & exit in unsaved-exit prompt',
      expectTarget: (el) => el === editToggleBtn,
      expectedDescription: 'Edit groups button',
    });
  });
});
