import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseSync } from 'oxc-parser';
import { buildLineStarts, getLineNumber, walkAst } from './ast-audit-helpers.mjs';

export const DEFAULT_BASELINE_DESCRIPTION =
  'Per-file ratchet baseline of legacy non-zero setTimeout/delay wall-clock sleeps in src/ and server/ unit tests. New sleeps or unseeded Math.random() calls fail CI; removing sleeps requires running `node scripts/check-test-determinism.mjs --update-baseline` to lock in the lower ceiling.';

const DEFAULT_TEST_DIRS = ['src', 'server'];

function normalizePath(repoRoot, absPath) {
  return relative(repoRoot, absPath).replace(/\\/g, '/');
}

function collectTestFilesInDir(dir, repoRoot, out) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTestFilesInDir(full, repoRoot, out);
    } else if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx')) {
      out.push(normalizePath(repoRoot, full));
    }
  }
}

export function collectUnitTestFiles(repoRoot = process.cwd(), dirs = DEFAULT_TEST_DIRS) {
  const results = [];
  for (const dir of dirs) {
    collectTestFilesInDir(join(repoRoot, dir), repoRoot, results);
  }
  return results.sort();
}

function extractNumericLiteral(node) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'Literal' && typeof node.value === 'number' && Number.isFinite(node.value)) {
    return node.value;
  }
  if (
    node.type === 'UnaryExpression' &&
    node.operator === '+' &&
    node.argument?.type === 'Literal' &&
    typeof node.argument.value === 'number'
  ) {
    return node.argument.value;
  }
  return null;
}

function isSetTimeoutCallee(callee) {
  if (!callee || typeof callee !== 'object') return false;
  if (callee.type === 'Identifier' && callee.name === 'setTimeout') {
    return true;
  }
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property?.type === 'Identifier' &&
    callee.property.name === 'setTimeout' &&
    callee.object?.type === 'Identifier' &&
    (callee.object.name === 'globalThis' || callee.object.name === 'window')
  ) {
    return true;
  }
  return false;
}

function isDelayCallee(callee) {
  return Boolean(callee && callee.type === 'Identifier' && callee.name === 'delay');
}

function isMathRandomCallee(callee) {
  return Boolean(
    callee &&
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object?.type === 'Identifier' &&
    callee.object.name === 'Math' &&
    callee.property?.type === 'Identifier' &&
    callee.property.name === 'random',
  );
}

/**
 * Scans a single TypeScript/TSX test file AST for non-zero wall-clock sleeps
 * (`setTimeout(..., N > 0)` / `delay(N > 0)`) and unseeded `Math.random()`.
 *
 * @param {string} relPath
 * @param {string} code
 */
export function auditTestDeterminismFile(relPath, code) {
  const parsed = parseSync(relPath, code);
  const lineStarts = buildLineStarts(code);
  const sleeps = [];
  const mathRandomCalls = [];

  walkAst(parsed.program, (node) => {
    if (node.type !== 'CallExpression') return;
    const args = Array.isArray(node.arguments) ? node.arguments : [];

    if (isMathRandomCallee(node.callee)) {
      mathRandomCalls.push({
        line: getLineNumber(lineStarts, node.start ?? 0),
      });
      return;
    }

    if (isSetTimeoutCallee(node.callee)) {
      const ms = extractNumericLiteral(args[1]);
      if (ms !== null && ms > 0) {
        sleeps.push({
          line: getLineNumber(lineStarts, node.start ?? 0),
          ms,
          kind: 'setTimeout',
        });
      }
      return;
    }

    if (isDelayCallee(node.callee)) {
      const ms = extractNumericLiteral(args[0]);
      if (ms !== null && ms > 0) {
        sleeps.push({
          line: getLineNumber(lineStarts, node.start ?? 0),
          ms,
          kind: 'delay',
        });
      }
    }
  });

  return {
    path: relPath,
    sleeps,
    mathRandomCalls,
  };
}

