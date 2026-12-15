import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFmSaveImportController,
  type FmSaveImportDeps,
  type PreSyncBaseline,
} from './useFmSaveImport.ts';
import type { DecodedFmSavePayload, HydratedSaveState } from '../utils/fmSaveHydrator.ts';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27.ts';
import type { DeepJourneyReport } from '../services/saveCache.ts';
import type { BackgroundSyncStatus } from '../components/shell/backgroundSync.ts';

function makeDecodedPayload(
  clubName: string,
  playerName: string,
  dateDmy: string,
): DecodedFmSavePayload {
  return {
    meta: {
      game: 'FM27',
      build: '27.1.0',
      knownBuild: true,
      saveName: `${clubName.toLowerCase().replace(/\s+/g, '_')}.fm`,
      gameDateIso: '2027-03-14',
      gameDateDmy: dateDmy,
      clubUid: clubName === 'Wrexham' ? 101 : 202,
      clubName,
      managerName: 'Phil Parkinson',
      balance: 2_500_000,
      fmsaveVersion: '0.18.5',
      fastSync: false,
    },
    players: [
      {
        uid: clubName === 'Wrexham' ? 1 : 2,
        name: playerName,
        position: 'ST',
        attributes: { finishing: 14, pace: 15 },
      },
    ],
    staff: [
      {
        uid: 99,
        name: `${clubName} Coach`,
        role: 'Assistant Manager',
      },
    ],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
  } as unknown as DecodedFmSavePayload;
}

function makeHarness() {
  const initialHydrated = {
    decodedPayload: makeDecodedPayload('Wrexham', 'Paul Mullin', '10/03/2027'),
    updatedSquad: [],
    updatedStaff: [],
    updatedMatches: [],
    saveDateLabel: '10/03/2027',
  } as unknown as HydratedSaveState;

  const state = {
    players: [{ id: 'p1', name: 'Paul Mullin' } as unknown as PlayerRecord],
    staff: [{ id: 's1', name: 'Steve Parkin' } as unknown as StaffRecord],
    matches: [{ id: 'm1', opponent: 'Birmingham' } as unknown as MatchLogEntry],
    saveDate: '10/03/2027',
    nextFixture: 'vs Stockport (H)',
    leagueStandingSub: '2nd · League One · 72 pts',
    wageSpend: '£110K/wk',
    balance: '£4.2M',
    hydratedFmSave: initialHydrated as HydratedSaveState | null,
    snapshotResetNonce: 0,
    latestJourneyReport: null as DeepJourneyReport | null,
    backgroundSyncStatus: {
      label: 'Syncing…',
      clubCoreReady: false,
    } as BackgroundSyncStatus | null,
  };

  const events: string[] = [];
  const toasts: string[] = [];

  const depsRef = {
    current: null as unknown as FmSaveImportDeps,
  };

  const syncDeps = () => {
    depsRef.current = {
      players: state.players,
      staff: state.staff,
      matches: state.matches,
      saveDate: state.saveDate,
      nextFixture: state.nextFixture,
      leagueStandingSub: state.leagueStandingSub,
      wageSpend: state.wageSpend,
      balance: state.balance,
      hydratedFmSave: state.hydratedFmSave,
      setPlayers: (next) => {
        state.players = typeof next === 'function' ? next(state.players) : next;
        syncDeps();
      },
      setStaff: (next) => {
        state.staff = typeof next === 'function' ? next(state.staff) : next;
        syncDeps();
      },
      setMatches: (next) => {
        state.matches = typeof next === 'function' ? next(state.matches) : next;
        syncDeps();
      },
      setSaveDate: (next) => {
        state.saveDate = typeof next === 'function' ? next(state.saveDate) : next;
        syncDeps();
      },
      setNextFixture: (next) => {
        state.nextFixture = typeof next === 'function' ? next(state.nextFixture) : next;
        syncDeps();
      },
      setLeagueStandingSub: (next) => {
        state.leagueStandingSub = typeof next === 'function' ? next(state.leagueStandingSub) : next;
        syncDeps();
      },
      setWageSpend: (next) => {
        state.wageSpend = typeof next === 'function' ? next(state.wageSpend) : next;
        syncDeps();
      },
      setBalance: (next) => {
        state.balance = typeof next === 'function' ? next(state.balance) : next;
        syncDeps();
      },
      setHydratedFmSave: (next) => {
        state.hydratedFmSave = typeof next === 'function' ? next(state.hydratedFmSave) : next;
        syncDeps();
      },
      setSnapshotResetNonce: (next) => {
        state.snapshotResetNonce =
          typeof next === 'function' ? next(state.snapshotResetNonce) : next;
      },
      setLatestJourneyReport: (report) => {
        state.latestJourneyReport = report;
      },
      setBackgroundSyncStatus: (status) => {
        state.backgroundSyncStatus = status;
      },
      showGlobalToast: (msg) => {
        toasts.push(msg);
      },
      pauseAutosave: () => {
        events.push('pauseAutosave');
      },
      resumeAutosave: () => {
        events.push('resumeAutosave');
      },
    };
  };
  syncDeps();

  const preSyncBaselineRef: { current: PreSyncBaseline | null } = { current: null };
  const latestJourneyPromiseRef: { current: Promise<DeepJourneyReport | null> | null } = {
    current: null,
  };
  const importEpochRef = { current: 0 };

  const controller = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    latestJourneyPromiseRef,
    importEpochRef,
  );

  return { state, initialHydrated, events, toasts, controller, preSyncBaselineRef };
}

