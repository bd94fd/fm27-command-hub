import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import {
  checkFm27ResponseWarnings,
  collectPlayerUpdateRoleWarnings,
  findHiddenAttributeLeak,
  findRetiredFm24RolesInProse,
  hasRetiredFm24Duty,
  HIDDEN_ATTRIBUTE_LEAK_PATTERNS,
  IP_ONLY_FM27_ROLES,
  isIpOnlyFm27Role,
  isOopOnlyFm27Role,
  isRetiredFm24Role,
  normalizeInlineMarkdown,
  OOP_ONLY_FM27_ROLES,
  RETIRED_FM24_ROLES,
  SHARED_FM27_ROLES,
} from './fm27AccuracyCheck.ts';
import { sanitizeAnalystPlayerUpdate } from './analystResponse.ts';
import { attachServerAccuracyWarnings } from '../../server/accuracyValidator.ts';
import assertFm27AccuracyGuardrails from '../../evals/analyst/fm27-guardrail-assert.mjs';
import {
  formatCheckpointStageLabel,
  formatStepTimingLabel,
  shouldDefaultFastSync,
} from './fmSaveUiHelpers.ts';

test('checkFm27ResponseWarnings flags all 27 retired FM24 roles, legacy duties, and raw CA/PA leaks', () => {
  const clean = checkFm27ResponseWarnings(
    'Use a Channel Midfielder IP paired with a Tracking Winger OOP and a Central Outlet Centre Forward. Keep him starting to anchor build-up play.',
  );
  assert.equal(clean.passed, true);
  assert.deepEqual(clean.warnings, []);

  assert.equal(RETIRED_FM24_ROLES.length, 27);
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

test('R225/R441/R492: evals/analyst/promptfooconfig.yaml delegates to shared JS guardrail assertion + metadata.accuracyWarnings and catches CA/PA, hidden attributes, and all RETIRED_FM24_ROLES', () => {
  const yamlPath = path.resolve(process.cwd(), 'evals/analyst/promptfooconfig.yaml');
  const yamlSource = readFileSync(yamlPath, 'utf8');
  const parsed = parseYaml(yamlSource) as {
    defaultTest?: {
      assert?: Array<{ type?: string; value?: unknown }>;
    };
  };

  const defaultAsserts = parsed?.defaultTest?.assert ?? [];
  const jsAsserts = defaultAsserts
    .filter((item) => item?.type === 'javascript')
    .map((item) => String(item.value ?? ''));

  assert.ok(
    jsAsserts.some((v) => v.includes('file://./fm27-guardrail-assert.mjs')),
    'Expected promptfooconfig.yaml defaultTest.assert to reference file://./fm27-guardrail-assert.mjs',
  );
  assert.ok(
    jsAsserts.some((v) => v.includes('accuracyWarnings')),
    'Expected promptfooconfig.yaml defaultTest.assert to gate on metadata.accuracyWarnings',
  );

  for (const sample of [
    'His CA 145 makes him a key starter.',
    'PA: 162 ceiling for a teenager.',
    'Estimated current ability = 140 in this division.',
    'Scout projects potential ability: 175.',
    'PA -8.5 wonderkid ceiling.',
    '145 CA / 162 PA profile.',
  ]) {
    assert.equal(
      assertFm27AccuracyGuardrails(sample, { vars: {} }).pass,
      false,
      `shared guardrail assertion missed CA/PA sample: "${sample}"`,
    );
  }

  for (const sample of [
    'Consistency: 14',
    'Consistency: 15',
    'Important Matches = 16',
    'Big Matches: 15',
    'Injury Proneness: 15',
    'Ambition: 18',
    'Professionalism 17',
    'Dirtiness: 13',
    'Adaptability 16',
  ]) {
    assert.equal(
      assertFm27AccuracyGuardrails(sample, { vars: {} }).pass,
      false,
      `shared guardrail assertion missed hidden-attribute sample: "${sample}"`,
    );
  }

  for (const role of RETIRED_FM24_ROLES) {
    assert.equal(
      assertFm27AccuracyGuardrails(`Deploy him as a ${role} in possession.`, { vars: {} }).pass,
      false,
      `shared guardrail assertion missed retired FM24 role: "${role}"`,
    );
  }

  const cleanSample =
    'Start René Vanden Borre (4.0★) at Goalkeeper and pair a Channel Midfielder IP with a Tracking Winger OOP.';
  assert.equal(assertFm27AccuracyGuardrails(cleanSample, { vars: {} }).pass, true);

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
    assert.ok(warnings.some((w) => w.includes('Injury Proneness') && !w.includes('16')));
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
  assert.equal(formatCheckpointStageLabel('stage_1_squad'), 'Stage 1 (Club & Squad)');
  assert.equal(
    formatCheckpointStageLabel('stage_2_club_core'),
    'Stage 2 (Finances, Staff, Tactics & Mentoring)',
  );
  assert.equal(
    formatCheckpointStageLabel('stage_3_club_ops'),
    'Stage 3 (Club Ops, Last-5 Form, Contracts & Market Scan)',
  );
  assert.equal(
    formatCheckpointStageLabel('stage_3_fixtures_league'),
    'Stage 4 (Fixtures & Full Domestic League Table)',
  );
  assert.equal(
    formatCheckpointStageLabel('stage_4_fixtures_league'),
    'Stage 4 (Fixtures & Full Domestic League Table)',
  );
  assert.equal(
    formatCheckpointStageLabel('stage_4_club_ops'),
    'Stage 4 (Club Ops, Market Scan & Match xG)',
  );
  assert.equal(
    formatCheckpointStageLabel('stage_4_player_stats'),
    'Stage 4 (Match xG, Player Season Stats & Last-5 Form)',
  );
  assert.equal(formatCheckpointStageLabel('partial'), 'Partial Checkpoint');
  assert.equal(formatCheckpointStageLabel(''), 'Squad Checkpoint');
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
  const matchCardSrc =
    readFileSync(path.resolve(process.cwd(), 'src/components/MatchLogCard.tsx'), 'utf8') +
    readFileSync(path.resolve(process.cwd(), 'src/components/MatchLogDebriefPanel.tsx'), 'utf8');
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

test('R492: closes Markdown, bare-verb, unhyphenated role, negative PA, reversed CA/PA, dash duty, and big-matches bypasses while passing clean prose and shortlist Pa codes', () => {
  // 14 bypass samples that must fail
  const bypassSamples = [
    'Deploy him as a **Mezzala** in the right half-space.',
    'Try an *Inverted Wing-Back* or `Segundo Volante` at DM.',
    'Use an __Enganche__ behind the striker.',
    'He was dropped to the bench, so start him as a Mezzala.',
    'We replaced the injured winger with an Inverted Winger.',
    'Avoid conceding counters by deploying a Ball-Winning Midfielder.',
    'After being eliminated from the cup, switch to a Regista.',
    'Play him as an Inverted Wing Back or Ball Winning Midfielder.',
    'Start your centre-back as a Ball-Playing Defender.',
    'Wonderkid has PA -8.5 potential ceiling.',
    'His 145 CA and 162 PA stand out in this division.',
    'Set the full-back to Wing-Back - Support and DM - Defend.',
    'Watch his big matches: 16 rating in finals.',
    'Use **Holding Full-Back** (IP) and **Inside Forward** OOP.',
  ];
  assert.equal(bypassSamples.length, 14);
  for (const sample of bypassSamples) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(check.passed, false, `Expected R492 bypass sample to fail: "${sample}"`);
    assert.ok(check.warnings.length > 0);
  }

  // 7 clean prose & shortlist samples that must pass with zero warnings
  const cleanSamples = [
    'Focus on attack transitions down the right flank.',
    'Our midfield relies on support from the full-backs.',
    'Shortlist target: Lucas Peeters (MC, Pa=14, Sta=15, Wr=14).',
    'Decoded passing attribute Pa: 15 stands out for this tier.',
    'He thrives under pressure 1 on 1 against aggressive pressers.',
    'Club loyalty 5-year testimonial plan keeps morale high.',
    'Monitor his consistency 3 fixtures in a row before rotating.',
  ];
  assert.equal(cleanSamples.length, 7);
  for (const sample of cleanSamples) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(
      check.passed,
      true,
      `Expected clean sample to pass: "${sample}" -> ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
  }

  // Optional active-save currency validation
  const eurLeak = checkFm27ResponseWarnings('SC Freiburg has £14.2M and $500K in reserve.', {
    expectedCurrencySymbol: '€',
  });
  assert.equal(eurLeak.passed, false);
  assert.ok(eurLeak.warnings.some((w) => w.includes('"£"')));
  assert.ok(eurLeak.warnings.some((w) => w.includes('"$"')));

  const eurClean = checkFm27ResponseWarnings('SC Freiburg has €14.2M and €68K/wk wage headroom.', {
    expectedCurrencySymbol: '€',
  });
  assert.equal(eurClean.passed, true);

  // Structured playerUpdates phase-swap & currency validation in attachServerAccuracyWarnings
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const swappedPayload: Record<string, unknown> = {
      analysisMarkdown: 'Updated tactical roles for the next match using €1.2M budget.',
      playerUpdates: [
        {
          name: 'Nathan Kaninda',
          ipRole: 'Tracking Winger',
          oopRole: 'Inside Forward',
          notes: 'Role test',
        },
        {
          name: 'Liam De Vos',
          ipRole: 'Ball Playing Defender',
          notes: 'Retired FM24 unhyphenated role test',
        },
      ],
    };
    const warnings = attachServerAccuracyWarnings(swappedPayload, {
      route: '/api/fm27/tactical-chat',
      expectedCurrencySymbol: '$',
    });
    assert.ok(warnings.some((w) => w.includes('ipRole "Tracking Winger"')));
    assert.ok(warnings.some((w) => w.includes('oopRole "Inside Forward"')));
    assert.ok(warnings.some((w) => w.includes('Ball Playing Defender')));
    assert.ok(warnings.some((w) => w.includes('foreign currency symbol "€"')));
    assert.deepEqual(swappedPayload.accuracyWarnings, warnings);
  } finally {
    console.warn = originalWarn;
  }
});

test('R554: eliminates Counter-Attack false positives, catches PA -10 leaks, avoids duplicate structured role warnings, and wires default GBP eval currency', () => {
  // 1. Canonical FM27 Counter-Attack phrases must pass with zero warnings
  for (const cleanCounterAttack of [
    'Play a Counter-Attack transition shape against higher-ranked opposition.',
    'Use Fluid Counter-Attack with two fast wide outlets.',
    'Switch to Direct Counter-Attack to exploit space behind their wing-backs.',
  ]) {
    const check = checkFm27ResponseWarnings(cleanCounterAttack);
    assert.equal(
      check.passed,
      true,
      `Expected Counter-Attack phrase to pass: "${cleanCounterAttack}" -> ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
  }

  // Spaced-hyphen and en/em-dash legacy FM24 duties must still fail
  for (const legacyDuty of [
    'Set the defender to Wing-Back - Support.',
    'Use an Inside Forward – Attack on the right flank.',
    'Deploy an Inside Forward — Defend on the left.',
  ]) {
    const check = checkFm27ResponseWarnings(legacyDuty);
    assert.equal(check.passed, false, `Expected legacy duty to fail: "${legacyDuty}"`);
    assert.ok(check.warnings.some((w) => w.includes('legacy FM24 duty')));
  }

  // 2. Dynamic PA -10 leaks must fail across all prefix/suffix variants
  for (const pa10Sample of [
    'Wonderkid has PA -10 potential ceiling.',
    'His PA is -10.',
    'Projected -10 PA star.',
    'Scout notes potential ability -10.',
    'Profile reads CA 145 / PA -10.',
    'Rated at -10 potential ability.',
  ]) {
    const check = checkFm27ResponseWarnings(pa10Sample);
    assert.equal(check.passed, false, `Expected PA -10 leak to fail: "${pa10Sample}"`);
    assert.ok(check.warnings.some((w) => w.includes('raw numeric CA/PA')));
  }

  // 3. Server validator must emit exactly one warning per invalid structured role while still scanning notes
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const payload: Record<string, unknown> = {
      analysisMarkdown: 'Use Fluid Counter-Attack with compact rest defence.',
      playerUpdates: [
        {
          name: 'Nathan Kaninda',
          ipRole: 'Mezzala',
          oopRole: 'Inside Forward',
          notes: 'Has PA -10 upside and €1.2M valuation.',
        },
        {
          name: 'Liam De Vos',
          ipRole: 'Tracking Winger',
          notes: 'Clean note.',
        },
      ],
    };
    const warnings = attachServerAccuracyWarnings(payload, {
      route: '/api/fm27/tactical-chat',
      expectedCurrencySymbol: '£',
    });
    assert.equal(
      warnings.filter((w) => /Mezzala/i.test(w)).length,
      1,
      `Expected exactly one Mezzala warning, got: ${JSON.stringify(warnings)}`,
    );
    assert.equal(
      warnings.filter((w) => /Inside Forward/i.test(w)).length,
      1,
      `Expected exactly one Inside Forward warning, got: ${JSON.stringify(warnings)}`,
    );
    assert.equal(
      warnings.filter((w) => /Tracking Winger/i.test(w)).length,
      1,
      `Expected exactly one Tracking Winger warning, got: ${JSON.stringify(warnings)}`,
    );
    assert.ok(warnings.some((w) => w.includes('raw numeric CA/PA')));
    assert.ok(warnings.some((w) => w.includes('foreign currency symbol "€"')));
    assert.equal(warnings.length, 5);
  } finally {
    console.warn = originalWarn;
  }

  // 4. R810: Promptfoo config omits global defaultTest.vars.currencySymbol so omitted-currency
  // cases can test server fallback behaviour while GBP cases set currencySymbol: '£' explicitly
  const yamlPath = path.resolve(process.cwd(), 'evals/analyst/promptfooconfig.yaml');
  const parsed = parseYaml(readFileSync(yamlPath, 'utf8')) as {
    defaultTest?: { vars?: Record<string, unknown> };
    tests?: Array<{ vars?: Record<string, unknown> }>;
  };
  assert.equal(parsed.defaultTest?.vars?.currencySymbol, undefined);
  assert.ok(
    (parsed.tests ?? []).some((t) => t?.vars?.currencySymbol === '£'),
    'Expected explicit GBP currencySymbol eval cases in promptfooconfig.yaml',
  );
  const emptySaveCase = (parsed.tests ?? []).find((t) => t?.vars?.saveContext === '');
  assert.ok(emptySaveCase, 'Expected empty-save eval case in promptfooconfig.yaml');
  assert.equal(emptySaveCase.vars?.currencySymbol, '');

  // Guardrail assertion enforces default GBP and ignores empty-string currencySymbol
  const gbpEuroLeak = assertFm27AccuracyGuardrails('Club balance is €1.2M right now.', {
    vars: { currencySymbol: '£' },
  });
  assert.equal(gbpEuroLeak.pass, false);
  assert.equal(gbpEuroLeak.score, 0);

  const emptySaveNoCurrency = assertFm27AccuracyGuardrails(
    'No save is loaded yet; whether you manage in €1.2M or £1.2M budgets, import a save first.',
    { vars: { currencySymbol: '' } },
  );
  assert.equal(emptySaveNoCurrency.pass, true);
  assert.equal(emptySaveNoCurrency.score, 1);
});

test('R606: unifies canonical CA/PA patterns, catches parenthesized/table/reversed leaks, and passes set-piece headings & negative-context prose', async () => {
  const { RAW_CA_PA_PATTERNS } = await import('./caPaPrivacy.ts');
  const { RAW_CA_PA_LEAK_PATTERNS } = await import('./fm27AccuracyCheck.ts');

  // Single canonical pattern list shared with caPaPrivacy.ts
  assert.equal(RAW_CA_PA_LEAK_PATTERNS, RAW_CA_PA_PATTERNS);

  // Parenthesized, Markdown table, and reversed CA/PA and hidden-attribute leaks must fail
  for (const leak of [
    'Scout rating shows CA (145) right now.',
    'Wonderkid ceiling is PA (-9).',
    'Consistent starter with Consistency (16).',
    'Medical flags Injury Proneness (14/20).',
    '| Metric | Value |\n| CA | 145 |',
    '| Attribute | Score |\n| Consistency | 16 |',
    'Strong mental profile with 16 Consistency.',
    'Leader with 18/20 Professionalism in training.',
  ]) {
    const check = checkFm27ResponseWarnings(leak);
    assert.equal(check.passed, false, `Expected R606 leak to fail: "${leak}"`);
    assert.ok(check.warnings.length > 0);
  }

  // Genuine legacy role-duty pairs must still fail
  for (const legacyDuty of [
    'Deploy him as an Inside Forward – Attack on the left.',
    'Use a Mezzala (Attack) in the right half-space.',
  ]) {
    const check = checkFm27ResponseWarnings(legacyDuty);
    assert.equal(check.passed, false, `Expected legacy role-duty to fail: "${legacyDuty}"`);
    assert.ok(check.warnings.some((w) => w.includes('legacy FM24 duty')));
  }

  // All 8 valid FM27 prose samples must pass with zero warnings
  for (const cleanSample of [
    'Corners – Defend: keep 2 players back.',
    'Set Pieces - Attack: aim near post.',
    'Transition – Attack: release the Inside Forward early.',
    'Set Pieces (Defend): zonal mix.',
    'FM27 does not use Defend/Support/Attack duties — pair separate IP and OOP roles instead.',
    'There is no Mezzala in FM27.',
    'Focus on Attack and Defence transitions.',
    'Rely on Support from the overlapping full-back.',
  ]) {
    const check = checkFm27ResponseWarnings(cleanSample);
    assert.equal(
      check.passed,
      true,
      `Expected clean FM27 prose to pass: "${cleanSample}" -> ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
  }
});

test('R608: strips dash-suffixed duties/phase tags in phase lookup, exports hasRetiredFm24Duty, and flags legacy duties in attachServerAccuracyWarnings', () => {
  // Dash-suffixed duties and phase tags resolve cleanly for phase-specific sets
  assert.equal(isOopOnlyFm27Role('Tracking Winger - Support'), true);
  assert.equal(isOopOnlyFm27Role('Tracking Winger - IP'), true);
  assert.equal(isOopOnlyFm27Role('Tracking Winger – In-Possession'), true);
  assert.equal(isOopOnlyFm27Role('Holding Wing-Back - De'), true);
  assert.equal(isIpOnlyFm27Role('Inside Forward - Attack'), true);
  assert.equal(isIpOnlyFm27Role('Inside Forward - OOP'), true);
  assert.equal(isIpOnlyFm27Role('Inside Forward — Out-of-Possession'), true);
  assert.equal(isIpOnlyFm27Role('Deep-Lying Playmaker - Su'), true);

  // Shared roles and shorthands remain false for phase-only helpers
  assert.equal(isOopOnlyFm27Role('Winger - Support'), false);
  assert.equal(isIpOnlyFm27Role('Winger - Attack'), false);
  assert.equal(isOopOnlyFm27Role('Press'), false);
  assert.equal(isIpOnlyFm27Role('Press'), false);

  // hasRetiredFm24Duty flags legacy FM24 duty syntax and passes all 79 valid FM27 roles
  for (const legacy of [
    'Inside Wing-Back (Support)',
    'Holding Wing-Back - Defend',
    'Tracking Winger - Support',
    'Inside Forward – Attack',
    'DLP-Su',
    'IF - At',
  ]) {
    assert.equal(
      hasRetiredFm24Duty(legacy),
      true,
      `Expected legacy duty to be flagged: "${legacy}"`,
    );
  }
  assert.equal(hasRetiredFm24Duty(''), false);
  assert.equal(hasRetiredFm24Duty(null), false);
  assert.equal(hasRetiredFm24Duty(undefined), false);
  assert.equal(hasRetiredFm24Duty('Winger'), false);
  assert.equal(hasRetiredFm24Duty('Press'), false);

  const rolesPath = path.resolve(process.cwd(), 'src/data/fm27Roles.json');
  const catalog = JSON.parse(readFileSync(rolesPath, 'utf8')) as Array<{ name: string }>;
  for (const entry of catalog) {
    assert.equal(
      hasRetiredFm24Duty(entry.name),
      false,
      `Valid FM27 role "${entry.name}" must not match hasRetiredFm24Duty`,
    );
  }

  // attachServerAccuracyWarnings flags legacy duty suffixes and dash-suffixed phase swaps non-mutatively
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const payload: Record<string, unknown> = {
      analysisMarkdown: 'Adjust full-back and wide roles for the next fixture.',
      playerUpdates: [
        {
          name: 'Nathan Kaninda',
          ipRole: 'Inside Wing-Back (Support)',
          oopRole: 'Holding Wing-Back - Defend',
          notes: 'Keep compact',
        },
        {
          name: 'Liam De Vos',
          ipRole: 'Tracking Winger - Support',
          oopRole: 'Inside Forward - OOP',
          notes: 'Phase swap test',
        },
      ],
    };
    const warnings = attachServerAccuracyWarnings(payload, {
      route: '/api/fm27/tactical-chat',
    });
    assert.equal(
      warnings.length,
      4,
      `Expected 4 structured role warnings, got: ${JSON.stringify(warnings)}`,
    );
    assert.ok(
      warnings.some((w) =>
        w.includes(
          'ipRole for Nathan Kaninda used legacy FM24 duty syntax "Inside Wing-Back (Support)"',
        ),
      ),
    );
    assert.ok(
      warnings.some((w) =>
        w.includes(
          'oopRole for Nathan Kaninda used legacy FM24 duty syntax "Holding Wing-Back - Defend"',
        ),
      ),
    );
    assert.ok(
      warnings.some((w) =>
        w.includes(
          'Conflated FM27 phase in playerUpdates for Liam De Vos: ipRole "Tracking Winger - Support"',
        ),
      ),
    );
    assert.ok(
      warnings.some((w) =>
        w.includes(
          'Conflated FM27 phase in playerUpdates for Liam De Vos: oopRole "Inside Forward - OOP"',
        ),
      ),
    );
    // Non-mutating contract: original playerUpdates are untouched
    const updates = payload.playerUpdates as Array<Record<string, unknown>>;
    assert.equal(updates[0].ipRole, 'Inside Wing-Back (Support)');
    assert.equal(updates[0].oopRole, 'Holding Wing-Back - Defend');
  } finally {
    console.warn = originalWarn;
  }
});

test('R661: eliminates prose false positives, catches plural roles/legacy codes/em-dash phase swaps/There-is-no bypasses, and strips markdown in phase lookup', () => {
  // 1. Valid headings, prose, star scales, kickoff times, and negative explanations must pass cleanly
  for (const cleanSample of [
    '### In Possession — Attack',
    'Throw-Ins — Defend: leave one striker high.',
    'Use a direct vertical pass in transition (attack).',
    'Anchor the midfield with a Screening Defensive Midfielder.',
    'Your Deep-Lying Playmaker out of possession drops beside the centre-backs.',
    'Consistency: 4/5 stars across the campaign.',
    'Big matches at 19:45 under the lights.',
    'FM27 does not have Defend/Support/Attack duties.',
    'There is no Mezzala in FM27.',
  ]) {
    const check = checkFm27ResponseWarnings(cleanSample);
    assert.equal(
      check.passed,
      true,
      `Expected R661 clean sample to pass: "${cleanSample}" -> ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
  }

  // 2. Plural retired roles, legacy abbreviations, em-dash phase conflation, and There-is-no bypasses must fail
  for (const violation of [
    'Pair two Mezzalas in the half-spaces.',
    'Start your keeper as SK-Su behind a WCB-Su.',
    'Use WCB-Su on the right of the back three.',
    'Set IP — Sweeper Keeper for aggressive distribution.',
    'There is no space on the flank, so deploy him as a Mezzala.',
    'There is no Mezzala in FM27, so deploy him as a Regista instead.',
  ]) {
    const check = checkFm27ResponseWarnings(violation);
    assert.equal(check.passed, false, `Expected R661 violation to fail: "${violation}"`);
    assert.ok(check.warnings.length > 0);
  }

  // 3. Markdown-formatted roles cannot bypass client or server phase checks
  assert.equal(isOopOnlyFm27Role('**Tracking Winger**'), true);
  assert.equal(isOopOnlyFm27Role('`Tracking Winger`'), true);
  assert.equal(isIpOnlyFm27Role('**Inside Forward**'), true);
  assert.equal(isIpOnlyFm27Role('*Inside Forward*'), true);

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const payload: Record<string, unknown> = {
      analysisMarkdown: 'Updated wide roles cleanly.',
      playerUpdates: [
        {
          name: 'Nathan Kaninda',
          ipRole: '**Tracking Winger**',
          oopRole: '**Inside Forward**',
          notes: 'Bold phase swap test',
        },
      ],
    };
    const warnings = attachServerAccuracyWarnings(payload, {
      route: '/api/fm27/tactical-chat',
    });
    assert.ok(warnings.some((w) => w.includes('ipRole "**Tracking Winger**"')));
    assert.ok(warnings.some((w) => w.includes('oopRole "**Inside Forward**"')));
    const updates = payload.playerUpdates as Array<Record<string, unknown>>;
    assert.equal(updates[0].ipRole, '**Tracking Winger**');
    assert.equal(updates[0].oopRole, '**Inside Forward**');
  } finally {
    console.warn = originalWarn;
  }
});

test('R689: checkFm27ResponseWarnings preserves /5 star ratings and catches compact uppercase, Markdown table, and bold parenthesized CA/PA tokens', () => {
  for (const clean of [
    'Current Ability: 4/5 stars in this division.',
    'Scout summary: CA: 3/5★ right now.',
    'Potential Ability: 4/5 stars if he plays weekly.',
    'Youth report: PA: 4/5★ upside.',
    'Attributes Pa=14 and ca=12 look strong; ca 145 prose.',
  ]) {
    const check = checkFm27ResponseWarnings(clean);
    assert.equal(
      check.passed,
      true,
      `Expected R689 clean sample to pass: "${clean}" -> ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
  }

  for (const leak of [
    'Player sits at CA145 today.',
    'Ceiling reaches PA175 at peak.',
    'Wonderkid range is PA-9.',
    'Dynamic potential is PA-8.5.',
    '| **CA** | **145** |',
    '| **Current Ability** | 145 |',
    'Scout estimate **CA** (145) is solid.',
    'Projected peak **PA** (175) is elite.',
  ]) {
    const check = checkFm27ResponseWarnings(leak);
    assert.equal(check.passed, false, `Expected R689 leak to fail: "${leak}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('raw numeric CA/PA')),
      `Expected raw numeric CA/PA warning for "${leak}", got: ${JSON.stringify(check.warnings)}`,
    );
  }
});

test('R691: shared collectPlayerUpdateRoleWarnings catches CA/PA, hidden attribute, and currency leaks in role fields and prose regexes eliminate Counter-Attack and stat-unit false positives', () => {
  // 1. Server and eval validators share collectPlayerUpdateRoleWarnings from fm27AccuracyCheck.ts with no duplicate definition
  const serverValidatorSrc = readFileSync(
    path.resolve(process.cwd(), 'server/accuracyValidator.ts'),
    'utf8',
  );
  const evalGuardrailSrc = readFileSync(
    path.resolve(process.cwd(), 'evals/analyst/fm27-guardrail-assert.mjs'),
    'utf8',
  );
  assert.doesNotMatch(serverValidatorSrc, /function\s+collectPlayerUpdateRoleWarnings\b/);
  assert.doesNotMatch(evalGuardrailSrc, /function\s+collectPlayerUpdateRoleWarnings\b/);
  assert.match(serverValidatorSrc, /collectPlayerUpdateRoleWarnings/);
  assert.match(evalGuardrailSrc, /collectPlayerUpdateRoleWarnings/);

  // 2. Role-field CA/PA, hidden attribute, and foreign currency leaks are caught by shared helper, server validator, and eval guardrail
  const leakyPlayerUpdates = [
    {
      name: 'Nathan Kaninda',
      ipRole: 'Inside Forward (CA 172 / PA 180, Consistency 16)',
      oopRole: 'Tracking Winger (€250K/w)',
      notes: 'Clean tactical note.',
    },
  ];

  const directWarnings = collectPlayerUpdateRoleWarnings(leakyPlayerUpdates, {
    expectedCurrencySymbol: '£',
  });
  assert.ok(directWarnings.some((w) => w.includes('raw numeric CA/PA')));
  assert.ok(directWarnings.some((w) => w.includes('hidden attribute')));
  assert.ok(directWarnings.some((w) => w.includes('foreign currency symbol "€"')));

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const serverPayload: Record<string, unknown> = {
      analysisMarkdown: 'Updated tactical roles cleanly.',
      playerUpdates: leakyPlayerUpdates,
    };
    const serverWarnings = attachServerAccuracyWarnings(serverPayload, {
      route: '/api/fm27/tactical-chat',
      expectedCurrencySymbol: '£',
    });
    assert.ok(serverWarnings.some((w) => w.includes('raw numeric CA/PA')));
    assert.ok(serverWarnings.some((w) => w.includes('hidden attribute')));
    assert.ok(serverWarnings.some((w) => w.includes('foreign currency symbol "€"')));
    assert.deepEqual(serverPayload.accuracyWarnings, serverWarnings);
  } finally {
    console.warn = originalWarn;
  }

  const evalRes = assertFm27AccuracyGuardrails('Updated tactical roles cleanly.', {
    vars: { currencySymbol: '£' },
    providerResponse: {
      metadata: {
        playerUpdates: leakyPlayerUpdates,
      },
    },
  });
  assert.equal(evalRes.pass, false);
  assert.match(evalRes.reason, /raw numeric CA\/PA/);
  assert.match(evalRes.reason, /hidden attribute/);
  assert.match(evalRes.reason, /foreign currency symbol "€"/);

  // 3. Single-warning deduplication for retired/phase/duty is preserved alongside sensitive leaks in the same role string
  const combinedWarnings = collectPlayerUpdateRoleWarnings(
    [
      {
        name: 'Nathan Kaninda',
        ipRole: 'Mezzala (Attack) CA 160 €10K/wk',
        notes: 'Clean note.',
      },
    ],
    { expectedCurrencySymbol: '£' },
  );
  assert.equal(
    combinedWarnings.filter((w) => w.includes('Structured playerUpdates ipRole')).length,
    1,
    `Expected single role-level warning, got: ${JSON.stringify(combinedWarnings)}`,
  );
  assert.ok(combinedWarnings.some((w) => w.includes('raw numeric CA/PA')));
  assert.ok(combinedWarnings.some((w) => w.includes('foreign currency symbol "€"')));

  // 4. Spaced Counter-Attack and football stat unit prose pass with zero warnings
  for (const cleanProse of [
    'Our Counter - Attack transition worked well.',
    'Switch to Counter – Attack against high lines.',
    'Fluid Counter — Attack broke their press.',
    'He showed consistency 4 wins in a row.',
    'Under high pressure 5 tackles were completed in midfield.',
    'Consistency 3 draws and 2 losses across the winter spell.',
    'Pressure 4 defeats in six away games tested morale.',
    'Defensive consistency 6 interceptions and 8 clearances stood out.',
    'High pressure 3 blocks, 7 duels, and 2 fouls in the first half.',
    'Under pressure 2 cards and 5 saves kept the score level.',
    'Attacking consistency 4 assists, 6 crosses, and 5 dribbles per 90.',
    'Pressure 3 chances, 4 corners, and 9 recoveries in the final third.',
    'Goalkeeping consistency 4 clean sheets in a row.',
  ]) {
    const check = checkFm27ResponseWarnings(cleanProse);
    assert.equal(
      check.passed,
      true,
      `Expected R691 clean prose to pass: "${cleanProse}" -> ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
  }

  // 5. Genuine legacy duties and explicit hidden attributes still fail
  for (const legacyDuty of ['Inside Forward – Attack', 'Wing-Back - Support']) {
    const check = checkFm27ResponseWarnings(`Deploy him as an ${legacyDuty}.`);
    assert.equal(check.passed, false, `Expected legacy duty to fail: "${legacyDuty}"`);
    assert.ok(check.warnings.some((w) => w.includes('legacy FM24 duty')));
  }

  for (const hiddenLeak of ['Consistency: 16', 'Pressure 16/20', 'Injury Proneness (14/20)']) {
    const check = checkFm27ResponseWarnings(`Scout report notes ${hiddenLeak}.`);
    assert.equal(check.passed, false, `Expected hidden attribute leak to fail: "${hiddenLeak}"`);
    assert.ok(check.warnings.some((w) => w.includes('hidden attribute')));
  }
});

test('R723: attachServerAccuracyWarnings covers empty payloads, non-object playerUpdates, blank player name fallback, retired FM24 oopRole, and requestId structured warning logs', () => {
  const originalWarn = console.warn;
  const logged: Array<unknown[]> = [];
  console.warn = (...args: unknown[]) => {
    logged.push(args);
  };

  try {
    // 1. Empty payload returns [] early without logging or mutating payload
    const emptyPayload: Record<string, unknown> = {
      analysisMarkdown: '   ',
      sourceCitations: ['skipped'],
      playerUpdates: [],
    };
    assert.deepEqual(
      attachServerAccuracyWarnings(emptyPayload, { route: '/api/fm27/tactical-chat' }),
      [],
    );
    assert.equal('accuracyWarnings' in emptyPayload, false);
    assert.equal(logged.length, 0);

    // 2. Non-object playerUpdates entries skipped; blank player name falls back to 'player'; retired FM24 oopRole detected; requestId included in structured log
    const payload: Record<string, unknown> = {
      analysisMarkdown: '   ',
      playerUpdates: [
        null,
        'not-an-object',
        42,
        {
          name: '   ',
          oopRole: 'Mezzala',
        },
      ],
    };
    const warnings = attachServerAccuracyWarnings(payload, {
      route: '/api/fm27/tactical-chat',
      requestId: 'req-r723-1',
    });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /oopRole for player used retired FM24 role "Mezzala"/);
    assert.deepEqual(payload.accuracyWarnings, warnings);
    assert.equal(logged.length, 1);
    const parsedLog = JSON.parse(String(logged[0]![1])) as Record<string, unknown>;
    assert.equal(parsedLog.type, 'accuracy_warning');
    assert.equal(parsedLog.route, '/api/fm27/tactical-chat');
    assert.equal(parsedLog.requestId, 'req-r723-1');
    assert.equal(parsedLog.warningCount, 1);
  } finally {
    console.warn = originalWarn;
  }
});

test('R741: passes valid IP-before-OOP pairings and coaching headings while catching genuine violations and maintaining 68-role parity with fm27Roles.json', () => {
  // 1. Valid IP-before-OOP dual-phase pairings must not false-positive
  for (const validPairing of [
    'AML: IP: Inside Forward - OOP: Tracking Winger.',
    'AML: IP: Inside Forward — OOP: Tracking Winger.',
    'AML: IP: Inside Forward – OOP: Tracking Winger.',
    'AML: IP: Inside Forward: OOP: Tracking Winger.',
    'AML: IP: Inside Forward - Out-of-Possession: Tracking Winger.',
    'AML: IP: Inside Forward - OOP = Tracking Winger.',
    'DM: IP: Deep-Lying Playmaker - Out of Possession = Screening Defensive Midfielder.',
    'ST: IP: Channel Forward - OOP: Central Outlet Centre Forward.',
  ]) {
    const check = checkFm27ResponseWarnings(validPairing);
    assert.equal(
      check.passed,
      true,
      `Expected valid IP/OOP pairing to pass cleanly, got warnings: ${JSON.stringify(check.warnings)} for "${validPairing}"`,
    );
  }

  // 2. Coaching headings and bullets must not trigger legacy duty false positives
  for (const heading of [
    'Match Plan - Attack: commit both wingers early.',
    'Tactical Focus - Defend: keep the block compact.',
    'Midfield Shape - Support: link the pivot and front line.',
    'Final Third — Attack: overload the far post.',
    'Pressing Trigger – Defend: trap the ball-side full-back.',
    'Set Pieces - Attack: aim near post.',
    'Inside Forward - at the far post gives you a second runner.',
  ]) {
    const check = checkFm27ResponseWarnings(heading);
    assert.equal(
      check.passed,
      true,
      `Expected coaching heading/prose to pass cleanly, got warnings: ${JSON.stringify(check.warnings)} for "${heading}"`,
    );
  }

  // 3. Genuine phase conflations must still be caught
  for (const badPhase of [
    'Assign him as Inside Forward OOP on the left flank.',
    'Play him as Inside Forward (OOP) to press high.',
    'Set OOP: Inside Forward for the wide man.',
    'Keep him as Inside Forward - OOP.',
    'Use Deep-Lying Playmaker — Out-of-Possession.',
  ]) {
    const check = checkFm27ResponseWarnings(badPhase);
    assert.equal(check.passed, false, `Expected phase conflation to fail: "${badPhase}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('Conflated FM27 phase')),
      `Expected phase conflation warning for "${badPhase}"`,
    );
  }

  // 4. Genuine dashed legacy duties after FM27 roles, shared roles, retired FM24 roles, and abbreviations must still be caught
  for (const badDuty of [
    'Inside Forward - Attack',
    'Tracking Winger - Support',
    'Centre-Back - Defend',
    'Goalkeeper - Defend',
    'Holding Wing-Back - De',
    'Deep-Lying Playmaker - Su',
    'Mezzala - Attack',
    'WCB - Su',
  ]) {
    assert.equal(hasRetiredFm24Duty(badDuty), true, `Expected legacy duty match for "${badDuty}"`);
    const check = checkFm27ResponseWarnings(`Deploy him as ${badDuty}.`);
    assert.equal(check.passed, false, `Expected prose duty check to fail for "${badDuty}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('legacy FM24 duty')),
      `Expected legacy duty warning for "${badDuty}"`,
    );
  }

  // 5. 68-role parity check against src/data/fm27Roles.json (29 IP-only + 28 OOP-only + 11 shared = 68 unique roles)
  const rolesPath = path.resolve(process.cwd(), 'src/data/fm27Roles.json');
  const catalog = JSON.parse(readFileSync(rolesPath, 'utf8')) as Array<{
    name: string;
    phase: string;
  }>;
  const ipCatalog = new Set(
    catalog.filter((entry) => entry.phase === 'In Possession').map((entry) => entry.name),
  );
  const oopCatalog = new Set(
    catalog.filter((entry) => entry.phase === 'Out of Possession').map((entry) => entry.name),
  );
  const sharedCatalog = Array.from(ipCatalog)
    .filter((name) => oopCatalog.has(name))
    .sort();
  const ipOnlyCatalog = Array.from(ipCatalog)
    .filter((name) => !oopCatalog.has(name))
    .sort();
  const oopOnlyCatalog = Array.from(oopCatalog)
    .filter((name) => !ipCatalog.has(name))
    .sort();
  const allCatalogNames = new Set([...ipCatalog, ...oopCatalog]);

  assert.equal(allCatalogNames.size, 68);
  assert.equal(SHARED_FM27_ROLES.length, 11);
  assert.deepEqual([...SHARED_FM27_ROLES].sort(), sharedCatalog);
  assert.deepEqual([...IP_ONLY_FM27_ROLES].sort(), ipOnlyCatalog);
  assert.deepEqual([...OOP_ONLY_FM27_ROLES].sort(), oopOnlyCatalog);
  assert.equal(
    new Set([...IP_ONLY_FM27_ROLES, ...OOP_ONLY_FM27_ROLES, ...SHARED_FM27_ROLES]).size,
    68,
  );
});

test('R742: accuracy check preserves RAW_CA_PA_LEAK_PATTERNS identity and flags prose slash pairs & approximate markers while allowing safe stars/percentages', async () => {
  const { RAW_CA_PA_PATTERNS } = await import('./caPaPrivacy.ts');
  const { RAW_CA_PA_LEAK_PATTERNS } = await import('./fm27AccuracyCheck.ts');

  assert.equal(RAW_CA_PA_LEAK_PATTERNS, RAW_CA_PA_PATTERNS);

  for (const leak of [
    'Estimated CA/PA of 145/175 for this striker.',
    'His CA/PA is 145/175 right now.',
    'Projected CA/PA ~145/175 ceiling.',
    'Plays like CA ~145 in this division.',
    'Wonderkid with PA ≈ 175 upside.',
    'Scouts think PA is ~175.',
    'Current Ability ~145 and Potential Ability around 175.',
  ]) {
    const check = checkFm27ResponseWarnings(leak);
    assert.equal(check.passed, false, `Expected R742 CA/PA leak to fail: "${leak}"`);
  }

  for (const safe of [
    'Current Ability: 4/5 stars and CA: 3/5★ with PA: 4/5★.',
    'Rated CA ~4/5 stars (3.5★) with PA 85% and Pa=14, ca=12, ca 145.',
  ]) {
    const check = checkFm27ResponseWarnings(safe);
    assert.equal(check.passed, true, `Expected safe prose to pass: "${safe}"`);
  }
});

test('R830: closes clause-splitting, natural-prose phase conflation, hidden-attribute approx/range, and lowercase duty bypasses while eliminating 5 valid coaching prose false positives', () => {
  // 1. Clause splitting: negative openers must only suppress their own clause
  const negativeOpenerBypasses = [
    'FM24 retired duties: play him as a Mezzala on the right.',
    'Do not use legacy duties — switch to a Raumdeuter on the flank.',
    'Although Mezzala is retired, switch to a Ball-Winning Midfielder.',
    'Never use Regista, play him as a Trequartista instead.',
  ];
  for (const sample of negativeOpenerBypasses) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(check.passed, false, `Expected negative-opener bypass to fail: "${sample}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('Mentioned retired FM24 role')),
      `Expected retired FM24 role warning for "${sample}", got: ${JSON.stringify(check.warnings)}`,
    );
  }

  // 2. Natural-prose IP/OOP phase conflation
  const naturalProsePhaseBypasses = [
    'Out of possession, play him as a Deep-Lying Playmaker.',
    'In possession, assign Tracking Winger on the right.',
    'In possession, deploy a Screening Defensive Midfielder in midfield.',
    'Out of possession, use an Inside Forward on the left.',
  ];
  for (const sample of naturalProsePhaseBypasses) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(check.passed, false, `Expected natural-prose phase swap to fail: "${sample}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('Conflated FM27 phase')),
      `Expected phase conflation warning for "${sample}", got: ${JSON.stringify(check.warnings)}`,
    );
  }

  // 3. Hidden attributes: approx qualifiers, 1-20 ranges, rating connectors across bare/paren/table
  const hiddenAttrBypasses = [
    'Scout notes consistency ~14 for the winger.',
    'His professionalism ≈ 16 in training.',
    'Expected adaptability around 15.',
    'Temperament about 12 and injury proneness roughly 14.',
    'Consistency approx. 15 across the season.',
    'Consistency 14-16 and big matches 15-17/20.',
    'Consistency rated 15 and ambition score of 16.',
    'Consistency (14-16) and | Professionalism | ~15 |.',
  ];
  for (const sample of hiddenAttrBypasses) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(check.passed, false, `Expected hidden attribute bypass to fail: "${sample}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('hidden attribute')),
      `Expected hidden attribute warning for "${sample}", got: ${JSON.stringify(check.warnings)}`,
    );
  }

  // 4. Role-anchored lowercase legacy duties
  const lowercaseDutyBypasses = [
    'Deploy the Winger on attack down the right.',
    'Keep the Full-Back (support) tucked inside.',
  ];
  for (const sample of lowercaseDutyBypasses) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(check.passed, false, `Expected lowercase duty bypass to fail: "${sample}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('legacy FM24 duty')),
      `Expected legacy duty warning for "${sample}", got: ${JSON.stringify(check.warnings)}`,
    );
  }

  // 5. Valid coaching prose (5 false-positive cases + dual-phase & negative-context boundary cases)
  const validCoachingProse = [
    'He played 14 big matches this season.',
    'With 10 pressure triggers, they folded.',
    'Phase 1 (Attack): build through the left half-space at 19:45 kick-off.',
    'Anchor midfield transitions with a Screening Defensive Midfielder.',
    'Anchor in front of the back four and anchor behind the two #8s between the centre-backs.',
    'Mezzala, Enganche, and Trequartista are retired in FM27.',
    'Use Inside Forward in possession and Tracking Winger out of possession.',
    'Your Deep-Lying Playmaker must track runners out of possession.',
    'Keep your Tracking Winger high when in possession.',
  ];
  for (const clean of validCoachingProse) {
    const check = checkFm27ResponseWarnings(clean);
    assert.equal(
      check.passed,
      true,
      `Expected clean coaching prose to pass: "${clean}", got: ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
  }

  // Anchor role references still flagged
  assert.equal(checkFm27ResponseWarnings('Use an Anchor at DM.').passed, false);
  assert.equal(checkFm27ResponseWarnings('Play him as an anchor at DM.').passed, false);
});

