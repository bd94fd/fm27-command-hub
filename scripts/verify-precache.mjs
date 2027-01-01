#!/usr/bin/env node
// Fails the build when the service worker precaches nothing or almost nothing.
//
// This exists because a dependency override that looked harmless (minimatch
// forced past the version glob 11 expects) silently produced a service worker
// with an empty precache list: the app still built, still served, and lost
// offline support. See docs/dependency-security.md.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseSync } from 'oxc-parser';

const DIST_DIR = 'dist';
const ASSETS_DIR = path.join(DIST_DIR, 'assets');
const SW = path.join(DIST_DIR, 'sw.js');
const MIN_ENTRIES = 20;

let source;
try {
  source = readFileSync(SW, 'utf8');
} catch {
  console.error(`FAIL: ${SW} not found. Run npm run build first.`);
  process.exit(1);
}

const urls = [...source.matchAll(/url:"([^"]+)"/g)].map((m) => m[1]);
const precachedSet = new Set(urls);
const problems = [];

if (urls.length === 0)
  problems.push('the precache list is empty, so the installed app would have no offline shell');
if (urls.length > 0 && urls.length < MIN_ENTRIES) {
  problems.push(`only ${urls.length} files are precached; expected at least ${MIN_ENTRIES}`);
}
if (!urls.includes('index.html'))
  problems.push('index.html is not precached, so the offline shell would 404');
if (!urls.some((u) => u.startsWith('assets/') && u.endsWith('.js'))) {
  problems.push('no JavaScript bundles are precached');
}
if (urls.some((u) => u.endsWith('.map'))) {
  problems.push('hidden source map (.map) files must never be precached');
}

/**
 * Resolves a relative or root-anchored module specifier against a dist-relative file path.
 *
 * @param {string} relUrl
 * @param {string} specifier
 * @returns {string | null}
 */
