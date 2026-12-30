import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import type { PatchCompatibilitySummary } from '../types/fmSave';
import {
  buildFm27AgentHandoff,
  buildPatchDiagnosticReport,
  describeFm27HandoffVerdict,
  describePatchLayout,
  formatFm27AgentHandoff,
  isNewFm27BuildDetected,
} from './fm27PatchDiagnostics';

function makeCompat(overrides: Partial<PatchCompatibilitySummary> = {}): PatchCompatibilitySummary {
  return {
    detectedBuild: '27.2.0+2506012',
    isFm27: true,
    layoutStatus: 'dynamic',
    layoutBase: '27.1',
    isUntestedBuild: true,
    runtimePatchesApplied: true,
    dynamicBuildRegistered: true,
    sections: [
      {
        id: 'tactics_set_piece',
        label: 'Tactics & set-piece takers',
        status: 'fallback',
        fallbacks: 2,
      },
      { id: 'players', label: 'Squad & player attributes', status: 'clean', fallbacks: 0 },
      { id: 'selections', label: 'Selections', status: 'unavailable', fallbacks: 0 },
    ],
    summary: '27.2.0+2506012 · dynamic layout (27.1 base) · 1 clean, 1 fallback, 1 unavailable',
    advisory: 'New FM27 build detected. Layouts were inherited dynamically.',
    ...overrides,
  };
}

test('isNewFm27BuildDetected flags dynamic and untested builds only', () => {
  assert.equal(isNewFm27BuildDetected(null), false);
  assert.equal(isNewFm27BuildDetected(undefined), false);
  assert.equal(isNewFm27BuildDetected(makeCompat()), true);
  assert.equal(
    isNewFm27BuildDetected(
      makeCompat({
        detectedBuild: '27.1.0+2505117',
        layoutStatus: 'known',
        isUntestedBuild: false,
        dynamicBuildRegistered: false,
      }),
    ),
    false,
  );
  assert.equal(
    isNewFm27BuildDetected(
      makeCompat({
        detectedBuild: '26.3.0',
        isFm27: false,
        layoutStatus: 'not-fm27',
        isUntestedBuild: false,
      }),
    ),
    false,
  );
});

test('describePatchLayout explains known, dynamic and unverified layouts', () => {
  assert.equal(describePatchLayout(makeCompat()), 'dynamic layout (27.1 base)');
  assert.equal(describePatchLayout(makeCompat({ layoutStatus: 'known' })), 'known layout');
  assert.equal(describePatchLayout(makeCompat({ layoutStatus: 'unknown' })), 'unverified layout');
  assert.equal(
    describePatchLayout(makeCompat({ layoutStatus: 'not-fm27', isFm27: false })),
    'non-FM27 build',
  );
});

test('buildPatchDiagnosticReport produces a compact copyable summary', () => {
  const report = buildPatchDiagnosticReport({
    meta: {
      build: '27.2.0+2506012',
      saveName: 'Bobby Dean - Zelzate.fm',
      gameDateDmy: '14/03/2027',
      fmsaveVersion: '0.14.4',
      patchCompatibility: makeCompat(),
    },
    extractionManifest: {
      totalPlayers: 24,
      staff: 6,
      playedMatches: 8,
      upcomingFixtures: 5,
      tactics: 2,
      playerMatchStats: 24,
      playerSeasonHistory: 18,
      warningsCount: 2,
    },
    warnings: ['tactics: fallback'],
  });

  assert.match(report, /^FM27 PATCH DIAGNOSTIC · 27\.2\.0\+2506012/);
  assert.match(report, /Save: Bobby Dean - Zelzate\.fm · 14\/03\/2027 · fmsave 0\.14\.4/);
  assert.match(report, /Layout: dynamic layout \(27\.1 base\) · runtime patches applied/);
  assert.match(report, /Build: NEW\/UNTESTED/);
  assert.match(report, /- fallback: Tactics & set-piece takers \(2\)/);
  assert.match(report, /- clean: Squad & player attributes/);
  assert.match(report, /- unavailable: Selections/);
  assert.match(
    report,
    /Extracted: players 24 · staff 6 · results 8 · fixtures 5 · tactics 2 · stats 42/,
  );
  assert.match(report, /Reader notes: 1/);
  assert.match(report, /Note: New FM27 build detected/);
  assert.ok(report.split('\n').length <= 20, 'report should stay compact');
});

