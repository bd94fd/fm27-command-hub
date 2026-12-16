import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { checkFm27ResponseWarnings, RETIRED_FM24_ROLES } from './fm27AccuracyCheck.ts';
import { formatStepTimingLabel, shouldDefaultFastSync } from './fmSaveUiHelpers.ts';

test('checkFm27ResponseWarnings flags all 18 retired FM24 roles, legacy duties, and raw CA/PA leaks', () => {
  const clean = checkFm27ResponseWarnings(
    'Use a Channel Midfielder IP paired with a Tracking Winger OOP and a Central Outlet Centre Forward.',
  );
  assert.equal(clean.passed, true);
  assert.deepEqual(clean.warnings, []);

  assert.equal(RETIRED_FM24_ROLES.length, 18);
  for (const retiredRole of RETIRED_FM24_ROLES) {
    const check = checkFm27ResponseWarnings(`Deploy him as a ${retiredRole} on the flank.`);
    assert.equal(check.passed, false, `Expected "${retiredRole}" to be flagged`);
    assert.ok(
      check.warnings.some((w) => w.includes(retiredRole)),
      `Expected warning mentioning "${retiredRole}"`,
    );
  }

  const bad = checkFm27ResponseWarnings('Play him as a Mezzala (Attack) with CA 145 / PA 162.');
  assert.equal(bad.passed, false);
  assert.ok(bad.warnings.some((w) => w.includes('Mezzala')));
  assert.ok(bad.warnings.some((w) => w.includes('legacy FM24 duty')));
  assert.ok(bad.warnings.some((w) => w.includes('raw numeric CA/PA')));
});

test('R225: evals/analyst/promptfooconfig.yaml not-regex matches every entry in RETIRED_FM24_ROLES and analystEvalAssertions imports shared list', () => {
  const yamlPath = path.resolve(process.cwd(), 'evals/analyst/promptfooconfig.yaml');
  const yamlSource = readFileSync(yamlPath, 'utf8');
  const match = yamlSource.match(/-\s*type:\s*not-regex\s*\n\s*value:\s*'([^']*Mezzala[^']*)'/);
  assert.ok(match, 'Could not locate retired-role not-regex assertion in promptfooconfig.yaml');
  const pattern = match[1].replace(/\\\\/g, '\\');
  const regex = new RegExp(pattern, 'i');

  for (const role of RETIRED_FM24_ROLES) {
    assert.equal(
      regex.test(`Deploy him as a ${role} in possession.`),
      true,
      `promptfooconfig.yaml not-regex is missing retired FM24 role: "${role}"`,
    );
  }

  const guardSource = readFileSync(
    path.resolve(process.cwd(), 'src/utils/fm27AccuracyCheck.ts'),
    'utf8',
  );
  assert.doesNotMatch(guardSource, /^\s*import\b.*(?:fm27Roles|fm27KnowledgeBase)/m);

  const evalSource = readFileSync(
    path.resolve(process.cwd(), 'src/utils/analystEvalAssertions.ts'),
    'utf8',
  );
  assert.match(
    evalSource,
    /import\s*\{[^}]*RETIRED_FM24_ROLES[^}]*\}\s*from\s*'\.\/fm27AccuracyCheck'/,
  );
  assert.doesNotMatch(evalSource, /const\s+RETIRED_FM24_ROLES\s*=/);
});

test('fmSaveUiHelpers defaults to Full Sync across mobile/desktop and formats step timing labels', () => {
  assert.equal(shouldDefaultFastSync(390), false);
  assert.equal(shouldDefaultFastSync(1440), false);
  assert.equal(formatStepTimingLabel('step_2_players'), 'Squad (52 Attrs)');
  assert.equal(formatStepTimingLabel('totalDecodeMs'), 'Total');
  assert.equal(formatStepTimingLabel('custom_step_name'), 'custom step name');
});