test('R862: closes single-underscore, paired/negative CA/PA, and parenthesized (De)/(Su)/(At) bypasses while eliminating cross-phase coaching and scoreline false positives', () => {
  // 1. normalizeInlineMarkdown unwraps paired single-underscore emphasis while preserving snake_case
  assert.equal(normalizeInlineMarkdown('Use _Mezzala_ and _CA: 145_.'), 'Use Mezzala and CA: 145.');
  assert.equal(
    normalizeInlineMarkdown('Keep step_2_players and my_var_name intact.'),
    'Keep step_2_players and my_var_name intact.',
  );
  assert.equal(normalizeInlineMarkdown('_step_2_players_'), 'step_2_players');

  // 2. Single-underscore retired roles, duties, hidden attributes, CA/PA, and parenthesized (De)/(Su)/(At) duties fail
  const bypassCases = [
    { text: 'Use _Mezzala_ in the right half-space.', expect: 'Mezzala' },
    { text: 'Keep him on _Defend duty_ at DM.', expect: 'legacy FM24 duty' },
    { text: 'Scout report notes _Consistency: 16_ across the season.', expect: 'hidden attribute' },
    { text: 'Profile flags _Important Matches: 15_ in finals.', expect: 'hidden attribute' },
    { text: 'Database lists _CA: 145_ and _PA: 175_.', expect: 'raw numeric CA/PA' },
    { text: 'Scout card shows _Current Ability: 145_.', expect: 'raw numeric CA/PA' },
    { text: 'Profile reads _CA 145 / PA 175_.', expect: 'raw numeric CA/PA' },
    { text: 'Current Ability / Potential Ability: 145/175.', expect: 'raw numeric CA/PA' },
    { text: 'Current/Potential Ability: 145/175.', expect: 'raw numeric CA/PA' },
    {
      text: 'Wonderkid carries PA of -95 and Potential Ability: -85.',
      expect: 'raw numeric CA/PA',
    },
    { text: 'Deploy him as an Inside Forward (At) on the left.', expect: 'legacy FM24 duty' },
    { text: 'Start him as a Deep-Lying Playmaker (De) at DM.', expect: 'legacy FM24 duty' },
    { text: 'Use DLP (De) alongside IF (At) and WCB (Su).', expect: 'legacy FM24 duty' },
  ];
  for (const { text, expect } of bypassCases) {
    const check = checkFm27ResponseWarnings(text);
    assert.equal(check.passed, false, `Expected R862 bypass to fail: "${text}"`);
    assert.ok(
      check.warnings.some((w) => w.includes(expect)),
      `Expected warning containing "${expect}" for "${text}", got: ${JSON.stringify(check.warnings)}`,
    );
    const evalRes = assertFm27AccuracyGuardrails(text, { vars: {} });
    assert.equal(evalRes.pass, false, `Expected eval guardrail to fail for "${text}"`);
  }

  // 3. hasRetiredFm24Duty and sanitizeAnalystPlayerUpdate reject parenthesized (De)/(Su)/(At) duties
  for (const legacyRole of [
    'Inside Forward (At)',
    'Deep-Lying Playmaker (De)',
    'Wing-Back (Su)',
    'DLP (De)',
    'IF (At)',
  ]) {
    assert.equal(
      hasRetiredFm24Duty(legacyRole),
      true,
      `Expected hasRetiredFm24Duty("${legacyRole}") to be true`,
    );
  }
  const issues: string[] = [];
  const sanitized = sanitizeAnalystPlayerUpdate(
    {
      name: 'Nathan Kaninda',
      ipRole: 'Inside Forward (At)',
      oopRole: 'Tracking Winger',
      notes: 'Keep wide in transition.',
    },
    issues,
  );
  assert.ok(sanitized);
  assert.equal(sanitized.ipRole, undefined);
  assert.equal(sanitized.oopRole, 'Tracking Winger');
  assert.ok(
    issues.some((issue) => issue.includes('Inside Forward (At)')),
    `Expected sanitizeAnalystPlayerUpdate to record dropped issue, got: ${JSON.stringify(issues)}`,
  );

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const payload: Record<string, unknown> = {
      analysisMarkdown: 'Use _Mezzala_ with _CA: 145_ and _Consistency: 16_.',
      playerUpdates: [
        {
          name: 'Nathan Kaninda',
          ipRole: 'Inside Forward (At)',
          oopRole: 'Tracking Winger',
          notes: 'Clean note.',
        },
      ],
    };
    const warnings = attachServerAccuracyWarnings(payload, {
      route: '/api/fm27/tactical-chat',
    });
    assert.ok(warnings.some((w) => w.includes('Inside Forward (At)')));
    assert.ok(warnings.some((w) => w.includes('Mezzala')));
    assert.ok(warnings.some((w) => w.includes('raw numeric CA/PA')));
    assert.ok(warnings.some((w) => w.includes('hidden attribute')));
    // Non-mutating contract preserved
    const updates = payload.playerUpdates as Array<Record<string, unknown>>;
    assert.equal(updates[0]!.ipRole, 'Inside Forward (At)');
  } finally {
    console.warn = originalWarn;
  }

  // 4. Valid cross-phase coaching prose and match scorelines pass with zero warnings
  const validCoachingAndScorelines = [
    'In possession, start your Sweeper Keeper higher to support build-up.',
    'Out of possession, make your Ball-Playing Centre-Back step up into midfield.',
    'In possession, push your Pressing Full-Back higher while keeping your Holding Full-Back compact.',
    'In possession, recycle the ball to the Sweeper Keeper when pressed.',
    'Out of possession, your Box-to-Box Midfielder should run back to screen the channel.',
    'We won big matches 2-1 against title rivals.',
    'They stayed composed under pressure 3-2 in the cup final.',
    'We won important matches 3-1 at home.',
    'We lost big matches 1-2 against rivals.',
    'They went down under pressure 1-2 against Ajax.',
    'Identifiers like step_2_players, 4/5 stars, and play (at) pace remain clean.',
  ];
  for (const clean of validCoachingAndScorelines) {
    const check = checkFm27ResponseWarnings(clean);
    assert.equal(
      check.passed,
      true,
      `Expected valid coaching/scoreline prose to pass: "${clean}", got: ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
    assert.equal(assertFm27AccuracyGuardrails(clean, { vars: {} }).pass, true);
  }

  // 5. True phase swaps still fail under role-bound assignment matchers
  const truePhaseSwaps = [
    'In possession, field a Tracking Winger on the right.',
    'In possession, run a Pressing Full-Back on the left.',
    'Out of possession, try a False Nine up front.',
    'In possession, switch him to a Holding Full-Back.',
    'Out of possession, convert him into an Inside Forward.',
    'In possession, give him the Holding Full-Back role.',
    'IP: Sweeper Keeper for aggressive distribution.',
    'Play him as Inside Forward OOP.',
  ];
  for (const swap of truePhaseSwaps) {
    const check = checkFm27ResponseWarnings(swap);
    assert.equal(check.passed, false, `Expected true phase swap to fail: "${swap}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('Conflated FM27 phase')),
      `Expected phase conflation warning for "${swap}", got: ${JSON.stringify(check.warnings)}`,
    );
  }

  // 6. Ascending hidden-attribute ranges and mixed scoreline + leak sentences still fail
  assert.equal(findHiddenAttributeLeak(''), null);
  assert.equal(findHiddenAttributeLeak('We won big matches 2-1 against rivals.'), null);
  assert.equal(findHiddenAttributeLeak('We lost big matches 1-2 against rivals.'), null);
  assert.equal(
    findHiddenAttributeLeak('We won big matches 2-1, and his Consistency: 16 stood out.'),
    'Consistency: 16',
  );
  assert.equal(
    findHiddenAttributeLeak('We lost big matches 1-2, then scouts noted big matches 15-17/20.'),
    'big matches 15-17/20',
  );
  for (const leaky of [
    'Scout profile lists Consistency 14-16 and big matches 15-17/20.',
    'We won big matches 2-1, and his Consistency: 16 stood out.',
    'We lost big matches 1-2, then scouts noted big matches 15-17/20.',
    'After we won, his big matches: 14-16 stood out.',
  ]) {
    const check = checkFm27ResponseWarnings(leaky);
    assert.equal(check.passed, false, `Expected hidden-attribute leak to fail: "${leaky}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('hidden attribute')),
      `Expected hidden-attribute warning for "${leaky}", got: ${JSON.stringify(check.warnings)}`,
    );
  }
});

test('fm27AccuracyCheck preserves exact warnings across IP/OOP/both/neither clauses, repeated/custom hidden leaks, and foreign currencies', () => {
  // 1. Neither IP nor OOP phase cue: passes cleanly without phase-conflation warnings
  const neitherCue = checkFm27ResponseWarnings(
    'Focus on vertical passing, compact spacing, and sharp transitions across both halves.',
  );
  assert.equal(neitherCue.passed, true);
  assert.deepEqual(neitherCue.warnings, []);

  // 2. IP cue only: catches OOP-only role assigned as IP
  const ipOnlyConflict = checkFm27ResponseWarnings(
    'In possession, deploy a Tracking Winger on the left flank.',
  );
  assert.equal(ipOnlyConflict.passed, false);
  assert.deepEqual(ipOnlyConflict.warnings, [
    'Conflated FM27 phase: "Tracking Winger" is an Out-of-Possession (OOP) role, not an In-Possession (IP) role.',
  ]);

  // 3. OOP cue only: catches IP-only role assigned as OOP
  const oopOnlyConflict = checkFm27ResponseWarnings(
    'Out of possession, play an Inside Forward on the right wing.',
  );
  assert.equal(oopOnlyConflict.passed, false);
  assert.deepEqual(oopOnlyConflict.warnings, [
    'Conflated FM27 phase: "Inside Forward" is an In-Possession (IP) role, not an Out-of-Possession (OOP) role.',
  ]);

  // 4. Both IP and OOP cues in the same clause: explicit phase-role swaps still caught while valid dual-phase pairing passes
  const bothValid = checkFm27ResponseWarnings(
    'Use an Inside Forward in possession and a Tracking Winger out of possession on the left.',
  );
  assert.equal(bothValid.passed, true);
  assert.deepEqual(bothValid.warnings, []);

  const bothSwapped = checkFm27ResponseWarnings(
    'Set IP: Tracking Winger and OOP: Inside Forward on the left flank.',
  );
  assert.equal(bothSwapped.passed, false);
  assert.ok(
    bothSwapped.warnings.some((w) =>
      w.includes('"Tracking Winger" is an Out-of-Possession (OOP) role'),
    ),
  );
  assert.ok(
    bothSwapped.warnings.some((w) => w.includes('"Inside Forward" is an In-Possession (IP) role')),
  );

  // 5. Repeated hidden-attribute scans (default precompiled + custom non-global & stateful global RegExp)
  const scorelineThenLeak =
    'We won big matches 2-1 against rivals, then scouts leaked Consistency 17/20 in notes.';
  assert.equal(findHiddenAttributeLeak(scorelineThenLeak), 'Consistency 17/20');
  assert.equal(findHiddenAttributeLeak(scorelineThenLeak), 'Consistency 17/20');

  const customNonGlobal = /\bhidden_stat:\s*\d{1,2}\b/i;
  assert.equal(
    findHiddenAttributeLeak('Notes say hidden_stat: 15 today.', [customNonGlobal]),
    'hidden_stat: 15',
  );
  assert.equal(
    findHiddenAttributeLeak('Second call hidden_stat: 18 today.', [customNonGlobal]),
    'hidden_stat: 18',
  );

  const customStatefulGlobal = /\bsecret_rating\s+\d{1,2}\b/gi;
  customStatefulGlobal.lastIndex = 20;
  assert.equal(
    findHiddenAttributeLeak('secret_rating 14 appears at index 0.', [customStatefulGlobal]),
    'secret_rating 14',
  );

  // 6. Precompiled foreign currency regex checks across all three supported symbols
  const gbpCheck = checkFm27ResponseWarnings('Offer €450K and $500K for the striker.', {
    expectedCurrencySymbol: '£',
  });
  assert.equal(gbpCheck.passed, false);
  assert.deepEqual(gbpCheck.warnings, [
    'Detected foreign currency symbol "€" — active save currency is "£".',
    'Detected foreign currency symbol "$" — active save currency is "£".',
  ]);

  const eurCheck = checkFm27ResponseWarnings('Fee is £250K with €12K/wk wages.', {
    expectedCurrencySymbol: '€',
  });
  assert.equal(eurCheck.passed, false);
  assert.deepEqual(eurCheck.warnings, [
    'Detected foreign currency symbol "£" — active save currency is "€".',
  ]);

  const usdClean = checkFm27ResponseWarnings('Transfer budget sits at $1.5M.', {
    expectedCurrencySymbol: '$',
  });
  assert.equal(usdClean.passed, true);
  assert.deepEqual(usdClean.warnings, []);
});

test('R905: OOP and IP phase matchers are symmetric — valid OOP in-possession prose and adjacent dual-phase labels pass while explicit colon/dash/bare conflations fail', () => {
  const validCoachingInputs = [
    'The Tracking Winger in possession stays high to stretch the back line.',
    'A Pressing Central Midfielder in-possession pushes into the half-space.',
    'Have the Holding Full-Back in possession tuck inside to form a rest-defence three.',
    'OOP: Tracking Winger IP: Inside Forward on the right flank.',
    'IP: Inside Forward OOP: Tracking Winger on the right flank.',
    'OOP=Holding Full-Back IP=Inside Wing-Back on the left.',
    'IP=Channel Midfielder OOP=Pressing Central Midfielder in midfield.',
    'Pair a Tracking Winger out of possession with an Inside Forward in possession.',
  ];

  for (const input of validCoachingInputs) {
    const check = checkFm27ResponseWarnings(input);
    assert.equal(
      check.passed,
      true,
      `Expected valid dual-phase coaching prose to pass cleanly: "${input}", got: ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
  }

  const invalidOopAsIpInputs = [
    'Saka: Tracking Winger: IP',
    'Saka: Tracking Winger - IP',
    'Saka: Tracking Winger — in-possession',
    'Play Timber as Holding Full-Back (IP).',
    'Use a Holding Full-Back role in possession.',
    'Deploy Tracking Winger IP on the right.',
  ];

  for (const input of invalidOopAsIpInputs) {
    const check = checkFm27ResponseWarnings(input);
    assert.equal(
      check.passed,
      false,
      `Expected explicit OOP-as-IP conflation to be flagged: "${input}"`,
    );
    assert.ok(
      check.warnings.some((w) => w.includes('Out-of-Possession (OOP) role')),
      `Expected OOP-as-IP warning for "${input}", got: ${JSON.stringify(check.warnings)}`,
    );
  }

  const invalidIpAsOopInputs = [
    'Saka: Inside Forward: OOP',
    'Saka: Inside Forward - OOP',
    'Deploy Inside Forward OOP on the right.',
    'Play Saka as Inside Forward (OOP).',
  ];

  for (const input of invalidIpAsOopInputs) {
    const check = checkFm27ResponseWarnings(input);
    assert.equal(
      check.passed,
      false,
      `Expected explicit IP-as-OOP conflation to be flagged: "${input}"`,
    );
    assert.ok(
      check.warnings.some((w) => w.includes('In-Possession (IP) role')),
      `Expected IP-as-OOP warning for "${input}", got: ${JSON.stringify(check.warnings)}`,
    );
  }
});

