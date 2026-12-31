import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FOREGROUND_UPDATE_CHECK_INTERVAL_MS,
  bindRegistrationUpdateListeners,
  checkRegistrationForUpdateNow,
  formatManualUpdateCheckToast,
  isUpdateCheckDue,
  resolveForegroundUpdateIntervalMs,
  type ServiceWorkerLike,
  type ServiceWorkerRegistrationLike,
} from './pwaUpdateCheck';

class FakeServiceWorker implements ServiceWorkerLike {
  state: string;
  private listeners = new Map<string, Set<() => void>>();

  constructor(initialState: string) {
    this.state = initialState;
  }

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  transitionTo(nextState: string): void {
    this.state = nextState;
    for (const listener of this.listeners.get('statechange') ?? []) {
      listener();
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeRegistration implements ServiceWorkerRegistrationLike<FakeServiceWorker> {
  waiting: FakeServiceWorker | null = null;
  installing: FakeServiceWorker | null = null;
  updateBehavior: () => Promise<void> = async () => {};
  private listeners = new Map<string, Set<() => void>>();

  async update(): Promise<void> {
    await this.updateBehavior();
  }

  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  fireUpdateFound(worker: FakeServiceWorker): void {
    this.installing = worker;
    for (const listener of this.listeners.get('updatefound') ?? []) {
      listener();
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

test('default foreground update check interval is 5 minutes', () => {
  assert.equal(FOREGROUND_UPDATE_CHECK_INTERVAL_MS, 5 * 60 * 1000);
});

test('a check is not due right after the last one', () => {
  assert.equal(isUpdateCheckDue(1_000, 1_000), false);
  assert.equal(isUpdateCheckDue(1_000, 1_000 + 60_000), false);
});

test('a check is due once the interval has passed', () => {
  const interval = FOREGROUND_UPDATE_CHECK_INTERVAL_MS;
  assert.equal(isUpdateCheckDue(1_000, 1_000 + interval), true);
  assert.equal(isUpdateCheckDue(1_000, 1_000 + interval + 1), true);
});

test('the first foreground visit always checks', () => {
  assert.equal(isUpdateCheckDue(Number.POSITIVE_INFINITY, Date.now()), true);
  assert.equal(isUpdateCheckDue(Number.NaN, Date.now()), true);
});

test('a clock that jumps backwards does not suppress the check', () => {
  assert.equal(isUpdateCheckDue(10_000_000, 5_000), true);
});

test('the interval override only accepts a usable number', () => {
  assert.equal(resolveForegroundUpdateIntervalMs(0), 0);
  assert.equal(resolveForegroundUpdateIntervalMs(5_000), 5_000);
  assert.equal(resolveForegroundUpdateIntervalMs(undefined), FOREGROUND_UPDATE_CHECK_INTERVAL_MS);
  assert.equal(resolveForegroundUpdateIntervalMs(-1), FOREGROUND_UPDATE_CHECK_INTERVAL_MS);
  assert.equal(resolveForegroundUpdateIntervalMs(Number.NaN), FOREGROUND_UPDATE_CHECK_INTERVAL_MS);
  assert.equal(resolveForegroundUpdateIntervalMs('soon'), FOREGROUND_UPDATE_CHECK_INTERVAL_MS);
});

test('bindRegistrationUpdateListeners catches an already-installing worker without missing startup updatefound', () => {
  const reg = new FakeRegistration();
  const installingWorker = new FakeServiceWorker('installing');
  reg.installing = installingWorker;

  const waitingSeen: FakeServiceWorker[] = [];
  const cleanup = bindRegistrationUpdateListeners(
    reg,
    () => true,
    (worker) => waitingSeen.push(worker),
  );

  assert.equal(waitingSeen.length, 0);
  installingWorker.transitionTo('installed');
  assert.deepEqual(waitingSeen, [installingWorker]);

  cleanup();
  assert.equal(reg.listenerCount('updatefound'), 0);
  assert.equal(installingWorker.listenerCount('statechange'), 0);
});

test('bindRegistrationUpdateListeners catches an already-waiting worker and future updatefound events', () => {
  const reg = new FakeRegistration();
  const waitingWorker = new FakeServiceWorker('installed');
  reg.waiting = waitingWorker;

  const waitingSeen: FakeServiceWorker[] = [];
  const cleanup = bindRegistrationUpdateListeners(
    reg,
    () => true,
    (worker) => waitingSeen.push(worker),
  );

  assert.deepEqual(waitingSeen, [waitingWorker]);

  const nextWorker = new FakeServiceWorker('installing');
  reg.fireUpdateFound(nextWorker);
  nextWorker.transitionTo('installed');
  assert.deepEqual(waitingSeen, [waitingWorker, nextWorker]);

  cleanup();
});

test('bindRegistrationUpdateListeners ignores first-time install when there is no active controller', () => {
  const reg = new FakeRegistration();
  const firstWorker = new FakeServiceWorker('installed');
  reg.installing = firstWorker;

  const waitingSeen: FakeServiceWorker[] = [];
  const cleanup = bindRegistrationUpdateListeners(
    reg,
    () => false,
    (worker) => waitingSeen.push(worker),
  );

  assert.equal(waitingSeen.length, 0);
  cleanup();
});

test('checkRegistrationForUpdateNow reports offline, unavailable, installing, update-found, and up-to-date outcomes', async () => {
  const reg = new FakeRegistration();
  const waitingSeen: FakeServiceWorker[] = [];

  assert.equal(
    await checkRegistrationForUpdateNow(
      reg,
      () => true,
      (w) => waitingSeen.push(w),
      false,
    ),
    'offline',
  );
  assert.equal(
    await checkRegistrationForUpdateNow<FakeServiceWorker>(
      null,
      () => true,
      (w) => waitingSeen.push(w),
      true,
    ),
    'unavailable',
  );
  assert.equal(
    await checkRegistrationForUpdateNow(
      reg,
      () => true,
      (w) => waitingSeen.push(w),
      true,
    ),
    'up-to-date',
  );

  const installingWorker = new FakeServiceWorker('installing');
  reg.updateBehavior = async () => {
    reg.installing = installingWorker;
  };
  assert.equal(
    await checkRegistrationForUpdateNow(
      reg,
      () => true,
      (w) => waitingSeen.push(w),
      true,
    ),
    'installing',
  );
  assert.equal(waitingSeen.length, 0);

  const installedInstallingWorker = new FakeServiceWorker('installed');
  reg.updateBehavior = async () => {
    reg.installing = installedInstallingWorker;
  };
  assert.equal(
    await checkRegistrationForUpdateNow(
      reg,
      () => true,
      (w) => waitingSeen.push(w),
      true,
    ),
    'update-found',
  );
  assert.deepEqual(waitingSeen, [installedInstallingWorker]);

  // First-time install with no active controller must not report an update downloading or ready
  waitingSeen.length = 0;
  reg.updateBehavior = async () => {
    reg.installing = new FakeServiceWorker('installing');
  };
  assert.equal(
    await checkRegistrationForUpdateNow(
      reg,
      () => false,
      (w) => waitingSeen.push(w),
      true,
    ),
    'up-to-date',
  );
  assert.equal(waitingSeen.length, 0);

  const waitingWorker = new FakeServiceWorker('installed');
  reg.installing = null;
  reg.updateBehavior = async () => {
    reg.waiting = waitingWorker;
  };
  assert.equal(
    await checkRegistrationForUpdateNow(
      reg,
      () => true,
      (w) => waitingSeen.push(w),
      true,
    ),
    'update-found',
  );
  assert.deepEqual(waitingSeen, [waitingWorker]);

  reg.waiting = null;
  reg.updateBehavior = async () => {
    throw new Error('network failed');
  };
  assert.equal(
    await checkRegistrationForUpdateNow(
      reg,
      () => true,
      (w) => waitingSeen.push(w),
      true,
    ),
    'offline',
  );
});

test('checkRegistrationForUpdateNow stops spinning on stalled reg.update() timeout and short-circuits when already waiting (BUG-013)', async () => {
  const reg = new FakeRegistration();
  const waitingSeen: FakeServiceWorker[] = [];

  // Stalled reg.update() must time out cleanly instead of hanging forever
  reg.updateBehavior = () => new Promise<void>(() => {});
  assert.equal(
    await checkRegistrationForUpdateNow(
      reg,
      () => true,
      (w) => waitingSeen.push(w),
      true,
      15,
    ),
    'timed-out',
  );

  // If a new worker started installing before the timeout fired, report installing
  reg.installing = new FakeServiceWorker('installing');
  assert.equal(
    await checkRegistrationForUpdateNow(
      reg,
      () => true,
      (w) => waitingSeen.push(w),
      true,
      15,
    ),
    'installing',
  );
  assert.equal(waitingSeen.length, 0);

  // If a waiting worker is already present, short-circuit immediately without calling reg.update()
  let updateCalled = false;
  reg.installing = null;
  const alreadyWaiting = new FakeServiceWorker('installed');
  reg.waiting = alreadyWaiting;
  reg.updateBehavior = async () => {
    updateCalled = true;
  };
  assert.equal(
    await checkRegistrationForUpdateNow(
      reg,
      () => true,
      (w) => waitingSeen.push(w),
      true,
      15,
    ),
    'update-found',
  );
  assert.equal(updateCalled, false);
  assert.deepEqual(waitingSeen, [alreadyWaiting]);
});

test('formatManualUpdateCheckToast returns clear plain-English messages for every outcome', () => {
  assert.match(formatManualUpdateCheckToast('update-found'), /New version found/i);
  assert.match(formatManualUpdateCheckToast('installing'), /Downloading update/i);
  assert.match(formatManualUpdateCheckToast('installing'), /Apply App Update/i);
  assert.match(formatManualUpdateCheckToast('up-to-date'), /latest version/i);
  assert.match(formatManualUpdateCheckToast('offline'), /Offline/i);
  assert.match(formatManualUpdateCheckToast('timed-out'), /timed out/i);
  assert.match(formatManualUpdateCheckToast('unavailable'), /not available/i);
});
