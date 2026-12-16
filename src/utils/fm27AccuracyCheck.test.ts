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

test('checkFm27ResponseWarnings flags all 26 retired FM24 roles, legacy duties, and raw CA/PA leaks', () => {
  const clean = checkFm27ResponseWarnings(
    'Use a Channel Midfielder IP paired with a Tracking Winger OOP and a Central Outlet Centre Forward. Keep him starting to anchor build-up play.',
  );
  assert.equal(clean.passed, true);
  assert.deepEqual(clean.warnings, []);

  assert.equal(RETIRED_FM24_ROLES.length, 26);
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

  const hiddenMatch = yamlSource.match(
    /-\s*type:\s*not-regex\s*\n\s*value:\s*'([^']*onsistency[^']*)'/,
  );
  assert.ok(
    hiddenMatch,
    'Could not locate hidden-attribute not-regex assertion in promptfooconfig.yaml',
  );
  const hiddenRegex = new RegExp(hiddenMatch[1].replace(/\\\\/g, '\\'));
  for (const sample of [
    'Consistency: 14',
    'Important Matches = 16',
    'Injury Proneness: 15',
    'Ambition: 18',
    'Professionalism 17',
    'Dirtiness: 13',
  ]) {
    assert.equal(
      hiddenRegex.test(sample),
      true,
      `promptfooconfig.yaml hidden-attribute not-regex missed: "${sample}"`,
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
    'His Ambition: 18 could trigger transfer requests.',
    'High Professionalism 17 accelerates training.',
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

test('R284: checkFm27ResponseWarnings respects clause-level negative context, flags IP/OOP phase conflation, and passes KB retired-role warning fact', () => {
  // Negative-context educational fact from fm27KnowledgeBase.ts must pass cleanly
  const kbFact =
    'Retired FM24 roles (Mezzala, Enganche, Trequartista, Carrilero, Raumdeuter, Segundo Volante) and legacy Defend/Support/Attack duties do not exist in FM27.';
  const kbCheck = checkFm27ResponseWarnings(kbFact);
  assert.equal(kbCheck.passed, true);
  assert.deepEqual(kbCheck.warnings, []);

  // Mixed positive + negative clauses: negative clause passes, positive clause still fails
  const mixed = checkFm27ResponseWarnings(
    'Mezzala does not exist in FM27. Instead, deploy him as a Regista in midfield.',
  );
  assert.equal(mixed.passed, false);
  assert.equal(
    mixed.warnings.some((w) => w.includes('Mezzala')),
    false,
  );
  assert.equal(
    mixed.warnings.some((w) => w.includes('Regista')),
    true,
  );

  // Phase conflation checks
  const oopAsIp = checkFm27ResponseWarnings(
    'Use a Holding Full-Back in possession to form a back three.',
  );
  assert.equal(oopAsIp.passed, false);
  assert.ok(oopAsIp.warnings.some((w) => w.includes('Holding Full-Back')));

  const ipAsOop = checkFm27ResponseWarnings('Set your winger to Inside Forward OOP.');
  assert.equal(ipAsOop.passed, false);
  assert.ok(ipAsOop.warnings.some((w) => w.includes('Inside Forward')));

  const negativePhase = checkFm27ResponseWarnings(
    'Holding Full-Back is not an IP role; use it out of possession.',
  );
  assert.equal(negativePhase.passed, true);

  // Client UI surfaces preserve and render accuracyWarnings
  const matchArchiveSrc = readFileSync(
    path.resolve(process.cwd(), 'src/components/MatchLogArchive.tsx'),
    'utf8',
  );
  const matchCardSrc = readFileSync(
    path.resolve(process.cwd(), 'src/components/MatchLogCard.tsx'),
    'utf8',
  );
  const snapshotSrc = readFileSync(
    path.resolve(process.cwd(), 'src/components/SaveSnapshotDiffPanel.tsx'),
    'utf8',
  );
  assert.match(matchArchiveSrc, /accuracyWarnings/);
  assert.match(matchCardSrc, /debrief\.accuracyWarnings/);
  assert.match(snapshotSrc, /aiBriefing\.accuracyWarnings/);
});