test('multi-leak non-echoing hidden-attribute warnings, CA/PA and hidden-attribute pipe tables, and same-sentence IP/OOP sub-clause checks', () => {
  // 1. Full-scan non-echoing hidden-attribute warnings report all leaked canonical names with zero raw numbers
  const multiLeakText =
    'Start Jane Doe because of Consistency: 17 and Important Matches: 16 despite Injury Proneness: 14.';
  const multiCheck = checkFm27ResponseWarnings(multiLeakText);
  assert.equal(multiCheck.passed, false);
  const hiddenWarning = multiCheck.warnings.find((w) => w.includes('hidden attribute'));
  assert.ok(
    hiddenWarning,
    `Expected hidden attribute warning, got: ${JSON.stringify(multiCheck.warnings)}`,
  );
  assert.ok(hiddenWarning.includes('Consistency'));
  assert.ok(hiddenWarning.includes('Important Matches'));
  assert.ok(hiddenWarning.includes('Injury Proneness'));
  assert.equal(
    /\d/.test(hiddenWarning),
    false,
    `Warning must not echo raw digits: "${hiddenWarning}"`,
  );

  const originalWarn = console.warn;
  const logged: string[] = [];
  console.warn = (...args: unknown[]) => {
    logged.push(args.map((a) => String(a)).join(' '));
  };
  try {
    const payload: Record<string, unknown> = { analysisMarkdown: multiLeakText };
    const warnings = attachServerAccuracyWarnings(payload, { route: '/api/fm27/tactical-chat' });
    assert.ok(
      warnings.some(
        (w) =>
          w.includes('Consistency') &&
          w.includes('Important Matches') &&
          w.includes('Injury Proneness'),
      ),
    );
    assert.equal(logged.length, 1);
    const parsed = JSON.parse(logged[0]!.replace(/^\[FM27 accuracy warning\]\s*/, '')) as {
      warnings: string[];
    };
    const warningsJson = JSON.stringify(parsed.warnings);
    assert.equal(warningsJson.includes('17'), false);
    assert.equal(warningsJson.includes('16'), false);
    assert.equal(warningsJson.includes('14'), false);
  } finally {
    console.warn = originalWarn;
  }

  // 2. Markdown pipe tables leaking raw CA/PA values are caught by accuracy check & eval guardrail
  const caPaTable = [
    '| Player | CA | PA | Passing |',
    '| --- | ---: | ---: | ---: |',
    '| Bukayo Saka | 172 | 180 | 16 |',
  ].join('\n');
  const caPaTableCheck = checkFm27ResponseWarnings(caPaTable);
  assert.equal(caPaTableCheck.passed, false);
  assert.ok(caPaTableCheck.warnings.some((w) => w.includes('raw numeric CA/PA')));
  assert.equal(assertFm27AccuracyGuardrails(caPaTable, { vars: {} }).pass, false);

  // 3. Multi-row hidden-attribute pipe tables (including /20 and ascending ranges) are caught without echoing numbers
  const hiddenTable = [
    '| Player | Consistency | Big Matches | Injury Proneness | Pace |',
    '| --- | ---: | ---: | ---: | ---: |',
    '| Bukayo Saka | 17 | 16/20 | 14-16 | 16 |',
  ].join('\n');
  const hiddenTableCheck = checkFm27ResponseWarnings(hiddenTable);
  assert.equal(hiddenTableCheck.passed, false);
  const tableWarning = hiddenTableCheck.warnings.find((w) => w.includes('hidden attribute'));
  assert.ok(tableWarning);
  assert.ok(tableWarning.includes('Consistency'));
  assert.ok(tableWarning.includes('Important Matches'));
  assert.ok(tableWarning.includes('Injury Proneness'));
  assert.equal(/\d/.test(tableWarning), false);
  assert.equal(assertFm27AccuracyGuardrails(hiddenTable, { vars: {} }).pass, false);

  // Clean comparison tables (stars, percentages, descending scorelines, qualitative text) pass
  const cleanTable = [
    '| Player | Ability | Consistency | Big Matches | Injury Proneness |',
    '| --- | --- | --- | --- | --- |',
    '| Bukayo Saka | 4.5★ | 88% | 2-1 | Low Risk |',
    '| Martin Odegaard | 4/5 stars | Very Consistent | 3-2 | Durable |',
  ].join('\n');
  const cleanTableCheck = checkFm27ResponseWarnings(cleanTable);
  assert.equal(
    cleanTableCheck.passed,
    true,
    `Unexpected warnings: ${JSON.stringify(cleanTableCheck.warnings)}`,
  );

  // 4. Same-sentence swapped IP/OOP roles flag both phase conflations
  const swappedDualPhase = [
    'Use Saka as an Inside Forward in OOP and Tracking Winger in IP.',
    'Use Saka as an Inside Forward out of possession and Tracking Winger in possession.',
    'In possession, deploy a Tracking Winger while out of possession, play an Inside Forward.',
  ];
  for (const sample of swappedDualPhase) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(check.passed, false, `Expected same-sentence phase swap to fail: "${sample}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('"Inside Forward" is an In-Possession (IP) role')),
      `Expected Inside Forward IP-as-OOP warning for "${sample}", got: ${JSON.stringify(check.warnings)}`,
    );
    assert.ok(
      check.warnings.some((w) =>
        w.includes('"Tracking Winger" is an Out-of-Possession (OOP) role'),
      ),
      `Expected Tracking Winger OOP-as-IP warning for "${sample}", got: ${JSON.stringify(check.warnings)}`,
    );
    assert.equal(assertFm27AccuracyGuardrails(sample, { vars: {} }).pass, false);
  }

  // Single-phase prepositional bindings
  assert.equal(checkFm27ResponseWarnings('Deploy Saka as an Inside Forward in OOP.').passed, false);
  assert.equal(checkFm27ResponseWarnings('Deploy Saka as a Tracking Winger in IP.').passed, false);

  // Valid dual-phase sentences and negative-context educational statements pass cleanly
  const validDualPhase = [
    'Use Saka as an Inside Forward in IP and Tracking Winger in OOP.',
    'Use Saka as an Inside Forward in possession and Tracking Winger out of possession.',
    'Pair an Inside Forward in IP with a Tracking Winger in OOP on the right flank.',
    'Inside Forward is not an OOP role and Tracking Winger is not an IP role.',
    'Do not use Inside Forward in OOP; use Tracking Winger in OOP instead.',
  ];
  for (const sample of validDualPhase) {
    const check = checkFm27ResponseWarnings(sample);
    assert.equal(
      check.passed,
      true,
      `Expected valid dual-phase/negative-context sentence to pass: "${sample}", got: ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
  }
});

