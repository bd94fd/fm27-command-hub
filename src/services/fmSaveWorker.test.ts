/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic offline VM unit tests for `public/fm-save-worker.js` (R513).
 * Executes the real worker script inside a Node `vm` context using
 * `pathToFileURL(...).href` as the VM filename while preserving 1:1 line
 * alignment so Node V8 coverage attributes hits directly to
 * `public/fm-save-worker.js`.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { waitForCondition } from '../testUtils/asyncSync.ts';

const WORKER_ABS_PATH = path.resolve(process.cwd(), 'public/fm-save-worker.js');
const WORKER_FILE_URL = pathToFileURL(WORKER_ABS_PATH).href;
const WORKER_RAW_SOURCE = readFileSync(WORKER_ABS_PATH, 'utf8');

interface MockScriptResponse {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
  throwError?: Error;
}

interface MapperCall {
  method: string;
  args: unknown[];
}

interface WorkerHarnessOptions {
  wheelBytes?: Uint8Array<ArrayBuffer>;
  overrideExpectedSha256?: string;
  wheelStatus?: number;
  scriptResponses?: Record<string, MockScriptResponse>;
  disableCrypto?: boolean;
  unlinkThrowsOn?: (filePath: string) => boolean;
  unmountThrows?: boolean;
  origWorkerFsRead?: (...args: unknown[]) => unknown;
  stepOverrides?: Partial<Record<string, (...args: unknown[]) => unknown>>;
  runPythonImpl?: (code: string) => unknown;
  onLoadPyodide?: () => Promise<void>;
  onLoadPackage?: () => Promise<void>;
  setTimeoutImpl?: typeof setTimeout;
}

function makePayload(clubName = 'KVV Zelzate'): Record<string, unknown> {
  return {
    meta: {
      clubName,
      gameDateDmy: '14/03/2027',
    },
    squad: [],
    stepTimingsMs: { openMs: 12 },
  };
}

class MockErrnoError extends Error {
  errno: number;
  constructor(errno: number) {
    super(`FS error ${errno}`);
    this.errno = errno;
  }
}

