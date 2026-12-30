import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  DECODER_FIELD_EXPECTATIONS,
  auditDecoderFieldCoverage,
  formatDecoderCoverageMarkdown,
  mergeDecoderFieldCoverage,
  summarizeDecoderFieldCoverage,
} from './decoderFieldCoverage.ts';
import type { DecoderFieldCoverageRow, DecoderFieldExpectation } from './decoderFieldCoverage.ts';

function rowFor(rows: DecoderFieldCoverageRow[], path: string) {
  const row = rows.find((item) => item.path === path);
  assert.ok(row, `missing audit row for ${path}`);
  return row;
}

test('decoder field coverage reads nested arrays and reports partial coverage', () => {
  const payload = {
    players: [
      { uid: 1, attributes: { pace: 12, passing: 14 } },
      { uid: 2, attributes: { pace: 10 } },
      { uid: 3, attributes: { passing: 11 } },
    ],
  };
  const expectations: DecoderFieldExpectation[] = [
    {
      group: 'Squad',
      path: 'players[].uid',
      label: 'UID',
      required: true,
      origin: 'decoder',
    },
    {
      group: 'Squad',
      path: 'players[].attributes.pace',
      label: 'Pace',
      required: true,
      origin: 'decoder',
    },
    {
      group: 'Squad',
      path: 'players[].attributes.passing',
      label: 'Passing',
      required: true,
      origin: 'decoder',
    },
    {
      group: 'Squad',
      path: 'players[].attributes.tackling',
      label: 'Tackling',
      required: true,
      origin: 'decoder',
    },
  ];

  const rows = auditDecoderFieldCoverage(payload, expectations);

  assert.equal(rowFor(rows, 'players[].uid').status, 'supplied');
  assert.equal(rowFor(rows, 'players[].uid').present, 3);
  assert.equal(rowFor(rows, 'players[].attributes.pace').status, 'partial');
  assert.equal(rowFor(rows, 'players[].attributes.pace').present, 2);
  assert.equal(rowFor(rows, 'players[].attributes.passing').status, 'partial');
  assert.equal(rowFor(rows, 'players[].attributes.tackling').status, 'missing');
});

test('decoder field coverage treats null, empty strings, and empty arrays as gaps', () => {
  const payload = {
    meta: { game: 'FM27', saveName: '' },
    warnings: [],
    leagueStanding: null,
  };
  const expectations: DecoderFieldExpectation[] = [
    { group: 'Meta', path: 'meta.game', label: 'Game', required: true, origin: 'decoder' },
    { group: 'Meta', path: 'meta.saveName', label: 'Save', required: true, origin: 'decoder' },
    {
      group: 'Meta',
      path: 'warnings',
      label: 'Warnings',
      required: false,
      origin: 'decoder-optional',
    },
    {
      group: 'Meta',
      path: 'leagueStanding',
      label: 'League',
      required: false,
      origin: 'decoder-optional',
    },
  ];

  const rows = auditDecoderFieldCoverage(payload, expectations);
  assert.equal(rowFor(rows, 'meta.game').status, 'supplied');
  assert.equal(rowFor(rows, 'meta.saveName').status, 'empty');
  assert.equal(rowFor(rows, 'warnings').status, 'empty');
  assert.equal(rowFor(rows, 'leagueStanding').status, 'missing');
});

test('decoder field coverage merges saves without losing partial data', () => {
  const first = auditDecoderFieldCoverage({ players: [{ uid: 1, rating: 7.2 }] }, [
    {
      group: 'Squad',
      path: 'players[].rating',
      label: 'Rating',
      required: false,
      origin: 'decoder-optional',
    },
  ]);
  const second = auditDecoderFieldCoverage({ players: [{ uid: 2, rating: null }] }, [
    {
      group: 'Squad',
      path: 'players[].rating',
      label: 'Rating',
      required: false,
      origin: 'decoder-optional',
    },
  ]);
  const merged = mergeDecoderFieldCoverage([
    { label: 'first', rows: first },
    { label: 'second', rows: second },
  ]);
  assert.equal(merged[0].present, 1);
  assert.equal(merged[0].values, 2);
  assert.equal(merged[0].status, 'partial');
  assert.match(merged[0].saves, /first, second/);
});

