import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFmSaveImportController,
  type FmSaveImportDeps,
  type PreSyncBaseline,
} from './fmSaveImportRuntime.ts';
import type { DecodedFmSavePayload, HydratedSaveState } from '../utils/fmSaveHydrator.ts';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27.ts';
import type { DeepJourneyReport } from '../services/saveCache.ts';
import type { BackgroundSyncStatus } from '../components/shell/backgroundSync.ts';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache.ts';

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
      setSnapshotHistoryRevision: (next) => {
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

test('R310: empty-baseline rollback clears partial save data cleanly for both cancel and error reasons', async () => {
  for (const reason of ['cancel', 'error'] as const) {
    const harness = makeHarness();
    // Start with empty workspace (no prior club or players)
    harness.state.players = [];
    harness.state.staff = [];
    harness.state.matches = [];
    harness.state.hydratedFmSave = null;
    harness.state.saveDate = '--';
    harness.preSyncBaselineRef.current = null;

    // Re-sync empty deps via an empty harness
    const emptyToasts: string[] = [];
    const emptyEvents: string[] = [];
    let currentPlayers: PlayerRecord[] = [];
    let currentHydrated: HydratedSaveState | null = null;
    const depsRef: { current: FmSaveImportDeps } = {
      current: {
        players: currentPlayers,
        staff: [],
        matches: [],
        saveDate: '--',
        nextFixture: '--',
        leagueStandingSub: '--',
        wageSpend: '--',
        balance: '--',
        hydratedFmSave: currentHydrated,
        setPlayers: (next) => {
          currentPlayers = typeof next === 'function' ? next(currentPlayers) : next;
        },
        setStaff: () => {},
        setMatches: () => {},
        setSaveDate: () => {},
        setNextFixture: () => {},
        setLeagueStandingSub: () => {},
        setWageSpend: () => {},
        setBalance: () => {},
        setHydratedFmSave: (next) => {
          currentHydrated = typeof next === 'function' ? next(currentHydrated) : next;
        },
        setSnapshotHistoryRevision: () => {},
        setLatestJourneyReport: () => {},
        setBackgroundSyncStatus: () => {},
        showGlobalToast: (msg) => emptyToasts.push(msg),
        pauseAutosave: () => emptyEvents.push('pause'),
        resumeAutosave: () => emptyEvents.push('resume'),
      },
    };
    const controller = createFmSaveImportController(
      depsRef,
      { current: null },
      { current: null },
      { current: 0 },
    );

    await controller.applyDecodedSave(makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'), {
      isInterimCheckpoint: true,
    });
    assert.equal(currentPlayers.length, 1);

    const rolledBack = controller.rollbackInterimSave(reason);
    assert.equal(rolledBack, true);
    assert.deepEqual(currentPlayers, []);
    assert.equal(currentHydrated, null);
    assert.deepEqual(emptyEvents, ['pause', 'resume']);
    assert.match(
      emptyToasts.at(-1) ?? '',
      reason === 'error'
        ? /Import failed — partial save data cleared/
        : /Import cancelled — partial save data cleared/,
    );
  }
});

test('R310: stale importEpochRef drops superseded in-flight interim checkpoints before mutating state', async () => {
  const { state, controller, preSyncBaselineRef } = makeHarness();
  const importEpochRef = { current: 0 };
  const depsRef = {
    current: {
      players: state.players,
      staff: state.staff,
      matches: state.matches,
      saveDate: state.saveDate,
      nextFixture: state.nextFixture,
      leagueStandingSub: state.leagueStandingSub,
      wageSpend: state.wageSpend,
      balance: state.balance,
      hydratedFmSave: state.hydratedFmSave,
      setPlayers: (next: PlayerRecord[] | ((prev: PlayerRecord[]) => PlayerRecord[])) => {
        state.players = typeof next === 'function' ? next(state.players) : next;
      },
      setStaff: () => {},
      setMatches: () => {},
      setSaveDate: () => {},
      setNextFixture: () => {},
      setLeagueStandingSub: () => {},
      setWageSpend: () => {},
      setBalance: () => {},
      setHydratedFmSave: (
        next:
          HydratedSaveState | null | ((prev: HydratedSaveState | null) => HydratedSaveState | null),
      ) => {
        state.hydratedFmSave = typeof next === 'function' ? next(state.hydratedFmSave) : next;
      },
      setSnapshotHistoryRevision: () => {},
      setLatestJourneyReport: () => {},
      setBackgroundSyncStatus: () => {},
      showGlobalToast: () => {},
      pauseAutosave: () => {},
      resumeAutosave: () => {},
    } as FmSaveImportDeps,
  };
  const guardedController = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    { current: null },
    importEpochRef,
  );
  assert.ok(controller);

  const interimPromise = guardedController.applyDecodedSave(
    makeDecodedPayload('Chelsea', 'Cole Palmer', '15/03/2027'),
    { isInterimCheckpoint: true },
  );
  // Immediately cancel/supersede while interim hydration imports are still awaiting
  guardedController.rollbackInterimSave('cancel');
  await interimPromise;

  // Stale interim checkpoint must NOT overwrite Wrexham baseline
  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Wrexham');
  assert.equal(state.players[0]?.name, 'Paul Mullin');
});

test('R310: save-history persistence builds Journey reports, handles storage-full catch feedback, stages benchmark frames, and exits demo mode', async () => {
  const { __resetFeedbackBusForTests, subscribeFeedback } = await import('../utils/feedbackBus.ts');
  const { startSaveLoadBenchmark, getSaveLoadBenchmarks } =
    await import('../utils/saveLoadBenchmark.ts');
  const originalWarn = console.warn;
  console.warn = () => {};
  const feedbackItems: Array<{ tone: string; text: string }> = [];
  const unsubscribe = subscribeFeedback((m) => feedbackItems.push({ tone: m.tone, text: m.text }));

  try {
    const makeFakePoint = (id: string, clubName: string, gameDateIso: string, saveDate: string) =>
      ({
        id,
        clubName,
        saveDate,
        gameDateIso,
        capturedAt: `${gameDateIso}T12:00:00.000Z`,
        playerCount: 1,
        matchCount: 0,
        players: [],
      }) as unknown as Awaited<
        ReturnType<typeof import('../services/saveCache.ts').listSaveHistoryPoints>
      >[number];

    // 1. Success path with Journey pair + benchmark frames + demo exit + progression quota warning
    let demoExited = 0;
    let nonce = 0;
    let journeyReport: DeepJourneyReport | null = null;
    const frameCallbacks: FrameRequestCallback[] = [];
    const latestJourneyPromiseRef: { current: Promise<DeepJourneyReport | null> | null } = {
      current: null,
    };
    const state = {
      players: [{ id: 'p1', name: 'Demo Player' } as unknown as PlayerRecord],
      hydratedFmSave: null as HydratedSaveState | null,
    };
    const depsRef = {
      current: {
        players: state.players,
        staff: [],
        matches: [],
        saveDate: '10/03/2027',
        nextFixture: '--',
        leagueStandingSub: '--',
        wageSpend: '--',
        balance: '--',
        hydratedFmSave: state.hydratedFmSave,
        isDemoMode: true,
        onExitDemoForRealImport: () => {
          demoExited += 1;
        },
        setPlayers: (next) => {
          state.players = typeof next === 'function' ? next(state.players) : next;
        },
        setStaff: () => {},
        setMatches: () => {},
        setSaveDate: () => {},
        setNextFixture: () => {},
        setLeagueStandingSub: () => {},
        setWageSpend: () => {},
        setBalance: () => {},
        setHydratedFmSave: (next) => {
          state.hydratedFmSave = typeof next === 'function' ? next(state.hydratedFmSave) : next;
        },
        setSnapshotHistoryRevision: (next) => {
          nonce = typeof next === 'function' ? next(nonce) : next;
        },
        setLatestJourneyReport: (report) => {
          journeyReport = report;
        },
        setBackgroundSyncStatus: () => {},
        showGlobalToast: () => {},
      } as FmSaveImportDeps,
    };

    const fakeReport = {
      fromDate: '01/03/2027',
      toDate: '14/03/2027',
      fromSeason: '2026/27',
      toSeason: '2026/27',
    } as unknown as DeepJourneyReport;

    const controller = createFmSaveImportController(
      depsRef,
      { current: null },
      latestJourneyPromiseRef,
      { current: 0 },
      {
        saveCache: {
          createSaveHistoryPoint: () =>
            makeFakePoint('pt-2', 'Arsenal', '2027-03-14', '14/03/2027'),
          putSaveHistoryPoint: async () => true,
          listSaveHistoryPoints: async () => [
            makeFakePoint('pt-1', 'Arsenal', '2027-03-01', '01/03/2027'),
            makeFakePoint('pt-2', 'Arsenal', '2027-03-14', '14/03/2027'),
          ],
          buildDeepJourneyReport: () => fakeReport,
        },
        requestAnimationFrame: (cb) => {
          frameCallbacks.push(cb);
          return frameCallbacks.length;
        },
        captureProgressionSnapshot: () => ({
          archive: [],
          saved: false,
          ok: false,
          writeAttempted: true,
          quotaExceeded: true,
          prunedCount: 0,
        }),
      },
    );

    const benchId = startSaveLoadBenchmark({
      fileName: 'arsenal.fm',
      fileSizeBytes: 1024,
      mode: 'full',
    });

    // Interim with benchmarkId queues first_useful_screen frame
    await controller.applyDecodedSave(makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'), {
      isInterimCheckpoint: true,
      benchmarkId: benchId,
    });
    assert.equal(demoExited, 0);
    assert.equal(frameCallbacks.length, 1);
    frameCallbacks.shift()?.(16);

    // Final hydration with benchmarkId exits demo, builds Journey report, and stages nested frames
    await controller.applyDecodedSave(makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'), {
      isInterimCheckpoint: false,
      benchmarkId: benchId,
    });
    const resolvedReport = await latestJourneyPromiseRef.current;
    assert.equal(demoExited, 1);
    assert.equal(nonce, 1);
    assert.equal(resolvedReport, fakeReport);
    assert.equal(journeyReport, fakeReport);

    // Drain nested requestAnimationFrame callbacks
    while (frameCallbacks.length > 0) {
      frameCallbacks.shift()?.(32);
    }
    const bench = getSaveLoadBenchmarks().find((b) => b.id === benchId);
    assert.equal(bench?.id, benchId);
    assert.notEqual(bench?.marksMs.first_useful_screen, undefined);
    assert.notEqual(bench?.marksMs.state_applied, undefined);
    assert.notEqual(bench?.marksMs.full_tab_ready, undefined);

    // 2. Single history point (no pair) clears latestJourneyReport to null
    const singleController = createFmSaveImportController(
      depsRef,
      { current: null },
      latestJourneyPromiseRef,
      { current: 0 },
      {
        saveCache: {
          createSaveHistoryPoint: () =>
            makeFakePoint('pt-1', 'Arsenal', '2027-03-14', '14/03/2027'),
          putSaveHistoryPoint: async () => true,
          listSaveHistoryPoints: async () => [
            makeFakePoint('pt-1', 'Arsenal', '2027-03-14', '14/03/2027'),
          ],
          buildDeepJourneyReport: () => fakeReport,
        },
      },
    );
    await singleController.applyDecodedSave(
      makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'),
    );
    assert.equal(await latestJourneyPromiseRef.current, null);
    assert.equal(journeyReport, null);

    // 3. Storage-full rejection on putSaveHistoryPoint emits error feedback toast and resolves null
    const failController = createFmSaveImportController(
      {
        current: {
          ...depsRef.current,
          isDemoMode: false,
          players: [{ id: 'p1', name: 'Paul Mullin' } as unknown as PlayerRecord],
          saveDate: '10/03/2027',
        },
      },
      { current: null },
      latestJourneyPromiseRef,
      { current: 0 },
      {
        saveCache: {
          createSaveHistoryPoint: () =>
            makeFakePoint('pt-3', 'Arsenal', '2027-03-14', '14/03/2027'),
          putSaveHistoryPoint: async () => {
            throw new Error('QuotaExceededError');
          },
          listSaveHistoryPoints: async () => [],
          buildDeepJourneyReport: () => fakeReport,
        },
        captureProgressionSnapshot: () => ({
          archive: [],
          saved: false,
          ok: false,
          writeAttempted: true,
          quotaExceeded: true,
          prunedCount: 0,
        }),
      },
    );
    await failController.applyDecodedSave(
      makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'),
    );
    assert.equal(await latestJourneyPromiseRef.current, null);
    assert.ok(
      feedbackItems.some(
        (m) => m.tone === 'error' && /Save history could not be stored/i.test(m.text),
      ),
    );
  } finally {
    console.warn = originalWarn;
    unsubscribe();
    __resetFeedbackBusForTests();
  }
});

