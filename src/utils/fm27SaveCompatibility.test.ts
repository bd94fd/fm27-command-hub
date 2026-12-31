import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SaveCompatibilityPanel } from '../components/SaveCompatibilityPanel';
import {
  compareFm27Builds,
  deriveVerifiedBaselinesFromMatrix,
  FM27_FMSAVE_BUILD_GATES,
  FM27_SAVE_COMPATIBILITY_MATRIX,
  formatSaveCompatibilityForAnalyst,
  isBuildAtOrAfter,
  parseFm27BuildSemver,
  resolveFm27PatchLabel,
  resolveFmsaveVersion,
  resolveSaveCompatibility,
  VERIFIED_FM27_PATCH_BASELINE,
  VERIFIED_FM27_PATCH_BASELINE_LABEL,
  VERIFIED_FMSAVE_BASELINE,
} from './fm27SaveCompatibility';
import { FM27_KNOWLEDGE_BASE } from '../data/fm27KnowledgeBase';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';
import type { PatchCompatibilitySummary } from '../types/fmSave';

function compat(
  detectedBuild: string,
  overrides: Partial<PatchCompatibilitySummary> = {},
): PatchCompatibilitySummary {
  return {
    detectedBuild,
    isFm27: true,
    layoutStatus: 'known',
    layoutBase: null,
    isUntestedBuild: false,
    runtimePatchesApplied: false,
    dynamicBuildRegistered: false,
    sections: [],
    summary: detectedBuild,
    ...overrides,
  };
}

test('compatibility matrix records supported FM27 patches and changed fields', () => {
  assert.deepEqual(
    FM27_SAVE_COMPATIBILITY_MATRIX.map((row) => row.id),
    ['27.1.1', '27.1', '27.0', '27.2'],
  );
  const verified2711 = FM27_SAVE_COMPATIBILITY_MATRIX[0];
  assert.equal(verified2711.level, 'verified');
  assert.ok(verified2711.fieldsChanged.some((f) => f.includes('individualTrainingIntensity')));
  assert.ok(verified2711.fieldsChanged.some((f) => f.includes('weakerFootTraining')));
  assert.ok(verified2711.fieldsChanged.some((f) => f.includes('scoutingKnowledge')));
  assert.ok(verified2711.fieldsChanged.some((f) => f.includes('captaincy')));
  assert.ok(verified2711.fieldsChanged.some((f) => f.includes('boardObjectives')));

  const verified271 = FM27_SAVE_COMPATIBILITY_MATRIX[1];
  assert.equal(verified271.level, 'verified');
  assert.ok(verified271.fieldsChanged.includes('Staff Preferred Jobs (job_ratings)'));
  assert.ok(verified271.fieldsChanged.includes('Sponsorship dates_reordered warning'));
});

test('resolveSaveCompatibility verifies 27.1.1 ahead of 27.1 and supports 27.0', () => {
  const latest = resolveSaveCompatibility({
    build: '27.1.1+2511875',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.18.5',
    patchCompatibility: compat('27.1.1+2511875', { layoutBase: '27.1' }),
  });
  assert.equal(latest.rowId, '27.1.1');
  assert.equal(latest.level, 'verified');
  assert.equal(latest.layoutBase, '27.1');
  assert.equal(latest.needsAttention, false);

  const current = resolveSaveCompatibility({
    build: '27.1.0+2505117',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.14.4',
    patchCompatibility: compat('27.1.0+2505117', { layoutBase: '27.1' }),
  });
  assert.equal(current.rowId, '27.1');
  assert.equal(current.level, 'verified');
  assert.equal(current.layoutBase, '27.1');
  assert.equal(current.needsAttention, false);
  assert.match(current.message, /Verified/i);

  const older = resolveSaveCompatibility({
    build: '27.0.1',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.14.0',
    patchCompatibility: compat('27.0.1', { layoutBase: '27.0' }),
  });
  assert.equal(older.level, 'supported');
  assert.equal(older.layoutBase, '27.0');
});

test('R224: build semver parser and comparator handle FM27 build strings accurately', () => {
  assert.deepEqual(parseFm27BuildSemver('27.1.1+2511875'), [27, 1, 1]);
  assert.deepEqual(parseFm27BuildSemver('27.1'), [27, 1, 0]);
  assert.equal(parseFm27BuildSemver('unknown'), null);
  assert.equal(compareFm27Builds('27.1.0+2505117', '27.1.1+2511875'), -1);
  assert.equal(compareFm27Builds('27.1.1+2511875', '27.1.1'), 0);
  assert.equal(compareFm27Builds('27.2.0+2506012', '27.1.1'), 1);
  assert.equal(isBuildAtOrAfter('27.1.1+2511875', '27.1.0'), true);
  assert.equal(isBuildAtOrAfter('27.0.1', '27.1.0'), false);
});

