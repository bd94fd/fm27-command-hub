/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import {
  buildChromeLaunchArgs,
  CHROME_STDERR_MAX_BYTES,
  DEFAULT_BROWSER_POLL_INTERVAL_MS,
  DEFAULT_BROWSER_START_ATTEMPTS,
  startBrowser,
} from '../../scripts/lib/browser.mjs';

interface MockChildProcess extends EventEmitter {
  stderr: PassThrough & { unref?: () => void };
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  killed: boolean;
  killCalls: number;
  unrefCalls: number;
  stderrUnrefCalls: number;
  kill: () => boolean;
  unref: () => void;
}

function createMockChild(): MockChildProcess {
  const emitter = new EventEmitter() as MockChildProcess;
  const stderr = new PassThrough() as PassThrough & { unref?: () => void };
  emitter.stderrUnrefCalls = 0;
  stderr.unref = () => {
    emitter.stderrUnrefCalls += 1;
  };
  emitter.stderr = stderr;
  emitter.exitCode = null;
  emitter.signalCode = null;
  emitter.killed = false;
  emitter.killCalls = 0;
  emitter.unrefCalls = 0;
  emitter.kill = () => {
    emitter.killCalls += 1;
    emitter.killed = true;
    return true;
  };
  emitter.unref = () => {
    emitter.unrefCalls += 1;
  };
  return emitter;
}

test('buildChromeLaunchArgs includes required headless Linux CI flags and port/profile', () => {
  const args = buildChromeLaunchArgs('9333', '/tmp/fm27-test-profile');

  assert.deepEqual(args, [
    '--headless=new',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-extensions',
    '--disable-sync',
    '--hide-scrollbars',
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=9333',
    '--user-data-dir=/tmp/fm27-test-profile',
    'about:blank',
  ]);
  assert.equal(DEFAULT_BROWSER_START_ATTEMPTS, 120);
  assert.equal(DEFAULT_BROWSER_POLL_INTERVAL_MS, 250);
  assert.equal(CHROME_STDERR_MAX_BYTES, 4096);
});

test('startBrowser launches with piped stderr, unrefs stderr on ready, and stop() cleans up idempotently', async () => {
  const child = createMockChild();
  let capturedBinary = '';
  let capturedArgs: string[] = [];
  let capturedStdio: unknown = null;
  const removedProfiles: string[] = [];
  let fetchCalls = 0;

  const stop = await startBrowser('http://127.0.0.1:9222', {
    findChromeBinaryFn: () => '/usr/bin/google-chrome',
    makeTempProfile: () => '/tmp/fm27-browser-unit-ok',
    removeTempProfile: (dir: string) => {
      removedProfiles.push(dir);
    },
    spawnFn: ((binary: string, args: string[], opts: { stdio?: unknown }) => {
      capturedBinary = binary;
      capturedArgs = args;
      capturedStdio = opts.stdio;
      return child as unknown as ChildProcess;
    }) as unknown as typeof import('node:child_process').spawn,
    fetchJsonFn: async (url: string) => {
      fetchCalls += 1;
      assert.equal(url, 'http://127.0.0.1:9222/json/version');
      if (fetchCalls === 1) throw new Error('ECONNREFUSED');
      return { Browser: 'Chrome/146' };
    },
    pollIntervalMs: 5,
    maxAttempts: 5,
  });

  assert.equal(capturedBinary, '/usr/bin/google-chrome');
  assert.deepEqual(capturedStdio, ['ignore', 'ignore', 'pipe']);
  assert.ok(capturedArgs.includes('--disable-dev-shm-usage'));
  assert.ok(capturedArgs.includes('--remote-debugging-address=127.0.0.1'));
  assert.ok(capturedArgs.includes('--user-data-dir=/tmp/fm27-browser-unit-ok'));
  assert.equal(child.stderrUnrefCalls, 1);
  assert.equal(child.stderr.listenerCount('data'), 0);

  stop();
  stop();

  assert.equal(child.killCalls, 1);
  assert.equal(child.unrefCalls, 1);
  assert.equal(child.stderr.destroyed, true);
  assert.deepEqual(removedProfiles, ['/tmp/fm27-browser-unit-ok']);
});