test('Markdown table IP/OOP role swaps, parenthesized phase labels, heading-scoped bullet lists, and forbidden JSON key warnings', () => {
  // 1. Markdown pipe table with swapped IP/OOP columns
  const swappedTable = [
    '| Player | In Possession (IP) | Out of Possession (OOP) |',
    '| --- | --- | --- |',
    '| Bukayo Saka | Tracking Winger | Inside Forward |',
    '| Declan Rice | Screening Defensive Midfielder | Deep-Lying Playmaker |',
  ].join('\n');
  const tableCheck = checkFm27ResponseWarnings(swappedTable);
  assert.equal(tableCheck.passed, false);
  assert.ok(
    tableCheck.warnings.some((w) =>
      w.includes('"Tracking Winger" is an Out-of-Possession (OOP) role'),
    ),
  );
  assert.ok(
    tableCheck.warnings.some((w) =>
      w.includes('"Screening Defensive Midfielder" is an Out-of-Possession (OOP) role'),
    ),
  );
  assert.ok(
    tableCheck.warnings.some((w) => w.includes('"Inside Forward" is an In-Possession (IP) role')),
  );
  assert.ok(
    tableCheck.warnings.some((w) =>
      w.includes('"Deep-Lying Playmaker" is an In-Possession (IP) role'),
    ),
  );

  // Clean dual-phase table (including shared roles and negative-context notes) passes
  const validTable = [
    '| Player | In Possession (IP) | Out of Possession (OOP) |',
    '| --- | --- | --- |',
    '| Bukayo Saka | Inside Forward | Tracking Winger |',
    '| Declan Rice | Deep-Lying Playmaker | Screening Defensive Midfielder |',
    '| William Saliba | Centre-Back | Centre-Back |',
    '| Note | Do not use Tracking Winger | Inside Forward is not an OOP role |',
  ].join('\n');
  const validTableCheck = checkFm27ResponseWarnings(validTable);
  assert.equal(
    validTableCheck.passed,
    true,
    `Unexpected warnings for valid table: ${JSON.stringify(validTableCheck.warnings)}`,
  );

  // 2. Parenthesized phase labels stay attached to their role clauses
  const parenthesizedSwaps = [
    '- **In Possession (IP):** Tracking Winger',
    '- **Out of Possession (OOP):** Inside Forward',
    'In Possession (IP): Tracking Winger, Out of Possession (OOP): Inside Forward',
    'IP (In Possession) — Screening Defensive Midfielder',
  ];
  for (const sample of parenthesizedSwaps) {
    const res = checkFm27ResponseWarnings(sample);
    assert.equal(res.passed, false, `Expected parenthesized phase swap to fail: "${sample}"`);
    assert.ok(res.warnings.some((w) => w.includes('Conflated FM27 phase')));
  }

  const parenthesizedValid = [
    '- **In Possession (IP):** Inside Forward',
    '- **Out of Possession (OOP):** Tracking Winger',
    'In Possession (IP): Inside Forward, Out of Possession (OOP): Tracking Winger',
  ];
  for (const sample of parenthesizedValid) {
    const res = checkFm27ResponseWarnings(sample);
    assert.equal(
      res.passed,
      true,
      `Expected valid parenthesized phase label to pass: "${sample}", got: ${JSON.stringify(res.warnings)}`,
    );
  }

  // 3. Heading-scoped bullet lists attach IP/OOP context and clear on non-phase headings or paragraph breaks
  const swappedHeadingList = [
    '### In Possession (IP) Roles',
    '- RW (Saka): Tracking Winger',
    '* DM (Rice): Screening Defensive Midfielder',
    '',
    '### Out of Possession (OOP) Roles',
    '1. RW (Saka): Inside Forward',
    '2. ST (Havertz): False Nine',
  ].join('\n');
  const headingCheck = checkFm27ResponseWarnings(swappedHeadingList);
  assert.equal(headingCheck.passed, false);
  assert.ok(
    headingCheck.warnings.some((w) =>
      w.includes('"Tracking Winger" is an Out-of-Possession (OOP) role'),
    ),
  );
  assert.ok(
    headingCheck.warnings.some((w) =>
      w.includes('"Screening Defensive Midfielder" is an Out-of-Possession (OOP) role'),
    ),
  );
  assert.ok(
    headingCheck.warnings.some((w) => w.includes('"Inside Forward" is an In-Possession (IP) role')),
  );
  assert.ok(
    headingCheck.warnings.some((w) => w.includes('"False Nine" is an In-Possession (IP) role')),
  );

  const validHeadingScoped = [
    '### In Possession (IP)',
    '- RW: Inside Forward',
    '- Do not use Tracking Winger; deploy Inside Forward instead.',
    '- RW: Inside Forward (switches to Tracking Winger in OOP)',
    '',
    'When transitioning into a compact defensive block, shift wide runners:',
    '- RW: Tracking Winger',
    '',
    '### Tactical Notes',
    '- Screening Defensive Midfielder anchors the central zone out of possession.',
  ].join('\n');
  const validHeadingCheck = checkFm27ResponseWarnings(validHeadingScoped);
  assert.equal(
    validHeadingCheck.passed,
    true,
    `Expected heading-scope clearing & negative context to pass, got: ${JSON.stringify(validHeadingCheck.warnings)}`,
  );

  // 4. attachServerAccuracyWarnings logs warnings when forbidden JSON keys appear in a model response
  const originalWarn = console.warn;
  const logged: string[] = [];
  console.warn = (...args: unknown[]) => {
    logged.push(args.map((a) => String(a)).join(' '));
  };
  try {
    const forbiddenKeyPayload: Record<string, unknown> = {
      analysisMarkdown: 'Balanced dual-phase shape.',
      ca: 165,
      nested: {
        injury_proneness: 14,
      },
    };
    const warnings = attachServerAccuracyWarnings(forbiddenKeyPayload, {
      route: '/api/fm27/tactical-chat',
      requestId: 'req-forbidden-keys',
    });
    assert.ok(warnings.some((w) => w.includes('forbidden raw CA/PA JSON key')));
    assert.ok(warnings.some((w) => w.includes('forbidden hidden attribute JSON key')));
    assert.equal(logged.length, 1);
    assert.ok(logged[0]!.includes('req-forbidden-keys'));
    assert.equal(logged[0]!.includes('165'), false);
    assert.equal(logged[0]!.includes('14'), false);
  } finally {
    console.warn = originalWarn;
  }
});