test('later 27.x builds are untested and keep the inherited layout', () => {
  const next = resolveSaveCompatibility({
    build: '27.2.0+2506012',
    game: 'FM27',
    fmsaveVersion: '0.14.4',
    patchCompatibility: compat('27.2.0+2506012', {
      layoutStatus: 'dynamic',
      layoutBase: '27.1',
      isUntestedBuild: true,
      dynamicBuildRegistered: true,
    }),
  });
  assert.equal(next.level, 'untested');
  assert.equal(next.layoutBase, '27.1');
  assert.equal(next.needsAttention, true);
  assert.match(next.message, /Import continues/i);

  const unknown = resolveSaveCompatibility({
    build: '27.3.0+2507001',
    game: 'FM27',
    knownBuild: false,
    fmsaveVersion: '0.14.5',
  });
  assert.equal(unknown.level, 'untested');
  assert.match(unknown.message, /could not confirm/i);
});

test('unsupported saves say FM27 fields are not trusted', () => {
  const notFm27 = resolveSaveCompatibility({
    build: '26.3.0',
    game: 'FM26',
    knownBuild: false,
    fmsaveVersion: '0.13.0',
    patchCompatibility: compat('26.3.0', {
      isFm27: false,
      layoutStatus: 'not-fm27',
    }),
  });
  assert.equal(notFm27.level, 'unsupported');
  assert.equal(notFm27.rowId, 'unsupported');
  assert.match(notFm27.message, /does not trust any FM27 field/i);
  assert.match(notFm27.message, /Import a save from a supported FM27 27\.0, 27\.1, or 27\.2 build/);

  const unknownBuild = resolveSaveCompatibility({
    build: 'garbage',
    game: 'FM27',
    fmsaveVersion: '0.14.4',
  });
  assert.equal(unknownBuild.level, 'unsupported');
  assert.equal(unknownBuild.label, 'Build not recognised');
});

test('the compatibility panel renders the current state and known-build matrix', () => {
  const resolution = resolveSaveCompatibility({
    build: '27.1.0+2505117',
    game: 'FM27',
    fmsaveVersion: '0.14.4',
    patchCompatibility: compat('27.1.0+2505117', { layoutBase: '27.1' }),
  });
  const html = renderToStaticMarkup(
    React.createElement(SaveCompatibilityPanel, { compatibility: resolution }),
  );

  for (const label of [
    'Save Compatibility',
    'Verified',
    'Detected Build',
    '27.1.0+2505117',
    'Staff Preferred Jobs (job_ratings)',
    'Known builds and changed fields',
    'FM27 27.2.0 / 27.2.1',
    'FM27 27.0.x',
    'Import a supported 27.0, 27.1, or 27.2 save.',
    'Unsupported',
  ]) {
    assert.ok(html.includes(label), `compatibility panel is missing ${label}`);
  }
});

test('Analyst context carries the same compatibility answer', () => {
  const context = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/02/2028',
    nextFixture: '18/02/2028 vs Opponent (H)',
    leagueStandingSub: '#3 of 16 (23 Pts)',
    wageSpend: '£10,257 / £10,203 p/w',
    balance: '-£749K',
    players: [],
    matches: [],
    hydratedFmSave: {
      decodedPayload: {
        meta: {
          build: '27.2.0+2506012',
          game: 'FM27',
          fmsaveVersion: '0.14.4',
          knownBuild: false,
          patchCompatibility: compat('27.2.0+2506012', {
            layoutStatus: 'dynamic',
            layoutBase: '27.1',
            isUntestedBuild: true,
          }),
        },
      },
    } as never,
  });

  assert.ok(context.includes('=== SAVE COMPATIBILITY ==='));
  assert.match(context, /Level: untested · layout 27\.1/);
  assert.match(context, /Import continues with the inherited layout/);
});