test('R214: interim checkpoint captures full baseline, pauses autosave, and rollback restores prior club state intact', async () => {
  const { state, initialHydrated, events, toasts, controller, preSyncBaselineRef } = makeHarness();
  const initialPlayers = state.players;
  const initialStaff = state.staff;
  const initialMatches = state.matches;

  const incomingInterim = makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027');
  await controller.applyDecodedSave(incomingInterim, { isInterimCheckpoint: true });

  // Autosave paused and NOT resumed during interim checkpoint
  assert.deepEqual(events, ['pauseAutosave']);
  assert.ok(preSyncBaselineRef.current, 'Expected full pre-sync baseline to be captured');
  assert.equal(preSyncBaselineRef.current?.clubName, 'Wrexham');
  assert.equal(preSyncBaselineRef.current?.players, initialPlayers);
  assert.equal(preSyncBaselineRef.current?.staff, initialStaff);
  assert.equal(preSyncBaselineRef.current?.matches, initialMatches);
  assert.equal(preSyncBaselineRef.current?.saveDate, '10/03/2027');
  assert.equal(preSyncBaselineRef.current?.nextFixture, 'vs Stockport (H)');
  assert.equal(preSyncBaselineRef.current?.leagueStandingSub, '2nd · League One · 72 pts');
  assert.equal(preSyncBaselineRef.current?.wageSpend, '£110K/wk');
  assert.equal(preSyncBaselineRef.current?.balance, '£4.2M');
  assert.equal(preSyncBaselineRef.current?.hydratedFmSave, initialHydrated);

  // Incoming squad is visible for progressive browsing
  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Arsenal');
  assert.ok(
    state.players.some((p) => p.name === 'Bukayo Saka'),
    'Expected incoming interim squad to include Bukayo Saka',
  );

  // Cancelling mid-decode rolls back every baseline field and resumes autosave
  const didRollback = controller.rollbackInterimSave('cancel');
  assert.equal(didRollback, true);
  assert.equal(preSyncBaselineRef.current, null);
  assert.equal(state.players, initialPlayers);
  assert.equal(state.staff, initialStaff);
  assert.equal(state.matches, initialMatches);
  assert.equal(state.saveDate, '10/03/2027');
  assert.equal(state.nextFixture, 'vs Stockport (H)');
  assert.equal(state.leagueStandingSub, '2nd · League One · 72 pts');
  assert.equal(state.wageSpend, '£110K/wk');
  assert.equal(state.balance, '£4.2M');
  assert.equal(state.hydratedFmSave, initialHydrated);
  assert.equal(state.backgroundSyncStatus, null);
  assert.deepEqual(events, ['pauseAutosave', 'resumeAutosave']);
  assert.match(toasts.at(-1) ?? '', /Import cancelled — Wrexham restored intact/);

  // Repeated rollback is an idempotent no-op
  assert.equal(controller.rollbackInterimSave('cancel'), false);
  assert.deepEqual(events, ['pauseAutosave', 'resumeAutosave']);
});

test('R214: final hydration clears baseline and resumes autosave after interim checkpoint', async () => {
  const { state, events, controller, preSyncBaselineRef } = makeHarness();
  const incoming = makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027');

  await controller.applyDecodedSave(incoming, { isInterimCheckpoint: true });
  assert.deepEqual(events, ['pauseAutosave']);
  assert.ok(preSyncBaselineRef.current);

  // Second interim checkpoint preserves original pre-sync baseline
  await controller.applyDecodedSave(incoming, { isInterimCheckpoint: true });
  assert.equal(preSyncBaselineRef.current?.clubName, 'Wrexham');

  // Final hydration clears baseline and resumes autosave
  await controller.applyDecodedSave(incoming, { isInterimCheckpoint: false });
  assert.equal(preSyncBaselineRef.current, null);
  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Arsenal');
  assert.ok(state.players.some((p) => p.name === 'Bukayo Saka'));
  assert.equal(state.backgroundSyncStatus, null);
  assert.equal(events.at(-1), 'resumeAutosave');
});

test('R214: fatal error rollback restores baseline and shows failure restoration toast', async () => {
  const { state, toasts, events, controller } = makeHarness();
  const incoming = makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027');

  await controller.applyDecodedSave(incoming, { isInterimCheckpoint: true });
  const rolledBack = controller.rollbackInterimSave('error');

  assert.equal(rolledBack, true);
  assert.equal(state.players[0]?.name, 'Paul Mullin');
  assert.deepEqual(events, ['pauseAutosave', 'resumeAutosave']);
  assert.match(toasts.at(-1) ?? '', /Import failed — Wrexham restored/);
});