function resolveModuleSpecifier(relUrl, specifier) {
  const cleanSpec = specifier.split(/[?#]/)[0];
  if (!cleanSpec.startsWith('./') && !cleanSpec.startsWith('../') && !cleanSpec.startsWith('/')) {
    return null;
  }
  const baseDir = path.posix.dirname(relUrl);
  return cleanSpec.startsWith('/')
    ? path.posix.normalize(cleanSpec).replace(/^\/+/, '')
    : path.posix.normalize(path.posix.join(baseDir, cleanSpec)).replace(/^\.\//, '');
}

/**
 * Extracts a static string value from a Literal or 0-expression TemplateLiteral AST node.
 *
 * @param {Record<string, unknown> | null | undefined} node
 * @returns {string | null}
 */
function extractStaticString(node) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (
    node.type === 'TemplateLiteral' &&
    Array.isArray(node.expressions) &&
    node.expressions.length === 0 &&
    Array.isArray(node.quasis) &&
    node.quasis.length === 1
  ) {
    const quasi = node.quasis[0];
    const value = quasi?.value;
    if (typeof value?.cooked === 'string') return value.cooked;
    if (typeof value?.raw === 'string') return value.raw;
  }
  return null;
}

/**
 * Recursively collects dist-relative dynamic import targets from an AST subtree.
 *
 * @param {unknown} node
 * @param {string} relUrl
 * @param {Set<string>} out
 */
function collectDynamicImportsFromAst(node, relUrl, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectDynamicImportsFromAst(item, relUrl, out);
    return;
  }
  const record = /** @type {Record<string, unknown>} */ (node);
  if (record.type === 'ImportExpression') {
    const specifier = extractStaticString(
      /** @type {Record<string, unknown> | undefined} */ (record.source),
    );
    if (specifier) {
      const resolved = resolveModuleSpecifier(relUrl, specifier);
      if (resolved) out.add(resolved);
    }
  }
  for (const key of Object.keys(record)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    const val = record[key];
    if (val && typeof val === 'object') {
      collectDynamicImportsFromAst(val, relUrl, out);
    }
  }
}

/**
 * Finds the AST declaration node for a named export in a parsed ES module program.
 *
 * @param {{ body: Array<Record<string, unknown>> }} program
 * @param {string} exportName
 * @returns {Record<string, unknown> | null}
 */
function findExportedBindingNode(program, exportName) {
  let localName = null;
  for (const stmt of program.body) {
    if (stmt.type !== 'ExportNamedDeclaration') continue;
    const decl = /** @type {Record<string, unknown> | null} */ (stmt.declaration);
    if (decl?.type === 'FunctionDeclaration') {
      const id = /** @type {{ name?: string } | null} */ (decl.id);
      if (id?.name === exportName) return decl;
    }
    if (decl?.type === 'VariableDeclaration' && Array.isArray(decl.declarations)) {
      for (const declarator of decl.declarations) {
        if (declarator?.id?.name === exportName) return declarator;
      }
    }
    if (Array.isArray(stmt.specifiers)) {
      for (const spec of stmt.specifiers) {
        if (spec?.exported?.name === exportName && typeof spec?.local?.name === 'string') {
          localName = spec.local.name;
        }
      }
    }
  }
  if (!localName) return null;
  for (const stmt of program.body) {
    if (stmt.type === 'FunctionDeclaration') {
      const id = /** @type {{ name?: string } | null} */ (stmt.id);
      if (id?.name === localName) return stmt;
    }
    if (stmt.type === 'VariableDeclaration' && Array.isArray(stmt.declarations)) {
      for (const declarator of stmt.declarations) {
        if (declarator?.id?.name === localName) return declarator;
      }
    }
  }
  return null;
}

/**
 * Extracts dynamic-import target sets for each loader element returned by an array-returning function.
 *
 * @param {Record<string, unknown> | null} bindingNode
 * @param {string} relUrl
 * @returns {Array<Set<string>>}
 */
function extractReturnedLoaderArrayTargets(bindingNode, relUrl) {
  if (!bindingNode) return [];
  let arrayExpr = null;
  /** @param {unknown} node */
  function findArrayReturn(node) {
    if (!node || typeof node !== 'object' || arrayExpr) return;
    if (Array.isArray(node)) {
      for (const item of node) findArrayReturn(item);
      return;
    }
    const rec = /** @type {Record<string, unknown>} */ (node);
    if (rec.type === 'ReturnStatement' && rec.argument?.type === 'ArrayExpression') {
      arrayExpr = rec.argument;
      return;
    }
    if (rec.type === 'ArrowFunctionExpression' && rec.body?.type === 'ArrayExpression') {
      arrayExpr = rec.body;
      return;
    }
    for (const key of Object.keys(rec)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      const val = rec[key];
      if (val && typeof val === 'object') findArrayReturn(val);
    }
  }
  findArrayReturn(bindingNode);
  if (!arrayExpr || !Array.isArray(arrayExpr.elements)) return [];
  return arrayExpr.elements.map((element) => {
    const targets = new Set();
    collectDynamicImportsFromAst(element, relUrl, targets);
    return targets;
  });
}

/**
 * Extracts normalized dist-relative static ES module dependencies from a built JS file.
 *
 * @param {string} relUrl
 * @param {Map<string, string[]>} cache
 * @returns {string[]}
 */
function getStaticDeps(relUrl, cache) {
  if (cache.has(relUrl)) return cache.get(relUrl);
  const fullPath = path.join(DIST_DIR, relUrl);
  if (!existsSync(fullPath)) {
    cache.set(relUrl, []);
    return [];
  }
  const code = readFileSync(fullPath, 'utf8');
  const parsed = parseSync(relUrl, code, { sourceType: 'module' });
  const deps = new Set();

  for (const node of parsed.program.body) {
    let specifier = null;
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportAllDeclaration' ||
        node.type === 'ExportNamedDeclaration') &&
      node.source &&
      typeof node.source.value === 'string'
    ) {
      specifier = node.source.value;
    }
    if (!specifier) continue;
    const resolved = resolveModuleSpecifier(relUrl, specifier);
    if (resolved) deps.add(resolved);
  }

  const list = [...deps];
  cache.set(relUrl, list);
  return list;
}

/**
 * Computes the transitive static closure of a set of dist-relative JS entry URLs.
 *
 * @param {Iterable<string>} entryUrls
 * @param {Map<string, string[]>} cache
 * @returns {Set<string>}
 */