test('Diagnostics shows the compatibility panel without adding an extra nav tab', () => {
  const source = readFileSync(
    new URL('../components/AutoSyncWorkspace.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /resolveSaveCompatibility\(hydratedFmSave\?\.decodedPayload\?\.meta\)/);
  assert.match(source, /<SaveCompatibilityPanel compatibility=\{saveCompatibility\} \/>/);
  assert.match(source, /CANONICAL_LABELS\.diagnostics/);
  assert.doesNotMatch(source, /id: 'compatibility' as const, label:/);
});

test('formatSaveCompatibilityForAnalyst states level, fields and behavior', () => {
  const text = formatSaveCompatibilityForAnalyst(
    resolveSaveCompatibility({
      build: '27.1.0+2505117',
      game: 'FM27',
      fmsaveVersion: '0.14.4',
      patchCompatibility: compat('27.1.0+2505117', { layoutBase: '27.1' }),
    }),
  );
  assert.match(text, /Save compatibility: FM27 27\.1\.x/);
  assert.match(text, /Level: verified · layout 27\.1/);
  assert.match(text, /Fields changed: .*Staff Preferred Jobs/);
  assert.match(text, /Behavior: Verified\./);
});

test('R259: matchRow boundary checks exclude 27.1.2+ and 27.10.0, verify 27.2.0/27.2.1 on 27.2, and downgrade dynamic 27.0.x', () => {
  const unseen2712 = resolveSaveCompatibility({
    build: '27.1.2+9999999',
    game: 'FM27',
    fmsaveVersion: '0.18.6',
  });
  assert.equal(unseen2712.level, 'untested');
  assert.equal(unseen2712.needsAttention, true);

  const unseen2710 = resolveSaveCompatibility({
    build: '27.10.0+9999999',
    game: 'FM27',
    fmsaveVersion: '0.18.6',
  });
  assert.equal(unseen2710.level, 'untested');
  assert.equal(unseen2710.needsAttention, true);

  const verified2720 = resolveSaveCompatibility({
    build: '27.2.0+2531741',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.18.6',
    patchCompatibility: compat('27.2.0+2531741', { layoutStatus: 'known', layoutBase: '27.2' }),
  });
  assert.equal(verified2720.rowId, '27.2');
  assert.equal(verified2720.level, 'verified');
  assert.equal(verified2720.layoutBase, '27.2');
  assert.equal(verified2720.needsAttention, false);

  const verified2721 = resolveSaveCompatibility({
    build: '27.2.1+2536568',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.18.6',
    patchCompatibility: compat('27.2.1+2536568', { layoutStatus: 'known', layoutBase: '27.2' }),
  });
  assert.equal(verified2721.rowId, '27.2');
  assert.equal(verified2721.level, 'verified');
  assert.equal(verified2721.layoutBase, '27.2');

  const dynamic270 = resolveSaveCompatibility({
    build: '27.0.1+2500001',
    game: 'FM27',
    fmsaveVersion: '0.18.6',
    patchCompatibility: compat('27.0.1+2500001', {
      layoutStatus: 'dynamic',
      layoutBase: '27.0',
      isUntestedBuild: true,
    }),
  });
  assert.equal(dynamic270.rowId, '27.0');
  assert.equal(dynamic270.level, 'untested');
  assert.equal(dynamic270.needsAttention, true);
});

test('R283: verified patch and fmsave baselines derive dynamically from FM27_SAVE_COMPATIBILITY_MATRIX', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../../config/fmsave-release.json', import.meta.url), 'utf8'),
  ) as { verifiedFm27Patch: string; fmsaveVersion: string };

  assert.equal(VERIFIED_FM27_PATCH_BASELINE, manifest.verifiedFm27Patch);
  assert.equal(VERIFIED_FM27_PATCH_BASELINE_LABEL, `Patch ${manifest.verifiedFm27Patch}`);
  assert.equal(VERIFIED_FMSAVE_BASELINE, manifest.fmsaveVersion);

  // Updating the highest verified entry in the matrix propagates new baselines automatically.
  const upgraded = deriveVerifiedBaselinesFromMatrix([
    ...FM27_SAVE_COMPATIBILITY_MATRIX,
    {
      id: '27.3',
      label: 'FM27 27.3.0',
      buildPrefixes: ['27.3.0'],
      layoutBase: '27.3',
      level: 'verified',
      fieldsChanged: [],
      note: 'Verified on fmsave 0.19.2.',
    },
  ]);
  assert.deepEqual(upgraded, { patch: '27.3.0', fmsaveVersion: '0.19.2' });

  // Build and decoder resolvers prefer explicit values and fall back to verified baselines.
  assert.equal(resolveFm27PatchLabel(undefined), VERIFIED_FM27_PATCH_BASELINE_LABEL);
  assert.equal(resolveFm27PatchLabel(''), VERIFIED_FM27_PATCH_BASELINE_LABEL);
  assert.equal(resolveFm27PatchLabel('unknown'), VERIFIED_FM27_PATCH_BASELINE_LABEL);
  assert.equal(resolveFm27PatchLabel('27.1.0'), 'Patch 27.1.0');
  assert.equal(resolveFm27PatchLabel('27.1.0+2505117'), 'Patch 27.1.0+2505117');
  assert.equal(resolveFm27PatchLabel('Patch 27.1.1'), 'Patch 27.1.1');

  assert.equal(resolveFmsaveVersion(undefined), VERIFIED_FMSAVE_BASELINE);
  assert.equal(resolveFmsaveVersion('unknown'), VERIFIED_FMSAVE_BASELINE);
  assert.equal(resolveFmsaveVersion('0.18.5'), '0.18.5');
  assert.equal(resolveFmsaveVersion('fmsave 0.18.5'), '0.18.5');
});

