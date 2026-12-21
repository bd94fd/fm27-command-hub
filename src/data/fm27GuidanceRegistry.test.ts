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
  VERIFIED_FM27_PATCH,
  VERIFIED_FM27_PATCH_LABEL,
} from './fm27GuidanceRegistry';
import {
  buildAnalyzeScreenshotSystemPrompt,
  buildJourneyReportSystemPrompt,
  buildMatchDebriefSystemPrompt,
  buildTacticalChatSystemPrompt,
} from '../../server/prompts';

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

const VERIFIED_PATCH_ALLOWED_HOSTS = new Set([
  'www.footballmanager.com',
  'community.sports-interactive.com',
  'steamstore-a.akamaihd.net',
]);

const FORBIDDEN_GUIDANCE_URL_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'fabricated SI topic 590001', regex: /\/forums\/topic\/590001\b/i },
  {
    label: 'dead footballmanager.com/news FM27 slug',
    regex: /footballmanager\.com\/news\/football-manager-27-/i,
  },
];

function validateVerifiedPatchSourceUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return `Malformed URL: ${rawUrl}`;
  }
  if (parsed.protocol !== 'https:') {
    return `sourceUrl must use HTTPS: ${rawUrl}`;
  }
  if (!VERIFIED_PATCH_ALLOWED_HOSTS.has(parsed.hostname)) {
    return `Host "${parsed.hostname}" is not an exact canonical Sports Interactive / Steam host`;
  }
  for (const forbidden of FORBIDDEN_GUIDANCE_URL_PATTERNS) {
    if (forbidden.regex.test(rawUrl)) {
      return `Rejected forbidden URL pattern (${forbidden.label}): ${rawUrl}`;
    }
  }
  return null;
}