test('R565: save history persistence failure reports to Sentry and emits storage_write_failed telemetry', async () => {
  const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry.ts');
  const { resetUsageSignalStateForTests } = await import('../utils/usageSignals.ts');
  const { __resetFeedbackBusForTests } = await import('../utils/feedbackBus.ts');
  const originalWarn = console.warn;
  console.warn = () => {};
  const prevWindow = (globalThis as { window?: unknown }).window;
  const memStore = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStore.set(k, v);
      },
      removeItem: (k: string) => {
        memStore.delete(k);
      },
    },
    location: { search: '' },
  };

  const sentryCalls: Array<{ exception: unknown; context?: { tags?: Record<string, string> } }> =
    [];
  const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();

  try {
    await initTelemetry(
      {
        sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        posthogKey: 'phc_r565_fmsave',
      },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (exception, context) => {
            sentryCalls.push({ exception, context });
          },
        }),
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    const latestJourneyPromiseRef: { current: Promise<DeepJourneyReport | null> | null } = {
      current: null,
    };
    const { state } = makeHarness();
    const depsRef = {
      current: {
        players: state.players,
        staff: [],
        matches: [],
        saveDate: '10/03/2027',
        nextFixture: '--',
        leagueStandingSub: '--',
        wageSpend: '--',
        balance: '--',
        hydratedFmSave: null,
        setPlayers: () => {},
        setStaff: () => {},
        setMatches: () => {},
        setSaveDate: () => {},
        setNextFixture: () => {},
        setLeagueStandingSub: () => {},
        setWageSpend: () => {},
        setBalance: () => {},
        setHydratedFmSave: () => {},
        setSnapshotHistoryRevision: () => {},
        setLatestJourneyReport: () => {},
        setBackgroundSyncStatus: () => {},
        showGlobalToast: () => {},
        pauseAutosave: () => {},
        resumeAutosave: () => {},
      } as FmSaveImportDeps,
    };

    const controller = createFmSaveImportController(
      depsRef,
      { current: null },
      latestJourneyPromiseRef,
      { current: 0 },
      {
        saveCache: {
          createSaveHistoryPoint: () =>
            ({
              cacheKey: 'k-1',
              clubName: 'Arsenal',
              saveDate: '14/03/2027',
              inGameDate: '14/03/2027',
              capturedAt: '2027-03-14T12:00:00.000Z',
            }) as unknown as Awaited<
              ReturnType<typeof import('../services/saveCache.ts').listSaveHistoryPoints>
            >[number],
          putSaveHistoryPoint: async () => {
            throw new Error('IDBQuotaExceededError while saving arsenal_save.fm');
          },
          listSaveHistoryPoints: async () => [],
          buildDeepJourneyReport: () => ({}) as unknown as DeepJourneyReport,
        },
      },
    );

    await controller.applyDecodedSave(makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'));
    assert.equal(await latestJourneyPromiseRef.current, null);

    assert.equal(sentryCalls.length, 1);
    assert.equal(sentryCalls[0].context?.tags?.scope, 'fm_save.history_persist');
    assert.equal(sentryCalls[0].context?.tags?.stage, 'put');
    assert.doesNotMatch((sentryCalls[0].exception as Error).message, /arsenal_save\.fm/);
    assert.deepEqual(posthogCalls, [
      {
        event: 'storage_write_failed',
        properties: { app_version: '1.0.0', store: 'save_history', operation: 'put' },
      },
    ]);
  } finally {
    console.warn = originalWarn;
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    __resetFeedbackBusForTests();
  }
});

test('R566: repeat .fm sync emits View Save Diff CTA toast + telemetry, whereas first-time sync does not', async () => {
  const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry.ts');
  const { resetUsageSignalStateForTests } = await import('../utils/usageSignals.ts');
  const { subscribeFeedback, __resetFeedbackBusForTests } = await import('../utils/feedbackBus.ts');

  const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  const emittedToasts: Array<{
    tone: string;
    text: string;
    action?: { label: string; run: () => void | Promise<void> };
  }> = [];

  const prevWindow = (globalThis as { window?: unknown }).window;
  const memStore = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStore.set(k, v);
      },
      removeItem: (k: string) => {
        memStore.delete(k);
      },
    },
    location: { search: '' },
  };

  resetTelemetryStateForTests();
  resetUsageSignalStateForTests();
  __resetFeedbackBusForTests();

  const unsubscribe = subscribeFeedback((ev) => {
    emittedToasts.push({ tone: ev.tone, text: ev.text, action: ev.action });
  });

  try {
    await initTelemetry(
      { posthogKey: 'phc_r566_import_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogCalls.push({ event, properties });
          },
        }),
      },
    );

    let hasUnreadJourneyDiff = false;
    let openedJourneyCount = 0;
    const latestJourneyPromiseRef: { current: Promise<DeepJourneyReport | null> | null } = {
      current: null,
    };

    const depsRef = {
      current: {
        players: [],
        staff: [],
        matches: [],
        saveDate: '10/03/2027',
        nextFixture: '--',
        leagueStandingSub: '--',
        wageSpend: '--',
        balance: '--',
        hydratedFmSave: null,
        setPlayers: () => {},
        setStaff: () => {},
        setMatches: () => {},
        setSaveDate: () => {},
        setNextFixture: () => {},
        setLeagueStandingSub: () => {},
        setWageSpend: () => {},
        setBalance: () => {},
        setHydratedFmSave: () => {},
        setSnapshotHistoryRevision: () => {},
        setLatestJourneyReport: () => {},
        setHasUnreadJourneyDiff: (next) => {
          hasUnreadJourneyDiff = next;
        },
        onOpenJourneyDiff: () => {
          openedJourneyCount += 1;
        },
        setBackgroundSyncStatus: () => {},
        showGlobalToast: () => {},
        pauseAutosave: () => {},
        resumeAutosave: () => {},
      } as FmSaveImportDeps,
    };

    const olderPoint = {
      cacheKey: 'k-0',
      clubName: 'Arsenal',
      saveDate: '01/03/2027',
      inGameDate: '01/03/2027',
      capturedAt: '2027-03-01T12:00:00.000Z',
    };
    const newerPoint = {
      cacheKey: 'k-1',
      clubName: 'Arsenal',
      saveDate: '14/03/2027',
      inGameDate: '14/03/2027',
      capturedAt: '2027-03-14T12:00:00.000Z',
    };

    let historyPoints = [newerPoint];

    const controller = createFmSaveImportController(
      depsRef,
      { current: null },
      latestJourneyPromiseRef,
      { current: 0 },
      {
        saveCache: {
          createSaveHistoryPoint: () =>
            newerPoint as unknown as Awaited<
              ReturnType<typeof import('../services/saveCache.ts').listSaveHistoryPoints>
            >[number],
          putSaveHistoryPoint: async () => true,
          listSaveHistoryPoints: async () =>
            historyPoints as unknown as Awaited<
              ReturnType<typeof import('../services/saveCache.ts').listSaveHistoryPoints>
            >,
          buildDeepJourneyReport: () =>
            ({
              fromDate: '01/03/2027',
              toDate: '14/03/2027',
            }) as unknown as DeepJourneyReport,
        },
      },
    );

    // 1. First-time import (only 1 snapshot in history) -> no diff CTA toast, unread stays false
    await controller.applyDecodedSave(makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'));
    assert.equal(await latestJourneyPromiseRef.current, null);
    assert.equal(hasUnreadJourneyDiff, false);
    assert.equal(
      emittedToasts.some((t) => t.action?.label === 'View Save Diff'),
      false,
    );
    assert.equal(
      posthogCalls.some((c) => c.event === 'journey_diff_cta_shown'),
      false,
    );

    // 2. Repeat import (2 snapshots in history) -> sets unread, emits toast + telemetry
    historyPoints = [olderPoint, newerPoint];
    await controller.applyDecodedSave(makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'));
    const report = await latestJourneyPromiseRef.current;
    assert.ok(report);
    assert.equal(hasUnreadJourneyDiff, true);

    const diffToast = emittedToasts.find((t) => t.action?.label === 'View Save Diff');
    assert.ok(diffToast, 'expected actionable View Save Diff toast');
    assert.match(diffToast.text, /01\/03\/2027 → 14\/03\/2027/);
    assert.ok(
      posthogCalls.some(
        (c) => c.event === 'journey_diff_cta_shown' && c.properties?.source === 'toast',
      ),
    );

    // 3. Clicking toast CTA navigates to Journey and emits journey_diff_cta_clicked
    await diffToast.action!.run();
    assert.equal(openedJourneyCount, 1);
    assert.ok(
      posthogCalls.some(
        (c) => c.event === 'journey_diff_cta_clicked' && c.properties?.source === 'toast',
      ),
    );
  } finally {
    unsubscribe();
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    __resetFeedbackBusForTests();
  }
});