function createWorkerHarness(options: WorkerHarnessOptions = {}) {
  const wheelBytes = options.wheelBytes ?? new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x51, 0x03]);
  const expectedSha256 =
    options.overrideExpectedSha256 ?? createHash('sha256').update(wheelBytes).digest('hex');

  // Preserve 1:1 line count so V8 coverage lines map directly to public/fm-save-worker.js
  let workerSource = WORKER_RAW_SOURCE.replace(
    /const FMSAVE_WHEEL_SHA256 = '[0-9a-f]{64}';/,
    `const FMSAVE_WHEEL_SHA256 = '${expectedSha256}';`,
  ).replace("await import(PYODIDE_INDEX_URL + 'pyodide.mjs')", 'await __loadPyodideModule()');

  assert.equal(
    workerSource.split('\n').length,
    WORKER_RAW_SOURCE.split('\n').length,
    'VM source replacement must preserve 1:1 line alignment with public/fm-save-worker.js',
  );

  const posted: Array<Record<string, unknown>> = [];
  const writtenFiles = new Map<string, unknown>();
  const unlinkedFiles: string[] = [];
  const mountedCalls: Array<{ mountDir: string; files: unknown[] }> = [];
  const unmountedDirs: string[] = [];
  const mapperCalls: MapperCall[] = [];
  const pythonCalls: string[] = [];

  const record =
    <T>(method: string, fallback: (...args: unknown[]) => T) =>
    (...args: unknown[]): unknown => {
      mapperCalls.push({ method, args });
      const override = options.stepOverrides?.[method];
      if (override) {
        return override(...args);
      }
      return fallback(...args);
    };

  const mockMapper = {
    step_open: record('step_open', () =>
      JSON.stringify({ clubName: 'KVV Zelzate', game: 'FM27', gameDateDmy: '14/03/2027' }),
    ),
    step_players: record('step_players', () => JSON.stringify({ playerCount: 24 })),
    step_snapshot_payload: record('step_snapshot_payload', () => JSON.stringify(makePayload())),
    step_3_1_finances: record('step_3_1_finances', () => undefined),
    step_3_2_staff: record('step_3_2_staff', () => undefined),
    step_3_3_tactics_and_mentoring: record('step_3_3_tactics_and_mentoring', () => undefined),
    step_3_3_injuries: record('step_3_3_injuries', () => undefined),
    step_3_3_facilities: record('step_3_3_facilities', () => undefined),
    step_3_3_competition_rules: record('step_3_3_competition_rules', () => undefined),
    step_3_3_transfer_windows: record('step_3_3_transfer_windows', () => undefined),
    step_3_3_secondary_ops: record('step_3_3_secondary_ops', () => undefined),
    step_4_2_player_match_stats: record('step_4_2_player_match_stats', () => undefined),
    step_4_4_contracts_and_suspensions: record(
      'step_4_4_contracts_and_suspensions',
      () => undefined,
    ),
    step_3_4_market_scan_and_release_gamedb: record(
      'step_3_4_market_scan_and_release_gamedb',
      () => undefined,
    ),
    step_fixtures: record('step_fixtures', () =>
      JSON.stringify({ playedCount: 18, upcomingCount: 12 }),
    ),
    step_league_table: record('step_league_table', () => undefined),
    step_team_match_stats: record('step_team_match_stats', () => undefined),
    step_4_1_season_stats: record('step_4_1_season_stats', () => undefined),
    step_4_3_season_history: record('step_4_3_season_history', () => undefined),
    step_4_5_binary_forensics: record('step_4_5_binary_forensics', () => undefined),
    step_finalize: record('step_finalize', () => JSON.stringify(makePayload())),
    step_close: record('step_close', () => undefined),
  };

  const workerFsStreamOps: { read: (...args: unknown[]) => unknown } = {
    read: options.origWorkerFsRead ?? (() => 42),
  };

  const mockPyodideInstance = {
    FS: {
      ErrnoError: MockErrnoError,
      filesystems: {
        WORKERFS: {
          stream_ops: workerFsStreamOps,
        },
      },
      writeFile: (filePath: string, data: unknown) => {
        writtenFiles.set(filePath, data);
      },
      unlink: (filePath: string) => {
        unlinkedFiles.push(filePath);
        if (options.unlinkThrowsOn?.(filePath)) {
          throw new Error(`unlink failed for ${filePath}`);
        }
        writtenFiles.delete(filePath);
      },
      mkdirTree: () => undefined,
      mount: (_fs: unknown, opts: { files: unknown[] }, mountDir: string) => {
        mountedCalls.push({ mountDir, files: opts.files });
      },
      unmount: (mountDir: string) => {
        unmountedDirs.push(mountDir);
        if (options.unmountThrows) {
          throw new Error(`unmount failed for ${mountDir}`);
        }
      },
    },
    loadPackage: async () => {
      await options.onLoadPackage?.();
    },
    pyimport: (name: string) => {
      if (name === 'micropip') {
        return {
          install: async () => undefined,
          destroy: () => undefined,
        };
      }
      if (name === 'fm_save_mapper') {
        return mockMapper;
      }
      throw new Error(`Unexpected pyimport: ${name}`);
    },
    runPython: (code: string) => {
      pythonCalls.push(code);
      return options.runPythonImpl?.(code);
    },
  };

  const mockSelf: {
    location: { origin: string };
    postMessage: (msg: Record<string, unknown>) => void;
    onmessage?: (event: { data?: Record<string, unknown> }) => Promise<void>;
  } = {
    location: { origin: 'https://fm27.test' },
    postMessage: (msg: Record<string, unknown>) => {
      posted.push(msg);
    },
  };

  const mockFetch = async (input: string | URL) => {
    const url = String(input);
    if (url.includes('files.pythonhosted.org')) {
      return new Response(wheelBytes, { status: options.wheelStatus ?? 200 });
    }
    if (options.scriptResponses) {
      for (const [scriptName, config] of Object.entries(options.scriptResponses)) {
        if (url.includes(scriptName)) {
          if (config.throwError) {
            throw config.throwError;
          }
          return new Response(config.body ?? '# mock python script', {
            status: config.status ?? 200,
            headers: config.headers,
          });
        }
      }
    }
    return new Response('# mock python script', {
      status: 200,
      headers: { 'Content-Type': 'text/x-python; charset=utf-8' },
    });
  };

  const context = vm.createContext({
    self: mockSelf,
    fetch: mockFetch,
    crypto: options.disableCrypto ? undefined : globalThis.crypto,
    URL,
    Uint8Array,
    ArrayBuffer,
    setTimeout: options.setTimeoutImpl ?? setTimeout,
    Date,
    JSON,
    Error,
    Number,
    Boolean,
    String,
    Math,
    __loadPyodideModule: async () => ({
      loadPyodide: async () => {
        await options.onLoadPyodide?.();
        return mockPyodideInstance;
      },
    }),
  });

  vm.runInContext(workerSource, context, { filename: WORKER_FILE_URL });
  assert.equal(typeof mockSelf.onmessage, 'function');

  return {
    send: (data?: Record<string, unknown>) => mockSelf.onmessage!({ data }),
    posted,
    writtenFiles,
    unlinkedFiles,
    mountedCalls,
    unmountedDirs,
    mapperCalls,
    pythonCalls,
    workerFsStreamOps,
  };
}