test('buildPatchDiagnosticReport degrades calmly without a runtime summary', () => {
  const report = buildPatchDiagnosticReport({
    meta: { build: '27.3.0+2507001', saveName: 'future.fm', fmsaveVersion: '0.14.4' },
  });

  assert.match(report, /FM27 PATCH DIAGNOSTIC · 27\.3\.0\+2507001/);
  assert.match(report, /Patch compatibility: unavailable for this save/);
  assert.doesNotMatch(report, /error/i);
});

test('fm_layout_patcher classifies tested vs untested 27.x builds without fmsave', () => {
  const pyScript = `
import importlib.util, json
spec = importlib.util.spec_from_file_location("fm_layout_patcher", "public/fm_layout_patcher.py")
patcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(patcher)

known = patcher.build_patch_compatibility_summary(
    "27.1.0+2505117", {"players": True, "fixtures": False}
)
known_272 = patcher.build_patch_compatibility_summary(
    "27.2.1+2536568", {"players": True, "fixtures": False}
)
new = patcher.build_patch_compatibility_summary(
    "27.2.2+9999999", {"players": True, "fixtures": False}
)
forced = patcher.build_patch_compatibility_summary(
    "27.2.2+9999999", {"players": True, "fixtures": False}, "27.0"
)
valid_272 = patcher.normalize_layout_base("27.2")
invalid = patcher.normalize_layout_base("27.3")
print(json.dumps({
    "known": known,
    "known_272": known_272,
    "new": new,
    "forced": forced,
    "valid_272": valid_272,
    "invalid": invalid,
    "registered": patcher.register_dynamic_fm27_build("27.2.2+9999999"),
}))
`;
  const rawOut = execFileSync('python3', ['-c', pyScript], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 15_000,
  });
  const parsed = JSON.parse(rawOut.trim()) as {
    known: PatchCompatibilitySummary;
    known_272: PatchCompatibilitySummary;
    new: PatchCompatibilitySummary;
    forced: PatchCompatibilitySummary;
    valid_272: string | null;
    invalid: string | null;
    registered: boolean;
  };

  assert.equal(parsed.known.detectedBuild, '27.1.0+2505117');
  assert.equal(parsed.known.isFm27, true);
  assert.equal(parsed.known.isUntestedBuild, false);
  assert.equal(parsed.known.layoutStatus, 'known');

  assert.equal(parsed.known_272.detectedBuild, '27.2.1+2536568');
  assert.equal(parsed.known_272.isFm27, true);
  assert.equal(parsed.known_272.isUntestedBuild, false);
  assert.equal(parsed.known_272.layoutStatus, 'known');
  assert.equal(parsed.known_272.layoutBase, '27.2');

  assert.equal(parsed.new.detectedBuild, '27.2.2+9999999');
  assert.equal(parsed.new.isUntestedBuild, true);
  assert.equal(parsed.new.layoutBase, '27.2');
  assert.ok(parsed.new.advisory);
  assert.equal(parsed.registered, false);

  const players = parsed.new.sections.find((section) => section.id === 'players');
  const fixtures = parsed.new.sections.find((section) => section.id === 'fixtures');
  assert.equal(players?.status, 'clean');
  assert.equal(fixtures?.status, 'unavailable');
  assert.match(parsed.new.summary, /27\.2\.2\+9999999/);

  assert.equal(parsed.forced.layoutBase, '27.0');
  assert.match(parsed.forced.summary, /dynamic layout \(27\.0 base\)/);
  assert.equal(parsed.valid_272, '27.2');
  assert.equal(parsed.invalid, null);
});