export function loadTestDeterminismBaseline(baselinePath) {
  if (!existsSync(baselinePath)) {
    return { description: DEFAULT_BASELINE_DESCRIPTION, files: {} };
  }
  const parsed = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const rawFiles =
    parsed && typeof parsed.files === 'object' && parsed.files !== null ? parsed.files : {};
  const files = {};
  for (const [key, val] of Object.entries(rawFiles)) {
    if (typeof val === 'number' && Number.isInteger(val) && val > 0) {
      files[String(key).replace(/\\/g, '/')] = val;
    }
  }
  return {
    description:
      typeof parsed?.description === 'string' ? parsed.description : DEFAULT_BASELINE_DESCRIPTION,
    files,
  };
}

/**
 * Runs the repository-wide static test determinism audit against the ratchet
 * baseline manifest.
 *
 * @param {{ repoRoot?: string; baselinePath?: string; dirs?: string[] }} [options]
 */
export function runTestDeterminismAudit({
  repoRoot = process.cwd(),
  baselinePath = join(repoRoot, 'scripts', 'test-determinism-baseline.json'),
  dirs = DEFAULT_TEST_DIRS,
} = {}) {
  const testFiles = collectUnitTestFiles(repoRoot, dirs);
  const baseline = loadTestDeterminismBaseline(baselinePath);
  const violations = [];
  const fileCounts = {};
  let totalSleeps = 0;
  let totalSleepMs = 0;
  let totalMathRandom = 0;
  let filesWithSleeps = 0;

  const presentSet = new Set(testFiles);

  for (const relPath of testFiles) {
    const code = readFileSync(join(repoRoot, relPath), 'utf8');
    const result = auditTestDeterminismFile(relPath, code);

    for (const hit of result.mathRandomCalls) {
      totalMathRandom += 1;
      violations.push(
        `${relPath}:${hit.line}: unseeded Math.random() call in test (use a deterministic counter or node:crypto randomUUID())`,
      );
    }

    const sleepCount = result.sleeps.length;
    if (sleepCount > 0) {
      filesWithSleeps += 1;
      fileCounts[relPath] = sleepCount;
      totalSleeps += sleepCount;
      for (const s of result.sleeps) {
        totalSleepMs += s.ms;
      }
    }

    const cap = baseline.files[relPath] ?? 0;
    if (sleepCount > cap) {
      const sampleLines = result.sleeps
        .slice(0, 5)
        .map((s) => `L${s.line}(${s.kind} ${s.ms}ms)`)
        .join(', ');
      const suffix = sleepCount > 5 ? `, +${sleepCount - 5} more` : '';
      if (cap === 0) {
        violations.push(
          `${relPath}: ${sleepCount} non-zero wall-clock sleep${sleepCount === 1 ? '' : 's'} [${sampleLines}${suffix}] — use waitForCondition, createDeferred, flushMicrotasks, yieldToEventLoop (src/testUtils/asyncSync.ts), or t.mock.timers.enable`,
        );
      } else {
        violations.push(
          `${relPath}: non-zero wall-clock sleeps increased from baseline ${cap} to ${sleepCount} [${sampleLines}${suffix}] — remove new sleeps and use deterministic helpers`,
        );
      }
    } else if (cap > 0 && sleepCount < cap) {
      violations.push(
        `${relPath}: baseline cap ${cap} is stale (now ${sleepCount}) — run \`node scripts/check-test-determinism.mjs --update-baseline\` to lock in the lower ceiling`,
      );
    }
  }

  for (const relPath of Object.keys(baseline.files).sort()) {
    if (!presentSet.has(relPath)) {
      violations.push(
        `${relPath}: baseline entry is stale (test file removed) — run \`node scripts/check-test-determinism.mjs --update-baseline\``,
      );
    }
  }

  return {
    scannedFiles: testFiles.length,
    filesWithSleeps,
    totalSleeps,
    totalSleepMs,
    totalMathRandom,
    fileCounts,
    baseline,
    violations,
  };
}

export function buildTestDeterminismBaselineManifest(audit, description) {
  const sortedEntries = Object.entries(audit.fileCounts)
    .filter(([, count]) => count > 0)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return {
    description: description || audit.baseline?.description || DEFAULT_BASELINE_DESCRIPTION,
    files: Object.fromEntries(sortedEntries),
  };
}