test('R513: Full Sync (fastSync: false) runs Stage 3 and Stage 4 steps in exact order with false flags, contrasted with Fast Sync (fastSync: true)', async () => {
  const fullHarness = createWorkerHarness();
  await fullHarness.send({
    type: 'parse_fm',
    requestId: 101,
    file: new File([new Uint8Array(64)], 'full_career.fm'),
    clubHint: 'KVV Zelzate',
    scope: 'managed_club_only',
    fastSync: false,
    includeDeepForensics: false,
    origin: 'https://fm27.test',
  });

  const fullResult = fullHarness.posted.find((m) => m.type === 'result');
  assert.ok(fullResult, 'Expected result message on Full Sync');
  const fullData = fullResult.data as {
    meta: Record<string, unknown>;
    stepTimingsMs: Record<string, unknown>;
  };
  assert.equal(fullData.meta.fileName, 'full_career.fm');
  assert.equal(fullData.meta.fastSync, false);
  assert.equal(fullData.meta.mountMode, 'WORKERFS');
  assert.equal(fullData.meta.importScope, 'managed_club_only');
  assert.equal(typeof fullData.stepTimingsMs.totalDecodeMs, 'number');

  assert.deepEqual(
    fullHarness.mapperCalls.map((c) => [c.method, c.args]),
    [
      [
        'step_open',
        ['/mnt_save/full_career.fm', 'KVV Zelzate', 'managed_club_only', false, null, null],
      ],
      ['step_players', []],
      ['step_snapshot_payload', ['stage_1_squad']],
      ['step_3_1_finances', []],
      ['step_3_2_staff', []],
      ['step_3_3_tactics_and_mentoring', []],
      ['step_3_3_injuries', [false]],
      ['step_3_3_facilities', [false]],
      ['step_3_3_competition_rules', [false]],
      ['step_3_3_transfer_windows', [false]],
      ['step_3_3_secondary_ops', [false]],
      ['step_4_2_player_match_stats', [false]],
      ['step_4_4_contracts_and_suspensions', [false]],
      ['step_3_4_market_scan_and_release_gamedb', [false]],
      ['step_fixtures', [true]],
      ['step_league_table', []],
      ['step_snapshot_payload', ['stage_4_fixtures_league']],
      ['step_team_match_stats', [false]],
      ['step_4_1_season_stats', [false]],
      ['step_4_3_season_history', [false]],
      ['step_4_5_binary_forensics', [false]],
      ['step_finalize', []],
    ],
  );
  assert.deepEqual(fullHarness.pythonCalls, ['import gc; gc.collect()', 'import gc; gc.collect()']);
  assert.ok(fullHarness.unmountedDirs.includes('/mnt_save'));

  // Contrast with Fast Sync (fastSync: true) via the 'parse' alias
  const fastHarness = createWorkerHarness();
  await fastHarness.send({
    type: 'parse',
    requestId: 102,
    file: new File([new Uint8Array(64)], 'fast_career.fm'),
    fastSync: true,
    origin: 'https://fm27.test',
  });

  const fastResult = fastHarness.posted.find((m) => m.type === 'result');
  assert.ok(fastResult, 'Expected result message on Fast Sync');
  assert.equal((fastResult.data as { meta: Record<string, unknown> }).meta.fastSync, true);
  assert.deepEqual(
    fastHarness.mapperCalls.map((c) => [c.method, c.args]),
    [
      ['step_open', ['/mnt_save/fast_career.fm', '', 'managed_club_only', true, null, null]],
      ['step_players', []],
      ['step_snapshot_payload', ['stage_1_squad']],
      ['step_3_1_finances', []],
      ['step_3_2_staff', []],
      ['step_3_3_tactics_and_mentoring', []],
      ['step_3_4_market_scan_and_release_gamedb', [true]],
      ['step_fixtures', [true]],
      ['step_league_table', []],
      ['step_snapshot_payload', ['stage_4_fixtures_league']],
      ['step_4_5_binary_forensics', [false]],
      ['step_finalize', []],
    ],
  );
});

test('R513: includeDeepForensics forwards true vs false to step_4_5_binary_forensics and stage metadata', async () => {
  for (const includeDeepForensics of [true, false]) {
    const harness = createWorkerHarness();
    await harness.send({
      type: 'parse_fm',
      requestId: includeDeepForensics ? 201 : 202,
      file: new File([new Uint8Array(32)], 'forensics.fm'),
      fastSync: true,
      includeDeepForensics,
      origin: 'https://fm27.test',
    });

    const forensicsCall = harness.mapperCalls.find((c) => c.method === 'step_4_5_binary_forensics');
    assert.ok(forensicsCall, 'Expected step_4_5_binary_forensics to be called');
    assert.deepEqual(forensicsCall.args, [includeDeepForensics]);

    const forensicsStage = harness.posted.find(
      (m) => m.type === 'stage' && m.stageCode === 'binary_forensics',
    );
    assert.ok(forensicsStage, 'Expected binary_forensics stage message');
    assert.match(
      String(forensicsStage.technicalDetail),
      new RegExp(`deep=${String(includeDeepForensics)}`),
    );
  }
});