test('decoder field coverage markdown names every expectation and status', () => {
  const payload = {
    meta: { game: 'FM27', build: '27.1.0' },
    players: [{ uid: 1 }],
    staff: [{ uid: 2, name: 'Coach' }],
  };
  const rows = auditDecoderFieldCoverage(payload);
  const markdown = formatDecoderCoverageMarkdown(rows, {
    date: '2026-11-26',
    saves: 1,
    source: 'synthetic',
  });
  assert.match(markdown, /# Decoder field coverage audit/);
  assert.match(markdown, /`players\[\]\.uid`/);
  assert.match(markdown, /`staff\[\]\.jobRatings`/);
  assert.match(markdown, /Supplied \|/);
  const summary = summarizeDecoderFieldCoverage(rows);
  assert.equal(summary.rows, DECODER_FIELD_EXPECTATIONS.length);
  assert.equal(
    summary.supplied +
      summary.partial +
      summary.missing +
      summary.empty +
      summary.derived +
      summary.guessed +
      summary.unused +
      summary.stale,
    summary.rows,
  );
});

test('decoder field coverage manifest stays unique and covers every UI-critical group', () => {
  const paths = DECODER_FIELD_EXPECTATIONS.map((row) => row.path);
  assert.equal(new Set(paths).size, paths.length);
  const groups = new Set(DECODER_FIELD_EXPECTATIONS.map((row) => row.group));
  for (const group of [
    'Save meta',
    'Squad profile',
    'Squad contract',
    'Squad stats',
    'Staff',
    'Staff attributes',
    'Matches',
    'League',
    'Finances',
    'Tactics',
    'Recruitment',
    'Governance',
    'Diagnostics',
  ]) {
    assert.ok(groups.has(group), `missing group ${group}`);
  }
});

test('decoder field coverage document lists every manifest path and the roadmap item', () => {
  const doc = readFileSync(
    new URL('../../docs/decoder-field-coverage.md', import.meta.url),
    'utf8',
  );
  assert.match(doc, /Roadmap: R07/);
  for (const expectation of DECODER_FIELD_EXPECTATIONS) {
    assert.ok(doc.includes(`\`${expectation.path}\``), `document is missing ${expectation.path}`);
  }
});

test('R516: DECODER_FIELD_EXPECTATIONS matches adapter verified builds, staff scoutingKnowledge ownership, and 27.1.1/27.2.0/27.2.1 boardObjectives support', () => {
  const adapterSource = readFileSync(
    new URL('../../public/fm_fmsave_adapter.py', import.meta.url),
    'utf8',
  );
  const fallbackBuildConsts = new Map<string, string>();
  for (const constMatch of adapterSource.matchAll(
    /(_FALLBACK_FM27_[A-Z0-9_]+_BUILD)(?:\s*:\s*[^=]+)?\s*=\s*['"](\d+\.\d+\.\d+)(?:\+[^'"]*)?['"]/g,
  )) {
    fallbackBuildConsts.set(constMatch[1], constMatch[2]);
  }
  const buildsMatch = adapterSource.match(
    /_FALLBACK_FM27_VERIFIED_BUILDS(?:\s*:\s*[^=]+)?\s*=\s*\(([\s\S]*?)\)/,
  );
  assert.ok(buildsMatch, 'Expected _FALLBACK_FM27_VERIFIED_BUILDS in public/fm_fmsave_adapter.py');
  const literalCores = [...buildsMatch[1].matchAll(/['"](\d+\.\d+\.\d+)(?:\+[^'"]*)?['"]/g)].map(
    (match) => match[1],
  );
  const referencedCores = [...buildsMatch[1].matchAll(/\b(_FALLBACK_FM27_[A-Z0-9_]+_BUILD)\b/g)]
    .map((match) => fallbackBuildConsts.get(match[1]))
    .filter((core): core is string => Boolean(core));
  const verifiedBuildCores = [...new Set([...literalCores, ...referencedCores])];
  assert.ok(verifiedBuildCores.length > 0, 'Expected at least one adapter verified build');

  // 1. scoutingKnowledge belongs exclusively to Staff.
  const staffScouting = DECODER_FIELD_EXPECTATIONS.find(
    (item) => item.path === 'staff[].scoutingKnowledge',
  );
  assert.ok(staffScouting, 'Expected staff[].scoutingKnowledge in DECODER_FIELD_EXPECTATIONS');
  assert.equal(staffScouting.group, 'Staff');
  assert.equal(
    DECODER_FIELD_EXPECTATIONS.some(
      (item) => item.path.startsWith('players[]') && /scoutingKnowledge/i.test(item.path),
    ),
    false,
    'scoutingKnowledge must not be declared on players[]',
  );

  // 2. Gated training intensity and facility grades reflect adapter verified builds.
  for (const path of [
    'players[].individualTrainingIntensity',
    'facilities.training',
    'facilities.youth',
  ]) {
    const expectation = DECODER_FIELD_EXPECTATIONS.find((item) => item.path === path);
    assert.ok(expectation?.note, `Expected note on ${path}`);
    assert.doesNotMatch(
      expectation.note,
      /27\.1\.1\+(?!\d)/,
      `${path} must not claim blanket 27.1.1+ support`,
    );
    for (const core of verifiedBuildCores) {
      assert.ok(
        expectation.note.includes(core),
        `${path} note must mention adapter verified build ${core}`,
      );
    }
    if (!verifiedBuildCores.includes('27.2.1')) {
      assert.match(
        expectation.note,
        /disabled on 27\.2\.1/i,
        `${path} note must state that 27.2.1 disables it`,
      );
    }
  }

  // 3. governance.boardObjectives covers 27.1.1, 27.2.0, and 27.2.1 layouts.
  const boardObjectives = DECODER_FIELD_EXPECTATIONS.find(
    (item) => item.path === 'governance.boardObjectives',
  );
  assert.ok(boardObjectives?.note, 'Expected note on governance.boardObjectives');
  for (const build of ['27.1.1', '27.2.0', '27.2.1']) {
    assert.ok(
      boardObjectives.note.includes(build),
      `governance.boardObjectives note must mention supported build ${build}`,
    );
  }
});

function extractPythonDictKeys(source: string, varName: string): string[] {
  const declRe = new RegExp(`^[ \\t]*${varName}\\s*=\\s*\\{`, 'm');
  const match = declRe.exec(source);
  assert.ok(match, `Expected ${varName} = { ... } block in public/fm-save-mapper.py`);
  const openBraceIndex = match.index + match[0].length - 1;

  let depth = 0;
  let endIndex = -1;
  for (let i = openBraceIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        endIndex = i;
        break;
      }
    }
  }
  assert.ok(
    endIndex > openBraceIndex,
    `Unclosed ${varName} dictionary in public/fm-save-mapper.py`,
  );

  const body = source.slice(openBraceIndex + 1, endIndex);
  const keys: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const keyMatch = line.match(/^\s*["']([A-Za-z0-9_]+)["']\s*:/);
    if (keyMatch) keys.push(keyMatch[1]);
  }
  return keys;
}

