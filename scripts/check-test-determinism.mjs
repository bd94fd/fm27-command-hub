#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Standalone static AST test-determinism ratchet (`npm run check:test-determinism`).
 * Enforces zero unseeded `Math.random()` calls and caps legacy non-zero
 * `setTimeout`/`delay` wall-clock sleeps across `src/` and `server/` test files.
 */

import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  buildTestDeterminismBaselineManifest,
  runTestDeterminismAudit,
} from './lib/test-determinism-audit.mjs';

const MAX_PRINTED_VIOLATIONS = 25;

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const args = { repoRoot: process.cwd(), updateBaseline: false, help: false };
  for (const raw of argv.slice(2)) {
    if (raw === '--help' || raw === '-h') {
      args.help = true;
    } else if (raw === '--update-baseline') {
      args.updateBaseline = true;
    } else if (raw.startsWith('--repo-root=')) {
      const value = raw.slice('--repo-root='.length).trim();
      if (!value) {
        throw new Error('Missing directory value for --repo-root');
      }
      args.repoRoot = resolve(value);
    } else {
      throw new Error(`Unknown argument: ${raw}`);
    }
  }
  return args;
}

/**
 * @param {{ repoRoot?: string; updateBaseline?: boolean }} [options]
 */
export function runCheckTestDeterminism({ repoRoot = process.cwd(), updateBaseline = false } = {}) {
  const baselinePath = join(repoRoot, 'scripts', 'test-determinism-baseline.json');
  const audit = runTestDeterminismAudit({ repoRoot, baselinePath });

  if (updateBaseline) {
    const manifest = buildTestDeterminismBaselineManifest(audit);
    writeFileSync(baselinePath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(
      `Updated scripts/test-determinism-baseline.json (${audit.totalSleeps} sleeps / ${audit.totalSleepMs}ms across ${audit.filesWithSleeps} files)`,
    );
    return { ok: true, audit };
  }

  if (audit.violations.length > 0) {
    console.error(
      `FAIL: static test-determinism audit (${audit.violations.length} violation${audit.violations.length === 1 ? '' : 's'})`,
    );
    for (const line of audit.violations.slice(0, MAX_PRINTED_VIOLATIONS)) {
      console.error(`  - ${line}`);
    }
    if (audit.violations.length > MAX_PRINTED_VIOLATIONS) {
      console.error(`  ...and ${audit.violations.length - MAX_PRINTED_VIOLATIONS} more`);
    }
    return { ok: false, audit };
  }

  console.log(
    `AST scanned ${audit.scannedFiles} test files, 0 unseeded Math.random(), 0 baseline regressions (${audit.totalSleeps} legacy sleeps / ${audit.totalSleepMs}ms across ${audit.filesWithSleeps} files capped)`,
  );
  return { ok: true, audit };
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      'Usage: node scripts/check-test-determinism.mjs [--repo-root=<dir>] [--update-baseline]',
    );
    return;
  }
  const { ok } = runCheckTestDeterminism({
    repoRoot: args.repoRoot,
    updateBaseline: args.updateBaseline,
  });
  if (!ok) {
    process.exit(1);
  }
}

const isDirectExecution =
  process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);

if (isDirectExecution) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