test('R513: BUFFER_TMP mode handles <= 64 MB buffers, cleans up temp file on success & failure, and rejects > 64 MB with memfs_limit', async () => {
  // 1) Small ArrayBuffer (<= 64 MB) succeeds, sets mountMode: BUFFER_TMP, and unlinks temp file
  const okHarness = createWorkerHarness();
  const smallBuffer = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
  await okHarness.send({
    type: 'parse_fm',
    requestId: 301,
    buffer: smallBuffer,
    fileName: 'buffer_ok.fm',
    fastSync: true,
    origin: 'https://fm27.test',
  });

  const expectedTempPath = '/tmp/fm_save_301.fm';
  const openCall = okHarness.mapperCalls.find((c) => c.method === 'step_open');
  assert.equal(openCall?.args[0], expectedTempPath);
  const okResult = okHarness.posted.find((m) => m.type === 'result');
  assert.ok(okResult, 'Expected result on <= 64 MB buffer');
  assert.equal((okResult.data as { meta: Record<string, unknown> }).meta.mountMode, 'BUFFER_TMP');
  assert.ok(okHarness.unlinkedFiles.includes(expectedTempPath));
  assert.equal(okHarness.writtenFiles.has(expectedTempPath), false);

  // 2) Failure during BUFFER_TMP parse still cleans up temp file (and tolerates unlink error)
  const failHarness = createWorkerHarness({
    unlinkThrowsOn: (filePath) => filePath === '/tmp/fm_save_302.fm',
    stepOverrides: {
      step_players: () => {
        throw new Error('CorruptSaveError: truncated block');
      },
    },
  });
  await failHarness.send({
    type: 'parse_fm',
    requestId: 302,
    buffer: new Uint8Array(16).buffer,
    fileName: 'buffer_fail.fm',
    fastSync: true,
    origin: 'https://fm27.test',
  });
  assert.ok(failHarness.unlinkedFiles.includes('/tmp/fm_save_302.fm'));
  assert.ok(failHarness.mapperCalls.some((c) => c.method === 'step_close'));
  const failErr = failHarness.posted.find((m) => m.type === 'error');
  assert.equal(failErr?.errorCode, 'corrupt_save');

  // 3) Buffer > 64 MB rejects immediately with memfs_limit without writing or calling step_open
  const overLimitHarness = createWorkerHarness();
  const oversizedMockBuffer = { byteLength: 64 * 1024 * 1024 + 1 };
  await overLimitHarness.send({
    type: 'parse_fm',
    requestId: 303,
    buffer: oversizedMockBuffer,
    fileName: 'huge.fm',
    fastSync: true,
    origin: 'https://fm27.test',
  });

  const limitStage = overLimitHarness.posted.find(
    (m) => m.type === 'stage' && m.stageCode === 'memfs_limit',
  );
  assert.ok(limitStage, 'Expected memfs_limit stage message');
  const limitErr = overLimitHarness.posted.find((m) => m.type === 'error');
  assert.ok(limitErr, 'Expected memfs_limit error message');
  assert.equal(limitErr.errorCode, 'memfs_limit');
  assert.equal(
    overLimitHarness.mapperCalls.some((c) => c.method === 'step_open'),
    false,
  );
  assert.equal(overLimitHarness.writtenFiles.has('/tmp/fm_save_303.fm'), false);
});

test('R513: WORKERFS.stream_ops.read passes through values and FS.ErrnoError, and wraps non-ErrnoError as ErrnoError(29)', async () => {
  let behavior: 'ok' | 'errno' | 'generic' = 'ok';
  const existingErrno = new MockErrnoError(5);

  const harness = createWorkerHarness({
    origWorkerFsRead: (...args: unknown[]) => {
      if (behavior === 'errno') throw existingErrno;
      if (behavior === 'generic') throw new Error('underlying file modified while reading');
      return args.length + 10;
    },
  });

  await harness.send({ type: 'warmup', requestId: 401, origin: 'https://fm27.test' });
  assert.ok(harness.posted.some((m) => m.type === 'ready'));

  // Pass-through return value
  assert.equal(harness.workerFsStreamOps.read('stream', 'buf', 0, 16, 0), 15);

  // Pass-through existing FS.ErrnoError unchanged
  behavior = 'errno';
  assert.throws(
    () => harness.workerFsStreamOps.read('stream'),
    (err: unknown) => err === existingErrno,
  );

  // Wrap non-ErrnoError as ErrnoError(29)
  behavior = 'generic';
  assert.throws(
    () => harness.workerFsStreamOps.read('stream'),
    (err: unknown) => err instanceof MockErrnoError && err.errno === 29,
  );
});

