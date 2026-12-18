/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildBuiltinCampaignSeed } from '../../scripts/lib/campaign-seed.mjs';
import {
  CURRENT_SCHEMA_VERSION,
  migratePersistedState,
  validateCoreStateSchema,
  validateStateSchema,
} from './fmStorage';

const REQUIRED_STAFF_ATTRIBUTE_KEYS = [
  'attacking',
  'defending',
  'fitness',
  'goalkeeping',
  'mental',
  'possession',
  'set_pieces',
  'tactical',
  'technical',
  'working_with_youngsters',
  'adaptability',
  'authority',
  'determination',
  'judging_player_ability',
  'judging_player_potential',
  'judging_staff_ability',
  'man_management',
  'motivating',
  'negotiating',
  'physiotherapy',
  'sports_science',
  'tactical_knowledge',
  'analysing_data',
] as const;

const REQUIRED_PLAYER_KEYS = [
  'id',
  'name',
  'position',
  'age',
  'nation',
  'ability',
  'potential',
  'wagePw',
  'expires',
  'attributes',
] as const;

const REQUIRED_MATCH_KEYS = [
  'id',
  'eventNumber',
  'date',
  'opponent',
  'venue',
  'competition',
  'result',
  'score',
  'xGFor',
  'xGAgainst',
  'shotsFor',
  'shotsAgainst',
  'formation',
] as const;

function parseSeed(): Record<string, unknown> {
  const raw = buildBuiltinCampaignSeed();
  assert.equal(typeof raw, 'string', 'buildBuiltinCampaignSeed() must return a JSON string');
  return JSON.parse(raw) as Record<string, unknown>;
}

test('R315: buildBuiltinCampaignSeed() passes validateCoreStateSchema, validateStateSchema, and migratePersistedState', () => {
  const parsed = parseSeed();

  const core = validateCoreStateSchema(parsed);
  assert.equal(core.valid, true, `Core schema errors: ${core.errors.join('; ')}`);
  assert.deepEqual(core.errors, []);

  const full = validateStateSchema(parsed);
  assert.equal(full.valid, true, `State schema errors: ${full.errors.join('; ')}`);
  assert.deepEqual(full.errors, []);

  const migrated = migratePersistedState(parsed);
  assert.ok(migrated, 'migratePersistedState must accept built-in campaign seed');
  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.clubName, 'Arsenal');
  assert.equal(migrated.players.length, 14);
  assert.equal(migrated.matches.length, 6);
  assert.equal(migrated.staff?.length, 6);
});

test('R315: buildBuiltinCampaignSeed() includes complete player, match, and 23-attribute staff records', () => {
  const parsed = parseSeed();
  const players = parsed.players as Array<Record<string, unknown>>;
  const matches = parsed.matches as Array<Record<string, unknown>>;
  const staff = parsed.staff as Array<Record<string, unknown>>;

  assert.equal(players.length, 14);
  for (const player of players) {
    for (const key of REQUIRED_PLAYER_KEYS) {
      assert.notEqual(
        player[key],
        undefined,
        `Player ${String(player.name || player.id)} missing required field "${key}"`,
      );
    }
    const attrs = player.attributes as Record<string, unknown>;
    assert.equal(typeof attrs.pace, 'number');
    assert.equal(typeof attrs.passing, 'number');
    assert.equal(typeof attrs.decisions, 'number');
  }

  assert.equal(matches.length, 6);
  for (const match of matches) {
    for (const key of REQUIRED_MATCH_KEYS) {
      assert.notEqual(
        match[key],
        undefined,
        `Match ${String(match.id)} missing required field "${key}"`,
      );
    }
    assert.equal(
      typeof match.shotsFor,
      'string',
      `Match ${String(match.id)} shotsFor must be a string for Play vs Instructions`,
    );
    assert.equal(
      typeof match.shotsAgainst,
      'string',
      `Match ${String(match.id)} shotsAgainst must be a string for Play vs Instructions`,
    );
    assert.ok(match.venue === 'H' || match.venue === 'A');
    assert.ok(match.result === 'W' || match.result === 'D' || match.result === 'L');
  }

  assert.equal(staff.length, 6);
  for (const member of staff) {
    assert.equal(typeof member.id, 'string');
    assert.equal(typeof member.name, 'string');
    assert.equal(typeof member.role, 'string');
    const attrs = member.attributes as Record<string, unknown>;
    assert.ok(
      attrs && typeof attrs === 'object',
      `Staff ${String(member.name)} missing attributes`,
    );
    for (const attrKey of REQUIRED_STAFF_ATTRIBUTE_KEYS) {
      assert.equal(
        typeof attrs[attrKey],
        'number',
        `Staff ${String(member.name)} missing numeric snake_case attribute "${attrKey}"`,
      );
    }
  }
});

