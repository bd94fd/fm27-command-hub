/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildBuiltinCampaignSeed,
  buildFastSyncCampaignSeed,
  buildMedicalFitnessCampaignSeed,
  buildProgressionArchiveSeed,
} from '../../scripts/lib/campaign-seed.mjs';
import { buildCashflowLedgerSummary } from '../utils/clubFinances';
import { buildManagerActionRadar } from '../utils/managerActionRadar';
import { buildOpponentConquestSummary } from '../utils/opponentConquest';
import { buildPostDealBudgetLedger } from '../utils/postDealBudgetLedger';
import { computeProgressionDiff } from '../utils/progressionDiff';
import { evaluateLoanTermsRealism } from '../utils/shortlistBidRealism';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type { ProgressionSnapshot } from '../utils/progressionArchiveSchema';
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
  assert.equal(migrated.matches.length, 7);
  assert.equal(migrated.staff?.length, 6);
});

test('R512: buildBuiltinCampaignSeed() includes multi-cohort save_market_scan targets alongside in_game_shortlist targets', () => {
  const parsed = parseSeed();
  const hydrated = parsed.hydratedFmSave as Record<string, unknown>;
  const targets = hydrated.shortlistTargets as Array<Record<string, unknown>>;

  assert.ok(Array.isArray(targets) && targets.length >= 6);
  const inGame = targets.filter((t) => t.shortlistOrigin === 'in_game_shortlist');
  const marketScan = targets.filter((t) => t.shortlistOrigin === 'save_market_scan');

  assert.ok(
    inGame.some((t) => t.name === 'Benjamin Sesko'),
    'must preserve Benjamin Sesko in_game_shortlist target',
  );
  assert.equal(inGame.length, 3);

  const cohorts = new Set(marketScan.map((t) => t.marketCohort));
  assert.ok(cohorts.has('expiring'), 'must seed an expiring save_market_scan target');
  assert.ok(cohorts.has('release_clause'), 'must seed a release_clause save_market_scan target');
  assert.ok(cohorts.has('surplus_pool'), 'must seed a surplus_pool save_market_scan target');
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

  assert.equal(matches.length, 7);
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
  assert.match(ciWorkflow, /run:\s*npm run verify:gate\s*$/m);
  assert.match(ciWorkflow, /npm run e2e:seeded/);
  assert.match(releaseWorkflow, /run:\s*npm run verify:gate\s*$/m);
  assert.doesNotMatch(releaseWorkflow, /--browser=browser-e2e/);
  assert.match(releaseWorkflow, /npm run e2e:seeded/);
});