test('R576: non-interim .fm import calls cancelPendingRestore even outside demo mode, while interim checkpoints do not', async () => {
  let cancelCalls = 0;
  let hydratedFmSave: HydratedSaveState | null = null;
  let players: PlayerRecord[] = [];
  let staff: StaffRecord[] = [];
  let matches: MatchLogEntry[] = [];
  const depsRef = {
    current: null as unknown as FmSaveImportDeps,
  };
  depsRef.current = {
    players,
    staff,
    matches,
    saveDate: '--',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    hydratedFmSave,
    isDemoMode: false,
    setPlayers: (next) => {
      players = typeof next === 'function' ? next(players) : next;
    },
    setStaff: (next) => {
      staff = typeof next === 'function' ? next(staff) : next;
    },
    setMatches: (next) => {
      matches = typeof next === 'function' ? next(matches) : next;
    },
    setSaveDate: () => {},
    setNextFixture: () => {},
    setLeagueStandingSub: () => {},
    setWageSpend: () => {},
    setBalance: () => {},
    setHydratedFmSave: (next) => {
      hydratedFmSave = typeof next === 'function' ? next(hydratedFmSave) : next;
    },
    setSnapshotHistoryRevision: () => {},
    setLatestJourneyReport: () => {},
    setBackgroundSyncStatus: () => {},
    showGlobalToast: () => {},
    pauseAutosave: () => {},
    resumeAutosave: () => {},
    cancelPendingRestore: () => {
      cancelCalls += 1;
    },
  };

  const preSyncBaselineRef: { current: PreSyncBaseline | null } = { current: null };
  const latestJourneyPromiseRef: { current: Promise<DeepJourneyReport | null> | null } = {
    current: null,
  };
  const importEpochRef = { current: 0 };
  const coldStartController = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    latestJourneyPromiseRef,
    importEpochRef,
  );

  const payload = makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027');

  // Interim checkpoint must NOT cancel pending restore
  await coldStartController.applyDecodedSave(payload, { isInterimCheckpoint: true });
  assert.equal(cancelCalls, 0, 'interim checkpoint must preserve pending restore');

  // Final non-interim import MUST cancel pending restore even when isDemoMode is false
  const applied = await coldStartController.applyDecodedSave(payload, {
    isInterimCheckpoint: false,
  });
  assert.equal(cancelCalls, 1, 'non-interim import must cancel pending restore');
  assert.equal(applied.decodedPayload?.meta?.clubName, 'Arsenal');
  assert.equal(hydratedFmSave, applied);
});

test('R577: partial checkpoints stay in non-persisted recovery preview with baseline, restore, and keep actions', async () => {
  const previousMatches = [
    {
      id: 'm-prev-1',
      date: '08/03/2027',
      opponent: 'Stockport',
      score: '2-1',
      result: 'W',
      competition: 'League One',
      venue: 'Home',
    } as unknown as MatchLogEntry,
  ];
  const previousHydrated = {
    decodedPayload: makeDecodedPayload('Wrexham', 'Paul Mullin', '10/03/2027'),
    updatedSquad: [{ id: 'p-prev', name: 'Paul Mullin' }],
    updatedStaff: [],
    updatedMatches: previousMatches,
    saveDateLabel: '10/03/2027',
  } as unknown as HydratedSaveState;

  const state = {
    players: [{ id: 'p-prev', name: 'Paul Mullin' } as unknown as PlayerRecord],
    staff: [] as StaffRecord[],
    matches: previousMatches,
    saveDate: '10/03/2027',
    nextFixture: 'Notts County (H)',
    leagueStandingSub: '2nd · League One',
    wageSpend: '£42k/wk',
    balance: '£2.4m',
    hydratedFmSave: previousHydrated as HydratedSaveState | null,
    latestJourneyReport: null as DeepJourneyReport | null,
    isDemoMode: false,
  };

  let pauseCalls = 0;
  let resumeCalls = 0;
  let progressionCalls = 0;
  let putHistoryCalls = 0;
  let listHistoryCalls = 0;
  let demoExits = 0;
  const toasts: string[] = [];
  const previewStates: Array<{
    checkpointStage: string;
    file: File | null;
    previousClubName: string | null;
  } | null> = [];

  const preSyncBaselineRef: { current: PreSyncBaseline | null } = { current: null };
  const latestJourneyPromiseRef: { current: Promise<DeepJourneyReport | null> | null } = {
    current: null,
  };

  const depsRef: { current: FmSaveImportDeps } = {
    current: {
      get players() {
        return state.players;
      },
      get staff() {
        return state.staff;
      },
      get matches() {
        return state.matches;
      },
      get saveDate() {
        return state.saveDate;
      },
      get nextFixture() {
        return state.nextFixture;
      },
      get leagueStandingSub() {
        return state.leagueStandingSub;
      },
      get wageSpend() {
        return state.wageSpend;
      },
      get balance() {
        return state.balance;
      },
      get hydratedFmSave() {
        return state.hydratedFmSave;
      },
      get isDemoMode() {
        return state.isDemoMode;
      },
      onExitDemoForRealImport: () => {
        demoExits += 1;
        // Mirror useCampaignState.exitDemoMode === clearCampaign
        state.isDemoMode = false;
        state.players = [];
        state.staff = [];
        state.matches = [];
        state.saveDate = '--';
        state.nextFixture = '--';
        state.leagueStandingSub = '--';
        state.wageSpend = '--';
        state.balance = '--';
        state.hydratedFmSave = null;
      },
      setPlayers: (next) => {
        state.players = typeof next === 'function' ? next(state.players) : next;
      },
      setStaff: (next) => {
        state.staff = typeof next === 'function' ? next(state.staff) : next;
      },
      setMatches: (next) => {
        state.matches = typeof next === 'function' ? next(state.matches) : next;
      },
      setSaveDate: (next) => {
        state.saveDate = typeof next === 'function' ? next(state.saveDate) : next;
      },
      setNextFixture: (next) => {
        state.nextFixture = typeof next === 'function' ? next(state.nextFixture) : next;
      },
      setLeagueStandingSub: (next) => {
        state.leagueStandingSub = typeof next === 'function' ? next(state.leagueStandingSub) : next;
      },
      setWageSpend: (next) => {
        state.wageSpend = typeof next === 'function' ? next(state.wageSpend) : next;
      },
      setBalance: (next) => {
        state.balance = typeof next === 'function' ? next(state.balance) : next;
      },
      setHydratedFmSave: (next) => {
        state.hydratedFmSave = typeof next === 'function' ? next(state.hydratedFmSave) : next;
      },
      setSnapshotHistoryRevision: () => {},
      setLatestJourneyReport: (report) => {
        state.latestJourneyReport = report;
      },
      setBackgroundSyncStatus: () => {},
      showGlobalToast: (msg) => {
        toasts.push(msg);
      },
      pauseAutosave: () => {
        pauseCalls += 1;
      },
      resumeAutosave: () => {
        resumeCalls += 1;
      },
      onRecoveryPreviewChange: (preview) => {
        previewStates.push(preview);
      },
    },
  };

  const controller = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    latestJourneyPromiseRef,
    { current: 0 },
    {
      saveCache: {
        createSaveHistoryPoint: () =>
          ({
            cacheKey: 'k-partial',
            clubName: 'Arsenal',
            saveDate: '14/03/2027',
          }) as unknown as Awaited<
            ReturnType<typeof import('../services/saveCache.ts').listSaveHistoryPoints>
          >[number],
        putSaveHistoryPoint: async () => {
          putHistoryCalls += 1;
          return true;
        },
        listSaveHistoryPoints: async () => {
          listHistoryCalls += 1;
          return [];
        },
        buildDeepJourneyReport: () => ({}) as unknown as DeepJourneyReport,
      },
      captureProgressionSnapshot: () => {
        progressionCalls += 1;
        return {
          archive: [],
          saved: true,
          ok: true,
          writeAttempted: true,
          quotaExceeded: false,
          prunedCount: 0,
        };
      },
    },
  );

  const sourceFile = new File([new Uint8Array([1, 2, 3])], 'arsenal_partial.fm');

  // 1. stage_1_squad partial checkpoint passed with isInterimCheckpoint: false must STILL enter recovery preview
  const stage1Payload = {
    ...makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'),
    checkpointStage: 'stage_1_squad',
  };
  stage1Payload.meta.balance = undefined as unknown as number;

  await controller.applyDecodedSave(stage1Payload, {
    isInterimCheckpoint: false,
    sourceFile,
  });

  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Arsenal');
  assert.ok(state.players.some((p) => p.name === 'Bukayo Saka'));
  assert.equal(state.matches.length, 1, 'existing matches must not be wiped when partial has none');
  assert.equal(state.matches[0]?.id, 'm-prev-1');
  assert.equal(state.nextFixture, 'Notts County (H)', 'placeholder -- must not overwrite header');
  assert.equal(state.balance, '£2.4m', 'placeholder -- must not overwrite balance');
  assert.ok(preSyncBaselineRef.current, 'baseline must remain preserved during recovery preview');
  assert.equal(pauseCalls, 1);
  assert.equal(resumeCalls, 0, 'autosave must remain paused during recovery preview');
  assert.equal(
    progressionCalls,
    0,
    'snapshot_history capture must be skipped for partial recovery',
  );
  assert.equal(putHistoryCalls, 0, 'save_history write must be skipped for partial recovery');
  assert.equal(listHistoryCalls, 0, 'save_history list must be skipped for partial recovery');
  assert.equal(state.latestJourneyReport, null);
  assert.deepEqual(previewStates.at(-1), {
    checkpointStage: 'stage_1_squad',
    file: sourceFile,
    previousClubName: 'Wrexham',
  });

  // 2. Restore previous club rolls back cleanly, resumes autosave, and clears recovery preview
  const restored = controller.rollbackInterimSave('restore');
  assert.equal(restored, true);
  assert.equal(state.players[0]?.name, 'Paul Mullin');
  assert.equal(state.matches[0]?.id, 'm-prev-1');
  assert.equal(state.nextFixture, 'Notts County (H)');
  assert.equal(preSyncBaselineRef.current, null);
  assert.equal(resumeCalls, 1);
  assert.equal(previewStates.at(-1), null);
  assert.ok(toasts.some((t) => /Restored Wrexham/i.test(t)));

  // 3. stage_4_fixtures_league partial checkpoint + Keep Partial Club clears baseline & resumes autosave without history writes
  const stage4Payload = {
    ...makeDecodedPayload('Arsenal', 'Martin Odegaard', '15/03/2027'),
    checkpointStage: 'stage_4_fixtures_league',
  };
  await controller.applyDecodedSave(stage4Payload, { sourceFile });
  assert.ok(preSyncBaselineRef.current);
  assert.equal(previewStates.at(-1)?.checkpointStage, 'stage_4_fixtures_league');
  assert.equal(resumeCalls, 1);

  const kept = controller.confirmPartialRecovery();
  assert.equal(kept, true);
  assert.equal(preSyncBaselineRef.current, null);
  assert.equal(previewStates.at(-1), null);
  assert.equal(resumeCalls, 2);
  assert.ok(state.players.some((p) => p.name === 'Martin Odegaard'));
  assert.equal(progressionCalls, 0);
  assert.equal(putHistoryCalls, 0);
  assert.ok(toasts.some((t) => /Kept Arsenal/i.test(t)));

  // 4. Confirming partial recovery from Demo Mode exits Demo Mode without wiping the kept partial club
  state.isDemoMode = true;
  await controller.applyDecodedSave(
    {
      ...makeDecodedPayload('KVV Zelzate', 'Liam Janssens', '16/03/2027'),
      checkpointStage: 'stage_1_squad',
    },
    { sourceFile },
  );
  assert.equal(demoExits, 0, 'Demo Mode must not exit during unconfirmed partial preview');
  assert.equal(controller.confirmPartialRecovery(), true);
  assert.equal(demoExits, 1, 'Confirming partial recovery must exit Demo Mode');
  assert.equal(state.isDemoMode, false);
  assert.ok(state.players.some((p) => p.name === 'Liam Janssens'));
  assert.equal(state.saveDate, '16/03/2027');
  assert.equal(preSyncBaselineRef.current, null);
  assert.equal(resumeCalls, 3);
});