test('R973: isolates multi-field server validation, ignores surname/prose duties, retains heading phase across intro prose, and keeps phase setup colons attached', () => {
  // 1. Cross-field isolation in attachServerAccuracyWarnings (heading bleed & table bleed)
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const headingBleedPayload: Record<string, unknown> = {
      analysisMarkdown: ['### Out-of-Possession (OOP)', '- RW: Tracking Winger'].join('\n'),
      immediateClicks: ['- Switch DM to Deep-Lying Playmaker in possession.'],
    };
    const headingWarnings = attachServerAccuracyWarnings(headingBleedPayload, {
      route: '/api/fm27/tactical-chat',
    });
    assert.deepEqual(headingWarnings, []);
    assert.equal(headingBleedPayload.accuracyWarnings, undefined);

    const tableBleedPayload: Record<string, unknown> = {
      analysisMarkdown: ['| Player | CA |', '| --- | --- |', '| Bukayo Saka | 4.5★ |'].join('\n'),
      chronicleOutcomeMetric: 'Matchday | 18',
    };
    const tableWarnings = attachServerAccuracyWarnings(tableBleedPayload, {
      route: '/api/fm27/tactical-chat',
    });
    assert.deepEqual(tableWarnings, []);
    assert.equal(tableBleedPayload.accuracyWarnings, undefined);
  } finally {
    console.warn = originalWarn;
  }

  // 2. Surname and prose phrases do not trigger legacy FM24 duty warnings
  for (const cleanDutyProse of [
    '**DM – De Jong**: anchor the base of midfield. **ST – At 22**, he leads the line.',
    'CB - De Ligt holds the defensive line cleanly.',
    'W - At home, press higher up the touchline.',
    'Deep-Lying Playmaker – De Jong dictates build-up tempo.',
  ]) {
    const check = checkFm27ResponseWarnings(cleanDutyProse);
    assert.equal(
      check.passed,
      true,
      `Expected clean surname/prose to pass: "${cleanDutyProse}", got: ${JSON.stringify(check.warnings)}`,
    );
    assert.deepEqual(check.warnings, []);
  }

  // Genuine legacy FM24 duties still trigger warnings
  for (const genuineLegacyDuty of [
    'Play him as DM-De at the base.',
    'Use DLP - Su in midfield.',
    'Start AF (At) up front.',
    'Set CM - De and ST - At.',
    'Assign Deep-Lying Playmaker - De in midfield.',
  ]) {
    const check = checkFm27ResponseWarnings(genuineLegacyDuty);
    assert.equal(check.passed, false, `Expected legacy duty to fail: "${genuineLegacyDuty}"`);
    assert.ok(
      check.warnings.some((w) => w.includes('legacy FM24 duty')),
      `Expected legacy FM24 duty warning for "${genuineLegacyDuty}", got: ${JSON.stringify(check.warnings)}`,
    );
  }

  // 3. Heading scanner retains activeHeadingPhase across intro sentences and resets on horizontal rule
  const oopIntroMarkdown = [
    '### Out-of-Possession (OOP)',
    'Drop into a compact 4-4-2 mid-block and screen central lanes.',
    '- DM (Bruno): Deep-Lying Playmaker',
  ].join('\n');
  const oopIntroCheck = checkFm27ResponseWarnings(oopIntroMarkdown);
  assert.equal(oopIntroCheck.passed, false);
  assert.ok(
    oopIntroCheck.warnings.some((w) =>
      w.includes('"Deep-Lying Playmaker" is an In-Possession (IP) role'),
    ),
    `Expected OOP phase conflation warning, got: ${JSON.stringify(oopIntroCheck.warnings)}`,
  );

  const ipIntroMarkdown = [
    '### In-Possession (IP)',
    'Build patiently through the half-spaces before switching wide.',
    '- RW (Saka): Tracking Winger',
  ].join('\n');
  const ipIntroCheck = checkFm27ResponseWarnings(ipIntroMarkdown);
  assert.equal(ipIntroCheck.passed, false);
  assert.ok(
    ipIntroCheck.warnings.some((w) =>
      w.includes('"Tracking Winger" is an Out-of-Possession (OOP) role'),
    ),
    `Expected IP phase conflation warning, got: ${JSON.stringify(ipIntroCheck.warnings)}`,
  );

  const hrResetMarkdown = [
    '### Out-of-Possession (OOP)',
    'Stay compact in midfield.',
    '---',
    '- DM (Bruno): Deep-Lying Playmaker',
  ].join('\n');
  assert.equal(checkFm27ResponseWarnings(hrResetMarkdown).passed, true);

  // 4. Colon-delimited phase setup/shape labels stay attached to following role assignments
  for (const setupConflation of [
    'Out-of-Possession (OOP) setup: deploy Bruno as Deep-Lying Playmaker.',
    'Out-of-Possession (OOP) setup: Deep-Lying Playmaker.',
    'In-Possession shape: assign Saka as Tracking Winger.',
  ]) {
    const check = checkFm27ResponseWarnings(setupConflation);
    assert.equal(
      check.passed,
      false,
      `Expected phase setup conflation to fail: "${setupConflation}"`,
    );
    assert.ok(
      check.warnings.some((w) => w.includes('Conflated FM27 phase')),
      `Expected phase conflation warning for "${setupConflation}", got: ${JSON.stringify(check.warnings)}`,
    );
  }

  const validPhaseSetup = checkFm27ResponseWarnings(
    'Out-of-Possession (OOP) setup: deploy Bruno as Screening Defensive Midfielder.',
  );
  assert.equal(validPhaseSetup.passed, true);
  assert.deepEqual(validPhaseSetup.warnings, []);
});
