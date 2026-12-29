import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import {
  cleanupAllPendingUploadsAndJobs,
  computeCoveredBytes,
  createFmDecodeRouter,
  isContiguousRangeCovered,
  killDecodeProcessTree,
  mergeByteRanges,
  sweepOrphanedTempUploads,
} from './routes/fmDecodeRoutes.ts';
import { PERFORMANCE_BUDGETS } from '../src/utils/performanceBudget.ts';
import { createDeferred, waitForCondition, yieldToEventLoop } from '../src/testUtils/asyncSync.ts';

function toMb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function assertMemoryBudget(mem: { peakRssMb: number; peakHeapUsedMb: number }): void {
  const { peakRssMb, peakHeapUsedMb } = PERFORMANCE_BUDGETS.serverDecode;
  assert.ok(
    mem.peakRssMb <= peakRssMb,
    `peak RSS ${mem.peakRssMb} MB exceeds the ${peakRssMb} MB decode budget`,
  );
  assert.ok(
    mem.peakHeapUsedMb <= peakHeapUsedMb,
    `peak heap ${mem.peakHeapUsedMb} MB exceeds the ${peakHeapUsedMb} MB decode budget`,
  );
}

function createMemoryTracker() {
  let peakRss = 0;
  let peakHeapUsed = 0;
  const sample = () => {
    const m = process.memoryUsage();
    if (m.rss > peakRss) peakRss = m.rss;
    if (m.heapUsed > peakHeapUsed) peakHeapUsed = m.heapUsed;
    return m;
  };
  sample();
  return {
    sample,
    report: () => ({
      peakRssMb: toMb(peakRss),
      peakHeapUsedMb: toMb(peakHeapUsed),
    }),
  };
}

