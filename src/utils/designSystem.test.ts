import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseSync } from 'oxc-parser';
import { walkAst } from '../../scripts/lib/ast-audit-helpers.mjs';
import {
  runAskAnalystCtaAudit,
  runCompetingPrimaryButtonAudit,
  runPrimaryButtonAudit,
  scanAskAnalystCtas,
  scanCompetingPrimaryButtons,
  scanPrimaryButtons,
} from '../../scripts/lib/primary-button-audit.mjs';
import { scanSourceTypography } from '../../scripts/lib/typography-audit.mjs';
import { CANONICAL_CHART_HEX_ALLOWLIST, isCanonicalChartHex } from '../design/chartTokens';
import { getRoleFitTone } from '../design/statusTokens';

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

test('R235/R366 AST typography ratchet: 0 non-pitch text-3xs, 0 non-pitch sub-12px buttons, 0 baseline regressions or stale slack', async () => {
  const os = await import('node:os');
  const { runTypographyAudit, scanSourceTypography } =
    await import('../../scripts/lib/typography-audit.mjs');

  const audit = runTypographyAudit({ repoRoot: process.cwd() });
  assert.deepEqual(audit.violations, []);

  // Verify the AST scanner rejects non-pitch <button> elements with sub-12px tokens
  // (including arrow functions in props, which regex missed)
  const arrowBtn = scanSourceTypography(
    'src/components/FakeButton.tsx',
    'export const Fake = () => <button onClick={() => doThing()} className="px-2 text-micro">Go</button>;',
  );
  assert.equal(arrowBtn.sub12Count, 1);
  assert.equal(arrowBtn.violations.length, 1);
  assert.match(arrowBtn.violations[0], /<button> uses sub-12px typography token/);

  const btn2xs = scanSourceTypography(
    'src/components/FakeButton2xs.tsx',
    'export const Fake = () => <button type="button" className="text-2xs">Go</button>;',
  );
  assert.equal(btn2xs.violations.length, 1);
  assert.match(btn2xs.violations[0], /<button> uses sub-12px typography token/);

  // Verify the AST scanner also rejects non-pitch <select>, <input>, and <a> with sub-12px tokens (R475)
  const selectMicro = scanSourceTypography(
    'src/components/FakeSelect.tsx',
    'export const Fake = () => <select className="text-micro"><option>A</option></select>;',
  );
  assert.equal(selectMicro.violations.length, 1);
  assert.match(selectMicro.violations[0], /<select> uses sub-12px typography token/);

  const input2xs = scanSourceTypography(
    'src/components/FakeInput.tsx',
    'export const Fake = () => <input type="text" className="text-2xs" />;',
  );
  assert.equal(input2xs.violations.length, 1);
  assert.match(input2xs.violations[0], /<input> uses sub-12px typography token/);

  const linkMicro = scanSourceTypography(
    'src/components/FakeLink.tsx',
    'export const Fake = () => <a href="#x" className="text-micro">Details</a>;',
  );
  assert.equal(linkMicro.violations.length, 1);
  assert.match(linkMicro.violations[0], /<a> uses sub-12px typography token/);

  // Verify pitch canvas files remain exempt for compact pitch-marker buttons
  const pitchBtn = scanSourceTypography(
    'src/components/InteractivePitchBuilder.tsx',
    'export const PitchBtn = () => <button type="button" className="text-2xs">ST</button>;',
  );
  assert.deepEqual(pitchBtn.violations, []);

  // Verify non-pitch .ts utility files cannot emit text-3xs
  const tsHelper = scanSourceTypography(
    'src/utils/fakeHelper.ts',
    "export const cls = 'text-3xs';",
  );
  assert.equal(tsHelper.text3xsCount, 1);
  assert.equal(tsHelper.violations.length, 1);
  assert.match(tsHelper.violations[0], /forbidden non-pitch text-3xs/);

  // R537 Check 1: local string-constant indirection (including default parameter fallback)
  const constIndirection = scanSourceTypography(
    'src/components/FakeFormField.tsx',
    `const DEFAULT_LABEL_CLASS = 'block text-micro font-medium';
     export const Fake = ({ labelClassName = DEFAULT_LABEL_CLASS }) => (
       <label className={labelClassName}>Name</label>
     );`,
  );
  assert.equal(constIndirection.sub12Count, 1);
  assert.ok(
    constIndirection.violations.some((v: string) =>
      /<label> uses sub-12px typography token/.test(v),
    ),
    `Expected local-constant indirection violation, got: ${JSON.stringify(constIndirection.violations)}`,
  );

  // R537 Check 2: container-level inheritance and table-body *ClassName props
  const containerInherit = scanSourceTypography(
    'src/components/FakeContainer.tsx',
    'export const Fake = () => <div className="text-micro"><button type="button">Run</button></div>;',
  );
  assert.ok(
    containerInherit.violations.some((v: string) =>
      /<div> container inherits sub-12px typography onto nested <button>/.test(v),
    ),
    `Expected container inheritance violation, got: ${JSON.stringify(containerInherit.violations)}`,
  );

  const toggleContainer = scanSourceTypography(
    'src/components/FakeToggleWrap.tsx',
    'export const Fake = () => <div className="text-2xs"><ToggleButton>On</ToggleButton></div>;',
  );
  assert.ok(
    toggleContainer.violations.some((v: string) =>
      /<div> container inherits sub-12px typography onto nested <ToggleButton>/.test(v),
    ),
    `Expected ToggleButton container inheritance violation, got: ${JSON.stringify(toggleContainer.violations)}`,
  );

  const tableProp = scanSourceTypography(
    'src/components/FakeTable.tsx',
    'export const Fake = () => <DataTable tbodyClassName="divide-y text-micro" />;',
  );
  assert.ok(
    tableProp.violations.some((v: string) =>
      /tbodyClassName on <DataTable> uses sub-12px typography token/.test(v),
    ),
    `Expected tbodyClassName violation, got: ${JSON.stringify(tableProp.violations)}`,
  );

  // R537 Check 3: custom desktop-shell / compact-shell / short-viewport variant prefixes
  const customVariants = scanSourceTypography(
    'src/components/FakeShellVariants.tsx',
    `export const Fake = () => (
      <div>
        <button className="desktop-shell:text-micro">A</button>
        <span className="compact-shell:text-2xs short-viewport:text-micro">B</span>
        <span className="desktop-shell:text-3xs">C</span>
      </div>
    );`,
  );
  assert.equal(customVariants.sub12Count, 4);
  assert.equal(customVariants.text3xsCount, 1);
  assert.ok(
    customVariants.violations.some((v: string) =>
      /<button> uses sub-12px typography token/.test(v),
    ),
    `Expected desktop-shell:text-micro button violation, got: ${JSON.stringify(customVariants.violations)}`,
  );
  assert.ok(
    customVariants.violations.some((v: string) => /forbidden non-pitch text-3xs/.test(v)),
    `Expected desktop-shell:text-3xs violation, got: ${JSON.stringify(customVariants.violations)}`,
  );

  // R704: SVG chart fontSize floor raised to 12px across all non-pitch chart files (including LeagueTrajectoryChart.tsx)
  const sub12ChartText = scanSourceTypography(
    'src/components/charts/MatchXgMomentumChart.tsx',
    'export const Chart = () => <svg><text fontSize={10}>W</text></svg>;',
  );
  assert.equal(sub12ChartText.violations.length, 1);
  assert.match(sub12ChartText.violations[0], /SVG fontSize=\{10\} is below 12px/);

  const sub12TrajectoryText = scanSourceTypography(
    'src/components/LeagueTrajectoryChart.tsx',
    'export const Chart = () => <svg><text fontSize="11">Pts</text></svg>;',
  );
  assert.equal(sub12TrajectoryText.violations.length, 1);
  assert.match(sub12TrajectoryText.violations[0], /SVG fontSize=\{11\} is below 12px/);

  const valid12ChartText = scanSourceTypography(
    'src/components/charts/MatchXgMomentumChart.tsx',
    'export const Chart = () => <svg><text fontSize={12}>W</text></svg>;',
  );
  assert.deepEqual(valid12ChartText.violations, []);

  const pitchSvgText = scanSourceTypography(
    'src/components/InteractivePitchBuilder.tsx',
    'export const Pitch = () => <svg><text fontSize={10}>ST</text></svg>;',
  );
  assert.deepEqual(pitchSvgText.violations, []);

  // R769: 12px SVG fontSize floor applies to all non-pitch src/components/**/*.tsx files
  const sub12ArbitraryComponent = scanSourceTypography(
    'src/components/BestXiPitchCard.tsx',
    'export const Card = () => <svg><text fontSize={10}>GK</text></svg>;',
  );
  assert.equal(sub12ArbitraryComponent.violations.length, 1);
  assert.match(sub12ArbitraryComponent.violations[0], /SVG fontSize=\{10\} is below 12px/);

  const sub12CustomNonChart = scanSourceTypography(
    'src/components/CustomBadgeWidget.tsx',
    'export const Widget = () => <svg><text fontSize="11">XI</text></svg>;',
  );
  assert.equal(sub12CustomNonChart.violations.length, 1);
  assert.match(sub12CustomNonChart.violations[0], /SVG fontSize=\{11\} is below 12px/);

  const pitchBenchSvgText = scanSourceTypography(
    'src/components/PitchBenchRail.tsx',
    'export const Bench = () => <svg><text fontSize={10}>SUB</text></svg>;',
  );
  assert.deepEqual(pitchBenchSvgText.violations, []);

  // R844: AST title-smaller-than-body inversion guard rejects text-xs bold/semibold titles above type-body
  const invertedDirectTitle = scanSourceTypography(
    'src/components/FakeInvertedCard.tsx',
    `export const Card = () => (
      <div className="space-y-1">
        <p className="text-xs font-semibold text-white">Empty state</p>
        <p className="type-body text-slate-400">Explanation copy.</p>
      </div>
    );`,
  );
  assert.equal(invertedDirectTitle.violations.length, 1);
  assert.match(
    invertedDirectTitle.violations[0],
    /<p> uses text-xs bold\/semibold title above type-body prose \(use heading-card instead\)/,
  );

  const invertedFlexHeaderTitle = scanSourceTypography(
    'src/components/FakeFlexCard.tsx',
    `export const Card = () => (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-white">Card subject</span>
          <StatusBadge tone="info">Tag</StatusBadge>
        </div>
        <p className="type-body text-slate-400">Body rationale.</p>
      </div>
    );`,
  );
  assert.equal(invertedFlexHeaderTitle.violations.length, 1);
  assert.match(
    invertedFlexHeaderTitle.violations[0],
    /<span> uses text-xs bold\/semibold title above type-body prose/,
  );

  const validHeadingCardAndEyebrows = scanSourceTypography(
    'src/components/FakeValidCard.tsx',
    `export const Card = () => (
      <div className="space-y-1">
        <div className="type-label text-xs font-bold uppercase text-amber-400">Kicker</div>
        <div className="type-meta font-mono text-emerald-300">7.64 avg</div>
        <div className="heading-card text-white">Bukayo Saka</div>
        <p className="type-body text-slate-400">Leads the squad on match rating.</p>
      </div>
    );`,
  );
  assert.deepEqual(validHeadingCardAndEyebrows.violations, []);

  // Desktop title-body inversion guard extensions: <summary>, <SectionHeading scale="eyebrow">, and nested-container text-xs headers
  const invertedSummaryTitle = scanSourceTypography(
    'src/components/FakeInvertedSummary.tsx',
    `export const Help = () => (
      <details>
        <summary className="flex min-h-[44px] items-center justify-between px-4 text-xs font-semibold text-slate-200">
          Where is my save file?
        </summary>
        <div className="px-4 pb-3 type-body text-slate-400">Guide copy.</div>
      </details>
    );`,
  );
  assert.equal(invertedSummaryTitle.violations.length, 1);
  assert.match(
    invertedSummaryTitle.violations[0],
    /<summary> uses text-xs bold\/semibold title above type-body prose/,
  );

  const validSummaryTitle = scanSourceTypography(
    'src/components/FakeValidSummary.tsx',
    `export const Help = () => (
      <details>
        <summary className="flex min-h-[44px] items-center justify-between px-4 text-sm font-semibold text-slate-200">
          Where is my save file?
        </summary>
        <div className="px-4 pb-3 type-body text-slate-400">Guide copy.</div>
      </details>
    );`,
  );
  assert.deepEqual(validSummaryTitle.violations, []);

  const invertedEyebrowHeading = scanSourceTypography(
    'src/components/FakeEyebrowCard.tsx',
    `export const RuleCard = () => (
      <div className="space-y-2">
        <SectionHeading level={4} scale="eyebrow" className="text-white">
          Rest Defense Rule
        </SectionHeading>
        <p className="type-body text-slate-300">Keep three behind the ball.</p>
      </div>
    );`,
  );
  assert.equal(invertedEyebrowHeading.violations.length, 1);
  assert.match(
    invertedEyebrowHeading.violations[0],
    /<SectionHeading scale="eyebrow"> is placed directly above type-body prose/,
  );

  const validCardLevel4Heading = scanSourceTypography(
    'src/components/FakeCardLevel4.tsx',
    `export const RuleCard = () => (
      <div className="space-y-2">
        <SectionHeading level={4} scale="card" className="text-white">
          Rest Defense Rule
        </SectionHeading>
        <p className="type-body text-slate-300">Keep three behind the ball.</p>
      </div>
    );`,
  );
  assert.deepEqual(validCardLevel4Heading.violations, []);

  const invertedNestedListHeader = scanSourceTypography(
    'src/components/FakeNestedListCard.tsx',
    `export const Panel = ({ items }: { items: Array<{ id: string; title: string; detail: string }> }) => (
      <div className="rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
          Top Strengths
        </div>
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.id}>
              <span className="heading-card text-white">{item.title}</span>
              <p className="type-body text-slate-400">{item.detail}</p>
            </div>
          ))}
        </div>
      </div>
    );`,
  );
  assert.equal(invertedNestedListHeader.violations.length, 1);
  assert.match(
    invertedNestedListHeader.violations[0],
    /uses text-xs bold\/semibold header above nested type-body\/heading-card items/,
  );

  const validEyebrowAboveLargerHeading = scanSourceTypography(
    'src/components/FakeEyebrowAboveKpi.tsx',
    `export const KpiCard = () => (
      <div className="space-y-2">
        <div className="type-label text-slate-400">Wage Room</div>
        <div className="space-y-1">
          <div className="type-kpi-value text-white">£45k/w</div>
          <p className="type-body text-slate-400">Projected headroom after June expiries.</p>
        </div>
      </div>
    );`,
  );
  assert.deepEqual(validEyebrowAboveLargerHeading.violations, []);

  // R876: AST flat KPI strip guard rejects type-label paired with text-xs KPI values while allowing stepped-up KPIs and type-meta helper lines
  const flatKpiTile = scanSourceTypography(
    'src/components/FakeFlatKpi.tsx',
    `export const Strip = () => (
      <div className="rounded-lg border surface-recessed p-2">
        <div className="type-label uppercase text-slate-400">Clubs Beaten</div>
        <div className="mt-1 font-mono text-xs font-bold text-emerald-300 tabular-nums">4 / 6</div>
      </div>
    );`,
  );
  assert.equal(flatKpiTile.violations.length, 1);
  assert.match(
    flatKpiTile.violations[0],
    /<div> pairs a text-xs KPI value with a type-label header/,
  );

  const validSteppedKpiTiles = scanSourceTypography(
    'src/components/FakeValidKpi.tsx',
    `export const Strip = () => (
      <div className="grid grid-cols-3 gap-2">
        <div>
          <div className="type-label text-slate-400">Clubs Beaten</div>
          <div className="type-kpi-value text-emerald-300">4 / 6</div>
        </div>
        <div>
          <div className="type-label text-slate-400">Wage vs Squad</div>
          <div className="font-mono text-sm sm:text-base font-bold text-amber-300">£45k/w</div>
        </div>
        <div>
          <div className="type-label text-slate-400">Helper Note</div>
          <div className="type-meta font-mono text-slate-400">Updated today</div>
        </div>
      </div>
    );`,
  );
  assert.deepEqual(validSteppedKpiTiles.violations, []);

  // R912: AST flat KPI audit catches inline <span> pairs, text-sm KPI values, text-xs breakdown tiles, and type-meta inherited text-xs tiles
  const flatInlineSpanStrip = scanSourceTypography(
    'src/components/FakeInlineWageStrip.tsx',
    `export const Strip = () => (
      <div className="rounded-xl border px-3 py-2 flex flex-wrap gap-4 text-xs font-mono tabular-nums">
        <div className="flex items-center gap-2 text-white">
          <span className="text-slate-400">Weekly Wage Bill:</span>
          <span className="font-bold">£69k/w</span>
        </div>
      </div>
    );`,
  );
  assert.equal(flatInlineSpanStrip.violations.length, 1);
  assert.match(flatInlineSpanStrip.violations[0], /inline <span> KPI label-value pair/);

  const flatTextSmKpiCard = scanSourceTypography(
    'src/components/FakeBargainCard.tsx',
    `export const Card = () => (
      <div className="space-y-1">
        <div className="type-label text-slate-400">Value Index</div>
        <div className="flex items-baseline justify-between font-mono tabular-nums">
          <span className="text-sm font-semibold text-white">£12k/pt</span>
          <span className="text-xs font-semibold text-emerald-400">-22% vs your division</span>
        </div>
      </div>
    );`,
  );
  assert.equal(flatTextSmKpiCard.violations.length, 1);
  assert.match(flatTextSmKpiCard.violations[0], /pairs a text-sm KPI value with a type-label/);

  const flatBreakdownTile = scanSourceTypography(
    'src/components/FakeBreakdownTile.tsx',
    `export const Tile = () => (
      <div className="rounded-lg border px-3 py-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-mono font-semibold text-white">MID</span>
          <span className="font-mono tabular-nums text-slate-400">12p</span>
        </div>
        <div className="font-mono text-xs tabular-nums text-emerald-400 font-semibold">£9k/pt</div>
      </div>
    );`,
  );
  assert.equal(flatBreakdownTile.violations.length, 1);
  assert.match(flatBreakdownTile.violations[0], /pairs a text-xs KPI value with a text-xs tile/);

  const flatTypeMetaTile = scanSourceTypography(
    'src/components/FakeStandingTile.tsx',
    `export const Standings = () => (
      <div className="flex flex-wrap gap-2 text-xs font-mono tabular-nums">
        <div className="px-3 py-1.5 rounded-lg border">
          <div className="type-meta text-slate-500">Opponent Standing</div>
          <div className="font-bold text-slate-100">#4 · 32 pts (+8 GD)</div>
        </div>
      </div>
    );`,
  );
  assert.equal(flatTypeMetaTile.violations.length, 1);
  assert.match(flatTypeMetaTile.violations[0], /inherited text-xs bold KPI value with a type-meta/);

  // Desktop flat-KPI AST extensions: span/p tags, nested flex/grid wrappers after type-label, and non-inherited type-meta pairs
  const flatSpanAndParagraphKpi = scanSourceTypography(
    'src/components/FakeSpanParagraphKpi.tsx',
    `export const Strip = () => (
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="type-label text-slate-400">Home Split</span>
          <span className="font-mono text-xs text-slate-200 tabular-nums">28 Pts</span>
        </div>
        <div>
          <p className="type-label text-slate-400">Away Split</p>
          <p className="font-mono text-xs text-slate-200 tabular-nums">19 Pts</p>
        </div>
      </div>
    );`,
  );
  assert.equal(flatSpanAndParagraphKpi.violations.length, 2);
  assert.match(
    flatSpanAndParagraphKpi.violations[0],
    /<span> pairs a text-xs KPI value with a type-label header/,
  );
  assert.match(
    flatSpanAndParagraphKpi.violations[1],
    /<p> pairs a text-xs KPI value with a type-label header/,
  );

  const flatNestedFlexWrapperKpi = scanSourceTypography(
    'src/components/FakeNestedFlexKpi.tsx',
    `export const Counterfactual = () => (
      <div className="rounded-xl p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="type-label uppercase text-slate-400">Counterfactual Outcome</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-mono text-xs text-slate-400 tabular-nums">Actual: 4th (42 pts)</div>
        </div>
      </div>
    );`,
  );
  assert.equal(flatNestedFlexWrapperKpi.violations.length, 1);
  assert.match(
    flatNestedFlexWrapperKpi.violations[0],
    /inside a nested flex\/grid wrapper pairs a text-xs KPI value with a type-label header/,
  );

  const flatNonInheritedTypeMetaKpi = scanSourceTypography(
    'src/components/FakeAuditStrip.tsx',
    `export const AuditStrip = () => (
      <div className="grid grid-cols-3 gap-2 p-3">
        <div className="space-y-0.5">
          <div className="type-meta text-slate-400">Fit Score</div>
          <div className="text-xs font-semibold text-emerald-400 tabular-nums">5 of 6 Matched</div>
        </div>
      </div>
    );`,
  );
  assert.equal(flatNonInheritedTypeMetaKpi.violations.length, 1);
  assert.match(
    flatNonInheritedTypeMetaKpi.violations[0],
    /pairs a text-xs bold tabular KPI value with a type-meta label/,
  );

  const allowedNonKpiRows = scanSourceTypography(
    'src/components/FakeAllowedRows.tsx',
    `export const Allowed = () => (
      <div>
        <table className="text-xs font-mono tabular-nums">
          <tbody>
            <tr>
              <td>
                <div className="flex items-center gap-1">
                  <span>Label:</span>
                  <span className="font-bold">10</span>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <form className="text-xs font-mono tabular-nums">
          <div>
            <div className="type-meta text-slate-400">Hint</div>
            <div className="font-semibold text-slate-200">Read-only</div>
          </div>
        </form>
        <div className="text-xs font-mono tabular-nums">
          <div className="flex items-center gap-1">
            <span className="text-slate-400">xG:</span>
            <span className="font-bold text-emerald-400">1.45</span>
            <span className="text-slate-400">–</span>
            <span className="font-bold text-amber-400">0.92</span>
          </div>
        </div>
        <button type="button" className="rounded-lg border p-2">
          <div className="type-label text-slate-400">Balance</div>
          <div className="text-sm font-bold font-mono tabular-nums text-white">£4.2M</div>
        </button>
        <button type="button" className="flex items-center gap-2 rounded-lg border p-2">
          <span className="type-label text-amber-300">3rd</span>
          <span className="text-xs font-bold text-amber-200">M. Rossi</span>
        </button>
        <button type="button" className="rounded-lg border p-2 sm:block">
          <div className="min-w-0 flex items-center gap-2 sm:block">
            <span className="type-label uppercase text-slate-400 sm:block">1st Choice</span>
            <span className="text-xs sm:text-sm font-semibold text-slate-100 sm:block">
              M. Rossi
            </span>
          </div>
        </button>
      </div>
    );`,
  );
  assert.deepEqual(allowedNonKpiRows.violations, []);

  // R936: AST header inversion blind-spot regression tests (<summary>, multi-level div.flex, type-label above type-body)
  const invertedSummaryHeaders = scanSourceTypography(
    'src/components/FakeSummaryHeaders.tsx',
    `export const Disclosures = () => (
      <div>
        <details>
          <summary className="px-4 py-2 text-xs font-bold text-emerald-300">
            How Ratings Work
          </summary>
          <div className="p-4">
            <div className="heading-card text-white">Overall Rating</div>
            <p className="type-body text-slate-300">Composite rating.</p>
          </div>
        </details>
        <details>
          <summary className="px-3 py-2 type-label font-bold uppercase text-slate-400 rounded-lg">
            Known builds
          </summary>
          <div className="divide-y">
            <p className="type-body text-slate-400">Supported 27.2 builds.</p>
          </div>
        </details>
        <details>
          <summary className="px-4 py-3 text-xs font-semibold text-slate-200">
            Longer-term contracts
          </summary>
          <div className="p-4">
            <span className="text-sm font-bold text-white">M. Rossi</span>
          </div>
        </details>
      </div>
    );`,
  );
  assert.equal(invertedSummaryHeaders.violations.length, 3);
  assert.match(
    invertedSummaryHeaders.violations[0],
    /<summary> uses text-xs bold\/semibold header above nested type-body\/heading-card items/,
  );
  assert.match(
    invertedSummaryHeaders.violations[1],
    /<summary> uses type-label header above nested type-body\/heading-card items/,
  );
  assert.match(
    invertedSummaryHeaders.violations[2],
    /<summary> uses text-xs bold\/semibold header above nested type-body\/heading-card items/,
  );

  const invertedMultiLevelFlexTitle = scanSourceTypography(
    'src/components/FakeNestedFlexTitle.tsx',
    `export const Card = () => (
      <div className="rounded-lg p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-slate-100 truncate">Striker</span>
          </div>
        </div>
        <p className="type-body text-slate-400">Two senior options cover the lone striker role.</p>
      </div>
    );`,
  );
  assert.equal(invertedMultiLevelFlexTitle.violations.length, 1);
  assert.match(
    invertedMultiLevelFlexTitle.violations[0],
    /<span> uses text-xs bold\/semibold title above type-body prose/,
  );

  const invertedTypeLabelAboveBody = scanSourceTypography(
    'src/components/FakeTypeLabelBody.tsx',
    `export const Alignment = () => (
      <div className="border-t pt-3 space-y-1">
        <div className="type-label text-sky-400">Active Tactic Alignment</div>
        <p className="type-body text-slate-200">Fits 4-2-3-1 Gegenpress pressing forward role.</p>
      </div>
    );`,
  );
  assert.equal(invertedTypeLabelAboveBody.violations.length, 1);
  assert.match(
    invertedTypeLabelAboveBody.violations[0],
    /<div> uses type-label header directly above type-body prose/,
  );

  // R936: AST flat summary tile regression tests (non-monospace 12px summary tiles and button-wrapped tier tiles)
  const flatNonMonoSummaryTiles = scanSourceTypography(
    'src/components/FakeNonMonoSummaryTiles.tsx',
    `export const SummaryTiles = () => (
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-lg border p-2">
          <div className="type-meta text-slate-400">Parent Club Status</div>
          <div className="mt-0.5 text-xs font-bold text-white">Squad Player</div>
        </div>
        <div className="rounded-lg border px-3 py-2">
          <div className="flex items-center justify-between type-label font-mono text-emerald-400">
            <span>In Possession</span>
          </div>
          <div className="mt-0.5 text-xs font-semibold text-white">Pressing Forward</div>
        </div>
        <button type="button" className="rounded-md border px-3 py-2 sm:block">
          <div className="min-w-0 flex items-center gap-2 sm:block">
            <span className="type-label uppercase text-slate-400 sm:block">1st Choice</span>
            <span className="sm:mt-0.5 text-xs font-semibold text-slate-100 sm:block">
              M. Rossi
            </span>
          </div>
        </button>
      </div>
    );`,
  );
  assert.equal(flatNonMonoSummaryTiles.violations.length, 3);
  assert.match(
    flatNonMonoSummaryTiles.violations[0],
    /<div> pairs a text-xs bold tabular KPI value with a type-meta label/,
  );
  assert.match(
    flatNonMonoSummaryTiles.violations[1],
    /<div> pairs a text-xs KPI value with a type-label header/,
  );
  assert.match(
    flatNonMonoSummaryTiles.violations[2],
    /<span> pairs a text-xs KPI value with a type-label header/,
  );

  // R977: AST heading-inversion blind spots (inherited text-xs ancestor, default level={4} SectionHeading, conditional type-body sibling, type-label above nested items)
  const r977HeadingInversions = scanSourceTypography(
    'src/components/FakeR977Headings.tsx',
    `export const Cards = ({ showDetail, items }: { showDetail: boolean; items: string[] }) => (
      <div className="space-y-4">
        <div className="rounded-xl p-3 text-xs space-y-1">
          <div className="font-bold text-white">Inherited Card Title</div>
          <p className="type-body text-slate-400">Body prose larger than inherited title.</p>
        </div>
        <div className="space-y-1">
          <SectionHeading level={4} className="text-slate-200">
            Implicit Eyebrow Heading
          </SectionHeading>
          <p className="type-body text-slate-400">Prose directly below default level 4.</p>
        </div>
        <div className="space-y-1">
          <div className="type-label text-slate-400">Conditional Section</div>
          {showDetail && <p className="type-body text-slate-300">Conditional explanation copy.</p>}
        </div>
        <div className="space-y-2">
          <div className="type-label text-slate-400">Nested Group</div>
          <div className="space-y-1">
            {items.map((item) => (
              <div key={item}>
                <span className="heading-card text-white">{item}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );`,
  );
  assert.equal(r977HeadingInversions.violations.length, 4);
  assert.match(
    r977HeadingInversions.violations[0],
    /uses text-xs bold\/semibold title above type-body prose/,
  );
  assert.match(
    r977HeadingInversions.violations[1],
    /<SectionHeading scale="eyebrow"> is placed directly above type-body prose/,
  );
  assert.match(
    r977HeadingInversions.violations[2],
    /uses type-label header directly above type-body prose/,
  );
  assert.match(
    r977HeadingInversions.violations[3],
    /uses type-label header above nested type-body\/heading-card items/,
  );

  const r977ValidHeadings = scanSourceTypography(
    'src/components/FakeR977ValidHeadings.tsx',
    `export const Cards = ({ showDetail, items }: { showDetail: boolean; items: string[] }) => (
      <div className="space-y-4">
        <div className="rounded-xl p-3 text-xs space-y-1">
          <div className="heading-card text-white">Promoted Card Title</div>
          <p className="type-body text-slate-400">Body prose below heading-card.</p>
        </div>
        <div className="space-y-1">
          <SectionHeading level={4} scale="card" className="text-slate-200">
            Explicit Card Heading
          </SectionHeading>
          <p className="type-body text-slate-400">Prose directly below card scale.</p>
        </div>
        <div className="space-y-1">
          <div className="heading-card text-slate-200">Conditional Section</div>
          {showDetail && <p className="type-body text-slate-300">Conditional explanation copy.</p>}
        </div>
        <div className="space-y-1">
          <div className="type-label text-slate-400">Eyebrow</div>
          <div className="heading-card text-white">Card Title</div>
        </div>
        <div className="space-y-2">
          <div className="heading-card text-slate-200">Nested Group</div>
          <div className="space-y-1">
            {items.map((item) => (
              <div key={item}>
                <span className="heading-card text-white">{item}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );`,
  );
  assert.deepEqual(r977ValidHeadings.violations, []);

  // R977: AST flat-KPI blind spots (inherited font-mono container, non-mono desktop summary, type-meta + text-sm tabular, type-meta tabular score)
  const r977FlatKpis = scanSourceTypography(
    'src/components/FakeR977FlatKpis.tsx',
    `export const Kpis = () => (
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
          <div className="rounded-lg border p-2">
            <div className="type-meta font-sans text-slate-400">G/90</div>
            <div className="mt-0.5 text-sm font-bold text-white">0.62</div>
          </div>
        </div>
        <div className="rounded-lg border p-2">
          <div className="type-label text-slate-400">Parent Club Status</div>
          <div className="mt-0.5 text-sm font-semibold text-white">Squad Player</div>
        </div>
        <div className="rounded-lg border p-2">
          <div className="type-meta text-slate-400">Expected Goals</div>
          <div className="mt-0.5 text-sm font-bold tabular-nums text-white">14.2</div>
        </div>
        <div className="rounded-lg border p-2 text-center">
          <div className="type-meta font-bold text-slate-200">ST</div>
          <div className="type-meta font-mono tabular-nums text-emerald-300">19/20</div>
        </div>
      </div>
    );`,
  );
  assert.equal(r977FlatKpis.violations.length, 4);
  assert.match(
    r977FlatKpis.violations[0],
    /pairs a text-sm bold tabular KPI value with a type-meta label/,
  );
  assert.match(r977FlatKpis.violations[1], /pairs a text-sm KPI value with a type-label header/);
  assert.match(
    r977FlatKpis.violations[2],
    /pairs a text-sm bold tabular KPI value with a type-meta label/,
  );
  assert.match(
    r977FlatKpis.violations[3],
    /pairs a type-meta tabular KPI value with a type-meta label/,
  );

  const r977ValidSteppedKpis = scanSourceTypography(
    'src/components/FakeR977ValidKpis.tsx',
    `export const Kpis = () => (
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
          <div className="rounded-lg border p-2">
            <div className="type-meta font-sans text-slate-400">G/90</div>
            <div className="mt-0.5 text-sm sm:text-base font-bold text-white">0.62</div>
          </div>
        </div>
        <div className="rounded-lg border p-2">
          <div className="type-label text-slate-400">Parent Club Status</div>
          <div className="mt-0.5 text-sm sm:text-base font-bold text-white">Squad Player</div>
        </div>
        <div className="rounded-lg border p-2 text-center">
          <div className="type-label font-bold text-slate-200">ST</div>
          <div className="font-mono tabular-nums text-sm sm:text-base font-bold text-emerald-300">19/20</div>
        </div>
      </div>
    );`,
  );
  assert.deepEqual(r977ValidSteppedKpis.violations, []);

  // R876: AST ResponsiveChartFrame guard rejects zero-arg callbacks, unused dimension params, and fixed-viewBox SVGs using w-full h-auto
  const zeroArgChartFrame = scanSourceTypography(
    'src/components/FakeZeroArgChart.tsx',
    `export const Chart = () => (
      <ResponsiveChartFrame fallbackWidth={560} height={240}>
        {() => (
          <svg viewBox="0 0 560 240" className="w-full h-auto">
            <text fontSize={12}>Pts</text>
          </svg>
        )}
      </ResponsiveChartFrame>
    );`,
  );
  assert.ok(
    zeroArgChartFrame.violations.some((v: string) =>
      /<ResponsiveChartFrame> render callback takes zero parameters/.test(v),
    ),
    `Expected zero-arg ResponsiveChartFrame violation, got: ${JSON.stringify(zeroArgChartFrame.violations)}`,
  );
  assert.ok(
    zeroArgChartFrame.violations.some((v: string) =>
      /<svg> pairs fixed viewBox with w-full h-auto/.test(v),
    ),
    `Expected fixed-viewBox w-full h-auto violation, got: ${JSON.stringify(zeroArgChartFrame.violations)}`,
  );

  const unusedParamChartFrame = scanSourceTypography(
    'src/components/FakeUnusedParamChart.tsx',
    `export const Chart = () => (
      <ResponsiveChartFrame fallbackWidth={560} height={240}>
        {({ width, height }) => (
          <svg viewBox="0 0 560 240" className="block">
            <text fontSize={12}>Pts</text>
          </svg>
        )}
      </ResponsiveChartFrame>
    );`,
  );
  assert.equal(unusedParamChartFrame.violations.length, 1);
  assert.match(
    unusedParamChartFrame.violations[0],
    /<ResponsiveChartFrame> render callback ignores measured dimensions parameter/,
  );

  const validMeasuredChartFrame = scanSourceTypography(
    'src/components/FakeMeasuredChart.tsx',
    `export const Chart = () => (
      <ResponsiveChartFrame fallbackWidth={560} height={240}>
        {({ width, height }) => (
          <svg width={width} height={height} viewBox={\`0 0 \${width} \${height}\`} className="block w-full">
            <text fontSize={12}>Pts</text>
          </svg>
        )}
      </ResponsiveChartFrame>
    );`,
  );
  assert.deepEqual(validMeasuredChartFrame.violations, []);

  // Verify baseline-freshness check fails when a baseline cap exceeds actual count or references a missing file
  const baseline = JSON.parse(read('scripts/typography-baseline.json')) as {
    files: Record<string, number>;
  };
  const tmpBaselinePath = path.join(os.tmpdir(), `fm27-typography-stale-${process.pid}.json`);
  try {
    fs.writeFileSync(
      tmpBaselinePath,
      JSON.stringify({
        files: {
          ...baseline.files,
          'src/components/KnowledgeBasePanel.tsx': 3,
          'src/components/DeletedGhostComponent.tsx': 2,
        },
      }),
      'utf8',
    );
    const staleAudit = runTypographyAudit({
      repoRoot: process.cwd(),
      baselinePath: tmpBaselinePath,
    });
    assert.ok(
      staleAudit.violations.some((v: string) =>
        /KnowledgeBasePanel\.tsx: baseline cap 3 exceeds actual sub-12px token count 0/.test(v),
      ),
      'Expected stale slack violation for KnowledgeBasePanel.tsx',
    );
    assert.ok(
      staleAudit.violations.some((v: string) =>
        /DeletedGhostComponent\.tsx: stale baseline entry for missing source file/.test(v),
      ),
      'Expected missing-file stale entry violation for DeletedGhostComponent.tsx',
    );
  } finally {
    fs.rmSync(tmpBaselinePath, { force: true });
  }

  // Verify migrated Tier-1 and R366 cluster files have zero baseline allowance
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
    // R366 Cluster 1: Hub, Governance, and Save Proof
    'src/components/analyst/AnalystChatFeed.tsx',
    'src/components/analyst/AnalystComposer.tsx',
    'src/components/analyst/AnalystLevelPicker.tsx',
    'src/components/analyst/HubFinancesPanel.tsx',
    'src/components/AutoSyncWorkspace.tsx',
    'src/components/ClubGovernanceBanner.tsx',
    'src/components/DataQualityPanel.tsx',
    'src/components/FinanceScenarioPanel.tsx',
    'src/components/Fm27BinaryCalibrationLab.tsx',
    'src/components/FmUploadProgressCard.tsx',
    'src/components/LiveFmSaveProofCard.tsx',
    'src/components/SaveCompatibilityPanel.tsx',
    'src/components/SeasonRecapAwardsCard.tsx',
    // R366 Cluster 2: Recruitment and Transfers
    'src/components/recruitment/AgentQuoteEditorModal.tsx',
    'src/components/recruitment/ContractExpiryCentre.tsx',
    'src/components/recruitment/ContractHorizonView.tsx',
    'src/components/recruitment/LoanStrategyView.tsx',
    'src/components/recruitment/LoanWatchSection.tsx',
    'src/components/recruitment/PositionalDepthView.tsx',
    'src/components/recruitment/SelectionCompareDock.tsx',
    'src/components/recruitment/ShortlistView.tsx',
    'src/components/ScoutTargetDetailModal.tsx',
    'src/components/TransferPlanSandbox.tsx',
    // R366 Cluster 3: Squad and Progression
    'src/components/squad/squadBadges.tsx',
    'src/components/squad/SquadCardsList.tsx',
    'src/components/squad/SquadColumnsPicker.tsx',
    'src/components/squad/SquadCompareView.tsx',
    'src/components/squad/SquadDepthVerdictCard.tsx',
    'src/components/ui/ListWindowFooter.tsx',
    'src/components/squad/SquadListToolbar.tsx',
    'src/components/squad/SquadProgressionView.tsx',
    'src/components/squad/SquadTrainingView.tsx',
    'src/components/MentoringOptimizerCard.tsx',
    'src/components/HeadToHeadPanel.tsx',
    // R366 Cluster 4: Charts and Visualizations
    'src/components/charts/AgeMinutesCurveChart.tsx',
    'src/components/charts/FinishingDumbbellChart.tsx',
    'src/components/charts/MatchXgMomentumChart.tsx',
    'src/components/charts/MultiPlayerComparisonChart.tsx',
    'src/components/charts/OutputPercentilePizzaChart.tsx',
    'src/components/charts/PitchZoneHeatmap.tsx',
    'src/components/charts/PlayerRadarAndPizzaCharts.tsx',
    'src/components/charts/PressingLeadersCard.tsx',
    'src/components/charts/SquadScatterAndPlannerCharts.tsx',
    'src/components/charts/WageValueAndPulseCharts.tsx',
    // R366 Knowledge Base & migrated button controls
    'src/components/KnowledgeBasePanel.tsx',
    'src/components/FeedbackToast.tsx',
    'src/components/shell/BackgroundSyncPill.tsx',
    // R475 Top 8 desktop overlays
    'src/components/CommandPaletteModal.tsx',
    'src/components/playbook/PersonalPlaybookManager.tsx',
    'src/components/ShareReportModal.tsx',
    'src/components/player-detail/AttributesTab.tsx',
    'src/components/player-detail/ContractTab.tsx',
    'src/components/player-detail/EngineTab.tsx',
    'src/components/player-detail/RolesTab.tsx',
    'src/components/PitchInspectStrip.tsx',
    // R537 Remaining 11 non-pitch desktop files + QuickCompareSheet
    'src/components/MatchdayCompanionView.tsx',
    'src/components/TacticalWarRoom.tsx',
    'src/components/MatchLogArchive.tsx',
    'src/components/pitch/PitchPositionCoverSheet.tsx',
    'src/components/calibration/CalibrationGovernanceTab.tsx',
    'src/components/meta/MetaRatingBadge.tsx',
    'src/components/DetailEntitySwitcherBar.tsx',
    'src/components/PlayVsInstructionsCard.tsx',
    'src/components/MatchPrepCard.tsx',
    'src/components/form/FormField.tsx',
    'src/components/InlineAiErrorBanner.tsx',
    'src/components/mobile/QuickCompareSheet.tsx',
    // R987 Remaining 12 non-pitch mobile navigation tokens (leaves only 11 pitch-overlay tokens)
    'src/components/MobileMoreSheet.tsx',
    'src/components/mobile/MobileSummaryBar.tsx',
  ]) {
    assert.equal(
      baseline.files[migrated] ?? 0,
      0,
      `${migrated} is migrated to 12px semantic utilities and must keep a 0 baseline cap`,
    );
  }
  assert.equal(
    audit.totalSub12,
    11,
    'Only the 11 intentional pitch/tactical overlay sub-12px tokens should remain',
  );
});