test('startBrowser fails fast on early exit with code and captured stderr', async () => {
  const child = createMockChild();
  const removedProfiles: string[] = [];
  const startedAt = Date.now();

  await assert.rejects(
    () =>
      startBrowser('http://127.0.0.1:9222', {
        findChromeBinaryFn: () => '/usr/bin/google-chrome',
        makeTempProfile: () => '/tmp/fm27-browser-unit-exit',
        removeTempProfile: (dir: string) => {
          removedProfiles.push(dir);
        },
        spawnFn: (() => {
          setTimeout(() => {
            child.stderr.write('FATAL:zygote_host_impl_linux.cc(127) No usable sandbox!\n');
            child.stderr.end();
            child.exitCode = 1;
            child.emit('exit', 1, null);
          }, 5);
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('node:child_process').spawn,
        fetchJsonFn: async () => {
          throw new Error('ECONNREFUSED');
        },
        pollIntervalMs: 5000,
        maxAttempts: 20,
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /exited early \(code 1\)/);
      assert.match(err.message, /No usable sandbox!/);
      return true;
    },
  );

  assert.ok(Date.now() - startedAt < 1000, 'Expected fail-fast before full poll interval');
  assert.equal(child.stderr.destroyed, true);
  assert.deepEqual(removedProfiles, ['/tmp/fm27-browser-unit-exit']);
});

test('startBrowser fails fast on signal exit and spawn error', async () => {
  const signalChild = createMockChild();
  await assert.rejects(
    () =>
      startBrowser('http://127.0.0.1:9222', {
        findChromeBinaryFn: () => '/usr/bin/google-chrome',
        makeTempProfile: () => '/tmp/fm27-browser-unit-sig',
        removeTempProfile: () => {},
        spawnFn: (() => {
          setTimeout(() => {
            signalChild.stderr.write('Received signal 6\n');
            signalChild.stderr.end();
            signalChild.signalCode = 'SIGABRT';
            signalChild.emit('exit', null, 'SIGABRT');
          }, 5);
          return signalChild as unknown as ChildProcess;
        }) as unknown as typeof import('node:child_process').spawn,
        fetchJsonFn: async () => {
          throw new Error('ECONNREFUSED');
        },
        pollIntervalMs: 5000,
        maxAttempts: 10,
      }),
    /exited early \(signal SIGABRT\).*Received signal 6/s,
  );

  const errorChild = createMockChild();
  const removedOnError: string[] = [];
  await assert.rejects(
    () =>
      startBrowser('http://127.0.0.1:9222', {
        findChromeBinaryFn: () => '/nonexistent/chrome',
        makeTempProfile: () => '/tmp/fm27-browser-unit-enoent',
        removeTempProfile: (dir: string) => {
          removedOnError.push(dir);
        },
        spawnFn: (() => {
          setTimeout(() => {
            errorChild.emit('error', new Error('spawn /nonexistent/chrome ENOENT'));
          }, 5);
          return errorChild as unknown as ChildProcess;
        }) as unknown as typeof import('node:child_process').spawn,
        fetchJsonFn: async () => {
          throw new Error('ECONNREFUSED');
        },
        pollIntervalMs: 5000,
        maxAttempts: 10,
      }),
    /Failed to launch \/nonexistent\/chrome on http:\/\/127\.0\.0\.1:9222: spawn \/nonexistent\/chrome ENOENT/,
  );
  assert.deepEqual(removedOnError, ['/tmp/fm27-browser-unit-enoent']);
});

test('startBrowser bounds captured stderr to last 4 KiB and includes it on timeout', async () => {
  const child = createMockChild();
  const removedProfiles: string[] = [];
  const headMarker = 'HEAD_EVICTED_MARKER';
  const tailMarker = 'TAIL_DIAGNOSTIC_LINE';

  await assert.rejects(
    () =>
      startBrowser('http://127.0.0.1:9222', {
        findChromeBinaryFn: () => '/usr/bin/google-chrome',
        makeTempProfile: () => '/tmp/fm27-browser-unit-timeout',
        removeTempProfile: (dir: string) => {
          removedProfiles.push(dir);
        },
        spawnFn: (() => {
          child.stderr.write(`${headMarker}\n${'A'.repeat(2048)}\n`);
          child.stderr.write(`${'B'.repeat(4096)}\n${tailMarker}\n`);
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('node:child_process').spawn,
        fetchJsonFn: async () => {
          throw new Error('ECONNREFUSED');
        },
        pollIntervalMs: 5,
        maxAttempts: 3,
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(
        err.message,
        /Could not start \/usr\/bin\/google-chrome on http:\/\/127\.0\.0\.1:9222/,
      );
      assert.match(err.message, new RegExp(tailMarker));
      assert.doesNotMatch(err.message, new RegExp(headMarker));
      const stderrSection = err.message.split('Chrome stderr:\n')[1] ?? '';
      assert.ok(Buffer.byteLength(stderrSection, 'utf8') <= CHROME_STDERR_MAX_BYTES);
      return true;
    },
  );

  assert.equal(child.killCalls, 1);
  assert.equal(child.stderr.destroyed, true);
  assert.deepEqual(removedProfiles, ['/tmp/fm27-browser-unit-timeout']);
});
