import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  checkSteamFm27Patch,
  compareSemver,
  extractPatchVersions,
  extractSiForumUrls,
  parseSteamNewsAnnouncements,
  STEAM_FM27_APP_ID,
} from '../../scripts/lib/upstream-watch.mjs';

function readRepoFile(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

test('R282: semver and Steam News extraction parse FM27 patch versions and SI forum links', () => {
  assert.ok(compareSemver('27.1.1', '27.2.0') < 0);
  assert.ok(compareSemver('27.2.1', '27.2.0') > 0);
  assert.equal(compareSemver('27.1.1', '27.1.1'), 0);

  assert.deepEqual(extractPatchVersions('FM27 27.2.1 Hotfix follows 27.2.0 and 27.1.1'), [
    '27.2.1',
    '27.2.0',
    '27.1.1',
  ]);

  const forumUrls = extractSiForumUrls(
    'Full notes at [url=https://community.sports-interactive.com/forums/topic/613834-fm27-update-2720-official-patch-notes]SI Forums[/url].',
  );
  assert.deepEqual(forumUrls, [
    'https://community.sports-interactive.com/forums/topic/613834-fm27-update-2720-official-patch-notes',
  ]);

  const parsed = parseSteamNewsAnnouncements({
    appnews: {
      appid: STEAM_FM27_APP_ID,
      newsitems: [
        {
          title: 'FM27 Community Spotlight',
          url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1',
          contents: 'Check out our latest community stories.',
          date: 1796000000,
        },
        {
          title: 'FM27 27.2.0 Update Out Now',
          url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1851729137110145',
          contents:
            'See https://community.sports-interactive.com/forums/topic/613834-fm27-update-2720-official-patch-notes for the full list.',
          date: 1797000000,
        },
        {
          title: 'FM27 Update 27.2.1 Changelist',
          url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1851729137133652',
          contents: 'Small hotfix following 27.2.0.',
          date: 1797100000,
        },
      ],
    },
  });

  assert.equal(parsed.latestPatch, '27.2.1');
  assert.equal(parsed.announcements.length, 2);
  assert.equal(parsed.announcements[0].version, '27.2.1');
  assert.equal(parsed.announcements[1].version, '27.2.0');
  assert.deepEqual(parsed.forumUrls, [
    'https://community.sports-interactive.com/forums/topic/613834-fm27-update-2720-official-patch-notes',
  ]);
});

test('R282: checkSteamFm27Patch detects patch drift and handles Steam API failures gracefully', async () => {
  const manifest = JSON.parse(readRepoFile('../../config/fmsave-release.json')) as {
    verifiedFm27Patch: string;
  };
  const verifiedPatch = manifest.verifiedFm27Patch;
  assert.match(verifiedPatch, /^27\.\d+\.\d+$/);

  const driftMockFetch = (async () =>
    new Response(
      JSON.stringify({
        appnews: {
          appid: STEAM_FM27_APP_ID,
          newsitems: [
            {
              title: 'FM27 Update 27.3.0 Changelist',
              url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1851729137133652',
              contents:
                'Full notes: https://community.sports-interactive.com/forums/topic/613834-fm27-update-2720-official-patch-notes',
              date: 1797100000,
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

  const driftResult = await checkSteamFm27Patch({
    repoRoot: process.cwd(),
    fetchImpl: driftMockFetch,
  });
  assert.equal(driftResult.appId, STEAM_FM27_APP_ID);
  assert.equal(driftResult.verifiedPatch, verifiedPatch);
  assert.equal(driftResult.latestPatch, '27.3.0');
  assert.equal(driftResult.behind, true);
  assert.equal(driftResult.error, null);
  assert.equal(driftResult.announcementUrls.length, 1);

  const upToDateMockFetch = (async () =>
    new Response(
      JSON.stringify({
        appnews: {
          appid: STEAM_FM27_APP_ID,
          newsitems: [
            {
              title: `FM27 Update ${verifiedPatch} Changelist`,
              url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/100',
              contents: 'Hotfix notes.',
              date: 1795000000,
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

  const currentResult = await checkSteamFm27Patch({
    repoRoot: process.cwd(),
    fetchImpl: upToDateMockFetch,
  });
  assert.equal(currentResult.behind, false);
  assert.equal(currentResult.latestPatch, verifiedPatch);

  const httpFailFetch = (async () => new Response('Unavailable', { status: 503 })) as typeof fetch;
  const httpFailResult = await checkSteamFm27Patch({
    repoRoot: process.cwd(),
    fetchImpl: httpFailFetch,
  });
  assert.equal(httpFailResult.behind, false);
  assert.equal(httpFailResult.latestPatch, null);
  assert.match(httpFailResult.error ?? '', /503/);

  const networkFailFetch = (async () => {
    throw new Error('connect ETIMEDOUT');
  }) as typeof fetch;
  const networkFailResult = await checkSteamFm27Patch({
    repoRoot: process.cwd(),
    fetchImpl: networkFailFetch,
  });
  assert.equal(networkFailResult.behind, false);
  assert.match(networkFailResult.error ?? '', /ETIMEDOUT/);
});

test('R282 / R395: weekly workflow, knowledge-sync skill, runbook, and analyst evals meet contract', () => {
  const workflow = readRepoFile('../../.github/workflows/weekly-upstream-check.yml');
  assert.match(workflow, /contents:\s*read/);
  assert.match(workflow, /issues:\s*write/);
  assert.doesNotMatch(workflow, /contents:\s*write/);
  assert.match(workflow, /\[Upstream Watch\] fmsave drift detected/);
  assert.match(workflow, /\[Upstream Watch\] FM27 patch drift detected/);
  assert.match(workflow, /\[Upstream Watch\] Knowledge Base citation link failures detected/);
  assert.match(workflow, /npm run audit:security/);
  assert.match(workflow, /npm run licenses:check/);

  const skill = readRepoFile('../../.agents/skills/fm27-knowledge-sync/SKILL.md');
  assert.match(skill, /^---\nname:\s*fm27-knowledge-sync/m);
  assert.match(skill, /deprecatedInBuild/);
  assert.match(skill, /supersededById/);
  assert.match(skill, /npm run verify:gate/);

  const skillsMap = readRepoFile('../../SKILLS-MAP.md');
  assert.match(skillsMap, /`fm27-knowledge-sync`/);

  const runbook = readRepoFile('../../docs/fm27-patch-ingestion-runbook.md');
  assert.match(runbook, /4530370/);
  assert.match(runbook, /613834-fm27-update-2720-official-patch-notes/);
  assert.match(runbook, /deprecatedInBuild/);
  assert.match(runbook, /supersededById/);
  assert.match(runbook, /npm run check:fmsave:sync/);
  assert.match(runbook, /npm run verify:gate/);

  const evalConfig = readRepoFile('../../evals/analyst/promptfooconfig.yaml');
  assert.match(evalConfig, /FM27 Patch Accuracy & Deprecated Guidance/);
  assert.match(evalConfig, /Defend, Support, and Attack/);
  assert.match(evalConfig, /Holding Full-Back/);
});