test('describeFm27HandoffVerdict turns raw section statuses into a plain verdict', () => {
  assert.match(
    describeFm27HandoffVerdict(
      makeCompat({
        isUntestedBuild: false,
        layoutStatus: 'known',
        sections: [
          { id: 'players', label: 'Squad', status: 'clean', fallbacks: 0 },
          { id: 'staff', label: 'Staff', status: 'patched', fallbacks: 0 },
        ],
        advisory: null,
      }),
    ).headline,
    /Decoded normally/,
  );

  assert.match(
    describeFm27HandoffVerdict(
      makeCompat({
        sections: [
          { id: 'tactics_set_piece', label: 'Tactics', status: 'fallback', fallbacks: 2 },
          { id: 'players', label: 'Squad', status: 'clean', fallbacks: 0 },
        ],
      }),
    ).headline,
    /Decoded with fallbacks/,
  );

  assert.match(
    describeFm27HandoffVerdict(
      makeCompat({
        sections: [
          { id: 'tactics_set_piece', label: 'Tactics', status: 'fallback', fallbacks: 1 },
          { id: 'selections', label: 'Selections', status: 'unavailable', fallbacks: 0 },
        ],
      }),
    ).headline,
    /Decoded with gaps/,
  );

  assert.equal(
    describeFm27HandoffVerdict(
      makeCompat({ sections: [], isUntestedBuild: true, layoutStatus: 'dynamic' }),
    ).needsAttention,
    false,
  );
  assert.equal(describeFm27HandoffVerdict(null).needsAttention, true);
});