test('R225 / R278: FM27_GUIDANCE_REGISTRY enforces exact canonical host allowlists and rejects dead/fabricated URLs for verified_patch entries', () => {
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
      const urlError = validateVerifiedPatchSourceUrl(rule.sourceUrl);
      assert.equal(
        urlError,
        null,
        `verified_patch rule "${rule.id}" failed URL validation: ${urlError ?? ''}`,
      );
    }
  }

  assert.equal(FM27_GUIDANCE_REGISTRY.doubleGameweekRotation.provenance, 'coaching_guideline');
  assert.equal(FM27_GUIDANCE_REGISTRY.tacticalEffectivenessFocus.provenance, 'verified_patch');

  // Negative checks: non-canonical/spoofed hosts and known fabricated/dead URLs must fail
  assert.notEqual(
    validateVerifiedPatchSourceUrl('https://evil-footballmanager.com/fm27/features/tactics'),
    null,
  );
  assert.notEqual(
    validateVerifiedPatchSourceUrl('https://fm-arena.com/table/fm27-attribute-testing/'),
    null,
  );
  assert.notEqual(
    validateVerifiedPatchSourceUrl(
      'https://community.sports-interactive.com/forums/topic/590001-fm27-update-2710-changelist/',
    ),
    null,
  );
  assert.notEqual(
    validateVerifiedPatchSourceUrl(
      'https://www.footballmanager.com/news/football-manager-27-training-recovery-concussion-protocol',
    ),
    null,
  );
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
    { label: 'unverified sprint-decay threshold claim', regex: /sprint-decay\s+threshold/i },
    { label: 'unverified slashes injury roll claim', regex: /slashes\s+injury\s+roll/i },
  ];

  const historicalPatch2710Allowlist = new Set([
    'src/data/fm27KnowledgeBase.ts',
    'src/data/fm27GuidanceRegistry.ts',
    'src/utils/fm27SaveCompatibility.ts',
    'src/utils/fm27NativeBinaryDecoder.ts',
  ]);

  const violations: string[] = [];
  for (const filePath of files) {
    const content = readFileSync(filePath, 'utf8');
    const rel = path.relative(repoRoot, filePath).split(path.sep).join('/');
    for (const check of forbiddenPatterns) {
      if (check.regex.test(content)) {
        violations.push(`${rel}: matched ${check.label}`);
      }
    }
    if (!historicalPatch2710Allowlist.has(rel) && /Patch\s+27\.1\.0/i.test(content)) {
      violations.push(`${rel}: contains stale "Patch 27.1.0" literal outside historical allowlist`);
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden unsourced claims, formulas, or stale patch literals:\n${violations.join('\n')}`,
  );
});

test('R280: VERIFIED_FM27_PATCH matches config/fmsave-release.json and core server prompts decouple Playbook v2.0', () => {
  const manifestPath = path.join(process.cwd(), 'config', 'fmsave-release.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    verifiedFm27Patch?: string;
  };
  assert.equal(VERIFIED_FM27_PATCH, manifest.verifiedFm27Patch);
  assert.equal(VERIFIED_FM27_PATCH_LABEL, `Patch ${VERIFIED_FM27_PATCH}`);

  const chatPromptWithoutPlaybook = buildTacticalChatSystemPrompt({
    targetClub: 'KVV Zelzate',
    persona: 'chief_analyst',
    reasoningMode: 'deep_high',
  });
  const screenshotPrompt = buildAnalyzeScreenshotSystemPrompt('KVV Zelzate', 12);
  const debriefPrompt = buildMatchDebriefSystemPrompt('KVV Zelzate');
  const journeyPrompt = buildJourneyReportSystemPrompt('KVV Zelzate');

  for (const [name, prompt] of [
    ['tacticalChat', chatPromptWithoutPlaybook],
    ['analyzeScreenshot', screenshotPrompt],
    ['matchDebrief', debriefPrompt],
    ['journeyReport', journeyPrompt],
  ] as const) {
    assert.ok(
      prompt.includes(VERIFIED_FM27_PATCH_LABEL),
      `${name} prompt should include ${VERIFIED_FM27_PATCH_LABEL}`,
    );
    assert.doesNotMatch(
      prompt,
      /Patch\s+27\.1\.0/i,
      `${name} prompt must not hardcode Patch 27.1.0`,
    );
    assert.doesNotMatch(
      prompt,
      /Playbook\s+v2\.0/i,
      `${name} prompt must not embed Playbook v2.0 in core system identity`,
    );
  }

  assert.match(
    chatPromptWithoutPlaybook,
    /Dual-Phase In-Possession \(IP\) and Out-of-Possession \(OOP\)/,
  );
  assert.match(chatPromptWithoutPlaybook, /do NOT assume any preset personal playbook/i);
});

test('R283: prompt builders, routes, schemas, and tactical context derive dynamic baselines with zero stale 27.1.0 or fmsave 0.18.0 literals', async () => {
  const {
    VERIFIED_FM27_PATCH_BASELINE,
    VERIFIED_FM27_PATCH_BASELINE_LABEL,
    VERIFIED_FMSAVE_BASELINE,
  } = await import('../utils/fm27SaveCompatibility');
  const { buildJourneyReportSchema, buildTacticalChatSchema } =
    await import('../../server/schemas');

  assert.equal(VERIFIED_FM27_PATCH_BASELINE, VERIFIED_FM27_PATCH);
  assert.equal(VERIFIED_FM27_PATCH_BASELINE_LABEL, VERIFIED_FM27_PATCH_LABEL);

  // Zero hardcoded 27.1.0 or fmsave 0.18.0 baseline strings in target modules.
  const guardedModules = [
    'server/prompts.ts',
    'server/routes/fm27Routes.ts',
    'server/schemas.ts',
    'src/utils/tacticalAnalystContext.ts',
  ];
  for (const relPath of guardedModules) {
    const src = readFileSync(path.join(process.cwd(), relPath), 'utf8');
    assert.doesNotMatch(src, /27\.1\.0/, `${relPath} must not hardcode 27.1.0`);
    assert.doesNotMatch(src, /fmsave\s+0\.18\.0/i, `${relPath} must not hardcode fmsave 0.18.0`);
  }

  // Default calls emit verified baseline; explicit activeBuild / fmsaveVersion overrides propagate.
  const defaultChat = buildTacticalChatSystemPrompt({ targetClub: 'KVV Zelzate' });
  assert.ok(defaultChat.includes(VERIFIED_FM27_PATCH_BASELINE_LABEL));
  assert.ok(defaultChat.includes(`fmsave ${VERIFIED_FMSAVE_BASELINE}`));

  const customChat = buildTacticalChatSystemPrompt({
    targetClub: 'KVV Zelzate',
    activeBuild: '27.1.0',
    fmsaveVersion: '0.18.5',
  });
  assert.ok(customChat.includes('Patch 27.1.0'));
  assert.ok(customChat.includes('fmsave 0.18.5'));
  assert.doesNotMatch(customChat, new RegExp(VERIFIED_FM27_PATCH_BASELINE.replace(/\./g, '\\.')));

  assert.ok(
    buildAnalyzeScreenshotSystemPrompt('KVV Zelzate', 3, { activeBuild: '27.1.0' }).includes(
      'Patch 27.1.0',
    ),
  );
  assert.ok(
    buildMatchDebriefSystemPrompt('KVV Zelzate', { activeBuild: '27.1.0' }).includes(
      'Patch 27.1.0',
    ),
  );
  assert.ok(
    buildJourneyReportSystemPrompt('KVV Zelzate', { activeBuild: '27.1.0' }).includes(
      'Patch 27.1.0',
    ),
  );

  // Schemas derive verified patch baseline and exclude retired Google Docs/Sheets export fields.
  const chatSchemaStr = JSON.stringify(buildTacticalChatSchema());
  const journeySchemaStr = JSON.stringify(buildJourneyReportSchema());
  assert.ok(chatSchemaStr.includes(VERIFIED_FM27_PATCH_BASELINE_LABEL));
  assert.ok(journeySchemaStr.includes(VERIFIED_FM27_PATCH_BASELINE_LABEL));
  assert.doesNotMatch(chatSchemaStr, /docEventBulletBlock|sheetRowValues/);
});

test('R286: analyst system prompts and secondary prompt builders use neutral active-playbook wording with zero hardcoded Bobby Dean / Playbook v2.0 rules', () => {
  const prompts = [
    ['tacticalChat', buildTacticalChatSystemPrompt({ targetClub: 'KVV Zelzate' })],
    ['analyzeScreenshot', buildAnalyzeScreenshotSystemPrompt('KVV Zelzate', 7)],
    ['matchDebrief', buildMatchDebriefSystemPrompt('KVV Zelzate')],
  ] as const;

  for (const [name, prompt] of prompts) {
    assert.ok(
      prompt.includes('ACTIVE MANAGER PLAYBOOK'),
      `${name} prompt must designate ACTIVE MANAGER PLAYBOOK as authoritative when present`,
    );
    assert.doesNotMatch(prompt, /Bobby Dean/i, `${name} prompt must not hardcode Bobby Dean`);
    assert.doesNotMatch(
      prompt,
      /Playbook\s+v2\.0/i,
      `${name} prompt must not hardcode Playbook v2.0`,
    );
    assert.doesNotMatch(
      prompt,
      /4-3-3\s+Counter\s+Positive/i,
      `${name} prompt must not hardcode 4-3-3 Counter Positive`,
    );
    assert.doesNotMatch(
      prompt,
      /Tracking\s+Winger/i,
      `${name} prompt must not mandate Tracking Winger OOP rules`,
    );
  }

  const secondaryModules = [
    {
      relPath: 'server/routes/fm27Routes.ts',
      expectedPattern: /active manager playbook/i,
    },
    {
      relPath: 'server/schemas.ts',
      expectedPattern: /active manager playbook/i,
    },
    {
      relPath: 'src/utils/hydrateAnalystContext.ts',
      expectedPattern: /manager's active playbook and club rules/i,
    },
    {
      relPath: 'src/hooks/useAnalystDispatch.ts',
      expectedPattern: /getActivePlaybook\(readPersonalPlaybookStore\(sessionStorage\)\)\.name/,
    },
  ] as const;

  for (const { relPath, expectedPattern } of secondaryModules) {
    const src = readFileSync(path.join(process.cwd(), relPath), 'utf8');
    assert.match(src, expectedPattern, `${relPath} must reference the manager's active playbook`);
    assert.doesNotMatch(src, /Playbook\s+v2\.0/i, `${relPath} must not hardcode Playbook v2.0`);
    assert.doesNotMatch(src, /Bobby Dean/i, `${relPath} must not hardcode Bobby Dean`);
    assert.doesNotMatch(src, /Club Rules #1/i, `${relPath} must not hardcode Club Rules #1-#6`);
  }
});

