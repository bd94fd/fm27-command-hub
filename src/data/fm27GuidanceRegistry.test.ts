/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R225 guidance provenance & consistency audit tests.
 * Ensures every verified_patch entry cites a primary HTTPS source URL and
 * prevents unsourced percentages, conflicting double-GW minute caps, or
 * unverified physics conversion formulas from re-entering `src/` or `server/`.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DOUBLE_GW_CONGESTION_DAYS,
  FM27_GUIDANCE_REGISTRY,
  FM27_GUIDANCE_RULES,
} from './fm27GuidanceRegistry';

function collectNonTestSourceFiles(rootDir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(rootDir)) {
    const full = path.join(rootDir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectNonTestSourceFiles(full));
    } else if (
      (entry.endsWith('.ts') || entry.endsWith('.tsx')) &&
      !entry.endsWith('.test.ts') &&
      !entry.endsWith('.test.tsx')
    ) {
      results.push(full);
    }
  }
  return results;
}

test('R225: FM27_GUIDANCE_REGISTRY enforces valid provenance tags and primary HTTPS URLs for verified_patch entries', () => {
  assert.equal(DOUBLE_GW_CONGESTION_DAYS, 4);
  assert.ok(FM27_GUIDANCE_RULES.length >= 4);

  const ids = new Set<string>();
  for (const rule of FM27_GUIDANCE_RULES) {
    assert.ok(!ids.has(rule.id), `Duplicate guidance rule id: ${rule.id}`);
    ids.add(rule.id);

    assert.ok(
      rule.provenance === 'verified_patch' || rule.provenance === 'coaching_guideline',
      `Invalid provenance on ${rule.id}: ${String(rule.provenance)}`,
    );
    assert.ok(rule.title.trim().length > 0, `Empty title on ${rule.id}`);
    assert.ok(rule.summary.trim().length > 0, `Empty summary on ${rule.id}`);
    assert.ok(rule.shortDirective.trim().length > 0, `Empty shortDirective on ${rule.id}`);

    if (rule.provenance === 'verified_patch') {
      assert.ok(
        typeof rule.sourceUrl === 'string' && rule.sourceUrl.trim().length > 0,
        `verified_patch rule "${rule.id}" must include a primary sourceUrl`,
      );
      const parsed = new URL(rule.sourceUrl);
      assert.equal(parsed.protocol, 'https:', `sourceUrl on "${rule.id}" must use HTTPS`);
      assert.ok(
        parsed.hostname.includes('footballmanager.com') ||
          parsed.hostname.includes('sports-interactive.com'),
        `verified_patch rule "${rule.id}" must link to a primary Sports Interactive domain`,
      );
    }
  }

  assert.equal(FM27_GUIDANCE_REGISTRY.doubleGameweekRotation.provenance, 'coaching_guideline');
  assert.equal(FM27_GUIDANCE_REGISTRY.tacticalEffectivenessFocus.provenance, 'verified_patch');
});

test('R225: no non-test file under src/ or server/ contains unsourced percentages, conflicting minute caps, or removed physics formulas', () => {
  const repoRoot = process.cwd();
  const files = [
    ...collectNonTestSourceFiles(path.join(repoRoot, 'src')),
    ...collectNonTestSourceFiles(path.join(repoRoot, 'server')),
  ];
  assert.ok(files.length > 50, 'Expected to audit all src/ and server/ source files');

  const forbiddenPatterns: Array<{ label: string; regex: RegExp }> = [
    { label: 'unsourced 13.8% injury claim', regex: /13\.8%/ },
    { label: 'unsourced 4.0% injury claim', regex: /4\.0%/ },
    { label: 'unsourced 51+ familiarity threshold', regex: /\b51\+/ },
    { label: 'misleading 180-minute cap label', regex: /180-minute/i },
    { label: 'conflicting <=125 minute cap', regex: /<=\s*125\b/ },
    { label: 'conflicting 125-135 minute cap', regex: /\b125[–-]135\b/ },
    { label: 'removed topSpeedMps formula', regex: /8\.05\s*\+\s*0\.11\s*\*\s*pace/ },
    { label: 'removed jumpHeightMeters formula', regex: /\(jumpingReach\s*\+\s*5\)\s*\/\s*30/ },
    { label: 'removed sprintDrainRate formula', regex: /2\.5\s*-\s*0\.075\s*\*\s*stamina/ },
  ];

  const violations: string[] = [];
  for (const filePath of files) {
    const content = readFileSync(filePath, 'utf8');
    const rel = path.relative(repoRoot, filePath);
    for (const check of forbiddenPatterns) {
      if (check.regex.test(content)) {
        violations.push(`${rel}: matched ${check.label}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden unsourced claims or formulas:\n${violations.join('\n')}`,
  );
});