test('R577: useFmSaveImport hook wrapper forwards confirmPartialRecovery and rollbackInterimSave before and after controller load', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { useFmSaveImport } = await import('./useFmSaveImport.ts');

  let api: ReturnType<typeof useFmSaveImport> | null = null;
  const toasts: string[] = [];
  let resumeCalls = 0;

  const deps: FmSaveImportDeps = {
    players: [],
    staff: [],
    matches: [],
    saveDate: '10/03/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    hydratedFmSave: null,
    setPlayers: () => {},
    setStaff: () => {},
    setMatches: () => {},
    setSaveDate: () => {},
    setNextFixture: () => {},
    setLeagueStandingSub: () => {},
    setWageSpend: () => {},
    setBalance: () => {},
    setHydratedFmSave: () => {},
    setSnapshotHistoryRevision: () => {},
    setLatestJourneyReport: () => {},
    setBackgroundSyncStatus: () => {},
    showGlobalToast: (msg) => {
      toasts.push(msg);
    },
    pauseAutosave: () => {},
    resumeAutosave: () => {
      resumeCalls += 1;
    },
  };

  function Harness() {
    api = useFmSaveImport(deps);
    return null;
  }

  renderToStaticMarkup(React.createElement(Harness));
  assert.ok(api);
  const hook = api as ReturnType<typeof useFmSaveImport>;

  // Before controller lazy-loads, both rollback and confirm return false cleanly
  assert.equal(hook.rollbackInterimSave('restore'), false);
  assert.equal(hook.confirmPartialRecovery(), false);

  // Loading a partial checkpoint lazy-loads the runtime controller and enters recovery preview
  await hook.applyDecodedSave({
    ...makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'),
    checkpointStage: 'stage_1_squad',
  });
  assert.equal(hook.confirmPartialRecovery(), true);
  assert.equal(resumeCalls, 1);
  assert.ok(toasts.some((t) => /Kept /i.test(t)));

  // resetImportBaseline clears baseline and recovery preview cleanly
  await hook.applyDecodedSave({
    ...makeDecodedPayload('Liverpool', 'Mohamed Salah', '15/03/2027'),
    checkpointStage: 'stage_1_squad',
  });
  assert.ok(hook.preSyncBaselineRef.current);
  hook.resetImportBaseline();
  assert.equal(hook.preSyncBaselineRef.current, null);
  assert.equal(hook.rollbackInterimSave('cancel'), false);
});

test('R577 follow-up: streaming interim checkpoint with checkpointStage stays normal interim, stale checkpoint cannot overwrite partial recovery, confirmPartialRecovery flushes autosave, and resetImportBaseline invalidates epochs', async () => {
  const { state, toasts, controller, preSyncBaselineRef } = makeHarness();
  const previewStates: Array<{
    checkpointStage: string;
    file: File | null;
    previousClubName: string | null;
  } | null> = [];
  const resumeCalls: Array<{ flush?: boolean } | undefined> = [];
  const importEpochRef = { current: 0 };

  const depsRef: { current: FmSaveImportDeps } = {
    current: {
      get players() {
        return state.players;
      },
      get staff() {
        return state.staff;
      },
      get matches() {
        return state.matches;
      },
      get saveDate() {
        return state.saveDate;
      },
      get nextFixture() {
        return state.nextFixture;
      },
      get leagueStandingSub() {
        return state.leagueStandingSub;
      },
      get wageSpend() {
        return state.wageSpend;
      },
      get balance() {
        return state.balance;
      },
      get hydratedFmSave() {
        return state.hydratedFmSave;
      },
      isDemoMode: false,
      setPlayers: (next) => {
        state.players = typeof next === 'function' ? next(state.players) : next;
      },
      setStaff: (next) => {
        state.staff = typeof next === 'function' ? next(state.staff) : next;
      },
      setMatches: (next) => {
        state.matches = typeof next === 'function' ? next(state.matches) : next;
      },
      setSaveDate: (next) => {
        state.saveDate = typeof next === 'function' ? next(state.saveDate) : next;
      },
      setNextFixture: (next) => {
        state.nextFixture = typeof next === 'function' ? next(state.nextFixture) : next;
      },
      setLeagueStandingSub: (next) => {
        state.leagueStandingSub = typeof next === 'function' ? next(state.leagueStandingSub) : next;
      },
      setWageSpend: (next) => {
        state.wageSpend = typeof next === 'function' ? next(state.wageSpend) : next;
      },
      setBalance: (next) => {
        state.balance = typeof next === 'function' ? next(state.balance) : next;
      },
      setHydratedFmSave: (next) => {
        state.hydratedFmSave = typeof next === 'function' ? next(state.hydratedFmSave) : next;
      },
      setSnapshotHistoryRevision: () => {},
      setLatestJourneyReport: () => {},
      setBackgroundSyncStatus: (status) => {
        state.backgroundSyncStatus = status;
      },
      onRecoveryPreviewChange: (preview) => {
        previewStates.push(preview);
      },
      showGlobalToast: (msg) => {
        toasts.push(msg);
      },
      pauseAutosave: () => {},
      resumeAutosave: (opts) => {
        resumeCalls.push(opts);
      },
    },
  };

  assert.ok(controller);
  const ctrl = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    { current: null },
    importEpochRef,
  );

  // 1. Live streaming interim checkpoint carrying checkpointStage must NOT enter partial recovery preview
  await ctrl.applyDecodedSave(
    {
      ...makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'),
      checkpointStage: 'stage_1_squad',
    },
    { isInterimCheckpoint: true },
  );
  assert.equal(
    previewStates.at(-1),
    null,
    'streaming interim checkpoint must not show recovery banner',
  );
  assert.match(toasts.at(-1) ?? '', /finishing fixtures & stats in background/);
  assert.doesNotMatch(toasts.at(-1) ?? '', /Partial .* preview/);

  // 2. Stale unawaited onCheckpoint superseded by isPartialRecovery must NOT overwrite recovered state or banner.
  // Starting both in the same tick gives both the same callEpoch; recovery resolves first and bumps importEpochRef,
  // so the stale checkpoint resolving second must be dropped instead of overwriting Liverpool or clearing the banner.
  const sourceFile = new File([new Uint8Array([1, 2])], 'recovered.fm');
  const recoveryPromise = ctrl.applyDecodedSave(
    {
      ...makeDecodedPayload('Liverpool', 'Mohamed Salah', '16/03/2027'),
      checkpointStage: 'stage_2_staff_tactics',
    },
    { isPartialRecovery: true, sourceFile },
  );
  const staleCheckpointPromise = ctrl.applyDecodedSave(
    {
      ...makeDecodedPayload('Chelsea', 'Cole Palmer', '15/03/2027'),
      checkpointStage: 'stage_1_squad',
    },
    { isInterimCheckpoint: true },
  );
  await Promise.all([recoveryPromise, staleCheckpointPromise]);
  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Liverpool');
  assert.equal(previewStates.at(-1)?.checkpointStage, 'stage_2_staff_tactics');
  assert.equal(previewStates.at(-1)?.file, sourceFile);

  // 3. confirmPartialRecovery outside Demo Mode requests a persistence flush via resumeAutosave({ flush: true })
  assert.equal(ctrl.confirmPartialRecovery(), true);
  assert.deepEqual(resumeCalls.at(-1), { flush: true });

  // 4. resetImportBaseline clears preSyncBaselineRef, invalidates in-flight epochs, and clears recoveryPreview
  const inflightInterim = ctrl.applyDecodedSave(
    {
      ...makeDecodedPayload('Everton', 'Jordan Pickford', '17/03/2027'),
      checkpointStage: 'stage_1_squad',
    },
    { isInterimCheckpoint: true },
  );
  assert.ok(preSyncBaselineRef.current);
  ctrl.resetImportBaseline();
  assert.equal(preSyncBaselineRef.current, null);
  assert.equal(previewStates.at(-1), null);
  await inflightInterim;
  assert.equal(
    state.hydratedFmSave?.decodedPayload?.meta?.clubName,
    'Liverpool',
    'in-flight interim checkpoint must be dropped after resetImportBaseline',
  );
  assert.equal(
    ctrl.rollbackInterimSave('cancel'),
    false,
    'subsequent cancel rollback must be a no-op once baseline was reset',
  );
});

