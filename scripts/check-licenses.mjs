#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const ALLOWED = new Set([
  '0BSD',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BlueOak-1.0.0',
  'CC-BY-4.0',
  'CC0-1.0',
  'FSL-1.1-Apache-2.0',
  'ISC',
  'MIT',
  'MPL-2.0',
  'OFL-1.1',
  'Python-2.0',
  'Unlicense',
  'Zlib',
]);

function isAllowed(expression) {
  const cleaned = expression.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return false;
  if (/\s+OR\s+/i.test(cleaned)) {
    return cleaned.split(/\s+OR\s+/i).some(isAllowed);
  }
  if (/\s+AND\s+/i.test(cleaned)) {
    return cleaned.split(/\s+AND\s+/i).every(isAllowed);
  }
  const [base] = cleaned.split(/\s+WITH\s+/i);
  return ALLOWED.has(base);
}

const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const counts = new Map();
const rejected = [];
let total = 0;

for (const [path, entry] of Object.entries(lock.packages ?? {})) {
  if (!path.startsWith('node_modules/') || entry.dev || entry.link) continue;
  total += 1;
  const licence = typeof entry.license === 'string' ? entry.license : 'UNKNOWN';
  counts.set(licence, (counts.get(licence) ?? 0) + 1);
  if (!isAllowed(licence)) rejected.push({ path, licence });
}

const summary = [...counts.entries()]
  .sort((a, b) => a[0].localeCompare(b[0]))
  .map(([licence, count]) => `${licence} ${count}`)
  .join(', ');

if (rejected.length > 0) {
  console.error('Unapproved production licences:');
  for (const { path, licence } of rejected) console.error(`  ${path}: ${licence}`);
  process.exit(1);
}

console.log(`ok: ${total} production packages, ${summary}`);