test('R432 / R505 / R963: ci.yml runs 5-way parallel browser-suite matrix with browser-audits aggregator and merge_group readiness', () => {
  const repoRoot = resolve(process.cwd());
  const verifyGate = readFileSync(resolve(repoRoot, 'scripts/verify-gate.mjs'), 'utf8');
  const ciWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/ci.yml'), 'utf8');
  const roadmapCheckWorkflow = readFileSync(
    resolve(repoRoot, '.github/workflows/roadmap-check.yml'),
    'utf8',
  );
  const autoMergeWorkflow = readFileSync(
    resolve(repoRoot, '.github/workflows/auto-merge.yml'),
    'utf8',
  );
  const cacheCleanupWorkflow = readFileSync(
    resolve(repoRoot, '.github/workflows/cache-cleanup.yml'),
    'utf8',
  );
  const releaseWorkflow = readFileSync(resolve(repoRoot, '.github/workflows/release.yml'), 'utf8');

  // Merge Queue trigger & roadmap pass-through
  assert.match(ciWorkflow, /^\s*merge_group:\s*$/m);
  assert.match(
    ciWorkflow,
    /cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'pull_request'\s*\}\}/,
  );
  assert.doesNotMatch(ciWorkflow, /^  roadmap:\s*$/m);
  assert.match(roadmapCheckWorkflow, /^\s*merge_group:\s*$/m);
  assert.match(
    roadmapCheckWorkflow,
    /cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'pull_request'\s*\}\}/,
  );
  const [, afterRoadmap = ''] = roadmapCheckWorkflow.split(/^  roadmap:\s*$/m);
  const roadmapJob = afterRoadmap.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.match(
    roadmapJob,
    /github\.event_name == 'pull_request' \|\| github\.event_name == 'merge_group'/,
  );
  assert.match(roadmapJob, /github\.event_name == 'merge_group'/);

  // Parallel build-browser-bundle + 5-way browser-suite matrix
  const [, afterBuildBundle = ''] = ciWorkflow.split(/^  build-browser-bundle:\s*$/m);
  assert.ok(afterBuildBundle.length > 0, 'ci.yml must define the build-browser-bundle job');
  const buildBundleJob = afterBuildBundle.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.doesNotMatch(
    buildBundleJob,
    /^\s+needs:/m,
    'build-browser-bundle must run in parallel with verify',
  );
  assert.match(buildBundleJob, /npm run build && npm run build:server/);
  assert.match(buildBundleJob, /actions\/upload-artifact@[0-9a-f]{40}\s+#\s+v7\b/);

  const [, afterBrowserSuite = ''] = ciWorkflow.split(/^  browser-suite:\s*$/m);
  assert.ok(afterBrowserSuite.length > 0, 'ci.yml must define the browser-suite job');
  const browserSuiteJob = afterBrowserSuite.split(/^  [a-z0-9-]+:\s*$/m)[0];

  assert.match(browserSuiteJob, /^\s+runs-on:\s*ubuntu-latest\s*$/m);
  assert.match(browserSuiteJob, /^\s+timeout-minutes:\s*15\s*$/m);
  assert.match(browserSuiteJob, /^\s+fail-fast:\s*false\s*$/m);
  assert.match(
    browserSuiteJob,
    /suite:\s*\[e2e-seeded-desktop,\s*e2e-seeded-mobile,\s*a11y-audit,\s*ui-audit,\s*device-matrix\]/,
  );
  assert.match(
    browserSuiteJob,
    /^\s+needs:\s*\[build-browser-bundle\]\s*$/m,
    'browser-suite must depend only on build-browser-bundle (not verify)',
  );
  assert.doesNotMatch(
    browserSuiteJob,
    /setup-python|fmsave/i,
    'browser-suite must not install Python or fmsave',
  );
  const setupNodeDepsAction = readFileSync(
    resolve(repoRoot, '.github/actions/setup-node-deps/action.yml'),
    'utf8',
  );
  assert.match(browserSuiteJob, /actions\/checkout@[0-9a-f]{40}\s+#\s+v7\b/);
  assert.match(browserSuiteJob, /persist-credentials:\s*false/);
  assert.match(browserSuiteJob, /uses:\s*\.\/\.github\/actions\/setup-node-deps/);
  assert.match(setupNodeDepsAction, /actions\/setup-node@[0-9a-f]{40}\s+#\s+v7\b/);
  assert.match(setupNodeDepsAction, /node-version-file:\s*['"]?\.nvmrc['"]?/);
  assert.match(setupNodeDepsAction, /actions\/cache@[0-9a-f]{40}\s+#\s+v6\b/);
  assert.match(setupNodeDepsAction, /npm ci/);
  assert.match(browserSuiteJob, /actions\/download-artifact@[0-9a-f]{40}\s+#\s+v8\b/);
  assert.match(browserSuiteJob, /RATE_LIMIT_MAX_REQUESTS:\s*'1000'/);
  assert.match(browserSuiteJob, /node scripts\/with-prod-server\.mjs/);
  assert.match(browserSuiteJob, /--ready-path \/api\/health/);
  assert.match(browserSuiteJob, /npm run e2e:seeded -- --profile=desktop/);
  assert.match(browserSuiteJob, /npm run e2e:seeded -- --profile=mobile/);
  assert.match(browserSuiteJob, /npm run a11y:audit -- --seed=builtin/);
  assert.match(browserSuiteJob, /npm run ui:audit -- --seed=builtin/);
  assert.match(browserSuiteJob, /npm run device:matrix -- --seed=builtin/);

  // Aggregator browser-audits job
  const [, afterBrowserAudits = ''] = ciWorkflow.split(/^  browser-audits:\s*$/m);
  assert.ok(afterBrowserAudits.length > 0, 'ci.yml must define the browser-audits aggregator');
  const browserAuditsJob = afterBrowserAudits.split(/^  [a-z0-9-]+:\s*$/m)[0];
  assert.match(browserAuditsJob, /needs:\s*\[browser-suite\]/);
  assert.match(browserAuditsJob, /if:\s*always\(\)/);
  assert.match(browserAuditsJob, /needs\.browser-suite\.result/);

  // Auto-merge safe Merge Queue + fallback
  assert.match(autoMergeWorkflow, /allow_auto_merge/);
  assert.match(autoMergeWorkflow, /gh pr merge "\$PR_NUMBER" --repo "\$REPO" --auto --squash/);
  assert.match(
    autoMergeWorkflow,
    /gh pr merge "\$PR_NUMBER" --repo "\$REPO" --squash --match-head-commit "\$HEAD_SHA"/,
  );
  assert.match(autoMergeWorkflow, /gh workflow run ci\.yml --repo "\$REPO" --ref main/);

  // PR-close cache cleanup workflow
  assert.match(cacheCleanupWorkflow, /types:\s*\[closed\]/);
  assert.match(cacheCleanupWorkflow, /actions:\s*write/);
  assert.match(
    cacheCleanupWorkflow,
    /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/,
  );
  assert.doesNotMatch(cacheCleanupWorkflow, /actions\/checkout/);

  // Release workflow dry-run, tag guards, and CI parity
  assert.match(releaseWorkflow, /^\s*workflow_dispatch:\s*$/m);
  assert.match(releaseWorkflow, /dry_run_tag:/);
  assert.match(releaseWorkflow, /git merge-base --is-ancestor HEAD origin\/main/);
  assert.match(releaseWorkflow, /run:\s*npm run verify:gate\s*$/m);
  assert.match(
    releaseWorkflow,
    /suite:\s*\[e2e-seeded-desktop,\s*e2e-seeded-mobile,\s*a11y-audit,\s*ui-audit,\s*device-matrix\]/,
  );
  assert.match(releaseWorkflow, /RATE_LIMIT_MAX_REQUESTS:\s*'1000'/);
  assert.match(releaseWorkflow, /npm run e2e:seeded -- --profile=desktop/);
  assert.match(releaseWorkflow, /npm run e2e:seeded -- --profile=mobile/);
  assert.match(releaseWorkflow, /npm run device:matrix -- --seed=builtin/);
  assert.match(verifyGate, /'licenses:check'/);
  assert.match(verifyGate, /'smoke:analyst-eval'/);
  assert.match(releaseWorkflow, /^  browser-audits:\s*$/m);
  assert.match(releaseWorkflow, /needs:\s*\[build-and-verify,\s*browser-audits\]/);
  assert.match(
    releaseWorkflow,
    /if:\s*\$\{\{\s*github\.event_name == 'push' && startsWith\(github\.ref,\s*'refs\/tags\/v'\)\s*\}\}/,
  );

  assert.match(verifyGate, /'ui:audit', '--', '--seed=builtin'/);
  assert.match(verifyGate, /'a11y:audit', '--', '--seed=builtin'/);
});

test('R567: auto-merge dispatches main CI on immediate merge and cache-cleanup sweeps stale PR caches on schedule/dispatch', () => {
  const repoRoot = resolve(process.cwd());
  const autoMergeWorkflow = readFileSync(
    resolve(repoRoot, '.github/workflows/auto-merge.yml'),
    'utf8',
  );
  const cacheCleanupWorkflow = readFileSync(
    resolve(repoRoot, '.github/workflows/cache-cleanup.yml'),
    'utf8',
  );

  // Auto-merge: preserves concurrency, permissions, and --match-head-commit
  assert.match(autoMergeWorkflow, /group:\s*auto-merge-main/);
  assert.match(autoMergeWorkflow, /actions:\s*write/);
  assert.match(autoMergeWorkflow, /contents:\s*write/);
  assert.match(autoMergeWorkflow, /pull-requests:\s*write/);
  assert.match(autoMergeWorkflow, /--auto --squash --match-head-commit "\$HEAD_SHA"/);
  assert.match(autoMergeWorkflow, /gh pr view "\$PR_NUMBER" --repo "\$REPO" --json state/);
  assert.match(autoMergeWorkflow, /PR_STATE"\s*=\s*"MERGED"/);
  assert.match(autoMergeWorkflow, /gh workflow run ci\.yml --repo "\$REPO" --ref main/);
  assert.match(autoMergeWorkflow, /GITHUB_TOKEN/);
  assert.match(autoMergeWorkflow, /GITHUB_STEP_SUMMARY/);

  // Cache cleanup: keeps PR-close trigger + adds daily schedule and workflow_dispatch sweep
  assert.match(cacheCleanupWorkflow, /types:\s*\[closed\]/);
  assert.match(cacheCleanupWorkflow, /^\s*schedule:\s*$/m);
  assert.match(cacheCleanupWorkflow, /cron:\s*['"][^'"]+['"]/);
  assert.match(cacheCleanupWorkflow, /^\s*workflow_dispatch:\s*$/m);
  assert.match(cacheCleanupWorkflow, /actions:\s*write/);
  assert.match(cacheCleanupWorkflow, /pull-requests:\s*read/);
  assert.match(cacheCleanupWorkflow, /github\.event_name == 'schedule'/);
  assert.match(cacheCleanupWorkflow, /github\.event_name == 'workflow_dispatch'/);
  assert.match(
    cacheCleanupWorkflow,
    /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/,
  );
  assert.match(cacheCleanupWorkflow, /\^refs\/pull\/\[0-9\]\+\/merge\$/);
  assert.match(cacheCleanupWorkflow, /pulls\?state=open&per_page=100/);
  assert.match(cacheCleanupWorkflow, /actions\/caches\?per_page=100/);
  assert.match(cacheCleanupWorkflow, /GITHUB_STEP_SUMMARY/);
  assert.doesNotMatch(cacheCleanupWorkflow, /actions\/checkout/);
});

test('R776: buildBuiltinCampaignSeed() populates all eight R715/R716 fields with strictly visible FM27 data', () => {
  const raw = buildBuiltinCampaignSeed();
  // Visible-only guardrail: zero raw CA/PA or hidden attribute keys anywhere in the built-in seed
  assert.doesNotMatch(
    raw,
    /"(?:currentAbility|potentialAbility|rawCa|rawPa|hiddenAttributes|ambition|professionalism|controversy|injuryProneness)"\s*:/i,
  );

  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const players = parsed.players as Array<Record<string, unknown>>;
  assert.equal(players.length, 14);
  for (const p of players) {
    assert.equal(typeof p.teamType, 'number', `${String(p.name)} missing teamType`);
    assert.equal(typeof p.ownerTeamType, 'number', `${String(p.name)} missing ownerTeamType`);
  }
  const unitSet = new Set(players.map((p) => p.teamType));
  assert.ok(unitSet.has(0), 'seed must include First Team (teamType=0)');
  assert.ok(unitSet.has(1), 'seed must include Reserves (teamType=1)');
  assert.ok(unitSet.has(10), 'seed must include U21 (teamType=10)');

  const hydrated = parsed.hydratedFmSave as Record<string, unknown>;
  const targets = hydrated.shortlistTargets as Array<Record<string, unknown>>;
  const agreed = targets.filter((t) => t.hasAgreedFutureTransfer === true);
  assert.ok(agreed.length >= 1, 'seed must include at least one agreed-future-transfer target');
  assert.equal(typeof agreed[0].agreedTransferClub, 'string');
  assert.ok(String(agreed[0].agreedTransferClub).length > 0);

  const clvi = hydrated.crossLeagueValueIndex as Record<string, unknown>;
  assert.ok(clvi && Array.isArray(clvi.leagues) && clvi.leagues.length >= 4);
  assert.ok(
    (clvi.leagues as Array<Record<string, unknown>>).some((l) => l.isManagedLeague === true),
  );

  const former = hydrated.formerPlayers as Array<Record<string, unknown>>;
  assert.ok(Array.isArray(former) && former.length >= 3);
  const statuses = new Set(former.map((f) => f.status));
  assert.ok(statuses.has('at_new_club'));
  assert.ok(statuses.has('on_loan'));
  assert.ok(statuses.has('free_agent'));

  const gov = hydrated.governance as Record<string, unknown>;
  const cap = gov?.captaincy as Record<string, unknown>;
  assert.equal(typeof cap?.captainUid, 'number');
  assert.equal(typeof cap?.viceCaptainUid, 'number');
  assert.ok(players.some((p) => p.uid === cap.captainUid));
  assert.ok(players.some((p) => p.uid === cap.viceCaptainUid));
});

test('R890: enriched seed covers R764-R768 and R799-R807 contracts with zero raw CA or PA keys', () => {
  const raw = buildBuiltinCampaignSeed();
  assert.doesNotMatch(
    raw,
    /"(?:currentAbility|potentialAbility|rawCa|rawPa|hiddenAttributes|ambition|professionalism|controversy|injuryProneness)"\s*:/i,
  );

  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const players = parsed.players as PlayerRecord[];
  const matches = parsed.matches as MatchLogEntry[];
  const staff = parsed.staff as StaffRecord[];
  const hydrated = parsed.hydratedFmSave as HydratedSaveState & {
    agreedIncomingDeals?: unknown[];
    activeTransferOffers?: unknown[];
    shortlistTargets?: Array<RecruitmentTarget & { ability?: number }>;
    clubName?: string;
    saveDate?: string;
  };
  const decodedPayload = hydrated.decodedPayload;

  // R764: agreedIncomingDeals and activeTransferOffers produce a 3-stage post-deal budget ledger
  assert.ok(
    Array.isArray(hydrated.agreedIncomingDeals) && hydrated.agreedIncomingDeals.length >= 1,
    'seed must include agreedIncomingDeals',
  );
  assert.ok(
    Array.isArray(hydrated.activeTransferOffers) && hydrated.activeTransferOffers.length >= 2,
    'seed must include incoming and outgoing activeTransferOffers',
  );
  const ledger = buildPostDealBudgetLedger({
    transferBudgetRemaining: decodedPayload?.finances?.transferBudgetRemaining ?? null,
    wagePayrollWeekly: decodedPayload?.finances?.wagePayrollWeekly ?? null,
    wageBudgetWeekly: decodedPayload?.finances?.wageBudgetWeekly ?? null,
    players,
    agreedDeals: hydrated.agreedDeals ?? decodedPayload?.agreedDeals ?? [],
    activeTransferOffers: decodedPayload?.activeTransferOffers ?? [],
    shortlistTargets: decodedPayload?.recruitmentTargets ?? [],
    clubName: hydrated.clubName ?? decodedPayload?.meta?.clubName ?? 'Arsenal',
    saveDate: hydrated.saveDate ?? decodedPayload?.meta?.gameDateIso ?? '2026-11-15',
  });
  assert.equal(ledger.available, true);
  assert.ok(ledger.agreedIncomingCount >= 1, 'ledger must reflect agreed incoming deals');
  assert.ok(ledger.pendingIncomingBidCount >= 1, 'ledger must reflect pending incoming bids');
  assert.ok(ledger.pendingOutgoingOfferCount >= 1, 'ledger must reflect pending outgoing offers');

  // R765: shortlistTargets carry squadStatus spanning Realistic, Stretch, and Unavailable verdicts
  const targets = hydrated.shortlistTargets ?? [];
  assert.ok(targets.length >= 6);
  for (const target of targets) {
    assert.equal(
      typeof target.squadStatus,
      'string',
      `Shortlist target ${target.name} must define squadStatus`,
    );
  }
  const verdicts = new Set(
    targets
      .map(
        (target) =>
          evaluateLoanTermsRealism(
            {
              target,
              syntheticPlayer: {
                ability: target.ability ?? 3.5,
              } as PlayerRecord,
              ipRoleFitPct: 75,
              oopRoleFitPct: 75,
              footballDelta: 0,
              targetIncumbent: null,
            },
            { firstTeamStarterFloor: 4.0, firstTeamRotationFloor: 3.5 },
          )?.verdict,
      )
      .filter(Boolean),
  );
  assert.ok(verdicts.has('Realistic'), `Expected Realistic loan verdict, got: ${[...verdicts]}`);
  assert.ok(verdicts.has('Stretch'), `Expected Stretch loan verdict, got: ${[...verdicts]}`);
  assert.ok(
    verdicts.has('Unavailable'),
    `Expected Unavailable loan verdict, got: ${[...verdicts]}`,
  );

  // R767: loansOut populated for Season Recap Loaned Out tab
  assert.ok(
    Array.isArray(hydrated.loansOut) && hydrated.loansOut.length >= 2,
    'seed must include populated hydratedFmSave.loansOut',
  );

  // R800: repeat winless opponent yields a non-null Nemesis spotlight row
  const conquest = buildOpponentConquestSummary(matches);
  assert.ok(conquest.nemesis, 'buildOpponentConquestSummary must produce a non-null nemesis');
  assert.equal(conquest.nemesis.opponent, 'Bournemouth');
  assert.ok(conquest.nemesis.played >= 2 && conquest.nemesis.wins === 0);

  // R801: governance inputs yield non-empty Action Radar alerts
  const radar = buildManagerActionRadar({
    hydrated,
    players,
    staff,
    saveDate: String(parsed.saveDate || '2026-11-15'),
  });
  assert.ok(radar.alerts.length >= 1, 'buildManagerActionRadar must produce non-empty alerts');

  // R768 & R802: 106-day progression archive helper detects stalled U23 and worldwide U18 wave
  const archiveRaw = buildProgressionArchiveSeed({
    includeWorldwideU18: true,
    includeStalledU23: true,
  });
  assert.doesNotMatch(
    archiveRaw,
    /"(?:currentAbility|potentialAbility|rawCa|rawPa|hiddenAttributes|ambition|professionalism|controversy|injuryProneness)"\s*:/i,
  );
  const archive = JSON.parse(archiveRaw) as ProgressionSnapshot[];
  assert.equal(archive.length, 2);
  const diff = computeProgressionDiff(archive[0]!, archive[1]!);
  assert.ok(
    diff.stalledU23Prospects.length >= 1,
    'progression archive seed must yield at least one stalled U23 prospect',
  );
  assert.equal(diff.worldwideIntakeWave.available, true);
  assert.ok(
    diff.worldwideIntakeWave.totalNewArrivals >= 2,
    'progression archive seed must yield worldwide U18 intake arrivals',
  );

  // R768 legacy fallback variant omits worldwideU18Intake
  const legacyRaw = buildProgressionArchiveSeed({
    includeWorldwideU18: false,
    includeStalledU23: true,
  });
  const legacyArchive = JSON.parse(legacyRaw) as ProgressionSnapshot[];
  const legacyDiff = computeProgressionDiff(legacyArchive[0]!, legacyArchive[1]!);
  assert.equal(legacyDiff.worldwideIntakeWave.available, false);
});

test('R891: buildBuiltinCampaignSeed seeds >=3 monthlyFinances records while buildFastSyncCampaignSeed stays empty', () => {
  const builtin = JSON.parse(buildBuiltinCampaignSeed()) as {
    hydratedFmSave?: HydratedSaveState;
  };
  const monthlyFinances = builtin.hydratedFmSave?.decodedPayload?.monthlyFinances ?? [];
  assert.ok(
    monthlyFinances.length >= 3,
    `Expected >= 3 monthlyFinances records, got ${monthlyFinances.length}`,
  );
  const ledger = buildCashflowLedgerSummary(monthlyFinances);
  assert.ok(ledger.months.length > 1, 'Cashflow ledger must expose > 1 month for UI disclosure');
  assert.equal(ledger.hasDetailedBreakdown, true);

  const fastSync = JSON.parse(buildFastSyncCampaignSeed()) as {
    hydratedFmSave?: HydratedSaveState;
  };
  assert.deepEqual(fastSync.hydratedFmSave?.decodedPayload?.monthlyFinances, []);
});

test('R915: buildBuiltinCampaignSeed populates visible seasonStats on shortlistTargets plus 30+ staffMarket and 30+ verified jobVacancies', () => {
  const raw = buildBuiltinCampaignSeed();
  assert.doesNotMatch(
    raw,
    /"(?:currentAbility|potentialAbility|rawCa|rawPa|hiddenAttributes|ambition|professionalism|controversy|injuryProneness)"\s*:/i,
    'enriched campaign seed must never contain raw CA/PA or hidden attributes',
  );

  const parsed = JSON.parse(raw) as {
    hydratedFmSave?: HydratedSaveState & {
      shortlistTargets?: RecruitmentTarget[];
      staffMarket?: Array<Record<string, unknown>>;
      jobVacancies?: Array<Record<string, unknown>>;
    };
  };
  const hydrated = parsed.hydratedFmSave!;
  const decoded = hydrated.decodedPayload!;

  const targets = hydrated.shortlistTargets ?? [];
  assert.ok(targets.length >= 6, 'expected at least 6 shortlistTargets');
  for (const target of targets) {
    const stats = target.seasonStats;
    assert.ok(stats, `target ${target.name} missing seasonStats`);
    assert.ok(
      typeof stats.minutes === 'number' && stats.minutes > 0,
      `target ${target.name} must have positive minutes`,
    );
    assert.ok(
      typeof stats.goals === 'number' && stats.goals >= 0,
      `target ${target.name} must have non-negative goals`,
    );
    assert.ok(
      typeof stats.expectedGoals === 'number' && stats.expectedGoals >= 0,
      `target ${target.name} must have non-negative expectedGoals`,
    );
    assert.ok(
      typeof stats.assists === 'number' && stats.assists >= 0,
      `target ${target.name} must have non-negative assists`,
    );
    assert.ok(
      typeof stats.averageRating === 'number' && stats.averageRating > 0,
      `target ${target.name} must have positive averageRating`,
    );
    assert.ok(
      Number.isFinite(stats.goalsPer90) &&
        Number.isFinite(stats.assistsPer90) &&
        Number.isFinite(stats.goalsMinusXg) &&
        Number.isFinite(stats.ratingVsLeaguePeer),
      `target ${target.name} must have finite per-90 and peer-delta seasonStats fields`,
    );
  }

  const staffMarket = hydrated.staffMarket ?? [];
  const decodedStaffMarket = decoded.staffMarket ?? [];
  assert.ok(staffMarket.length >= 30, `expected >= 30 staffMarket, got ${staffMarket.length}`);
  assert.equal(decodedStaffMarket.length, staffMarket.length);
  const availabilities = new Set(staffMarket.map((c) => c.availability));
  assert.ok(availabilities.has('free_agent'));
  assert.ok(availabilities.has('expiring'));
  const cohorts = new Set(staffMarket.map((c) => c.marketCohort));
  assert.ok(cohorts.has('coaching'));
  assert.ok(cohorts.has('scouting'));
  assert.ok(cohorts.has('medical'));

  const jobVacancies = hydrated.jobVacancies ?? [];
  const decodedJobVacancies = decoded.jobVacancies ?? [];
  assert.ok(jobVacancies.length >= 30, `expected >= 30 jobVacancies, got ${jobVacancies.length}`);
  assert.equal(decodedJobVacancies.length, jobVacancies.length);
  for (const vacancy of jobVacancies) {
    assert.equal(vacancy.verifiedOpenManager, true);
    assert.equal(typeof vacancy.clubUid, 'number');
    assert.equal(typeof vacancy.vacancyIndex, 'number');
    assert.equal(typeof vacancy.visibleSquadStrength, 'number');
  }
  const tiers = new Set(jobVacancies.map((v) => v.realismTier));
  assert.ok(tiers.has('Stretch'));
  assert.ok(tiers.has('Step-Up'));
  assert.ok(tiers.has('Realistic'));
  assert.ok(tiers.has('Rebuilding'));
});

test('R961: buildMedicalFitnessCampaignSeed() populates medical readiness lists without mutating buildBuiltinCampaignSeed()', () => {
  const baseline = parseSeed();
  const baselineDecoded = (baseline.hydratedFmSave as Record<string, unknown>)
    .decodedPayload as Record<string, unknown>;
  assert.deepEqual(baselineDecoded.activeInjuries, []);

  const medical = JSON.parse(buildMedicalFitnessCampaignSeed()) as Record<string, unknown>;
  const core = validateCoreStateSchema(medical);
  assert.equal(core.valid, true, `Medical seed core schema errors: ${core.errors.join('; ')}`);
  const full = validateStateSchema(medical);
  assert.equal(full.valid, true, `Medical seed state schema errors: ${full.errors.join('; ')}`);

  const hydrated = medical.hydratedFmSave as Record<string, unknown>;
  const decoded = hydrated.decodedPayload as Record<string, unknown>;
  const activeInjuries = decoded.activeInjuries as Array<Record<string, unknown>>;
  const activeSuspensions = decoded.activeSuspensions as Array<Record<string, unknown>>;
  const players = medical.players as Array<Record<string, unknown>>;

  assert.ok(Array.isArray(activeInjuries) && activeInjuries.length >= 2);
  assert.ok(Array.isArray(activeSuspensions) && activeSuspensions.length >= 1);
  assert.ok(
    players.some((p) => typeof p.condition === 'number' && p.condition < 90),
    'must seed at least one player below LOW_CONDITION_THRESHOLD (90)',
  );
  assert.ok(
    players.some((p) => typeof p.sharpness === 'number' && p.sharpness < 70),
    'must seed at least one player below LOW_SHARPNESS_THRESHOLD (70)',
  );
});
