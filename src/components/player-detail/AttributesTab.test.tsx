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
import type { PlayerRecord } from '../../types/fm27';
import type { Fm27RoleItem } from '../../utils/fm27RoleMatcher';
import { buildRoleWeightKey } from '../../utils/roleAttributeFit';
import { AttributesTab, type MobileAttrGroup } from './AttributesTab';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    number: 10,
    name: 'Sam Peeters',
    age: 24,
    position: 'AM (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 8000,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.3,
    apps: '20',
    minutes: 1700,
    goals: 8,
    assists: 7,
    xG: 6.5,
    xGPer90: 0.35,
    xA: 6.0,
    xAPer90: 0.32,
    drbPer90: 2.0,
    prPassesPer90: 4.0,
    hdrPct: 45,
    intPer90: 0.6,
    tckPct: 55,
    attributes: {
      passing: 16,
      vision: 15,
      technique: 15,
      decisions: 14,
      pace: 14,
      stamina: 13,
    },
    last5Ratings: [
      { date: '2026-09-01', rating: 7.4, goals: 1, assists: 0, position: 'AMC' },
      { date: '2026-09-08', rating: 7.8, goals: 0, assists: 1, position: 'AMC' },
      { date: '2026-09-15', rating: 7.1, goals: 0, assists: 0, position: '' },
    ],
    ipRole: 'Advanced Playmaker',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

const IP_ROLES: Fm27RoleItem[] = [
  {
    name: 'Advanced Playmaker',
    phase: 'In Possession',
    positionGroup: 'AM (C)',
    attributes: {
      primary: ['passing', 'vision'],
      secondary: ['technique'],
    },
  },
  {
    name: 'Shadow Striker',
    phase: 'In Possession',
    positionGroup: 'AM (C)',
    attributes: {
      primary: ['finishing', 'offTheBall'],
      secondary: ['pace'],
    },
  },
];

const OOP_ROLES: Fm27RoleItem[] = [
  {
    name: 'Pressing Forward',
    phase: 'Out of Possession',
    positionGroup: 'AM (C)',
    attributes: {
      primary: ['workRate', 'stamina'],
      secondary: ['pace'],
    },
  },
  {
    name: 'Central Midfielder',
    phase: 'Out of Possession',
    positionGroup: 'M (C)',
    attributes: {
      primary: ['decisions'],
      secondary: ['passing'],
    },
  },
];

describe('AttributesTab interactive role selectors, mobile filter, and GK mode', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders outfield badges, form trend, traits, highlights, and invokes role & mobile group callbacks', () => {
    const selectedIp: string[] = [];
    const selectedOop: string[] = [];
    const selectedGroups: MobileAttrGroup[] = [];

    const customKey = buildRoleWeightKey('in', 'Advanced Playmaker');
    const customOopKey = buildRoleWeightKey('out', 'Pressing Forward');

    const { rerender } = render(
      <AttributesTab
        player={makePlayer()}
        scoutBadges={['Injury-Prone', 'Big Matches']}
        traits={['Tries Killer Balls Often', 'Dictates Tempo']}
        formTrend={{
          averageRating: 7.43,
          trend: 'improving',
          recentRatings: [7.4, 7.8, 7.1],
        }}
        isGoalkeeper={false}
        gkAttrs={[]}
        technicalAttrs={[
          { label: 'Passing', value: 16 },
          { label: 'Technique', value: 15 },
          { label: 'Crossing', value: null },
        ]}
        mentalAttrs={[{ label: 'Vision', value: 15 }]}
        physicalAttrs={[{ label: 'Pace', value: 14 }]}
        highlightedKeys={{
          keySet: new Set(['passing', 'vision']),
          prefSet: new Set(['technique']),
        }}
        scopedIpRoles={IP_ROLES}
        scopedOopRoles={OOP_ROLES}
        effectiveIpRole="Advanced Playmaker"
        effectiveOopRole="Pressing Forward"
        naturalDefaults={{ ipRole: 'Advanced Playmaker', oopRole: 'Pressing Forward' }}
        mobileAttrGroup="all"
        onMobileAttrGroupChange={(g) => selectedGroups.push(g)}
        onSelectIpRole={(r) => selectedIp.push(r)}
        onSelectOopRole={(r) => selectedOop.push(r)}
        customRoleWeights={{
          [customKey]: { passing: 2 },
          [customOopKey]: { stamina: 2 },
        }}
      />,
    );

    assert.ok(screen.getByText('Injury-Prone'));
    assert.ok(screen.getByText('Big Matches'));
    assert.ok(screen.getByText('7.43'));
    assert.ok(screen.getByText('improving'));
    assert.ok(screen.getByText('Tries Killer Balls Often'));
    assert.ok(screen.getByText('Technical (14)'));
    assert.ok(screen.getByText('--'));

    // Change IP and OOP selects
    fireEvent.change(screen.getByLabelText('In-Possession (IP) Role Highlight'), {
      target: { value: 'Shadow Striker' },
    });
    fireEvent.change(screen.getByLabelText('Out-of-Possession (OOP) Role Highlight'), {
      target: { value: 'Central Midfielder' },
    });
    assert.deepEqual(selectedIp, ['Shadow Striker']);
    assert.deepEqual(selectedOop, ['Central Midfielder']);

    // Click mobile pillar buttons
    fireEvent.click(screen.getByRole('button', { name: 'Tech' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mental' }));
    fireEvent.click(screen.getByRole('button', { name: 'Phys' }));
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    assert.deepEqual(selectedGroups, ['primary', 'mental', 'physical', 'all']);

    // Rerender with declining trend + empty badges/traits + GK mode
    rerender(
      <AttributesTab
        player={makePlayer({ position: 'GK', last5Ratings: [] })}
        scoutBadges={[]}
        traits={[]}
        formTrend={{
          averageRating: 6.4,
          trend: 'declining',
          recentRatings: [6.5, 6.3],
        }}
        isGoalkeeper
        gkAttrs={[{ label: 'Reflexes', value: 15 }]}
        technicalAttrs={[{ label: 'Passing', value: 11 }]}
        mentalAttrs={[{ label: 'Positioning', value: 14 }]}
        physicalAttrs={[{ label: 'Agility', value: 13 }]}
        highlightedKeys={{ keySet: new Set(['reflexes']), prefSet: new Set() }}
        scopedIpRoles={IP_ROLES}
        scopedOopRoles={OOP_ROLES}
        effectiveIpRole="Advanced Playmaker"
        effectiveOopRole="Pressing Forward"
        naturalDefaults={{ ipRole: 'Advanced Playmaker', oopRole: 'Pressing Forward' }}
        mobileAttrGroup="primary"
        onMobileAttrGroupChange={() => {}}
        onSelectIpRole={() => {}}
        onSelectOopRole={() => {}}
      />,
    );

    assert.ok(screen.getByText('No flagged scout traits'));
    assert.ok(screen.getByText('No player traits recorded'));
    assert.ok(screen.getByText('declining'));
    assert.ok(screen.getByText('Goalkeeping (11)'));
    assert.ok(screen.getByText('Technical Outfield Attributes (14)'));
    assert.ok(screen.getByRole('button', { name: 'GK' }));
  });
});
