import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateRadarCandidate,
  formatRadarMarkdownReport,
  isRecentlyPushed,
  normalizeRadarKey,
  parseWatchlistEntries,
  rankRadarShortlist,
  type RadarCandidateInput,
} from './improvementRadar.ts';

const SAMPLE_WATCHLIST = `
# FM27 tooling watchlist

## In use

| Tool or skill | Type | Use it for | Added |
| --- | --- | --- | --- |
| \`oxlint\` | Dev dependency | Linting | 28 Nov 2026 |
| \`promptfoo\` | On-demand CLI | AI evals | 28 Nov 2026 |

## Add at a specific roadmap item

| Tool or skill | Add when | Why | Source | Licence | Risk or note |
| --- | --- | --- | --- | --- | --- |
| \`knip\` | R38 | Dead code | https://github.com/webpro-nl/knip | ISC | Review findings |

## FM27 ecosystem GitHub watchlist (R69)

| Repository | Role / Why track it | Source | Safety / Adoption note |
| --- | --- | --- | --- |
| \`rhiever/fmsave\` | Core decoder | https://github.com/rhiever/fmsave | Direct dependency |
| \`mavarobli/FMSuperScout\` | Scouting | https://github.com/mavarobli/FMSuperScout | Reference only |

## Rejected for now

| Tool or skill | Why not now |
| --- | --- |
| \`datadog\`, \`vercel\` | Not primary workflows |
| \`acme/bad-tool\` | Too heavy |
`;

const NOW_MS = Date.parse('2026-11-29T12:00:00Z');

test('parseWatchlistEntries categorises in-use, candidates, watched repos, and rejected entries', () => {
  const parsed = parseWatchlistEntries(SAMPLE_WATCHLIST);
  assert.equal(parsed.inUse.has('oxlint'), true);
  assert.equal(parsed.inUse.has('promptfoo'), true);
  assert.equal(parsed.candidates.has('knip'), true);
  assert.equal(parsed.candidates.has('webpro-nl/knip'), true);
  assert.equal(parsed.watchedRepos.has('rhiever/fmsave'), true);
  assert.equal(parsed.watchedRepos.has('mavarobli/fmsuperscout'), true);
  assert.equal(parsed.rejected.has('datadog'), true);
  assert.equal(parsed.rejected.has('vercel'), true);
  assert.equal(parsed.rejected.has('acme/bad-tool'), true);
  assert.equal(parsed.allKnown.has('rhiever/fmsave'), true);
});

test('normalizeRadarKey strips github URL prefixes, trailing slashes, and .git', () => {
  assert.equal(normalizeRadarKey('https://github.com/Rhiever/fmsave.git/'), 'rhiever/fmsave');
  assert.equal(normalizeRadarKey('  PromptFoo  '), 'promptfoo');
});

test('evaluateRadarCandidate skips in-use, rejected, archived, paid-only, and memory-editor repos', () => {
  const watchlist = parseWatchlistEntries(SAMPLE_WATCHLIST);

  const base: RadarCandidateInput = {
    slug: 'owner/fresh-fm27-tool',
    name: 'fresh-fm27-tool',
    url: 'https://github.com/owner/fresh-fm27-tool',
    bucket: 'fm27-community',
    description: 'Read-only FM27 match analytics helper',
    licence: 'MIT',
    stars: 120,
    pushedAt: '2026-11-20T00:00:00Z',
  };

  assert.equal(
    evaluateRadarCandidate(
      { ...base, name: 'oxlint', slug: 'oxc-project/oxlint' },
      watchlist,
      NOW_MS,
    ).verdict,
    'skip',
  );
  assert.equal(
    evaluateRadarCandidate({ ...base, slug: 'acme/bad-tool' }, watchlist, NOW_MS).verdict,
    'skip',
  );
  assert.equal(
    evaluateRadarCandidate({ ...base, archived: true }, watchlist, NOW_MS).verdict,
    'skip',
  );
  assert.equal(
    evaluateRadarCandidate({ ...base, isPaidOnly: true }, watchlist, NOW_MS).verdict,
    'skip',
  );
  assert.equal(
    evaluateRadarCandidate(
      { ...base, description: 'Real-time FM27 memory editor and CA/PA cheat tool' },
      watchlist,
      NOW_MS,
    ).verdict,
    'skip',
  );
});