test('R625: fmSaveImportRuntime retains recoveryPreview and paused autosave until restore, confirm, or full decode completion', async () => {
  const { state, preSyncBaselineRef } = makeHarness();
  const events: string[] = [];
  const previewStates: Array<{
    checkpointStage: string;
    file: File | null;
    previousClubName: string | null;
  } | null> = [];
  const resumeCalls: Array<{ flush?: boolean } | undefined> = [];

  const depsRef: { current: FmSaveImportDeps } = {
    current: {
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
        depsRef.current.players = state.players;
      },
      setStaff: (next) => {
        state.staff = typeof next === 'function' ? next(state.staff) : next;
        depsRef.current.staff = state.staff;
      },
      setMatches: (next) => {
        state.matches = typeof next === 'function' ? next(state.matches) : next;
        depsRef.current.matches = state.matches;
      },
      setSaveDate: (next) => {
        state.saveDate = typeof next === 'function' ? next(state.saveDate) : next;
        depsRef.current.saveDate = state.saveDate;
      },
      setNextFixture: (next) => {
        state.nextFixture = typeof next === 'function' ? next(state.nextFixture) : next;
        depsRef.current.nextFixture = state.nextFixture;
      },
      setLeagueStandingSub: (next) => {
        state.leagueStandingSub = typeof next === 'function' ? next(state.leagueStandingSub) : next;
        depsRef.current.leagueStandingSub = state.leagueStandingSub;
      },
      setWageSpend: (next) => {
        state.wageSpend = typeof next === 'function' ? next(state.wageSpend) : next;
        depsRef.current.wageSpend = state.wageSpend;
      },
      setBalance: (next) => {
        state.balance = typeof next === 'function' ? next(state.balance) : next;
        depsRef.current.balance = state.balance;
      },
      setHydratedFmSave: (next) => {
        state.hydratedFmSave = typeof next === 'function' ? next(state.hydratedFmSave) : next;
        depsRef.current.hydratedFmSave = state.hydratedFmSave;
      },
      setSnapshotHistoryRevision: () => {},
      setLatestJourneyReport: () => {},
      setBackgroundSyncStatus: (status) => {
        state.backgroundSyncStatus = status;
      },
      onRecoveryPreviewChange: (preview) => {
        previewStates.push(preview);
      },
      showGlobalToast: () => {},
      pauseAutosave: () => {
        events.push('pauseAutosave');
      },
      resumeAutosave: (opts) => {
        events.push('resumeAutosave');
        resumeCalls.push(opts);
      },
    },
  };

  const importEpochRef = { current: 0 };
  const ctrl = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    { current: null },
    importEpochRef,
  );
  const sourceFile = new File([new Uint8Array([1, 2, 3])], 'offline_retry.fm');

  // 1. Enter partial recovery: controller owns recoveryPreview and pauses autosave
  await ctrl.applyDecodedSave(
    {
      ...makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'),
      checkpointStage: 'stage_1_squad',
    },
    { isPartialRecovery: true, sourceFile },
  );
  assert.equal(previewStates.at(-1)?.checkpointStage, 'stage_1_squad');
  assert.equal(previewStates.at(-1)?.file, sourceFile);
  assert.equal(previewStates.at(-1)?.previousClubName, 'Wrexham');
  assert.equal(events.filter((e) => e === 'pauseAutosave').length, 1);
  assert.equal(resumeCalls.length, 0);

  // 2. Completing a full local decode after an offline retry clears recoveryPreview and resumes autosave
  await ctrl.applyDecodedSave(makeDecodedPayload('Arsenal', 'Declan Rice', '15/03/2027'), {
    sourceFile,
  });
  assert.equal(previewStates.at(-1), null);
  assert.equal(preSyncBaselineRef.current, null);
  assert.equal(resumeCalls.length, 1);
  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Arsenal');

  // 3. Re-enter partial recovery and verify explicit Restore clears recoveryPreview and resumes autosave
  await ctrl.applyDecodedSave(
    {
      ...makeDecodedPayload('Chelsea', 'Cole Palmer', '16/03/2027'),
      checkpointStage: 'stage_2_staff_tactics',
    },
    { isPartialRecovery: true, sourceFile },
  );
  assert.equal(previewStates.at(-1)?.checkpointStage, 'stage_2_staff_tactics');
  assert.equal(ctrl.rollbackInterimSave('restore'), true);
  assert.equal(previewStates.at(-1), null);
  assert.equal(resumeCalls.length, 2);
  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Arsenal');
});

test('R627: useFmSaveImport evicts rejected fmSaveImportRuntime load and succeeds on subsequent applyDecodedSave retry', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { useFmSaveImport } = await import('./useFmSaveImport.ts');

  let api: ReturnType<typeof useFmSaveImport> | null = null;
  let loadAttempts = 0;
  let hydratedClubName: string | null = null;

  const deps: FmSaveImportDeps = {
    players: [],
    staff: [],
    matches: [],
    saveDate: '10/03/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    hydratedFmSave: null,
    setPlayers: () => {},
    setStaff: () => {},
    setMatches: () => {},
    setSaveDate: () => {},
    setNextFixture: () => {},
    setLeagueStandingSub: () => {},
    setWageSpend: () => {},
    setBalance: () => {},
    setHydratedFmSave: (next) => {
      if (next && typeof next !== 'function') {
        hydratedClubName = next.decodedPayload?.meta?.clubName ?? null;
      }
    },
    setSnapshotHistoryRevision: () => {},
    setLatestJourneyReport: () => {},
    setBackgroundSyncStatus: () => {},
    showGlobalToast: () => {},
    pauseAutosave: () => {},
    resumeAutosave: () => {},
  };

  function Harness() {
    api = useFmSaveImport(deps, {
      loadRuntime: async () => {
        loadAttempts += 1;
        if (loadAttempts === 1) {
          throw new Error('Offline chunk failure');
        }
        return import('./fmSaveImportRuntime.ts');
      },
    });
    return null;
  }

  renderToStaticMarkup(React.createElement(Harness));
  assert.ok(api);
  const hook = api as ReturnType<typeof useFmSaveImport>;

  const payload = makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027');

  // First attempt fails to load the runtime chunk
  await assert.rejects(() => hook.applyDecodedSave(payload), /Offline chunk failure/);
  assert.equal(loadAttempts, 1);
  assert.equal(hydratedClubName, null);

  // Second attempt retries cleanly and hydrates the save
  const hydrated = await hook.applyDecodedSave(payload);
  assert.equal(loadAttempts, 2);
  assert.equal(hydrated.decodedPayload?.meta?.clubName, 'Arsenal');
  assert.equal(hydratedClubName, 'Arsenal');

  // Subsequent call reuses the cached controller without re-loading
  await hook.applyDecodedSave(makeDecodedPayload('Chelsea', 'Cole Palmer', '15/03/2027'));
  assert.equal(loadAttempts, 2);
  assert.equal(hydratedClubName, 'Chelsea');
});

test('R631: fmSaveImportRuntime defers sync metrics until confirmPartialRecovery, clears stale metadata on supersede/restore, and respects opt-out and ?share=', async () => {
  const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry.ts');
  const { resetUsageSignalStateForTests, setUsageSignalsEnabled, takeQueuedUsageSignals } =
    await import('../utils/usageSignals.ts');
  const { resetReturnSignalsStateForTests, RETURN_SIGNAL_STORAGE_KEY } =
    await import('../utils/returnSignals.ts');
  const { FM27_BUILD_MEMORY_STORAGE_KEY } = await import('../utils/fm27BuildMemory.ts');

  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  Reflect.deleteProperty(globalThis, 'window');
  Object.defineProperty(globalThis, 'localStorage', {
    value: fakeStorage,
    configurable: true,
    writable: true,
  });

  const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  resetUsageSignalStateForTests();
  resetTelemetryStateForTests();
  resetReturnSignalsStateForTests();
  setUsageSignalsEnabled(true, fakeStorage);

  try {
    await initTelemetry(
      { posthogKey: 'phc_r631_save_import_runtime' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const { controller } = makeHarness();

    const basePartial = makeDecodedPayload('Partial Club', 'Trialist One', '14/03/2027');
    const partialPayload = {
      ...basePartial,
      meta: {
        ...basePartial.meta,
        patchCompatibility: {
          detectedBuild: '27.2.1',
          layoutStatus: 'verified',
          layoutBase: null,
          sections: [],
        },
      },
      partialCheckpoint: true,
      checkpointStage: 'stage_1_squad',
    } as unknown as DecodedFmSavePayload;

    // 1. Apply partial recovery -> Restore emits partial_recovery_resolved('restored') with zero fm_save_imported / save_sync_count
    await controller.applyDecodedSave(partialPayload, {
      isInterimCheckpoint: true,
      isPartialRecovery: true,
      deferredTelemetry: {
        transport: 'phone',
        warningCount: 2,
        isCacheHit: false,
        fromDemo: false,
        decoded: partialPayload,
      },
    });
    assert.equal(controller.rollbackInterimSave('restore'), true);
    assert.deepEqual(posthogEvents, [
      {
        event: 'partial_recovery_resolved',
        properties: { app_version: '1.0.0', outcome: 'restored' },
      },
    ]);
    assert.equal(store.get(RETURN_SIGNAL_STORAGE_KEY) ?? null, null);
    assert.equal(store.get(FM27_BUILD_MEMORY_STORAGE_KEY) ?? null, null);

    // 2. Apply partial recovery -> Confirm emits fm_save_imported once, increments save_sync_count once, records build memory, and emits confirmed
    posthogEvents.length = 0;
    takeQueuedUsageSignals();
    await controller.applyDecodedSave(partialPayload, {
      isInterimCheckpoint: true,
      isPartialRecovery: true,
      deferredTelemetry: {
        transport: 'server',
        warningCount: 3,
        isCacheHit: false,
        fromDemo: true,
        decoded: partialPayload,
      },
    });
    assert.equal(controller.confirmPartialRecovery(), true);

    assert.deepEqual(posthogEvents, [
      {
        event: 'fm_save_imported',
        properties: {
          app_version: '1.0.0',
          transport: 'server',
          warning_count: 3,
          is_repeat_sync: false,
          is_cache_hit: false,
          from_demo: true,
        },
      },
      {
        event: 'partial_recovery_resolved',
        properties: { app_version: '1.0.0', outcome: 'confirmed' },
      },
    ]);
    assert.match(store.get(RETURN_SIGNAL_STORAGE_KEY) ?? '', /\|1$/);
    assert.ok(store.get(FM27_BUILD_MEMORY_STORAGE_KEY));
    assert.equal(
      takeQueuedUsageSignals().filter(
        (s) => s.name === 'feature_open' && s.feature === 'save_import',
      ).length,
      1,
    );

    // 3. Superseding partial preview with a full import clears stale deferred metadata
    posthogEvents.length = 0;
    await controller.applyDecodedSave(partialPayload, {
      isInterimCheckpoint: true,
      isPartialRecovery: true,
      deferredTelemetry: {
        transport: 'phone',
        warningCount: 1,
        isCacheHit: false,
        fromDemo: false,
        decoded: partialPayload,
      },
    });
    const fullPayload = makeDecodedPayload('Full Club', 'Star Striker', '15/03/2027');
    await controller.applyDecodedSave(fullPayload);
    assert.equal(controller.confirmPartialRecovery(), false);
    assert.equal(posthogEvents.length, 0);

    // 4. Privacy opt-out and ?share= emit zero events and write zero return-signal keys on confirm/restore
    store.delete(RETURN_SIGNAL_STORAGE_KEY);
    setUsageSignalsEnabled(false, fakeStorage);
    await controller.applyDecodedSave(partialPayload, {
      isInterimCheckpoint: true,
      isPartialRecovery: true,
      deferredTelemetry: {
        transport: 'phone',
        warningCount: 0,
        isCacheHit: false,
        fromDemo: false,
        decoded: partialPayload,
      },
    });
    assert.equal(controller.confirmPartialRecovery(), true);
    assert.equal(posthogEvents.length, 0);
    assert.equal(store.get(RETURN_SIGNAL_STORAGE_KEY) ?? null, null);

    setUsageSignalsEnabled(true, fakeStorage);
    Object.defineProperty(globalThis, 'window', {
      value: { location: { search: '?share=v1.eyJ2IjoxfQ' } },
      configurable: true,
      writable: true,
    });
    await controller.applyDecodedSave(partialPayload, {
      isInterimCheckpoint: true,
      isPartialRecovery: true,
      deferredTelemetry: {
        transport: 'phone',
        warningCount: 0,
        isCacheHit: false,
        fromDemo: false,
        decoded: partialPayload,
      },
    });
    assert.equal(controller.rollbackInterimSave('restore'), true);
    assert.equal(posthogEvents.length, 0);
    assert.equal(store.get(RETURN_SIGNAL_STORAGE_KEY) ?? null, null);

    // 6. R667: confirmPartialRecovery during Demo Mode persists fm27_return_signals_v1 to real localStorage while demo storage scope is active
    const { activateDemoSessionStorage, createMemoryStorage, deactivateDemoSessionStorage } =
      await import('../utils/browserStorage.ts');
    const demoStorage = createMemoryStorage();
    const demoToken = Symbol('r667-partial-recovery-demo');
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: fakeStorage, location: { search: '' } },
      configurable: true,
      writable: true,
    });
    store.delete(RETURN_SIGNAL_STORAGE_KEY);
    activateDemoSessionStorage(demoToken, demoStorage);
    try {
      await controller.applyDecodedSave(partialPayload, {
        isInterimCheckpoint: true,
        isPartialRecovery: true,
        deferredTelemetry: {
          transport: 'phone',
          warningCount: 1,
          isCacheHit: false,
          fromDemo: true,
          decoded: partialPayload,
        },
      });
      assert.equal(controller.confirmPartialRecovery(), true);
      assert.match(store.get(RETURN_SIGNAL_STORAGE_KEY) ?? '', /\|1$/);
      assert.equal(demoStorage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    } finally {
      deactivateDemoSessionStorage(demoToken);
    }
  } finally {
    resetReturnSignalsStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
});

test('R652: Save Library career switch isolates players, matches, progression snapshots, and header labels', async () => {
  const { state } = makeHarness();
  const progressionCalls: string[] = [];
  const activeKeys: (string | null)[] = [];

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
      setSnapshotHistoryRevision: (next) => {
        state.snapshotResetNonce =
          typeof next === 'function' ? next(state.snapshotResetNonce) : next;
      },
      setLatestJourneyReport: (report) => {
        state.latestJourneyReport = report;
      },
      setBackgroundSyncStatus: (status) => {
        state.backgroundSyncStatus = status;
      },
      showGlobalToast: () => {},
      onActiveSaveLibraryKeyChange: (key) => activeKeys.push(key),
    };
  };
  syncDeps();

  const preSyncBaselineRef = { current: null as PreSyncBaseline | null };
  const latestJourneyPromiseRef = { current: null as Promise<DeepJourneyReport | null> | null };
  const importEpochRef = { current: 0 };

  const controller = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    latestJourneyPromiseRef,
    importEpochRef,
    {
      captureProgressionSnapshot: (_date, club) => {
        progressionCalls.push(club);
        return {
          archive: [],
          saved: true,
          ok: true,
          quotaExceeded: false,
          writeAttempted: false,
          prunedCount: 0,
        };
      },
    },
  );

  // Prior club (Wrexham) has populated players, manual matches, and header labels.
  state.players = [
    {
      id: 'wrex-1',
      uid: 1,
      name: 'Paul Mullin',
      position: 'ST',
      secondaryPositions: [],
      age: 30,
      attributes: {},
    } as unknown as PlayerRecord,
  ];
  state.matches = [
    {
      id: 'manual-wrex-1',
      source: 'MANUAL',
      date: '10/03/2027',
      opponent: 'Birmingham',
      venue: 'H',
      score: '2-1',
      result: 'W',
    } as unknown as MatchLogEntry,
  ];
  state.nextFixture = 'vs Stockport (H)';
  state.leagueStandingSub = '2nd · League One · 72 pts';
  state.wageSpend = '£110K/wk';
  state.balance = '£4.2M';

  // Build a minimal Club B payload missing fixtures, league standing, wage budget, and balance.
  const clubB = {
    meta: {
      game: 'FM27',
      build: '27.1.0',
      knownBuild: true,
      saveName: 'club_b.fm',
      gameDateIso: '2027-04-01',
      gameDateDmy: '01/04/2027',
      clubUid: 202,
      clubName: 'Club B FC',
      managerName: 'Alex Manager',
      fmsaveVersion: '0.21.0',
      fastSync: false,
    },
    players: [
      {
        uid: 2,
        name: 'Club B Striker',
        position: 'ST',
        attributes: { finishing: 13, pace: 14 },
      },
    ],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
  } as unknown as DecodedFmSavePayload;

  await controller.applyDecodedSave(clubB, {
    isLibrarySwitch: true,
    saveLibraryKey: 'fp:club-b:v1',
  });

  // Club B must NOT inherit Wrexham's players or manual matches.
  assert.deepEqual(
    state.players.map((p) => p.name),
    ['Club B Striker'],
  );
  assert.equal(state.matches.length, 0);
  // Pre-sync progression must NOT fire for Wrexham when switching careers.
  assert.deepEqual(progressionCalls, []);
  // Active Save Library key updates to Club B.
  assert.deepEqual(activeKeys, ['fp:club-b:v1']);
  // Missing header labels reset cleanly instead of retaining Wrexham's values.
  assert.equal(state.nextFixture, '--');
  assert.equal(state.leagueStandingSub, 'No league table yet — 0 competitive matches played');
  assert.equal(state.wageSpend, '--');
  assert.equal(state.balance, '--');
});