test('R236/R365/R704 status palette gate: zero non-canonical hue classes or SVG/chart hex literals in components or utils', () => {
  const nonCanonicalHueRe =
    /\b(?:bg|text|border|ring|from|to|via)-(?:purple|teal|indigo|cyan|orange|violet|red|blue|lime)-\d+/g;
  const offenders: string[] = [];

  // R704: validate SVG fill/stroke, inline style hex literals, and chart palette arrays
  // against CANONICAL_CHART_HEX_ALLOWLIST from src/design/chartTokens.ts.
  const hexLiteralRe = /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
  const scanNonCanonicalHex = (relPath: string, source: string): string[] => {
    const bad: string[] = [];
    const lines = source.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        continue;
      }
      // Ignore anchor hrefs like href="#abc"
      const withoutHrefs = line.replace(/\bhref=(?:"[^"]*"|'[^']*')/g, '');
      for (const match of withoutHrefs.matchAll(hexLiteralRe)) {
        const hex = match[0];
        if (!isCanonicalChartHex(hex)) {
          bad.push(`${relPath}:${i + 1}: ${hex}`);
        }
      }
    }
    return bad;
  };

  const hexOffenders: string[] = [];

  for (const { file, text } of sources()) {
    const rel = file.replace(/\\/g, '/');
    const isComponent = rel.startsWith('src/components/') && rel.endsWith('.tsx');
    const isUtil = rel.startsWith('src/utils/') && rel.endsWith('.ts');
    if (!isComponent && !isUtil) continue;
    const matches = text.match(nonCanonicalHueRe);
    if (matches) {
      offenders.push(`${rel}: ${[...new Set(matches)].join(', ')}`);
    }
    if (isComponent) {
      hexOffenders.push(...scanNonCanonicalHex(rel, text));
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'Use canonical semantic tones (emerald, sky, amber, rose, slate) or <StatusBadge> instead of purple/teal/indigo/cyan/orange/violet/red/blue/lime',
  );
  assert.deepEqual(
    hexOffenders,
    [],
    'Use canonical chart hex tokens from src/design/chartTokens.ts instead of non-canonical hex literals',
  );

  // Synthetic positive/negative checks for R704 SVG/chart hex palette gate
  assert.ok(
    CANONICAL_CHART_HEX_ALLOWLIST.has('#082f49'),
    'Canonical sky-950 must stay allowlisted',
  );
  assert.equal(isCanonicalChartHex('#082f49'), true);
  assert.equal(isCanonicalChartHex('#38bdf8'), true);
  assert.equal(isCanonicalChartHex('#a855f7'), false);
  assert.equal(isCanonicalChartHex('#3b82f6'), false);
  assert.equal(
    scanNonCanonicalHex(
      'src/components/charts/FakeChart.tsx',
      '<polygon fill="#a855f7" /><span style={{ backgroundColor: "#a855f7" }} />',
    ).length,
    2,
  );
  assert.equal(
    scanNonCanonicalHex(
      'src/components/FakeTrajectory.tsx',
      "const RIVAL_PALETTE = ['#3b82f6', '#38bdf8'];",
    ).length,
    1,
  );
  assert.deepEqual(
    scanNonCanonicalHex(
      'src/components/charts/FakeRadar.tsx',
      '<polygon fill="#082f49" stroke="#38bdf8" />',
    ),
    [],
  );
});

