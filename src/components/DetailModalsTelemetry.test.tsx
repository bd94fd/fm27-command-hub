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
import type { StaffRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { DEFAULT_CLUB_DNA_WEIGHTS } from '../utils/clubDnaEngine';
import type { ShortlistAgentQuote } from '../utils/shortlistAgentQuotes';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { DetailEntitySwitcherBar } from './DetailEntitySwitcherBar';
import { ScoutTargetDetailModal } from './ScoutTargetDetailModal';
import { StaffDetailModal } from './StaffDetailModal';

function makeStaffRecord(overrides: Partial<StaffRecord> = {}): StaffRecord {
  return {
    id: 'st-1',
    name: 'Marc Peeters',
    role: 'Coach',
    age: 42,
    nation: 'BEL',
    club: 'KVV Zelzate',
    wagePw: 1200,
    expires: '2028',
    attributes: {
      attacking: 14,
      defending: 13,
      fitness: 12,
      goalkeeping: 5,
      mental: 14,
      tactical: 15,
      technical: 14,
      working_with_youngsters: 16,
      determination: 15,
      motivating: 15,
      judging_player_ability: 14,
      judging_player_potential: 15,
    },
    ...overrides,
  };
}

function makeScoutTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 101,
    name: 'Kobe Vermeulen',
    age: 20,
    nationality: 'BEL',
    primaryPosition: 'ST (C)',
    currentClub: 'KV Kortrijk',
    currentWagePw: 2500,
    demandedWageEur: 2200,
    contractExpiryMonths: 24,
    isFreeAgent: false,
    personality: 'Driven',
    attributes: {
      finishing: 14,
      firstTouch: 13,
      dribbling: 13,
      passing: 12,
      composure: 14,
      offTheBall: 15,
      decisions: 13,
      anticipation: 14,
      pace: 15,
      acceleration: 15,
      stamina: 14,
      strength: 13,
      workRate: 14,
      determination: 15,
    },
    ...overrides,
  };
}

function makeVerifiedAgentQuote(targetUid: number): ShortlistAgentQuote {
  return {
    targetUid,
    interest: 'interested',
    dealType: 'permanent',
    quotedWagePw: 2200,
    quotedFee: 650000,
    updatedAt: '2026-08-01',
  };
}

