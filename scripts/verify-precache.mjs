#!/usr/bin/env node
// Fails the build when the service worker precaches nothing or almost nothing.
//
// This exists because a dependency override that looked harmless (minimatch
// forced past the version glob 11 expects) silently produced a service worker
// with an empty precache list: the app still built, still served, and lost
// offline support. See docs/dependency-security.md.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseSync } from 'oxc-parser';

const DIST_DIR = 'dist';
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
  const baseDir = path.posix.dirname(relUrl);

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
    const cleanSpec = specifier.split(/[?#]/)[0];
    if (!cleanSpec.startsWith('./') && !cleanSpec.startsWith('../') && !cleanSpec.startsWith('/')) {
      continue;
    }
    const resolved = cleanSpec.startsWith('/')
      ? path.posix.normalize(cleanSpec).replace(/^\/+/, '')
      : path.posix.normalize(path.posix.join(baseDir, cleanSpec)).replace(/^\.\//, '');
    deps.add(resolved);
  }

  const list = [...deps];
  cache.set(relUrl, list);
  return list;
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

if (problems.length > 0) {
  console.error(`FAIL: service worker precache looks wrong (${urls.length} entries):`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

const bytes = Buffer.byteLength(source);
console.log(
  `ok: ${urls.length} files precached (${precachedJsUrls.length} JS chunks with verified static closure), sw.js is ${(bytes / 1024).toFixed(1)} KiB`,
);