async function startDecodeServer(mapperPath: string) {
  const app = express();
  app.use(
    '/api',
    createFmDecodeRouter({
      mapperPath,
      detectRuntime: async () => ({
        available: true,
        pythonBin: 'python3',
        pythonVersion: '3.12.0',
        fmsaveVersion: '0.14.3-stress',
        checkedAtMs: Date.now(),
      }),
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

async function waitForJobTerminal(baseUrl: string, jobId: string) {
  let checkpointStage: string | null = null;
  let checkpointSeen = false;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/api/fm27/decode-save/job/${jobId}`);
    const body = (await res.json()) as {
      status?: string;
      progress?: string;
      payload?: Record<string, unknown>;
      checkpointStage?: string;
      checkpointPayload?: Record<string, unknown>;
      error?: string;
      errorCode?: string;
      serverDecodeAvailable?: boolean;
      serverStageTimingsMs?: Record<string, number>;
    };
    if (body.status === 'running' && body.checkpointPayload) {
      checkpointSeen = true;
      checkpointStage = body.checkpointStage || null;
    }
    if (body.status === 'done' || body.status === 'error') {
      return { httpStatus: res.status, body, checkpointSeen, checkpointStage };
    }
    await yieldToEventLoop();
  }
  throw new Error(`Timed out waiting for decode job ${jobId}`);
}

describe('Phase 4 server decode stress, idempotent chunking & 512 MB RAM safety', () => {
  const tempScripts: string[] = [];

  afterEach(async () => {
    await cleanupAllPendingUploadsAndJobs();
    for (const p of tempScripts.splice(0)) {
      await fs.promises.unlink(p).catch(() => {});
    }
  });

  it('merges overlapping/retried byte ranges without double-counting and detects holes', () => {
    const merged = mergeByteRanges([
      { offset: 8, length: 4 },
      { offset: 0, length: 4 },
      { offset: 2, length: 4 }, // overlaps [0,4) -> extends to [0,6)
      { offset: 0, length: 4 }, // duplicate retry
      { offset: 6, length: 2 }, // bridges [0,6) and [8,12)
    ]);
    assert.deepEqual(merged, [{ offset: 0, length: 12 }]);
    assert.equal(computeCoveredBytes(merged), 12);
    assert.equal(isContiguousRangeCovered(merged, 12), true);

    // Hole at [6, 8) must fail contiguous coverage even if extra overlapping bytes arrived
    const withHole = mergeByteRanges([
      { offset: 0, length: 6 },
      { offset: 2, length: 4 },
      { offset: 8, length: 4 },
    ]);
    assert.equal(computeCoveredBytes(withHole), 10);
    assert.equal(isContiguousRangeCovered(withHole, 12), false);
  });

  it('handles synthetic 24 MB parallel chunked upload with retries, overlaps, length checks, abort cleanup & byte-for-byte SHA-256 match', async () => {
    const tracker = createMemoryTracker();
    const t0 = performance.now();

    // Mock Python mapper that hashes the uploaded .fm save and returns a compact JSON object
    const mockMapperPath = path.join(os.tmpdir(), `fm27-stress-hash-${crypto.randomUUID()}.py`);
    tempScripts.push(mockMapperPath);
    await fs.promises.writeFile(
      mockMapperPath,
      [
        'import argparse, hashlib, json, os, sys',
        'p = argparse.ArgumentParser()',
        'p.add_argument("--file", required=True)',
        'p.add_argument("--scope", default="club_only")',
        'p.add_argument("--fast-sync", default="0")',
        'p.add_argument("--filename", default="stress.fm")',
        'p.add_argument("--checkpoint-file", default="")',
        'p.add_argument("--output-file", default="")',
        'p.add_argument("--club-hint", default="")',
        'args = p.parse_args()',
        'h = hashlib.sha256()',
        'total = 0',
        'with open(args.file, "rb") as f:',
        '    while True:',
        '        b = f.read(1024 * 1024)',
        '        if not b: break',
        '        total += len(b)',
        '        h.update(b)',
        'print("PROGRESS: Verified upload hash", file=sys.stderr, flush=True)',
        'payload = json.dumps({"ok": True, "size": total, "sha256": h.hexdigest(), "filename": args.filename})',
        'if args.output_file:',
        '    with open(args.output_file, "w", encoding="utf-8") as out_f:',
        '        out_f.write(payload)',
        'else:',
        '    print(payload)',
      ].join('\n'),
      'utf8',
    );

    const srv = await startDecodeServer(mockMapperPath);
    try {
      // 1. Verify mid-upload abort + DELETE cleans up temp file deterministically
      const abortInit = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes: 4 * 1024 * 1024 }),
      });
      assert.equal(abortInit.status, 200);
      const { uploadId: abortedId } = (await abortInit.json()) as { uploadId: string };
      const abortChunkRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/chunk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-fm-upload-id': abortedId,
          'x-fm-chunk-offset': '0',
          'x-fm-chunk-length': String(1024 * 1024),
        },
        body: Buffer.alloc(1024 * 1024, 0x2a),
      });
      assert.equal(abortChunkRes.status, 200);
      const abortFilePath = path.resolve(os.tmpdir(), `fm27-save-${abortedId}.fm`);
      assert.equal(fs.existsSync(abortFilePath), true);

      const delRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/upload/${abortedId}`, {
        method: 'DELETE',
      });
      assert.equal(delRes.status, 200);
      assert.equal(fs.existsSync(abortFilePath), false, 'DELETE must unlink aborted upload file');

      // 2. Synthetic 24 MB upload (12 x 2 MB chunks) with 4-way concurrency + simulated duplicate/overlapping retries
      const TOTAL_BYTES = 24 * 1024 * 1024;
      const CHUNK_BYTES = 2 * 1024 * 1024;
      const chunkCount = TOTAL_BYTES / CHUNK_BYTES;
      const expectedHasher = crypto.createHash('sha256');
      const chunkBuffers: Array<Uint8Array<ArrayBuffer>> = [];
      for (let i = 0; i < chunkCount; i++) {
        const ab = new ArrayBuffer(CHUNK_BYTES);
        const view = new Uint8Array(ab);
        view.fill((i * 31 + 7) & 0xff);
        new DataView(ab).setUint32(0, i, false);
        expectedHasher.update(view);
        chunkBuffers.push(view);
      }
      const expectedSha256 = expectedHasher.digest('hex');
      tracker.sample();

      const initRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes: TOTAL_BYTES }),
      });
      assert.equal(initRes.status, 200);
      const { uploadId } = (await initRes.json()) as { uploadId: string };

      // Mismatched x-fm-chunk-length must be rejected cleanly with HTTP 400
      const mismatchRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/chunk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-fm-upload-id': uploadId,
          'x-fm-chunk-offset': '0',
          'x-fm-chunk-length': String(CHUNK_BYTES + 10),
        },
        body: chunkBuffers[0],
      });
      assert.equal(mismatchRes.status, 400);

      // Build out-of-order upload queue including duplicate retries on chunks 0, 3, and 7
      const uploadOrder = [11, 0, 5, 3, 2, 0, 8, 7, 1, 3, 4, 6, 9, 10, 7];
      let cursor = 0;
      const runWorker = async () => {
        while (true) {
          const idx = cursor++;
          if (idx >= uploadOrder.length) return;
          const chunkIdx = uploadOrder[idx];
          const offset = chunkIdx * CHUNK_BYTES;
          const buf = chunkBuffers[chunkIdx];
          const res = await fetch(`${srv.baseUrl}/api/fm27/decode-save/chunk`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'x-fm-upload-id': uploadId,
              'x-fm-chunk-offset': String(offset),
              'x-fm-chunk-length': String(buf.byteLength),
            },
            body: buf,
          });
          assert.equal(res.status, 200);
          tracker.sample();
        }
      };
      await Promise.all([runWorker(), runWorker(), runWorker(), runWorker()]);

      // Overlapping partial re-send across chunk boundary [1MB .. 3MB) must keep bytesReceived === TOTAL_BYTES
      const overlapSlice = new Uint8Array(new ArrayBuffer(2 * 1024 * 1024));
      overlapSlice.set(chunkBuffers[0].subarray(1024 * 1024), 0);
      overlapSlice.set(chunkBuffers[1].subarray(0, 1024 * 1024), 1024 * 1024);
      const overlapRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/chunk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-fm-upload-id': uploadId,
          'x-fm-chunk-offset': String(1024 * 1024),
          'x-fm-chunk-length': String(overlapSlice.byteLength),
        },
        body: overlapSlice,
      });
      assert.equal(overlapRes.status, 200);
      const overlapJson = (await overlapRes.json()) as { bytesReceived: number };
      assert.equal(
        overlapJson.bytesReceived,
        TOTAL_BYTES,
        'overlapping retry must never double-count bytesReceived',
      );

      // Release test-side buffers before finalize so memory sample reflects server decode
      chunkBuffers.length = 0;

      const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId, filename: 'stress-24mb.fm' }),
      });
      assert.equal(finishRes.status, 200);
      const { jobId } = (await finishRes.json()) as { jobId: string };

      const terminal = await waitForJobTerminal(srv.baseUrl, jobId);
      tracker.sample();
      assert.equal(terminal.httpStatus, 200);
      assert.equal(terminal.body.status, 'done');
      assert.equal(terminal.body.payload?.size, TOTAL_BYTES);
      assert.equal(terminal.body.payload?.sha256, expectedSha256);
      assert.ok(
        typeof terminal.body.serverStageTimingsMs?.jobToDoneMs === 'number',
        'server decode response must include stage timings for profiling',
      );
      assert.ok(
        typeof terminal.body.serverStageTimingsMs?.jobToSpawnMs === 'number',
        'server decode response must include the spawn stage',
      );

      // Deterministic cleanup verification: input .fm and output .json must be gone
      await waitForCondition(
        () =>
          !fs.existsSync(path.resolve(os.tmpdir(), `fm27-save-${uploadId}.fm`)) &&
          !fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)),
        { message: 'Expected input .fm and output .json temp files to be unlinked' },
      );
      assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-save-${uploadId}.fm`)), false);
      assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);

      const elapsedMs = Math.round(performance.now() - t0);
      const mem = tracker.report();
      console.log(
        `[Phase 4 Stress] 24 MB Upload + Retries/Overlaps: ${elapsedMs}ms | peakRSS=${mem.peakRssMb} MB | peakHeapUsed=${mem.peakHeapUsedMb} MB`,
      );
      assertMemoryBudget(mem);
    } finally {
      await srv.close();
    }
  });

  it('streams a 12 MB Python JSON payload via disk without V8 object-tree amplification, delivers Stage 2 checkpoint, enforces single-job lock, and deletes temp files', async () => {
    const tracker = createMemoryTracker();
    const t0 = performance.now();

    const mockMapperPath = path.join(os.tmpdir(), `fm27-stress-12mb-out-${crypto.randomUUID()}.py`);
    tempScripts.push(mockMapperPath);
    await fs.promises.writeFile(
      mockMapperPath,
      [
        'import argparse, json, sys, time',
        'p = argparse.ArgumentParser()',
        'p.add_argument("--file", required=True)',
        'p.add_argument("--scope", default="club_only")',
        'p.add_argument("--fast-sync", default="0")',
        'p.add_argument("--filename", default="big.fm")',
        'p.add_argument("--checkpoint-file", default="")',
        'p.add_argument("--output-file", default="")',
        'p.add_argument("--club-hint", default="")',
        'args = p.parse_args()',
        'if args.checkpoint_file:',
        '    cp_path = args.checkpoint_file[:-5] + "-stage_2_club_core.json"',
        '    with open(cp_path, "w", encoding="utf-8") as f:',
        '        json.dump({"meta": {"clubName": "Stress United"}, "players": [{"uid": 1, "name": "Test Player"}]}, f)',
        '    print("CHECKPOINT: stage_2_club_core", file=sys.stderr, flush=True)',
        'print("PROGRESS: Streaming 12 MB decoded JSON", file=sys.stderr, flush=True)',
        'time.sleep(0.18)',
        'blob = "x" * 1024',
        'out_fh = open(args.output_file, "w", encoding="utf-8") if args.output_file else sys.stdout',
        'out_fh.write("{\\"meta\\":{\\"clubName\\":\\"Stress United\\"},\\"blocks\\":[")',
        'count = 12000',
        'for i in range(count):',
        '    if i > 0: out_fh.write(",")',
        '    out_fh.write(f"\\"{blob}\\"")',
        'out_fh.write("]}")',
        'out_fh.flush()',
        'if args.output_file: out_fh.close()',
      ].join('\n'),
      'utf8',
    );

    const srv = await startDecodeServer(mockMapperPath);
    try {
      const initRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes: 16 }),
      });
      const { uploadId } = (await initRes.json()) as { uploadId: string };
      await fetch(`${srv.baseUrl}/api/fm27/decode-save/chunk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-fm-upload-id': uploadId,
          'x-fm-chunk-offset': '0',
          'x-fm-chunk-length': '16',
        },
        body: Buffer.alloc(16, 0x42),
      });

      const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId, filename: 'big-12mb-out.fm' }),
      });
      assert.equal(finishRes.status, 200);
      const { jobId } = (await finishRes.json()) as { jobId: string };

      // Single-concurrent-job lock: second /init while job is running must return 503
      const lockedInitRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes: 16 }),
      });
      assert.equal(lockedInitRes.status, 503);

      const terminal = await waitForJobTerminal(srv.baseUrl, jobId);
      tracker.sample();
      assert.equal(terminal.httpStatus, 200);
      assert.equal(terminal.checkpointSeen, true, 'Stage 2 checkpoint must be delivered');
      assert.equal(terminal.checkpointStage, 'stage_2_club_core');
      assert.equal(terminal.body.status, 'done');
      const blocks = terminal.body.payload?.blocks as string[] | undefined;
      assert.equal(blocks?.length, 12_000);

      // Output temp file must be deleted cleanly after streaming finishes
      await waitForCondition(
        () => !fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)),
        { message: 'Expected output temp file to be deleted after streaming finishes' },
      );
      assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);

      const elapsedMs = Math.round(performance.now() - t0);
      const mem = tracker.report();
      console.log(
        `[Phase 4 Stress] 12 MB Python->Node Streaming Handoff: ${elapsedMs}ms | peakRSS=${mem.peakRssMb} MB | peakHeapUsed=${mem.peakHeapUsedMb} MB`,
      );
      assertMemoryBudget(mem);
    } finally {
      await srv.close();
    }
  });

  it('surfaces HTTP 507 SERVER_OOM on exit 137, rejects malformed JSON, and sweeps orphaned fm27-out files', async () => {
    // 1. OOM exit 137 -> HTTP 507
    const oomScript = path.join(os.tmpdir(), `fm27-stress-oom-${crypto.randomUUID()}.py`);
    tempScripts.push(oomScript);
    await fs.promises.writeFile(oomScript, 'import sys\nsys.exit(137)\n', 'utf8');

    const oomSrv = await startDecodeServer(oomScript);
    try {
      const initRes = await fetch(`${oomSrv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes: 8 }),
      });
      const { uploadId } = (await initRes.json()) as { uploadId: string };
      await fetch(`${oomSrv.baseUrl}/api/fm27/decode-save/chunk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-fm-upload-id': uploadId,
          'x-fm-chunk-offset': '0',
        },
        body: Buffer.alloc(8, 0x01),
      });
      const finishRes = await fetch(`${oomSrv.baseUrl}/api/fm27/decode-save/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId }),
      });
      const { jobId } = (await finishRes.json()) as { jobId: string };
      const terminal = await waitForJobTerminal(oomSrv.baseUrl, jobId);
      assert.equal(terminal.httpStatus, 507);
      assert.equal(terminal.body.errorCode, 'SERVER_OOM');
      assert.equal(terminal.body.serverDecodeAvailable, false);
      assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);
    } finally {
      await oomSrv.close();
    }

    // 2. Malformed JSON -> error status & temp output cleanup
    const badJsonScript = path.join(os.tmpdir(), `fm27-stress-bad-${crypto.randomUUID()}.py`);
    tempScripts.push(badJsonScript);
    await fs.promises.writeFile(
      badJsonScript,
      'import sys\nsys.stdout.write("{not-valid-json")\n',
      'utf8',
    );

    const badSrv = await startDecodeServer(badJsonScript);
    try {
      const initRes = await fetch(`${badSrv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes: 8 }),
      });
      const { uploadId } = (await initRes.json()) as { uploadId: string };
      await fetch(`${badSrv.baseUrl}/api/fm27/decode-save/chunk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-fm-upload-id': uploadId,
          'x-fm-chunk-offset': '0',
        },
        body: Buffer.alloc(8, 0x01),
      });
      const finishRes = await fetch(`${badSrv.baseUrl}/api/fm27/decode-save/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId }),
      });
      const { jobId } = (await finishRes.json()) as { jobId: string };
      const terminal = await waitForJobTerminal(badSrv.baseUrl, jobId);
      assert.equal(terminal.body.status, 'error');
      assert.match(String(terminal.body.error || ''), /Failed to parse decoded save JSON/i);
      assert.equal(fs.existsSync(path.resolve(os.tmpdir(), `fm27-out-${jobId}.json`)), false);
    } finally {
      await badSrv.close();
    }

    // 3. Orphan output temp file sweep
    const orphanOut = path.resolve(os.tmpdir(), `fm27-out-${crypto.randomUUID()}.json`);
    await fs.promises.writeFile(orphanOut, '{"orphan":true}', 'utf8');
    const past = new Date(Date.now() - 5_000);
    await fs.promises.utimes(orphanOut, past, past);
    const removed = await sweepOrphanedTempUploads(1_000);
    assert.ok(removed >= 1);
    assert.equal(fs.existsSync(orphanOut), false);
  });

  it('streams a 10 MB Stage 2 checkpoint from disk without blocking the event loop or exceeding heap budget, and cleans up all temp files', async () => {
    const tracker = createMemoryTracker();
    const t0 = performance.now();

    const PLAYER_COUNT = 10_000;
    const BIO_LEN = 960;
    const mockMapperPath = path.join(os.tmpdir(), `fm27-stress-10mb-cp-${crypto.randomUUID()}.py`);
    tempScripts.push(mockMapperPath);
    await fs.promises.writeFile(
      mockMapperPath,
      [
        'import argparse, json, sys, time',
        'p = argparse.ArgumentParser()',
        'p.add_argument("--file", required=True)',
        'p.add_argument("--scope", default="club_only")',
        'p.add_argument("--fast-sync", default="0")',
        'p.add_argument("--filename", default="big-cp.fm")',
        'p.add_argument("--checkpoint-file", default="")',
        'p.add_argument("--output-file", default="")',
        'p.add_argument("--club-hint", default="")',
        'args = p.parse_args()',
        `bio = "p" * ${BIO_LEN}`,
        'if args.checkpoint_file:',
        '    cp_path = args.checkpoint_file[:-5] + "-stage_2_club_core.json"',
        '    with open(cp_path, "w", encoding="utf-8") as f:',
        '        f.write(\'{"meta":{"clubName":"Checkpoint FC"},"players":[\')',
        `        for i in range(${PLAYER_COUNT}):`,
        '            if i > 0: f.write(",")',
        '            f.write(\'{"uid":\' + str(i + 1) + \',"name":"Player \' + str(i + 1) + \'","bio":"\' + bio + \'"}\')',
        '        f.write("]}")',
        '    print("CHECKPOINT: stage_2_club_core", file=sys.stderr, flush=True)',
        'print("PROGRESS: Stage 2 checkpoint written", file=sys.stderr, flush=True)',
        'time.sleep(0.5)',
        'sys.stdout.write(json.dumps({"meta": {"clubName": "Checkpoint FC"}, "final": True}))',
        'sys.stdout.flush()',
      ].join('\n'),
      'utf8',
    );

    const srv = await startDecodeServer(mockMapperPath);
    try {
      const initRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes: 16 }),
      });
      assert.equal(initRes.status, 200);
      const { uploadId } = (await initRes.json()) as { uploadId: string };
      const chunkRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/chunk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-fm-upload-id': uploadId,
          'x-fm-chunk-offset': '0',
          'x-fm-chunk-length': '16',
        },
        body: Buffer.alloc(16, 0x55),
      });
      assert.equal(chunkRes.status, 200);

      // Periodic 10 ms timer measuring max event-loop lag during checkpoint ingestion & streaming
      let maxEventLoopLagMs = 0;
      let lastTick = performance.now();
      let nextLagTick = createDeferred();
      const lagTimer = setInterval(() => {
        const now = performance.now();
        const lag = Math.max(0, now - lastTick - 10);
        if (lag > maxEventLoopLagMs) maxEventLoopLagMs = lag;
        lastTick = now;
        tracker.sample();
        nextLagTick.resolve();
        nextLagTick = createDeferred();
      }, 10);

      let checkpointRawBuf: Buffer | null = null;
      let checkpointDeliveryCount = 0;
      let finalBody: { status?: string; payload?: Record<string, unknown> } | null = null;
      let jobId = '';
      let memAtDelivery = tracker.report();

      try {
        const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, filename: 'big-10mb-cp.fm' }),
        });
        assert.equal(finishRes.status, 200);
        ({ jobId } = (await finishRes.json()) as { jobId: string });

        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline) {
          const res = await fetch(`${srv.baseUrl}/api/fm27/decode-save/job/${jobId}`);
          assert.equal(res.status, 200);
          // Read response as raw bytes without calling JSON.parse while lag monitor is active
          const rawBuf = Buffer.from(await res.arrayBuffer());
          tracker.sample();
          if (rawBuf.byteLength > 1024 * 1024) {
            checkpointDeliveryCount += 1;
            checkpointRawBuf = rawBuf;
            memAtDelivery = tracker.report();
            clearInterval(lagTimer);
          } else {
            const smallBody = JSON.parse(rawBuf.toString('utf8')) as {
              status?: string;
              payload?: Record<string, unknown>;
            };
            if (smallBody.status === 'done' || smallBody.status === 'error') {
              finalBody = smallBody;
              break;
            }
          }
          if (checkpointDeliveryCount === 0) {
            await nextLagTick.promise;
          } else {
            await yieldToEventLoop();
          }
        }
      } finally {
        clearInterval(lagTimer);
      }

      assert.equal(checkpointDeliveryCount, 1, 'Stage 2 checkpoint must be delivered exactly once');
      assert.ok(checkpointRawBuf, '10 MB checkpoint response buffer must be received');
      assert.equal(finalBody?.status, 'done');
      assert.equal(finalBody?.payload?.final, true);

      // Verify delivered checkpoint JSON parses identically to the generated payload
      const parsedCp = JSON.parse(checkpointRawBuf.toString('utf8')) as {
        status: string;
        checkpointStage: string;
        checkpointPayload: {
          meta: { clubName: string };
          players: Array<{ uid: number; name: string; bio: string }>;
        };
      };
      assert.equal(parsedCp.status, 'running');
      assert.equal(parsedCp.checkpointStage, 'stage_2_club_core');
      assert.equal(parsedCp.checkpointPayload.meta.clubName, 'Checkpoint FC');
      assert.equal(parsedCp.checkpointPayload.players.length, PLAYER_COUNT);
      assert.equal(parsedCp.checkpointPayload.players[0].uid, 1);
      assert.equal(parsedCp.checkpointPayload.players[0].name, 'Player 1');
      assert.equal(parsedCp.checkpointPayload.players[0].bio.length, BIO_LEN);
      assert.equal(parsedCp.checkpointPayload.players[PLAYER_COUNT - 1].uid, PLAYER_COUNT);
      assert.equal(
        parsedCp.checkpointPayload.players[PLAYER_COUNT - 1].name,
        `Player ${PLAYER_COUNT}`,
      );

      // All temp checkpoint and output files must be unlinked after delivery
      const tmpDir = path.resolve(os.tmpdir());
      await waitForCondition(
        () =>
          !fs.existsSync(path.resolve(tmpDir, `fm27-cp-${jobId}.json`)) &&
          !fs.existsSync(path.resolve(tmpDir, `fm27-cp-${jobId}.json.tmp`)) &&
          !fs.existsSync(path.resolve(tmpDir, `fm27-cp-${jobId}-stage_2_club_core.json`)) &&
          !fs.existsSync(path.resolve(tmpDir, `fm27-cp-${jobId}-stage_2_club_core.json.tmp`)) &&
          !fs.existsSync(path.resolve(tmpDir, `fm27-out-${jobId}.json`)),
        { message: 'Expected all temp checkpoint and output files to be unlinked after delivery' },
      );
      assert.equal(fs.existsSync(path.resolve(tmpDir, `fm27-cp-${jobId}.json`)), false);
      assert.equal(fs.existsSync(path.resolve(tmpDir, `fm27-cp-${jobId}.json.tmp`)), false);
      assert.equal(
        fs.existsSync(path.resolve(tmpDir, `fm27-cp-${jobId}-stage_2_club_core.json`)),
        false,
      );
      assert.equal(
        fs.existsSync(path.resolve(tmpDir, `fm27-cp-${jobId}-stage_2_club_core.json.tmp`)),
        false,
      );
      assert.equal(fs.existsSync(path.resolve(tmpDir, `fm27-out-${jobId}.json`)), false);

      const elapsedMs = Math.round(performance.now() - t0);
      console.log(
        `[Phase 4 Stress] 10 MB Stage 2 Checkpoint Streaming: ${elapsedMs}ms | peakRSS=${memAtDelivery.peakRssMb} MB | peakHeapUsed=${memAtDelivery.peakHeapUsedMb} MB | maxEventLoopLag=${maxEventLoopLagMs.toFixed(1)}ms`,
      );
      assertMemoryBudget(memAtDelivery);
      assert.ok(
        maxEventLoopLagMs < 120,
        `max event-loop lag ${maxEventLoopLagMs.toFixed(1)}ms exceeded 120ms threshold (synchronous JSON.parse regression?)`,
      );
    } finally {
      await srv.close();
    }
  });

  it('cleans up superseded, invalid, and client-aborted checkpoint temp files without leaking', async () => {
    // 1. Superseded + invalid checkpoints: stage 1 superseded by stage 2, stage 3 malformed (non-fatal)
    const edgeMapperPath = path.join(os.tmpdir(), `fm27-stress-cp-edge-${crypto.randomUUID()}.py`);
    tempScripts.push(edgeMapperPath);
    await fs.promises.writeFile(
      edgeMapperPath,
      [
        'import argparse, json, sys, time',
        'p = argparse.ArgumentParser()',
        'p.add_argument("--file", required=True)',
        'p.add_argument("--scope", default="club_only")',
        'p.add_argument("--fast-sync", default="0")',
        'p.add_argument("--filename", default="edge.fm")',
        'p.add_argument("--checkpoint-file", default="")',
        'p.add_argument("--output-file", default="")',
        'p.add_argument("--club-hint", default="")',
        'args = p.parse_args()',
        'base = args.checkpoint_file[:-5]',
        'with open(base + "-stage_1_old.json", "w", encoding="utf-8") as f:',
        '    json.dump({"stage": 1}, f)',
        'print("CHECKPOINT: stage_1_old", file=sys.stderr, flush=True)',
        'time.sleep(0.05)',
        'with open(base + "-stage_2_new.json", "w", encoding="utf-8") as f:',
        '    json.dump({"stage": 2}, f)',
        'print("CHECKPOINT: stage_2_new", file=sys.stderr, flush=True)',
        'time.sleep(0.05)',
        'with open(base + "-stage_3_bad.json", "w", encoding="utf-8") as f:',
        '    f.write("{broken-json")',
        'print("CHECKPOINT: stage_3_bad", file=sys.stderr, flush=True)',
        'time.sleep(0.6)',
        'sys.stdout.write(json.dumps({"ok": True}))',
        'sys.stdout.flush()',
      ].join('\n'),
      'utf8',
    );

    const srv = await startDecodeServer(edgeMapperPath);
    try {
      const initRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes: 8 }),
      });
      const { uploadId } = (await initRes.json()) as { uploadId: string };
      await fetch(`${srv.baseUrl}/api/fm27/decode-save/chunk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-fm-upload-id': uploadId,
          'x-fm-chunk-offset': '0',
        },
        body: Buffer.alloc(8, 0x01),
      });
      const finishRes = await fetch(`${srv.baseUrl}/api/fm27/decode-save/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId }),
      });
      const { jobId } = (await finishRes.json()) as { jobId: string };

      // Wait deterministically for stage_2_new to arrive and supersede stage_1_old (and stage_3_bad to be unlinked)
      const tmpDir = path.resolve(os.tmpdir());
      const stage1File = path.resolve(tmpDir, `fm27-cp-${jobId}-stage_1_old.json`);
      const stage2File = path.resolve(tmpDir, `fm27-cp-${jobId}-stage_2_new.json`);
      const stage3File = path.resolve(tmpDir, `fm27-cp-${jobId}-stage_3_bad.json`);
      const waitDeadline = Date.now() + 5_000;
      while (Date.now() < waitDeadline) {
        if (fs.existsSync(stage2File) && !fs.existsSync(stage1File) && !fs.existsSync(stage3File)) {
          break;
        }
        await yieldToEventLoop();
      }
      assert.equal(
        fs.existsSync(stage1File),
        false,
        'superseded stage_1_old checkpoint must be unlinked',
      );
      assert.equal(
        fs.existsSync(stage3File),
        false,
        'invalid stage_3_bad checkpoint must be unlinked',
      );

      const terminal = await waitForJobTerminal(srv.baseUrl, jobId);
      assert.equal(terminal.body.status, 'done');
      assert.equal(terminal.checkpointSeen, true);
      assert.equal(terminal.checkpointStage, 'stage_2_new');

      await waitForCondition(
        () =>
          !fs.existsSync(stage2File) &&
          !fs.existsSync(path.resolve(tmpDir, `fm27-out-${jobId}.json`)),
        { message: 'Expected stage2 and output temp files to be unlinked' },
      );
      assert.equal(fs.existsSync(stage2File), false);
      assert.equal(fs.existsSync(path.resolve(tmpDir, `fm27-out-${jobId}.json`)), false);
    } finally {
      await srv.close();
    }

    // 2. Client disconnect mid-stream unlinks checkpoint temp file cleanly
    const abortMapperPath = path.join(
      os.tmpdir(),
      `fm27-stress-cp-abort-${crypto.randomUUID()}.py`,
    );
    tempScripts.push(abortMapperPath);
    await fs.promises.writeFile(
      abortMapperPath,
      [
        'import argparse, json, sys, time',
        'p = argparse.ArgumentParser()',
        'p.add_argument("--file", required=True)',
        'p.add_argument("--scope", default="club_only")',
        'p.add_argument("--fast-sync", default="0")',
        'p.add_argument("--filename", default="abort.fm")',
        'p.add_argument("--checkpoint-file", default="")',
        'p.add_argument("--output-file", default="")',
        'p.add_argument("--club-hint", default="")',
        'args = p.parse_args()',
        'cp_path = args.checkpoint_file[:-5] + "-stage_2_club_core.json"',
        'with open(cp_path, "w", encoding="utf-8") as f:',
        '    f.write(\'{"pad":"\' + ("a" * (3 * 1024 * 1024)) + \'"}\')',
        'print("CHECKPOINT: stage_2_club_core", file=sys.stderr, flush=True)',
        'time.sleep(0.45)',
        'sys.stdout.write(json.dumps({"ok": True}))',
        'sys.stdout.flush()',
      ].join('\n'),
      'utf8',
    );

    const abortSrv = await startDecodeServer(abortMapperPath);
    try {
      const initRes = await fetch(`${abortSrv.baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes: 8 }),
      });
      const { uploadId } = (await initRes.json()) as { uploadId: string };
      await fetch(`${abortSrv.baseUrl}/api/fm27/decode-save/chunk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-fm-upload-id': uploadId,
          'x-fm-chunk-offset': '0',
        },
        body: Buffer.alloc(8, 0x01),
      });
      const finishRes = await fetch(`${abortSrv.baseUrl}/api/fm27/decode-save/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId }),
      });
      const { jobId } = (await finishRes.json()) as { jobId: string };

      // Poll until the checkpoint response starts streaming, then abort mid-stream
      let abortedCheckpoint = false;
      const abortDeadline = Date.now() + 10_000;
      while (!abortedCheckpoint && Date.now() < abortDeadline) {
        await new Promise<void>((resolve) => {
          const req = http.get(`${abortSrv.baseUrl}/api/fm27/decode-save/job/${jobId}`, (res) => {
            let buffered = '';
            res.on('data', (chunk: Buffer) => {
              if (abortedCheckpoint) return;
              buffered += chunk.toString('utf8', 0, Math.min(chunk.length, 256));
              if (buffered.includes('"checkpointPayload":')) {
                abortedCheckpoint = true;
                req.destroy();
                resolve();
              }
            });
            res.on('end', () => resolve());
            res.on('error', () => resolve());
          });
          req.on('error', () => resolve());
        });
        if (!abortedCheckpoint) {
          await yieldToEventLoop();
        }
      }
      assert.equal(abortedCheckpoint, true, 'must trigger and abort checkpoint stream mid-flight');

      const cpFile = path.resolve(os.tmpdir(), `fm27-cp-${jobId}-stage_2_club_core.json`);
      await waitForCondition(() => !fs.existsSync(cpFile), {
        message: 'aborted checkpoint stream must unlink temp file',
      });
      assert.equal(fs.existsSync(cpFile), false, 'aborted checkpoint stream must unlink temp file');

      const terminal = await waitForJobTerminal(abortSrv.baseUrl, jobId);
      assert.equal(terminal.body.status, 'done');
    } finally {
      await abortSrv.close();
    }
  });

  it('kills grandchild Python workers in --auto-try-layout process groups and removes job-scoped auto-try temp dirs on shutdown', async () => {
    const pidFile = path.join(os.tmpdir(), `fm27-grandchild-pid-${crypto.randomUUID()}.txt`);
    const mockAutoTryMapper = path.join(
      os.tmpdir(),
      `fm27-stress-auto-try-${crypto.randomUUID()}.py`,
    );
    tempScripts.push(pidFile, mockAutoTryMapper);

    await fs.promises.writeFile(
      mockAutoTryMapper,
      [
        'import argparse, os, subprocess, sys, time',
        'p = argparse.ArgumentParser()',
        'p.add_argument("--file", required=True)',
        'p.add_argument("--scope", default="club_only")',
        'p.add_argument("--fast-sync", default="0")',
        'p.add_argument("--filename", default="auto-try.fm")',
        'p.add_argument("--checkpoint-file", default="")',
        'p.add_argument("--output-file", default="")',
        'p.add_argument("--club-hint", default="")',
        'p.add_argument("--auto-try-layout", action="store_true")',
        'args = p.parse_args()',
        'assert args.auto_try_layout',
        'auto_dir = os.environ.get("FM27_AUTO_TRY_TEMP_DIR")',
        'assert auto_dir',
        'os.makedirs(auto_dir, exist_ok=True)',
        'with open(os.path.join(auto_dir, "first.json"), "w", encoding="utf-8") as fh:',
        '    fh.write("{}")',
        `grandchild_code = f"import os, time; open({${JSON.stringify(pidFile)}!r}, 'w').write(str(os.getpid())); time.sleep(30)"`,
        'proc = subprocess.Popen([sys.executable, "-c", grandchild_code])',
        'proc.wait()',
      ].join('\n'),
      'utf8',
    );

    const app = express();
    app.use(
      '/api',
      createFmDecodeRouter({
        autoTryLayout: true,
        mapperPath: mockAutoTryMapper,
        detectRuntime: async () => ({
          available: true,
          pythonBin: 'python3',
          pythonVersion: '3.12.0',
          fmsaveVersion: '0.18.5-test',
          checkedAtMs: Date.now(),
        }),
      }),
    );
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    let grandchildPid = 0;
    let autoTryDir = '';
    try {
      const initRes = await fetch(`${baseUrl}/api/fm27/decode-save/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totalBytes: 8 }),
      });
      assert.equal(initRes.status, 200);
      const { uploadId } = (await initRes.json()) as { uploadId: string };

      const chunkRes = await fetch(`${baseUrl}/api/fm27/decode-save/chunk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-fm-upload-id': uploadId,
          'x-fm-chunk-offset': '0',
        },
        body: Buffer.alloc(8, 0x01),
      });
      assert.equal(chunkRes.status, 200);

      const finishRes = await fetch(`${baseUrl}/api/fm27/decode-save/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId }),
      });
      assert.equal(finishRes.status, 200);
      const { jobId } = (await finishRes.json()) as { jobId: string };
      autoTryDir = path.resolve(os.tmpdir(), `fm27-auto-try-${jobId}`);

      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        if (fs.existsSync(pidFile) && fs.existsSync(autoTryDir)) {
          const raw = (await fs.promises.readFile(pidFile, 'utf8')).trim();
          if (/^\d+$/.test(raw)) {
            grandchildPid = Number(raw);
            break;
          }
        }
        await yieldToEventLoop();
      }
      assert.ok(
        grandchildPid > 0,
        'grandchild Python worker must have started and written its PID',
      );
      assert.equal(fs.existsSync(autoTryDir), true, 'auto-try temp directory must exist');

      // Confirm grandchild is alive before shutdown cleanup
      process.kill(grandchildPid, 0);

      await cleanupAllPendingUploadsAndJobs();

      // Wait briefly for OS process table to reap the killed grandchild
      let stillAlive = true;
      const reapDeadline = Date.now() + 3_000;
      while (Date.now() < reapDeadline) {
        try {
          process.kill(grandchildPid, 0);
          await yieldToEventLoop();
        } catch (err: unknown) {
          const code = (err as NodeJS.ErrnoException | null)?.code;
          if (code === 'ESRCH') {
            stillAlive = false;
            break;
          }
          throw err;
        }
      }
      assert.equal(
        stillAlive,
        false,
        'grandchild Python worker must be killed with its process group',
      );
      assert.equal(
        fs.existsSync(autoTryDir),
        false,
        'job-scoped fm27-auto-try-* temp dir must be removed on cleanup',
      );
    } finally {
      if (grandchildPid > 0) {
        try {
          process.kill(grandchildPid, 'SIGKILL');
        } catch {
          // already dead
        }
      }
      if (autoTryDir) {
        await fs.promises.rm(autoTryDir, { recursive: true, force: true }).catch(() => {});
      }
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });

  it('sweeps stale fm27-auto-try-* directories while preserving fresh ones and non-directory files', async () => {
    const tmpDir = path.resolve(os.tmpdir());
    const staleDir = path.join(tmpDir, `fm27-auto-try-stale-${crypto.randomUUID().slice(0, 8)}`);
    const freshDir = path.join(tmpDir, `fm27-auto-try-fresh-${crypto.randomUUID().slice(0, 8)}`);
    const nonDirFile = path.join(tmpDir, `fm27-auto-try-file-${crypto.randomUUID().slice(0, 8)}`);

    try {
      await fs.promises.mkdir(staleDir, { recursive: true });
      await fs.promises.writeFile(path.join(staleDir, 'first.json'), '{"stale":true}', 'utf8');
      const past = new Date(Date.now() - 10_000);
      await fs.promises.utimes(staleDir, past, past);

      await fs.promises.mkdir(freshDir, { recursive: true });
      await fs.promises.writeFile(path.join(freshDir, 'first.json'), '{"fresh":true}', 'utf8');

      await fs.promises.writeFile(nonDirFile, 'not a dir', 'utf8');
      await fs.promises.utimes(nonDirFile, past, past);

      const removed = await sweepOrphanedTempUploads(2_000);
      assert.ok(removed >= 1, 'must sweep stale fm27-auto-try-* directory');
      assert.equal(fs.existsSync(staleDir), false, 'stale auto-try directory must be deleted');
      assert.equal(fs.existsSync(freshDir), true, 'fresh auto-try directory must be preserved');
      assert.equal(
        fs.existsSync(nonDirFile),
        true,
        'non-directory file matching fm27-auto-try-* must not be removed by dir sweep',
      );

      // killDecodeProcessTree must safely ignore already-exited PIDs (ESRCH)
      const fakeExitedChild = {
        pid: 999_999_999,
        kill: () => false,
      } as unknown as Parameters<typeof killDecodeProcessTree>[0];
      assert.doesNotThrow(() => killDecodeProcessTree(fakeExitedChild));
    } finally {
      await fs.promises.rm(staleDir, { recursive: true, force: true }).catch(() => {});
      await fs.promises.rm(freshDir, { recursive: true, force: true }).catch(() => {});
      await fs.promises.rm(nonDirFile, { force: true }).catch(() => {});
    }
  });

  it('enforces per-IP upload slot cap atomically across a concurrent burst of 30 /decode-save/init requests', async () => {
    const dummyMapperPath = path.join(os.tmpdir(), `fm27-stress-burst-${crypto.randomUUID()}.py`);
    tempScripts.push(dummyMapperPath);
    await fs.promises.writeFile(dummyMapperPath, 'import sys\nsys.stdout.write("{}")\n', 'utf8');

    const srv = await startDecodeServer(dummyMapperPath);
    try {
      const tmpDir = path.resolve(os.tmpdir());
      const saveFileRe = /^fm27-save-[0-9a-f-]{36}\.fm$/i;
      const beforeFiles = new Set(
        (await fs.promises.readdir(tmpDir)).filter((name) => saveFileRe.test(name)),
      );

      const requests = Array.from({ length: 30 }, () =>
        fetch(`${srv.baseUrl}/api/fm27/decode-save/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ totalBytes: 16 }),
        }).then(async (res) => ({
          status: res.status,
          body: (await res.json().catch(() => null)) as { uploadId?: string } | null,
        })),
      );
      const results = await Promise.all(requests);

      const okResponses = results.filter((r) => r.status === 200);
      const rateLimitedResponses = results.filter((r) => r.status === 429);

      assert.ok(
        okResponses.length <= 2,
        `expected at most 2 HTTP 200 responses, got ${okResponses.length}`,
      );
      assert.equal(okResponses.length, 2, 'expected exactly 2 accepted uploads for the IP cap');
      assert.ok(
        rateLimitedResponses.length >= 28,
        `expected at least 28 HTTP 429 responses, got ${rateLimitedResponses.length}`,
      );
      assert.equal(
        okResponses.length + rateLimitedResponses.length,
        30,
        'all 30 concurrent init responses should be either 200 or 429',
      );

      const afterFiles = (await fs.promises.readdir(tmpDir)).filter(
        (name) => saveFileRe.test(name) && !beforeFiles.has(name),
      );
      assert.ok(
        afterFiles.length <= 2,
        `expected at most 2 temporary .fm files created, found ${afterFiles.length}`,
      );
      assert.equal(afterFiles.length, okResponses.length);

      for (const r of okResponses) {
        assert.ok(r.body?.uploadId, 'accepted init response must include uploadId');
        const delRes = await fetch(
          `${srv.baseUrl}/api/fm27/decode-save/upload/${r.body.uploadId}`,
          { method: 'DELETE' },
        );
        assert.equal(delRes.status, 200);
      }

      const remainingFiles = (await fs.promises.readdir(tmpDir)).filter(
        (name) => saveFileRe.test(name) && !beforeFiles.has(name),
      );
      assert.equal(remainingFiles.length, 0, 'all temporary .fm files must be unlinked on cleanup');
    } finally {
      await srv.close();
    }
  });
});