test('R453: clean saves with optional empty sections or binary_forensics stay verified', () => {
  const clean = resolveSaveCompatibility({
    build: '27.2.1+2536568',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.18.7',
    patchCompatibility: compat('27.2.1+2536568', {
      layoutBase: '27.2',
      sections: [
        { id: 'players', label: 'Squad & player attributes', status: 'clean', detail: 'Extracted' },
        {
          id: 'binary_forensics',
          label: 'Binary forensics',
          status: 'unavailable',
          detail: 'Reader rejected this section (ReaderCheckError)',
        },
        {
          id: 'sponsorships',
          label: 'Sponsorships',
          status: 'unavailable',
          detail: 'No rows decoded for this save',
        },
        {
          id: 'governance',
          label: 'Board & governance',
          status: 'unavailable',
          detail: 'No rows decoded for this save',
        },
      ],
    }),
  });

  assert.equal(clean.level, 'verified');
  assert.equal(clean.needsAttention, false);
  assert.deepEqual(clean.degradedSections, []);
});

test('R453: degraded reader-rejected and fallback sections downgrade verified/supported builds to partial and surface in UI and Analyst context', () => {
  const singleDegraded = resolveSaveCompatibility({
    build: '27.1.1+2511875',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.18.7',
    patchCompatibility: compat('27.1.1+2511875', {
      layoutBase: '27.1',
      sections: [
        { id: 'players', label: 'Squad & player attributes', status: 'clean', detail: 'Extracted' },
        {
          id: 'captaincy',
          label: 'Club captaincy',
          status: 'unavailable',
          detail: 'Reader rejected this section (ReaderCheckError)',
        },
      ],
    }),
  });

  assert.equal(singleDegraded.level, 'partial');
  assert.equal(singleDegraded.needsAttention, true);
  assert.equal(singleDegraded.degradedSections.length, 1);
  assert.deepEqual(singleDegraded.degradedSections[0], {
    id: 'captaincy',
    label: 'Club captaincy',
    status: 'unavailable',
    summary: 'Could not be read from this save',
  });
  assert.match(singleDegraded.message, /Partial decode/);
  assert.match(singleDegraded.message, /Club captaincy/);
  assert.doesNotMatch(singleDegraded.message, /ReaderCheckError|fmsave|Layout/);

  const multiDegraded = resolveSaveCompatibility({
    build: '27.2.1+2536568',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.18.7',
    patchCompatibility: compat('27.2.1+2536568', {
      layoutBase: '27.2',
      sections: [
        {
          id: 'tactics_set_piece',
          label: 'Tactics & set-piece takers',
          status: 'fallback',
          fallbacks: 2,
          detail: '2 bounded structural fallback(s) used',
        },
        {
          id: 'board_requests',
          label: 'Board requests',
          status: 'unavailable',
          detail: 'Reader rejected this section (UnsupportedGameError)',
        },
        {
          id: 'pending_contract_renewals',
          label: 'Pending contract renewals',
          status: 'unavailable',
          detail: 'Reader rejected this section (GateCheckError)',
        },
      ],
    }),
  });

  assert.equal(multiDegraded.level, 'partial');
  assert.equal(multiDegraded.needsAttention, true);
  assert.deepEqual(
    multiDegraded.degradedSections.map((s) => s.label),
    ['Tactics & set-piece takers', 'Board requests', 'Pending contract renewals'],
  );

  const html = renderToStaticMarkup(
    React.createElement(SaveCompatibilityPanel, { compatibility: multiDegraded }),
  );
  assert.ok(html.includes('Partial decode'));
  assert.ok(html.includes('Affected save sections (3)'));
  assert.ok(html.includes('Tactics &amp; set-piece takers'));
  assert.ok(html.includes('Board requests'));
  assert.ok(html.includes('Pending contract renewals'));
  assert.ok(html.includes('Read with a compatibility fallback'));
  assert.ok(html.includes('Could not be read from this save'));
  assert.doesNotMatch(html, /UnsupportedGameError|GateCheckError|ReaderCheckError/);

  const analystBlock = formatSaveCompatibilityForAnalyst(multiDegraded);
  assert.match(analystBlock, /Level: partial · layout 27\.2/);
  assert.match(analystBlock, /Degraded sections/);
  assert.match(analystBlock, /Tactics & set-piece takers \(fallback\)/);
  assert.match(analystBlock, /Board requests \(unavailable\)/);
  assert.match(analystBlock, /Pending contract renewals \(unavailable\)/);
});

test('R458: matrix fixes row 27.1.1 label and documents R405 27.2 layout updates', () => {
  const row2711 = FM27_SAVE_COMPATIBILITY_MATRIX.find((row) => row.id === '27.1.1');
  assert.ok(row2711);
  assert.equal(row2711.label, 'FM27 27.1.1');

  const row272 = FM27_SAVE_COMPATIBILITY_MATRIX.find((row) => row.id === '27.2');
  assert.ok(row272);
  assert.equal(row272.level, 'verified');
  assert.ok(row272.fieldsChanged.some((f) => f.includes('captaincy 27.2 schema (24, 27)')));
  assert.ok(row272.fieldsChanged.some((f) => f.includes('Governance build-gate unlocks')));
  assert.ok(
    row272.fieldsChanged.some(
      (f) => f.includes('agent_contract_discussions') && f.includes('pending_contract_renewals'),
    ),
  );
});

