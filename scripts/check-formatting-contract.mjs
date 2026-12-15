#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Static formatting contract guard (`npm run check:formatting`).
 * Prevents regressions back to hardcoded £ strings, legacy `p/w` wage suffixes,
 * lowercase `£300m` currency caps, or non-canonical missing-value placeholders
 * (`'N/A'`, `: '—'`, `?? '—'`, `|| '—'`) inside `src/components/`.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const REPO_ROOT = process.cwd();
const COMPONENTS_DIR = join(REPO_ROOT, 'src', 'components');

/**
 * Known non-UI exceptions (e.g. input-sanitization regexes that strip currency
 * symbols from user-typed numeric fields).
 */
const ALLOWLIST_PATTERNS = [/raw\.replace\(\/\[\s*,\\s£\$€\]\/g/, /replace\(\/\[,\\s£\$€\]\/g/];

const RULES = [
  {
    id: 'hardcoded-gbp',
    description: 'hardcoded "£" symbol in UI component (use src/utils/formatting + useCurrency)',
    test(line) {
      if (!line.includes('£')) return false;
      if (ALLOWLIST_PATTERNS.some((rx) => rx.test(line))) return false;
      // Ignore comment lines
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        return false;
      }
      return true;
    },
  },
  {
    id: 'legacy-pw-suffix',
    description: 'legacy "p/w" wage suffix (use canonical "/wk" via formatWeeklyWage)',
    test(line) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        return false;
      }
      return /(?:\$\{[^}]+\}|\d|['"`]\s*)\s*p\/w\b/.test(line);
    },
  },
  {
    id: 'lowercase-million-cap',
    description: 'lowercase "m" currency suffix (use formatCappedMarketValue / uppercase "M")',
    test(line) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        return false;
      }
      return /[£€$]\d+(?:\.\d+)?m\b/.test(line);
    },
  },
  {
    id: 'non-canonical-na',
    description: 'non-canonical "N/A" placeholder (use MISSING_VALUE from src/utils/formatting)',
    test(line) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        return false;
      }
      return /['"`]N\/A['"`]/.test(line);
    },
  },
  {
    id: 'non-canonical-em-dash-fallback',
    description: 'non-canonical em-dash "—" fallback (use MISSING_VALUE from src/utils/formatting)',
    test(line) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        return false;
      }
      return /(?:\?\?|\|\||:)\s*['"]—['"]/.test(line);
    },
  },
];

function collectFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full));
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      files.push(full);
    }
  }
  return files;
}

const offenders = [];
const scannedFiles = collectFiles(COMPONENTS_DIR);

for (const file of scannedFiles) {
  const rel = relative(REPO_ROOT, file);
  const lines = readFileSync(file, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const rule of RULES) {
      if (rule.test(line)) {
        offenders.push(`${rel}:${i + 1} [${rule.id}]: ${rule.description}`);
      }
    }
  }
}

if (offenders.length > 0) {
  console.error(`Formatting contract check failed (${offenders.length} violation(s)):`);
  for (const item of offenders.slice(0, 30)) {
    console.error(`  - ${item}`);
  }
  if (offenders.length > 30) {
    console.error(`  ...and ${offenders.length - 30} more`);
  }
  process.exit(1);
}

console.log(
  `Formatting contract check ok — ${scannedFiles.length} component files scanned, 0 violations.`,
);