function collectStaticClosure(entryUrls, cache) {
  const visited = new Set();
  const queue = [];
  for (const url of entryUrls) {
    if (!visited.has(url)) {
      visited.add(url);
      queue.push(url);
    }
  }
  while (queue.length > 0) {
    const current = queue.shift();
    for (const dep of getStaticDeps(current, cache)) {
      if (!visited.has(dep)) {
        visited.add(dep);
        if (existsSync(path.join(DIST_DIR, dep))) {
          queue.push(dep);
        }
      }
    }
  }
  return visited;
}

const staticDepsCache = new Map();
const precachedJsUrls = [...precachedSet].filter((u) => u.endsWith('.js'));
for (const entryUrl of precachedJsUrls) {
  const fullPath = path.join(DIST_DIR, entryUrl);
  if (!existsSync(fullPath)) {
    problems.push(`precached JS chunk ${entryUrl} is missing from ${DIST_DIR}/`);
    continue;
  }
  const visited = new Set([entryUrl]);
  const queue = [entryUrl];
  const missingDeps = new Set();

  while (queue.length > 0) {
    const current = queue.shift();
    for (const dep of getStaticDeps(current, staticDepsCache)) {
      if (!precachedSet.has(dep)) {
        missingDeps.add(dep);
      }
      if (!visited.has(dep)) {
        visited.add(dep);
        if (existsSync(path.join(DIST_DIR, dep))) {
          queue.push(dep);
        }
      }
    }
  }

  if (missingDeps.size > 0) {
    problems.push(
      `precached JS chunk ${entryUrl} has unprecached static dependencies: ${[...missingDeps].sort().join(', ')}`,
    );
  }
}

