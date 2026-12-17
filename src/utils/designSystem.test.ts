import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

const sources = () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(tsx?|css)$/.test(entry.name) && !entry.name.includes('.test.')) files.push(full);
    }
  };
  walk('src');
  return files.map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }));
};

const hits = (pattern: RegExp, classOnly = true) =>
  sources()
    .filter(
      ({ file, text }) =>
        !classOnly || (/className|classNames|clsx/.test(text) && !file.endsWith('.css')),
    )
    .flatMap(({ file, text }) => [...text.matchAll(pattern)].map((m) => `${file}: ${m[0]}`));

test('type sizes come from the scale, never from a pixel literal', () => {
  assert.deepEqual(hits(/text-\[\d+(?:\.\d+)?px\]/g, false), []);
  assert.deepEqual(hits(/text-\[\d+rem\]/g), []);
});

test('the three micro tokens are defined once, in the theme', () => {
  const css = read('src/index.css');
  assert.match(css, /@theme\s*\{/);
  assert.match(css, /--text-3xs:\s*0\.5625rem/);
  assert.match(css, /--text-2xs:\s*0\.625rem/);
  assert.match(css, /--text-micro:\s*0\.6875rem/);
  for (const token of ['3xs', '2xs', 'micro']) {
    assert.ok(css.includes(`--text-${token}--line-height`), `${token} needs a line height`);
  }
  // One definition each: a second @theme block would silently shadow the first.
  assert.equal((css.match(/--text-micro:/g) ?? []).length, 1);
});

test('radius follows five roles: md, lg, xl, 2xl, full', () => {
  assert.deepEqual(hits(/(?<![\w-])rounded(?![\w-])/g), []);
  assert.deepEqual(hits(/rounded-(?:sm|xs|3xl|4xl)(?![\w-])/g), []);
  assert.deepEqual(hits(/rounded-\[[^\]]+\]/g), []);
});

test('surfaces follow the five documented roles', () => {
  const allowed = new Set([
    'bg-slate-950/60',
    'bg-slate-950/75',
    'bg-slate-950/85',
    'bg-slate-900/70',
    'bg-slate-900/50',
    'bg-slate-900/95',
    'bg-slate-800/70',
  ]);
  const offenders = hits(/bg-slate-(?:950|900|800)\/\d+/g).filter((hit) => {
    const cls = hit.split(': ')[1];
    return !allowed.has(cls);
  });
  assert.deepEqual(offenders, []);
});

test('the scrim stays distinct from card surfaces', () => {
  // bg-slate-950/75 is the modal backdrop; cards must not borrow it.
  for (const { file, text } of sources()) {
    for (const match of text.matchAll(/bg-slate-950\/75/g)) {
      const window = text.slice(Math.max(0, match.index! - 160), match.index! + 160);
      assert.match(window, /inset-0/, `${file} uses the scrim colour without inset-0`);
    }
  }
});

test('font weights come from medium, semibold, bold', () => {
  assert.deepEqual(hits(/font-(?:thin|extralight|light|extrabold|black)(?![\w-])/g), []);
});

test('spacing uses the Tailwind scale, not pixel literals', () => {
  assert.deepEqual(
    hits(
      /(?<![\w-])(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|space-y|space-x)-\[\d+(?:\.\d+)?px\]/g,
    ),
    [],
  );
});

test('R235 AST typography ratchet: 0 non-pitch text-3xs, 0 sub-12px regressions against scripts/typography-baseline.json', async () => {
  const { runTypographyAudit, scanSourceTypography } =
    await import('../../scripts/lib/typography-audit.mjs');

  const audit = runTypographyAudit({ repoRoot: process.cwd() });
  assert.deepEqual(audit.violations, []);

  // Verify the AST scanner catches JSX elements with arrow functions in props (which regex missed)
  const arrowBtn = scanSourceTypography(
    'src/components/FakeButton.tsx',
    'export const Fake = () => <button onClick={() => doThing()} className="px-2 text-micro">Go</button>;',
  );
  assert.equal(arrowBtn.sub12Count, 1);

  // Verify non-pitch .ts utility files cannot emit text-3xs
  const tsHelper = scanSourceTypography(
    'src/utils/fakeHelper.ts',
    "export const cls = 'text-3xs';",
  );
  assert.equal(tsHelper.text3xsCount, 1);
  assert.equal(tsHelper.violations.length, 1);
  assert.match(tsHelper.violations[0], /forbidden non-pitch text-3xs/);

  // Verify migrated Tier-1 files have zero baseline allowance
  const baseline = JSON.parse(read('scripts/typography-baseline.json')) as {
    files: Record<string, number>;
  };
  for (const migrated of [
    'src/utils/mobileChartHelpers.ts',
    'src/components/recruitment/SquadAdviceView.tsx',
    'src/components/MatchLogCard.tsx',
    'src/components/MatchSplitsBreakdown.tsx',
    'src/components/squad/SquadFilterDrawer.tsx',
    'src/components/staff/StaffActionPlanPanel.tsx',
    'src/components/staff/StaffOrgChartView.tsx',
    'src/components/StaffDirectory.tsx',
    'src/components/shell/ClubBaselineStrip.tsx',
  ]) {
    assert.equal(
      baseline.files[migrated] ?? 0,
      0,
      `${migrated} is migrated to 12px semantic utilities and must keep a 0 baseline cap`,
    );
  }
});

