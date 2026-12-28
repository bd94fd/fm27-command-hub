#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Standalone static AST typography audit (`npm run check:typography`).
 * Enforces the sub-12px typography baseline ratchet, zero non-pitch `text-3xs`
 * tokens, strict interactive/text typography floors, and inverted-title rules
 * across non-test `src/` TypeScript/TSX files.
 */

import { resolve } from 'node:path';
import { runTypographyAudit } from './lib/typography-audit.mjs';

const MAX_PRINTED_VIOLATIONS = 25;

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const args = { repoRoot: process.cwd(), help: false };
  for (const raw of argv.slice(2)) {
    if (raw === '--help' || raw === '-h') {
      args.help = true;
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
 * @param {{ repoRoot?: string }} [options]
 */
export function runCheckTypography({ repoRoot = process.cwd() } = {}) {
  const audit = runTypographyAudit({ repoRoot });
  if (audit.violations.length > 0) {
    console.error(
      `FAIL: static typography audit (${audit.violations.length} violation${audit.violations.length === 1 ? '' : 's'})`,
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
    `AST scanned ${audit.scannedFiles} files, 0 non-pitch text-3xs, 0 baseline regressions (${audit.totalSub12} legacy sub-12px tokens capped)`,
  );
  return { ok: true, audit };
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log('Usage: node scripts/check-typography.mjs [--repo-root=<dir>]');
    return;
  }
  const { ok } = runCheckTypography({ repoRoot: args.repoRoot });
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