test('R513: emitCheckpoint swallows errors from step_snapshot_payload, JSON.parse, and runPython without aborting decode', async () => {
  const cases: Array<{ name: string; options: WorkerHarnessOptions }> = [
    {
      name: 'step_snapshot_payload throws',
      options: {
        stepOverrides: {
          step_snapshot_payload: () => {
            throw new Error('snapshot memory spike');
          },
        },
      },
    },
    {
      name: 'JSON.parse fails on invalid snapshot JSON',
      options: {
        stepOverrides: {
          step_snapshot_payload: () => '{invalid-json',
        },
      },
    },
    {
      name: 'runPython gc.collect throws',
      options: {
        runPythonImpl: () => {
          throw new Error('gc failed');
        },
      },
    },
  ];

  for (const [idx, testCase] of cases.entries()) {
    const harness = createWorkerHarness(testCase.options);
    await harness.send({
      type: 'parse_fm',
      requestId: 500 + idx,
      file: new File([new Uint8Array(16)], 'checkpoint.fm'),
      fastSync: true,
      origin: 'https://fm27.test',
    });

    const result = harness.posted.find((m) => m.type === 'result');
    assert.ok(result, `Expected decode result despite checkpoint failure (${testCase.name})`);
    assert.equal(
      harness.posted.some((m) => m.type === 'error'),
      false,
      `Must not emit error when ${testCase.name}`,
    );
  }
});

test('R513: classifies all 6 parse error codes plus unknown_error and always runs step_close() and safeUnmount()', async () => {
  // 1) worker_init_failed during parse_fm (non-integrity: wheel HTTP 503)
  const initHttpHarness = createWorkerHarness({ wheelStatus: 503 });
  await initHttpHarness.send({
    type: 'parse_fm',
    requestId: 601,
    file: new File([new Uint8Array(16)], 'init_fail.fm'),
    fastSync: true,
    origin: 'https://fm27.test',
  });
  const initHttpErr = initHttpHarness.posted.find((m) => m.type === 'error');
  assert.equal(initHttpErr?.errorCode, 'worker_init_failed');
  assert.match(String(initHttpErr?.message), /Check your connection/);

  // 2) worker_init_failed during parse_fm (integrity check failure)
  const initIntegrityHarness = createWorkerHarness({
    overrideExpectedSha256: '0'.repeat(64),
  });
  await initIntegrityHarness.send({
    type: 'parse_fm',
    requestId: 602,
    file: new File([new Uint8Array(16)], 'integrity_fail.fm'),
    fastSync: true,
    origin: 'https://fm27.test',
  });
  const initIntegrityErr = initIntegrityHarness.posted.find((m) => m.type === 'error');
  assert.equal(initIntegrityErr?.errorCode, 'worker_init_failed');
  assert.match(String(initIntegrityErr?.message), /package integrity/i);

  // 3) Remaining 5 classifications + unknown_error thrown during parse stages
  const parseErrorCases: Array<{
    errorMessage: string;
    expectedCode: string;
    expectedMessagePattern: RegExp;
    stepCloseThrows?: boolean;
    unmountThrows?: boolean;
  }> = [
    {
      errorMessage: 'BUFFER_TMP allocation exceeded MEMFS quota',
      expectedCode: 'memfs_limit',
      expectedMessagePattern: /too large to read from a temporary buffer/i,
    },
    {
      errorMessage: 'NotAFmSaveError: invalid magic header',
      expectedCode: 'not_fm_save',
      expectedMessagePattern: /not a valid Football Manager/i,
    },
    {
      errorMessage: 'UnsupportedGameError: FM24 detected',
      expectedCode: 'unsupported_game',
      expectedMessagePattern:
        /unsupported Football Manager version\. Only FM27 saves are supported\./i,
    },
    {
      errorMessage: 'CorruptSaveError: unexpected EOF in zstd stream',
      expectedCode: 'corrupt_save',
      expectedMessagePattern: /incomplete or still being written/i,
      stepCloseThrows: true,
      unmountThrows: true,
    },
    {
      errorMessage: 'MemoryError: abort(OOM) allocating 512MB',
      expectedCode: 'out_of_memory',
      expectedMessagePattern: /ran out of memory/i,
    },
    {
      errorMessage: 'Something completely unexpected happened',
      expectedCode: 'unknown_error',
      expectedMessagePattern: /could not finish/i,
    },
  ];

  for (const [idx, c] of parseErrorCases.entries()) {
    const harness = createWorkerHarness({
      unmountThrows: c.unmountThrows,
      stepOverrides: {
        step_players: () => {
          throw new Error(c.errorMessage);
        },
        ...(c.stepCloseThrows
          ? {
              step_close: () => {
                throw new Error('step_close cleanup error');
              },
            }
          : {}),
      },
    });

    await harness.send({
      type: 'parse_fm',
      requestId: 610 + idx,
      file: new File([new Uint8Array(32)], `err_${idx}.fm`),
      fastSync: true,
      origin: 'https://fm27.test',
    });

    const errMsg = harness.posted.find((m) => m.type === 'error');
    assert.ok(errMsg, `Expected error message for ${c.expectedCode}`);
    assert.equal(errMsg.errorCode, c.expectedCode);
    assert.match(String(errMsg.message), c.expectedMessagePattern);
    if (c.expectedCode === 'unsupported_game') {
      assert.doesNotMatch(String(errMsg.message), /\bFM26\b/i);
    }
    assert.match(String(errMsg.technicalDetail), /Reading squad failed:/);
    assert.ok(
      harness.mapperCalls.some((call) => call.method === 'step_close'),
      `Expected mapperModule.step_close() on ${c.expectedCode}`,
    );
    assert.ok(
      harness.unmountedDirs.includes('/mnt_save'),
      `Expected safeUnmount() on ${c.expectedCode}`,
    );
  }
});

