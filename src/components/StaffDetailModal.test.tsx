import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createComponentTestHarness, fireEvent, render } from '../test/domTestHarness';
import { StaffDetailModal } from './StaffDetailModal';
import type { StaffRecord } from '../types/fm27';

function makeFullStaff(overrides: Partial<StaffRecord> = {}): StaffRecord {
  return {
    id: 'staff-1',
    name: 'Carlos Coach',
    role: 'Assistant Manager',
    secondaryJob: 'Set Piece Coach',
    club: 'Test FC',
    age: 44,
    nation: 'ESP',
    wagePw: 4500,
    expires: '30/06/2028',
    attributes: {
      attacking: 17,
      defending: 14,
      fitness: 11,
      goalkeeping: 6,
      mental: 16,
      possession: 13,
      set_pieces: 10,
      tactical: 18,
      technical: 15,
      working_with_youngsters: 12,
      adaptability: 14,
      authority: 16,
      determination: 17,
      judging_player_ability: 13,
      judging_player_potential: 11,
      judging_staff_ability: 9,
      man_management: 16,
      motivating: 15,
      negotiating: 8,
      physiotherapy: 4,
      sports_science: 5,
      tactical_knowledge: 18,
      analysing_data: 12,
    },
    jobRatings: {
      assistant_manager: 19,
      coach: 16,
      set_piece_coach: 14,
      fitness_coach: 8,
    },
    scoutingKnowledge: [
      { nation: 'Spain', nationId: 796, knowledgePct: 100 },
      { nation: 'Portugal', knowledgePct: 75 },
    ],
    ...overrides,
  };
}

describe('StaffDetailModal', () => {
  let harness: ReturnType<typeof createComponentTestHarness>;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when staff is null', () => {
    const view = render(<StaffDetailModal staff={null} onClose={() => {}} />);
    assert.equal(view.container.innerHTML, '');
  });

  test('renders full attributes, preferred jobs, scouting knowledge, and supports switching staff', () => {
    const first = makeFullStaff();
    const second = makeFullStaff({
      id: 'staff-2',
      name: 'Elena Analyst',
      role: 'Performance Analyst',
      secondaryJob: undefined,
      wagePw: 2200,
    });

    const selected: StaffRecord[] = [];
    const view = render(
      <StaffDetailModal
        staff={first}
        staffList={[first, second]}
        onSelectStaff={(member) => selected.push(member)}
        onClose={() => {}}
      />,
    );

    assert.match(view.container.textContent || '', /Carlos Coach/);
    assert.match(view.container.textContent || '', /2nd job: Set Piece Coach/);
    assert.match(view.container.textContent || '', /FM27 Preferred Jobs/);
    assert.match(view.container.textContent || '', /Scouting Knowledge/);
    assert.match(view.container.textContent || '', /Spain/);
    assert.match(view.container.textContent || '', /100%/);
    assert.match(view.container.textContent || '', /Portugal/);

    const nextButton = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Next staff member"]',
    );
    assert.ok(nextButton, 'expected switcher next button to render');
    fireEvent.click(nextButton);
    assert.equal(selected.length, 1);
    assert.equal(selected[0].id, 'staff-2');
  });

  test('renders muted -- placeholders and unrated headline when attributes are unencoded or missing', () => {
    const unencodedStaff: StaffRecord = {
      id: 'staff-unencoded',
      name: 'Unencoded Scout',
      role: 'Scout',
      club: 'Test FC',
      age: 39,
      nation: 'ENG',
      wagePw: 0,
      expires: '30/06/2027',
      attributes: {
        attacking: 0,
        defending: null,
        fitness: -1,
        goalkeeping: undefined,
        mental: Number.NaN,
        possession: 0,
        set_pieces: null,
        tactical: undefined,
        technical: 0,
        working_with_youngsters: null,
        adaptability: 0,
        authority: null,
        determination: undefined,
        judging_player_ability: 0,
        judging_player_potential: null,
        judging_staff_ability: -5,
        man_management: undefined,
        motivating: 0,
        negotiating: null,
        physiotherapy: 0,
        sports_science: null,
        tactical_knowledge: 0,
        analysing_data: null,
      },
      scoutingKnowledge: [],
    };

    const view = render(<StaffDetailModal staff={unencodedStaff} onClose={() => {}} />);
    const text = view.container.textContent || '';

    assert.match(text, /Unencoded Scout/);
    assert.match(text, /Dept:/);
    assert.doesNotMatch(text, /FM27 Preferred Jobs/);
    assert.doesNotMatch(text, /Scouting Knowledge/);

    const mutedPlaceholders = Array.from(view.container.querySelectorAll('span.text-slate-500'))
      .map((el) => el.textContent?.trim())
      .filter((value) => value === '--');
    assert.equal(mutedPlaceholders.length, 23);
  });

  test('displays Free Agent Unattached metadata and Expiring club/expiry badges with market switcher subtitles', () => {
    const freeAgent = {
      ...makeFullStaff({
        id: 'mkt-1',
        name: 'Marco Free',
        role: 'Set Piece Coach',
        club: 'Free Agent',
        wagePw: null,
        expires: '',
      }),
      availability: 'free_agent' as const,
      contractExpiryMonths: null,
    };
    const expiring = {
      ...makeFullStaff({
        id: 'mkt-2',
        name: 'Elena Expiring',
        role: 'Scout',
        club: 'Club Brugge',
        wagePw: 850,
        expires: '30/06/2027',
      }),
      availability: 'expiring' as const,
      contractExpiryMonths: 3,
    };

    const selected: StaffRecord[] = [];
    const view = render(
      <StaffDetailModal
        staff={freeAgent}
        staffList={[freeAgent, expiring]}
        onSelectStaff={(member) => selected.push(member)}
        onClose={() => {}}
      />,
    );

    const freeText = view.container.textContent || '';
    assert.match(freeText, /Free Agent/);
    assert.match(freeText, /Unattached/);
    assert.doesNotMatch(freeText, /\(exp --\)/);

    // Open picker to verify switcher subtitles include availability and club context
    const pickerTrigger = view.container.querySelector<HTMLButtonElement>(
      'button[aria-expanded="false"]',
    );
    assert.ok(pickerTrigger, 'expected picker trigger button');
    fireEvent.click(pickerTrigger);
    const bodyText = document.body.textContent || '';
    assert.match(bodyText, /Set Piece Coach · Free Agent · Unattached/);
    assert.match(bodyText, /Scout · Club Brugge · Expiring ≤3m/);

    // Switch to expiring candidate via Next button
    const nextButton = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Next staff member"]',
    );
    assert.ok(nextButton, 'expected Next staff member button');
    fireEvent.click(nextButton);
    assert.equal(selected.length, 1);
    assert.equal(selected[0].id, 'mkt-2');

    // Rerender with expiring candidate selected
    view.rerender(
      <StaffDetailModal
        staff={expiring}
        staffList={[freeAgent, expiring]}
        onSelectStaff={(member) => selected.push(member)}
        onClose={() => {}}
      />,
    );
    const expiringText = view.container.textContent || '';
    assert.match(expiringText, /Expiring ≤3m/);
    assert.match(expiringText, /Club Brugge/);
    assert.match(expiringText, /2027-06-30/);
  });
});