// Verify every dynamic import of the built offlineBriefingAsync chunk is covered
// by either the install-time precache or the warmed static closure of offlineWorkspaceWarmup,
// and verify lazy-backup-transfer is in the shell warmup closure with all dynamic imports covered.
let verifiedBriefingDynamicCount = 0;
let verifiedBackupTransferDynamicCount = 0;
let verifiedTransfersWarmupCount = 0;
if (!existsSync(ASSETS_DIR)) {
  problems.push(`${ASSETS_DIR} directory is missing`);
} else {
  const assetFiles = readdirSync(ASSETS_DIR);
  const briefingFile = assetFiles.find(
    (name) => name.startsWith('offlineBriefingAsync-') && name.endsWith('.js'),
  );
  const warmupFile = assetFiles.find(
    (name) => name.startsWith('offlineWorkspaceWarmup-') && name.endsWith('.js'),
  );
  const backupTransferFile = assetFiles.find(
    (name) => name.startsWith('lazy-backup-transfer-') && name.endsWith('.js'),
  );
  const transferDecisionQueuesFile = assetFiles.find(
    (name) => name.startsWith('lazy-transfer-decision-queues-') && name.endsWith('.js'),
  );
  const transfersShortlistFile = assetFiles.find(
    (name) => name.startsWith('lazy-transfers-shortlist-') && name.endsWith('.js'),
  );
  const reportExportFile = assetFiles.find(
    (name) => name.startsWith('shared-lazy-report-export-') && name.endsWith('.js'),
  );

  if (!briefingFile) {
    problems.push(`no built offlineBriefingAsync-*.js chunk found in ${ASSETS_DIR}`);
  }
  if (!warmupFile) {
    problems.push(`no built offlineWorkspaceWarmup-*.js chunk found in ${ASSETS_DIR}`);
  }
  if (!backupTransferFile) {
    problems.push(`no built lazy-backup-transfer-*.js chunk found in ${ASSETS_DIR}`);
  }
  if (!transferDecisionQueuesFile) {
    problems.push(`no built lazy-transfer-decision-queues-*.js chunk found in ${ASSETS_DIR}`);
  }
  if (!transfersShortlistFile) {
    problems.push(`no built lazy-transfers-shortlist-*.js chunk found in ${ASSETS_DIR}`);
  }
  if (!reportExportFile) {
    problems.push(`no built shared-lazy-report-export-*.js chunk found in ${ASSETS_DIR}`);
  }

  if (briefingFile && warmupFile) {
    const briefingRel = path.posix.join('assets', briefingFile);
    const warmupRel = path.posix.join('assets', warmupFile);

    const briefingCode = readFileSync(path.join(DIST_DIR, briefingRel), 'utf8');
    const briefingAst = parseSync(briefingRel, briefingCode, { sourceType: 'module' });
    const briefingDynamicTargets = new Set();
    collectDynamicImportsFromAst(briefingAst.program, briefingRel, briefingDynamicTargets);

    const depLoadersNode = findExportedBindingNode(
      briefingAst.program,
      'getOfflineBriefingDependencyLoaders',
    );
    const depLoaderTargetsByIndex = extractReturnedLoaderArrayTargets(depLoadersNode, briefingRel);

    const warmupCode = readFileSync(path.join(DIST_DIR, warmupRel), 'utf8');
    const warmupAst = parseSync(warmupRel, warmupCode, { sourceType: 'module' });
    const warmupEntryUrls = new Set([warmupRel]);
    collectDynamicImportsFromAst(warmupAst.program, warmupRel, warmupEntryUrls);

    const indexedBriefingDepCalls = [
      ...warmupCode.matchAll(/getOfflineBriefingDependencyLoaders\(\)\[(\d+)\]/g),
    ].map((match) => Number(match[1]));
    if (indexedBriefingDepCalls.length > 0) {
      for (const idx of indexedBriefingDepCalls) {
        const targets = depLoaderTargetsByIndex[idx];
        if (targets) {
          for (const target of targets) warmupEntryUrls.add(target);
        }
      }
    } else if (/getOfflineBriefingDependencyLoaders\s*\(/.test(warmupCode)) {
      for (const targets of depLoaderTargetsByIndex) {
        for (const target of targets) warmupEntryUrls.add(target);
      }
    }

    const warmedClosure = collectStaticClosure(warmupEntryUrls, staticDepsCache);
    const coveredSet = new Set([...precachedSet, ...warmedClosure]);
    const uncoveredBriefingDeps = [...briefingDynamicTargets]
      .filter((dep) => !coveredSet.has(dep))
      .sort();

    if (uncoveredBriefingDeps.length > 0) {
      problems.push(
        `offlineBriefingAsync (${briefingRel}) has dynamic imports missing from precache and offlineWorkspaceWarmup closure: ${uncoveredBriefingDeps.join(', ')}`,
      );
    } else {
      verifiedBriefingDynamicCount = briefingDynamicTargets.size;
    }

    if (backupTransferFile) {
      const backupTransferRel = path.posix.join('assets', backupTransferFile);
      let shellLoadersNode = findExportedBindingNode(
        warmupAst.program,
        'getOfflineShellWarmupLoaders',
      );
      if (!shellLoadersNode) {
        let shellCalleeName = null;
        /** @param {unknown} node */
        const findShellLoaderBranch = (node) => {
          if (!node || typeof node !== 'object' || shellLoadersNode || shellCalleeName) return;
          if (Array.isArray(node)) {
            for (const item of node) findShellLoaderBranch(item);
            return;
          }
          const rec = /** @type {Record<string, unknown>} */ (node);
          if (rec.type === 'ConditionalExpression' && rec.test && typeof rec.test === 'object') {
            const test = /** @type {Record<string, unknown>} */ (rec.test);
            if (test.type === 'BinaryExpression') {
              const isShellLiteral =
                extractStaticString(/** @type {Record<string, unknown>} */ (test.left)) ===
                  'shell' ||
                extractStaticString(/** @type {Record<string, unknown>} */ (test.right)) ===
                  'shell';
              if (isShellLiteral) {
                const branch =
                  test.operator === '===' || test.operator === '=='
                    ? /** @type {Record<string, unknown> | undefined} */ (rec.consequent)
                    : test.operator === '!==' || test.operator === '!='
                      ? /** @type {Record<string, unknown> | undefined} */ (rec.alternate)
                      : undefined;
                if (branch?.type === 'CallExpression' && branch.callee?.type === 'Identifier') {
                  shellCalleeName = /** @type {{ name?: string }} */ (branch.callee).name ?? null;
                  return;
                }
                if (branch?.type === 'ArrayExpression') {
                  shellLoadersNode = { type: 'ReturnStatement', argument: branch };
                  return;
                }
              }
            }
          }
          for (const key of Object.keys(rec)) {
            if (key === 'loc' || key === 'start' || key === 'end') continue;
            const val = rec[key];
            if (val && typeof val === 'object') findShellLoaderBranch(val);
          }
        };
        findShellLoaderBranch(warmupAst.program);
        if (!shellLoadersNode && shellCalleeName) {
          for (const stmt of warmupAst.program.body) {
            if (stmt.type === 'FunctionDeclaration' && stmt.id?.name === shellCalleeName) {
              shellLoadersNode = stmt;
              break;
            }
            if (stmt.type === 'VariableDeclaration' && Array.isArray(stmt.declarations)) {
              for (const declarator of stmt.declarations) {
                if (declarator?.id?.name === shellCalleeName) {
                  shellLoadersNode = declarator;
                  break;
                }
              }
              if (shellLoadersNode) break;
            }
          }
        }
      }
      const shellLoaderTargets = extractReturnedLoaderArrayTargets(shellLoadersNode, warmupRel);
      const shellEntryUrls = new Set();
      for (const targets of shellLoaderTargets) {
        for (const target of targets) shellEntryUrls.add(target);
      }
      const shellWarmedClosure = collectStaticClosure(shellEntryUrls, staticDepsCache);

      if (shellEntryUrls.size === 0 || !shellWarmedClosure.has(backupTransferRel)) {
        problems.push(
          `lazy-backup-transfer (${backupTransferRel}) is missing from getOfflineShellWarmupLoaders closure in ${warmupRel}`,
        );
      }

      const backupTransferCode = readFileSync(path.join(DIST_DIR, backupTransferRel), 'utf8');
      const backupTransferAst = parseSync(backupTransferRel, backupTransferCode, {
        sourceType: 'module',
      });
      const backupTransferDynamicTargets = new Set();
      collectDynamicImportsFromAst(
        backupTransferAst.program,
        backupTransferRel,
        backupTransferDynamicTargets,
      );

      const uncoveredBackupTransferDeps = [...backupTransferDynamicTargets]
        .filter((dep) => !coveredSet.has(dep))
        .sort();

      if (uncoveredBackupTransferDeps.length > 0) {
        problems.push(
          `lazy-backup-transfer (${backupTransferRel}) has dynamic imports missing from precache and offlineWorkspaceWarmup closure: ${uncoveredBackupTransferDeps.join(', ')}`,
        );
      } else {
        verifiedBackupTransferDynamicCount = backupTransferDynamicTargets.size;
      }
    }

    const requiredTransfersWarmupChunks = [
      ['lazy-transfer-decision-queues', transferDecisionQueuesFile],
      ['lazy-transfers-shortlist', transfersShortlistFile],
      ['shared-lazy-report-export', reportExportFile],
    ];
    for (const [label, fileName] of requiredTransfersWarmupChunks) {
      if (!fileName) continue;
      const chunkRel = path.posix.join('assets', fileName);
      if (!coveredSet.has(chunkRel)) {
        problems.push(
          `${label} (${chunkRel}) is missing from precache and offlineWorkspaceWarmup closure in ${warmupRel}`,
        );
      } else {
        verifiedTransfersWarmupCount += 1;
      }
    }
  }
}

if (problems.length > 0) {
  console.error(`FAIL: service worker precache looks wrong (${urls.length} entries):`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

const bytes = Buffer.byteLength(source);
console.log(
  `ok: ${urls.length} files precached (${precachedJsUrls.length} JS chunks with verified static closure; ${verifiedBriefingDynamicCount} offlineBriefingAsync dynamic imports covered; lazy-backup-transfer in shell tier with ${verifiedBackupTransferDynamicCount} dynamic imports covered; ${verifiedTransfersWarmupCount}/3 Transfers decision queues, Shortlist, and report export chunks verified), sw.js is ${(bytes / 1024).toFixed(1)} KiB`,
);
