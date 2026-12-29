/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R351 static breakpoint regression guard:
 * Prevents raw `sm:min-h-`, `md:min-h-`, `sm:min-w-`, or `md:min-w-` overrides
 * from shrinking interactive touch targets below 44px on landscape phones and
 * portrait tablets (< 1024px). Desktop compaction must use `desktop-shell:`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const COMPONENTS_DIR = path.join(ROOT, 'src/components');

function walkComponentFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkComponentFiles(full));
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Matches `sm:` or `md:` prefixed `min-h-*` / `min-w-*` tokens with either
 * arbitrary pixel lengths (`[36px]`) or Tailwind numeric spacing scale (`7`, `8`, `9`, `0`).
 */
const RESPONSIVE_MIN_SIZE_PATTERN = /\b(?:sm|md):(min-[hw]-(?:\[(\d+)px\]|(\d+)))(?=[\s"'`})]|$)/g;

/**
 * Non-interactive layout wrapper allowlist where `md:min-h-0` resets a
 * viewport-height container (`min-h-[320px]`) rather than a touch target.
 */
const ALLOWED_LAYOUT_WRAPPER_LINES = new Set([
  'src/components/AutoSyncWorkspace.tsx::md:h-auto md:min-h-0 md:block',
]);

test('R351: no component shrinks interactive target dimensions below 44px via sm: or md: min-h/min-w overrides', () => {
  const violations: string[] = [];

  for (const filePath of walkComponentFiles(COMPONENTS_DIR)) {
    const relPath = path.relative(ROOT, filePath).replaceAll(path.sep, '/');
    const lines = fs.readFileSync(filePath, 'utf8').split('\n');

    lines.forEach((line, index) => {
      for (const match of line.matchAll(RESPONSIVE_MIN_SIZE_PATTERN)) {
        const token = match[0];
        const core = match[1];
        const pxStr = match[2];
        const scaleStr = match[3];
        const px = pxStr !== undefined ? Number(pxStr) : Number(scaleStr) * 4;

        if (px >= 44) continue;
        // `sm:min-w-0` / `md:min-w-0` is a flex-truncation reset, not a target-size shrinkage rule.
        if (core === 'min-w-0') continue;

        const isAllowedLayoutWrapper = [...ALLOWED_LAYOUT_WRAPPER_LINES].some((entry) => {
          const [allowedPath, snippet] = entry.split('::');
          return relPath === allowedPath && line.includes(snippet);
        });
        if (isAllowedLayoutWrapper) continue;

        violations.push(`${relPath}:${index + 1}: ${token} (${px}px < 44px)`);
      }
    });
  }

  assert.deepEqual(
    violations,
    [],
    `Found sm:/md: target-size shrinkage below 44px (use desktop-shell: instead):\n${violations.join('\n')}`,
  );
});

test('R351: core landscape layouts and useIsMobileViewport standardize on desktop-shell and compact', () => {
  const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

  // Hook default is 'compact'
  const hookSrc = readSrc('src/hooks/useIsMobileViewport.ts');
  assert.match(hookSrc, /breakpoint:\s*MobileViewportBreakpoint\s*=\s*'compact'/);

  // ContractExpiryCentre stays stacked with 44px targets below desktop-shell
  const contractSrc = readSrc('src/components/recruitment/ContractExpiryCentre.tsx');
  assert.match(contractSrc, /desktop-shell:flex desktop-shell:items-center/);
  assert.match(contractSrc, /min-h-11 desktop-shell:min-h-7/);
  assert.match(contractSrc, /min-h-11 desktop-shell:min-h-8/);

  // MobileSubTabBar & PwaStatusBanners keep 44px until desktop-shell
  const subTabSrc = readSrc('src/components/mobile/MobileSubTabBar.tsx');
  assert.match(subTabSrc, /min-h-\[44px\] desktop-shell:min-h-\[36px\]/);
  const pwaSrc = readSrc('src/components/PwaStatusBanners.tsx');
  assert.match(pwaSrc, /min-h-\[44px\] desktop-shell:min-h-\[36px\]/);

  // MatchLogCard keeps 44px mobile action bar below desktop-shell
  const matchCardSrc = readSrc('src/components/MatchLogCard.tsx');
  assert.match(matchCardSrc, /className="hidden desktop-shell:flex items-center justify-end/);

  // SquadAnalyticsTable stacks heading above sub-tabs below desktop-shell
  const squadTableSrc = readSrc('src/components/SquadAnalyticsTable.tsx');
  assert.match(
    squadTableSrc,
    /flex flex-col desktop-shell:flex-row desktop-shell:items-center desktop-shell:justify-between/,
  );

  // CompareTrayToggle & TacticalWarRoom Knowledge Base keep 44px below desktop-shell
  const compareSrc = readSrc('src/components/CompareTrayToggle.tsx');
  assert.match(compareSrc, /min-h-\[44px\] desktop-shell:min-h-\[30px\]/);
  const warRoomSrc = readSrc('src/components/TacticalWarRoom.tsx');
  assert.match(warRoomSrc, /min-h-\[44px\] desktop-shell:min-h-\[34px\]/);

  // Standardized callers use 'compact' (never 'sm' or 'md')
  for (const callerPath of [
    'src/components/squad/SquadCardsList.tsx',
    'src/components/squad/SquadAnalyticsView.tsx',
    'src/components/recruitment/ShortlistView.tsx',
    'src/components/recruitment/SquadAdviceView.tsx',
    'src/components/StatusPillOverflow.tsx',
    'src/components/AutoSyncWorkspace.tsx',
    'src/components/analyst/AnalystChatFeed.tsx',
    'src/components/analyst/AnalystComposer.tsx',
  ]) {
    const src = readSrc(callerPath);
    assert.doesNotMatch(
      src,
      /useIsMobileViewport\(['"](?:sm|md)['"]\)/,
      `${callerPath} must call useIsMobileViewport('compact') instead of 'sm' or 'md'`,
    );
  }

  // R680: AnalystChatFeed standardizes on useIsMobileViewport('compact') and desktop-shell: source disclosure
  const analystFeedSrc = readSrc('src/components/analyst/AnalystChatFeed.tsx');
  assert.match(analystFeedSrc, /useIsMobileViewport\('compact'\)/);
  assert.doesNotMatch(analystFeedSrc, /window\.matchMedia\(['"]\(max-width:\s*767px\)['"]\)/);
  assert.match(
    analystFeedSrc,
    /desktop-shell:hidden inline-flex items-center gap-1\.5 min-h-\[44px\]/,
  );
  assert.match(analystFeedSrc, /hidden desktop-shell:flex type-label/);
  assert.match(analystFeedSrc, /citationsExpanded \? 'flex' : 'hidden desktop-shell:flex'/);
});

test('R707: landscape phones stay on compact mobile layouts via desktop-shell: across all seven core views', () => {
  const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

  // SquadTrainingView: day-by-day view, 7-column planner, and sub-view switcher use desktop-shell:
  const trainingSrc = readSrc('src/components/squad/SquadTrainingView.tsx');
  assert.doesNotMatch(trainingSrc, /\b(?:sm|md):hidden\b/);
  assert.match(trainingSrc, /className="desktop-shell:hidden space-y-3"/);
  assert.match(
    trainingSrc,
    /className="hidden desktop-shell:grid desktop-shell:grid-cols-7 gap-3"/,
  );

  // SquadListToolbar: unit switcher keeps 44px select until desktop-shell
  const squadToolbarSrc = readSrc('src/components/squad/SquadListToolbar.tsx');
  assert.doesNotMatch(squadToolbarSrc, /\b(?:sm|md):hidden\b/);
  assert.match(squadToolbarSrc, /aria-label="Filter squad unit"[\s\S]*?desktop-shell:hidden/);
  assert.match(squadToolbarSrc, /hidden desktop-shell:inline-flex items-center gap-0\.5/);

  // AnalystComposer: sticky form, 44px attach menu, inline buttons, and 16px textarea stay compact until desktop-shell
  const composerSrc = readSrc('src/components/analyst/AnalystComposer.tsx');
  assert.doesNotMatch(composerSrc, /\b(?:sm|md):hidden\b/);
  assert.doesNotMatch(composerSrc, /\bmd:static\b/);
  assert.doesNotMatch(composerSrc, /\bmd:text-xs\b/);
  assert.match(composerSrc, /useIsMobileViewport\('compact'\)/);
  assert.match(composerSrc, /sticky bottom-0 z-10 desktop-shell:static/);
  assert.match(composerSrc, /relative desktop-shell:hidden shrink-0/);
  assert.match(composerSrc, /text-base desktop-shell:text-xs/);

  // AutoSyncWorkspace: active-chat prompt chips, next-match briefing, and composer border use desktop-shell:
  const workspaceSrc = readSrc('src/components/AutoSyncWorkspace.tsx');
  assert.match(workspaceSrc, /turns\.length > 0 \? 'hidden desktop-shell:flex' : 'flex'/);
  assert.match(workspaceSrc, /hidden desktop-shell:block desktop-shell:pt-0/);
  assert.match(workspaceSrc, /desktop-shell:border-t-0/);

  // InteractivePitchBuilder: Team Instructions, Slot Editor, and Guardrails disclosures use desktop-shell:
  const pitchSrc = readSrc('src/components/InteractivePitchBuilder.tsx');
  assert.doesNotMatch(
    pitchSrc,
    /showMobile(?:TeamInstructions|SlotEditor|Diagnostics) \? 'block' : 'hidden md:block'/,
  );
  assert.match(
    pitchSrc,
    /expanded=\{showMobileTeamInstructions\}[\s\S]*?desktop-shell:hidden w-full min-h-\[44px\]/,
  );
  assert.match(
    pitchSrc,
    /expanded=\{showMobileSlotEditor\}[\s\S]*?desktop-shell:hidden w-full min-h-\[44px\]/,
  );
  assert.match(
    pitchSrc,
    /expanded=\{showMobileDiagnostics\}[\s\S]*?desktop-shell:hidden w-full min-h-\[44px\]/,
  );

  // TacticalWarRoom: Suspensions, Last Match Blueprint, and Play vs Instructions use desktop-shell: and 44px targets
  const warRoomSrc = readSrc('src/components/TacticalWarRoom.tsx');
  assert.doesNotMatch(warRoomSrc, /\bmd:hidden\b/);
  assert.doesNotMatch(warRoomSrc, /min-h-\[40px\]/);
  assert.match(warRoomSrc, /hidden desktop-shell:flex desktop-shell:flex-wrap gap-1\.5/);
  assert.match(warRoomSrc, /showLastMatchBlueprint \? 'block' : 'hidden'/);
  assert.match(warRoomSrc, /showMobilePlayCheck \? 'block' : 'hidden desktop-shell:block'/);

  // RecruitmentHeader: MobileSummaryBar and expanded header blocks use desktop-shell: in both modes
  const recruitmentSrc = readSrc('src/components/recruitment/RecruitmentHeader.tsx');
  assert.doesNotMatch(recruitmentSrc, /hideAt="lg"/);
  assert.doesNotMatch(recruitmentSrc, /hidden md:block md:order-1/);
  assert.match(recruitmentSrc, /className="desktop-shell:hidden space-y-2"/);
  assert.match(recruitmentSrc, /hideAt="desktop-shell"/);
  assert.match(recruitmentSrc, /hidden desktop-shell:block desktop-shell:order-1/);
});

test('R707: mobile shells reserve --bottom-dock-offset and bound PWA install banner footprint', () => {
  const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

  const mainSrc = readSrc('src/components/shell/AppMainContent.tsx');
  assert.match(
    mainSrc,
    /pb-\[calc\(1rem\+max\(var\(--bottom-dock-offset,0px\),env\(safe-area-inset-bottom,0px\)\)\)\]/,
  );
  assert.match(mainSrc, /desktop-shell:pb-\[calc\(2rem\+var\(--bottom-dock-offset,0px\)\)\]/);

  const appSrc = readSrc('src/CommandHubApp.tsx');
  assert.match(
    appSrc,
    /<footer className="hidden desktop-shell:flex px-6 pt-4 pb-\[calc\(1rem\+var\(--bottom-dock-offset,0px\)\)\]/,
  );

  const workspaceSrc = readSrc('src/components/AutoSyncWorkspace.tsx');
  assert.match(
    workspaceSrc,
    /h-\[calc\(100dvh-var\(--app-header-offset,6\.75rem\)-1\.75rem-max\(var\(--bottom-dock-offset,0px\),env\(safe-area-inset-bottom,0px\)\)\)\]/,
  );

  const pwaSrc = readSrc('src/components/PwaStatusBanners.tsx');
  assert.match(
    pwaSrc,
    /desktop-shell:hidden fixed bottom-\[calc\(12px\+env\(safe-area-inset-bottom,0px\)\)\]/,
  );
  assert.match(pwaSrc, /short-viewport:max-h-\[60px\]/);
  assert.match(pwaSrc, /short-viewport:hidden/);
  assert.match(pwaSrc, /useHasActiveTaskBottomDock\(\)/);
});
