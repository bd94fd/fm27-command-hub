import assert from 'node:assert/strict';
import test from 'node:test';
import {
  executePersistAttempt,
  hasPersistableContent,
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

test('executePersistAttempt calls onPersistFailed once per failure streak when save returns false', async () => {
  const failureNotifiedRef = { current: false };
  const reasons: string[] = [];
  let persistedCount = 0;

  await executePersistAttempt({
    snapshot: empty(),
    saveFn: async () => false,
    isCancelled: () => false,
    failureNotifiedRef,
    onPersisted: () => {
      persistedCount += 1;
    },
    onPersistFailed: (reason) => reasons.push(reason),
  });

  // Second consecutive failure in the same streak should not spam the user.
  await executePersistAttempt({
    snapshot: empty(),
    saveFn: async () => false,
    isCancelled: () => false,
    failureNotifiedRef,
    onPersisted: () => {
      persistedCount += 1;
    },
    onPersistFailed: (reason) => reasons.push(reason),
  });

  assert.equal(persistedCount, 0);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0] ?? '', /Browser storage is full or unavailable/);

  // A successful save resets the streak so a later failure notifies again.
  await executePersistAttempt({
    snapshot: empty(),
    saveFn: async () => true,
    isCancelled: () => false,
    failureNotifiedRef,
    onPersisted: () => {
      persistedCount += 1;
    },
    onPersistFailed: (reason) => reasons.push(reason),
  });

  assert.equal(persistedCount, 1);
  assert.equal(failureNotifiedRef.current, false);

  await executePersistAttempt({
    snapshot: empty(),
    saveFn: async () => false,
    isCancelled: () => false,
    failureNotifiedRef,
    onPersisted: () => {
      persistedCount += 1;
    },
    onPersistFailed: (reason) => reasons.push(reason),
  });

  assert.equal(reasons.length, 2);
});

test('executePersistAttempt notifies once per streak when save rejects and uses error message', async () => {
  const failureNotifiedRef = { current: false };
  const reasons: string[] = [];

  await executePersistAttempt({
    snapshot: empty(),
    saveFn: async () => {
      throw new Error('QuotaExceededError');
    },
    isCancelled: () => false,
    failureNotifiedRef,
    onPersisted: () => {},
    onPersistFailed: (reason) => reasons.push(reason),
  });

  await executePersistAttempt({
    snapshot: empty(),
    saveFn: async () => {
      throw new Error('Second error in streak');
    },
    isCancelled: () => false,
    failureNotifiedRef,
    onPersisted: () => {},
    onPersistFailed: (reason) => reasons.push(reason),
  });

  assert.deepEqual(reasons, ['QuotaExceededError']);
});

test('executePersistAttempt falls back to default reason for non-Error rejections and ignores cancelled attempts', async () => {
  const failureNotifiedRef = { current: false };
  const reasons: string[] = [];
  let persistedCount = 0;

  await executePersistAttempt({
    snapshot: empty(),
    saveFn: async () => false,
    isCancelled: () => true,
    failureNotifiedRef,
    onPersisted: () => {
      persistedCount += 1;
    },
    onPersistFailed: (reason) => reasons.push(reason),
  });

  assert.equal(persistedCount, 0);
  assert.equal(reasons.length, 0);
  assert.equal(failureNotifiedRef.current, false);

  await executePersistAttempt({
    snapshot: empty(),
    saveFn: async () => {
      throw 'disk full';
    },
    isCancelled: () => false,
    failureNotifiedRef,
    onPersisted: () => {
      persistedCount += 1;
    },
    onPersistFailed: (reason) => reasons.push(reason),
  });

  assert.equal(reasons.length, 1);
  assert.match(reasons[0] ?? '', /Browser storage is full or unavailable/);
});