test('R236–R978 surface, spacing & status-pill ratchet: zero legacy surface, spacing, or inline status-pill violations across all auto-discovered desktop/shared components and zero-slack capped repo-wide', () => {
  // R978: Automatically discover every non-test desktop/shared component under src/components/**
  // instead of maintaining manual hotspot lists. Only mobile-only shells stay under the repo-wide cap.
  const MOBILE_ONLY_PREFIX = 'src/components/mobile/';
  const MOBILE_ONLY_FILES = new Set([
    'src/components/shell/MobileClubHome.tsx',
    'src/components/MobileMoreSheet.tsx',
    'src/components/MobileSheetFrame.tsx',
  ]);
  const isDesktopOrSharedHotspot = (rel: string): boolean =>
    rel.startsWith('src/components/') &&
    rel.endsWith('.tsx') &&
    !rel.startsWith(MOBILE_ONLY_PREFIX) &&
    !MOBILE_ONLY_FILES.has(rel);
  const halfStepPaddingRe = /\b(?:sm:|md:|lg:|xl:)?(?:p|px|py)-(?:2\.5|3\.5)\b/g;
  // R978: ban invalid Tailwind padding typo py-0.2 across all components.
  const invalidPy02Re = /\bpy-0\.2\b/g;
  // R646 expanded spacing guards: directional half-step paddings and half-step gap/space utilities.
  const directionalHalfStepPaddingRe =
    /\b(?:sm:|md:|lg:|xl:|desktop-shell:)?(?:pt|pb|pl|pr)-(?:2\.5|3\.5)\b/g;
  const halfStepGapSpaceRe =
    /\b(?:sm:|md:|lg:|xl:|desktop-shell:)?(?:gap|gap-x|gap-y|space-x|space-y)-(?:2\.5|3\.5)\b/g;
  // Matches opaque dark:bg-slate-950 boxes and translucent bg-slate-950/(60|70|80|85|90)
  // while excluding bg-slate-950/75 modal backdrop scrims (enforced to inset-0 above).
  const darkBoxRe = /\b(?:dark:bg-slate-950(?![/\w-])|bg-slate-950\/(?:60|70|80|85|90))\b/g;
  // R646 expanded dark-surface guard: bare bg-slate-950 containers (excluding dark: prefix and /opacity scrims).
  const bareSlate950Re = /(?<![:\w-])bg-slate-950(?![/\w-])/g;
  const CANONICAL_STATUS_HELPERS = new Set([
    'STATUS_TONE_CLASSES',
    'getStatusBadgeClass',
    'getStatusInteractiveBadgeClass',
  ]);
  const semanticBgRe = /\bbg-(?:emerald|sky|amber|rose)-/;

  type AstNode = Record<string, unknown>;

  const collectLocalBindings = (program: AstNode): Map<string, AstNode[]> => {
    const bindings = new Map<string, AstNode[]>();
    const addBinding = (name: string, expr: AstNode) => {
      if (!name || CANONICAL_STATUS_HELPERS.has(name)) return;
      const list = bindings.get(name);
      if (list) list.push(expr);
      else bindings.set(name, [expr]);
    };

    walkAst(program, (node: AstNode) => {
      if (
        node.type === 'VariableDeclarator' &&
        (node.id as AstNode | undefined)?.type === 'Identifier' &&
        node.init
      ) {
        addBinding((node.id as { name: string }).name, node.init as AstNode);
      } else if (
        node.type === 'FunctionDeclaration' &&
        (node.id as AstNode | undefined)?.type === 'Identifier' &&
        node.body
      ) {
        addBinding((node.id as { name: string }).name, node.body as AstNode);
      } else if (
        node.type === 'AssignmentPattern' &&
        (node.left as AstNode | undefined)?.type === 'Identifier' &&
        node.right
      ) {
        addBinding((node.left as { name: string }).name, node.right as AstNode);
      }
    });
    return bindings;
  };

  const inspectClassAst = (
    node: unknown,
    bindings: Map<string, AstNode[]>,
    visited: Set<string>,
    out: { segments: string[]; usesCanonicalHelper: boolean; usesBadgeClassProp: boolean },
  ): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) inspectClassAst(item, bindings, visited, out);
      return;
    }
    const n = node as AstNode;
    if (n.type === 'Literal' && typeof n.value === 'string') {
      out.segments.push(n.value);
      return;
    }
    if (n.type === 'TemplateElement') {
      const val = n.value as { cooked?: string; raw?: string } | undefined;
      out.segments.push(val?.cooked ?? val?.raw ?? '');
      return;
    }
    if (n.type === 'Identifier' && typeof n.name === 'string') {
      if (CANONICAL_STATUS_HELPERS.has(n.name)) {
        out.usesCanonicalHelper = true;
        return;
      }
      if (bindings.has(n.name) && !visited.has(n.name)) {
        visited.add(n.name);
        for (const expr of bindings.get(n.name)!) {
          inspectClassAst(expr, bindings, visited, out);
        }
      }
      return;
    }
    if (n.type === 'MemberExpression') {
      if (
        !n.computed &&
        (n.property as { type?: string; name?: string } | undefined)?.type === 'Identifier' &&
        (n.property as { name?: string }).name === 'badgeClass'
      ) {
        out.usesBadgeClassProp = true;
      }
      inspectClassAst(n.object, bindings, visited, out);
      if (n.computed) {
        inspectClassAst(n.property, bindings, visited, out);
      }
      return;
    }
    if (n.type === 'Property' || n.type === 'ObjectProperty') {
      if (n.computed) {
        inspectClassAst(n.key, bindings, visited, out);
      }
      inspectClassAst(n.value, bindings, visited, out);
      return;
    }
    for (const key of Object.keys(n)) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
      const value = n[key];
      if (value && typeof value === 'object') {
        inspectClassAst(value, bindings, visited, out);
      }
    }
  };

  const fixedSizePillRe = /\bw-[567]\b[\s\S]*\bh-[567]\b|\bh-[567]\b[\s\S]*\bw-[567]\b/;

  const countInlineStatusPills = (text: string, filename = 'component.tsx'): number => {
    const parsed = parseSync(filename, text, { lang: 'tsx', sourceType: 'module' });
    const program = parsed.program as unknown as AstNode;
    const bindings = collectLocalBindings(program);
    let count = 0;

    walkAst(program, (node: AstNode) => {
      if (node.type !== 'JSXOpeningElement') return;
      const tagNameNode = node.name as { type?: string; name?: string } | undefined;
      if (tagNameNode?.type !== 'JSXIdentifier') return;
      const tagName = tagNameNode.name;
      if (tagName !== 'span' && tagName !== 'div') return;

      const attrs = node.attributes as AstNode[] | undefined;
      if (!Array.isArray(attrs)) return;
      const classAttr = attrs.find(
        (attr) =>
          attr.type === 'JSXAttribute' &&
          (attr.name as { type?: string; name?: string } | undefined)?.type === 'JSXIdentifier' &&
          (attr.name as { name?: string }).name === 'className',
      );
      if (!classAttr?.value) return;

      const isAriaHidden = attrs.some((attr) => {
        if (
          attr.type !== 'JSXAttribute' ||
          (attr.name as { name?: string } | undefined)?.name !== 'aria-hidden'
        ) {
          return false;
        }
        const val = attr.value as AstNode | undefined;
        if (!val) return true;
        if (val.type === 'Literal') return val.value === 'true' || val.value === true;
        if (val.type === 'JSXExpressionContainer') {
          const expr = val.expression as AstNode | undefined;
          return expr?.type === 'Literal' && (expr.value === true || expr.value === 'true');
        }
        return false;
      });

      const result = {
        segments: [] as string[],
        usesCanonicalHelper: false,
        usesBadgeClassProp: false,
      };
      inspectClassAst(classAttr.value, bindings, new Set<string>(), result);
      if (result.usesCanonicalHelper) return;

      const combined = result.segments.join(' ');
      if (tagName === 'div' && !/\binline-(?:flex|block)\b/.test(combined)) return;
      const hasCompactPillSizing =
        /\bpy-(?:0\.5|1)\b/.test(combined) ||
        (/\bpx-(?:\d+(?:\.\d+)?|px)\b/.test(combined) &&
          !/\bpy-(?:1\.5|[2-9]|\d{2,})\b/.test(combined));
      const hasFixedSizePillSizing =
        !isAriaHidden &&
        fixedSizePillRe.test(combined) &&
        (/\binline-(?:flex|block)\b/.test(combined) ||
          /\bborder\b/.test(combined) ||
          /\brounded-(?:md|lg)\b/.test(combined));
      const hasRounded = /\brounded-(?:md|lg|full)\b/.test(combined);
      if (
        (hasRounded &&
          semanticBgRe.test(combined) &&
          (hasCompactPillSizing || hasFixedSizePillSizing)) ||
        (hasRounded &&
          result.usesBadgeClassProp &&
          (hasCompactPillSizing || hasFixedSizePillSizing))
      ) {
        count += 1;
      }
    });

    return count;
  };

  const hotspotViolations: string[] = [];
  let autoDiscoveredDesktopCount = 0;
  let totalHalfStepPaddings = 0;
  let totalDirectionalHalfStepPaddings = 0;
  let totalHalfStepGapSpace = 0;
  let totalDarkBoxes = 0;
  let totalBareSlate950 = 0;
  let totalInlineStatusPills = 0;

  for (const { file, text } of sources()) {
    const rel = file.replace(/\\/g, '/');
    if (!rel.startsWith('src/components/') || !rel.endsWith('.tsx')) continue;
    const halfSteps = (text.match(halfStepPaddingRe) ?? []).length;
    const invalidPy02 = (text.match(invalidPy02Re) ?? []).length;
    const dirHalfSteps = (text.match(directionalHalfStepPaddingRe) ?? []).length;
    const gapSpaceHalfSteps = (text.match(halfStepGapSpaceRe) ?? []).length;
    const darkBoxes = (text.match(darkBoxRe) ?? []).length;
    const bareSlate950 = (text.match(bareSlate950Re) ?? []).length;
    const inlinePills =
      rel === 'src/components/ui/StatusBadge.tsx' || rel === 'src/components/StatusPillOverflow.tsx'
        ? 0
        : countInlineStatusPills(text, rel);
    totalHalfStepPaddings += halfSteps;
    totalDirectionalHalfStepPaddings += dirHalfSteps;
    totalHalfStepGapSpace += gapSpaceHalfSteps;
    totalDarkBoxes += darkBoxes;
    totalBareSlate950 += bareSlate950;
    totalInlineStatusPills += inlinePills;

    if (invalidPy02 > 0) {
      hotspotViolations.push(`${rel}: ${invalidPy02} invalid py-0.2 padding token(s)`);
    }

    if (isDesktopOrSharedHotspot(rel)) {
      autoDiscoveredDesktopCount += 1;
      if (halfSteps > 0) {
        hotspotViolations.push(`${rel}: ${halfSteps} legacy half-step padding token(s)`);
      }
      if (darkBoxes > 0) {
        hotspotViolations.push(
          `${rel}: ${darkBoxes} legacy dark:bg-slate-950 / bg-slate-950/* nested box token(s)`,
        );
      }
      if (inlinePills > 0) {
        hotspotViolations.push(
          `${rel}: ${inlinePills} ad-hoc inline status pill <span>/<div>(s) outside <StatusBadge>`,
        );
      }
      if (bareSlate950 > 0) {
        hotspotViolations.push(`${rel}: ${bareSlate950} bare bg-slate-950 container token(s)`);
      }
      if (dirHalfSteps > 0) {
        hotspotViolations.push(
          `${rel}: ${dirHalfSteps} directional half-step padding token(s) (pt/pb/pl/pr-2.5|3.5)`,
        );
      }
      if (gapSpaceHalfSteps > 0) {
        hotspotViolations.push(
          `${rel}: ${gapSpaceHalfSteps} half-step gap/space token(s) (gap/space-x/space-y-2.5|3.5)`,
        );
      }
    }
  }

  assert.ok(
    autoDiscoveredDesktopCount >= 187,
    `Expected auto-discovered desktop/shared hotspots to cover at least 187 files, got ${autoDiscoveredDesktopCount}`,
  );
  assert.deepEqual(
    hotspotViolations,
    [],
    'Auto-discovered R978 desktop/shared hotspot files must stay at 0 half-step paddings, 0 directional half-steps, 0 half-step gap/space tokens, 0 non-scrim dark boxes, 0 bare bg-slate-950 containers, 0 invalid py-0.2 tokens, and 0 ad-hoc inline status pills',
  );

  const HALF_STEP_CAP = 23;
  const DIRECTIONAL_HALF_STEP_CAP = 3;
  const HALF_STEP_GAP_SPACE_CAP = 10;
  const DARK_BOX_CAP = 6;
  const BARE_SLATE_950_CAP = 5;
  const INLINE_PILL_CAP = 5;

  assert.ok(
    totalHalfStepPaddings <= HALF_STEP_CAP,
    `Repo-wide half-step padding count regressed (${totalHalfStepPaddings} > ${HALF_STEP_CAP}); use p-3 / p-4 / px-3 / py-2 instead`,
  );
  assert.equal(
    totalHalfStepPaddings,
    HALF_STEP_CAP,
    `Half-step padding cap has stale slack (${HALF_STEP_CAP} > ${totalHalfStepPaddings}); lower HALF_STEP_CAP and docs/design-system.md`,
  );
  assert.ok(
    totalDirectionalHalfStepPaddings <= DIRECTIONAL_HALF_STEP_CAP,
    `Repo-wide directional half-step padding count regressed (${totalDirectionalHalfStepPaddings} > ${DIRECTIONAL_HALF_STEP_CAP}); use pt-3 / pb-3 / pl-3 / pr-3 instead`,
  );
  assert.equal(
    totalDirectionalHalfStepPaddings,
    DIRECTIONAL_HALF_STEP_CAP,
    `Directional half-step padding cap has stale slack (${DIRECTIONAL_HALF_STEP_CAP} > ${totalDirectionalHalfStepPaddings}); lower DIRECTIONAL_HALF_STEP_CAP and docs/design-system.md`,
  );
  assert.ok(
    totalHalfStepGapSpace <= HALF_STEP_GAP_SPACE_CAP,
    `Repo-wide half-step gap/space count regressed (${totalHalfStepGapSpace} > ${HALF_STEP_GAP_SPACE_CAP}); use gap-2 / gap-3 / gap-4 / space-y-2 / space-y-3 instead`,
  );
  assert.equal(
    totalHalfStepGapSpace,
    HALF_STEP_GAP_SPACE_CAP,
    `Half-step gap/space cap has stale slack (${HALF_STEP_GAP_SPACE_CAP} > ${totalHalfStepGapSpace}); lower HALF_STEP_GAP_SPACE_CAP and docs/design-system.md`,
  );
  assert.ok(
    totalDarkBoxes <= DARK_BOX_CAP,
    `Repo-wide non-scrim dark box count regressed (${totalDarkBoxes} > ${DARK_BOX_CAP}); use surface-recessed / surface-strip / InlineMetricStrip instead`,
  );
  assert.equal(
    totalDarkBoxes,
    DARK_BOX_CAP,
    `Dark box cap has stale slack (${DARK_BOX_CAP} > ${totalDarkBoxes}); lower DARK_BOX_CAP and docs/design-system.md`,
  );
  assert.ok(
    totalBareSlate950 <= BARE_SLATE_950_CAP,
    `Repo-wide bare bg-slate-950 container count regressed (${totalBareSlate950} > ${BARE_SLATE_950_CAP}); use surface-recessed / surface-elevated instead`,
  );
  assert.equal(
    totalBareSlate950,
    BARE_SLATE_950_CAP,
    `Bare bg-slate-950 cap has stale slack (${BARE_SLATE_950_CAP} > ${totalBareSlate950}); lower BARE_SLATE_950_CAP and docs/design-system.md`,
  );
  assert.ok(
    totalInlineStatusPills <= INLINE_PILL_CAP,
    `Repo-wide inline status pill count regressed (${totalInlineStatusPills} > ${INLINE_PILL_CAP}); use <StatusBadge> instead`,
  );
  assert.equal(
    totalInlineStatusPills,
    INLINE_PILL_CAP,
    `Inline status pill cap has stale slack (${INLINE_PILL_CAP} > ${totalInlineStatusPills}); lower INLINE_PILL_CAP and docs/design-system.md`,
  );

  // Synthetic negative/positive checks for R646 expanded regex guards.
  assert.equal(('className="bg-slate-950 p-3"'.match(bareSlate950Re) ?? []).length, 1);
  assert.equal(
    ('className="dark:bg-slate-950 bg-slate-950/75 inset-0"'.match(bareSlate950Re) ?? []).length,
    0,
  );
  assert.equal(
    ('className="pt-2.5 sm:pb-3.5"'.match(directionalHalfStepPaddingRe) ?? []).length,
    2,
  );
  assert.equal(('className="pt-3 pb-4"'.match(directionalHalfStepPaddingRe) ?? []).length, 0);
  assert.equal(
    ('className="gap-2.5 space-y-3.5 md:space-x-2.5"'.match(halfStepGapSpaceRe) ?? []).length,
    3,
  );
  assert.equal(('className="gap-3 space-y-4 space-x-2"'.match(halfStepGapSpaceRe) ?? []).length, 0);

  // Synthetic positive/negative checks for R704 expanded countInlineStatusPills regex
  assert.equal(
    countInlineStatusPills(
      '<span className="rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5">Demo</span>',
    ),
    1,
  );
  assert.equal(
    countInlineStatusPills(
      '<span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1">Warn</span>',
    ),
    1,
  );
  assert.equal(
    countInlineStatusPills(
      '<span className="rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-1">Info</span>',
    ),
    1,
  );
  assert.equal(
    countInlineStatusPills(
      '<><StatusBadge tone="positive">Canonical</StatusBadge><span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1">Neutral</span></>',
    ),
    0,
  );
  // Synthetic positive/negative checks for R844 inline <div> status-pill detection
  assert.equal(
    countInlineStatusPills(
      '<div className="inline-flex rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-1 font-mono type-meta font-semibold text-sky-300">4-3-3</div>',
    ),
    1,
  );
  assert.equal(
    countInlineStatusPills(
      '<div className="inline-block rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-xs">Active</div>',
    ),
    1,
  );
  assert.equal(
    countInlineStatusPills(
      '<div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1">Block-level alert banner</div>',
    ),
    0,
  );
  // Synthetic positive/negative checks for R846 interpolated local tone-class map detection
  assert.equal(
    countInlineStatusPills(`
      const TONE_CLS = {
        positive: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300',
        warning: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
      };
      export const Pill = ({ tone }: { tone: keyof typeof TONE_CLS }) => (
        <span className={\`inline-flex rounded-md border px-2 py-0.5 \${TONE_CLS[tone]}\`}>Active</span>
      );
    `),
    1,
  );
  assert.equal(
    countInlineStatusPills(`
      const CHIP_STYLES: Record<string, string> = {
        info: 'bg-sky-500/15 text-sky-300 border border-sky-500/35',
      };
      export const Pill = ({ tone }: { tone: string }) => (
        <div className={\`inline-flex rounded-full px-2 py-0.5 \${CHIP_STYLES[tone]}\`}>Info</div>
      );
    `),
    1,
  );
  assert.equal(
    countInlineStatusPills(`
      export const CanonicalMap = ({ tone }: { tone: StatusTone }) => (
        <span className={\`inline-flex rounded-md border px-2 py-0.5 \${STATUS_TONE_CLASSES[tone]}\`}>Canonical</span>
      );
    `),
    0,
  );
  assert.equal(
    countInlineStatusPills(`
      export const CanonicalHelper = ({ tone }: { tone: StatusTone }) => (
        <span className={\`inline-flex rounded-md border px-2 py-0.5 \${getStatusBadgeClass(tone)}\`}>Canonical</span>
      );
    `),
    0,
  );
  assert.equal(
    countInlineStatusPills(`
      export const CanonicalInteractive = ({ tone }: { tone: StatusTone }) => (
        <span className={\`inline-flex rounded-md border px-2 py-0.5 \${getStatusInteractiveBadgeClass(tone)}\`}>Canonical</span>
      );
    `),
    0,
  );
  // Synthetic checks for R878 AST pill scanner blind spots:
  // (a) JSX className expressions containing '>' operators
  assert.equal(
    countInlineStatusPills(`
      export const DeltaPill = ({ delta }: { delta: number }) => (
        <span className={\`rounded-md px-2 py-0.5 text-xs \${delta > 0 ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'}\`}>
          {delta > 0 ? '+' : ''}{delta}
        </span>
      );
    `),
    1,
  );
  // (b) Local helper functions and derived tone variables
  assert.equal(
    countInlineStatusPills(`
      function scoreTone(score: number): string {
        return score >= 80 ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35' : 'bg-amber-500/15 text-amber-300 border-amber-500/35';
      }
      export const ScorePill = ({ score }: { score: number }) => (
        <span className={\`inline-flex rounded-full border px-2 py-0.5 \${scoreTone(score)}\`}>{score}%</span>
      );
    `),
    1,
  );
  assert.equal(
    countInlineStatusPills(`
      export const DerivedTonePill = ({ ok }: { ok: boolean }) => {
        const toneCls = ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300';
        return <span className={\`rounded-lg px-2 py-1 \${toneCls}\`}>{ok ? 'OK' : 'Risk'}</span>;
      };
    `),
    1,
  );
  // (c) Borderless semantic status pills
  assert.equal(
    countInlineStatusPills(
      '<span className="rounded-md bg-amber-500/15 text-amber-300 px-2 py-0.5 text-xs">Banned</span>',
    ),
    1,
  );
  // Local helper delegating to canonical getStatusBadgeClass stays exempt
  assert.equal(
    countInlineStatusPills(`
      const resultBadge = (win: boolean) => getStatusBadgeClass(win ? 'positive' : 'critical');
      export const ResultPill = ({ win }: { win: boolean }) => (
        <span className={\`inline-flex rounded-md border px-2 py-0.5 \${resultBadge(win)}\`}>{win ? 'W' : 'L'}</span>
      );
    `),
    0,
  );
  // Synthetic positive/negative checks for R913 broadened pill scanner:
  // (a) py-px semantic pill
  assert.equal(
    countInlineStatusPills(
      '<span className="rounded-md px-2 py-px type-meta font-mono bg-emerald-500/15 text-emerald-300">Key (3.0)</span>',
    ),
    1,
  );
  // (b) compact height h-5 semantic pill
  assert.equal(
    countInlineStatusPills(
      '<span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/20 px-1.5 type-meta font-semibold text-emerald-300">3</span>',
    ),
    1,
  );
  // (c) compact height min-h-[26px] semantic pill
  assert.equal(
    countInlineStatusPills(
      '<span className="inline-flex items-center justify-center min-h-[26px] px-3 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 type-meta font-semibold">Active</span>',
    ),
    1,
  );
  // (d) omitted-py semantic pill with horizontal padding
  assert.equal(
    countInlineStatusPills(
      '<span className="rounded-md bg-sky-500/20 px-1.5 type-meta font-semibold text-sky-300">Custom</span>',
    ),
    1,
  );
  // (e) decorative indicator dots without horizontal padding stay exempt (zero false positives)
  assert.equal(
    countInlineStatusPills(`
      <>
        <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-sky-500" />
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-400 shrink-0" />
        <span aria-hidden="true" className="w-1.5 h-5 rounded-full bg-sky-500 shrink-0" />
      </>
    `),
    0,
  );
  // (f) StatusBadge remains exempt
  assert.equal(
    countInlineStatusPills('<StatusBadge tone="positive" wrap={false}>Active</StatusBadge>'),
    0,
  );
  // Synthetic positive/negative checks for R930 fixed-size semantic pill & imported .badgeClass detection:
  // (a) fixed-size w-6 h-6 / w-5 h-5 / w-7 h-7 semantic pills
  assert.equal(
    countInlineStatusPills(
      '<span className="inline-flex items-center justify-center w-6 h-6 rounded-md border border-emerald-500/30 bg-emerald-500/15 text-emerald-300 font-mono text-xs">W</span>',
    ),
    1,
  );
  assert.equal(
    countInlineStatusPills(
      '<span className="inline-flex items-center justify-center w-7 h-7 rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-300 font-mono text-xs">C</span>',
    ),
    1,
  );
  // (b) imported .badgeClass interpolation bypass
  assert.equal(
    countInlineStatusPills(`
      import { VERIFICATION_TIER_META } from '../utils/metricExplainers';
      export const TierPill = ({ tier }: { tier: keyof typeof VERIFICATION_TIER_META }) => {
        const tierMeta = VERIFICATION_TIER_META[tier];
        return <span className={\`rounded-md border px-1.5 py-0.5 type-meta font-semibold \${tierMeta.badgeClass}\`}>{tierMeta.label}</span>;
      };
    `),
    1,
  );
  // (c) fixed-size canonical helper and aria-hidden decorative icons remain exempt
  assert.equal(
    countInlineStatusPills(`
      export const CanonicalFixed = () => (
        <>
          <span className={\`inline-flex items-center justify-center w-6 h-6 rounded-md border \${getStatusBadgeClass('positive')}\`}>W</span>
          <span aria-hidden="true" className="w-6 h-6 rounded-full bg-amber-300 border-2 border-slate-950 flex items-center justify-center" />
        </>
      );
    `),
    0,
  );
});