test('R513: boot edge cases (missing crypto.subtle, HTTP 500 adapter/mapper, wheel unlink error, warm boot reuse, unknown message)', async () => {
  // Missing crypto.subtle -> worker_init_failed
  const noCryptoHarness = createWorkerHarness({ disableCrypto: true });
  await noCryptoHarness.send({ type: 'warmup', requestId: 701, origin: 'https://fm27.test' });
  const noCryptoErr = noCryptoHarness.posted.find((m) => m.type === 'error');
  assert.equal(noCryptoErr?.errorCode, 'worker_init_failed');
  assert.match(String(noCryptoErr?.technicalDetail), /Web Crypto SHA-256 verification/);

  // Adapter HTTP 500 -> worker_init_failed
  const badAdapterHarness = createWorkerHarness({
    scriptResponses: { 'fm_fmsave_adapter.py': { status: 500, body: 'Server Error' } },
  });
  await badAdapterHarness.send({ type: 'warmup', requestId: 702, origin: 'https://fm27.test' });
  const badAdapterErr = badAdapterHarness.posted.find((m) => m.type === 'error');
  assert.equal(badAdapterErr?.errorCode, 'worker_init_failed');
  assert.match(String(badAdapterErr?.technicalDetail), /adapter script \(HTTP 500\)/);

  // Mapper HTTP 502 -> worker_init_failed
  const badMapperHarness = createWorkerHarness({
    scriptResponses: { 'fm-save-mapper.py': { status: 502, body: 'Bad Gateway' } },
  });
  await badMapperHarness.send({ type: 'warmup', requestId: 703, origin: 'https://fm27.test' });
  const badMapperErr = badMapperHarness.posted.find((m) => m.type === 'error');
  assert.equal(badMapperErr?.errorCode, 'worker_init_failed');
  assert.match(String(badMapperErr?.technicalDetail), /save reader script \(HTTP 502\)/);

  // Wheel unlink error swallowed + warm boot reuses cached pyodide + unknown message is no-op
  const warmHarness = createWorkerHarness({
    unlinkThrowsOn: (filePath) => filePath.endsWith('.whl'),
  });
  await warmHarness.send({ type: 'warmup', requestId: 704 });
  assert.ok(warmHarness.posted.some((m) => m.type === 'ready' && m.requestId === 704));
  await warmHarness.send({ type: 'warmup', requestId: 705 });
  assert.ok(warmHarness.posted.some((m) => m.type === 'ready' && m.requestId === 705));

  const countBeforeNoop = warmHarness.posted.length;
  await warmHarness.send(undefined);
  await warmHarness.send({ type: 'unknown_action', requestId: 706 });
  assert.equal(warmHarness.posted.length, countBeforeNoop);
});