test('R653: importing a real save from Demo Mode writes progression snapshots and clears dismissed agent quotes in persistent localStorage', async () => {
  const { activateDemoSessionStorage, createMemoryStorage, deactivateDemoSessionStorage } =
    await import('../utils/browserStorage.ts');
  const { FM27_PROGRESSION_ARCHIVE_KEY, loadProgressionArchive } =
    await import('../utils/progressionDiff.ts');
  const { readShortlistAgentQuotes, writeShortlistAgentQuotes } =
    await import('../utils/shortlistAgentQuotesSchema.ts');

  const persistent = createMemoryStorage();
  const demoMemory = createMemoryStorage();
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const win = (globalThis as { window?: { localStorage?: unknown } }).window;
  const prevWinDescriptor = win ? Object.getOwnPropertyDescriptor(win, 'localStorage') : undefined;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: persistent,
  });
  if (win) {
    Object.defineProperty(win, 'localStorage', {
      configurable: true,
      value: persistent,
    });
  }
  const demoToken = Symbol('r653-demo-session');

  try {
    // Seed a dismissed shortlist agent quote in persistent localStorage for UID 2002 (who joins in the imported save).
    writeShortlistAgentQuotes(
      {
        '2002': {
          targetUid: 2002,
          interest: 'not_interested',
          dealType: 'permanent',
          quotedWagePw: null,
          quotedFee: null,
          dismissReason: 'unwilling',
          notes: '',
          updatedAt: '2027-03-01T00:00:00.000Z',
        },
      },
      persistent,
    );

    activateDemoSessionStorage(demoToken, demoMemory);

    const state = {
      players: [] as PlayerRecord[],
      staff: [] as StaffRecord[],
      matches: [] as MatchLogEntry[],
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      hydratedFmSave: null as HydratedSaveState | null,
      snapshotResetNonce: 0,
      latestJourneyReport: null as DeepJourneyReport | null,
      backgroundSyncStatus: null as BackgroundSyncStatus | null,
    };
    const depsRef = { current: null as unknown as FmSaveImportDeps };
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
        isDemoMode: true,
        onExitDemoForRealImport: () => {
          depsRef.current.isDemoMode = false;
        },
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
          state.leagueStandingSub =
            typeof next === 'function' ? next(state.leagueStandingSub) : next;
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
        setSnapshotHistoryRevision: (next) => {
          state.snapshotResetNonce =
            typeof next === 'function' ? next(state.snapshotResetNonce) : next;
          syncDeps();
        },
        setLatestJourneyReport: (next) => {
          state.latestJourneyReport = next;
          syncDeps();
        },
        setBackgroundSyncStatus: (next) => {
          state.backgroundSyncStatus = next;
          syncDeps();
        },
        showGlobalToast: () => {},
        pauseAutosave: () => {},
        resumeAutosave: () => {},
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
      {
        saveCache: {
          createSaveHistoryPoint: (draft: Record<string, unknown>) => ({
            ...draft,
            cacheKey: 'r653-demo-real-import',
            capturedAt: '2027-04-02T00:00:00.000Z',
          }),
          putSaveHistoryPoint: async () => true,
          listSaveHistoryPoints: async () => [],
          buildDeepJourneyReport: () => ({}) as DeepJourneyReport,
        } as unknown as typeof import('../services/saveCache'),
      },
    );

    const realSave = {
      meta: {
        game: 'FM27',
        build: '27.1.0',
        knownBuild: true,
        saveName: 'real_club.fm',
        gameDateIso: '2027-04-02',
        gameDateDmy: '02/04/2027',
        clubUid: 303,
        clubName: 'Real Club FC',
        managerName: 'Bobby Dean',
        fmsaveVersion: '0.21.0',
        fastSync: false,
      },
      players: [
        {
          uid: 2002,
          name: 'Signed Target',
          position: 'ST',
          attributes: { finishing: 15, pace: 16 },
        },
      ],
      staff: [],
      playedMatches: [],
      upcomingFixtures: [],
      tactics: [],
      activeInjuries: [],
      mentoring: [],
    } as unknown as DecodedFmSavePayload;

    await controller.applyDecodedSave(realSave);

    // Progression snapshot must be written to persistent localStorage, NOT demoMemory.
    assert.equal(demoMemory.getItem(FM27_PROGRESSION_ARCHIVE_KEY), null);
    const persistedArchive = loadProgressionArchive(persistent);
    assert.equal(persistedArchive.length, 1);
    assert.equal(persistedArchive[0].clubName, 'Real Club FC');

    // Dismissed agent quote for newly signed UID 2002 must be cleared in persistent localStorage.
    const persistedQuotes = readShortlistAgentQuotes(persistent);
    assert.equal(persistedQuotes['2002'], undefined);
    assert.equal(state.players.length, 1);
    assert.equal(state.players[0].name, 'Signed Target');
  } finally {
    deactivateDemoSessionStorage(demoToken);
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    if (win) {
      if (prevWinDescriptor) {
        Object.defineProperty(win, 'localStorage', prevWinDescriptor);
      } else {
        delete win.localStorage;
      }
    }
  }
});

