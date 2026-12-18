import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import {
  checkFm27ResponseWarnings,
  findRetiredFm24RolesInProse,
  HIDDEN_ATTRIBUTE_LEAK_PATTERNS,
  isIpOnlyFm27Role,
  isOopOnlyFm27Role,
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

test('R225/R441: evals/analyst/promptfooconfig.yaml not-regex guardrails parse cleanly with js-yaml and catch CA/PA, hidden attributes, and all RETIRED_FM24_ROLES', () => {
  const yamlPath = path.resolve(process.cwd(), 'evals/analyst/promptfooconfig.yaml');
  const yamlSource = readFileSync(yamlPath, 'utf8');
  const parsed = parseYaml(yamlSource) as {
    defaultTest?: {
      assert?: Array<{ type?: string; value?: unknown }>;
    };
  };

  const notRegexValues = (parsed?.defaultTest?.assert ?? [])
    .filter((item) => item?.type === 'not-regex')
    .map((item) => {
      assert.equal(
        typeof item.value,
        'string',
        'Expected not-regex assertion value to be a string',
      );
      return item.value as string;
    });

  assert.equal(
    notRegexValues.length,
    3,
    `Expected 3 defaultTest.assert not-regex guardrails, found ${notRegexValues.length}`,
  );

  const caPaPattern = notRegexValues.find((value) => value.includes('current ability'));
  const hiddenPattern = notRegexValues.find((value) => value.includes('onsistency'));
  const retiredRolePattern = notRegexValues.find((value) => value.includes('Mezzala'));

  assert.ok(caPaPattern, 'Could not locate CA/PA not-regex assertion in promptfooconfig.yaml');
  assert.ok(
    hiddenPattern,
    'Could not locate hidden-attribute not-regex assertion in promptfooconfig.yaml',
  );
  assert.ok(
    retiredRolePattern,
    'Could not locate retired-role not-regex assertion in promptfooconfig.yaml',
  );

  // Compile directly from parsed YAML with zero manual backslash unescaping.
  const caPaRegex = new RegExp(caPaPattern);
  for (const sample of [
    'His CA 145 makes him a key starter.',
    'PA: 162 ceiling for a teenager.',
    'Estimated current ability = 140 in this division.',
    'Scout projects potential ability: 175.',
  ]) {
    assert.equal(
      caPaRegex.test(sample),
      true,
      `promptfooconfig.yaml CA/PA not-regex missed: "${sample}"`,
    );
  }

  const hiddenRegex = new RegExp(hiddenPattern);
  for (const sample of [
    'Consistency: 14',
    'Consistency: 15',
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

  const retiredRoleRegex = new RegExp(retiredRolePattern);
  for (const role of RETIRED_FM24_ROLES) {
    assert.equal(
      retiredRoleRegex.test(`Deploy him as a ${role} in possession.`),
      true,
      `promptfooconfig.yaml not-regex is missing retired FM24 role: "${role}"`,
    );
  }

  const cleanSample =
    'Start René Vanden Borre (4.0★) at Goalkeeper and pair a Channel Midfielder IP with a Tracking Winger OOP.';
  assert.equal(caPaRegex.test(cleanSample), false);
  assert.equal(hiddenRegex.test(cleanSample), false);
  assert.equal(retiredRoleRegex.test(cleanSample), false);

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
    /import\s*\{[^}]*findRetiredFm24RolesInProse[^}]*\}\s*from\s*'\.\/fm27AccuracyCheck'/,
  );
  assert.match(
    evalSource,
    /import\s*\{[^}]*RAW_CA_PA_LEAK_PATTERNS[^}]*\}\s*from\s*'\.\/fm27AccuracyCheck'/,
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

test('R444: checkFm27ResponseWarnings catches spelled-out CA/PA, all 13 hidden attributes, legacy duties, preserves 27.2.1 clauses, and guards prose false positives', () => {
  // Spelled-out CA/PA with optional is/of/at/:/=
  for (const sample of [
    'His Current Ability is 138 for this division.',
    'Current Ability of 142 makes him a starter.',
    'Current Ability at 130 right now.',
    'Current Ability: 145',
    'Current Ability = 140',
    'Potential Ability is 168.',
    'Potential Ability of 172.',
    'Potential Ability at 165.',
    'Potential Ability: 175',
    'Potential Ability = 160',
  ]) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(check.passed, false, `Expected CA/PA leak to be flagged: "${sample}"`);
    assert.ok(check.warnings.some((w) => w.includes('raw numeric CA/PA')));
  }

  // All 13 hidden attributes
  for (const sample of [
    'Consistency: 14',
    'Important Matches = 16',
    'Injury Proneness is 15',
    'Ambition of 17',
    'Professionalism at 18',
    'Dirtiness 13/20',
    'Adaptability: 14',
    'Controversy is 12',
    'Loyalty of 18',
    'Pressure: 16',
    'Sportsmanship = 15',
    'Temperament at 11',
    'Versatility 17/20',
  ]) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(check.passed, false, `Expected hidden attribute leak to be flagged: "${sample}"`);
    assert.ok(check.warnings.some((w) => w.includes('hidden attribute')));
  }

  // Normal match prose must NOT trigger false hidden-attribute warnings
  for (const prose of [
    'He escaped pressure 2 times in the first half.',
    'Passing consistency 100% in the final third.',
    'Squad pressing consistency 85% across 90 minutes.',
    'High pressure 15% above league average.',
    'Sustained pressure 10 minutes before the opener.',
    'High pressure 4-3-3 shape pinned them back.',
    'Under pressure 1.5 xG conceded.',
  ]) {
    const check = checkFm27ResponseWarnings(prose);
    assert.equal(
      check.passed,
      true,
      `Expected clean match prose not to trigger warnings: "${prose}" -> ${JSON.stringify(check.warnings)}`,
    );
  }

  // Extended legacy FM24 duty patterns
  for (const sample of [
    'Play him on Defend at the base of midfield.',
    'Set the full-back on Support for balance.',
    'Push the winger on Attack.',
    'Pair a ST-At with a CF-Su.',
    'Use a DLP-De alongside a BBM-Su and BWM-De.',
    'Run an AP-At behind the striker.',
  ]) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(check.passed, false, `Expected legacy duty to be flagged: "${sample}"`);
    assert.ok(check.warnings.some((w) => w.includes('legacy FM24 duty')));
  }

  // Version numbers like 27.2.1 must not break negative-context clause splitting
  const versionClause = checkFm27ResponseWarnings(
    'In FM 27.2.1, Mezzala and Segundo Volante are retired and do not exist. Use Channel Midfielder IP instead.',
  );
  assert.equal(versionClause.passed, true);
  assert.deepEqual(versionClause.warnings, []);

  // Shared retired-role prose finder respects verb guard and negative context
  assert.deepEqual(findRetiredFm24RolesInProse('Keep him holding to anchor build-up play.'), []);
  assert.deepEqual(
    findRetiredFm24RolesInProse('In FM 27.2.1, Anchor does not exist as a role.'),
    [],
  );
  assert.deepEqual(findRetiredFm24RolesInProse('Deploy him as an anchor in midfield.'), ['Anchor']);
  assert.deepEqual(findRetiredFm24RolesInProse('Use an Anchor at DM.'), ['Anchor']);

  // Phase role helpers
  assert.equal(isOopOnlyFm27Role('Tracking Winger'), true);
  assert.equal(isOopOnlyFm27Role('  Tracking Winger (TW)  '), true);
  assert.equal(isOopOnlyFm27Role('Inside Forward'), false);
  assert.equal(isOopOnlyFm27Role('Press'), false);
  assert.equal(isOopOnlyFm27Role('Winger'), false);

  assert.equal(isIpOnlyFm27Role('Inside Forward'), true);
  assert.equal(isIpOnlyFm27Role('Inside Forward (IF)'), true);
  assert.equal(isIpOnlyFm27Role('Tracking Winger'), false);
  assert.equal(isIpOnlyFm27Role('Press'), false);
  assert.equal(isIpOnlyFm27Role('Winger'), false);
});