test('R236 status palette gate: zero non-canonical hue classes outside R237-owned parallel files', () => {
  const R237_PARALLEL_HUE_ALLOWLIST = new Set([
    'src/components/MatchPrepCard.tsx',
    'src/components/squad/SquadProgressionView.tsx',
  ]);
  const nonCanonicalHueRe =
    /\b(?:bg|text|border|ring|from|to|via)-(?:purple|teal|indigo|cyan|orange|violet)-\d+/g;
  const offenders: string[] = [];

  for (const { file, text } of sources()) {
    const rel = file.replace(/\\/g, '/');
    if (!rel.startsWith('src/components/') || !rel.endsWith('.tsx')) continue;
    if (R237_PARALLEL_HUE_ALLOWLIST.has(rel)) continue;
    const matches = text.match(nonCanonicalHueRe);
    if (matches) {
      offenders.push(`${rel}: ${[...new Set(matches)].join(', ')}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'Use canonical semantic tones (emerald, sky, amber, rose, slate) or <StatusBadge> instead of purple/teal/indigo/cyan/orange/violet',
  );
});

test('R236/R364 surface & spacing ratchet: zero half-step paddings or non-scrim dark nested boxes in the 13 flattened hotspots and capped repo-wide', () => {
  const FLATTENED_HOTSPOTS = new Set([
    'src/components/recruitment/TransferDecisionsView.tsx',
    'src/components/recruitment/ContractHorizonView.tsx',
    'src/components/recruitment/ContractExpiryCentre.tsx',
    'src/components/recruitment/LoanStrategyView.tsx',
    'src/components/recruitment/ShortlistView.tsx',
    'src/components/player-detail/OverviewTab.tsx',
    'src/components/SaveSnapshotDiffPanel.tsx',
    'src/components/MatchLogCard.tsx',
    'src/components/ScoutTargetDetailModal.tsx',
    'src/components/ClubGovernanceBanner.tsx',
    'src/components/MatchLogArchive.tsx',
    'src/components/KnowledgeBasePanel.tsx',
    'src/components/charts/SquadScatterAndPlannerCharts.tsx',
  ]);
  const halfStepPaddingRe = /\b(?:sm:|md:|lg:|xl:)?(?:p|px|py)-(?:2\.5|3\.5)\b/g;
  // Excludes bg-slate-950/75 modal backdrop scrims (already enforced to inset-0 above).
  const darkBoxRe = /\bbg-slate-950\/(?:60|70|80|85|90)\b/g;

  const hotspotViolations: string[] = [];
  let totalHalfStepPaddings = 0;
  let totalDarkBoxes = 0;

  for (const { file, text } of sources()) {
    const rel = file.replace(/\\/g, '/');
    if (!rel.startsWith('src/components/') || !rel.endsWith('.tsx')) continue;
    const halfSteps = (text.match(halfStepPaddingRe) ?? []).length;
    const darkBoxes = (text.match(darkBoxRe) ?? []).length;
    totalHalfStepPaddings += halfSteps;
    totalDarkBoxes += darkBoxes;

    if (FLATTENED_HOTSPOTS.has(rel)) {
      if (halfSteps > 0) {
        hotspotViolations.push(`${rel}: ${halfSteps} legacy half-step padding token(s)`);
      }
      if (darkBoxes > 0) {
        hotspotViolations.push(`${rel}: ${darkBoxes} legacy bg-slate-950/* nested box token(s)`);
      }
    }
  }

  assert.deepEqual(
    hotspotViolations,
    [],
    'Flattened R236/R364 hotspot files must stay at 0 half-step paddings and 0 non-scrim bg-slate-950/* nested dark boxes',
  );
  assert.ok(
    totalHalfStepPaddings <= 433,
    `Repo-wide half-step padding count regressed (${totalHalfStepPaddings} > 433); use p-3 / p-4 / px-3 / py-2 instead`,
  );
  assert.ok(
    totalDarkBoxes <= 208,
    `Repo-wide non-scrim bg-slate-950/* dark box count regressed (${totalDarkBoxes} > 208); use surface-recessed / surface-strip / InlineMetricStrip instead`,
  );
});