test('R656: stale expectedImportEpoch drops cancelled interim checkpoint before capturing baseline or pausing autosave', async () => {
  const { state, events, preSyncBaselineRef } = makeHarness();
  const importEpochRef = { current: 1 };
  const depsRef = {
    current: {
      players: state.players,
      staff: state.staff,
      matches: state.matches,
      saveDate: state.saveDate,
      nextFixture: state.nextFixture,
      leagueStandingSub: state.leagueStandingSub,
      wageSpend: state.wageSpend,
      balance: state.balance,
      hydratedFmSave: state.hydratedFmSave,
      setPlayers: (next: PlayerRecord[] | ((prev: PlayerRecord[]) => PlayerRecord[])) => {
        state.players = typeof next === 'function' ? next(state.players) : next;
      },
      setStaff: () => {},
      setMatches: () => {},
      setSaveDate: () => {},
      setNextFixture: () => {},
      setLeagueStandingSub: () => {},
      setWageSpend: () => {},
      setBalance: () => {},
      setHydratedFmSave: (
        next:
          HydratedSaveState | null | ((prev: HydratedSaveState | null) => HydratedSaveState | null),
      ) => {
        state.hydratedFmSave = typeof next === 'function' ? next(state.hydratedFmSave) : next;
      },
      setSnapshotHistoryRevision: () => {},
      setLatestJourneyReport: () => {},
      setBackgroundSyncStatus: () => {},
      showGlobalToast: () => {},
      pauseAutosave: () => events.push('pauseAutosave'),
      resumeAutosave: () => events.push('resumeAutosave'),
    } as FmSaveImportDeps,
  };
  const controller = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    { current: null },
    importEpochRef,
  );

  // Simulate an interim checkpoint that was dispatched when importEpochRef was 0
  // before the lazy runtime finished loading and rollback/reset bumped epoch to 1.
  await controller.applyDecodedSave(makeDecodedPayload('Chelsea', 'Cole Palmer', '15/03/2027'), {
    isInterimCheckpoint: true,
    expectedImportEpoch: 0,
  });

  assert.equal(preSyncBaselineRef.current, null, 'must not capture baseline for stale interim');
  assert.deepEqual(events, [], 'must not pause autosave for stale interim');
  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Wrexham');
  assert.equal(state.players[0]?.name, 'Paul Mullin');
});

test('R693: applyDecodedSave and confirmPartialRecovery clear stale activeSaveLibraryKey while interim rollback preserves it', async () => {
  const { state, preSyncBaselineRef } = makeHarness();
  const activeKeyChanges: Array<string | null> = [];
  const depsRef: { current: FmSaveImportDeps } = {
    current: {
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
        depsRef.current.players = state.players;
      },
      setStaff: () => {},
      setMatches: () => {},
      setSaveDate: (next) => {
        state.saveDate = typeof next === 'function' ? next(state.saveDate) : next;
        depsRef.current.saveDate = state.saveDate;
      },
      setNextFixture: () => {},
      setLeagueStandingSub: () => {},
      setWageSpend: () => {},
      setBalance: () => {},
      setHydratedFmSave: (next) => {
        state.hydratedFmSave = typeof next === 'function' ? next(state.hydratedFmSave) : next;
        depsRef.current.hydratedFmSave = state.hydratedFmSave;
      },
      setSnapshotHistoryRevision: () => {},
      setLatestJourneyReport: () => {},
      setBackgroundSyncStatus: () => {},
      onActiveSaveLibraryKeyChange: (key) => {
        activeKeyChanges.push(key);
      },
      showGlobalToast: () => {},
      pauseAutosave: () => {},
      resumeAutosave: () => {},
    },
  };
  const importEpochRef = { current: 0 };
  const ctrl = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    { current: null },
    importEpochRef,
  );

  // 1. Cached commit sets explicit key
  await ctrl.applyDecodedSave(makeDecodedPayload('Arsenal', 'Bukayo Saka', '14/03/2027'), {
    saveLibraryKey: 'save-arsenal',
  });
  assert.deepEqual(activeKeyChanges, ['save-arsenal']);

  // 2. Interim checkpoint + rollback leaves activeSaveLibraryKey untouched
  await ctrl.applyDecodedSave(makeDecodedPayload('Chelsea', 'Cole Palmer', '15/03/2027'), {
    isInterimCheckpoint: true,
  });
  assert.equal(activeKeyChanges.length, 1);
  assert.equal(ctrl.rollbackInterimSave('cancel'), true);
  assert.equal(activeKeyChanges.length, 1);

  // 3. Uncached full commit (saveLibraryKey omitted) clears active key to null
  await ctrl.applyDecodedSave(makeDecodedPayload('Liverpool', 'Mohamed Salah', '16/03/2027'));
  assert.deepEqual(activeKeyChanges, ['save-arsenal', null]);

  // 4. Partial recovery preview does not clear until confirmPartialRecovery commits
  await ctrl.applyDecodedSave(
    {
      ...makeDecodedPayload('Everton', 'Jordan Pickford', '17/03/2027'),
      checkpointStage: 'stage_2_staff_tactics',
    },
    { isPartialRecovery: true },
  );
  assert.equal(activeKeyChanges.length, 2);
  assert.equal(ctrl.confirmPartialRecovery(), true);
  assert.deepEqual(activeKeyChanges, ['save-arsenal', null, null]);
});

test('R693: resetImportBaseline aborts in-flight non-interim applyDecodedSave and stale async journey callbacks', async () => {
  const { state, events, preSyncBaselineRef } = makeHarness();
  const journeyReports: unknown[] = [];
  let snapshotResetCount = 0;
  let resolveHistoryPut!: (items: []) => void;

  const depsRef: { current: FmSaveImportDeps } = {
    current: {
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
        depsRef.current.players = state.players;
      },
      setStaff: () => {},
      setMatches: () => {},
      setSaveDate: () => {},
      setNextFixture: () => {},
      setLeagueStandingSub: () => {},
      setWageSpend: () => {},
      setBalance: () => {},
      setHydratedFmSave: (next) => {
        state.hydratedFmSave = typeof next === 'function' ? next(state.hydratedFmSave) : next;
        depsRef.current.hydratedFmSave = state.hydratedFmSave;
      },
      setSnapshotHistoryRevision: () => {
        snapshotResetCount += 1;
      },
      setLatestJourneyReport: (report) => {
        journeyReports.push(report);
      },
      setBackgroundSyncStatus: () => {},
      showGlobalToast: () => {},
      pauseAutosave: () => events.push('pauseAutosave'),
      resumeAutosave: (opts) =>
        events.push(opts?.flush ? 'resumeAutosave:flush' : 'resumeAutosave'),
    },
  };
  const { createSaveHistoryPoint } = await import('../services/saveCache.ts');
  const importEpochRef = { current: 2 };
  const latestJourneyPromiseRef: { current: Promise<unknown> | null } = { current: null };
  const ctrl = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    latestJourneyPromiseRef as never,
    importEpochRef,
    {
      saveCache: {
        createSaveHistoryPoint,
        putSaveHistoryPoint: async () => true,
        listSaveHistoryPoints: async () => [],
        putSaveHistoryPointAndList: () =>
          new Promise((resolve) => {
            resolveHistoryPut = resolve;
          }),
        buildDeepJourneyReport: () => null as never,
      },
    },
  );
  assert.equal(ctrl.getImportEpoch(), 2);

  // 1. Stale expectedImportEpoch aborts non-interim applyDecodedSave before state mutation or resumeAutosave
  await ctrl.applyDecodedSave(makeDecodedPayload('Chelsea', 'Cole Palmer', '15/03/2027'), {
    isLibrarySwitch: true,
    saveLibraryKey: 'save-chelsea',
    expectedImportEpoch: 1,
  });
  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Wrexham');
  assert.deepEqual(events, []);

  // 2. resetImportBaseline while non-interim applyDecodedSave is awaiting dynamic imports aborts commit
  const inflightCommit = ctrl.applyDecodedSave(
    makeDecodedPayload('Arsenal', 'Bukayo Saka', '16/03/2027'),
    { isLibrarySwitch: true, saveLibraryKey: 'save-arsenal' },
  );
  ctrl.resetImportBaseline();
  await inflightCommit;
  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Wrexham');
  assert.deepEqual(events, []);

  // 3. Valid commit whose async journey callback finishes after a subsequent resetImportBaseline skips state writes
  await ctrl.applyDecodedSave(makeDecodedPayload('Liverpool', 'Mohamed Salah', '18/03/2027'));
  assert.equal(state.hydratedFmSave?.decodedPayload?.meta?.clubName, 'Liverpool');
  ctrl.resetImportBaseline();
  resolveHistoryPut([]);
  await latestJourneyPromiseRef.current;
  assert.equal(
    snapshotResetCount,
    0,
    'stale journey callback must not bump snapshotHistoryRevision',
  );
  assert.equal(journeyReports.length, 0, 'stale journey callback must not setLatestJourneyReport');
});

test('R693: confirmPartialRecovery persists FM27 build memory to persistent localStorage on Demo exit', async () => {
  const { activateDemoSessionStorage, createMemoryStorage, deactivateDemoSessionStorage } =
    await import('../utils/browserStorage.ts');
  const { FM27_BUILD_MEMORY_STORAGE_KEY, loadFm27BuildMemory } =
    await import('../utils/fm27BuildMemory.ts');
  const persistentMap = new Map<string, string>();
  const persistent = {
    getItem: (k: string) => persistentMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      persistentMap.set(k, v);
    },
    removeItem: (k: string) => {
      persistentMap.delete(k);
    },
    clear: () => persistentMap.clear(),
  };
  const demoMemory = createMemoryStorage();
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const win = (globalThis as { window?: { localStorage?: unknown } }).window;
  const prevWinDescriptor = win ? Object.getOwnPropertyDescriptor(win, 'localStorage') : undefined;
  Object.defineProperty(globalThis, 'localStorage', {
    value: persistent,
    configurable: true,
    writable: true,
  });
  if (win) {
    Object.defineProperty(win, 'localStorage', {
      value: persistent,
      configurable: true,
      writable: true,
    });
  }
  const demoToken = Symbol('r693-demo-partial');
  activateDemoSessionStorage(demoToken, demoMemory);

  try {
    const { state, preSyncBaselineRef } = makeHarness();
    const depsRef: { current: FmSaveImportDeps } = {
      current: {
        players: state.players,
        staff: state.staff,
        matches: state.matches,
        saveDate: state.saveDate,
        nextFixture: state.nextFixture,
        leagueStandingSub: state.leagueStandingSub,
        wageSpend: state.wageSpend,
        balance: state.balance,
        hydratedFmSave: state.hydratedFmSave,
        isDemoMode: true,
        onExitDemoForRealImport: () => {
          depsRef.current.isDemoMode = false;
        },
        setPlayers: (next) => {
          state.players = typeof next === 'function' ? next(state.players) : next;
          depsRef.current.players = state.players;
        },
        setStaff: () => {},
        setMatches: () => {},
        setSaveDate: () => {},
        setNextFixture: () => {},
        setLeagueStandingSub: () => {},
        setWageSpend: () => {},
        setBalance: () => {},
        setHydratedFmSave: (next) => {
          state.hydratedFmSave = typeof next === 'function' ? next(state.hydratedFmSave) : next;
          depsRef.current.hydratedFmSave = state.hydratedFmSave;
        },
        setSnapshotHistoryRevision: () => {},
        setLatestJourneyReport: () => {},
        setBackgroundSyncStatus: () => {},
        showGlobalToast: () => {},
        pauseAutosave: () => {},
        resumeAutosave: () => {},
      },
    };
    const ctrl = createFmSaveImportController(
      depsRef,
      preSyncBaselineRef,
      { current: null },
      { current: 0 },
    );
    const basePartial = makeDecodedPayload('Real Club FC', 'Signed Striker', '18/03/2027');
    const partialDecoded = {
      ...basePartial,
      meta: {
        ...basePartial.meta,
        fmsaveVersion: '0.21.0',
        patchCompatibility: {
          detectedBuild: '27.2.1',
          isFm27: true,
          isUntestedBuild: false,
          layoutStatus: 'known' as const,
          layoutBase: '27.2.0',
          runtimePatchesApplied: false,
          dynamicBuildRegistered: false,
          summary: 'Verified FM27 27.2.1 layout',
          sections: [],
        },
      },
      checkpointStage: 'stage_2_staff_tactics',
    };
    await ctrl.applyDecodedSave(partialDecoded, {
      isPartialRecovery: true,
      deferredTelemetry: {
        transport: 'phone',
        warningCount: 0,
        isCacheHit: false,
        fromDemo: true,
        decoded: partialDecoded,
      },
    });
    assert.equal(ctrl.confirmPartialRecovery(), true);
    assert.equal(demoMemory.getItem(FM27_BUILD_MEMORY_STORAGE_KEY), null);
    const persistedMemory = loadFm27BuildMemory(persistent);
    assert.ok(
      Object.keys(persistedMemory.profiles).length >= 1,
      'build memory must persist to real localStorage',
    );
  } finally {
    deactivateDemoSessionStorage(demoToken);
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (win) {
      if (prevWinDescriptor) {
        Object.defineProperty(win, 'localStorage', prevWinDescriptor);
      } else {
        delete win.localStorage;
      }
    }
  }
});