test('evaluateRadarCandidate recommends adopt for fresh permissive FM27 tool and watch for unlicensed or already-watched repos', () => {
  const watchlist = parseWatchlistEntries(SAMPLE_WATCHLIST);

  const fresh = evaluateRadarCandidate(
    {
      slug: 'community/fm27-xg-atlas',
      name: 'fm27-xg-atlas',
      url: 'https://github.com/community/fm27-xg-atlas',
      bucket: 'fm27-community',
      description: 'Read-only FM27 shot map visualiser',
      licence: 'MIT',
      stars: 85,
      pushedAt: '2026-11-25T00:00:00Z',
    },
    watchlist,
    NOW_MS,
  );
  assert.equal(fresh.verdict, 'adopt');
  assert.equal(fresh.alreadyWatched, false);

  const unlicensed = evaluateRadarCandidate(
    {
      slug: 'community/unlicensed-tool',
      name: 'unlicensed-tool',
      url: 'https://github.com/community/unlicensed-tool',
      bucket: 'ai-skills-qa',
      description: 'Experimental mobile audit helper',
      licence: null,
      stars: 200,
      pushedAt: '2026-11-25T00:00:00Z',
    },
    watchlist,
    NOW_MS,
  );
  assert.equal(unlicensed.verdict, 'watch');

  const alreadyWatched = evaluateRadarCandidate(
    {
      slug: 'rhiever/fmsave',
      name: 'fmsave',
      url: 'https://github.com/rhiever/fmsave',
      bucket: 'fm27-community',
      description: 'FM27 save parser',
      licence: 'MIT',
      stars: 600,
      pushedAt: '2026-11-26T00:00:00Z',
    },
    watchlist,
    NOW_MS,
  );
  assert.equal(alreadyWatched.alreadyWatched, true);
  assert.equal(alreadyWatched.verdict, 'watch');

  const gplOld = evaluateRadarCandidate(
    {
      slug: 'community/older-gpl-tool',
      name: 'older-gpl-tool',
      url: 'https://github.com/community/older-gpl-tool',
      bucket: 'mobile-ai-web',
      description: 'Older PWA helper',
      licence: 'GPL-3.0',
      stars: 10,
      pushedAt: '2026-09-01T00:00:00Z',
    },
    watchlist,
    NOW_MS,
  );
  assert.equal(gplOld.verdict, 'watch');

  const stale = evaluateRadarCandidate(
    {
      slug: 'community/stale-tool',
      name: 'stale-tool',
      url: 'https://github.com/community/stale-tool',
      bucket: 'mobile-ai-web',
      description: 'Old helper',
      licence: 'MIT',
      stars: 1,
      pushedAt: '2024-01-01T00:00:00Z',
    },
    watchlist,
    NOW_MS,
  );
  assert.equal(stale.verdict, 'watch');
});

test('rankRadarShortlist removes skips, prioritizes adopt over watch, and caps at 5', () => {
  const watchlist = parseWatchlistEntries(SAMPLE_WATCHLIST);
  const candidates: RadarCandidateInput[] = Array.from({ length: 8 }, (_, idx) => ({
    slug: `owner/tool-${idx}`,
    name: `tool-${idx}`,
    url: `https://github.com/owner/tool-${idx}`,
    bucket: idx % 2 === 0 ? 'fm27-community' : 'ai-skills-qa',
    description: `Useful open-source helper ${idx}`,
    licence: idx < 3 ? 'MIT' : null,
    stars: 20 + idx * 15,
    pushedAt: '2026-11-25T00:00:00Z',
  }));
  const evaluated = candidates.map((c) => evaluateRadarCandidate(c, watchlist, NOW_MS));
  const top5 = rankRadarShortlist(evaluated, 10);
  assert.equal(top5.length, 5);
  assert.equal(top5[0]?.verdict, 'adopt');
  assert.equal(isRecentlyPushed('not-a-date', NOW_MS), false);
  assert.equal(isRecentlyPushed(null, NOW_MS), false);
});

test('formatRadarMarkdownReport renders watched pulses, shortlist, and health notes', () => {
  const watchlist = parseWatchlistEntries(SAMPLE_WATCHLIST);
  const picked = evaluateRadarCandidate(
    {
      slug: 'community/fm27-xg-atlas',
      name: 'fm27-xg-atlas',
      url: 'https://github.com/community/fm27-xg-atlas',
      bucket: 'fm27-community',
      description: 'Read-only FM27 shot map visualiser',
      licence: 'MIT',
      stars: 85,
      pushedAt: '2026-11-25T00:00:00Z',
    },
    watchlist,
    NOW_MS,
  );

  const md = formatRadarMarkdownReport({
    generatedAt: '2026-11-29T17:00:00Z',
    watchedPulses: [
      {
        slug: 'rhiever/fmsave',
        pushedAt: '2026-11-26',
        stars: 500,
        status: 'pushed 2026-11-26',
        recentlyActive: true,
      },
    ],
    shortlist: [picked],
    skippedCount: 4,
    lightHealthNotes: ['fmsave pinned at 0.14.9'],
  });

  assert.match(md, /FM27 Improvement Radar Dossier/);
  assert.match(md, /rhiever\/fmsave/);
  assert.match(md, /\[ADOPT\] `community\/fm27-xg-atlas`/);
  assert.match(md, /Filtered out \/ skipped: 4/);
  assert.match(md, /fmsave pinned at 0\.14\.9/);

  const emptyMd = formatRadarMarkdownReport({
    generatedAt: '2026-11-29T17:00:00Z',
    watchedPulses: [],
    shortlist: [],
    skippedCount: 0,
    lightHealthNotes: [],
  });
  assert.match(emptyMd, /No watched repositories checked/);
  assert.match(emptyMd, /No new external candidates passed/);
  assert.match(emptyMd, /No internal health notes recorded/);
});