describe('Detail modal & entity switcher telemetry (R981)', () => {
  let harness: ComponentTestHarness;
  let captured: Array<{ event: string; properties?: Record<string, unknown> }>;

  beforeEach(async () => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    captured = [];
    await initTelemetry(
      { posthogKey: 'phc_detail_modals_r981' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('DetailEntitySwitcherBar emits detail_entity_switched for previous, next, and picker (with search state) and ignores selecting current item', () => {
    const items = [
      { id: 's-1', name: 'Coach Alpha', subtitle: 'Head Coach' },
      { id: 's-2', name: 'Coach Beta', subtitle: 'Scout' },
      { id: 's-3', name: 'Coach Gamma', subtitle: 'Physio' },
      { id: 's-4', name: 'Coach Delta', subtitle: 'Analyst' },
      { id: 's-5', name: 'Coach Epsilon', subtitle: 'GK Coach' },
      { id: 's-6', name: 'Coach Zeta', subtitle: 'Fitness' },
      { id: 's-7', name: 'Coach Eta', subtitle: 'Loan Manager' },
    ];
    let selectedId = 's-2';
    const onSelectId = (id: string) => {
      selectedId = id;
    };

    render(
      <DetailEntitySwitcherBar
        entityLabel="staff member"
        items={items}
        currentId={selectedId}
        onSelectId={onSelectId}
        compact={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Previous staff member/i }));
    fireEvent.click(screen.getByRole('button', { name: /Next staff member/i }));

    assert.equal(captured.length, 2);
    assert.equal(captured[0].event, 'detail_entity_switched');
    assert.deepEqual(
      {
        entity_kind: captured[0].properties?.entity_kind,
        method: captured[0].properties?.method,
        has_search: captured[0].properties?.has_search,
        compact: captured[0].properties?.compact,
      },
      { entity_kind: 'staff', method: 'previous', has_search: false, compact: false },
    );
    assert.equal(captured[1].properties?.method, 'next');

    // Open picker, search, select a different item -> emits picker with has_search: true
    const pickerTrigger = screen.getByRole('button', {
      name: /Coach Beta|2\/7|switch staff member/i,
    });
    fireEvent.click(pickerTrigger);
    const searchInput = screen.getByPlaceholderText(/Filter|Search/i);
    fireEvent.change(searchInput, { target: { value: 'Gamma' } });
    fireEvent.click(screen.getByRole('option', { name: /Coach Gamma/i }));

    assert.equal(captured.length, 3);
    assert.deepEqual(
      {
        entity_kind: captured[2].properties?.entity_kind,
        method: captured[2].properties?.method,
        has_search: captured[2].properties?.has_search,
        compact: captured[2].properties?.compact,
      },
      { entity_kind: 'staff', method: 'picker', has_search: true, compact: false },
    );

    // Zero PII
    for (const entry of captured) {
      const json = JSON.stringify(entry.properties ?? {});
      assert.equal(json.includes('Coach'), false);
      assert.equal(json.includes('Gamma'), false);
      assert.equal(json.includes('s-1'), false);
    }
  });

  test('StaffDetailModal emits entity_detail_modal_opened once per closed-to-open transition with is_managed_club', () => {
    const staff1 = makeStaffRecord({ id: 'st-1', name: 'Marc Peeters' });
    const staff2 = makeStaffRecord({ id: 'st-2', name: 'Jan Verhoeven' });

    const { rerender } = render(
      <StaffDetailModal staff={staff1} isManagedClub={true} onClose={() => {}} />,
    );

    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'entity_detail_modal_opened');
    assert.equal(captured[0].properties?.entity_kind, 'staff');
    assert.equal(captured[0].properties?.is_managed_club, true);
    assert.equal(captured[0].properties?.has_switcher, false);

    // Switching staff in place must not re-fire
    rerender(<StaffDetailModal staff={staff2} isManagedClub={false} onClose={() => {}} />);
    assert.equal(captured.length, 1);

    // Closing and reopening emits again
    rerender(<StaffDetailModal staff={null} isManagedClub={false} onClose={() => {}} />);
    rerender(<StaffDetailModal staff={staff2} isManagedClub={false} onClose={() => {}} />);
    assert.equal(captured.length, 2);
    assert.equal(captured[1].properties?.is_managed_club, false);
  });

  test('ScoutTargetDetailModal emits entity_detail_modal_opened once per open with has_verified_quote and is_tracked', () => {
    const target1 = makeScoutTarget({ uid: 101, name: 'Kobe Vermeulen' });
    const target2 = makeScoutTarget({ uid: 102, name: 'Niels De Vries' });

    const { rerender } = render(
      <ScoutTargetDetailModal
        target={target1}
        agentQuote={makeVerifiedAgentQuote(101)}
        squadPlayers={[]}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        isTracked={true}
        onClose={() => {}}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
      />,
    );

    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'entity_detail_modal_opened');
    assert.equal(captured[0].properties?.entity_kind, 'scout_target');
    assert.equal(captured[0].properties?.has_verified_quote, true);
    assert.equal(captured[0].properties?.is_tracked, true);
    assert.equal(captured[0].properties?.has_switcher, false);

    // Switching target in place must not re-fire
    rerender(
      <ScoutTargetDetailModal
        target={target2}
        agentQuote={null}
        squadPlayers={[]}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        isTracked={false}
        onClose={() => {}}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
      />,
    );
    assert.equal(captured.length, 1);

    // Closing and reopening fires again with updated flags
    rerender(
      <ScoutTargetDetailModal
        target={null}
        agentQuote={null}
        squadPlayers={[]}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        isTracked={false}
        onClose={() => {}}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
      />,
    );
    rerender(
      <ScoutTargetDetailModal
        target={target2}
        agentQuote={null}
        squadPlayers={[]}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        isTracked={false}
        onClose={() => {}}
        onToggleTrack={() => {}}
        onAskAnalyst={() => {}}
      />,
    );
    assert.equal(captured.length, 2);
    assert.equal(captured[1].properties?.has_verified_quote, false);
    assert.equal(captured[1].properties?.is_tracked, false);
  });
});