test('R539/R647 primary & semantic action button guard: zero raw emerald/rose/sky/amber action buttons and zero solid emerald toggle/tab/radio buttons', () => {
  const audit = runPrimaryButtonAudit({ repoRoot: process.cwd() });
  assert.ok(audit.scannedFiles > 0, 'Expected primary button audit to scan src/components');
  assert.deepEqual(
    audit.violations,
    [],
    `Found raw primary/semantic <button> or solid emerald toggle violations outside src/components/ui/PrimaryButton.tsx:\n${audit.violations.join('\n')}`,
  );

  // Verify the AST scanner rejects each of the conflicting legacy desktop primary styles.
  const badEmerald400 = scanPrimaryButtons(
    'src/components/Sample.tsx',
    `export const A = () => <button type="button" className="rounded-lg bg-emerald-400 text-slate-950 font-semibold">Import</button>;`,
  );
  assert.equal(badEmerald400.violations.length, 1);
  assert.match(badEmerald400.violations[0], /bg-emerald-400/);

  const badEmerald700 = scanPrimaryButtons(
    'src/components/Sample.tsx',
    `export const B = () => <button type="button" className="rounded-lg bg-emerald-700 text-white font-semibold">Run Full Sync</button>;`,
  );
  assert.equal(badEmerald700.violations.length, 1);
  assert.match(badEmerald700.violations[0], /bg-emerald-700/);

  const badEmerald500White = scanPrimaryButtons(
    'src/components/Sample.tsx',
    `export const C = () => <button type="button" className="rounded-lg bg-emerald-500 text-white font-bold">Import .fm Save</button>;`,
  );
  assert.equal(badEmerald500White.violations.length, 1);
  assert.match(badEmerald500White.violations[0], /bg-emerald-500/);

  // R647: Reject solid emerald fills on toggle, tab, and radio buttons.
  const badSolidToggles = scanPrimaryButtons(
    'src/components/Sample.tsx',
    `export const BadToggles = () => (
      <div>
        <button type="button" aria-pressed={true} className="bg-emerald-500 text-slate-950">Active toggle</button>
        <button type="button" role="tab" aria-selected={true} className="bg-emerald-700 text-white">Active tab</button>
        <button type="button" role="radio" aria-checked={true} className="dark:bg-emerald-500 dark:text-slate-950">Active radio</button>
      </div>
    );`,
  );
  assert.equal(badSolidToggles.violations.length, 3);
  assert.match(badSolidToggles.violations[0], /toggle\/tab\/radio/);
  assert.match(badSolidToggles.violations[1], /toggle\/tab\/radio/);
  assert.match(badSolidToggles.violations[2], /toggle\/tab\/radio/);

  // R647: Reject raw solid rose, sky, and amber action buttons outside PrimaryButton.tsx.
  const badSemanticActions = scanPrimaryButtons(
    'src/components/Sample.tsx',
    `export const BadActions = () => (
      <div>
        <button type="button" className="rounded-lg bg-rose-600 text-white font-semibold">Clear Saved Data</button>
        <button type="button" className="rounded-lg bg-sky-700 text-white font-semibold">Ask Analyst</button>
        <button type="button" className="rounded-lg bg-amber-400 text-slate-950 font-semibold">Resume Upload</button>
      </div>
    );`,
  );
  assert.equal(badSemanticActions.violations.length, 3);
  assert.match(badSemanticActions.violations[0], /bg-rose-600.*variant="danger"/);
  assert.match(badSemanticActions.violations[1], /bg-sky-700.*variant="info"/);
  assert.match(badSemanticActions.violations[2], /bg-amber-400.*variant="warning"/);

  // R769: Custom button wrappers (ToggleButton, DisclosureButton, IconButton) must reject
  // solid emerald, sky, amber, and rose fills while allowing canonical translucent outlines.
  const badWrapperButtons = scanPrimaryButtons(
    'src/components/Sample.tsx',
    `export const BadWrappers = () => (
      <div>
        <ToggleButton pressed={true} className="bg-emerald-700 text-white dark:bg-emerald-500">First Team</ToggleButton>
        <ToggleButton pressed={true} className="bg-sky-500 text-slate-950">Mid Block</ToggleButton>
        <ToggleButton pressed={true} className="bg-amber-700 text-white dark:bg-amber-400">B-Team</ToggleButton>
        <DisclosureButton expanded={true} controlsId="panel" className="bg-rose-600 text-white">Details</DisclosureButton>
        <IconButton aria-label="Delete" className="bg-emerald-600 text-white">X</IconButton>
        <IconButton aria-label="Alert" className="bg-amber-500 text-slate-950">!</IconButton>
      </div>
    );`,
  );
  assert.equal(badWrapperButtons.violations.length, 6);
  assert.match(badWrapperButtons.violations[0], /toggle\/tab\/radio <ToggleButton>.*solid emerald/);
  assert.match(badWrapperButtons.violations[1], /toggle\/tab\/radio <ToggleButton>.*bg-sky-500/);
  assert.match(badWrapperButtons.violations[2], /toggle\/tab\/radio <ToggleButton>.*bg-amber-700/);
  assert.match(
    badWrapperButtons.violations[3],
    /toggle\/tab\/radio <DisclosureButton>.*bg-rose-600/,
  );
  assert.match(badWrapperButtons.violations[4], /<IconButton>.*bg-emerald-600/);
  assert.match(badWrapperButtons.violations[5], /<IconButton>.*bg-amber-500/);

  // R912: Reject resting bg-* and text-* color overrides on <PrimaryButton> and <ActionButton>
  // while keeping state-scoped overrides (disabled:*, hover:*) and non-color text-* utilities allowed.
  const badCanonicalColorOverrides = scanPrimaryButtons(
    'src/components/Sample.tsx',
    `export const BadOverrides = () => (
      <div>
        <ActionButton variant="danger" className="border border-rose-500/35 bg-rose-500/15 hover:bg-rose-500/25 text-rose-200">Reset</ActionButton>
        <PrimaryButton className="bg-emerald-600 text-white">Reload</PrimaryButton>
        <PrimaryButton className="dark:bg-slate-800">Dark override</PrimaryButton>
      </div>
    );`,
  );
  assert.equal(badCanonicalColorOverrides.violations.length, 3);
  assert.match(
    badCanonicalColorOverrides.violations[0],
    /<ActionButton> overrides variant color at rest \(bg-rose-500\/15, text-rose-200\)/,
  );
  assert.match(
    badCanonicalColorOverrides.violations[1],
    /<PrimaryButton> overrides variant color at rest \(bg-emerald-600, text-white\)/,
  );
  assert.match(
    badCanonicalColorOverrides.violations[2],
    /<PrimaryButton> overrides variant color at rest \(dark:bg-slate-800\)/,
  );

  // Verify translucent active toggles, translucent semantic outlines, switches, active nav items,
  // and <PrimaryButton>/<ActionButton> (including state-scoped disabled:* overrides) remain allowed.
  const allowedCases = scanPrimaryButtons(
    'src/components/Sample.tsx',
    `export const D = () => (
      <div>
        <PrimaryButton>Canonical</PrimaryButton>
        <PrimaryButton className="disabled:bg-slate-800 disabled:text-slate-400 disabled:hover:bg-slate-800 text-left">Save Quote</PrimaryButton>
        <ActionButton variant="danger" className="border border-rose-400 hover:bg-rose-500">Delete</ActionButton>
        <ToggleButton pressed={true} className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300">Active toggle</ToggleButton>
        <ToggleButton pressed={true} className="bg-sky-500/15 border border-sky-500/40 text-sky-700 dark:text-sky-300">Active sky toggle</ToggleButton>
        <ToggleButton pressed={true} className="bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-300">Active amber toggle</ToggleButton>
        <DisclosureButton expanded={true} controlsId="panel" className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300">Details</DisclosureButton>
        <IconButton aria-label="Info" className="bg-sky-500/15 border border-sky-500/40 text-sky-300">i</IconButton>
        <button type="button" aria-pressed={true} className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300">Active toggle</button>
        <button type="button" role="tab" aria-selected={true} className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300">Active tab</button>
        <button type="button" role="radio" aria-checked={true} className="bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300">Active radio</button>
        <button type="button" className="bg-rose-500/15 border border-rose-500/40 text-rose-200">Unarmed Reset</button>
        <button type="button" className="bg-sky-500/15 border border-sky-500/40 text-sky-200">Secondary Info</button>
        <button type="button" role="switch" aria-checked={true} className="bg-emerald-500">Switch</button>
        <button type="button" aria-current="page" className="bg-emerald-700 dark:bg-emerald-500">Current nav</button>
      </div>
    );`,
  );
  assert.deepEqual(allowedCases.violations, []);
});

