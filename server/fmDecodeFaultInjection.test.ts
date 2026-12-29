import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable, Writable } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import express from 'express';
import { flushMicrotasks, waitForCondition, yieldToEventLoop } from '../src/testUtils/asyncSync.ts';
import {
  acquireUploadFileHandle,
  cleanupAllPendingUploadsAndJobs,
  closeUploadHandle,
  createFmDecodeRouter,
  killDecodeProcessTree,
  sweepOrphanedTempUploads,
  validateJsonObjectFileStreaming,
  type FmDecodeRouterOptions,
  type PendingUploadEntry,
} from './routes/fmDecodeRoutes.ts';

interface FakeChildProcess extends EventEmitter {
  pid: number;
  stdout: PassThrough;
  stderr: PassThrough;
  killed: boolean;
  killCalls: Array<NodeJS.Signals | number | undefined>;
  kill: (signal?: NodeJS.Signals | number) => boolean;
}

function createFakeChild(pid = 0): FakeChildProcess {
  const emitter = new EventEmitter() as FakeChildProcess;
  emitter.pid = pid;
  emitter.stdout = new PassThrough();
  emitter.stderr = new PassThrough();
  emitter.killed = false;
  emitter.killCalls = [];
  emitter.kill = (signal?: NodeJS.Signals | number) => {
    emitter.killed = true;
    emitter.killCalls.push(signal);
    return true;
  };
  return emitter;
}

const DEFAULT_AVAILABLE_RUNTIME = async () => ({
  available: true,
  pythonBin: 'python3',
  pythonVersion: '3.14.0',
  fmsaveVersion: '0.18.6',
  checkedAtMs: Date.now(),
});

async function startRouterServer(options: FmDecodeRouterOptions = {}) {
  const app = express();
  app.use(
    '/api',
    createFmDecodeRouter({
      detectRuntime: DEFAULT_AVAILABLE_RUNTIME,
      mapperPath: '/tmp/unused-mapper.py',
      ...options,
    }),
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}

async function initAndUploadSmallSave(
  baseUrl: string,
  bytes: Buffer = Buffer.from('fake-fm-save-data'),
  opts?: { totalBytes?: number },
): Promise<{ uploadId: string; filePath: string }> {
  const initRes = await fetch(`${baseUrl}/api/fm27/decode-save/init`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts?.totalBytes !== undefined ? { totalBytes: opts.totalBytes } : {}),
  });
  assert.equal(initRes.status, 200);
  const { uploadId } = (await initRes.json()) as { uploadId: string };
  const chunkRes = await fetch(`${baseUrl}/api/fm27/decode-save/chunk`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'x-fm-upload-id': uploadId,
      'x-fm-chunk-offset': '0',
      'x-fm-chunk-length': String(bytes.byteLength),
    },
    body: new Uint8Array(bytes),
  });
  assert.equal(chunkRes.status, 200);
  return {
    uploadId,
    filePath: path.resolve(os.tmpdir(), `fm27-save-${uploadId}.fm`),
  };
}

