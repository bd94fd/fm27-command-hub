import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  preparePaletteIndex,
  rankPaletteItems,
  rankPreparedPaletteItems,
  type RankableItem,
} from './paletteSearch';

const item = (title: string, category: string, subtitle = '') => ({ title, category, subtitle });

test('a name that starts with the query beats a command that mentions it', () => {
  const results = rankPaletteItems(
    [
      item('Match Log Archive', 'Navigation', 'Review fixtures and xG trends'),
      item('Kane, Harry', 'Squad Player', 'ST · Age 33'),
      item('Kane Smith', 'Staff', 'Scout'),
    ],
    'kane',
  );
  assert.deepEqual(
    results.map((r) => r.title),
    ['Kane Smith', 'Kane, Harry'],
    'both start with the query; the shorter name is easier to hit',
  );
});

test('an exact name wins over a longer name', () => {
  const results = rankPaletteItems(
    [item('Harry Kane Jr', 'Squad Player'), item('Harry Kane', 'Squad Player')],
    'Harry Kane',
  );
  assert.equal(results[0].title, 'Harry Kane');
});

test('searching ignores case and surrounding spaces', () => {
  const items = [
    item('Declan Rice', 'Squad Player'),
    item('Rice Cooker', 'Navigation', 'Contains rice in title'),
    item('Declan Smith', 'Staff'),
  ];
  assert.deepEqual(
    rankPaletteItems(items, '  RICE ').map((r) => r.title),
    ['Rice Cooker', 'Declan Rice'],
  );
  assert.deepEqual(
    rankPaletteItems(items, '  DEC ').map((r) => r.title),
    ['Declan Rice', 'Declan Smith'],
  );
});

test('one long category cannot push the others out of the list', () => {
  const players = Array.from({ length: 20 }, (_, i) => item(`Player ${i}`, 'Squad Player'));
  const staff = [item('Player Coach', 'Staff')];
  const results = rankPaletteItems([...players, ...staff], 'player', {
    perCategoryLimit: 3,
    totalLimit: 10,
  });
  assert.equal(results.filter((r) => r.category === 'Squad Player').length, 3);
  assert.equal(results.filter((r) => r.category === 'Staff').length, 1);
});

test('the total limit is respected', () => {
  const items = Array.from({ length: 50 }, (_, i) => item(`Keeper ${i}`, 'Squad Player'));
  assert.equal(
    rankPaletteItems(items, 'keeper', { totalLimit: 7, perCategoryLimit: 50 }).length,
    7,
  );
});

test('nothing typed shows a short list of what is there', () => {
  const items = Array.from({ length: 50 }, (_, i) => item(`Item ${i}`, 'Navigation'));
  assert.equal(rankPaletteItems(items, '').length, 28);
  assert.equal(rankPaletteItems(items, '   ').length, 28);
  assert.equal(rankPaletteItems(items, '', { emptyLimit: 5 }).length, 5);
});

test('a query that matches nothing returns nothing', () => {
  assert.deepEqual(rankPaletteItems([item('Squad', 'Navigation')], 'zzzz'), []);
});

test('a match on the second word still counts', () => {
  const results = rankPaletteItems(
    [item('Tactical War Room', 'Navigation'), item('Squad Ratings', 'Navigation')],
    'war',
  );
  assert.deepEqual(
    results.map((r) => r.title),
    ['Tactical War Room'],
  );
});

test('the palette keeps recent shortcuts out of typed results', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/components/CommandPaletteModal.tsx'),
    'utf8',
  );
  assert.match(src, /useDeferredValue\(query\)/);
  assert.match(src, /preparePaletteIndex\(allItems\)/);
  assert.match(
    src,
    /effectiveQuery\.trim\(\)\s*\?\s*\/\/[^\n]*\n\s*rankPreparedPaletteItems\(preparedAllItems, effectiveQuery/,
  );
  assert.match(src, /rankPaletteItems\(searchableItems, '', \{ emptyLimit: 28 \}\)/);
  assert.match(src, /onOpenRecentView\?\.\(view\.href\)/);
  assert.match(src, /recentViews\?: RecentView\[\]/);
});

test('R641: hiddenWhenEmpty items are omitted on empty queries and returned when searched', () => {
  const items = [
    item('Squad Analytics', 'Navigation'),
    {
      title: 'Developer diagnostics: Off',
      category: 'Settings',
      subtitle: 'Show save verification, coverage, and binary calibration lab.',
      keywords: ['dev', 'debug', 'diagnostics', 'calibration'],
      hiddenWhenEmpty: true,
    },
    {
      title: 'Usage signals: On',
      category: 'Settings',
      hiddenWhenEmpty: false,
    },
  ];

  const emptyResults = rankPaletteItems(items, '');
  assert.deepEqual(
    emptyResults.map((entry) => entry.title),
    ['Squad Analytics', 'Usage signals: On'],
  );

  const diagnosticsResults = rankPaletteItems(items, 'diagnostics');
  assert.deepEqual(
    diagnosticsResults.map((entry) => entry.title),
    ['Developer diagnostics: Off'],
  );

  const calibrationResults = rankPaletteItems(items, 'calibration');
  assert.deepEqual(
    calibrationResults.map((entry) => entry.title),
    ['Developer diagnostics: Off'],
  );
});