test('R616 shared AST audit helpers preserve skipNonComputedKeys divergence and cycle safety', () => {
  // scanPrimaryButtons must keep skipNonComputedKeys=false so object-literal clsx keys are still flagged.
  const clsxPrimary = scanPrimaryButtons(
    'src/components/Sample.tsx',
    `export const Btn = ({ active }: { active: boolean }) => (
      <button type="button" className={clsx({ 'bg-emerald-400': active })}>Save</button>
    );`,
  );
  assert.equal(clsxPrimary.violations.length, 1);
  assert.match(clsxPrimary.violations[0], /bg-emerald-400/);

  // scanSourceTypography must keep skipNonComputedKeys=true so non-computed MemberExpression properties
  // and Property/ObjectProperty keys do not falsely trigger strict-element sub-12px violations.
  const nonComputedMember = scanSourceTypography(
    'src/components/Sample.tsx',
    `const label = 'text-2xs';
     const styles = { label: 'text-xs' };
     export const Btn = () => <button type="button" className={styles.label}>Go</button>;`,
  );
  assert.deepEqual(nonComputedMember.violations, []);

  const nonComputedObjectKey = scanSourceTypography(
    'src/components/Sample.tsx',
    `export const Btn = () => (
      <button type="button" className={clsx({ 'text-2xs': false })}>Go</button>
    );`,
  );
  assert.deepEqual(nonComputedObjectKey.violations, []);

  // Cyclic local bindings must terminate cleanly without infinite recursion.
  const cyclicPrimary = scanPrimaryButtons(
    'src/components/Sample.tsx',
    `const a = b;
     const b = a;
     export const Btn = () => <button type="button" className={a}>Go</button>;`,
  );
  assert.deepEqual(cyclicPrimary.violations, []);

  const cyclicTypography = scanSourceTypography(
    'src/components/Sample.tsx',
    `const a = b;
     const b = a;
     export const Btn = () => <button type="button" className={a}>Go</button>;`,
  );
  assert.deepEqual(cyclicTypography.violations, []);
});

