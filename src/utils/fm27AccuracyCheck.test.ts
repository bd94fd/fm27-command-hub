import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  checkFm27ResponseWarnings,
  HIDDEN_ATTRIBUTE_LEAK_PATTERNS,
  isRetiredFm24Role,
  RETIRED_FM24_ROLES,
} from './fm27AccuracyCheck.ts';
import { attachServerAccuracyWarnings } from '../../server/accuracyValidator.ts';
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
  assert.doesNotMatch(guardSource, /^\s*import\b.*(?:fm27Roles|fm27KnowledgeBase|\.json)/m);

  const evalSource = readFileSync(
    path.resolve(process.cwd(), 'src/utils/analystEvalAssertions.ts'),
    'utf8',
  );
  assert.match(
    evalSource,
    /import\s*\{[^}]*RETIRED_FM24_ROLES[^}]*\}\s*from\s*'\.\/fm27AccuracyCheck'/,
  );
  assert.match(
    evalSource,
    /import\s*\{[^}]*HIDDEN_ATTRIBUTE_LEAK_PATTERNS[^}]*\}\s*from\s*'\.\/fm27AccuracyCheck'/,
  );
  assert.doesNotMatch(evalSource, /const\s+RETIRED_FM24_ROLES\s*=/);
  assert.doesNotMatch(evalSource, /const\s+hiddenPattern\s*=/);
});

test('R279: checkFm27ResponseWarnings and attachServerAccuracyWarnings flag numeric hidden attributes', () => {
  assert.ok(HIDDEN_ATTRIBUTE_LEAK_PATTERNS.length > 0);

  const clean = checkFm27ResponseWarnings(
    'Scout reports highlight strong consistency, reliable big-match temperament, and low injury risk.',
  );
  assert.equal(clean.passed, true);
  assert.deepEqual(clean.warnings, []);

  for (const sample of [
    'His Consistency: 14 makes him dependable.',
    'Important Matches = 16 for finals.',
    'Watch his Injury Proneness: 16 before extending.',
    'Dirtiness: 13 increases card risk.',
  ]) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(check.passed, false, `Expected hidden attribute leak to be flagged: "${sample}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('hidden attribute')),
      `Expected hidden-attribute warning for "${sample}"`,
    );
  }

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const leakyPayload: Record<string, unknown> = {
      analysisMarkdown: 'Rotate him carefully due to Injury Proneness: 16.',
    };
    const warnings = attachServerAccuracyWarnings(leakyPayload, {
      route: '/api/fm27/tactical-chat',
    });
    assert.ok(warnings.length > 0);
    assert.ok(warnings.some((w) => w.includes('Injury Proneness: 16')));
    assert.deepEqual(leakyPayload.accuracyWarnings, warnings);

    const cleanPayload: Record<string, unknown> = {
      analysisMarkdown: 'Rotate him carefully based on recent match sharpness and workload.',
    };
    const cleanWarnings = attachServerAccuracyWarnings(cleanPayload, {
      route: '/api/fm27/tactical-chat',
    });
    assert.deepEqual(cleanWarnings, []);
    assert.equal('accuracyWarnings' in cleanPayload, false);
  } finally {
    console.warn = originalWarn;
  }
});

test('R279: isRetiredFm24Role rejects retired FM24 roles and variants while passing all 79 valid FM27 roles', () => {
  for (const role of RETIRED_FM24_ROLES) {
    assert.equal(isRetiredFm24Role(role), true, `Expected "${role}" to be rejected`);
  }
  assert.equal(isRetiredFm24Role('  mezzala  '), true);
  assert.equal(isRetiredFm24Role('Mezzala (Attack)'), true);
  assert.equal(isRetiredFm24Role('Segundo Volante (Support)'), true);
  assert.equal(isRetiredFm24Role(''), false);
  assert.equal(isRetiredFm24Role('   '), false);
  assert.equal(isRetiredFm24Role(null), false);
  assert.equal(isRetiredFm24Role(undefined), false);

  const rolesPath = path.resolve(process.cwd(), 'src/data/fm27Roles.json');
  const catalog = JSON.parse(readFileSync(rolesPath, 'utf8')) as Array<{ name: string }>;
  assert.equal(catalog.length, 79);
  for (const entry of catalog) {
    assert.equal(
      isRetiredFm24Role(entry.name),
      false,
      `Valid FM27 role "${entry.name}" must not be flagged as retired`,
    );
  }
});

test('fmSaveUiHelpers defaults to Full Sync across mobile/desktop and formats step timing labels', () => {
  assert.equal(shouldDefaultFastSync(390), false);
  assert.equal(shouldDefaultFastSync(1440), false);
  assert.equal(formatStepTimingLabel('step_2_players'), 'Squad (52 Attrs)');
  assert.equal(formatStepTimingLabel('totalDecodeMs'), 'Total');
  assert.equal(formatStepTimingLabel('custom_step_name'), 'custom step name');
});