test('R446: journey prompt excludes staff wages from clubPayrollWeeklyTo, chat prompt is build-neutral, and schemas reflect supplied activeBuild', async () => {
  const { buildJourneyReportSchema, buildTacticalChatSchema } =
    await import('../../server/schemas');

  // 1. Journey report prompt states clubPayrollWeeklyTo excludes staff wages (matches saveJourneyReport.ts)
  const journeyPrompt = buildJourneyReportSystemPrompt('KVV Zelzate', { activeBuild: '27.2.1' });
  assert.match(journeyPrompt, /clubPayrollWeeklyTo/);
  assert.match(journeyPrompt, /does NOT include staff wages/i);
  assert.doesNotMatch(journeyPrompt, /includes players, staff, and club commitments/i);

  // 2. Tactical chat prompt removes unconditional 27.1.0 engine notes and stays build-neutral
  const chatPrompt = buildTacticalChatSystemPrompt({
    targetClub: 'KVV Zelzate',
    activeBuild: '27.2.0',
    fmsaveVersion: '0.18.6',
  });
  assert.ok(chatPrompt.includes('Patch 27.2.0'));
  assert.ok(chatPrompt.includes('fmsave 0.18.6'));
  assert.doesNotMatch(chatPrompt, /heightened pressing aggression on the \*Holding Full-Back\*/i);
  assert.doesNotMatch(chatPrompt, /re-tuned wide OOP pressing/i);
  assert.doesNotMatch(chatPrompt, /reduced minor body-push fouls/i);

  // 3. Match debrief prompt handles omitted activeShape/activeTacticRoles without inventing roles
  const debriefPrompt = buildMatchDebriefSystemPrompt('KVV Zelzate', { activeBuild: '27.2.0' });
  assert.match(debriefPrompt, /without inventing a formation or specific player roles/i);
  assert.ok(debriefPrompt.includes('Patch 27.2.0'));

  // 4. Schemas dynamically reflect supplied activeBuild rather than hardcoding static patch baseline
  const dynamicChatSchema = JSON.stringify(buildTacticalChatSchema('27.2.0'));
  const dynamicJourneySchema = JSON.stringify(buildJourneyReportSchema('27.2.0'));
  assert.ok(dynamicChatSchema.includes('Patch 27.2.0'));
  assert.ok(dynamicJourneySchema.includes('Patch 27.2.0'));
  assert.doesNotMatch(dynamicChatSchema, /27\.1\.0/);
  assert.doesNotMatch(dynamicJourneySchema, /27\.1\.0/);
});