test('R572: overlapping warmup and parse_fm replays latest boot stage and broadcasts install to every active requestId with single-flight boot', async () => {
  let loadPyodideCalls = 0;
  let releasePyodide!: () => void;
  const pyodideGate = new Promise<void>((resolve) => {
    releasePyodide = resolve;
  });
  let releasePackage!: () => void;
  const packageGate = new Promise<void>((resolve) => {
    releasePackage = resolve;
  });

  const harness = createWorkerHarness({
    onLoadPyodide: async () => {
      loadPyodideCalls += 1;
      await pyodideGate;
    },
    onLoadPackage: async () => {
      await packageGate;
    },
  });

  // 1. Warmup starts boot (requestId 801) and pauses inside loadPyodide.
  const warmupPromise = harness.send({
    type: 'warmup',
    requestId: 801,
    origin: 'https://fm27.test',
  });
  await Promise.resolve();
  assert.ok(
    harness.posted.some((m) => m.type === 'stage' && m.stage === 'boot' && m.requestId === 801),
    'warmup should receive initial boot stage',
  );

  // 2. parse_fm arrives (requestId 802) during boot -> must immediately receive replayed boot stage.
  const parsePromise = harness.send({
    type: 'parse_fm',
    requestId: 802,
    file: new File([new Uint8Array(32)], 'overlap.fm'),
    fastSync: true,
    origin: 'https://fm27.test',
  });
  await Promise.resolve();
  assert.ok(
    harness.posted.some((m) => m.type === 'stage' && m.stage === 'boot' && m.requestId === 802),
    'parse_fm arriving during boot must immediately receive replayed boot stage with its own requestId',
  );

  // 3. Release loadPyodide -> install stage must broadcast to BOTH 801 and 802, and a third caller (803)
  //    arriving during install must immediately receive replayed install stage.
  releasePyodide();
  await waitForCondition(
    () =>
      harness.posted.some(
        (m) => m.type === 'stage' && m.stage === 'install' && m.requestId === 801,
      ) &&
      harness.posted.some(
        (m) => m.type === 'stage' && m.stage === 'install' && m.requestId === 802,
      ),
    { message: 'Expected broadcast install stage for requestIds 801 and 802' },
  );
  assert.ok(
    harness.posted.some((m) => m.type === 'stage' && m.stage === 'install' && m.requestId === 801),
    'warmup must receive broadcast install stage',
  );
  assert.ok(
    harness.posted.some((m) => m.type === 'stage' && m.stage === 'install' && m.requestId === 802),
    'parse_fm must receive broadcast install stage with its own requestId',
  );

  const lateWarmupPromise = harness.send({
    type: 'warmup',
    requestId: 803,
    origin: 'https://fm27.test',
  });
  await Promise.resolve();
  assert.ok(
    harness.posted.some((m) => m.type === 'stage' && m.stage === 'install' && m.requestId === 803),
    'caller attaching during install must immediately receive replayed install stage',
  );

  // 4. Finish boot -> all callers settle and loadPyodide ran only once.
  releasePackage();
  await Promise.all([warmupPromise, parsePromise, lateWarmupPromise]);
  assert.equal(loadPyodideCalls, 1, 'single-flight bootPromise must load Pyodide only once');
  assert.ok(harness.posted.some((m) => m.type === 'ready' && m.requestId === 801));
  assert.ok(harness.posted.some((m) => m.type === 'result' && m.requestId === 802));
  assert.ok(harness.posted.some((m) => m.type === 'ready' && m.requestId === 803));
});

test('R572: overlapping boot failure cleans up activeBootReplies and latestBootStage so subsequent retry succeeds', async () => {
  let attempt = 0;
  let releaseFail!: () => void;
  const failGate = new Promise<void>((resolve) => {
    releaseFail = resolve;
  });

  const harness = createWorkerHarness({
    onLoadPyodide: async () => {
      attempt += 1;
      if (attempt === 1) {
        await failGate;
        throw new Error('Offline CDN failure');
      }
    },
  });

  const firstWarmup = harness.send({
    type: 'warmup',
    requestId: 901,
    origin: 'https://fm27.test',
  });
  await Promise.resolve();
  const secondWarmup = harness.send({
    type: 'warmup',
    requestId: 902,
    origin: 'https://fm27.test',
  });
  await Promise.resolve();

  releaseFail();
  await Promise.all([firstWarmup, secondWarmup]);
  assert.ok(
    harness.posted.some(
      (m) => m.type === 'error' && m.errorCode === 'worker_init_failed' && m.requestId === 901,
    ),
  );
  assert.ok(
    harness.posted.some(
      (m) => m.type === 'error' && m.errorCode === 'worker_init_failed' && m.requestId === 902,
    ),
  );

  // Retry succeeds cleanly and does not leak messages to earlier settled requestIds.
  const countBeforeRetry = harness.posted.length;
  await harness.send({ type: 'warmup', requestId: 903, origin: 'https://fm27.test' });
  const retryMessages = harness.posted.slice(countBeforeRetry);
  assert.ok(retryMessages.some((m) => m.type === 'ready' && m.requestId === 903));
  assert.equal(
    retryMessages.some((m) => m.requestId === 901 || m.requestId === 902),
    false,
    'settled callers must be removed from activeBootReplies after boot failure',
  );
});

