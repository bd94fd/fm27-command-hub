#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PERFORMANCE_BUDGETS, evaluateBundleBudget } from '../src/utils/performanceBudget.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(repoRoot, 'dist');
const indexPath = path.join(distDir, 'index.html');

if (!fs.existsSync(indexPath)) {
  console.error('dist/index.html is missing. Run `npm run build` before the budget check.');
  process.exit(1);
}

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(fullPath) : [fullPath];
  });
}

const gzipCache = new Map();
function gzipBytes(filePath) {
  if (!gzipCache.has(filePath)) {
    gzipCache.set(filePath, zlib.gzipSync(fs.readFileSync(filePath), { level: 9 }).length);
  }
  return gzipCache.get(filePath);
}

const files = walk(distDir);
const jsFiles = files.filter((filePath) => filePath.endsWith('.js'));
const appJsFiles = jsFiles.filter((filePath) => filePath.startsWith(path.join(distDir, 'assets')));
const fontFiles = files.filter((filePath) => filePath.endsWith('.woff2'));

const indexHtml = fs.readFileSync(indexPath, 'utf8');
const referencedFiles = [...indexHtml.matchAll(/\b(?:src|href)="([^"]+)"/g)]
  .map((match) => match[1])
  .filter((url) => url.startsWith('/') && !url.startsWith('//'))
  .map((url) => path.join(distDir, url.slice(1).split('?')[0]))
  .filter((filePath) => fs.existsSync(filePath));

const initialJsFiles = [...new Set(referencedFiles.filter((filePath) => filePath.endsWith('.js')))];
const initialCssFiles = [
  ...new Set(referencedFiles.filter((filePath) => filePath.endsWith('.css'))),
];
const initialJsGzip = initialJsFiles.reduce((total, filePath) => total + gzipBytes(filePath), 0);
const initialCssGzip = initialCssFiles.reduce((total, filePath) => total + gzipBytes(filePath), 0);
const initialFiles = new Set(initialJsFiles);
const asyncJsGzip = appJsFiles
  .filter((filePath) => !initialFiles.has(filePath))
  .map((filePath) => gzipBytes(filePath));

const swPath = path.join(distDir, 'sw.js');
const precacheEntries = fs.existsSync(swPath)
  ? new Set(
      [...fs.readFileSync(swPath, 'utf8').matchAll(/url:"([^"]+)"/g)].map((match) => match[1]),
    ).size
  : 0;

const measurement = {
  totalDistBytes: files.reduce((total, filePath) => total + fs.statSync(filePath).size, 0),
  totalJsGzipBytes: appJsFiles.reduce((total, filePath) => total + gzipBytes(filePath), 0),
  entryJsGzipBytes: initialJsGzip,
  initialCssGzipBytes: initialCssGzip,
  initialShellGzipBytes: gzipBytes(indexPath) + initialJsGzip + initialCssGzip,
  largestAsyncJsGzipBytes: asyncJsGzip.length > 0 ? Math.max(...asyncJsGzip) : 0,
  fontBytes: fontFiles.reduce((total, filePath) => total + fs.statSync(filePath).size, 0),
  precacheEntries,
};

const { bundle } = PERFORMANCE_BUDGETS;
const rows = [
  ['total dist size', measurement.totalDistBytes, bundle.totalDistBytes, 'bytes'],
  ['app JavaScript (gzip)', measurement.totalJsGzipBytes, bundle.totalJsGzipBytes, 'bytes'],
  ['initial JavaScript (gzip)', measurement.entryJsGzipBytes, bundle.entryJsGzipBytes, 'bytes'],
  ['initial CSS (gzip)', measurement.initialCssGzipBytes, bundle.initialCssGzipBytes, 'bytes'],
  [
    'initial shell transfer (gzip)',
    measurement.initialShellGzipBytes,
    bundle.initialShellGzipBytes,
    'bytes',
  ],
  [
    'largest lazy JavaScript chunk (gzip)',
    measurement.largestAsyncJsGzipBytes,
    bundle.largestAsyncJsGzipBytes,
    'bytes',
  ],
  ['font files', measurement.fontBytes, bundle.fontBytes, 'bytes'],
  ['service-worker precache entries', measurement.precacheEntries, bundle.precacheEntries, 'count'],
];

function format(value, unit) {
  if (unit === 'count') return String(value);
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  return `${(value / 1024).toFixed(1)} KiB`;
}

for (const [name, value, limit, unit] of rows) {
  console.log(`${name.padEnd(38)} ${format(value, unit).padStart(10)} / ${format(limit, unit)}`);
}

const violations = evaluateBundleBudget(measurement);
if (violations.length > 0) {
  console.error('\nPerformance budget exceeded:');
  for (const violation of violations) console.error(`  ${violation}`);
  process.exit(1);
}

console.log(
  `\nok: bundle within budget (${appJsFiles.length} app JS chunks, ${precacheEntries} precached files)`,
);
