import assert from 'node:assert/strict';
import test from 'node:test';
import { undoShortlistRemoval } from './useRecruitmentState.ts';
import { loadTrackedScoutTargets, saveTrackedScoutTargets } from '../services/fmStorage.ts';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus.ts';
import type { RecruitmentTarget } from '../types/fmSave.ts';

function makeTarget(name: string, uid: number): RecruitmentTarget {
  return {
    uid,
    name,
    age: 22,
    club: 'KVV Zelzate',
    nationality: 'Belgium',
    primaryPosition: 'CM',
    isFreeAgent: false,
    contractExpiryMonths: 18,
    estimatedValueEur: 250000,
    demandedWageEur: 1200,
    isLoanCandidate: false,
    transferValueState: 'ok',
    attributes: {},
  } as RecruitmentTarget;
}

function withFakeLocalStorage(fn: (store: Map<string, string>) => void): void {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  (globalThis as { window?: unknown }).window = { localStorage };
  try {
    fn(store);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
}

test('undoShortlistRemoval restores targets in memory and persists them to localStorage across reloads', () => {
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => received.push(m));

  try {
    withFakeLocalStorage(() => {
      const previous = [makeTarget('Joris De Vries', 101), makeTarget('Milan Peeters', 202)];
      // Simulate removal having persisted an empty list
      assert.equal(saveTrackedScoutTargets([]), true);
      assert.deepEqual(loadTrackedScoutTargets(), []);

      let inMemory: RecruitmentTarget[] = [];
      const didSave = undoShortlistRemoval(previous, (targets) => {
        inMemory = targets;
      });

      assert.equal(didSave, true);
      assert.deepEqual(inMemory, previous);
      // Reloading from localStorage preserves the undone shortlist
      assert.deepEqual(
        loadTrackedScoutTargets().map((t) => t.name),
        ['Joris De Vries', 'Milan Peeters'],
      );
      assert.equal(received.length, 0);
    });
  } finally {
    off();
  }
});

test('undoShortlistRemoval restores in memory and emits an error toast when localStorage rejects the write', () => {
  __resetFeedbackBusForTests();
  const received: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => received.push(m));

  try {
    const previous = [makeTarget('Joris De Vries', 101)];
    let inMemory: RecruitmentTarget[] = [];

    const didSave = undoShortlistRemoval(
      previous,
      (targets) => {
        inMemory = targets;
      },
      {
        saveTargets: () => false,
      },
    );

    assert.equal(didSave, false);
    assert.deepEqual(inMemory, previous);
    assert.equal(received.length, 1);
    assert.equal(received[0]?.tone, 'error');
    assert.match(received[0]?.text ?? '', /could not save to browser storage/i);
  } finally {
    off();
  }
});