test('R774: overlapping parse_fm across yieldTick rejects with parse_busy without touching MOUNT_DIR or mapperModule', async () => {
  let pauseNextYield = false;
  let releaseYield!: () => void;
  let notifyPaused!: () => void;
  const pausedGate = new Promise<void>((resolve) => {
    notifyPaused = resolve;
  });

  const customSetTimeout = ((
    fn: (...args: unknown[]) => void,
    _ms?: number,
    ...args: unknown[]
  ) => {
    if (pauseNextYield) {
      pauseNextYield = false;
      releaseYield = () => {
        setTimeout(() => fn(...args), 0);
      };
      notifyPaused();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }
    return setTimeout(() => fn(...args), 0);
  }) as typeof setTimeout;

  const harness = createWorkerHarness({ setTimeoutImpl: customSetTimeout });

  // Warm up first so both parse_fm calls enter the warm parse path.
  await harness.send({ type: 'warmup', requestId: 1000, origin: 'https://fm27.test' });
  assert.ok(harness.posted.some((m) => m.type === 'ready' && m.requestId === 1000));

  pauseNextYield = true;
  const firstParse = harness.send({
    type: 'parse_fm',
    requestId: 1001,
    file: new File([new Uint8Array(64)], 'first.fm'),
    fastSync: true,
    origin: 'https://fm27.test',
  });

  // Wait until firstParse is suspended at yieldTick() after mounting MOUNT_DIR.
  await pausedGate;
  const mountedBeforeOverlap = harness.mountedCalls.length;
  const unmountedBeforeOverlap = harness.unmountedDirs.length;
  const mapperCallsBeforeOverlap = harness.mapperCalls.length;
  assert.ok(mountedBeforeOverlap >= 1, 'first parse should have mounted WORKERFS');

  // Dispatch overlapping parse_fm -> must fail fast with parse_busy without touching FS or mapper.
  await harness.send({
    type: 'parse_fm',
    requestId: 1002,
    file: new File([new Uint8Array(64)], 'second.fm'),
    fastSync: true,
    origin: 'https://fm27.test',
  });

  const busyMsg = harness.posted.find(
    (m) => m.type === 'error' && m.errorCode === 'parse_busy' && m.requestId === 1002,
  );
  assert.ok(busyMsg, 'overlapping parse_fm must reply immediately with errorCode: parse_busy');
  assert.equal(
    harness.mountedCalls.length,
    mountedBeforeOverlap,
    'parse_busy rejection must not mount MOUNT_DIR',
  );
  assert.equal(
    harness.unmountedDirs.length,
    unmountedBeforeOverlap,
    'parse_busy rejection must not unmount MOUNT_DIR',
  );
  assert.equal(
    harness.mapperCalls.length,
    mapperCallsBeforeOverlap,
    'parse_busy rejection must not invoke mapperModule',
  );

  // Release first parse -> completes cleanly and releases the lock after unmount.
  releaseYield();
  await firstParse;

  const firstResult = harness.posted.find((m) => m.type === 'result' && m.requestId === 1001);
  assert.ok(firstResult, 'first parse must complete cleanly without corruption');
  assert.equal(
    harness.unmountedDirs.length,
    unmountedBeforeOverlap + 1,
    'owning parse must unmount MOUNT_DIR in finally',
  );
});

test('R774: releases active-parse lock after failure following stage_1_squad checkpoint so retry succeeds cleanly', async () => {
  let financesCalls = 0;
  const harness = createWorkerHarness({
    stepOverrides: {
      step_3_1_finances: () => {
        financesCalls += 1;
        if (financesCalls === 1) {
          throw new Error('Synthetic failure after stage_1_squad checkpoint');
        }
      },
    },
  });

  // First parse emits stage_1_squad checkpoint, then fails in step_3_1_finances.
  await harness.send({
    type: 'parse_fm',
    requestId: 1011,
    file: new File([new Uint8Array(64)], 'retry-first.fm'),
    fastSync: false,
    origin: 'https://fm27.test',
  });

  assert.ok(
    harness.posted.some(
      (m) => m.type === 'checkpoint' && m.stage === 'stage_1_squad' && m.requestId === 1011,
    ),
    'first parse should emit stage_1_squad checkpoint before failing',
  );
  assert.ok(
    harness.posted.some(
      (m) => m.type === 'error' && m.errorCode === 'unknown_error' && m.requestId === 1011,
    ),
    'first parse should report error after step_3_1_finances throws',
  );
  assert.ok(
    harness.mapperCalls.some((c) => c.method === 'step_close'),
    'failed parse should close mapperModule in catch',
  );

  // Subsequent retry parse must acquire the released lock and succeed cleanly.
  const countBeforeRetry = harness.posted.length;
  await harness.send({
    type: 'parse_fm',
    requestId: 1012,
    file: new File([new Uint8Array(64)], 'retry-second.fm'),
    fastSync: false,
    origin: 'https://fm27.test',
  });

  const retryMessages = harness.posted.slice(countBeforeRetry);
  assert.equal(
    retryMessages.some((m) => m.errorCode === 'parse_busy'),
    false,
    'retry after post-checkpoint failure must not see parse_busy',
  );
  assert.ok(
    retryMessages.some((m) => m.type === 'result' && m.requestId === 1012),
    'retry parse must complete with a valid result',
  );
});
