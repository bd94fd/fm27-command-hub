import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  auditKbSources,
  extractCitationUrls,
  extractSiTopicId,
  FM27_STEAM_APP_ID,
  KB_SOURCE_FILES,
  STEAM_NEWS_API_URL,
} from '../../scripts/check-kb-sources.mjs';

function readRepoFile(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

test('R278: extractCitationUrls collects unique live KB & guidance URLs with zero dead/fabricated slugs', () => {
  const entries = extractCitationUrls(process.cwd());
  assert.ok(entries.length >= 8, `Expected at least 8 unique citation URLs, got ${entries.length}`);

  const urls = entries.map((e) => e.url);
  assert.equal(new Set(urls).size, urls.length, 'Extracted URLs must be deduplicated');

  for (const url of urls) {
    assert.doesNotMatch(url, /\/forums\/topic\/590001\b/, `Found fabricated topic 590001: ${url}`);
    assert.doesNotMatch(
      url,
      /footballmanager\.com\/news\/football-manager-27-/,
      `Found dead footballmanager.com/news slug: ${url}`,
    );
    assert.doesNotMatch(
      url,
      /fm-arena\.com\/table\/fm27-attribute-testing/,
      `Found dead fm-arena URL: ${url}`,
    );
  }

  assert.ok(
    urls.includes(
      'https://community.sports-interactive.com/forums/topic/613284-fm27-update-2710-changelist/',
    ),
    'Expected canonical SI topic 613284 URL',
  );
  assert.ok(
    urls.includes(
      'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1849458702693861',
    ),
    'Expected Steam News 27.1.0 primary mirror URL',
  );
  assert.deepEqual(KB_SOURCE_FILES, [
    'src/data/fm27KnowledgeBase.ts',
    'src/data/fm27GuidanceRegistry.ts',
    'src/data/fm27Roles.json',
  ]);

  const saveRayEntry = entries.find((e) => e.url === 'https://github.com/Malm4l/SaveRay');
  assert.ok(saveRayEntry, 'Expected SaveRay citation URL extracted from src/data/fm27Roles.json');
  assert.ok(
    saveRayEntry.files.includes('src/data/fm27Roles.json'),
    'Expected SaveRay URL to be attributed to src/data/fm27Roles.json',
  );
});

test('R278: extractSiTopicId parses valid SI forum topic URLs and rejects other hosts', () => {
  assert.equal(
    extractSiTopicId(
      'https://community.sports-interactive.com/forums/topic/613284-fm27-update-2710-changelist/',
    ),
    '613284',
  );
  assert.equal(
    extractSiTopicId(
      'https://community.sports-interactive.com/forums/topic/613834-fm27-update-2720-official-patch-notes',
    ),
    '613834',
  );
  assert.equal(
    extractSiTopicId(
      'https://www.footballmanager.com/fm27/features/fm27-tactical-tweaks-and-match-engine-upgrades',
    ),
    null,
  );
});

test('R278: auditKbSources passes direct 2xx URLs and Steam-confirmed SI topics despite Cloudflare 403', async () => {
  const mockFetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === STEAM_NEWS_API_URL) {
      return new Response(
        JSON.stringify({
          appnews: {
            appid: FM27_STEAM_APP_ID,
            newsitems: [
              {
                gid: '1849458702693861',
                title: 'FM27 Update 27.1.0 Out Now',
                contents:
                  'Full changelist: https://community.sports-interactive.com/forums/topic/613284-fm27-update-2710-changelist/',
                url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1849458702693861',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('method-fallback.example')) {
      return new Response(null, { status: init?.method === 'HEAD' ? 405 : 200 });
    }
    if (url.includes('community.sports-interactive.com')) {
      return new Response('Cloudflare challenge', { status: 403 });
    }
    return new Response(null, { status: 200 });
  };

  const report = await auditKbSources({
    fetchImpl: mockFetch as typeof fetch,
    urls: [
      {
        url: 'https://www.footballmanager.com/fm27/features/fm27-tactical-tweaks-and-match-engine-upgrades',
        files: ['src/data/fm27KnowledgeBase.ts'],
      },
      {
        url: 'https://method-fallback.example/doc',
        files: ['src/data/fm27KnowledgeBase.ts'],
      },
      {
        url: 'https://community.sports-interactive.com/forums/topic/613284-fm27-update-2710-changelist/',
        files: ['src/data/fm27KnowledgeBase.ts', 'src/data/fm27GuidanceRegistry.ts'],
      },
    ],
  });

  assert.equal(report.hasFailures, false);
  assert.equal(report.passedCount, 3);
  assert.equal(report.failedCount, 0);
  assert.deepEqual(report.steamConfirmedTopics, ['613284']);
});

test('R278: auditKbSources fails on HTTP 404 direct links and unconfirmed SI forum topic IDs', async () => {
  const mockFetch = async (input: string | URL) => {
    const url = String(input);
    if (url === STEAM_NEWS_API_URL) {
      return new Response(
        JSON.stringify({
          appnews: {
            appid: FM27_STEAM_APP_ID,
            newsitems: [
              {
                gid: '1849458702693861',
                title: 'FM27 Update 27.1.0 Out Now',
                contents:
                  'https://community.sports-interactive.com/forums/topic/613284-fm27-update-2710-changelist/',
                url: 'https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1849458702693861',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('404-page')) {
      return new Response('Not Found', { status: 404 });
    }
    return new Response('Cloudflare challenge', { status: 403 });
  };

  const report = await auditKbSources({
    fetchImpl: mockFetch as typeof fetch,
    urls: [
      {
        url: 'https://www.footballmanager.com/news/404-page',
        files: ['src/data/fm27KnowledgeBase.ts'],
      },
      {
        url: 'https://community.sports-interactive.com/forums/topic/590001-fm27-update-2710-changelist/',
        files: ['src/data/fm27GuidanceRegistry.ts'],
      },
    ],
  });

  assert.equal(report.hasFailures, true);
  assert.equal(report.passedCount, 0);
  assert.equal(report.failedCount, 2);
  assert.equal(report.failures[0].httpStatus, 404);
  assert.match(report.failures[1].reason, /590001 not confirmed in Steam News API/);
});

test('R278 / R395: package.json and weekly-upstream-check.yml wire check-kb-sources, single alert issue, and auto-close on recovery', () => {
  const packageJson = JSON.parse(readRepoFile('../../package.json')) as {
    scripts?: Record<string, string>;
  };
  assert.equal(packageJson.scripts?.['check:kb-sources'], 'node scripts/check-kb-sources.mjs');

  const weekly = readRepoFile('../../.github/workflows/weekly-upstream-check.yml');
  assert.match(weekly, /npm run check:kb-sources -- --report-file=\/tmp\/kb-sources-report\.json/);
  assert.match(weekly, /\/tmp\/kb-sources-report\.json/);
  assert.match(weekly, /\[Upstream Watch\] Knowledge Base citation link failures detected/);
  assert.match(
    weekly,
    /const legacyTitle = '\[Upstream Watch\] Knowledge base provenance link failures';/,
  );
  assert.doesNotMatch(
    weekly,
    /const title = '\[Upstream Watch\] Knowledge base provenance link failures';/,
  );
  assert.doesNotMatch(weekly, /report\.knowledgeLinks/);
  assert.match(weekly, /if \(!report\.hasFailures\)/);
  assert.match(weekly, /issue\.title === title \|\| issue\.title === legacyTitle/);
  assert.match(weekly, /state:\s*'closed'/);
  assert.match(
    weekly,
    /`src\/data\/fm27KnowledgeBase\.ts`, `src\/data\/fm27GuidanceRegistry\.ts`, or `src\/data\/fm27Roles\.json`/,
  );
});