function referenceScorePaletteItem(entry: RankableItem, query: string): number {
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  const title = entry.title.toLowerCase().trim();
  const subtitle = (entry.subtitle ?? '').toLowerCase().trim();
  const category = entry.category.toLowerCase().trim();
  const keywords = (entry.keywords ?? []).map((kw) => kw.toLowerCase().trim()).filter(Boolean);

  if (title === q) return 120;
  if (title.startsWith(q)) return 100;
  if (title.split(/[\s,/.-]+/).some((word) => word.startsWith(q))) return 80;
  if (keywords.some((kw) => kw === q)) return 70;
  if (title.includes(q)) return 60;
  if (keywords.some((kw) => kw.startsWith(q))) return 55;
  if (keywords.some((kw) => kw.includes(q))) return 40;
  if (subtitle.includes(q)) return 30;
  if (category.includes(q)) return 15;
  return 0;
}

function referenceRankPaletteItems<T extends RankableItem>(
  items: readonly T[],
  query: string,
  options: { emptyLimit?: number; totalLimit?: number; perCategoryLimit?: number } = {},
): T[] {
  const emptyLimit = options.emptyLimit ?? 28;
  const totalLimit = options.totalLimit ?? 30;
  const perCategoryLimit = options.perCategoryLimit ?? 6;
  const q = query.toLowerCase().trim();
  if (!q) return items.filter((entry) => !entry.hiddenWhenEmpty).slice(0, emptyLimit);

  const scored = items
    .map((entry) => ({ item: entry, score: referenceScorePaletteItem(entry, q) }))
    .filter((entry) => entry.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.item.title.length - b.item.title.length ||
        a.item.title.localeCompare(b.item.title),
    );

  const perCategory = new Map<string, number>();
  const out: T[] = [];
  for (const { item: entry } of scored) {
    const used = perCategory.get(entry.category) ?? 0;
    if (used >= perCategoryLimit) continue;
    perCategory.set(entry.category, used + 1);
    out.push(entry);
    if (out.length >= totalLimit) break;
  }
  return out;
}

test('R753: preparePaletteIndex and rankPreparedPaletteItems match full-sort reference across 5,000 scout targets', () => {
  const firstNames = ['Lucas', 'Noah', 'Mateo', 'Liam', 'Jules', 'Milan', 'Theo', 'Arthur'];
  const lastNames = [
    "O'Connor",
    'De Bruyne',
    'Van-Dijk',
    'Silva',
    'Peeters',
    'Janssens',
    'Freeborn',
    'Keller',
  ];
  const dataset: Array<RankableItem & { id: string }> = [
    { id: 'nav-1', title: 'Squad Analytics', category: 'Navigation', subtitle: 'Charts & scatter' },
    {
      id: 'nav-2',
      title: 'Recruitment Shortlist',
      category: 'Navigation',
      subtitle: 'Targets & free agents',
      keywords: ['free', 'shortlist'],
    },
    {
      id: 'set-1',
      title: 'Developer diagnostics: Off',
      category: 'Settings',
      keywords: ['diagnostics', 'calibration'],
      hiddenWhenEmpty: true,
    },
    {
      id: 'pl-1',
      title: 'Lucas Peeters',
      category: 'Squad Player',
      subtitle: 'MC · Age 22 · Expiring',
      keywords: ['expiring', 'contract'],
    },
    {
      id: 'st-1',
      title: 'Lucas Van-Dijk',
      category: 'Staff',
      subtitle: 'Chief Scout · Expiring',
      keywords: ['scouting', 'expiring'],
    },
  ];

  for (let i = 0; i < 5000; i += 1) {
    const first = firstNames[i % firstNames.length];
    const last = lastNames[Math.floor(i / firstNames.length) % lastNames.length];
    const isFree = i % 7 === 0;
    const isExpiring = !isFree && i % 5 === 0;
    dataset.push({
      id: `target-${i}`,
      title: `${first} ${last} ${i % 100}`,
      category: 'Scout Target',
      subtitle: `MC · Age ${18 + (i % 16)} · ${isFree ? 'Free Agent' : 'Expires 2027'}`,
      keywords: isFree
        ? ['free', 'free agent', 'unattached']
        : isExpiring
          ? ['expiring', 'pre-contract', 'bosman', 'contract']
          : i % 11 === 0
            ? ['loan', 'loan target']
            : [],
    });
  }

  const index = preparePaletteIndex(dataset);
  const queries = [
    '',
    '   ',
    'l',
    'lu',
    'luc',
    'lucas',
    'connor',
    'dijk',
    'free',
    'expiring',
    'loan',
    'diagnostics',
    'zzzz-no-match',
  ];
  const opts = { totalLimit: 35, perCategoryLimit: 8, emptyLimit: 28 };

  for (const q of queries) {
    const expected = referenceRankPaletteItems(dataset, q, opts);
    const actualPrepared = rankPreparedPaletteItems(index, q, opts);
    const actualCompat = rankPaletteItems(dataset, q, opts);
    assert.deepEqual(
      actualPrepared.map((entry) => entry.id),
      expected.map((entry) => entry.id),
      `Prepared ranking parity mismatch for query "${q}"`,
    );
    assert.deepEqual(
      actualCompat.map((entry) => entry.id),
      expected.map((entry) => entry.id),
      `Backward-compatible rankPaletteItems parity mismatch for query "${q}"`,
    );
  }
});