test('R645 static currency literal guard: zero hardcoded £, €, or $ monetary literals outside explicit allowlist', () => {
  // Explicit allowlist restricted strictly to currency constants/validators, currency parsers/sanitizers,
  // and formatting contract regexes.
  const ALLOWLISTED_FILES = new Set([
    // Currency constants, resolvers & validators
    'src/utils/formatting.ts',
    'src/utils/moneyFormat.ts',
    'src/utils/fm27AccuracyCheck.ts',
    'src/utils/shareSummary.ts',
    'src/utils/hydrateFinances.ts',
    // Currency parsers & input sanitizers
    'src/utils/clubFinances.ts',
    'src/utils/fmFileImporter.ts',
    'src/utils/shortlistAgentQuotes.ts',
    'src/utils/playerFilterPredicates.ts',
    'src/components/TransferPlanSandbox.tsx',
    // Formatting contract regexes
    'src/utils/uiSanityChecks.ts',
  ]);

  // Allow default-parameter fallbacks like `symbol = '£'` or `input.currencySymbol || '£'`.
  const DEFAULT_PARAM_FALLBACK_RE = /(?:currencySymbol|symbol)\s*(?:=|\|\|)\s*'£'/;
  // Ignore regex capture-group backreferences like `'$1'`, `' $1'`, `'$1 $2'`, `'$1=<redacted>'`.
  const REGEX_BACKREF_RE = /'\s*\$[1-9](?:[^0-9.,\n]|$)/;
  // Detect hardcoded £, €, or $ monetary literals (amounts, interpolated currency prefixes, or quoted symbol args).
  const HARDCODED_CURRENCY_LITERAL_RE =
    /[£€](?:\s*\d|\$\{|[^'"`\n]*\d)|['"`][£€$]['"`]|(?<![\\/\w])\$(?=\s*\d)/;

  const scanCurrencyLiterals = (relPath: string, source: string): string[] => {
    const normalized = relPath.replace(/\\/g, '/');
    if (ALLOWLISTED_FILES.has(normalized)) return [];
    const violations: string[] = [];
    const lines = source.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        continue;
      }
      if (DEFAULT_PARAM_FALLBACK_RE.test(line)) continue;
      if (REGEX_BACKREF_RE.test(line) && !/[£€]/.test(line)) continue;
      if (HARDCODED_CURRENCY_LITERAL_RE.test(line)) {
        violations.push(`${normalized}:${i + 1}: ${trimmed}`);
      }
    }
    return violations;
  };

  const scannedFiles = sources().filter(({ file }) => {
    const rel = file.replace(/\\/g, '/');
    return (
      (rel.startsWith('src/utils/') || rel.startsWith('src/components/')) && /\.(ts|tsx)$/.test(rel)
    );
  });

  const repoViolations = scannedFiles.flatMap(({ file, text }) => scanCurrencyLiterals(file, text));
  assert.deepEqual(repoViolations, []);

  // Synthetic negative checks: hardcoded £, €, and $ monetary literals must fail.
  assert.equal(
    scanCurrencyLiterals('src/utils/fakeHelper.ts', 'export const tag = `+£${wage}/wk`;').length,
    1,
  );
  assert.equal(
    scanCurrencyLiterals(
      'src/utils/fakeHelper.ts',
      "export const label = formatWeeklyWage(wage, '€');",
    ).length,
    1,
  );
  assert.equal(
    scanCurrencyLiterals('src/components/FakeCard.tsx', "export const fee = '$0 Loan Fee Target';")
      .length,
    1,
  );
  // Properly threaded currencySymbol passes cleanly.
  assert.deepEqual(
    scanCurrencyLiterals(
      'src/utils/fakeHelper.ts',
      'export const tag = `+${currencySymbol}${wage}/wk`;',
    ),
    [],
  );
});

test('permanent dark-mode Tailwind guard: zero dark:* utility tokens in production source files and zero @custom-variant dark in src/index.css', () => {
  const darkUtilityRe = /(?:^|[\s'"`])(?:[a-z0-9@[\]_-]+:)*dark:[a-z0-9_:/.[\]()%-]+/gi;
  const scanDarkUtilities = (relPath: string, source: string): string[] => {
    const violations: string[] = [];
    const lines = source.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        continue;
      }
      for (const match of lines[i].matchAll(darkUtilityRe)) {
        violations.push(`${relPath}:${i + 1}: ${match[0].trim()}`);
      }
    }
    return violations;
  };

  const repoViolations = sources()
    .filter(({ file }) => /\.(?:ts|tsx)$/.test(file) && !file.includes('testUtils'))
    .flatMap(({ file, text }) => scanDarkUtilities(file.replace(/\\/g, '/'), text));

  assert.deepEqual(
    repoViolations,
    [],
    'The app is permanently dark; write direct dark-theme Tailwind utilities without dark:* prefixes',
  );

  const indexCss = read('src/index.css');
  assert.doesNotMatch(
    indexCss,
    /@custom-variant\s+dark\b/,
    'src/index.css must not reintroduce @custom-variant dark',
  );

  // Synthetic positive/negative checks for the dark:* guard
  assert.equal(
    scanDarkUtilities(
      'src/components/FakeDark.tsx',
      '<div className="bg-white dark:bg-slate-900 md:dark:border-slate-800" />',
    ).length,
    2,
  );
  assert.deepEqual(
    scanDarkUtilities(
      'src/components/FakeClean.tsx',
      '<div className="bg-slate-900 md:border-slate-800 text-slate-100" />',
    ),
    [],
  );
});

test('R819: KpiStrip and tile spans use monotonic @container breakpoints without mixing @media grid-cols or col-span rules', () => {
  const kpiTileSrc = read('src/components/KpiTile.tsx');
  assert.match(kpiTileSrc, /2:\s*'grid-cols-1 @\[15em\]:grid-cols-2'/);
  assert.match(kpiTileSrc, /3:\s*'grid-cols-1 @\[15em\]:grid-cols-2 @\[36em\]:grid-cols-3'/);
  assert.match(kpiTileSrc, /4:\s*'grid-cols-1 @\[15em\]:grid-cols-2 @\[48em\]:grid-cols-4'/);
  assert.doesNotMatch(kpiTileSrc, /\b(?:sm|md|lg|xl):grid-cols-/);

  const hubFinancesSrc = read('src/components/analyst/HubFinancesPanel.tsx');
  assert.match(hubFinancesSrc, /@\[15em\]:col-span-2 @\[36em\]:col-span-1/);
  assert.doesNotMatch(hubFinancesSrc, /@\[15em\]:col-span-\d+\s+(?:sm|md|lg|xl):col-span-/);

  // Guard all KpiStrip callers against mixing viewport grid-cols-* with STRIP_COLS @container rules
  for (const { file, text } of sources()) {
    for (const match of text.matchAll(/<KpiStrip\b[^>]*className="([^"]+)"/g)) {
      const cls = match[1];
      assert.doesNotMatch(
        cls,
        /\b(?:sm|md|lg|xl):grid-cols-/,
        `${file} mixes viewport grid-cols-* with KpiStrip @container columns: ${cls}`,
      );
      assert.doesNotMatch(
        cls,
        /(?:^|\s)grid-cols-[2-9]\b/,
        `${file} sets bare multi-column grid-cols-* on KpiStrip (breaks 200% text zoom): ${cls}`,
      );
    }
  }
});

test('R843: desktop action row sibling buttons align to 36px height and rounded-lg while preserving 44px mobile touch targets', () => {
  // 1. AnalystComposer desktop Import & Paste buttons
  const composerSrc = read('src/components/analyst/AnalystComposer.tsx');
  const importBtnMatch = composerSrc.match(
    /aria-label="Import \.fm \/ View \/ Image"[\s\S]{0,400}?className="([^"]+)"/,
  );
  const pasteBtnMatch = composerSrc.match(
    /aria-label="Paste text or screenshot"[\s\S]{0,400}?className="([^"]+)"/,
  );
  // Desktop buttons come after the compact attach menu; verify the desktop-shell:inline-flex ones
  const desktopComposerButtons = [
    ...composerSrc.matchAll(/className="([^"]*desktop-shell:inline-flex[^"]*)"/g),
  ].map((m) => m[1]);
  assert.equal(
    desktopComposerButtons.length,
    2,
    'Expected 2 desktop-shell:inline-flex sibling buttons in AnalystComposer.tsx',
  );
  for (const cls of desktopComposerButtons) {
    assert.ok(cls.includes('min-h-[44px]'), `AnalystComposer button missing min-h-[44px]: ${cls}`);
    assert.ok(
      cls.includes('desktop-shell:min-h-[36px]'),
      `AnalystComposer button missing desktop-shell:min-h-[36px]: ${cls}`,
    );
    assert.ok(cls.includes('rounded-lg'), `AnalystComposer button missing rounded-lg: ${cls}`);
    assert.ok(
      !cls.includes('rounded-xl'),
      `AnalystComposer button must not use rounded-xl: ${cls}`,
    );
    assert.ok(cls.includes('py-2'), `AnalystComposer button missing py-2: ${cls}`);
    assert.ok(cls.includes('px-3'), `AnalystComposer button missing px-3: ${cls}`);
    assert.ok(
      !cls.includes('py-2.5') && !cls.includes('px-2.5'),
      `AnalystComposer button must not use legacy half-step padding: ${cls}`,
    );
  }
  assert.ok(importBtnMatch && pasteBtnMatch);

  // 2. SelectionCompareDock desktop Clear button (mobile tray stays min-h-[44px])
  const dockSrc = read('src/components/recruitment/SelectionCompareDock.tsx');
  const desktopDockSection = dockSrc.slice(dockSrc.indexOf('Desktop floating compare dock'));
  const desktopClearMatch = desktopDockSection.match(
    /onClick=\{\(\) => clearCompareTray\(\)\}\s*className="([^"]+)"/,
  );
  assert.ok(desktopClearMatch, 'Expected desktop Clear button in SelectionCompareDock.tsx');
  const desktopClearCls = desktopClearMatch[1];
  assert.ok(desktopClearCls.includes('min-h-[44px]'));
  assert.ok(desktopClearCls.includes('desktop-shell:min-h-[36px]'));
  assert.ok(desktopClearCls.includes('py-1.5'));
  assert.ok(desktopClearCls.includes('rounded-lg'));
  assert.ok(!desktopClearCls.includes('rounded-xl'));

  // 3. ShortlistView secondary empty-state buttons
  const shortlistSrc = read('src/components/recruitment/ShortlistView.tsx');
  const emptyStateStart = shortlistSrc.indexOf('Fast Sync skips the full-save market scan');
  const emptyStateEnd = shortlistSrc.indexOf('filteredItems.length === 0', emptyStateStart);
  assert.ok(emptyStateStart > 0 && emptyStateEnd > emptyStateStart);
  const emptyStateSlice = shortlistSrc.slice(emptyStateStart, emptyStateEnd);
  const rawEmptyButtons = [
    ...emptyStateSlice.matchAll(/<button\b[\s\S]*?className="([^"]+)"/g),
  ].map((m) => m[1]);
  assert.ok(
    rawEmptyButtons.length >= 6,
    `Expected >= 6 secondary empty-state buttons in ShortlistView.tsx, found ${rawEmptyButtons.length}`,
  );
  for (const cls of rawEmptyButtons) {
    assert.ok(
      cls.includes('min-h-[44px]'),
      `ShortlistView empty-state button missing min-h-[44px]: ${cls}`,
    );
    assert.ok(
      cls.includes('desktop-shell:min-h-[36px]'),
      `ShortlistView empty-state button missing desktop-shell:min-h-[36px]: ${cls}`,
    );
    assert.ok(
      cls.includes('rounded-lg'),
      `ShortlistView empty-state button missing rounded-lg: ${cls}`,
    );
    assert.ok(
      !cls.includes('rounded-xl'),
      `ShortlistView empty-state button must not use rounded-xl: ${cls}`,
    );
  }

  // 4. FmUploadProgressCard Pause & Cancel buttons
  const uploadSrc = read('src/components/FmUploadProgressCard.tsx');
  const pauseMatch = uploadSrc.match(/onClick=\{onPause\}\s*className="([^"]+)"/);
  const cancelMatch = uploadSrc.match(/onClick=\{onCancel\}\s*className="([^"]+)"/);
  assert.ok(pauseMatch, 'Expected Pause button in FmUploadProgressCard.tsx');
  assert.ok(cancelMatch, 'Expected Cancel button in FmUploadProgressCard.tsx');
  for (const cls of [pauseMatch[1], cancelMatch[1]]) {
    assert.ok(cls.includes('min-h-[44px]'));
    assert.ok(cls.includes('desktop-shell:min-h-[36px]'));
    assert.ok(cls.includes('rounded-lg'));
  }
});

