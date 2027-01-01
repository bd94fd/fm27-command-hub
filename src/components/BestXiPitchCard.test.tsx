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
import type { BestXiLineup } from '../utils/bestXiPitch';
import { BestXiPitchCard } from './BestXiPitchCard';

function makeLineup(): BestXiLineup {
  const fillerSlots = [
    {
      slotId: 'lb',
      label: 'LB',
      x: 18,
      y: 74,
      uid: 2,
      name: 'Pervis Estupinan',
      shortName: 'Estupinan',
      position: 'D (L)',
      rating: 7.12,
      minutes: 2100,
      goals: 1,
      assists: 6,
      isNewArrival: false,
    },
    {
      slotId: 'lcb',
      label: 'LCB',
      x: 38,
      y: 76,
      uid: 3,
      name: 'Lewis Dunk',
      shortName: 'Dunk',
      position: 'D (C)',
      rating: 7.21,
      minutes: 2300,
      goals: 3,
      assists: 1,
      isNewArrival: false,
    },
    {
      slotId: 'rcb',
      label: 'RCB',
      x: 62,
      y: 76,
      uid: 4,
      name: 'Jan Paul van Hecke',
      shortName: 'van Hecke',
      position: 'D (C)',
      rating: 7.18,
      minutes: 2250,
      goals: 1,
      assists: 2,
      isNewArrival: false,
    },
    {
      slotId: 'rb',
      label: 'RB',
      x: 82,
      y: 74,
      uid: 5,
      name: 'Joel Veltman',
      shortName: 'Veltman',
      position: 'D (R)',
      rating: 7.05,
      minutes: 1950,
      goals: 0,
      assists: 3,
      isNewArrival: false,
    },
    {
      slotId: 'dm',
      label: 'DM',
      x: 50,
      y: 58,
      uid: 6,
      name: 'Carlos Baleba',
      shortName: 'Baleba',
      position: 'DM',
      rating: 7.28,
      minutes: 2200,
      goals: 2,
      assists: 4,
      isNewArrival: false,
    },
    {
      slotId: 'lcm',
      label: 'LCM',
      x: 34,
      y: 46,
      uid: 7,
      name: 'Yasin Ayari',
      shortName: 'Ayari',
      position: 'M (C)',
      rating: 7.09,
      minutes: 1850,
      goals: 3,
      assists: 5,
      isNewArrival: false,
    },
    {
      slotId: 'rcm',
      label: 'RCM',
      x: 66,
      y: 46,
      uid: 8,
      name: "Matt O'Riley",
      shortName: "O'Riley",
      position: 'M (C)',
      rating: 7.15,
      minutes: 1900,
      goals: 4,
      assists: 7,
      isNewArrival: false,
    },
    {
      slotId: 'lw',
      label: 'LW',
      x: 20,
      y: 28,
      uid: 10,
      name: 'Kaoru Mitoma',
      shortName: 'Mitoma',
      position: 'AM (L)',
      rating: 7.42,
      minutes: 2350,
      goals: 9,
      assists: 8,
      isNewArrival: false,
    },
    {
      slotId: 'rw',
      label: 'RW',
      x: 80,
      y: 28,
      uid: 11,
      name: 'Yankuba Minteh',
      shortName: 'Minteh',
      position: 'AM (R)',
      rating: 7.22,
      minutes: 2000,
      goals: 7,
      assists: 6,
      isNewArrival: false,
    },
  ];
  return {
    formation: '4-3-3 DM Wide',
    newArrivalCount: 1,
    hasNewArrivals: true,
    slots: [
      {
        slotId: 'gk',
        label: 'GK',
        x: 50,
        y: 90,
        uid: 1,
        name: 'Emiliano Martinez-Rodriguez',
        shortName: 'Martinez-R.',
        position: 'GK',
        rating: 7.34,
        minutes: 2400,
        goals: 0,
        assists: 0,
        isNewArrival: false,
      },
      ...fillerSlots,
      {
        slotId: 'st',
        label: 'ST',
        x: 50,
        y: 16,
        uid: 9,
        name: 'Alexander Isaksson',
        shortName: 'Isaksson',
        position: 'ST (C)',
        rating: null,
        minutes: 1800,
        goals: 12,
        assists: 3,
        isNewArrival: true,
      },
    ],
  };
}

describe('BestXiPitchCard (R840 SVG accessibility)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('exposes full aria-label with slot, full name, rating, and arrival status on selectable SVG nodes and hides child text', () => {
    const selectedUids: number[] = [];
    render(
      <BestXiPitchCard
        lineup={makeLineup()}
        title="Season Best XI"
        onSelectPlayer={(uid) => selectedUids.push(uid)}
      />,
    );

    const gkNode = screen.getByRole('button', {
      name: /GK .* 7\.34 — Emiliano Martinez-Rodriguez, rating 7\.34, Returning starter/,
    });
    const stNode = screen.getByRole('button', {
      name: /ST .* — Alexander Isaksson, New arrival/,
    });

    assert.equal(gkNode.tagName.toLowerCase(), 'g');
    assert.equal(stNode.tagName.toLowerCase(), 'g');

    // Child <text> elements inside selectable <g> nodes are aria-hidden="true"
    for (const node of [gkNode, stNode]) {
      const texts = Array.from(node.querySelectorAll('text')).filter(
        (el): el is Element => el instanceof Element,
      );
      assert.ok(texts.length >= 2, 'Expected slot and name <text> elements');
      for (const t of texts) {
        assert.equal(t.getAttribute('aria-hidden'), 'true');
      }
    }

    fireEvent.click(gkNode);
    fireEvent.keyDown(stNode, { key: 'Enter' });
    assert.deepEqual(selectedUids, [1, 9]);
  });

  test('omits arrival status from SVG node aria-label when arrival legend is hidden', () => {
    const baseLineup = makeLineup();
    const lineupWithoutArrivals: BestXiLineup = {
      ...baseLineup,
      hasNewArrivals: false,
      newArrivalCount: 0,
      slots: baseLineup.slots.map((slot) => ({ ...slot, isNewArrival: false })),
    };
    render(
      <BestXiPitchCard
        lineup={lineupWithoutArrivals}
        title="Season Best XI"
        onSelectPlayer={() => {}}
      />,
    );

    const gkNode = screen.getByRole('button', {
      name: /GK .* 7\.34 — Emiliano Martinez-Rodriguez, rating 7\.34$/,
    });
    const stNode = screen.getByRole('button', {
      name: /ST .* — Alexander Isaksson$/,
    });
    assert.ok(gkNode);
    assert.ok(stNode);
  });
});