test('R458: decoder advisories on known builds raise attention, surface in UI with AlertTriangle, and pass to Analyst', () => {
  const advisoryText =
    'Runtime fallbacks covered this save; check club captaincy before relying on it.';
  const verifiedWithAdvisory = resolveSaveCompatibility({
    build: '27.2.1+2536568',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.18.7',
    patchCompatibility: compat('27.2.1+2536568', {
      layoutBase: '27.2',
      advisory: advisoryText,
    }),
  });

  assert.equal(verifiedWithAdvisory.level, 'verified');
  assert.equal(verifiedWithAdvisory.needsAttention, true);
  assert.deepEqual(verifiedWithAdvisory.degradedSections, []);
  assert.equal(verifiedWithAdvisory.advisory, advisoryText);
  assert.match(verifiedWithAdvisory.message, /Verified\./);
  assert.ok(verifiedWithAdvisory.message.includes(advisoryText));

  const verifiedHtml = renderToStaticMarkup(
    React.createElement(SaveCompatibilityPanel, { compatibility: verifiedWithAdvisory }),
  );
  assert.ok(verifiedHtml.includes('border-amber-500/40'));
  assert.ok(verifiedHtml.includes('lucide-triangle-alert'));
  assert.ok(verifiedHtml.includes(advisoryText));
  assert.ok(!verifiedHtml.includes('Decoder note:'));

  const analystVerified = formatSaveCompatibilityForAnalyst(verifiedWithAdvisory);
  assert.match(analystVerified, /Advisory: Runtime fallbacks covered this save/);

  const supportedWithAdvisory = resolveSaveCompatibility({
    build: '27.0.1',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.18.7',
    patchCompatibility: compat('27.0.1', {
      layoutBase: '27.0',
      advisory: 'Reader noted older tactics schema (ReaderCheckError) in fmsave.',
    }),
  });
  assert.equal(supportedWithAdvisory.level, 'supported');
  assert.equal(supportedWithAdvisory.needsAttention, true);
  assert.equal(
    supportedWithAdvisory.advisory,
    'Reader noted older tactics schema (ReaderCheckError) in fmsave.',
  );
  assert.doesNotMatch(supportedWithAdvisory.message, /ReaderCheckError|fmsave/);

  const partialWithAdvisory = resolveSaveCompatibility({
    build: '27.2.1+2536568',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.18.7',
    patchCompatibility: compat('27.2.1+2536568', {
      layoutBase: '27.2',
      advisory:
        'Some save sections could not be extracted due to reader compatibility errors (Club captaincy); affected sections are marked unavailable.',
      sections: [
        {
          id: 'captaincy',
          label: 'Club captaincy',
          status: 'unavailable',
          detail: 'Reader rejected this section (ReaderCheckError)',
        },
      ],
    }),
  });
  assert.equal(partialWithAdvisory.level, 'partial');
  assert.equal(partialWithAdvisory.needsAttention, true);
  assert.ok(partialWithAdvisory.advisory?.includes('Club captaincy'));

  const partialHtml = renderToStaticMarkup(
    React.createElement(SaveCompatibilityPanel, { compatibility: partialWithAdvisory }),
  );
  assert.ok(partialHtml.includes('lucide-triangle-alert'));
  assert.ok(partialHtml.includes('Decoder note:'));
  assert.ok(partialHtml.includes('affected sections are marked unavailable.'));

  const analystPartial = formatSaveCompatibilityForAnalyst(partialWithAdvisory);
  assert.match(
    analystPartial,
    /Degraded sections \(do not assume empty\): Club captaincy \(unavailable\)/,
  );
  assert.match(
    analystPartial,
    /Advisory: Some save sections could not be extracted due to reader compatibility errors/,
  );
});

