import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearClubMentoringPlan,
  MENTORING_PLAN_STORAGE_KEY,
  normalizeMentoringClubKey,
  normalizeMentoringPlanStore,
  parseMentoringPlanStore,
  readClubMentoringPlan,
  writeClubMentoringPlan,
} from './mentoringPlan.ts';
import type { WritableStorage } from '../utils/browserStorage.ts';

function createMemoryStorage(): WritableStorage & {
  map: Map<string, string>;
  removeItem: (key: string) => void;
} {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

test('R373: mentoringPlan persists custom groups and applied checklist state per club and clears cleanly', () => {
  const storage = createMemoryStorage();
  const clubA = normalizeMentoringClubKey('FC Northbridge');
  const clubB = normalizeMentoringClubKey('Bristol City');
  assert.equal(clubA, 'club:fc-northbridge');
  assert.equal(normalizeMentoringClubKey(''), 'club:default');

  const writeA = writeClubMentoringPlan(storage, clubA, {
    groups: [
      {
        id: 'group-1',
        label: 'Attackers Unit',
        mentorIds: ['m-1', 'm-2'],
        menteeIds: ['y-1', 'y-2'],
        applied: true,
      },
    ],
    updatedAt: '2026-11-14T12:00:00.000Z',
  });
  assert.equal(writeA.ok, true);
  assert.ok(storage.map.has(MENTORING_PLAN_STORAGE_KEY));

  writeClubMentoringPlan(storage, clubB, {
    groups: [
      {
        id: 'group-1',
        label: 'Defenders Unit',
        mentorIds: ['m-9'],
        menteeIds: ['y-8', 'y-9'],
        applied: false,
      },
    ],
    updatedAt: '2026-11-14T12:05:00.000Z',
  });

  const loadedA = readClubMentoringPlan(storage, clubA);
  const loadedB = readClubMentoringPlan(storage, clubB);
  assert.equal(loadedA?.groups[0]?.applied, true);
  assert.deepEqual(loadedA?.groups[0]?.mentorIds, ['m-1', 'm-2']);
  assert.equal(loadedB?.groups[0]?.label, 'Defenders Unit');
  assert.equal(loadedB?.groups[0]?.applied, false);

  const cleared = clearClubMentoringPlan(storage, clubA);
  assert.equal(cleared.ok, true);
  assert.equal(readClubMentoringPlan(storage, clubA), null);
  assert.equal(readClubMentoringPlan(storage, clubB)?.groups.length, 1);
});

test('R373: normalizeMentoringPlanStore strips malformed payloads, duplicate IDs, and unavailable storage writes', () => {
  assert.deepEqual(parseMentoringPlanStore('not-json'), { v: 1, clubs: {} });
  const normalized = normalizeMentoringPlanStore({
    v: 1,
    clubs: {
      '': { groups: [{ id: 'g1', label: 'Bad', mentorIds: ['a'], menteeIds: [], applied: false }] },
      'club:valid': {
        updatedAt: '2026-11-14T12:00:00.000Z',
        groups: [
          null,
          {
            id: 'g1',
            label: '  Midfielders Unit  ',
            mentorIds: ['p1', 'p1', ''],
            menteeIds: ['p1', 'p2', 'p2'],
            applied: 1,
          },
          {
            id: 'g1',
            label: 'Duplicate ID dropped',
            mentorIds: ['p9'],
            menteeIds: [],
            applied: false,
          },
        ],
      },
    },
  });

  const club = normalized.clubs['club:valid'];
  assert.equal(club?.groups.length, 1);
  assert.equal(club?.groups[0]?.label, 'Midfielders Unit');
  assert.deepEqual(club?.groups[0]?.mentorIds, ['p1']);
  assert.deepEqual(club?.groups[0]?.menteeIds, ['p2']);
  assert.equal(club?.groups[0]?.applied, true);

  const unavailable = writeClubMentoringPlan(null, 'club:valid', {
    groups: [],
    updatedAt: '2026-11-14T12:00:00.000Z',
  });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.unavailable, true);
});