test('R315: validateStateSchema rejects mutated seed payloads when required fields break', () => {
  const missingPlayers = parseSeed();
  delete missingPlayers.players;
  assert.equal(validateStateSchema(missingPlayers).valid, false);

  const missingMatches = parseSeed();
  delete missingMatches.matches;
  assert.equal(validateStateSchema(missingMatches).valid, false);

  const badShape = parseSeed();
  badShape.activeShape = '9-0-1-Invalid';
  assert.equal(validateStateSchema(badShape).valid, false);

  const badVersion = parseSeed();
  badVersion.schemaVersion = 0;
  assert.equal(validateStateSchema(badVersion).valid, false);
});

test('R315: verify-gate and CI/release workflows wire the deterministic browser-e2e gate', () => {
  const repoRoot = resolve(process.cwd());
  const verifyGate = readFileSync(resolve(repoRoot, 'scripts/verify-gate.mjs'), 'utf8');
  const ciWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/ci.yml'), 'utf8');
  const releaseWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/release.yml'), 'utf8');
  const pkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };

  assert.equal(pkg.scripts['e2e:seeded'], 'node scripts/e2e-seeded.mjs');
  assert.match(verifyGate, /'browser-e2e'/);
  assert.match(verifyGate, /scripts\/run-python-tests\.py/);
  assert.match(ciWorkflow, /npm run verify:gate -- --browser=browser-e2e/);
  assert.match(releaseWorkflow, /npm run verify:gate -- --browser=browser-e2e/);
});

test('R432: ci.yml defines parallel browser-audits job and verify-gate falls back to seeded UI/a11y audits', () => {
  const repoRoot = resolve(process.cwd());
  const verifyGate = readFileSync(resolve(repoRoot, 'scripts/verify-gate.mjs'), 'utf8');
  const ciWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/ci.yml'), 'utf8');

  const [, afterBrowserAudits = ''] = ciWorkflow.split(/^  browser-audits:\s*$/m);
  assert.ok(afterBrowserAudits.length > 0, 'ci.yml must define the browser-audits job');
  const browserAuditsJob = afterBrowserAudits.split(/^  [a-z0-9-]+:\s*$/m)[0];

  assert.match(browserAuditsJob, /^\s+runs-on:\s*ubuntu-latest\s*$/m);
  assert.match(browserAuditsJob, /^\s+timeout-minutes:\s*15\s*$/m);
  assert.doesNotMatch(browserAuditsJob, /^\s+needs:/m, 'browser-audits must run in parallel');
  assert.doesNotMatch(
    browserAuditsJob,
    /setup-python|fmsave/i,
    'browser-audits must not install Python or fmsave',
  );
  assert.match(browserAuditsJob, /actions\/checkout@v7/);
  assert.match(browserAuditsJob, /persist-credentials:\s*false/);
  assert.match(browserAuditsJob, /actions\/setup-node@v7/);
  assert.match(browserAuditsJob, /node-version-file:\s*['"]?\.nvmrc['"]?/);
  assert.match(browserAuditsJob, /npm ci/);
  assert.match(browserAuditsJob, /npm run build/);
  assert.match(browserAuditsJob, /NODE_ENV=production PORT=12000 node --import tsx server\.ts/);
  assert.match(browserAuditsJob, /http:\/\/127\.0\.0\.1:12000\/api\/health/);
  assert.match(browserAuditsJob, /trap\s+cleanup\s+EXIT/);
  assert.match(browserAuditsJob, /npm run a11y:audit -- --seed=builtin/);
  assert.match(browserAuditsJob, /npm run ui:audit -- --seed=builtin/);
  assert.match(browserAuditsJob, /npm run device:matrix/);

  assert.match(verifyGate, /'ui:audit', '--', '--seed=builtin'/);
  assert.match(verifyGate, /'a11y:audit', '--', '--seed=builtin'/);
});
