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

function isUndefinedNode(node) {
  return Boolean(node && node.type === 'Identifier' && node.name === 'undefined');
}

function isNonZeroOrDynamicDelayArg(delayArg) {
  if (!delayArg || isUndefinedNode(delayArg)) {
    return { flagged: false, ms: 0, dynamic: false };
  }
  const ms = extractNumericLiteral(delayArg);
  if (ms !== null) {
    return ms > 0
      ? { flagged: true, ms, dynamic: false }
      : { flagged: false, ms: 0, dynamic: false };
  }
  return { flagged: true, ms: 0, dynamic: true };
}

function collectLocalSetTimeoutWrappers(program) {
  const wrappers = new Map();

  const inspectFunctionBody = (name, fnNode) => {
    if (!name || !fnNode || typeof fnNode !== 'object') return;
    let wrapsNonZeroTimeout = false;
    walkAst(fnNode.body, (inner) => {
      if (wrapsNonZeroTimeout || inner.type !== 'CallExpression') return;
      if (isSetTimeoutCallee(inner.callee)) {
        const args = Array.isArray(inner.arguments) ? inner.arguments : [];
        const check = isNonZeroOrDynamicDelayArg(args[1]);
        if (check.dynamic) {
          wrapsNonZeroTimeout = true;
        }
      }
    });
    if (wrapsNonZeroTimeout) {
      wrappers.set(name, fnNode);
    }
  };

  walkAst(program, (node) => {
    if (node.type === 'FunctionDeclaration' && node.id?.type === 'Identifier') {
      inspectFunctionBody(node.id.name, node);
    } else if (
      node.type === 'VariableDeclarator' &&
      node.id?.type === 'Identifier' &&
      node.init &&
      (node.init.type === 'ArrowFunctionExpression' || node.init.type === 'FunctionExpression')
    ) {
      inspectFunctionBody(node.id.name, node.init);
    }
  });

  return wrappers;
}

/**
 * Scans a single TypeScript/TSX test file AST for non-zero or dynamic wall-clock sleeps
 * (`setTimeout(..., N > 0 | expr)` / `delay(...)` / local `setTimeout` wrapper helpers)
 * and unseeded `Math.random()`.
 *
 * @param {string} relPath
 * @param {string} code
 */
export function auditTestDeterminismFile(relPath, code) {
  const parsed = parseSync(relPath, code);
  const lineStarts = buildLineStarts(code);
  const sleeps = [];
  const mathRandomCalls = [];
  const wrappers = collectLocalSetTimeoutWrappers(parsed.program);
  const wrapperNodes = new Set(wrappers.values());
  const wrapperCallCounts = new Map();
  const deferredWrapperTimeouts = new Map();

  const walkWithWrapperContext = (node, activeWrapperName) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walkWithWrapperContext(item, activeWrapperName);
      return;
    }

    let nextWrapperName = activeWrapperName;
    if (wrapperNodes.has(node)) {
      for (const [name, fnNode] of wrappers.entries()) {
        if (fnNode === node) {
          nextWrapperName = name;
          break;
        }
      }
    }

    if (node.type === 'CallExpression') {
      const args = Array.isArray(node.arguments) ? node.arguments : [];

      if (isMathRandomCallee(node.callee)) {
        mathRandomCalls.push({
          line: getLineNumber(lineStarts, node.start ?? 0),
        });
      } else if (isSetTimeoutCallee(node.callee)) {
        const check = isNonZeroOrDynamicDelayArg(args[1]);
        if (check.flagged) {
          const hit = {
            line: getLineNumber(lineStarts, node.start ?? 0),
            ms: check.ms,
            kind: 'setTimeout',
            ...(check.dynamic ? { dynamic: true } : {}),
          };
          if (nextWrapperName) {
            const list = deferredWrapperTimeouts.get(nextWrapperName);
            if (list) list.push(hit);
            else deferredWrapperTimeouts.set(nextWrapperName, [hit]);
          } else {
            sleeps.push(hit);
          }
        }
      } else if (isDelayCallee(node.callee)) {
        const check = isNonZeroOrDynamicDelayArg(args[0]);
        if (check.flagged) {
          sleeps.push({
            line: getLineNumber(lineStarts, node.start ?? 0),
            ms: check.ms,
            kind: 'delay',
            ...(check.dynamic ? { dynamic: true } : {}),
          });
        }
      } else if (node.callee?.type === 'Identifier' && wrappers.has(node.callee.name)) {
        const wrapperName = node.callee.name;
        const firstArgMs = extractNumericLiteral(args[0]);
        if (firstArgMs === null || firstArgMs > 0) {
          wrapperCallCounts.set(wrapperName, (wrapperCallCounts.get(wrapperName) ?? 0) + 1);
          sleeps.push({
            line: getLineNumber(lineStarts, node.start ?? 0),
            ms: firstArgMs ?? 0,
            kind: wrapperName,
            ...(firstArgMs === null ? { dynamic: true } : {}),
          });
        }
      }
    }

    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
      const value = node[key];
      if (value && typeof value === 'object') {
        walkWithWrapperContext(value, nextWrapperName);
      }
    }
  };

  walkWithWrapperContext(parsed.program, null);

  for (const [wrapperName, hits] of deferredWrapperTimeouts.entries()) {
    if ((wrapperCallCounts.get(wrapperName) ?? 0) === 0) {
      sleeps.push(...hits);
    }
  }

  sleeps.sort((a, b) => a.line - b.line);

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
        .map((s) => `L${s.line}(${s.kind} ${s.dynamic ? 'dynamic' : `${s.ms}ms`})`)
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