test('R516: matrix and save-compatibility-matrix.md attribute scoutingKnowledge to Staff and match adapter verified-build gates', () => {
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

  const docText = readFileSync(
    new URL('../../docs/save-compatibility-matrix.md', import.meta.url),
    'utf8',
  );

  // 1. scoutingKnowledge must be attributed to Staff, never Player.
  for (const row of FM27_SAVE_COMPATIBILITY_MATRIX) {
    const rowText = [...row.fieldsChanged, row.note].join('\n');
    assert.doesNotMatch(
      rowText,
      /player[^\n]*scoutingKnowledge/i,
      `Matrix row ${row.id} must not attribute scoutingKnowledge to Player`,
    );
  }
  const row2711 = FM27_SAVE_COMPATIBILITY_MATRIX.find((row) => row.id === '27.1.1');
  assert.ok(row2711, 'Expected 27.1.1 row in FM27_SAVE_COMPATIBILITY_MATRIX');
  assert.ok(
    row2711.fieldsChanged.some((field) => /staff\s+scoutingKnowledge/i.test(field)),
    'Expected 27.1.1 row to attribute scoutingKnowledge to Staff',
  );
  assert.doesNotMatch(
    docText,
    /player\s+`?scoutingKnowledge`?/i,
    'docs/save-compatibility-matrix.md must not attribute scoutingKnowledge to Player',
  );
  assert.match(
    docText,
    /Staff\s+`?scoutingKnowledge`?/i,
    'docs/save-compatibility-matrix.md must attribute scoutingKnowledge to Staff',
  );

  // 2. individualTrainingIntensity and plain-integer facility grades must match adapter verified builds.
  const intensityField = row2711.fieldsChanged.find((f) =>
    f.includes('individualTrainingIntensity'),
  );
  const facilityField = row2711.fieldsChanged.find((f) => /facility grades/i.test(f));
  assert.ok(intensityField, 'Expected individualTrainingIntensity entry on 27.1.1 row');
  assert.ok(facilityField, 'Expected facility grades entry on 27.1.1 row');

  const row272 = FM27_SAVE_COMPATIBILITY_MATRIX.find((row) => row.id === '27.2');
  assert.ok(row272, 'Expected 27.2 row in FM27_SAVE_COMPATIBILITY_MATRIX');

  for (const text of [intensityField, facilityField, row2711.note, docText]) {
    assert.doesNotMatch(
      text,
      /27\.1\.1\+(?!\d)/,
      'Compatibility surfaces must not claim blanket 27.1.1+ support for gated fields',
    );
    for (const core of verifiedBuildCores) {
      assert.ok(text.includes(core), `Expected gated-field note to mention verified build ${core}`);
    }
  }

  if (!verifiedBuildCores.includes('27.2.1')) {
    for (const text of [intensityField, facilityField, row2711.note, row272.note, docText]) {
      assert.match(
        text,
        /disabled on `?27\.2\.1`?/i,
        'Expected compatibility surface to state that 27.2.1 disables gated fields',
      );
    }
  }
});

test('R599: resolveSaveCompatibility supports injected matrix override without altering global lookups', () => {
  const customMatrix = [
    {
      id: '27.3',
      label: 'FM27 27.3.0',
      buildPrefixes: ['27.3.0'],
      level: 'verified' as const,
      layoutBase: '27.3',
      fieldsChanged: ['Synthetic 27.3.0 fixture'],
      note: 'Test-only custom matrix row.',
    },
  ];

  // Global lookup treats 27.3.0 as untested
  const defaultLookup = resolveSaveCompatibility({ build: '27.3.0+2600001', game: 'FM27' });
  assert.equal(defaultLookup.level, 'untested');

  // Injected matrix resolves 27.3.0 as verified
  const injectedLookup = resolveSaveCompatibility(
    { build: '27.3.0+2600001', game: 'FM27' },
    { matrix: customMatrix },
  );
  assert.equal(injectedLookup.level, 'verified');
  assert.equal(injectedLookup.rowId, '27.3');
  assert.equal(injectedLookup.label, 'FM27 27.3.0');
  assert.equal(injectedLookup.layoutBase, '27.3');

  // Explicit empty matrix must resolve known global builds as untested rather than falling back
  const emptyMatrixLookup = resolveSaveCompatibility(
    { build: '27.2.1+2536568', game: 'FM27' },
    { matrix: [] },
  );
  assert.equal(emptyMatrixLookup.level, 'untested');

  // Global lookup remains intact afterwards
  const globalAfter = resolveSaveCompatibility({ build: '27.2.1+2536568', game: 'FM27' });
  assert.equal(globalAfter.level, 'verified');
});

test('R682 / R700 / R734 / R803 / R925 / R931: save-compatibility-matrix.md documents fmsave 0.26.3 build gates and additive capabilities', () => {
  const doc = readFileSync(
    new URL('../../docs/save-compatibility-matrix.md', import.meta.url),
    'utf8',
  );
  assert.match(doc, /fmsave 0\.26\.3 build gates/);
  assert.match(doc, /ContractOfferStatus/);
  assert.match(doc, /Save\.reader_availability\(\)/);
  assert.match(doc, /SaveInfo\.career_id/);
  assert.match(doc, /TeamType/);
  assert.match(doc, /UnknownBuildWarning/);
  assert.match(doc, /empty on `27\.2\.0` and `27\.2\.1`/);
});

