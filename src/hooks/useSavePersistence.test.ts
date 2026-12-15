import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_PERSIST_FAILED_REASON,
  hasPersistableContent,
  persistSnapshotWithFeedback,
  type PersistableSnapshot,
} from './useSavePersistence.ts';

const empty = (): PersistableSnapshot => ({
  saveDate: '--',
  nextFixture: '--',
  leagueStandingSub: '--',
  wageSpend: '--',
  balance: '--',
  players: [],
  matches: [],
  staff: [],
  recruitmentCases: [],
  shortlists: [],
  hydratedFmSave: null,
});

test('an empty hub is not written to storage', () => {
  assert.equal(hasPersistableContent(empty()), false);
});

test('any user-owned list makes the snapshot worth writing', () => {
  const withPlayer = { ...empty(), players: [{ name: 'Keeper' }] } as PersistableSnapshot;
  assert.equal(hasPersistableContent(withPlayer), true);

  const withMatch = { ...empty(), matches: [{ id: 'm1' }] } as PersistableSnapshot;
  assert.equal(hasPersistableContent(withMatch), true);

  const withStaff = { ...empty(), staff: [{ name: 'Coach' }] } as PersistableSnapshot;
  assert.equal(hasPersistableContent(withStaff), true);

  const withCase = {
    ...empty(),
    recruitmentCases: [{ id: 'c1' }],
  } as PersistableSnapshot;
  assert.equal(hasPersistableContent(withCase), true);

  const withShortlist = {
    ...empty(),
    shortlists: [{ id: 's1' }],
  } as PersistableSnapshot;
  assert.equal(hasPersistableContent(withShortlist), true);
});

test('a decoded save alone does not trigger the list-based autosave', () => {
  const decodedOnly = {
    ...empty(),
    hydratedFmSave: { decodedPayload: { meta: { clubName: 'KVV Zelzate' } } },
  } as unknown as PersistableSnapshot;
  assert.equal(hasPersistableContent(decodedOnly), false);
});

test('persistSnapshotWithFeedback surfaces didSave === false once per failure streak and resets after success', async () => {
  const snapshot = { ...empty(), players: [{ name: 'Keeper' }] } as PersistableSnapshot;
  const failureNotifiedRef = { current: false };
  const persistedCalls: number[] = [];
  const failureReasons: string[] = [];

  const firstFail = await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => persistedCalls.push(1),
    onPersistFailed: (reason) => failureReasons.push(reason),
    failureNotifiedRef,
    saveFn: async () => false,
  });
  assert.equal(firstFail, false);
  assert.deepEqual(failureReasons, [DEFAULT_PERSIST_FAILED_REASON]);
  assert.equal(persistedCalls.length, 0);

  // Second consecutive failure is throttled
  const secondFail = await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => persistedCalls.push(1),
    onPersistFailed: (reason) => failureReasons.push(reason),
    failureNotifiedRef,
    saveFn: async () => false,
  });
  assert.equal(secondFail, false);
  assert.equal(failureReasons.length, 1);

  // Successful save resets the failure streak
  const recovered = await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => persistedCalls.push(1),
    onPersistFailed: (reason) => failureReasons.push(reason),
    failureNotifiedRef,
    saveFn: async () => true,
  });
  assert.equal(recovered, true);
  assert.equal(persistedCalls.length, 1);
  assert.equal(failureNotifiedRef.current, false);

  // Next failure notifies again
  await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => persistedCalls.push(1),
    onPersistFailed: (reason) => failureReasons.push(reason),
    failureNotifiedRef,
    saveFn: async () => false,
  });
  assert.equal(failureReasons.length, 2);
});

test('persistSnapshotWithFeedback surfaces rejected storage writes and ignores cancelled flushes', async () => {
  const snapshot = { ...empty(), players: [{ name: 'Keeper' }] } as PersistableSnapshot;
  const failureNotifiedRef = { current: false };
  const failureReasons: string[] = [];

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const failed = await persistSnapshotWithFeedback(snapshot, {
      onPersisted: () => {},
      onPersistFailed: (reason) => failureReasons.push(reason),
      failureNotifiedRef,
      saveFn: async () => {
        throw new Error('QuotaExceededError');
      },
    });
    assert.equal(failed, false);
    assert.deepEqual(failureReasons, [DEFAULT_PERSIST_FAILED_REASON]);

    // Second consecutive rejection is throttled
    await persistSnapshotWithFeedback(snapshot, {
      onPersisted: () => {},
      onPersistFailed: (reason) => failureReasons.push(reason),
      failureNotifiedRef,
      saveFn: async () => {
        throw new Error('Second error in streak');
      },
    });
    assert.equal(failureReasons.length, 1);

    // Cancelled flush does not notify even on a fresh failure streak
    const freshRef = { current: false };
    await persistSnapshotWithFeedback(snapshot, {
      onPersisted: () => {},
      onPersistFailed: (reason) => failureReasons.push(reason),
      failureNotifiedRef: freshRef,
      isCancelled: () => true,
      saveFn: async () => false,
    });
    assert.equal(failureReasons.length, 1);
  } finally {
    console.warn = originalWarn;
  }
});
