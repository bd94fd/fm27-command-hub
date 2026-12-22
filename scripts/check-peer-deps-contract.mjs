#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Static npm peer-dependency contract guard (`npm run check:peer-deps`).
 * Prevents regressions back to `--legacy-peer-deps` in active GitHub Actions
 * workflows, container definitions, DevContainer setup, package scripts, and
 * onboarding documentation. Historical roadmap/plan archives and
 * `.agent/rules/core.md` (which documents the rule) are intentionally excluded.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = process.cwd();
const LEGACY_PEER_DEPS_RX = /--legacy-peer-deps\b/;

const EXPECTED_VERCEL_INSTALL_COMMAND = 'npm ci';
const EXPECTED_VERCEL_IGNORE_COMMAND = 'node scripts/vercel-ignore-build.mjs';

const STATIC_TARGETS = [
  'Dockerfile',
  '.devcontainer/devcontainer.json',
  'README.md',
  'docs/github-repository-health.md',
  'package.json',
  'vercel.json',
];

function collectActionFiles(dir, files) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectActionFiles(full, files);
    } else if (entry.isFile() && (entry.name === 'action.yml' || entry.name === 'action.yaml')) {
      files.push(full);
    }
  }
}

function collectActiveFiles(repoRoot) {
  const files = [];
  const workflowsDir = join(repoRoot, '.github', 'workflows');
  if (existsSync(workflowsDir)) {
    for (const entry of readdirSync(workflowsDir, { withFileTypes: true })) {
      if (entry.isFile() && (entry.name.endsWith('.yml') || entry.name.endsWith('.yaml'))) {
        files.push(join(workflowsDir, entry.name));
      }
    }
  }
  collectActionFiles(join(repoRoot, '.github', 'actions'), files);
  for (const rel of STATIC_TARGETS) {
    const full = join(repoRoot, rel);
    if (existsSync(full)) {
      files.push(full);
    }
  }
  return files.sort();
}

export function scanPeerDepsContract(repoRoot = REPO_ROOT) {
  const scannedFiles = collectActiveFiles(repoRoot);
  const offenders = [];

  for (const file of scannedFiles) {
    const rel = relative(repoRoot, file).replace(/\\/g, '/');
    const content = readFileSync(file, 'utf8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (LEGACY_PEER_DEPS_RX.test(lines[i])) {
        offenders.push(
          `${rel}:${i + 1} [legacy-peer-deps]: disallowed "--legacy-peer-deps" flag in active build/container/setup file (see .agent/rules/core.md)`,
        );
      }
    }

    if (rel === 'vercel.json') {
      try {
        const parsed = JSON.parse(content);
        if (parsed?.installCommand !== EXPECTED_VERCEL_INSTALL_COMMAND) {
          offenders.push(
            `vercel.json [vercel-install-command]: expected "installCommand": "${EXPECTED_VERCEL_INSTALL_COMMAND}", got ${JSON.stringify(parsed?.installCommand)}`,
          );
        }
        if (parsed?.ignoreCommand !== EXPECTED_VERCEL_IGNORE_COMMAND) {
          offenders.push(
            `vercel.json [vercel-ignore-command]: expected "ignoreCommand": "${EXPECTED_VERCEL_IGNORE_COMMAND}", got ${JSON.stringify(parsed?.ignoreCommand)}`,
          );
        }
      } catch {
        offenders.push('vercel.json [vercel-json-parse]: invalid JSON in vercel.json');
      }
    }
  }

  return { scannedFiles, offenders };
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const { scannedFiles, offenders } = scanPeerDepsContract(REPO_ROOT);

  if (offenders.length > 0) {
    console.error(`Peer-deps contract check failed (${offenders.length} violation(s)):`);
    for (const item of offenders.slice(0, 30)) {
      console.error(`  - ${item}`);
    }
    if (offenders.length > 30) {
      console.error(`  ...and ${offenders.length - 30} more`);
    }
    process.exit(1);
  }

  console.log(
    `Peer-deps contract check ok — ${scannedFiles.length} active build/workflow/setup files scanned, 0 violations.`,
  );
}