test('buildFm27AgentHandoff produces a compact packet an agent can act on', () => {
  const handoff = buildFm27AgentHandoff({
    meta: {
      build: '27.2.0+2506012',
      game: 'FM27',
      saveName: 'Bobby Dean - Zelzate.fm',
      gameDateDmy: '14/03/2027',
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      fmsaveVersion: '0.14.4',
      importScope: 'managed_club_only',
      fastSync: false,
      patchCompatibility: makeCompat(),
    },
    extractionManifest: {
      totalPlayers: 24,
      staff: 6,
      playedMatches: 8,
      upcomingFixtures: 5,
      tactics: 2,
      playerMatchStats: 24,
      playerSeasonHistory: 18,
      warningsCount: 2,
    },
    warnings: ['tactics: fallback'],
    extractionWarnings: ['tactics: fallback', 'selections: ReaderError'],
  });

  assert.equal(handoff.schema, 'fm27-build-handoff/v1');
  assert.equal(handoff.build, '27.2.0+2506012');
  assert.equal(handoff.counts.fallback, 1);
  assert.equal(handoff.counts.unavailable, 1);
  assert.equal(handoff.needsAttention.length, 2);
  assert.equal(handoff.extraction.totalPlayers, 24);
  assert.deepEqual(handoff.readerNotes, ['tactics: fallback', 'selections: ReaderError']);
  assert.ok(handoff.nextProbes.some((probe) => /taker-marker/.test(probe)));
  assert.ok(handoff.nextProbes.some((probe) => /selection block/.test(probe)));

  const markdown = formatFm27AgentHandoff(handoff);
  assert.match(markdown, /# FM27 build handoff — 27\.2\.0\+2506012/);
  assert.match(markdown, /## Sections needing attention/);
  assert.match(markdown, /Tactics & set-piece takers: fallback/);
  assert.match(markdown, /Selections: unavailable/);
  assert.match(markdown, /totalPlayers: 24/);
  assert.match(markdown, /selections: ReaderError/);
  assert.match(markdown, /## Agent instruction/);
  assert.match(markdown, /Do not guess decoded values/);
  assert.ok(markdown.split('\n').length <= 60, 'handoff should stay compact');
});

test('buildFm27AgentHandoff degrades without crashing when diagnostics are missing', () => {
  const handoff = buildFm27AgentHandoff(null);
  assert.equal(handoff.build, 'unknown');
  assert.equal(handoff.layout, null);
  assert.equal(handoff.verdict.headline, 'No build diagnostics available');
  assert.match(formatFm27AgentHandoff(handoff), /No build diagnostics available/);
});

test('handoff includes build history and says when a build was seen before', () => {
  const memory = {
    seenCount: 3,
    firstSeenIso: '2027-01-02T10:00:00.000Z',
    lastSeenIso: '2027-02-03T11:00:00.000Z',
    layoutBase: '27.1',
    fallbackCount: 1,
    unavailableCount: 0,
  };

  const verdict = describeFm27HandoffVerdict(
    makeCompat({
      sections: [{ id: 'tactics_set_piece', label: 'Tactics', status: 'fallback', fallbacks: 2 }],
    }),
    memory,
  );
  assert.match(verdict.headline, /Seen before — still has fallbacks/);
  assert.match(verdict.detail, /2 previous imports/);

  const markdown = formatFm27AgentHandoff(
    buildFm27AgentHandoff(
      {
        meta: {
          build: '27.2.0+2506012',
          fmsaveVersion: '0.14.4',
          patchCompatibility: makeCompat(),
        },
      },
      memory,
    ),
  );
  assert.match(markdown, /## Build history/);
  assert.match(markdown, /Seen 3 times/);
  assert.match(markdown, /Last layout base: 27\.1/);
  assert.match(markdown, /This build was seen on 2 previous imports/);
});

test('handoff memory distinguishes first runs from repeat runs and keeps gaps visible', () => {
  const firstRun = {
    seenCount: 1,
    firstSeenIso: '2027-01-02T10:00:00.000Z',
    lastSeenIso: '2027-01-02T10:00:00.000Z',
    layoutBase: '27.1',
    fallbackCount: 0,
    unavailableCount: 0,
  };
  const repeatRun = { ...firstRun, seenCount: 2, lastSeenIso: '2027-02-03T11:00:00.000Z' };

  const cleanDynamic = makeCompat({
    sections: [{ id: 'players', label: 'Squad', status: 'clean', fallbacks: 0 }],
  });
  assert.match(
    describeFm27HandoffVerdict(cleanDynamic, firstRun).headline,
    /New FM27 build — decoded cleanly/,
  );
  assert.match(
    describeFm27HandoffVerdict(cleanDynamic, repeatRun).headline,
    /Seen before — decoded cleanly/,
  );
  assert.doesNotMatch(describeFm27HandoffVerdict(cleanDynamic, firstRun).detail, /previous import/);
  assert.match(
    describeFm27HandoffVerdict(
      makeCompat({
        sections: [{ id: 'selections', label: 'Selections', status: 'unavailable', fallbacks: 0 }],
      }),
      repeatRun,
    ).headline,
    /Seen before — still has gaps/,
  );

  const firstRunMarkdown = formatFm27AgentHandoff(
    buildFm27AgentHandoff(
      {
        meta: {
          build: '27.2.0+2506012',
          fmsaveVersion: '0.14.4',
          patchCompatibility: cleanDynamic,
        },
      },
      firstRun,
    ),
  );
  assert.match(firstRunMarkdown, /First run for this build/);
  assert.doesNotMatch(firstRunMarkdown, /previous import/);
});

test('describeFm27HandoffVerdict and buildPatchDiagnosticReport handle non-FM27 and verified builds', () => {
  const nonFm27 = describeFm27HandoffVerdict(makeCompat({ isFm27: false }));
  assert.equal(nonFm27.headline, 'Not an FM27 save');
  assert.equal(nonFm27.needsAttention, false);

  const verifiedReport = buildPatchDiagnosticReport({
    meta: {
      build: '27.2.1',
      patchCompatibility: makeCompat({
        detectedBuild: '27.2.1',
        layoutStatus: 'known',
        isUntestedBuild: false,
        dynamicBuildRegistered: false,
        runtimePatchesApplied: false,
        sections: [{ id: 'players', label: 'Squad', status: 'clean', fallbacks: 0 }],
      }),
    },
  });
  assert.match(verifiedReport, /Build: verified for this layout/);
  assert.match(verifiedReport, /runtime patches inactive/);
});