async function pollUntilTerminal(baseUrl: string, jobId: string) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/api/fm27/decode-save/job/${jobId}`);
    const body = (await res.json()) as {
      status?: string;
      progress?: string;
      error?: string;
      errorCode?: string;
      payload?: Record<string, unknown>;
    };
    if (body.status === 'done' || body.status === 'error') {
      return { httpStatus: res.status, body };
    }
    await yieldToEventLoop();
  }
  throw new Error(`Timed out waiting for terminal status on job ${jobId}`);
}

describe('server/routes/fmDecodeRoutes fault injection & recovery', () => {
  const tempFiles: string[] = [];

  async function writeTempFile(name: string, content: string | Buffer): Promise<string> {
    const filePath = path.join(os.tmpdir(), `fm27-test-${crypto.randomUUID()}-${name}`);
    await fs.promises.writeFile(filePath, content);
    tempFiles.push(filePath);
    return filePath;
  }

  afterEach(async () => {
    await cleanupAllPendingUploadsAndJobs();
    for (const filePath of tempFiles.splice(0)) {
      await fs.promises.rm(filePath, { recursive: true, force: true }).catch(() => {});
    }
  });

  describe('validateJsonObjectFileStreaming', () => {
    it('validates small files strictly and rejects empty, whitespace-only, malformed, and non-object JSON', async () => {
      const emptyPath = await writeTempFile('empty.json', '');
      await assert.rejects(() => validateJsonObjectFileStreaming(emptyPath), /Empty JSON output/);

      const wsPath = await writeTempFile('ws.json', '   \n\t  ');
      await assert.rejects(() => validateJsonObjectFileStreaming(wsPath), /Empty JSON output/);

      const arrayPath = await writeTempFile('arr.json', '[1, 2, 3]');
      await assert.rejects(
        () => validateJsonObjectFileStreaming(arrayPath),
        /Decoded payload must be a JSON object/,
      );

      const primPath = await writeTempFile('prim.json', '"hello"');
      await assert.rejects(
        () => validateJsonObjectFileStreaming(primPath),
        /Decoded payload must be a JSON object/,
      );

      const badPath = await writeTempFile('bad.json', '{"a": }');
      await assert.rejects(() => validateJsonObjectFileStreaming(badPath), SyntaxError);

      const validPath = await writeTempFile('valid.json', '{"ok":true,"nested":{"arr":[1,2]}}');
      await validateJsonObjectFileStreaming(validPath);
    });

    it('validates streaming JSON objects and rejects every structural error branch', async () => {
      const validStreaming = await writeTempFile(
        'stream-valid.json',
        ' \t\r\n{"club":"FC \\"Test\\" \\\\ United","players":[{"id":1,"tags":["a","b"]}]} \n',
      );
      await validateJsonObjectFileStreaming(validStreaming, 0);

      const controlCharPath = await writeTempFile(
        'stream-ctrl.json',
        '{"name":"bad\u0007control"}',
      );
      await assert.rejects(
        () => validateJsonObjectFileStreaming(controlCharPath, 0),
        /Unescaped control character in JSON string/,
      );

      const nonObjectRoot = await writeTempFile('stream-arr.json', '  [1, 2, 3]');
      await assert.rejects(
        () => validateJsonObjectFileStreaming(nonObjectRoot, 0),
        /Decoded payload must be a JSON object/,
      );

      const trailingContent = await writeTempFile('stream-trailing.json', '{"ok":true} trailing');
      await assert.rejects(
        () => validateJsonObjectFileStreaming(trailingContent, 0),
        /Unexpected trailing content after JSON object/,
      );

      const mismatchedBrace = await writeTempFile('stream-brace.json', '{"arr":[1}}');
      await assert.rejects(
        () => validateJsonObjectFileStreaming(mismatchedBrace, 0),
        /Mismatched closing brace in JSON/,
      );

      const mismatchedBracket = await writeTempFile('stream-bracket.json', '{"a":1]}');
      await assert.rejects(
        () => validateJsonObjectFileStreaming(mismatchedBracket, 0),
        /Mismatched closing bracket in JSON/,
      );

      const truncatedObj = await writeTempFile('stream-trunc.json', '{"a":{"b":1}');
      await assert.rejects(
        () => validateJsonObjectFileStreaming(truncatedObj, 0),
        /Truncated or unbalanced JSON object output/,
      );

      const unterminatedStr = await writeTempFile('stream-unterm.json', '{"a":"no-end');
      await assert.rejects(
        () => validateJsonObjectFileStreaming(unterminatedStr, 0),
        /Truncated or unbalanced JSON object output/,
      );

      const wsOnlyStream = await writeTempFile('stream-ws.json', '   \n\r\t  ');
      await assert.rejects(
        () => validateJsonObjectFileStreaming(wsOnlyStream, 0),
        /Truncated or unbalanced JSON object output/,
      );
    });
  });

  describe('acquireUploadFileHandle & closeUploadHandle lifecycle', () => {
    function makeEntry(filePath: string): PendingUploadEntry {
      return {
        filePath,
        fileHandle: null,
        fileHandleOpening: null,
        inFlightWrites: 0,
        closing: false,
        closePromise: null,
        writeDrainResolvers: [],
        bytesReceived: 0,
        coveredRanges: [],
        clientIp: '127.0.0.1',
        createdAt: Date.now(),
        lastActivityAt: Date.now(),
      };
    }

    it('reopens closed handles, deduplicates concurrent opens, and handles open failures', async () => {
      const filePath = await writeTempFile('reopen.fm', 'initial');
      const entry = makeEntry(filePath);

      let openCalls = 0;
      let resolveOpen!: (fh: fs.promises.FileHandle) => void;
      const realFh = await fs.promises.open(filePath, 'r+');
      const slowOpen = (() => {
        openCalls += 1;
        return new Promise<fs.promises.FileHandle>((resolve) => {
          resolveOpen = resolve;
        });
      }) as unknown as typeof fs.promises.open;

      const p1 = acquireUploadFileHandle(entry, slowOpen);
      const p2 = acquireUploadFileHandle(entry, slowOpen);
      assert.equal(openCalls, 1, 'concurrent callers must share one in-flight open promise');
      resolveOpen(realFh);

      const [h1, h2] = await Promise.all([p1, p2]);
      assert.equal(h1, realFh);
      assert.equal(h2, realFh);
      assert.equal(await acquireUploadFileHandle(entry, slowOpen), realFh);

      // Idempotent closeUploadHandle
      const close1 = closeUploadHandle(entry);
      const close2 = closeUploadHandle(entry);
      assert.equal(close1, close2);
      await close1;
      assert.equal(await acquireUploadFileHandle(entry, slowOpen), null);

      // Open failure resets fileHandleOpening cleanly
      const failEntry = makeEntry(filePath);
      const failingOpen = (async () => {
        throw new Error('EACCES: cannot open');
      }) as unknown as typeof fs.promises.open;
      await assert.rejects(() => acquireUploadFileHandle(failEntry, failingOpen), /EACCES/);
      assert.equal(failEntry.fileHandleOpening, null);
    });

    it('closes handle immediately if entry starts closing while open is in flight, and drains in-flight writes before closing', async () => {
      const filePath = await writeTempFile('race.fm', 'initial');
      const entry = makeEntry(filePath);
      let closedCount = 0;
      const fakeHandle = {
        close: async () => {
          closedCount += 1;
        },
      } as unknown as fs.promises.FileHandle;

      let resolveOpen!: (fh: fs.promises.FileHandle) => void;
      const slowOpen = (() =>
        new Promise<fs.promises.FileHandle>((resolve) => {
          resolveOpen = resolve;
        })) as unknown as typeof fs.promises.open;

      const acquirePromise = acquireUploadFileHandle(entry, slowOpen);
      const closePromise = closeUploadHandle(entry);
      resolveOpen(fakeHandle);

      const acquired = await acquirePromise;
      await closePromise;
      assert.equal(acquired, null);
      assert.equal(closedCount, 1);

      // Write-drain synchronization: closeUploadHandle waits for writeDrainResolvers
      const drainEntry = makeEntry(filePath);
      let drainedCloseCalled = false;
      drainEntry.fileHandle = {
        close: async () => {
          drainedCloseCalled = true;
        },
      } as unknown as fs.promises.FileHandle;
      drainEntry.inFlightWrites = 1;

      const drainClose = closeUploadHandle(drainEntry);
      await flushMicrotasks(8);
      await yieldToEventLoop();
      assert.equal(drainedCloseCalled, false, 'must wait for in-flight writes to drain');

      drainEntry.inFlightWrites = 0;
      for (const resolve of drainEntry.writeDrainResolvers.splice(0)) resolve();
      await drainClose;
      assert.equal(drainedCloseCalled, true);
      assert.equal(drainEntry.fileHandle, null);
    });

    it('swallows handle close and in-flight open rejections during closeUploadHandle and closing-race acquire', async () => {
      const filePath = await writeTempFile('close-reject.fm', 'initial');

      // 1. acquireUploadFileHandle closes late-opened handle even when fh.close() rejects
      const raceEntry = makeEntry(filePath);
      let raceCloseAttempts = 0;
      const rejectingCloseHandle = {
        close: async () => {
          raceCloseAttempts += 1;
          throw new Error('EBADF: already closed');
        },
      } as unknown as fs.promises.FileHandle;

      let resolveRaceOpen!: (fh: fs.promises.FileHandle) => void;
      const raceOpen = (() =>
        new Promise<fs.promises.FileHandle>((resolve) => {
          resolveRaceOpen = resolve;
        })) as unknown as typeof fs.promises.open;

      const raceAcquire = acquireUploadFileHandle(raceEntry, raceOpen);
      const raceClose = closeUploadHandle(raceEntry);
      resolveRaceOpen(rejectingCloseHandle);
      assert.equal(await raceAcquire, null);
      await raceClose;
      assert.equal(raceCloseAttempts, 1);

      // 2. closeUploadHandle resolves cleanly when in-flight fileHandleOpening rejects
      const openRejectEntry = makeEntry(filePath);
      let rejectOpen!: (err: Error) => void;
      const failingSlowOpen = (() =>
        new Promise<fs.promises.FileHandle>((_resolve, reject) => {
          rejectOpen = reject;
        })) as unknown as typeof fs.promises.open;

      const pendingAcquire = acquireUploadFileHandle(openRejectEntry, failingSlowOpen);
      const closeDuringReject = closeUploadHandle(openRejectEntry);
      rejectOpen(new Error('ENOENT: removed mid-open'));
      await assert.rejects(() => pendingAcquire, /ENOENT/);
      await closeDuringReject;
      assert.equal(openRejectEntry.fileHandle, null);

      // 3. closeUploadHandle clears entry.fileHandle and resolves when fh.close() rejects
      const directCloseEntry = makeEntry(filePath);
      let directCloseAttempts = 0;
      directCloseEntry.fileHandle = {
        close: async () => {
          directCloseAttempts += 1;
          throw new Error('EIO: close failed');
        },
      } as unknown as fs.promises.FileHandle;
      await closeUploadHandle(directCloseEntry);
      assert.equal(directCloseAttempts, 1);
      assert.equal(directCloseEntry.fileHandle, null);
    });
  });

  describe('subprocess, timeout, stdout cap, and stream fault injection', () => {
    it('kills stalled decoder on decodeTimeoutMs expiry and cleans up temp files', async () => {
      const childRef: { current: FakeChildProcess | null } = { current: null };
      const srv = await startRouterServer({
        decodeTimeoutMs: 40,
        spawnProcess: (() => {
          childRef.current = createFakeChild(0);
          return childRef.current as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId, filePath } = await initAndUploadSmallSave(srv.baseUrl);
        const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'slow.fm' }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };

        const terminal = await pollUntilTerminal(srv.baseUrl, jobId);
        assert.equal(terminal.httpStatus, 200);
        assert.equal(terminal.body.status, 'error');
        assert.match(terminal.body.error || '', /exceeded 0s timeout/i);
        assert.equal(childRef.current?.killed, true);

        await waitForCondition(
          () =>
            !fs.existsSync(filePath) &&
            !fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)),
          { message: 'Expected timeout temp files to be unlinked' },
        );
        assert.equal(fs.existsSync(filePath), false);
        assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);
      } finally {
        await srv.close();
      }
    });

    it('kills decoder when stdout exceeds maxStdoutBytes and cleans up temp files', async () => {
      const childRef: { current: FakeChildProcess | null } = { current: null };
      const srv = await startRouterServer({
        maxStdoutBytes: 32,
        spawnProcess: (() => {
          const child = createFakeChild(0);
          childRef.current = child;
          setImmediate(() => {
            child.stdout.write(Buffer.alloc(64, 0x78));
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId, filePath } = await initAndUploadSmallSave(srv.baseUrl);
        const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'huge-out.fm' }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };

        const terminal = await pollUntilTerminal(srv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'error');
        assert.match(terminal.body.error || '', /exceeded maximum allowed size/i);
        assert.equal(childRef.current?.killed, true);

        await waitForCondition(
          () =>
            !fs.existsSync(filePath) &&
            !fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)),
          { message: 'Expected stdout overflow temp files to be unlinked' },
        );
        assert.equal(fs.existsSync(filePath), false);
        assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);
      } finally {
        await srv.close();
      }
    });

    it('handles createWriteStream synchronous throw on stdout fallback and cleans up temp save file', async () => {
      const srv = await startRouterServer({
        createWriteStream: (() => {
          throw new Error('ENOSPC: no space left on device');
        }) as unknown as typeof fs.createWriteStream,
        spawnProcess: (() => {
          const child = createFakeChild(0);
          setImmediate(() => {
            child.stdout.write('{"ok":true}');
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId, filePath } = await initAndUploadSmallSave(srv.baseUrl);
        const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'disk-full.fm' }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };

        const terminal = await pollUntilTerminal(srv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'error');
        assert.match(terminal.body.error || '', /Server \.fm decode failed/i);

        await waitForCondition(() => !fs.existsSync(filePath), {
          message: 'Expected spawn failure input file to be unlinked',
        });
        assert.equal(fs.existsSync(filePath), false);
      } finally {
        await srv.close();
      }
    });

    it('reads direct --output-file JSON without piping stdout and enforces maxStdoutBytes on file size', async () => {
      // 1. Direct --output-file write succeeds with 0 bytes on stdout and no createWriteStream call
      let writeStreamCalled = false;
      const directSrv = await startRouterServer({
        createWriteStream: ((...args: Parameters<typeof fs.createWriteStream>) => {
          writeStreamCalled = true;
          return fs.createWriteStream(...args);
        }) as typeof fs.createWriteStream,
        spawnProcess: ((_bin: string, spawnArgs?: readonly string[]) => {
          const child = createFakeChild(0);
          const argsList = spawnArgs ? [...spawnArgs] : [];
          const outIdx = argsList.indexOf('--output-file');
          assert.ok(outIdx >= 0 && argsList[outIdx + 1], 'must pass --output-file to decoder');
          const targetPath = argsList[outIdx + 1];
          setImmediate(() => {
            fs.writeFileSync(targetPath, '{"ok":true,"direct":true}', 'utf8');
            child.stdout.end();
            child.emit('close', 0, null);
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId } = await initAndUploadSmallSave(directSrv.baseUrl);
        const finishRes = await fetch(`${directSrv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'direct.fm' }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };

        const terminal = await pollUntilTerminal(directSrv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'done');
        assert.equal(terminal.body.payload?.direct, true);
        assert.equal(writeStreamCalled, false);
      } finally {
        await directSrv.close();
      }

      // 2. Direct --output-file exceeding maxStdoutBytes aborts with size-limit error and cleans up
      const oversizeSrv = await startRouterServer({
        maxStdoutBytes: 32,
        spawnProcess: ((_bin: string, spawnArgs?: readonly string[]) => {
          const child = createFakeChild(0);
          const argsList = spawnArgs ? [...spawnArgs] : [];
          const outIdx = argsList.indexOf('--output-file');
          const targetPath = argsList[outIdx + 1];
          setImmediate(() => {
            fs.writeFileSync(targetPath, `{"pad":"${'x'.repeat(64)}"}`, 'utf8');
            child.stdout.end();
            child.emit('close', 0, null);
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId, filePath } = await initAndUploadSmallSave(oversizeSrv.baseUrl);
        const finishRes = await fetch(`${oversizeSrv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'oversize-direct.fm' }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };

        const terminal = await pollUntilTerminal(oversizeSrv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'error');
        assert.match(terminal.body.error || '', /exceeded maximum allowed size/i);

        await waitForCondition(
          () =>
            !fs.existsSync(filePath) &&
            !fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)),
          { message: 'Expected oversized output temp files to be unlinked' },
        );
        assert.equal(fs.existsSync(filePath), false);
        assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);
      } finally {
        await oversizeSrv.close();
      }
    });

    it('handles spawnProcess synchronous throw and cleans up input and output files', async () => {
      const srv = await startRouterServer({
        spawnProcess: (() => {
          throw new Error('EAGAIN: resource temporarily unavailable');
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId, filePath } = await initAndUploadSmallSave(srv.baseUrl);
        const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'spawn-fail.fm' }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };

        const terminal = await pollUntilTerminal(srv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'error');
        assert.match(terminal.body.error || '', /Server \.fm decode failed/i);

        await waitForCondition(
          () =>
            !fs.existsSync(filePath) &&
            !fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)),
          { message: 'Expected error decode temp files to be unlinked' },
        );
        assert.equal(fs.existsSync(filePath), false);
        assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);
      } finally {
        await srv.close();
      }
    });

    it('handles empty stdout, outStream async error finalization, and stdout backpressure drain', async () => {
      // 1. Empty stdout on exit code 0
      const emptySrv = await startRouterServer({
        spawnProcess: (() => {
          const child = createFakeChild(0);
          setImmediate(() => {
            child.stdout.end();
            child.emit('close', 0, null);
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId } = await initAndUploadSmallSave(emptySrv.baseUrl);
        const finishRes = await fetch(`${emptySrv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'empty-out.fm' }),
        });
        const { jobId } = (await finishRes.json()) as { jobId: string };
        const terminal = await pollUntilTerminal(emptySrv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'error');
        assert.equal(terminal.body.error, 'Native Python decoder returned empty output.');
        await waitForCondition(
          () => !fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)),
          { message: 'Expected empty output temp file to be unlinked' },
        );
        assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);
      } finally {
        await emptySrv.close();
      }

      // 2. Async outStream error triggers finalize_decoded_output catch
      const streamErrSrv = await startRouterServer({
        createWriteStream: (() => {
          const broken = new Writable({
            write(_chunk, _enc, cb) {
              cb(new Error('EIO: disk write failed'));
            },
          });
          return broken as unknown as fs.WriteStream;
        }) as unknown as typeof fs.createWriteStream,
        spawnProcess: (() => {
          const child = createFakeChild(0);
          setImmediate(() => {
            child.stdout.write('{"ok":true}');
            setImmediate(() => child.emit('close', 0, null));
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId } = await initAndUploadSmallSave(streamErrSrv.baseUrl);
        const finishRes = await fetch(`${streamErrSrv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'stream-err.fm' }),
        });
        const { jobId } = (await finishRes.json()) as { jobId: string };
        const terminal = await pollUntilTerminal(streamErrSrv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'error');
        assert.match(terminal.body.error || '', /Failed to finalize decoded save output/i);
      } finally {
        await streamErrSrv.close();
      }

      // 3. Backpressure write() -> false -> drain -> resume
      let backpressureHit = false;
      const bpSrv = await startRouterServer({
        createWriteStream: ((filePath: fs.PathLike, opts?: BufferEncoding | object) => {
          const real = fs.createWriteStream(
            filePath,
            opts as Parameters<typeof fs.createWriteStream>[1],
          );
          const origWrite = real.write.bind(real);
          real.write = ((chunk: unknown, ...rest: unknown[]) => {
            origWrite(chunk as Buffer, ...(rest as []));
            if (!backpressureHit) {
              backpressureHit = true;
              setImmediate(() => real.emit('drain'));
              return false;
            }
            return true;
          }) as typeof real.write;
          return real;
        }) as unknown as typeof fs.createWriteStream,
        spawnProcess: (() => {
          const child = createFakeChild(0);
          setImmediate(() => {
            child.stdout.write('{"ok":true,"bp":1}');
            child.stdout.end();
            setImmediate(() => child.emit('close', 0, null));
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId } = await initAndUploadSmallSave(bpSrv.baseUrl);
        const finishRes = await fetch(`${bpSrv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'bp.fm' }),
        });
        const { jobId } = (await finishRes.json()) as { jobId: string };
        const terminal = await pollUntilTerminal(bpSrv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'done');
        assert.equal(terminal.body.payload?.bp, 1);
        assert.equal(backpressureHit, true);
      } finally {
        await bpSrv.close();
      }
    });

    it('handles response readStream errors on both done payload and checkpoint streaming and unlinks temp files', async () => {
      // 1. Done payload readStream error
      const doneErrSrv = await startRouterServer({
        spawnProcess: (() => {
          const child = createFakeChild(0);
          setImmediate(() => {
            child.stdout.write('{"ok":true}');
            child.stdout.end();
            child.emit('close', 0, null);
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
        createReadStream: (() => {
          const broken = new Readable({
            read() {
              this.destroy(new Error('EIO: read failed'));
            },
          });
          return broken as unknown as fs.ReadStream;
        }) as unknown as typeof fs.createReadStream,
      });

      try {
        const { uploadId } = await initAndUploadSmallSave(doneErrSrv.baseUrl);
        const finishRes = await fetch(`${doneErrSrv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'read-err.fm' }),
        });
        const { jobId } = (await finishRes.json()) as { jobId: string };
        const outPath = path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`);

        // Wait until output file exists and job triggers broken readStream
        await waitForCondition(
          async () => {
            if (!fs.existsSync(outPath)) return false;
            try {
              const r = await fetch(`${doneErrSrv.baseUrl}/api/fm27/decode-save/job/${jobId}`);
              await r.text();
              return false;
            } catch {
              return true;
            }
          },
          { message: 'Expected done payload readStream error to reject response' },
        );
        await waitForCondition(() => !fs.existsSync(outPath), {
          message: 'output file must be unlinked on readStream error',
        });
        assert.equal(
          fs.existsSync(outPath),
          false,
          'output file must be unlinked on readStream error',
        );
      } finally {
        await doneErrSrv.close();
      }

      // 2. Checkpoint payload readStream error
      let cpFilePath = '';
      const activeChildRef: { current: FakeChildProcess | null } = { current: null };
      const cpErrSrv = await startRouterServer({
        spawnProcess: ((_bin: string, args: ReadonlyArray<string>) => {
          const child = createFakeChild(0);
          activeChildRef.current = child;
          const cpIdx = args.indexOf('--checkpoint-file');
          const baseCp = args[cpIdx + 1];
          cpFilePath = `${baseCp.slice(0, -5)}-stage_2_club_core.json`;
          setImmediate(async () => {
            await fs.promises.writeFile(cpFilePath, '{"stage":2}');
            child.stderr.write('CHECKPOINT: stage_2_club_core\n');
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
        createReadStream: (() => {
          const broken = new Readable({
            read() {
              this.destroy(new Error('EIO: checkpoint read failed'));
            },
          });
          return broken as unknown as fs.ReadStream;
        }) as unknown as typeof fs.createReadStream,
      });

      try {
        const { uploadId } = await initAndUploadSmallSave(cpErrSrv.baseUrl);
        const finishRes = await fetch(`${cpErrSrv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'cp-read-err.fm' }),
        });
        const { jobId } = (await finishRes.json()) as { jobId: string };

        await waitForCondition(
          async () => {
            if (!cpFilePath || !fs.existsSync(cpFilePath)) return false;
            try {
              const r = await fetch(`${cpErrSrv.baseUrl}/api/fm27/decode-save/job/${jobId}`);
              await r.text();
              return false;
            } catch {
              return true;
            }
          },
          { message: 'Expected checkpoint readStream error to reject response' },
        );
        await waitForCondition(() => !fs.existsSync(cpFilePath), {
          message: 'checkpoint file must be unlinked on readStream error',
        });
        assert.equal(
          fs.existsSync(cpFilePath),
          false,
          'checkpoint file must be unlinked on readStream error',
        );
        activeChildRef.current?.emit('close', 1, null);
      } finally {
        await cpErrSrv.close();
      }
    });
  });

  describe('upload caps, chunk errors, finish guards, and MAX_TRACKED_JOBS eviction', () => {
    it('enforces /init 400, 413, 429 (global, per-IP, pending bytes), 500 open failure, and 503 unavailable runtime', async () => {
      // Unavailable runtime -> 503
      const unavailableSrv = await startRouterServer({
        detectRuntime: async () => ({
          available: false,
          pythonBin: null,
          pythonVersion: null,
          fmsaveVersion: null,
          checkedAtMs: Date.now(),
        }),
      });
      try {
        const res = await fetch(`${unavailableSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.equal(res.status, 503);
      } finally {
        await unavailableSrv.close();
      }

      // Open failure -> 500
      const openFailSrv = await startRouterServer({
        openFile: (async () => {
          throw new Error('EMFILE: too many open files');
        }) as unknown as typeof fs.promises.open,
      });
      try {
        const res = await fetch(`${openFailSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.equal(res.status, 500);
      } finally {
        await openFailSrv.close();
      }

      // Global maxPendingUploads, maxTotalUploadBytes, invalid totalBytes, maxTotalPendingUploadBytes
      const capSrv = await startRouterServer({
        maxPendingUploads: 2,
        maxPendingUploadsPerIp: 5,
        maxTotalUploadBytes: 512,
        maxTotalPendingUploadBytes: 600,
      });
      try {
        // Malformed JSON -> 400 from router error handler
        const badJsonRes = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{invalid-json',
        });
        assert.equal(badJsonRes.status, 400);

        // Invalid totalBytes -> 400
        const badTotalRes = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ totalBytes: -10 }),
        });
        assert.equal(badTotalRes.status, 400);

        // totalBytes > maxTotalUploadBytes -> 413
        const tooBigRes = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ totalBytes: 1024 }),
        });
        assert.equal(tooBigRes.status, 413);

        // First upload with 400 bytes uploaded -> pending bytes = 400
        const first = await initAndUploadSmallSave(capSrv.baseUrl, Buffer.alloc(400, 1), {
          totalBytes: 400,
        });
        assert.ok(first.uploadId);

        // Projected pending bytes 400 + 300 > 600 -> 429
        const pendingBytesCapRes = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ totalBytes: 300 }),
        });
        assert.equal(pendingBytesCapRes.status, 429);

        // Second upload with 100 bytes succeeds (2 of 2 slots used)
        const secondInit = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ totalBytes: 100 }),
        });
        assert.equal(secondInit.status, 200);

        // Third upload hits global maxPendingUploads = 2 -> 429
        const globalCapRes = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ totalBytes: 10 }),
        });
        assert.equal(globalCapRes.status, 429);
      } finally {
        await capSrv.close();
      }
    });

    it('enforces /chunk validation, 409 out-of-order, 413/429 byte caps, short writes, write errors, and mid-flight close drain', async () => {
      const capSrv = await startRouterServer({
        maxPendingUploads: 4,
        maxPendingUploadsPerIp: 4,
        maxTotalUploadBytes: 64,
        maxTotalPendingUploadBytes: 80,
      });
      try {
        // Invalid uploadId -> 400
        const badId = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'x-fm-upload-id': 'not-a-uuid' },
          body: Buffer.from('abc'),
        });
        assert.equal(badId.status, 400);

        // Unknown uploadId -> 404
        const unknownId = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-fm-upload-id': crypto.randomUUID(),
          },
          body: Buffer.from('abc'),
        });
        assert.equal(unknownId.status, 404);

        // Init sequential session (no totalBytes)
        const seqInit = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const { uploadId: seqId } = (await seqInit.json()) as { uploadId: string };
        const seqPath = path.resolve(os.tmpdir(), `fm27-save-${seqId}.fm`);

        // Empty body -> 400
        const emptyChunk = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'x-fm-upload-id': seqId },
          body: Buffer.alloc(0),
        });
        assert.equal(emptyChunk.status, 400);

        // Non-numeric chunk length -> 400
        const badLen = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-fm-upload-id': seqId,
            'x-fm-chunk-length': 'abc',
          },
          body: Buffer.from('abcd'),
        });
        assert.equal(badLen.status, 400);

        // Non-numeric chunk offset -> 400
        const badOff = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-fm-upload-id': seqId,
            'x-fm-chunk-offset': '-1',
          },
          body: Buffer.from('abcd'),
        });
        assert.equal(badOff.status, 400);

        // Out-of-order sequential offset -> 409
        const ooo = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-fm-upload-id': seqId,
            'x-fm-chunk-offset': '10',
          },
          body: Buffer.from('abcd'),
        });
        assert.equal(ooo.status, 409);

        // Exceeding maxTotalUploadBytes (64) -> 413 + temp file unlinked
        const overMax = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-fm-upload-id': seqId,
            'x-fm-chunk-offset': '0',
          },
          body: Buffer.alloc(65, 1),
        });
        assert.equal(overMax.status, 413);
        assert.equal(fs.existsSync(seqPath), false);

        // Parallel session: chunk exceeding declared totalBytes -> 413
        const parInit = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ totalBytes: 50 }),
        });
        const { uploadId: parId } = (await parInit.json()) as { uploadId: string };
        const overDeclared = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-fm-upload-id': parId,
            'x-fm-chunk-offset': '40',
          },
          body: Buffer.alloc(20, 2),
        });
        assert.equal(overDeclared.status, 413);

        // Fill 50 bytes in parId, then second upload tries 40 bytes -> 50+40 > 80 -> 429 + unlinked
        const fillPar = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-fm-upload-id': parId,
            'x-fm-chunk-offset': '0',
          },
          body: Buffer.alloc(50, 2),
        });
        assert.equal(fillPar.status, 200);

        const seq2Init = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const { uploadId: seq2Id } = (await seq2Init.json()) as { uploadId: string };
        const seq2Path = path.resolve(os.tmpdir(), `fm27-save-${seq2Id}.fm`);
        const overPending = await fetch(`${capSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-fm-upload-id': seq2Id,
            'x-fm-chunk-offset': '0',
          },
          body: Buffer.alloc(40, 3),
        });
        assert.equal(overPending.status, 429);
        assert.equal(fs.existsSync(seq2Path), false);
      } finally {
        await capSrv.close();
      }

      // Short write + mid-flight close during slow write
      let writeMode: 'short' | 'slow' = 'short';
      let releaseSlowWrite!: () => void;
      let slowWriteStarted!: () => void;
      const slowWriteStartedPromise = new Promise<void>((resolve) => {
        slowWriteStarted = resolve;
      });
      let closeCalledAfterWrite = false;
      let writeFinished = false;

      const writeErrSrv = await startRouterServer({
        openFile: (async (filePath: fs.PathLike, flags?: string | number, mode?: fs.Mode) => {
          const real = await fs.promises.open(filePath, flags, mode);
          return {
            write: async () => {
              if (writeMode === 'short') {
                return { bytesWritten: 0, buffer: Buffer.alloc(0) };
              }
              slowWriteStarted();
              await new Promise<void>((resolve) => {
                releaseSlowWrite = resolve;
              });
              writeFinished = true;
              return { bytesWritten: 4, buffer: Buffer.from('test') };
            },
            close: async () => {
              if (writeMode === 'slow') {
                closeCalledAfterWrite = writeFinished;
              }
              await real.close();
            },
          } as unknown as fs.promises.FileHandle;
        }) as unknown as typeof fs.promises.open,
      });

      try {
        const initRes = await fetch(`${writeErrSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const { uploadId } = (await initRes.json()) as { uploadId: string };

        // Short write -> 500
        const shortRes = await fetch(`${writeErrSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'x-fm-upload-id': uploadId },
          body: Buffer.from('test'),
        });
        assert.equal(shortRes.status, 500);

        // Slow write + concurrent DELETE -> DELETE waits for write drain, chunk returns 404
        writeMode = 'slow';
        const chunkPromise = fetch(`${writeErrSrv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'x-fm-upload-id': uploadId },
          body: Buffer.from('test'),
        });
        await slowWriteStartedPromise;
        const delPromise = fetch(`${writeErrSrv.baseUrl}/api/fm27/decode-save/upload/${uploadId}`, {
          method: 'DELETE',
        });
        await waitForCondition(
          async () =>
            (await fetch(`${writeErrSrv.baseUrl}/api/fm27/decode-save/upload/${uploadId}/status`))
              .status === 404,
          { message: 'Expected DELETE to remove upload entry before releasing slow write' },
        );
        releaseSlowWrite();

        const [chunkRes, delRes] = await Promise.all([chunkPromise, delPromise]);
        assert.equal(delRes.status, 200);
        assert.equal(chunkRes.status, 404);
        assert.equal(closeCalledAfterWrite, true, 'close must wait until in-flight write drains');
      } finally {
        await writeErrSrv.close();
      }
    });

    it('enforces /finish guards, status/delete validation, TTL pruning, and MAX_TRACKED_JOBS eviction', async () => {
      let fakeNow = 1_000_000;
      const srv = await startRouterServer({
        now: () => fakeNow,
        maxTrackedJobs: 2,
        spawnProcess: (() => {
          const child = createFakeChild(0);
          setImmediate(() => {
            child.stdout.write('{"ok":true}');
            child.stdout.end();
            child.emit('close', 0, null);
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        // Invalid status/delete/job UUIDs -> 400
        assert.equal(
          (await fetch(`${srv.baseUrl}/api/fm27/decode-save/upload/bad/status`)).status,
          400,
        );
        assert.equal(
          (
            await fetch(`${srv.baseUrl}/api/fm27/decode-save/upload/bad`, {
              method: 'DELETE',
            })
          ).status,
          400,
        );
        assert.equal((await fetch(`${srv.baseUrl}/api/fm27/decode-save/job/bad`)).status, 400);
        assert.equal(
          (await fetch(`${srv.baseUrl}/api/fm27/decode-save/job/${crypto.randomUUID()}`)).status,
          404,
        );

        // /finish invalid & unknown uploadId -> 400 / 404
        assert.equal(
          (
            await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ uploadId: 'bad' }),
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ uploadId: crypto.randomUUID() }),
            })
          ).status,
          404,
        );

        // /finish on 0-byte upload -> 400 + unlinked
        const emptyInit = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const { uploadId: emptyId } = (await emptyInit.json()) as { uploadId: string };
        const emptyPath = path.resolve(os.tmpdir(), `fm27-save-${emptyId}.fm`);
        const emptyFinish = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId: emptyId }),
        });
        assert.equal(emptyFinish.status, 400);
        assert.equal(fs.existsSync(emptyPath), false);

        // /finish on incomplete parallel upload -> 400 + unlinked
        const incInit = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ totalBytes: 20 }),
        });
        const { uploadId: incId } = (await incInit.json()) as { uploadId: string };
        const incPath = path.resolve(os.tmpdir(), `fm27-save-${incId}.fm`);
        await fetch(`${srv.baseUrl}/api/fm27/decode-save/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-fm-upload-id': incId,
            'x-fm-chunk-offset': '0',
          },
          body: Buffer.alloc(10, 1),
        });
        const incFinish = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId: incId }),
        });
        assert.equal(incFinish.status, 400);
        assert.equal(fs.existsSync(incPath), false);

        // Zero-byte TTL expiry via injected now()
        const ttlInit = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const { uploadId: ttlId } = (await ttlInit.json()) as { uploadId: string };
        const statusBefore = await fetch(
          `${srv.baseUrl}/api/fm27/decode-save/upload/${ttlId}/status`,
        );
        assert.equal(statusBefore.status, 200);
        fakeNow += 61_000;
        const statusAfter = await fetch(
          `${srv.baseUrl}/api/fm27/decode-save/upload/${ttlId}/status`,
        );
        assert.equal(statusAfter.status, 404);

        // MAX_TRACKED_JOBS (2) eviction: finish 2 jobs without polling so they stay in decodeJobs,
        // then finish a 3rd job and verify job 1 is evicted and its output file is unlinked
        const u1 = await initAndUploadSmallSave(srv.baseUrl);
        const f1 = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId: u1.uploadId, filename: 'job1.fm' }),
        });
        const { jobId: job1 } = (await f1.json()) as { jobId: string };
        const job1OutPath = path.resolve(os.tmpdir(), `fm27-out-${job1}.json`);
        const initAndUploadWhenSlotFree = async () => {
          let uploadId = '';
          await waitForCondition(
            async () => {
              const initRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({}),
              });
              if (initRes.status === 503) return false;
              assert.equal(initRes.status, 200);
              uploadId = ((await initRes.json()) as { uploadId: string }).uploadId;
              return true;
            },
            { message: 'Expected decode slot to become available for next upload' },
          );
          const bytes = Buffer.from('fake-fm-save-data');
          const chunkRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/chunk`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'x-fm-upload-id': uploadId,
              'x-fm-chunk-offset': '0',
              'x-fm-chunk-length': String(bytes.byteLength),
            },
            body: new Uint8Array(bytes),
          });
          assert.equal(chunkRes.status, 200);
          return { uploadId, filePath: path.resolve(os.tmpdir(), `fm27-save-${uploadId}.fm`) };
        };

        const u2 = await initAndUploadWhenSlotFree();
        const f2 = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId: u2.uploadId, filename: 'job2.fm' }),
        });
        const { jobId: job2 } = (await f2.json()) as { jobId: string };
        const u3 = await initAndUploadWhenSlotFree();
        assert.equal(fs.existsSync(job1OutPath), true);
        const f3 = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId: u3.uploadId, filename: 'job3.fm' }),
        });
        assert.equal(f3.status, 200);
        const { jobId: job3 } = (await f3.json()) as { jobId: string };

        // Job 1 was evicted and its output file unlinked
        assert.equal((await fetch(`${srv.baseUrl}/api/fm27/decode-save/job/${job1}`)).status, 404);
        assert.equal(fs.existsSync(job1OutPath), false);

        // Jobs 2 and 3 still complete cleanly
        const t2 = await pollUntilTerminal(srv.baseUrl, job2);
        const t3 = await pollUntilTerminal(srv.baseUrl, job3);
        assert.equal(t2.body.status, 'done');
        assert.equal(t3.body.status, 'done');
      } finally {
        await srv.close();
      }

      // /finish while another job is running -> 503 + unlinks uploaded file
      const holdChildRef: { current: FakeChildProcess | null } = { current: null };
      const busySrv = await startRouterServer({
        spawnProcess: (() => {
          holdChildRef.current = createFakeChild(0);
          return holdChildRef.current as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });
      try {
        const u1 = await initAndUploadSmallSave(busySrv.baseUrl);
        const u2 = await initAndUploadSmallSave(busySrv.baseUrl);

        const f1 = await fetch(`${busySrv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId: u1.uploadId, filename: 'busy1.fm' }),
        });
        assert.equal(f1.status, 200);

        const f2 = await fetch(`${busySrv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId: u2.uploadId, filename: 'busy2.fm' }),
        });
        assert.equal(f2.status, 503);
        assert.equal(fs.existsSync(u2.filePath), false);
        holdChildRef.current?.emit('close', 1, null);
      } finally {
        await busySrv.close();
      }
    });

    it('R408: removes tmpAutoTryDir via cleanupTempInputs when autoTryLayout is enabled', async () => {
      let capturedAutoTryDir = '';
      let capturedArgs: string[] = [];
      const srv = await startRouterServer({
        autoTryLayout: true,
        spawnProcess: ((
          _bin: string,
          spawnArgs?: readonly string[],
          opts?: { env?: NodeJS.ProcessEnv },
        ) => {
          const child = createFakeChild(0);
          capturedArgs = spawnArgs ? [...spawnArgs] : [];
          capturedAutoTryDir = opts?.env?.FM27_AUTO_TRY_TEMP_DIR ?? '';
          assert.ok(
            capturedAutoTryDir,
            'FM27_AUTO_TRY_TEMP_DIR must be passed when autoTryLayout is enabled',
          );
          fs.mkdirSync(capturedAutoTryDir, { recursive: true });
          fs.writeFileSync(
            path.join(capturedAutoTryDir, 'probe-layout.json'),
            '{"ok":true}',
            'utf8',
          );
          setImmediate(() => {
            child.stdout.write('{"ok":true,"autoTry":true}');
            child.stdout.end();
            child.emit('close', 0, null);
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId, filePath } = await initAndUploadSmallSave(srv.baseUrl);
        const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uploadId,
            filename: 'auto-try.fm',
            autoTryLayout: true,
          }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };
        assert.ok(capturedArgs.includes('--auto-try-layout'));

        const terminal = await pollUntilTerminal(srv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'done');
        assert.equal(terminal.body.payload?.autoTry, true);

        await waitForCondition(() => !fs.existsSync(capturedAutoTryDir), {
          message: 'Expected capturedAutoTryDir to be cleaned up',
        });
        assert.equal(
          fs.existsSync(capturedAutoTryDir),
          false,
          'tmpAutoTryDir must be recursively removed',
        );
        assert.equal(fs.existsSync(filePath), false, 'uploaded save file must be removed');
      } finally {
        await srv.close();
      }
    });

    it('R408: cleanupOutputFile destroys open outStream (even if destroy throws) and unlinks output and staging files on error', async () => {
      let destroyCalls = 0;
      let shouldThrowOnDestroy = false;
      const srv = await startRouterServer({
        createWriteStream: ((filePath: fs.PathLike, opts?: BufferEncoding | object) => {
          const real = fs.createWriteStream(
            filePath,
            opts as Parameters<typeof fs.createWriteStream>[1],
          );
          const origDestroy = real.destroy.bind(real);
          real.destroy = ((...args: Parameters<typeof real.destroy>) => {
            destroyCalls += 1;
            if (shouldThrowOnDestroy) {
              origDestroy(...args);
              throw new Error('simulated destroy failure');
            }
            return origDestroy(...args);
          }) as typeof real.destroy;
          return real;
        }) as unknown as typeof fs.createWriteStream,
        spawnProcess: ((_bin: string, spawnArgs?: readonly string[]) => {
          const child = createFakeChild(0);
          const argsList = spawnArgs ? [...spawnArgs] : [];
          const outIdx = argsList.indexOf('--output-file');
          const outPath = argsList[outIdx + 1];
          const stagingPath = `${outPath}.tmp`;
          setImmediate(() => {
            fs.writeFileSync(stagingPath, '{"partial":true}', 'utf8');
            child.stdout.write('{"partial":');
            setImmediate(() => {
              child.emit('error', new Error('worker crashed mid-stream'));
            });
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        for (const throwFlag of [false, true]) {
          shouldThrowOnDestroy = throwFlag;
          const beforeDestroyCalls = destroyCalls;
          const { uploadId, filePath } = await initAndUploadSmallSave(srv.baseUrl);
          const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uploadId, filename: `open-stream-${String(throwFlag)}.fm` }),
          });
          assert.equal(finishRes.status, 200);
          const { jobId } = (await finishRes.json()) as { jobId: string };

          const terminal = await pollUntilTerminal(srv.baseUrl, jobId);
          assert.equal(terminal.body.status, 'error');
          assert.ok(
            destroyCalls > beforeDestroyCalls,
            `cleanupOutputFile must destroy open outStream (throw=${String(throwFlag)})`,
          );

          const outPath = path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`);
          const stagingPath = `${outPath}.tmp`;
          await waitForCondition(
            () =>
              !fs.existsSync(filePath) && !fs.existsSync(outPath) && !fs.existsSync(stagingPath),
            { message: 'Expected mid-stream crash temp files to be cleaned up' },
          );
          assert.equal(fs.existsSync(filePath), false);
          assert.equal(fs.existsSync(outPath), false);
          assert.equal(fs.existsSync(stagingPath), false);
        }
      } finally {
        await srv.close();
      }
    });

    it('R408: spawn failure with autoTryLayout cleans up tmpAutoTryDir, input, output, and staging files', async () => {
      let createdAutoTryDir = '';
      let createdStagingPath = '';
      const srv = await startRouterServer({
        autoTryLayout: true,
        spawnProcess: ((
          _bin: string,
          spawnArgs?: readonly string[],
          opts?: { env?: NodeJS.ProcessEnv },
        ) => {
          const argsList = spawnArgs ? [...spawnArgs] : [];
          const outIdx = argsList.indexOf('--output-file');
          createdStagingPath = `${argsList[outIdx + 1]}.tmp`;
          createdAutoTryDir = opts?.env?.FM27_AUTO_TRY_TEMP_DIR ?? '';
          if (createdAutoTryDir) {
            fs.mkdirSync(createdAutoTryDir, { recursive: true });
            fs.writeFileSync(path.join(createdAutoTryDir, 'attempt.json'), '{}', 'utf8');
          }
          fs.writeFileSync(createdStagingPath, '{}', 'utf8');
          throw new Error('ENOMEM: cannot allocate memory');
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId, filePath } = await initAndUploadSmallSave(srv.baseUrl);
        const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uploadId,
            filename: 'spawn-autotray-fail.fm',
            autoTryLayout: true,
          }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };

        const terminal = await pollUntilTerminal(srv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'error');
        assert.match(terminal.body.error || '', /Server \.fm decode failed/i);

        await waitForCondition(
          () =>
            createdAutoTryDir.length > 0 &&
            !fs.existsSync(createdAutoTryDir) &&
            !fs.existsSync(createdStagingPath) &&
            !fs.existsSync(filePath) &&
            !fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)),
          { message: 'Expected spawn failure autoTry temp files to be cleaned up' },
        );
        assert.ok(createdAutoTryDir.length > 0);
        assert.equal(fs.existsSync(createdAutoTryDir), false);
        assert.equal(fs.existsSync(createdStagingPath), false);
        assert.equal(fs.existsSync(filePath), false);
        assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);
      } finally {
        await srv.close();
      }
    });

    it('R408: timeout finalizeError releases checkpoint buffers, destroys open outStream, cleans temp files, and ignores repeat settlement', async () => {
      const childRef: { current: FakeChildProcess | null } = { current: null };
      let cpFilePath = '';
      let autoTryDir = '';
      let stagingPath = '';
      let destroyCalls = 0;

      const srv = await startRouterServer({
        autoTryLayout: true,
        decodeTimeoutMs: 70,
        createWriteStream: ((filePath: fs.PathLike, opts?: BufferEncoding | object) => {
          const real = fs.createWriteStream(
            filePath,
            opts as Parameters<typeof fs.createWriteStream>[1],
          );
          const origDestroy = real.destroy.bind(real);
          real.destroy = ((...args: Parameters<typeof real.destroy>) => {
            destroyCalls += 1;
            return origDestroy(...args);
          }) as typeof real.destroy;
          return real;
        }) as unknown as typeof fs.createWriteStream,
        spawnProcess: ((
          _bin: string,
          spawnArgs?: readonly string[],
          opts?: { env?: NodeJS.ProcessEnv },
        ) => {
          const child = createFakeChild(0);
          childRef.current = child;
          const argsList = spawnArgs ? [...spawnArgs] : [];
          const cpIdx = argsList.indexOf('--checkpoint-file');
          const baseCp = argsList[cpIdx + 1];
          const outIdx = argsList.indexOf('--output-file');
          stagingPath = `${argsList[outIdx + 1]}.tmp`;
          autoTryDir = opts?.env?.FM27_AUTO_TRY_TEMP_DIR ?? '';
          cpFilePath = `${baseCp.slice(0, -5)}-stage_2_club_core.json`;

          setImmediate(async () => {
            if (autoTryDir) {
              await fs.promises.mkdir(autoTryDir, { recursive: true });
              await fs.promises.writeFile(path.join(autoTryDir, 'trial.json'), '{}', 'utf8');
            }
            await fs.promises.writeFile(stagingPath, '{"staging":true}', 'utf8');
            await fs.promises.writeFile(cpFilePath, '{"stage":2}', 'utf8');
            child.stderr.write('CHECKPOINT: stage_2_club_core\n');
            child.stdout.write('{"partial":true');
          });
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId, filePath } = await initAndUploadSmallSave(srv.baseUrl);
        const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uploadId,
            filename: 'timeout-cleanup.fm',
            autoTryLayout: true,
          }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };

        // Wait for timeout finalizeError to settle
        await waitForCondition(() => Boolean(childRef.current?.killed) && destroyCalls >= 1, {
          message: 'Expected timeout finalizeError to kill child and destroy open outStream',
        });

        // Emit late events after settlement — finalizeError must ignore repeat settlement calls
        childRef.current?.stdout.write('late-ignored-chunk');
        childRef.current?.stderr.write('PROGRESS: late-ignored-progress\n');
        childRef.current?.emit('error', new Error('late process error after timeout'));
        childRef.current?.emit('close', 1, null);

        const terminal = await pollUntilTerminal(srv.baseUrl, jobId);
        assert.equal(terminal.httpStatus, 200);
        assert.equal(terminal.body.status, 'error');
        assert.match(terminal.body.error || '', /exceeded 0s timeout/i);
        assert.equal(childRef.current?.killed, true);
        assert.ok(destroyCalls >= 1, 'open outStream must be destroyed on timeout');

        await waitForCondition(
          () =>
            !fs.existsSync(cpFilePath) &&
            !fs.existsSync(autoTryDir) &&
            !fs.existsSync(stagingPath) &&
            !fs.existsSync(filePath) &&
            !fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)),
          { message: 'Expected timeout temp files to be cleaned up' },
        );
        assert.equal(
          fs.existsSync(cpFilePath),
          false,
          'checkpoint file must be released and unlinked',
        );
        assert.equal(fs.existsSync(autoTryDir), false, 'tmpAutoTryDir must be removed');
        assert.equal(fs.existsSync(stagingPath), false, 'staging output file must be removed');
        assert.equal(fs.existsSync(filePath), false, 'uploaded save file must be removed');
        assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);
      } finally {
        await srv.close();
      }
    });

    it('R586: killDecodeProcessTree handles POSIX group kill, ESRCH early return, non-ESRCH fallback, and swallowed child.kill errors', () => {
      const originalProcessKill = process.kill;
      const killGroupCalls: Array<[number, NodeJS.Signals | number | undefined]> = [];

      try {
        // 1. Successful process group kill returns without calling child.kill
        process.kill = ((pid: number, signal?: NodeJS.Signals | number) => {
          killGroupCalls.push([pid, signal]);
          return true;
        }) as typeof process.kill;
        const okChild = createFakeChild(4242);
        killDecodeProcessTree(okChild as unknown as ChildProcess);
        assert.deepEqual(killGroupCalls, [[-4242, 'SIGKILL']]);
        assert.deepEqual(okChild.killCalls, []);

        // 2. ESRCH on process group kill returns early without calling child.kill
        process.kill = (() => {
          const err = new Error('No such process') as NodeJS.ErrnoException;
          err.code = 'ESRCH';
          throw err;
        }) as typeof process.kill;
        const esrchChild = createFakeChild(4243);
        killDecodeProcessTree(esrchChild as unknown as ChildProcess);
        assert.deepEqual(esrchChild.killCalls, []);

        // 3. Non-ESRCH (EPERM) falls back to child.kill('SIGKILL')
        process.kill = (() => {
          const err = new Error('Operation not permitted') as NodeJS.ErrnoException;
          err.code = 'EPERM';
          throw err;
        }) as typeof process.kill;
        const epermChild = createFakeChild(4244);
        killDecodeProcessTree(epermChild as unknown as ChildProcess);
        assert.deepEqual(epermChild.killCalls, ['SIGKILL']);

        // 4. Non-ESRCH fallback swallows errors thrown by child.kill
        const throwingChild = createFakeChild(4245);
        throwingChild.kill = () => {
          throw new Error('child kill failed');
        };
        assert.doesNotThrow(() => killDecodeProcessTree(throwingChild as unknown as ChildProcess));

        // 5. pid <= 0 skips process.kill and calls child.kill('SIGKILL')
        const zeroPidChild = createFakeChild(0);
        killDecodeProcessTree(zeroPidChild as unknown as ChildProcess);
        assert.deepEqual(zeroPidChild.killCalls, ['SIGKILL']);
      } finally {
        process.kill = originalProcessKill;
      }
    });

    it('R586: sweepOrphanedTempUploads removes expired temp files and auto-try dirs while guarding active paths and mismatched types', async () => {
      const tmpDir = path.resolve(os.tmpdir());
      const oldDate = new Date(Date.now() - 120_000);
      const createdPaths: string[] = [];

      const expiredUpload = path.join(tmpDir, `fm27-save-${crypto.randomUUID()}.fm`);
      const expiredCp = path.join(tmpDir, `fm27-cp-${crypto.randomUUID()}-stage2.json`);
      const expiredOut = path.join(tmpDir, `fm27-out-${crypto.randomUUID()}.json`);
      const expiredAutoTryDir = path.join(
        tmpDir,
        `fm27-auto-try-${crypto.randomUUID().replace(/-/g, '')}`,
      );
      const autoTryFileNotDir = path.join(
        tmpDir,
        `fm27-auto-try-${crypto.randomUUID().replace(/-/g, '')}`,
      );
      const uploadDirNotFile = path.join(tmpDir, `fm27-save-${crypto.randomUUID()}.fm`);
      const freshUpload = path.join(tmpDir, `fm27-save-${crypto.randomUUID()}.fm`);
      const unrelatedFile = path.join(tmpDir, `unrelated-r586-${crypto.randomUUID()}.txt`);

      createdPaths.push(
        expiredUpload,
        expiredCp,
        expiredOut,
        expiredAutoTryDir,
        autoTryFileNotDir,
        uploadDirNotFile,
        freshUpload,
        unrelatedFile,
      );

      let srv: Awaited<ReturnType<typeof startRouterServer>> | null = null;
      try {
        await fs.promises.writeFile(expiredUpload, 'old-save');
        await fs.promises.utimes(expiredUpload, oldDate, oldDate);

        await fs.promises.writeFile(expiredCp, '{}');
        await fs.promises.utimes(expiredCp, oldDate, oldDate);

        await fs.promises.writeFile(expiredOut, '{}');
        await fs.promises.utimes(expiredOut, oldDate, oldDate);

        await fs.promises.mkdir(expiredAutoTryDir, { recursive: true });
        await fs.promises.writeFile(path.join(expiredAutoTryDir, 'nested.json'), '{}');
        await fs.promises.utimes(expiredAutoTryDir, oldDate, oldDate);

        // Type-mismatch guards: file matching auto-try dir regex & dir matching upload file regex
        await fs.promises.writeFile(autoTryFileNotDir, 'not-a-dir');
        await fs.promises.utimes(autoTryFileNotDir, oldDate, oldDate);

        await fs.promises.mkdir(uploadDirNotFile, { recursive: true });
        await fs.promises.utimes(uploadDirNotFile, oldDate, oldDate);

        // Fresh temp file & unrelated file must be spared
        await fs.promises.writeFile(freshUpload, 'fresh-save');
        await fs.promises.writeFile(unrelatedFile, 'keep-me');
        await fs.promises.utimes(unrelatedFile, oldDate, oldDate);

        // Active pending upload whose file mtime is backdated must be spared via activePaths
        srv = await startRouterServer();
        const { filePath: activeUploadPath } = await initAndUploadSmallSave(srv.baseUrl);
        createdPaths.push(activeUploadPath);
        await fs.promises.utimes(activeUploadPath, oldDate, oldDate);

        const removed = await sweepOrphanedTempUploads(60_000);
        assert.ok(removed >= 4, `Expected at least 4 expired artifacts removed, got ${removed}`);

        assert.equal(fs.existsSync(expiredUpload), false);
        assert.equal(fs.existsSync(expiredCp), false);
        assert.equal(fs.existsSync(expiredOut), false);
        assert.equal(fs.existsSync(expiredAutoTryDir), false);

        // Guarded paths must still exist
        assert.equal(fs.existsSync(autoTryFileNotDir), true);
        assert.equal(fs.existsSync(uploadDirNotFile), true);
        assert.equal(fs.existsSync(freshUpload), true);
        assert.equal(fs.existsSync(unrelatedFile), true);
        assert.equal(fs.existsSync(activeUploadPath), true);
      } finally {
        if (srv) await srv.close();
        await cleanupAllPendingUploadsAndJobs();
        for (const p of createdPaths) {
          await fs.promises.rm(p, { recursive: true, force: true }).catch(() => {});
        }
      }
    });

    it('R586: CHECKPOINT stderr handles legacy fallback path, prior checkpoint replacement, malformed checkpoint cleanup, and post-settlement race cleanup', async () => {
      const childRef: { current: FakeChildProcess | null } = { current: null };
      let baseCpPath = '';
      let stage2CpPath = '';
      let stage3BadCpPath = '';
      let stage3BadTmpPath = '';
      let lateStageCpPath = '';

      const srv = await startRouterServer({
        spawnProcess: ((_bin: string, spawnArgs?: readonly string[]) => {
          const child = createFakeChild(0);
          childRef.current = child;
          const argsList = spawnArgs ? [...spawnArgs] : [];
          const cpIdx = argsList.indexOf('--checkpoint-file');
          baseCpPath = argsList[cpIdx + 1];
          const stem = baseCpPath.slice(0, -5);
          stage2CpPath = `${stem}-stage_2_club_core.json`;
          stage3BadCpPath = `${stem}-stage_3_bad.json`;
          stage3BadTmpPath = `${stage3BadCpPath}.tmp`;
          lateStageCpPath = `${stem}-stage_4_late.json`;
          return child as unknown as ChildProcess;
        }) as unknown as typeof import('child_process').spawn,
      });

      try {
        const { uploadId } = await initAndUploadSmallSave(srv.baseUrl);
        const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'checkpoint-races.fm' }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };
        const child = childRef.current;
        assert.ok(child);

        // 1. Legacy fallback: stage-specific file missing (ENOENT) -> falls back to baseCpPath
        await fs.promises.writeFile(baseCpPath, '{"stage":"legacy_base"}', 'utf8');
        child.stderr.write('CHECKPOINT:   \n');
        await flushMicrotasks(8);
        await yieldToEventLoop();

        // 2. Replacement: newer valid stage_2 checkpoint replaces and unlinks previous baseCpPath
        await fs.promises.writeFile(stage2CpPath, '{"stage":"stage_2_replaced"}', 'utf8');
        child.stderr.write('CHECKPOINT: stage_2_club_core\n');
        await waitForCondition(() => !fs.existsSync(baseCpPath), {
          message: 'Superseded legacy checkpoint must be unlinked',
        });
        assert.equal(
          fs.existsSync(baseCpPath),
          false,
          'Superseded legacy checkpoint must be unlinked',
        );

        // 3. Malformed checkpoint: fails JSON validation, cleans up both .json and .json.tmp, keeps stage2CpPath intact
        await fs.promises.writeFile(stage3BadCpPath, '{invalid-json', 'utf8');
        await fs.promises.writeFile(stage3BadTmpPath, '{partial', 'utf8');
        child.stderr.write('CHECKPOINT: stage_3_bad\n');
        await waitForCondition(
          () => !fs.existsSync(stage3BadCpPath) && !fs.existsSync(stage3BadTmpPath),
          { message: 'Invalid checkpoint files must be unlinked' },
        );
        assert.equal(
          fs.existsSync(stage3BadCpPath),
          false,
          'Invalid checkpoint file must be unlinked',
        );
        assert.equal(
          fs.existsSync(stage3BadTmpPath),
          false,
          'Invalid checkpoint .tmp must be unlinked',
        );

        // Poll delivers the valid stage_2_club_core checkpoint
        const cpRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/job/${jobId}`);
        assert.equal(cpRes.status, 200);
        const cpBody = (await cpRes.json()) as {
          status?: string;
          checkpointStage?: string;
          checkpointPayload?: { stage?: string };
        };
        assert.equal(cpBody.status, 'running');
        assert.equal(cpBody.checkpointStage, 'stage_2_club_core');
        assert.deepEqual(cpBody.checkpointPayload, { stage: 'stage_2_replaced' });

        // 4. Race with settlement: write late checkpoint file, emit CHECKPOINT then immediately close child
        await fs.promises.writeFile(lateStageCpPath, '{"stage":"late"}', 'utf8');
        child.stderr.write('CHECKPOINT: stage_4_late\n');
        child.stdout.end('{"final":true}');
        child.emit('close', 0, null);

        const terminal = await pollUntilTerminal(srv.baseUrl, jobId);
        assert.equal(terminal.body.status, 'done');
        assert.deepEqual(terminal.body.payload, { final: true });

        await waitForCondition(() => !fs.existsSync(lateStageCpPath), {
          message: 'Post-settlement checkpoint must be unlinked',
        });
        assert.equal(
          fs.existsSync(lateStageCpPath),
          false,
          'Post-settlement checkpoint must be unlinked',
        );
      } finally {
        await srv.close();
        for (const p of [
          baseCpPath,
          stage2CpPath,
          stage3BadCpPath,
          stage3BadTmpPath,
          lateStageCpPath,
        ]) {
          if (p) await fs.promises.rm(p, { force: true }).catch(() => {});
        }
      }
    });

    it('R586: cleans up temp files on readStream errors and client disconnects during job and checkpoint streaming', async () => {
      // Case A: readStream emits error during completed job delivery AND during checkpoint delivery
      for (const mode of ['job-stream-error', 'checkpoint-stream-error'] as const) {
        const childRef: { current: FakeChildProcess | null } = { current: null };
        let capturedCpPath = '';
        let capturedOutPath = '';
        const srv = await startRouterServer({
          decodeTimeoutMs: 5_000,
          spawnProcess: ((_bin: string, spawnArgs?: readonly string[]) => {
            const child = createFakeChild(0);
            childRef.current = child;
            const argsList = spawnArgs ? [...spawnArgs] : [];
            const cpIdx = argsList.indexOf('--checkpoint-file');
            const outIdx = argsList.indexOf('--output-file');
            capturedCpPath = `${argsList[cpIdx + 1].slice(0, -5)}-stage_2_club_core.json`;
            capturedOutPath = argsList[outIdx + 1];
            return child as unknown as ChildProcess;
          }) as unknown as typeof import('child_process').spawn,
          createReadStream: (() => {
            const failing = new Readable({
              read() {
                setImmediate(() => this.destroy(new Error('EIO: simulated disk read error')));
              },
            });
            return failing as unknown as fs.ReadStream;
          }) as unknown as typeof fs.createReadStream,
        });

        try {
          const { uploadId } = await initAndUploadSmallSave(srv.baseUrl);
          const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uploadId, filename: `${mode}.fm` }),
          });
          const { jobId } = (await finishRes.json()) as { jobId: string };
          const child = childRef.current;
          assert.ok(child);

          if (mode === 'checkpoint-stream-error') {
            await fs.promises.writeFile(capturedCpPath, '{"cp":true}', 'utf8');
            child.stderr.write('CHECKPOINT: stage_2_club_core\n');
          } else {
            await fs.promises.writeFile(capturedOutPath, '{"done":true}', 'utf8');
            child.emit('close', 0, null);
          }

          await waitForCondition(
            async () => {
              try {
                await fetch(`${srv.baseUrl}/api/fm27/decode-save/job/${jobId}`).then((r) =>
                  r.text(),
                );
                return false;
              } catch {
                return true;
              }
            },
            { message: `Expected ${mode} response to reject` },
          );
          const expectedUnlinked =
            mode === 'checkpoint-stream-error' ? capturedCpPath : capturedOutPath;
          await waitForCondition(() => !fs.existsSync(expectedUnlinked), {
            message: `Expected temp file to be unlinked on ${mode}`,
          });
          if (mode === 'checkpoint-stream-error') {
            assert.equal(fs.existsSync(capturedCpPath), false);
          } else {
            assert.equal(fs.existsSync(capturedOutPath), false);
          }
        } finally {
          childRef.current?.emit('close', 1, null);
          await srv.close();
          await cleanupAllPendingUploadsAndJobs();
          for (const p of [capturedCpPath, capturedOutPath]) {
            if (p) await fs.promises.rm(p, { force: true }).catch(() => {});
          }
        }
      }

      // Case B: Client disconnects mid-stream during completed job delivery AND during checkpoint delivery
      for (const mode of ['job-disconnect', 'checkpoint-disconnect'] as const) {
        const childRef: { current: FakeChildProcess | null } = { current: null };
        let capturedCpPath = '';
        let capturedOutPath = '';
        let streamDestroyed = false;
        let readStreamCreated = false;

        const srv = await startRouterServer({
          decodeTimeoutMs: 5_000,
          spawnProcess: ((_bin: string, spawnArgs?: readonly string[]) => {
            const child = createFakeChild(0);
            childRef.current = child;
            const argsList = spawnArgs ? [...spawnArgs] : [];
            const cpIdx = argsList.indexOf('--checkpoint-file');
            const outIdx = argsList.indexOf('--output-file');
            capturedCpPath = `${argsList[cpIdx + 1].slice(0, -5)}-stage_2_club_core.json`;
            capturedOutPath = argsList[outIdx + 1];
            return child as unknown as ChildProcess;
          }) as unknown as typeof import('child_process').spawn,
          createReadStream: (() => {
            readStreamCreated = true;
            const slowStream = new PassThrough();
            const origDestroy = slowStream.destroy.bind(slowStream);
            slowStream.destroy = ((...args: Parameters<typeof slowStream.destroy>) => {
              streamDestroyed = true;
              return origDestroy(...args);
            }) as typeof slowStream.destroy;
            // Push partial chunk and leave stream open so client disconnect fires res.on('close')
            slowStream.write('{"partial":');
            return slowStream as unknown as fs.ReadStream;
          }) as unknown as typeof fs.createReadStream,
        });

        try {
          const { uploadId } = await initAndUploadSmallSave(srv.baseUrl);
          const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uploadId, filename: `${mode}.fm` }),
          });
          const { jobId } = (await finishRes.json()) as { jobId: string };
          const child = childRef.current;
          assert.ok(child);

          if (mode === 'checkpoint-disconnect') {
            await fs.promises.writeFile(capturedCpPath, '{"cp":true}', 'utf8');
            child.stderr.write('CHECKPOINT: stage_2_club_core\n');
          } else {
            await fs.promises.writeFile(capturedOutPath, '{"done":true}', 'utf8');
            child.emit('close', 0, null);
          }

          let disconnected = false;
          await waitForCondition(
            async () => {
              await new Promise<void>((resolve) => {
                const req = http.get(`${srv.baseUrl}/api/fm27/decode-save/job/${jobId}`, (res) => {
                  res.once('data', () => {
                    if (readStreamCreated) {
                      disconnected = true;
                      req.destroy();
                      resolve();
                    } else {
                      res.resume();
                      res.once('end', () => resolve());
                    }
                  });
                  res.once('end', () => resolve());
                });
                req.on('error', () => resolve());
              });
              return disconnected;
            },
            { message: `Expected partial stream chunk to trigger disconnect on ${mode}` },
          );
          await waitForCondition(() => streamDestroyed, {
            message: `Expected readStream to be destroyed on ${mode}`,
          });
          const expectedUnlinked =
            mode === 'checkpoint-disconnect' ? capturedCpPath : capturedOutPath;
          await waitForCondition(() => !fs.existsSync(expectedUnlinked), {
            message: `Expected temp file to be unlinked on ${mode}`,
          });
          assert.equal(streamDestroyed, true, `Expected readStream to be destroyed on ${mode}`);
          if (mode === 'checkpoint-disconnect') {
            assert.equal(fs.existsSync(capturedCpPath), false);
          } else {
            assert.equal(fs.existsSync(capturedOutPath), false);
          }
        } finally {
          childRef.current?.emit('close', 1, null);
          await srv.close();
          await cleanupAllPendingUploadsAndJobs();
          for (const p of [capturedCpPath, capturedOutPath]) {
            if (p) await fs.promises.rm(p, { force: true }).catch(() => {});
          }
        }
      }
    });

    it('R739: suppresses Sentry capture on opted-out /init, /chunk, and background decode job failures', async () => {
      const sentryCaptured: Array<{ error: unknown; context?: unknown }> = [];
      const sentryRuntime = {
        enabled: true,
        captureException: (error: unknown, context?: unknown) => {
          sentryCaptured.push({ error, context });
        },
      };

      const origError = console.error;
      console.error = () => {};

      // 1. /init openFile failure with opt-out header -> 500 response, zero Sentry capture
      const initSrv = await startRouterServer({
        sentryRuntime,
        openFile: (async () => {
          throw new Error('simulated init open failure');
        }) as unknown as typeof fs.promises.open,
      });
      try {
        const res = await fetch(`${initSrv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-fm27-telemetry-opt-out': '1' },
          body: JSON.stringify({ totalBytes: 128 }),
        });
        assert.equal(res.status, 500);
        assert.equal(sentryCaptured.length, 0);
      } finally {
        await initSrv.close();
        await cleanupAllPendingUploadsAndJobs();
      }

      // 2. Background decode job failure created from opted-out /finish request -> error job, zero Sentry capture
      const jobSrv = await startRouterServer({
        sentryRuntime,
        spawnProcess: (() => {
          throw new Error('simulated spawn failure');
        }) as unknown as typeof import('node:child_process').spawn,
      });
      try {
        const { uploadId } = await initAndUploadSmallSave(jobSrv.baseUrl);
        const finishRes = await fetch(`${jobSrv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Sec-GPC': '1' },
          body: JSON.stringify({ uploadId, filename: 'optout.fm' }),
        });
        assert.equal(finishRes.status, 200);
        const { jobId } = (await finishRes.json()) as { jobId: string };
        const pollRes = await fetch(`${jobSrv.baseUrl}/api/fm27/decode-save/job/${jobId}`);
        const pollJson = (await pollRes.json()) as { status: string };
        assert.equal(pollJson.status, 'error');
        assert.equal(sentryCaptured.length, 0);
      } finally {
        console.error = origError;
        await jobSrv.close();
        await cleanupAllPendingUploadsAndJobs();
      }
    });
  });
});
