import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { measureAsyncWithGuardrail } from '../src/testUtils/timingGuardrail.ts';

import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEFAULT_READY_PATH,
  DEFAULT_SERVER_ENTRY,
  DEFAULT_TIMEOUT_SECONDS,
  parseArgs,
  runWithProdServer,
} from '../scripts/with-prod-server.mjs';

const REPO_ROOT = process.cwd();
const HELPER_SCRIPT = path.join(REPO_ROOT, 'scripts', 'with-prod-server.mjs');

async function reserveFreePort(): Promise<number> {
  return await new Promise<number>((resolvePort, rejectPort) => {
    const server = createServer();
    server.unref();
    server.on('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => rejectPort(new Error('Failed to resolve ephemeral port')));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) rejectPort(err);
        else resolvePort(port);
      });
    });
  });
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? err.code : null;
    return code === 'EPERM';
  }
}

async function waitForFile(filePath: string, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath)) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for file ${filePath}`);
}

async function waitForPidExit(pid: number, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return !isProcessAlive(pid);
}

test('with-prod-server parseArgs handles defaults, env PORT, options, and validation errors', () => {
  const defaults = parseArgs(['--', 'echo', 'ok'], {});
  assert.equal(defaults.host, DEFAULT_HOST);
  assert.equal(defaults.port, DEFAULT_PORT);
  assert.equal(defaults.readyPath, DEFAULT_READY_PATH);
  assert.equal(defaults.timeoutSeconds, DEFAULT_TIMEOUT_SECONDS);
  assert.equal(defaults.serverEntry, DEFAULT_SERVER_ENTRY);
  assert.equal(defaults.logFile, null);
  assert.equal(defaults.command, 'echo');
  assert.deepEqual(defaults.commandArgs, ['ok']);

  const fromEnv = parseArgs(['--', 'npm', 'run', 'e2e:seeded'], { PORT: '14567' });
  assert.equal(fromEnv.port, 14567);

  const configured = parseArgs(
    [
      '--port',
      '13001',
      '--host=localhost',
      '--ready-path=api/fm27/decode-status',
      '--timeout',
      '60',
      '--poll-interval-ms=50',
      '--log-file',
      'smoke-server.log',
      '--server-entry=custom/server.mjs',
      '--',
      'node',
      'scripts/e2e-smoke.mjs',
      '--profile=both',
    ],
    { PORT: '12000' },
  );
  assert.equal(configured.host, 'localhost');
  assert.equal(configured.port, 13001);
  assert.equal(configured.readyPath, '/api/fm27/decode-status');
  assert.equal(configured.timeoutSeconds, 60);
  assert.equal(configured.pollIntervalMs, 50);
  assert.equal(configured.logFile, 'smoke-server.log');
  assert.equal(configured.serverEntry, 'custom/server.mjs');
  assert.equal(configured.command, 'node');
  assert.deepEqual(configured.commandArgs, ['scripts/e2e-smoke.mjs', '--profile=both']);

  assert.throws(() => parseArgs(['--port', '12000'], {}), /Missing target command/);
  assert.throws(() => parseArgs(['--port', '12000', '--'], {}), /Missing target command/);
  assert.throws(() => parseArgs(['--port', '0', '--', 'echo'], {}), /Invalid --port/);
  assert.throws(() => parseArgs(['--timeout', '-5', '--', 'echo'], {}), /Invalid --timeout/);
  assert.throws(() => parseArgs(['--unknown', '--', 'echo'], {}), /Unknown option/);
});

test('with-prod-server boots server with NODE_ENV=production, preserves log file, propagates exit codes, and terminates only spawned PID', async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'fm27-with-prod-server-'));
  try {
    const port = await reserveFreePort();
    const pidFile = path.join(tempDir, 'server.pid');
    const logFile = path.join(tempDir, 'smoke-server.log');
    const fakeServerPath = path.join(tempDir, 'fake-server.mjs');

    writeFileSync(
      fakeServerPath,
      [
        "import { createServer } from 'node:http';",
        "import { writeFileSync } from 'node:fs';",
        `writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
        'console.log(`BOOT NODE_ENV=${process.env.NODE_ENV} PORT=${process.env.PORT}`);',
        'const server = createServer((req, res) => {',
        "  if (req.url === '/api/fm27/decode-status') {",
        "    res.writeHead(200, { 'content-type': 'application/json' });",
        '    res.end(JSON.stringify({ ok: true }));',
        '    return;',
        '  }',
        '  res.writeHead(404);',
        '  res.end();',
        '});',
        "server.listen(Number(process.env.PORT), '127.0.0.1');",
      ].join('\n'),
      'utf8',
    );

    let stderrText = '';
    const exitCode = await runWithProdServer({
      port,
      readyPath: '/api/fm27/decode-status',
      timeoutSeconds: 10,
      pollIntervalMs: 30,
      logFile,
      serverEntry: fakeServerPath,
      command: process.execPath,
      commandArgs: [
        '-e',
        `fetch('http://127.0.0.1:${port}/api/fm27/decode-status').then((r) => process.exit(r.ok ? 0 : 9))`,
      ],
      cwd: tempDir,
      stderr: {
        write: (chunk: string) => {
          stderrText += chunk;
        },
      },
      commandStdio: 'ignore',
    });

    assert.equal(exitCode, 0, stderrText);
    const capturedLog = readFileSync(logFile, 'utf8');
    assert.match(capturedLog, new RegExp(`BOOT NODE_ENV=production PORT=${port}`));
    const serverPid = Number(readFileSync(pidFile, 'utf8').trim());
    assert.ok(serverPid > 0, 'fake server must have written its PID');
    assert.equal(
      await waitForPidExit(serverPid),
      true,
      `Spawned server PID ${serverPid} must be terminated after command exit`,
    );

    // Non-zero exit code propagation
    const port2 = await reserveFreePort();
    const pidFile2 = path.join(tempDir, 'server-2.pid');
    const fakeServerPath2 = path.join(tempDir, 'fake-server-2.mjs');
    writeFileSync(
      fakeServerPath2,
      readFileSync(fakeServerPath, 'utf8').replace(pidFile, pidFile2),
      'utf8',
    );

    const propagatedCode = await runWithProdServer({
      port: port2,
      readyPath: '/api/fm27/decode-status',
      timeoutSeconds: 10,
      pollIntervalMs: 30,
      serverEntry: fakeServerPath2,
      command: process.execPath,
      commandArgs: ['-e', 'process.exit(42)'],
      cwd: tempDir,
      commandStdio: 'ignore',
    });

    assert.equal(propagatedCode, 42);
    const serverPid2 = Number(readFileSync(pidFile2, 'utf8').trim());
    assert.equal(
      await waitForPidExit(serverPid2),
      true,
      `Spawned server PID ${serverPid2} must be terminated after non-zero command exit`,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('with-prod-server fails immediately with captured logs when server exits early', async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'fm27-with-prod-early-'));
  try {
    const port = await reserveFreePort();
    const logFile = path.join(tempDir, 'early-exit.log');
    const sentinelFile = path.join(tempDir, 'command-ran.txt');
    const crashingServer = path.join(tempDir, 'crash-server.mjs');

    writeFileSync(
      crashingServer,
      ["console.error('FATAL_BOOT_CRASH: missing bundle asset');", 'process.exit(7);'].join('\n'),
      'utf8',
    );

    let stderrText = '';
    const { result: exitCode } = await measureAsyncWithGuardrail({
      label: 'with-prod-server early exit failure',
      budgetMs: 5000,
      run: () =>
        runWithProdServer({
          port,
          readyPath: '/api/health',
          timeoutSeconds: 15,
          pollIntervalMs: 50,
          logFile,
          serverEntry: crashingServer,
          command: process.execPath,
          commandArgs: [
            '-e',
            `require('node:fs').writeFileSync(${JSON.stringify(sentinelFile)}, '1')`,
          ],
          cwd: tempDir,
          stderr: {
            write: (chunk: string) => {
              stderrText += chunk;
            },
          },
          commandStdio: 'ignore',
        }),
    });

    assert.equal(exitCode, 1);
    assert.match(stderrText, /exited early \(exit code 7\)/);
    assert.match(stderrText, /FATAL_BOOT_CRASH: missing bundle asset/);
    assert.match(readFileSync(logFile, 'utf8'), /FATAL_BOOT_CRASH: missing bundle asset/);
    assert.equal(
      existsSync(sentinelFile),
      false,
      'Target command must not run when production server exits early',
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('with-prod-server fails with captured logs and terminates server PID on readiness timeout', async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'fm27-with-prod-timeout-'));
  try {
    const port = await reserveFreePort();
    const pidFile = path.join(tempDir, 'unhealthy.pid');
    const logFile = path.join(tempDir, 'timeout.log');
    const sentinelFile = path.join(tempDir, 'command-ran.txt');
    const unhealthyServer = path.join(tempDir, 'unhealthy-server.mjs');

    writeFileSync(
      unhealthyServer,
      [
        "import { createServer } from 'node:http';",
        "import { writeFileSync } from 'node:fs';",
        `writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
        "console.log('BOOT_STALLED_WAITING_FOR_DEPENDENCY');",
        'const server = createServer((_req, res) => {',
        '  res.writeHead(503);',
        "  res.end('not ready');",
        '});',
        "server.listen(Number(process.env.PORT), '127.0.0.1');",
      ].join('\n'),
      'utf8',
    );

    let stderrText = '';
    const exitCode = await runWithProdServer({
      port,
      readyPath: '/api/health',
      timeoutSeconds: 0.4,
      pollIntervalMs: 30,
      logFile,
      serverEntry: unhealthyServer,
      shutdownGraceMs: 1000,
      command: process.execPath,
      commandArgs: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(sentinelFile)}, '1')`],
      cwd: tempDir,
      stderr: {
        write: (chunk: string) => {
          stderrText += chunk;
        },
      },
      commandStdio: 'ignore',
    });

    assert.equal(exitCode, 1);
    assert.match(stderrText, /Timed out after 0\.4s waiting for/);
    assert.match(stderrText, /BOOT_STALLED_WAITING_FOR_DEPENDENCY/);
    assert.match(readFileSync(logFile, 'utf8'), /BOOT_STALLED_WAITING_FOR_DEPENDENCY/);
    assert.equal(
      existsSync(sentinelFile),
      false,
      'Target command must not run after readiness timeout',
    );

    const serverPid = Number(readFileSync(pidFile, 'utf8').trim());
    assert.equal(
      await waitForPidExit(serverPid),
      true,
      `Timed-out server PID ${serverPid} must be terminated`,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('with-prod-server CLI terminates spawned server PID cleanly on SIGTERM', async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'fm27-with-prod-signal-'));
  try {
    const port = await reserveFreePort();
    const pidFile = path.join(tempDir, 'signal-server.pid');
    const targetReadyFile = path.join(tempDir, 'target-started.txt');
    const fakeServer = path.join(tempDir, 'signal-server.mjs');
    const targetScript = path.join(tempDir, 'hold-target.mjs');

    writeFileSync(
      fakeServer,
      [
        "import { createServer } from 'node:http';",
        "import { writeFileSync } from 'node:fs';",
        `writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
        'const server = createServer((_req, res) => {',
        '  res.writeHead(200);',
        "  res.end('ok');",
        '});',
        "server.listen(Number(process.env.PORT), '127.0.0.1');",
      ].join('\n'),
      'utf8',
    );

    writeFileSync(
      targetScript,
      [
        "import { writeFileSync } from 'node:fs';",
        `writeFileSync(${JSON.stringify(targetReadyFile)}, String(process.pid));`,
        'setInterval(() => {}, 1000);',
      ].join('\n'),
      'utf8',
    );

    const helperProc = spawn(
      process.execPath,
      [
        HELPER_SCRIPT,
        '--port',
        String(port),
        '--ready-path',
        '/api/health',
        '--timeout',
        '10',
        '--poll-interval-ms',
        '30',
        '--server-entry',
        fakeServer,
        '--',
        process.execPath,
        targetScript,
      ],
      { cwd: tempDir, stdio: 'ignore' },
    );

    await waitForFile(targetReadyFile, 5000);
    const serverPid = Number(readFileSync(pidFile, 'utf8').trim());
    assert.equal(isProcessAlive(serverPid), true, 'Server should be running before SIGTERM');

    const helperExitCode = await new Promise<number | null>((resolveExit) => {
      helperProc.once('exit', (code) => resolveExit(code));
      helperProc.kill('SIGTERM');
    });

    assert.equal(helperExitCode, 143);
    assert.equal(
      await waitForPidExit(serverPid),
      true,
      `Spawned server PID ${serverPid} must be terminated after SIGTERM`,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
