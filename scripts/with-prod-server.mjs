#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared production server lifecycle helper for CI, release, smoke, and eval workflows (R636).
 *
 * Boots `node dist-server/server.mjs` with `NODE_ENV=production` and a configurable port,
 * polls a readiness endpoint while monitoring for early server exits or timeouts,
 * runs the target command after `--`, forwards its exit code, and terminates only the
 * spawned server PID on normal exit, failure, or SIGINT/SIGTERM.
 */

import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 12000;
export const DEFAULT_READY_PATH = '/api/health';
export const DEFAULT_TIMEOUT_SECONDS = 30;
export const DEFAULT_POLL_INTERVAL_MS = 500;
export const DEFAULT_SERVER_ENTRY = 'dist-server/server.mjs';
export const DEFAULT_SHUTDOWN_GRACE_MS = 5000;

const SIGNAL_EXIT_CODES = {
  SIGINT: 130,
  SIGTERM: 143,
};

function sleep(ms) {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

function parsePositiveInt(raw, flagName, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const text = String(raw ?? '').trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(`Invalid ${flagName} value "${raw}": expected a positive integer.`);
  }
  const value = Number.parseInt(text, 10);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${flagName} value "${raw}": expected integer in [${min}, ${max}].`);
  }
  return value;
}

function parsePositiveNumber(raw, flagName) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${flagName} value "${raw}": expected a positive number.`);
  }
  return value;
}

function normalizeReadyPath(rawPath) {
  const trimmed = String(rawPath ?? '').trim();
  if (!trimmed) {
    throw new Error('Invalid --ready-path value: path must be non-empty.');
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/**
 * Parses CLI arguments for `scripts/with-prod-server.mjs`.
 *
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} [env]
 */
export function parseArgs(argv, env = process.env) {
  const separatorIndex = argv.indexOf('--');
  if (separatorIndex === -1 || separatorIndex === argv.length - 1) {
    throw new Error(
      'Missing target command. Usage: node scripts/with-prod-server.mjs [options] -- <command> [args...]',
    );
  }

  const optionTokens = argv.slice(0, separatorIndex);
  const commandTokens = argv.slice(separatorIndex + 1);

  const envPort = (env.PORT || '').trim();
  const parsed = {
    host: DEFAULT_HOST,
    port: envPort ? parsePositiveInt(envPort, 'PORT', { min: 1, max: 65535 }) : DEFAULT_PORT,
    readyPath: DEFAULT_READY_PATH,
    timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
    pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
    logFile: null,
    serverEntry: DEFAULT_SERVER_ENTRY,
    command: commandTokens[0],
    commandArgs: commandTokens.slice(1),
  };

  for (let i = 0; i < optionTokens.length; i += 1) {
    const token = optionTokens[i];
    const eqIndex = token.indexOf('=');
    const flag = eqIndex === -1 ? token : token.slice(0, eqIndex);
    const inlineValue = eqIndex === -1 ? null : token.slice(eqIndex + 1);

    const readValue = () => {
      if (inlineValue !== null) return inlineValue;
      if (i + 1 >= optionTokens.length) {
        throw new Error(`Missing value for option ${flag}.`);
      }
      i += 1;
      return optionTokens[i];
    };

    switch (flag) {
      case '--port':
        parsed.port = parsePositiveInt(readValue(), '--port', { min: 1, max: 65535 });
        break;
      case '--host': {
        const hostValue = readValue().trim();
        if (!hostValue) throw new Error('Invalid --host value: host must be non-empty.');
        parsed.host = hostValue;
        break;
      }
      case '--ready-path':
        parsed.readyPath = normalizeReadyPath(readValue());
        break;
      case '--timeout':
        parsed.timeoutSeconds = parsePositiveNumber(readValue(), '--timeout');
        break;
      case '--poll-interval-ms':
        parsed.pollIntervalMs = parsePositiveInt(readValue(), '--poll-interval-ms', { min: 10 });
        break;
      case '--log-file': {
        const logPath = readValue().trim();
        if (!logPath) throw new Error('Invalid --log-file value: path must be non-empty.');
        parsed.logFile = logPath;
        break;
      }
      case '--server-entry': {
        const entry = readValue().trim();
        if (!entry) throw new Error('Invalid --server-entry value: path must be non-empty.');
        parsed.serverEntry = entry;
        break;
      }
      default:
        throw new Error(`Unknown option: ${flag}`);
    }
  }

  return parsed;
}

/**
 * Terminates a single spawned child process cleanly (`SIGTERM`, then `SIGKILL` fallback).
 *
 * @param {import('node:child_process').ChildProcess | null | undefined} child
 * @param {{ graceMs?: number }} [options]
 */
export async function terminateChildProcess(child, { graceMs = DEFAULT_SHUTDOWN_GRACE_MS } = {}) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  const exitPromise = new Promise((resolvePromise) => {
    child.once('exit', () => resolvePromise());
  });

  try {
    child.kill('SIGTERM');
  } catch {
    return;
  }

  await Promise.race([exitPromise, sleep(graceMs)]);

  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill('SIGKILL');
    } catch {
      return;
    }
    await Promise.race([exitPromise, sleep(1000)]);
  }
}