test('R912 semantic badge & score tone guard: staff star badges use suitability helper and League Leaders / Season Spotlight tones stay aligned', () => {
  const scanHardcodedStaffStarWarningBadges = (relPath: string, sourceText: string): string[] => {
    const violations: string[] = [];
    const statusBadgeRe = /<StatusBadge\b([\s\S]*?)>([\s\S]*?)<\/StatusBadge>/g;
    for (const match of sourceText.matchAll(statusBadgeRe)) {
      const attrs = match[1] ?? '';
      const children = match[2] ?? '';
      if (/\btone="warning"/.test(attrs) && /\bformatStars\s*\(/.test(children)) {
        const lineNo = sourceText.slice(0, match.index ?? 0).split('\n').length;
        violations.push(
          `${relPath}:${lineNo}: staff star-rating <StatusBadge> hardcodes tone="warning" (route through getStaffStarSuitabilityTone instead)`,
        );
      }
    }
    return violations;
  };

  const repoViolations: string[] = [];
  for (const { file, text } of sources()) {
    const rel = file.replace(/\\/g, '/');
    if (!rel.startsWith('src/components/') || !rel.endsWith('.tsx')) continue;
    repoViolations.push(...scanHardcodedStaffStarWarningBadges(rel, text));
  }
  assert.deepEqual(
    repoViolations,
    [],
    `Found hardcoded warning tone on staff star-rating badges:\n${repoViolations.join('\n')}`,
  );

  // League Leaders active metric badge uses info (not positive)
  const leadersSrc = read('src/components/LeaguePlayerLeadersView.tsx');
  assert.match(
    leadersSrc,
    /<StatusBadge\s+tone="info"\s+size="sm">\s*\{activeMetricMeta\.label\}\s*<\/StatusBadge>/,
    'LeaguePlayerLeadersView activeMetricMeta.label badge must use tone="info"',
  );

  // Season Player Spotlight uses grade-aligned score color and neutral Loaned Out badge
  const spotlightSrc = read('src/components/SeasonPlayerSpotlightPanel.tsx');
  assert.match(
    spotlightSrc,
    /<StatusBadge\s+tone="neutral"\s+size="xs">\s*Loaned Out\s*<\/StatusBadge>/,
    'SeasonPlayerSpotlightPanel Loaned Out badge must use tone="neutral"',
  );
  assert.match(
    spotlightSrc,
    /getStatusTextClass\(getGradeBadgeTone\(activePlayer\.grade\)\)[\s\S]*?\{activePlayer\.score\}\/100/,
    'SeasonPlayerSpotlightPanel score text must derive color from getStatusTextClass(getGradeBadgeTone(activePlayer.grade))',
  );
  assert.doesNotMatch(
    spotlightSrc,
    /text-emerald-300[^>]*>\s*\{activePlayer\.score\}\/100/,
    'SeasonPlayerSpotlightPanel score text must not hardcode text-emerald-300',
  );

  // Synthetic positive/negative tests for the star-rating semantic tone guard
  const badStarBadge = scanHardcodedStaffStarWarningBadges(
    'src/components/FakeStaffCard.tsx',
    `export const Card = ({ stars }: { stars: number }) => (
      <StatusBadge tone="warning" icon={<Star className="h-3 w-3" />}>{formatStars(stars)}</StatusBadge>
    );`,
  );
  assert.equal(badStarBadge.length, 1);
  assert.match(badStarBadge[0], /getStaffStarSuitabilityTone/);

  const goodStarAndWorkloadBadges = scanHardcodedStaffStarWarningBadges(
    'src/components/FakeStaffCard.tsx',
    `export const Card = ({ stars }: { stars: number }) => (
      <div>
        <StatusBadge tone={getStaffStarSuitabilityTone(stars)} icon={<Star className="h-3 w-3" />}>{formatStars(stars)}</StatusBadge>
        <StatusBadge tone="warning">Average Workload</StatusBadge>
      </div>
    );`,
  );
  assert.deepEqual(goodStarAndWorkloadBadges, []);

  // R930 expanded semantic badge & CTA tone guards across desktop views:
  const scanDemoModePositiveBadge = (relPath: string, sourceText: string): string[] => {
    const violations: string[] = [];
    const statusBadgeRe = /<StatusBadge\b([\s\S]*?)>([\s\S]*?)<\/StatusBadge>/g;
    for (const match of sourceText.matchAll(statusBadgeRe)) {
      const attrs = match[1] ?? '';
      const children = match[2] ?? '';
      if (/\btone="positive"/.test(attrs) && /\bDemo Mode\b/.test(children)) {
        violations.push(`${relPath}: Demo Mode <StatusBadge> must use tone="warning"`);
      }
    }
    return violations;
  };

  const scanExportBackupDangerCta = (relPath: string, sourceText: string): string[] => {
    const violations: string[] = [];
    const btnRe =
      /<(?:PrimaryButton|ActionButton)\b([\s\S]*?)>([\s\S]*?)<\/(?:PrimaryButton|ActionButton)>/g;
    for (const match of sourceText.matchAll(btnRe)) {
      const attrs = match[1] ?? '';
      const children = match[2] ?? '';
      if (/\bvariant="danger"/.test(attrs) && /\bExport Backup\b/.test(children)) {
        violations.push(`${relPath}: Export Backup CTA must not use variant="danger"`);
      }
    }
    return violations;
  };

  // 1. ClubBaselineStrip Demo Mode chrome uses warning amber
  const baselineSrc = read('src/components/shell/ClubBaselineStrip.tsx');
  assert.deepEqual(
    scanDemoModePositiveBadge('src/components/shell/ClubBaselineStrip.tsx', baselineSrc),
    [],
  );
  assert.match(
    baselineSrc,
    /<StatusBadge\s+tone="warning"[^>]*>\s*Demo Mode\s*<\/StatusBadge>/,
    'ClubBaselineStrip Demo Mode badge must use tone="warning"',
  );
  assert.match(baselineSrc, /isDemoMode\s*\?\s*'border-amber-500\/40'/);

  // 2. EngineTab physical & aerial scores derive tones dynamically
  const engineTabSrc = read('src/components/player-detail/EngineTab.tsx');
  assert.match(engineTabSrc, /getPhysicalTierTone\(analysis\.physical\.tier\)/);
  assert.match(
    engineTabSrc,
    /getStatusTextClass\(getPhysicalTierTone\(analysis\.physical\.tier\)\)/,
  );
  assert.match(
    engineTabSrc,
    /getStatusTextClass\(getPhysicalScoreTone\(analysis\.physical\.aerialIndex\)\)/,
  );
  assert.doesNotMatch(
    engineTabSrc,
    /valueClassName="text-(?:emerald-400|amber-300)"/,
    'EngineTab must not hardcode emerald or amber score text classes',
  );

  // 3. SquadProgressionView routes DNA Fit through getClubDnaFitTone
  const progressionSrc = read('src/components/squad/SquadProgressionView.tsx');
  assert.match(
    progressionSrc,
    /<StatusBadge\s+tone=\{getClubDnaFitTone\(entry\.clubDnaFitPct\)\}/,
    'SquadProgressionView DNA Fit badge must use getClubDnaFitTone',
  );

  // 4. Neutral count badges and positive High Ceiling tag
  assert.match(
    read('src/components/charts/PressingLeadersCard.tsx'),
    /<StatusBadge\s+tone="neutral"\s+size="sm"[^>]*>\s*Avg \{leaderboard\.teamAvgPressuresPer90/,
  );
  assert.match(
    read('src/components/KnowledgeBasePanel.tsx'),
    /<StatusBadge\s+tone="neutral"\s+wrap=\{false\}[^>]*>\s*\{activeFilterCount\}/,
  );
  assert.match(
    read('src/components/squad/SquadListToolbar.tsx'),
    /<StatusBadge\s+tone="neutral"\s+wrap=\{false\}[^>]*>\s*\{activeSecondaryFilterCount\}/,
  );
  assert.match(
    read('src/components/recruitment/PositionalDepthView.tsx'),
    /<StatusBadge\s+tone="positive">\s*High Ceiling\s*<\/StatusBadge>/,
  );

  // 5. Medical severity moderate -> warning and SquadSummaryStrip Injured -> rose (critical)
  const medicalSrc = read('src/components/squad/SquadMedicalFitnessView.tsx');
  assert.match(medicalSrc, /if\s*\(lower\.includes\('moderate'\)\)\s*return\s*'warning'/);
  const summaryStripSrc = read('src/components/squad/SquadSummaryStrip.tsx');
  assert.match(
    summaryStripSrc,
    /bg-rose-500\/15 border border-rose-500\/35[^>]*>\s*\{summary\.injuredCount\}\s*Injured/,
    'SquadSummaryStrip Injured pill must use rose (critical) styling',
  );

  // 6. CTA button variants across PwaStatusBanners, WindowTransferPlannerPanel, and repo-wide Ask Analyst AST guard (R937)
  const pwaSrc = read('src/components/PwaStatusBanners.tsx');
  assert.deepEqual(scanExportBackupDangerCta('src/components/PwaStatusBanners.tsx', pwaSrc), []);
  assert.match(
    pwaSrc,
    /<ActionButton[\s\S]{0,120}?variant="primary"[\s\S]{0,300}?Export Backup/,
    'PwaStatusBanners Export Backup must use variant="primary"',
  );

  const windowPlannerSrc = read('src/components/recruitment/WindowTransferPlannerPanel.tsx');
  assert.match(
    windowPlannerSrc,
    /<PrimaryButton[\s\S]{0,160}?variant="primary"[\s\S]{0,400}?Send plan to Finance Sandbox/,
    'WindowTransferPlannerPanel non-destructive Finance Sandbox CTA must use variant="primary"',
  );
  assert.match(
    windowPlannerSrc,
    /<ArmedConfirmButton[\s\S]{0,1200}?border-amber-500\/50/,
    'WindowTransferPlannerPanel armed overwrite confirmation must stay amber',
  );

  const askAnalystAudit = runAskAnalystCtaAudit({ repoRoot: process.cwd() });
  assert.ok(
    askAnalystAudit.scannedFiles >= 180,
    `Expected Ask Analyst AST guard to scan all src/components/**/*.tsx files, scanned ${askAnalystAudit.scannedFiles}`,
  );
  assert.deepEqual(
    askAnalystAudit.violations,
    [],
    `Found non-info desktop Ask Analyst CTAs:\n${askAnalystAudit.violations.join('\n')}`,
  );

  // R978: Repo-wide AST guard preventing simultaneous competing solid-emerald <PrimaryButton> controls
  const competingPrimaryAudit = runCompetingPrimaryButtonAudit({ repoRoot: process.cwd() });
  assert.ok(
    competingPrimaryAudit.scannedFiles >= 180,
    `Expected competing primary button AST guard to scan all src/components/**/*.tsx files, scanned ${competingPrimaryAudit.scannedFiles}`,
  );
  assert.deepEqual(
    competingPrimaryAudit.violations,
    [],
    `Found competing simultaneous <PrimaryButton> controls:\n${competingPrimaryAudit.violations.join('\n')}`,
  );

  // 7. R937 semantic badge tone guards across 6 desktop/shared sites + getRoleFitTone helper
  assert.equal(getRoleFitTone(85), 'positive');
  assert.equal(getRoleFitTone(80), 'positive');
  assert.equal(getRoleFitTone(79), 'info');
  assert.equal(getRoleFitTone(65), 'info');
  assert.equal(getRoleFitTone(64), 'warning');
  assert.equal(getRoleFitTone(null), 'neutral');
  assert.equal(getRoleFitTone(undefined), 'neutral');
  assert.equal(getRoleFitTone(Number.NaN), 'neutral');

  const pitchBuilderSrc = read('src/components/InteractivePitchBuilder.tsx');
  assert.match(
    pitchBuilderSrc,
    /<StatusBadge[\s\S]{0,120}?tone=\{getRoleFitTone\(selectedSlot\.combinedFitPct\)\}/,
    'InteractivePitchBuilder selected slot fit badge must use getRoleFitTone(selectedSlot.combinedFitPct)',
  );
  assert.doesNotMatch(
    pitchBuilderSrc,
    /<StatusBadge\s+tone="positive"[^>]*>\s*Fit \{selectedSlot\.combinedFitPct\}%/,
    'InteractivePitchBuilder must not hardcode tone="positive" on selectedSlot.combinedFitPct',
  );

  const pitchStripSrc = read('src/components/PitchInspectStrip.tsx');
  assert.match(
    pitchStripSrc,
    /getRoleFitTone\(slot\.combinedFitPct\)/,
    'PitchInspectStrip must derive fitTone from getRoleFitTone(slot.combinedFitPct)',
  );

  assert.match(
    progressionSrc,
    /<StatusBadge\s+tone=\{getPhysicalScoreTone\(entry\.physicalEngineScore\)\}/,
    'SquadProgressionView physical score badge must use getPhysicalScoreTone(entry.physicalEngineScore)',
  );
  assert.doesNotMatch(
    progressionSrc,
    /<StatusBadge\s+tone="info"[^>]*>\s*Phys \{entry\.physicalEngineScore\}\/100/,
    'SquadProgressionView must not hardcode tone="info" on physicalEngineScore',
  );

  const overviewTabSrc = read('src/components/player-detail/OverviewTab.tsx');
  assert.match(
    overviewTabSrc,
    /<StatusBadge\s+tone=\{getShortlistTierTone\(up\.badgeTone\)\}>\s*\{up\.tierLabel\}\s*<\/StatusBadge>/,
    'OverviewTab shortlist upgrade tier badge must use getShortlistTierTone(up.badgeTone)',
  );
  assert.doesNotMatch(
    overviewTabSrc,
    /<StatusBadge\s+tone="positive">\s*\{up\.tierLabel\}\s*<\/StatusBadge>/,
    'OverviewTab must not hardcode tone="positive" on up.tierLabel',
  );

  const xgMomentumSrc = read('src/components/charts/MatchXgMomentumChart.tsx');
  assert.match(
    xgMomentumSrc,
    /<StatusBadge\s+tone="info"\s+size="sm"\s+className="font-mono">\s*\{activeVenueLabel\}\s*<\/StatusBadge>/,
    'MatchXgMomentumChart activeVenueLabel badge must use tone="info"',
  );
  assert.match(
    xgMomentumSrc,
    /<StatusBadge\s+tone="info"\s+size="sm"\s+className="font-mono">\s*\{activeFormationLabel\}\s*<\/StatusBadge>/,
    'MatchXgMomentumChart activeFormationLabel badge must use tone="info"',
  );

  const scoutModalSrc = read('src/components/ScoutTargetDetailModal.tsx');
  assert.match(
    scoutModalSrc,
    /<StatusBadge\s+tone="info"\s+size="xs"\s+className="font-mono">\s*\{target\.primaryPosition\}\s*<\/StatusBadge>/,
    'ScoutTargetDetailModal primaryPosition badge must use tone="info"',
  );

  // Synthetic positive/negative tests for R930/R937 semantic tone & Ask Analyst AST scanners
  assert.equal(
    scanDemoModePositiveBadge(
      'src/components/FakeStrip.tsx',
      '<StatusBadge tone="positive">Demo Mode</StatusBadge>',
    ).length,
    1,
  );
  assert.deepEqual(
    scanDemoModePositiveBadge(
      'src/components/FakeStrip.tsx',
      '<StatusBadge tone="warning">Demo Mode</StatusBadge>',
    ),
    [],
  );
  assert.equal(
    scanExportBackupDangerCta(
      'src/components/FakeBanner.tsx',
      '<ActionButton variant="danger" onClick={fn}>Export Backup</ActionButton>',
    ).length,
    1,
  );
  assert.deepEqual(
    scanExportBackupDangerCta(
      'src/components/FakeBanner.tsx',
      '<ActionButton variant="primary" onClick={fn}>Export Backup</ActionButton>',
    ),
    [],
  );
  assert.equal(
    scanAskAnalystCtas(
      'src/components/FakePanel.tsx',
      'export const C = ({ onAskAnalyst }: any) => <PrimaryButton size="sm" onClick={onAskAnalyst}><span>Scout Raid Targets</span></PrimaryButton>;',
    ).violations.length,
    1,
  );
  assert.equal(
    scanAskAnalystCtas(
      'src/components/FakePanel.tsx',
      'export const C = ({ onAskAnalyst }: any) => <button type="button" onClick={onAskAnalyst} className="border-emerald-500/40 bg-emerald-500/15 text-emerald-200">Ask Analyst</button>;',
    ).violations.length,
    1,
  );
  assert.equal(
    scanAskAnalystCtas(
      'src/components/FakePanel.tsx',
      'export const C = ({ onAskAnalyst }: any) => <button type="button" onClick={onAskAnalyst} className="border-amber-500/40 bg-amber-500/15 text-amber-300">Audit Captaincy in Analyst</button>;',
    ).violations.length,
    1,
  );
  assert.equal(
    scanAskAnalystCtas(
      'src/components/FakePanel.tsx',
      'export const C = ({ onAskAnalyst }: any) => <button type="button" onClick={onAskAnalyst} className="border-slate-700 bg-slate-900/95 text-emerald-300">Audit Governance in Analyst</button>;',
    ).violations.length,
    1,
  );
  assert.deepEqual(
    scanAskAnalystCtas(
      'src/components/FakePanel.tsx',
      `export const C = ({ onAskAnalyst }: any) => (
        <div>
          <PrimaryButton variant="info" size="sm" onClick={onAskAnalyst}><span>Ask Analyst</span></PrimaryButton>
          <button type="button" onClick={onAskAnalyst} className="border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 focus-visible:ring-sky-400">Ask Analyst</button>
          <button type="button" disabled className="border-slate-700 bg-slate-800/70 text-slate-400">Ask Analyst</button>
        </div>
      );`,
    ).violations,
    [],
  );
  // R978 synthetic checks for expanded AI CTA labels/handlers and competing <PrimaryButton> AST guard
  assert.equal(
    scanAskAnalystCtas(
      'src/components/FakeBriefing.tsx',
      'export const C = ({ handleGenerateAiBriefing }: any) => <button type="button" onClick={handleGenerateAiBriefing} className="border-emerald-500/40 bg-emerald-500/15 text-emerald-200">Generate AI Briefing</button>;',
    ).violations.length,
    1,
  );
  assert.equal(
    scanAskAnalystCtas(
      'src/components/FakeDebrief.tsx',
      'export const C = ({ onRequestAiDebriefClick }: any) => <button type="button" onClick={onRequestAiDebriefClick} className="border-emerald-500/40 bg-emerald-500/15 text-emerald-300">Deep AI Debrief</button>;',
    ).violations.length,
    1,
  );
  assert.deepEqual(
    scanAskAnalystCtas(
      'src/components/FakeAiOk.tsx',
      `export const C = ({ handleGenerateAiBriefing, onRequestAiDebriefClick }: any) => (
        <div>
          <ActionButton variant="info" size="sm" onClick={handleGenerateAiBriefing}>Generate AI Briefing</ActionButton>
          <ActionButton variant="info" size="sm" onClick={onRequestAiDebriefClick}>Deep AI Debrief</ActionButton>
        </div>
      );`,
    ).violations,
    [],
  );
  assert.equal(
    scanCompetingPrimaryButtons(
      'src/components/FakeCompeting.tsx',
      `export const C = () => (
        <div>
          <PrimaryButton onClick={() => {}}>Save &amp; exit</PrimaryButton>
          <PrimaryButton onClick={() => {}}>Save my plan</PrimaryButton>
        </div>
      );`,
    ).violations.length,
    1,
  );
  assert.deepEqual(
    scanCompetingPrimaryButtons(
      'src/components/FakeExclusive.tsx',
      `export const C = ({ isEditing }: { isEditing: boolean }) => (
        <div>
          {isEditing ? (
            <PrimaryButton onClick={() => {}}>Save</PrimaryButton>
          ) : (
            <PrimaryButton onClick={() => {}}>Create</PrimaryButton>
          )}
        </div>
      );`,
    ).violations,
    [],
  );
});

test('R937 recruitment card pill-cap guard: ShortlistView and FindSimilarReplacementsDrawer route card status rows through StatusPillOverflow and render neutral attribute chips', () => {
  const shortlistSrc = read('src/components/recruitment/ShortlistView.tsx');
  const badgeRowStart = shortlistSrc.indexOf('const ShortlistTargetBadgeRow');
  const badgeRowEnd = shortlistSrc.indexOf('interface CompareTrayToggleButtonProps', badgeRowStart);
  assert.ok(badgeRowStart > 0 && badgeRowEnd > badgeRowStart);
  const badgeRowSlice = shortlistSrc.slice(badgeRowStart, badgeRowEnd);
  assert.match(
    badgeRowSlice,
    /<StatusPillOverflow[\s\S]*?maxVisible=\{STATUS_PILL_CAPS\.card\}/,
    'ShortlistTargetBadgeRow must render card status pills via StatusPillOverflow with STATUS_PILL_CAPS.card',
  );
  assert.doesNotMatch(
    badgeRowSlice,
    /<StatusBadge\b/,
    'ShortlistTargetBadgeRow must not render uncapped inline StatusBadge pills',
  );

  const drawerSrc = read('src/components/recruitment/FindSimilarReplacementsDrawer.tsx');
  assert.match(
    drawerSrc,
    /<StatusPillOverflow[\s\S]*?maxVisible=\{STATUS_PILL_CAPS\.card\}/,
    'FindSimilarReplacementsDrawer must route candidate status row through StatusPillOverflow with STATUS_PILL_CAPS.card',
  );
  const attrsStart = drawerSrc.indexOf('Top Matching Visible Attributes + Key Gaps');
  const attrsEnd = drawerSrc.indexOf('Action Row', attrsStart);
  assert.ok(attrsStart > 0 && attrsEnd > attrsStart);
  const attrsSlice = drawerSrc.slice(attrsStart, attrsEnd);
  assert.doesNotMatch(
    attrsSlice,
    /<StatusBadge\b/,
    'FindSimilarReplacementsDrawer topMatchingAttributes must render as neutral chips, not StatusBadge pills',
  );
  assert.match(
    attrsSlice,
    /border-slate-700 bg-slate-800\/70[\s\S]*?text-slate-300/,
    'FindSimilarReplacementsDrawer topMatchingAttributes must match the neutral Gap chip styling',
  );
});

test('R978 status pill cap & StatusBadge guard: all desktop StatusPillOverflow usages enforce STATUS_PILL_CAPS and all six panels eliminate uncapped/raw status pills', () => {
  const MOBILE_ONLY_PREFIX = 'src/components/mobile/';
  const MOBILE_ONLY_FILES = new Set(['src/components/shell/MobileClubHome.tsx']);
  const overflowCapViolations: string[] = [];
  const rawHelperSpanViolations: string[] = [];

  for (const { file, text } of sources()) {
    const rel = file.replace(/\\/g, '/');
    if (
      !rel.startsWith('src/components/') ||
      !rel.endsWith('.tsx') ||
      rel.startsWith(MOBILE_ONLY_PREFIX) ||
      MOBILE_ONLY_FILES.has(rel)
    ) {
      continue;
    }

    const parsed = parseSync(rel, text, { lang: 'tsx', sourceType: 'module' });
    walkAst(
      parsed.program as unknown as Record<string, unknown>,
      (node: Record<string, unknown>) => {
        if (node.type !== 'JSXOpeningElement') return;
        const nameNode = node.name as { type?: string; name?: string } | undefined;
        if (nameNode?.type !== 'JSXIdentifier') return;

        // 1. Every desktop <StatusPillOverflow> must pass maxVisible={STATUS_PILL_CAPS.card|modalHeader}
        if (nameNode.name === 'StatusPillOverflow') {
          const attrs = (node.attributes ?? []) as Record<string, unknown>[];
          const maxVisAttr = attrs.find(
            (a) =>
              a.type === 'JSXAttribute' &&
              (a.name as { type?: string; name?: string } | undefined)?.name === 'maxVisible',
          );
          if (!maxVisAttr) return; // defaults to STATUS_PILL_CAPS.card (2)
          const val = maxVisAttr.value as Record<string, unknown> | undefined;
          const expr =
            val?.type === 'JSXExpressionContainer'
              ? (val.expression as Record<string, unknown> | undefined)
              : undefined;
          const isStatusPillCapsRef =
            expr?.type === 'MemberExpression' &&
            (expr.object as { type?: string; name?: string } | undefined)?.name ===
              'STATUS_PILL_CAPS' &&
            ((expr.property as { name?: string } | undefined)?.name === 'card' ||
              (expr.property as { name?: string } | undefined)?.name === 'modalHeader');
          if (!isStatusPillCapsRef) {
            overflowCapViolations.push(
              `${rel}: <StatusPillOverflow> maxVisible must reference STATUS_PILL_CAPS.card or STATUS_PILL_CAPS.modalHeader`,
            );
          }
        }

        // 2. Direct raw <span> pills styled with getStatusBadgeClass or STATUS_TONE_CLASSES.*.badge
        if (
          nameNode.name === 'span' &&
          rel !== 'src/components/ui/StatusBadge.tsx' &&
          rel !== 'src/components/StatusPillOverflow.tsx'
        ) {
          const attrs = (node.attributes ?? []) as Record<string, unknown>[];
          const classAttr = attrs.find(
            (a) =>
              a.type === 'JSXAttribute' &&
              (a.name as { type?: string; name?: string } | undefined)?.name === 'className',
          );
          if (!classAttr?.value) return;
          const start = (classAttr.value as { start?: number }).start ?? 0;
          const end = (classAttr.value as { end?: number }).end ?? start;
          const classSnippet = text.slice(start, end);
          if (
            /\bgetStatusBadgeClass\b/.test(classSnippet) ||
            (/\bSTATUS_TONE_CLASSES\b/.test(classSnippet) && /\brounded-/.test(classSnippet))
          ) {
            rawHelperSpanViolations.push(
              `${rel}: raw <span> status pill uses getStatusBadgeClass/STATUS_TONE_CLASSES directly; use <StatusBadge> or <StatusPillOverflow>`,
            );
          }
        }
      },
    );
  }

  assert.deepEqual(
    overflowCapViolations,
    [],
    `Desktop <StatusPillOverflow> maxVisible violations:\n${overflowCapViolations.join('\n')}`,
  );
  assert.deepEqual(
    rawHelperSpanViolations,
    [],
    `Desktop raw helper-styled <span> status pill violations:\n${rawHelperSpanViolations.join('\n')}`,
  );

  // Verify all 6 R978 panels route through StatusPillOverflow / StatusBadge with STATUS_PILL_CAPS
  const captaincySrc = read('src/components/CaptaincyAuditPanel.tsx');
  assert.match(captaincySrc, /<StatusPillOverflow[\s\S]*?maxVisible=\{STATUS_PILL_CAPS\.card\}/);

  const squadAdviceSrc = read('src/components/recruitment/SquadAdviceView.tsx');
  assert.match(squadAdviceSrc, /<StatusPillOverflow[\s\S]*?maxVisible=\{STATUS_PILL_CAPS\.card\}/);
  assert.doesNotMatch(squadAdviceSrc, /maxVisible=\{3\}/);

  const setPieceDrawerSrc = read('src/components/SetPieceImportAuditDrawer.tsx');
  assert.match(
    setPieceDrawerSrc,
    /<StatusPillOverflow[\s\S]*?maxVisible=\{STATUS_PILL_CAPS\.modalHeader\}/,
  );

  const posDepthSrc = read('src/components/recruitment/PositionalDepthView.tsx');
  assert.match(posDepthSrc, /<StatusPillOverflow[\s\S]*?maxVisible=\{STATUS_PILL_CAPS\.card\}/);

  const squadTableSrc = read('src/components/squad/SquadDataTable.tsx');
  assert.match(squadTableSrc, /<StatusPillOverflow[\s\S]*?maxVisible=\{STATUS_PILL_CAPS\.card\}/);
  assert.doesNotMatch(squadTableSrc, /\bpy-0\.2\b/);

  const squadProgressionSrc = read('src/components/squad/SquadProgressionView.tsx');
  assert.doesNotMatch(squadProgressionSrc, /\bSTATUS_TONE_CLASSES\b/);
  assert.match(
    squadProgressionSrc,
    /<StatusBadge[\s\S]*?key=\{`\$\{j\.uid\}-\$\{j\.attributeName\}`\}/,
  );
  assert.match(
    squadProgressionSrc,
    /<StatusBadge[\s\S]*?Net \{formatSignedInt\(summary\.netDelta\)\}/,
  );
});

test('R978 semantic tone & toggle/CTA normalization guard: all 15 semantic tone sites and desktop toggle/CTA controls stay canonical', () => {
  // Semantic tone helpers across all 15 audited desktop sites (13 files)
  assert.match(
    read('src/components/LeagueReportPanel.tsx'),
    /getStatusTextClass\(\s*getSignedWageRoomTone\(projectedWageRoom\.projectedWageRoomWeekly\)/,
  );
  assert.match(
    read('src/components/analyst/HubFinancesPanel.tsx'),
    /getStatusTextClass\(\s*getSignedWageRoomTone\(projectedWageRoom\.projectedWageRoomWeekly\)/,
  );

  const recapSrc = read('src/components/SeasonRecapAwardsCard.tsx');
  assert.match(recapSrc, /getStatusTextClass\(getPpgTone\(report\.record\.ppg\)\)/);
  assert.match(recapSrc, /getPpgTone\(report\.record\.ppg\)/);

  assert.match(
    read('src/components/SeasonDataGraphicsPanel.tsx'),
    /<StatusBadge tone=\{getPpgTone\(rollingPeakPpg\)\}/,
  );
  assert.match(read('src/components/SaveSnapshotDiffPanel.tsx'), /tone=\{getSignedMetricTone\(/);
  assert.match(
    read('src/components/SetPiecesAndTraining.tsx'),
    /tone=\{getAssignedSlotTone\(setPieceSummary\.penaltyTakers\[0\]\?\.name\)\}/,
  );

  const posDepthSrc = read('src/components/recruitment/PositionalDepthView.tsx');
  assert.match(posDepthSrc, /getPositionalDepthCountTone\('Need Signing',/);
  assert.match(posDepthSrc, /getPositionalDepthCountTone\('Promote Internal',/);
  assert.match(posDepthSrc, /getPositionalDepthCountTone\('Succession Gap',/);
  assert.match(posDepthSrc, /getPositionalDepthCountTone\('Overstocked',/);

  const depthVerdictSrc = read('src/components/squad/SquadDepthVerdictCard.tsx');
  assert.match(depthVerdictSrc, /getCountAwareTone\(depth\.strongCount, 'positive'\)/);
  assert.match(depthVerdictSrc, /getCountAwareTone\(depth\.thinCount, 'warning'\)/);
  assert.match(depthVerdictSrc, /getCountAwareTone\(depth\.gapCount, 'critical'\)/);

  // Neutral metadata pills must use tone="info" (not tone="positive")
  assert.match(
    read('src/components/ScoutTargetDetailModal.tsx'),
    /<StatusBadge tone="info" size="sm" className="uppercase tracking-wide font-bold">/,
  );
  assert.match(
    read('src/components/KnowledgeBasePanel.tsx'),
    /tone="info"[\s\S]{0,200}?\{entry\.category\}/,
  );
  assert.match(
    read('src/components/pitch/PresetTeamInstructionsEditor.tsx'),
    /<StatusBadge data-testid="save-mode-mentality-pill" tone="info" size="sm">/,
  );
  assert.match(
    read('src/components/player-detail/EngineTab.tsx'),
    /<StatusBadge tone="info" wrap=\{false\} className="font-mono font-semibold">/,
  );
  assert.match(
    read('src/components/MatchdayCompanionView.tsx'),
    /<StatusBadge tone="info" size="sm" wrap className="font-mono font-bold">/,
  );
  assert.match(
    read('src/components/charts/SquadScatterAndPlannerCharts.tsx'),
    /<StatusBadge tone="info" className="font-mono shrink-0">/,
  );

  // Toggle & CTA normalizations
  const raceSrc = read('src/components/StandingsRaceReplay.tsx');
  assert.doesNotMatch(raceSrc, /bg-emerald-500\/20 text-emerald-300 border border-emerald-500\/40/);
  assert.doesNotMatch(raceSrc, /bg-emerald-500 text-slate-950 font-semibold/);

  const trajSrc = read('src/components/LeagueTrajectoryChart.tsx');
  assert.doesNotMatch(trajSrc, /bg-emerald-500 text-slate-950/);

  const diffSrc = read('src/components/SaveSnapshotDiffPanel.tsx');
  assert.doesNotMatch(diffSrc, /bg-emerald-500\/20 text-emerald-200 border border-emerald-500\/40/);
  assert.match(
    diffSrc,
    /<ActionButton[\s\S]{0,200}?variant="info"[\s\S]{0,300}?handleGenerateAiBriefing/,
  );

  const debriefSrc = read('src/components/MatchLogDebriefPanel.tsx');
  assert.match(
    debriefSrc,
    /<ActionButton[\s\S]{0,200}?variant="info"[\s\S]{0,800}?Deep AI Debrief/,
  );
});