test('R754: non-interim save import bumps snapshotResetNonce once synchronously and snapshotHistoryRevision once asynchronously after persistAndList', async () => {
  const { state, preSyncBaselineRef } = makeHarness();
  let snapshotResetNonce = 0;
  let snapshotHistoryRevision = 0;
  let resolveHistoryPut!: (items: []) => void;

  const depsRef: { current: FmSaveImportDeps } = {
    current: {
      players: state.players,
      staff: state.staff,
      matches: state.matches,
      saveDate: state.saveDate,
      nextFixture: state.nextFixture,
      leagueStandingSub: state.leagueStandingSub,
      wageSpend: state.wageSpend,
      balance: state.balance,
      hydratedFmSave: state.hydratedFmSave,
      onResetTransientState: () => {
        snapshotResetNonce += 1;
      },
      setPlayers: () => {},
      setStaff: () => {},
      setMatches: () => {},
      setSaveDate: () => {},
      setNextFixture: () => {},
      setLeagueStandingSub: () => {},
      setWageSpend: () => {},
      setBalance: () => {},
      setHydratedFmSave: () => {},
      setSnapshotHistoryRevision: (next) => {
        snapshotHistoryRevision = typeof next === 'function' ? next(snapshotHistoryRevision) : next;
      },
      setLatestJourneyReport: () => {},
      setBackgroundSyncStatus: () => {},
      showGlobalToast: () => {},
    },
  };

  const { createSaveHistoryPoint } = await import('../services/saveCache.ts');
  const importEpochRef = { current: 1 };
  const latestJourneyPromiseRef: { current: Promise<unknown> | null } = { current: null };
  const ctrl = createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    latestJourneyPromiseRef as never,
    importEpochRef,
    {
      saveCache: {
        createSaveHistoryPoint,
        putSaveHistoryPoint: async () => true,
        listSaveHistoryPoints: async () => [],
        putSaveHistoryPointAndList: () =>
          new Promise((resolve) => {
            resolveHistoryPut = resolve;
          }),
        buildDeepJourneyReport: () => null as never,
      },
    },
  );

  // 1. Non-interim import resets transient state once synchronously, before IndexedDB resolves
  await ctrl.applyDecodedSave(makeDecodedPayload('Arsenal', 'Bukayo Saka', '15/03/2027'));
  assert.equal(
    snapshotResetNonce,
    1,
    'synchronous transient reset must bump snapshotResetNonce once',
  );
  assert.equal(
    snapshotHistoryRevision,
    0,
    'snapshotHistoryRevision must not increment before persistAndList resolves',
  );

  // 2. Async persistAndList completion bumps snapshotHistoryRevision only (no second reset nonce)
  resolveHistoryPut([]);
  await latestJourneyPromiseRef.current;
  assert.equal(
    snapshotResetNonce,
    1,
    'async persistAndList completion must never bump snapshotResetNonce a second time',
  );
  assert.equal(
    snapshotHistoryRevision,
    1,
    'async persistAndList completion must bump snapshotHistoryRevision once',
  );

  // 3. Stale persistAndList after resetImportBaseline bumps neither counter
  await ctrl.applyDecodedSave(makeDecodedPayload('Chelsea', 'Cole Palmer', '16/03/2027'));
  assert.equal(snapshotResetNonce, 2);
  ctrl.resetImportBaseline();
  resolveHistoryPut([]);
  await latestJourneyPromiseRef.current;
  assert.equal(snapshotResetNonce, 2, 'stale persistAndList must not bump snapshotResetNonce');
  assert.equal(
    snapshotHistoryRevision,
    1,
    'stale persistAndList after resetImportBaseline must not bump snapshotHistoryRevision',
  );
});

test('R958: useFmSaveImport hook delegates before and after lazy controller load and reuses cached controller', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { useFmSaveImport } = await import('./useFmSaveImport.ts');

  const deps: FmSaveImportDeps = {
    players: [],
    staff: [],
    matches: [],
    saveDate: '10/03/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    hydratedFmSave: null,
    setPlayers: () => {},
    setStaff: () => {},
    setMatches: () => {},
    setSaveDate: () => {},
    setNextFixture: () => {},
    setLeagueStandingSub: () => {},
    setWageSpend: () => {},
    setBalance: () => {},
    setHydratedFmSave: () => {},
    setSnapshotHistoryRevision: () => {},
    setLatestJourneyReport: () => {},
    setBackgroundSyncStatus: () => {},
    showGlobalToast: () => {},
    onRecoveryPreviewChange: () => {},
  };

  let loadCount = 0;
  let rollbackCalls = 0;
  let confirmCalls = 0;
  let resetCalls = 0;
  let applyCalls = 0;

  const stubController = {
    applyDecodedSave: async (_decoded: DecodedFmSavePayload) => {
      applyCalls += 1;
      return {} as HydratedSaveState;
    },
    rollbackInterimSave: () => {
      rollbackCalls += 1;
      return true;
    },
    confirmPartialRecovery: () => {
      confirmCalls += 1;
      return true;
    },
    resetImportBaseline: () => {
      resetCalls += 1;
    },
    getImportEpoch: () => 0,
    preSyncBaselineRef: { current: null },
    latestJourneyPromiseRef: { current: null },
  };

  let api: ReturnType<typeof useFmSaveImport> | null = null;
  function Probe() {
    api = useFmSaveImport(deps, {
      loadRuntime: async () => {
        loadCount += 1;
        return {
          createFmSaveImportController: () => stubController,
        } as unknown as typeof import('./fmSaveImportRuntime.ts');
      },
    });
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  assert.ok(api);
  const hookApi = api as ReturnType<typeof useFmSaveImport>;

  // Before controller loads, wrapper methods advance importEpoch and return false safely
  assert.equal(hookApi.getImportEpoch(), 0);
  assert.equal(hookApi.rollbackInterimSave(), false);
  assert.equal(hookApi.confirmPartialRecovery(), false);
  hookApi.resetImportBaseline();
  assert.equal(hookApi.getImportEpoch(), 3);

  // First applyDecodedSave triggers lazy load; second reuses cached controllerRef.current
  const payload = makeDecodedPayload('Wrexham', 'Paul Mullin', '12/03/2027');
  await hookApi.applyDecodedSave(payload);
  await hookApi.applyDecodedSave(payload, { expectedImportEpoch: 3 });
  assert.equal(loadCount, 1);
  assert.equal(applyCalls, 2);

  // After controller loads, wrapper methods delegate directly to loaded controller
  assert.equal(hookApi.rollbackInterimSave('error'), true);
  assert.equal(hookApi.confirmPartialRecovery(), true);
  hookApi.resetImportBaseline();
  assert.equal(rollbackCalls, 1);
  assert.equal(confirmCalls, 1);
  assert.equal(resetCalls, 1);
});

test('R959: injectLazyModuleFault intercepts useFmSaveImport:fmSaveImportRuntime and recovers cleanly on retry', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { useFmSaveImport } = await import('./useFmSaveImport.ts');

  const deps: FmSaveImportDeps = {
    players: [],
    staff: [],
    matches: [],
    saveDate: '10/03/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    hydratedFmSave: null,
    setPlayers: () => {},
    setStaff: () => {},
    setMatches: () => {},
    setSaveDate: () => {},
    setNextFixture: () => {},
    setLeagueStandingSub: () => {},
    setWageSpend: () => {},
    setBalance: () => {},
    setHydratedFmSave: () => {},
    setSnapshotHistoryRevision: () => {},
    setLatestJourneyReport: () => {},
    setBackgroundSyncStatus: () => {},
    showGlobalToast: () => {},
    onRecoveryPreviewChange: () => {},
  };
  let applyCalls = 0;
  const stubController = {
    applyDecodedSave: async () => {
      applyCalls += 1;
      return {} as HydratedSaveState;
    },
    rollbackInterimSave: () => false,
    confirmPartialRecovery: () => false,
    resetImportBaseline: () => {},
    getImportEpoch: () => 0,
    preSyncBaselineRef: { current: null },
    latestJourneyPromiseRef: { current: null },
  };

  let api: ReturnType<typeof useFmSaveImport> | null = null;
  function Probe() {
    api = useFmSaveImport(deps, {
      loadRuntime: async () =>
        ({
          createFmSaveImportController: () => stubController,
        }) as unknown as typeof import('./fmSaveImportRuntime.ts'),
    });
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  assert.ok(api);
  const hookApi = api as ReturnType<typeof useFmSaveImport>;
  const payload = makeDecodedPayload('Wrexham', 'Paul Mullin', '12/03/2027');

  try {
    injectLazyModuleFault({
      kind: 'module',
      key: 'useFmSaveImport:fmSaveImportRuntime',
      error: new Error('Simulated fmSaveImportRuntime chunk failure'),
      times: 1,
    });

    await assert.rejects(
      () => hookApi.applyDecodedSave(payload),
      /Simulated fmSaveImportRuntime chunk failure/,
    );
    assert.equal(applyCalls, 0);

    // Retry after 1-shot fault clears succeeds cleanly
    await hookApi.applyDecodedSave(payload);
    assert.equal(applyCalls, 1);
  } finally {
    resetLazyModuleFaults();
  }
});