test('R706 / R925: all five FM27 save compatibility surfaces document every declared fmsave build gate and contain zero unverified 27.3 layout claims', () => {
  assert.equal(FM27_FMSAVE_BUILD_GATES.length, 2);
  assert.deepEqual(
    FM27_FMSAVE_BUILD_GATES.map((g) => g.id),
    ['promisePositionRoleLabels', 'boardRejectionNews'],
  );

  const row2711 = FM27_SAVE_COMPATIBILITY_MATRIX.find((r) => r.id === '27.1.1');
  const row272 = FM27_SAVE_COMPATIBILITY_MATRIX.find((r) => r.id === '27.2');
  assert.ok(row2711 && row272, 'Expected 27.1.1 and 27.2 matrix rows');

  const matrixText2711 = [...row2711.fieldsChanged, row2711.note].join('\n');
  const matrixText272 = [...row272.fieldsChanged, row272.note].join('\n');
  const matrixAllText = FM27_SAVE_COMPATIBILITY_MATRIX.flatMap((r) => [
    r.id,
    r.label,
    ...r.buildPrefixes,
    ...r.fieldsChanged,
    r.note,
  ]).join('\n');

  const compatDoc = readFileSync(
    new URL('../../docs/save-compatibility-matrix.md', import.meta.url),
    'utf8',
  );
  const decoderCoverageSrc = readFileSync(
    new URL('./decoderFieldCoverage.ts', import.meta.url),
    'utf8',
  );
  const decoderCoverageDoc = readFileSync(
    new URL('../../docs/decoder-field-coverage.md', import.meta.url),
    'utf8',
  );
  const parityMapDoc = readFileSync(
    new URL('../../docs/data-parity-contract-map.md', import.meta.url),
    'utf8',
  );
  const kbEntry = FM27_KNOWLEDGE_BASE.find((e) => e.id === 'patch-27-1-1-save-and-training');
  assert.ok(kbEntry, 'Expected patch-27-1-1-save-and-training KB entry');
  const kbEntryText = [kbEntry.title, kbEntry.summary, ...kbEntry.keyFacts].join('\n');

  const gatePatterns: Record<string, RegExp> = {
    individualTrainingIntensity: /individualTrainingIntensity|individual training intensity/i,
    facilityGrades: /1\.\.20|1–20|facility grades|facilities\.training/i,
    loanWageShares: /playingWagePercent|unusedWagePercent|loan (?:offer )?wage share/i,
    promisePositionRoleLabels: /preferred-position(?:\s+and\s+|\/)role/i,
    boardRejectionNews: /board rejection news/i,
  };

  const surfaces: Array<{ name: string; text: string }> = [
    { name: 'FM27_SAVE_COMPATIBILITY_MATRIX[27.1.1]', text: matrixText2711 },
    { name: 'FM27_SAVE_COMPATIBILITY_MATRIX[27.2]', text: matrixText272 },
    { name: 'docs/save-compatibility-matrix.md', text: compatDoc },
    { name: 'src/utils/decoderFieldCoverage.ts', text: decoderCoverageSrc },
    { name: 'docs/data-parity-contract-map.md', text: parityMapDoc },
    { name: 'src/data/fm27KnowledgeBase.ts (patch-27-1-1-save-and-training)', text: kbEntryText },
  ];

  for (const gate of FM27_FMSAVE_BUILD_GATES) {
    const pattern = gatePatterns[gate.id];
    assert.ok(pattern, `Missing contract regex for declared build gate "${gate.id}"`);
    assert.ok(gate.verifiedBuilds.length > 0, `Gate "${gate.id}" must declare verifiedBuilds`);
    assert.ok(gate.disabledBuilds.length > 0, `Gate "${gate.id}" must declare disabledBuilds`);

    for (const surface of surfaces) {
      assert.match(
        surface.text,
        pattern,
        `${surface.name} must document build gate "${gate.id}" (${gate.field})`,
      );
      for (const disabledBuild of gate.disabledBuilds) {
        assert.ok(
          surface.text.includes(disabledBuild),
          `${surface.name} must reference disabled build "${disabledBuild}" for gate "${gate.id}"`,
        );
      }
    }
  }

  // R925: verify 27.2.1 unlocked support for individualTrainingIntensity, facilityGrades, and loanWageShares across matrix, KB, and doc
  for (const surface of [
    { name: 'FM27_SAVE_COMPATIBILITY_MATRIX[27.2]', text: matrixText272 },
    { name: 'docs/save-compatibility-matrix.md', text: compatDoc },
    { name: 'src/data/fm27KnowledgeBase.ts (patch-27-1-1-save-and-training)', text: kbEntryText },
  ]) {
    assert.match(
      surface.text,
      /individualTrainingIntensity|individual training intensity/i,
      `${surface.name} must document 27.2.1 individual training intensity support`,
    );
    assert.match(
      surface.text,
      /1\.\.20|1–20|facility grades/i,
      `${surface.name} must document 27.2.1 facility grades support`,
    );
    assert.match(
      surface.text,
      /playingWagePercent|unusedWagePercent|loan (?:offer )?wage share/i,
      `${surface.name} must document 27.2.1 loan wage share support`,
    );
    assert.doesNotMatch(
      surface.text,
      /disabled on `?27\.2\.1`?/i,
      `${surface.name} must not carry stale disabled-on-27.2.1 claims`,
    );
  }

  // Verify zero unverified 27.3 layout/build-check claims across all five surfaces
  const unverified273Pattern = /\b27\.3(?:\.\d+)?\b/;
  const surfacesFor273Check: Array<{ name: string; text: string }> = [
    { name: 'FM27_SAVE_COMPATIBILITY_MATRIX', text: matrixAllText },
    { name: 'docs/save-compatibility-matrix.md', text: compatDoc },
    { name: 'src/utils/decoderFieldCoverage.ts', text: decoderCoverageSrc },
    { name: 'docs/data-parity-contract-map.md', text: parityMapDoc },
    { name: 'src/data/fm27KnowledgeBase.ts (patch-27-1-1-save-and-training)', text: kbEntryText },
  ];
  for (const surface of surfacesFor273Check) {
    assert.doesNotMatch(
      surface.text,
      unverified273Pattern,
      `${surface.name} must not contain unverified 27.3 layout claims`,
    );
  }
  assert.match(compatDoc, /27\.0\.0.*27\.2\.1/);

  // R771: row 27.2 fieldsChanged documents all four verified 0.22.0-0.24.0 capability groups and #207 caveat
  assert.ok(
    row272.fieldsChanged.some(
      (f) =>
        f.includes(
          'PlayerSeasonStats.{average_rating,clearances,penalties_faced,penalties_saved}',
        ) &&
        f.includes('goalkeeper clearances') &&
        f.includes('goalkeeper tackle counts'),
    ),
    'Expected row 27.2 fieldsChanged to document verified 27.2.1 PlayerSeasonStats fields and GK caveat',
  );
  assert.ok(
    row272.fieldsChanged.some(
      (f) =>
        f.includes('training weeks') && f.includes('mentoring groups') && f.includes('calendar'),
    ),
    'Expected row 27.2 fieldsChanged to document 27.2.0/27.2.1 training weeks and mentoring groups',
  );
  assert.ok(
    row272.fieldsChanged.some((f) => /raw FM27 player fatigue/i.test(f)),
    'Expected row 27.2 fieldsChanged to document raw FM27 player fatigue',
  );
  assert.ok(
    row272.fieldsChanged.some((f) => f.includes('SaveInfo.career_id')),
    'Expected row 27.2 fieldsChanged to document SaveInfo.career_id',
  );
  assert.ok(
    matrixText272.includes('contract.chain') && matrixText272.includes('#207'),
    'Expected row 27.2 to document the fmsave 0.25.0 (#207) contract.chain caveat',
  );
  assert.ok(
    compatDoc.includes('contract.chain') && compatDoc.includes('#207'),
    'Expected docs/save-compatibility-matrix.md to document the fmsave 0.25.0 (#207) contract.chain caveat',
  );
  assert.match(
    matrixText272,
    /ACCEPTED or absent offer_status/i,
    'Expected row 27.2 to document R815 ACCEPTED or absent offer_status filtering',
  );
  assert.match(
    matrixText272,
    /await club confirmation/i,
    'Expected row 27.2 to document the fmsave 0.25.0 PR #211 awaiting-club-confirmation caveat',
  );
  assert.match(
    compatDoc,
    /offer_status.*ACCEPTED.*absent/i,
    'Expected docs/save-compatibility-matrix.md to document R815 ACCEPTED or absent offer_status filtering',
  );
  assert.match(
    compatDoc,
    /await club confirmation/i,
    'Expected docs/save-compatibility-matrix.md to document the fmsave 0.25.0 PR #211 awaiting-club-confirmation caveat',
  );
  assert.doesNotMatch(
    compatDoc,
    /tracked as a separate follow-up/i,
    'Expected docs/save-compatibility-matrix.md to remove stale pre-R815 offer_status follow-up wording',
  );

  // Active build-gate notes in decoderFieldCoverage.ts, decoder-field-coverage.md, and data-parity-contract-map.md must match VERIFIED_FMSAVE_BASELINE
  const activeGateVersionRe =
    /(?:disabled|empty|build-gated)\s+on\s+[^;)\n]*?\bin\s+`?fmsave\s+(\d+\.\d+\.\d+)`?/gi;
  for (const [surfaceName, surfaceText] of [
    ['src/utils/decoderFieldCoverage.ts', decoderCoverageSrc],
    ['docs/decoder-field-coverage.md', decoderCoverageDoc],
    ['docs/data-parity-contract-map.md', parityMapDoc],
  ] as const) {
    const versions = [...surfaceText.matchAll(activeGateVersionRe)].map((m) => m[1]);
    assert.ok(versions.length > 0, `Expected active build-gate notes in ${surfaceName}`);
    for (const version of versions) {
      assert.equal(
        version,
        VERIFIED_FMSAVE_BASELINE,
        `${surfaceName} active build-gate note has fmsave ${version}, expected ${VERIFIED_FMSAVE_BASELINE}`,
      );
    }
  }
});