test('R599: DECODER_FIELD_EXPECTATIONS covers every raw_payload and extraction_manifest key in fm-save-mapper.py and accurately documents staff[].secondaryJob', () => {
  const mapperSource = readFileSync(
    new URL('../../public/fm-save-mapper.py', import.meta.url),
    'utf8',
  );
  const rawPayloadKeys = extractPythonDictKeys(mapperSource, 'raw_payload');
  const extractionManifestKeys = extractPythonDictKeys(mapperSource, 'extraction_manifest');

  assert.ok(
    rawPayloadKeys.length >= 39,
    `Expected >= 39 raw_payload keys, got ${rawPayloadKeys.length}`,
  );
  assert.ok(
    extractionManifestKeys.length >= 30,
    `Expected >= 30 extraction_manifest keys, got ${extractionManifestKeys.length}`,
  );

  const manifestPaths = DECODER_FIELD_EXPECTATIONS.map((item) => item.path);

  for (const key of rawPayloadKeys) {
    const isCovered = manifestPaths.some(
      (p) => p === key || p.startsWith(`${key}.`) || p.startsWith(`${key}[]`),
    );
    assert.ok(
      isCovered,
      `raw_payload key "${key}" from public/fm-save-mapper.py is missing from DECODER_FIELD_EXPECTATIONS`,
    );
  }

  for (const key of extractionManifestKeys) {
    const expectedPath = `extractionManifest.${key}`;
    assert.ok(
      manifestPaths.includes(expectedPath),
      `extraction_manifest key "${key}" from public/fm-save-mapper.py is missing "${expectedPath}" in DECODER_FIELD_EXPECTATIONS`,
    );
  }

  // Regression assertion: staff[].secondaryJob must document active emission, not claim omission.
  const secondaryJob = DECODER_FIELD_EXPECTATIONS.find(
    (item) => item.path === 'staff[].secondaryJob',
  );
  assert.ok(secondaryJob?.note, 'Expected note on staff[].secondaryJob');
  assert.doesNotMatch(
    secondaryJob.note,
    /not emitted by the current decoder/i,
    'staff[].secondaryJob note must not claim the current decoder omits it',
  );
  assert.match(
    secondaryJob.note,
    /_resolve_staff_secondary_job/i,
    'staff[].secondaryJob note should document active emission via _resolve_staff_secondary_job',
  );
});