function formatLogSection(logOutput) {
  const trimmed = logOutput.trim();
  return trimmed
    ? `\n--- server log ---\n${trimmed}\n--- end server log ---\n`
    : '\n(no server log output captured)\n';
}

/**
 * Starts the compiled production server, waits for readiness, runs the target command,
 * and cleans up the spawned server PID on exit, failure, or termination signals.
 *
 * @param {{
 *   host?: string;
 *   port?: number;
 *   readyPath?: string;
 *   timeoutSeconds?: number;
 *   pollIntervalMs?: number;
 *   logFile?: string | null;
 *   serverEntry?: string;
 *   shutdownGraceMs?: number;
 *   command: string;
 *   commandArgs?: string[];
 *   cwd?: string;
 *   env?: NodeJS.ProcessEnv;
 *   stderr?: { write: (chunk: string) => unknown };
 *   commandStdio?: import('node:child_process').StdioOptions;
 * }} options
 */
export async function runWithProdServer(options) {
  const {
    host = DEFAULT_HOST,
    port = DEFAULT_PORT,
    readyPath = DEFAULT_READY_PATH,
    timeoutSeconds = DEFAULT_TIMEOUT_SECONDS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    logFile = null,
    serverEntry = DEFAULT_SERVER_ENTRY,
    shutdownGraceMs = DEFAULT_SHUTDOWN_GRACE_MS,
    command,
    commandArgs = [],
    cwd = process.cwd(),
    env = process.env,
    stderr = process.stderr,
    commandStdio = 'inherit',
  } = options;

  const readyUrl = `http://${host}:${port}${normalizeReadyPath(readyPath)}`;
  const serverEnv = {
    ...env,
    NODE_ENV: 'production',
    PORT: String(port),
  };

  let logFd = null;
  if (logFile) {
    const resolvedLogPath = resolve(cwd, logFile);
    mkdirSync(dirname(resolvedLogPath), { recursive: true });
    logFd = openSync(resolvedLogPath, 'w');
  }

  let logOutput = '';
  const appendLog = (chunk) => {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    logOutput += text;
    if (logFd !== null) {
      try {
        writeSync(logFd, text);
      } catch {
        // Ignore write errors if fd was closed during teardown
      }
    }
  };

  const serverChild = spawn(process.execPath, [serverEntry], {
    cwd,
    env: serverEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  serverChild.stdout?.on('data', appendLog);
  serverChild.stderr?.on('data', appendLog);

  let serverSpawnError = null;
  serverChild.on('error', (err) => {
    serverSpawnError = err;
  });

  const serverClosedPromise = new Promise((resolvePromise) => {
    serverChild.once('close', () => resolvePromise());
  });

  let targetChild = null;
  let receivedSignal = null;

  const onSignal = (signal) => {
    if (receivedSignal) return;
    receivedSignal = signal;
    if (
      targetChild &&
      targetChild.pid &&
      targetChild.exitCode === null &&
      targetChild.signalCode === null
    ) {
      try {
        targetChild.kill(signal);
      } catch {
        // Ignore if target already exited
      }
    }
    if (serverChild.pid && serverChild.exitCode === null && serverChild.signalCode === null) {
      try {
        serverChild.kill('SIGTERM');
      } catch {
        // Ignore if server already exited
      }
    }
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    const deadlineMs = Date.now() + Math.ceil(timeoutSeconds * 1000);
    let ready = false;

    while (Date.now() < deadlineMs) {
      if (receivedSignal) {
        return SIGNAL_EXIT_CODES[receivedSignal] ?? 1;
      }

      if (serverSpawnError) {
        stderr.write(
          `Failed to spawn production server (${serverEntry}): ${serverSpawnError.message}${formatLogSection(logOutput)}`,
        );
        return 1;
      }

      if (serverChild.exitCode !== null || serverChild.signalCode !== null) {
        await Promise.race([serverClosedPromise, sleep(250)]);
        const detail =
          serverChild.signalCode !== null
            ? `signal ${serverChild.signalCode}`
            : `exit code ${serverChild.exitCode}`;
        stderr.write(
          `Production server exited early (${detail}) before ${readyUrl} became ready.${formatLogSection(logOutput)}`,
        );
        return 1;
      }

      const remainingMs = Math.max(1, deadlineMs - Date.now());
      try {
        const response = await fetch(readyUrl, {
          signal: AbortSignal.timeout(Math.min(2000, remainingMs)),
        });
        if (response.ok) {
          ready = true;
          break;
        }
      } catch {
        // Server not accepting connections yet
      }

      const sleepMs = Math.min(pollIntervalMs, Math.max(0, deadlineMs - Date.now()));
      if (sleepMs > 0) {
        await Promise.race([sleep(sleepMs), serverClosedPromise]);
      }
    }

    if (receivedSignal) {
      return SIGNAL_EXIT_CODES[receivedSignal] ?? 1;
    }

    if (!ready) {
      await terminateChildProcess(serverChild, { graceMs: shutdownGraceMs });
      await Promise.race([serverClosedPromise, sleep(250)]);
      stderr.write(
        `Timed out after ${timeoutSeconds}s waiting for ${readyUrl} to return HTTP 2xx.${formatLogSection(logOutput)}`,
      );
      return 1;
    }

    targetChild = spawn(command, commandArgs, {
      cwd,
      env,
      stdio: commandStdio,
    });

    const targetExitCode = await new Promise((resolvePromise) => {
      targetChild.once('error', (err) => {
        stderr.write(`Failed to spawn target command "${command}": ${err.message}\n`);
        resolvePromise(1);
      });
      targetChild.once('exit', (code, signal) => {
        if (typeof code === 'number') {
          resolvePromise(code);
          return;
        }
        if (signal && signal in SIGNAL_EXIT_CODES) {
          resolvePromise(SIGNAL_EXIT_CODES[signal]);
          return;
        }
        resolvePromise(1);
      });
    });

    if (receivedSignal) {
      return SIGNAL_EXIT_CODES[receivedSignal] ?? 1;
    }

    return targetExitCode;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);

    await terminateChildProcess(targetChild, { graceMs: shutdownGraceMs });
    await terminateChildProcess(serverChild, { graceMs: shutdownGraceMs });

    if (logFd !== null) {
      try {
        closeSync(logFd);
      } catch {
        // Ignore close errors
      }
      logFd = null;
    }
  }
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2), process.env);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }

  const exitCode = await runWithProdServer(parsed);
  process.exit(exitCode);
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  await main();
}