test('R900: future-contract notes reflect R815 offer_status filtering and docs/decoder-field-coverage.md build-gate versions match VERIFIED_FMSAVE_BASELINE', () => {
  const doc = readFileSync(
    new URL('../../docs/decoder-field-coverage.md', import.meta.url),
    'utf8',
  );
  const manifest = JSON.parse(
    readFileSync(new URL('../../config/fmsave-release.json', import.meta.url), 'utf8'),
  ) as { fmsaveVersion: string };
  const futureContractPaths = [
    'recruitmentTargets[].hasAgreedFutureTransfer',
    'recruitmentTargets[].agreedTransferClub',
    'recruitmentTargets[].agreedTransferDate',
    'recruitmentTargets[].agreedTransferType',
    'agreedDeals',
  ];

  for (const fieldPath of futureContractPaths) {
    const expectation = DECODER_FIELD_EXPECTATIONS.find((item) => item.path === fieldPath);
    assert.ok(expectation?.note, `Expected note on ${fieldPath}`);
    assert.match(
      expectation.note,
      /ACCEPTED or absent offer_status/i,
      `${fieldPath} note must document R815 ACCEPTED or absent offer_status filtering`,
    );
    assert.match(
      expectation.note,
      /await club confirmation/i,
      `${fieldPath} note must document the awaiting-club-confirmation caveat`,
    );
    assert.doesNotMatch(
      expectation.note,
      /unaccepted offers can carry terms/i,
      `${fieldPath} note must not claim unaccepted offers are still included`,
    );

    const docLine = doc.split(/\r?\n/).find((line) => line.includes(`\`${fieldPath}\``));
    assert.ok(docLine, `Expected row for ${fieldPath} in docs/decoder-field-coverage.md`);
    assert.match(
      docLine,
      /ACCEPTED or absent offer_status/i,
      `docs/decoder-field-coverage.md row for ${fieldPath} must document R815 offer_status filtering`,
    );
    assert.match(
      docLine,
      /await club confirmation/i,
      `docs/decoder-field-coverage.md row for ${fieldPath} must document the awaiting-club-confirmation caveat`,
    );
    assert.doesNotMatch(
      docLine,
      /unaccepted offers can carry terms/i,
      `docs/decoder-field-coverage.md row for ${fieldPath} must not claim unaccepted offers are still included`,
    );
  }

  const activeGateVersionRe =
    /(?:disabled|empty|build-gated)\s+on\s+[^;)\n]*?\bin\s+`?fmsave\s+(\d+\.\d+\.\d+)`?/gi;
  const versions = [...doc.matchAll(activeGateVersionRe)].map((m) => m[1]);
  assert.ok(
    versions.length >= 2,
    `Expected at least 2 active build-gate clauses in docs/decoder-field-coverage.md, got ${versions.length}`,
  );
  for (const version of versions) {
    assert.equal(
      version,
      manifest.fmsaveVersion,
      `docs/decoder-field-coverage.md active build-gate clause cites fmsave ${version}, expected ${manifest.fmsaveVersion}`,
    );
  }
});
