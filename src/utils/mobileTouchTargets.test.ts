import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const mobileSheetFrameSource = readFileSync(
  new URL('../components/MobileSheetFrame.tsx', import.meta.url),
  'utf8',
);
const playerDetailModalSource = readFileSync(
  new URL('../components/PlayerDetailModal.tsx', import.meta.url),
  'utf8',
);
const staffDetailModalSource = readFileSync(
  new URL('../components/StaffDetailModal.tsx', import.meta.url),
  'utf8',
);
const detailEntitySwitcherSource = readFileSync(
  new URL('../components/DetailEntitySwitcherBar.tsx', import.meta.url),
  'utf8',
);
const playerModalMobileStripSource = readFileSync(
  new URL('../components/PlayerModalMobileStrip.tsx', import.meta.url),
  'utf8',
);

const squadFilterDrawerSource = readFileSync(
  new URL('../components/squad/SquadFilterDrawer.tsx', import.meta.url),
  'utf8',
);
const squadColumnsPickerSource = readFileSync(
  new URL('../components/squad/SquadColumnsPicker.tsx', import.meta.url),
  'utf8',
);
const squadProgressionSource = readFileSync(
  new URL('../components/squad/SquadProgressionView.tsx', import.meta.url),
  'utf8',
);
const squadTrainingSource = readFileSync(
  new URL('../components/squad/SquadTrainingView.tsx', import.meta.url),
  'utf8',
);
const loanStrategySource = readFileSync(
  new URL('../components/recruitment/LoanStrategyView.tsx', import.meta.url),
  'utf8',
);
const squadAdviceSource = readFileSync(
  new URL('../components/recruitment/SquadAdviceView.tsx', import.meta.url),
  'utf8',
);
const compactListToolbarSource = readFileSync(
  new URL('../components/CompactListToolbar.tsx', import.meta.url),
  'utf8',
);
const shortlistViewSource = readFileSync(
  new URL('../components/recruitment/ShortlistView.tsx', import.meta.url),
  'utf8',
);
const staffDirectorySource = readFileSync(
  new URL('../components/StaffDirectory.tsx', import.meta.url),
  'utf8',
);
const squadListToolbarSource = readFileSync(
  new URL('../components/squad/SquadListToolbar.tsx', import.meta.url),
  'utf8',
);
const setPiecesSource = readFileSync(
  new URL('../components/SetPiecesAndTraining.tsx', import.meta.url),
  'utf8',
);
const pitchBuilderSource = readFileSync(
  new URL('../components/InteractivePitchBuilder.tsx', import.meta.url),
  'utf8',
);
const knowledgeBaseSource = readFileSync(
  new URL('../components/KnowledgeBasePanel.tsx', import.meta.url),
  'utf8',
);
const presetTeamInstructionsSource = readFileSync(
  new URL('../components/pitch/PresetTeamInstructionsEditor.tsx', import.meta.url),
  'utf8',
);
const tacticalWarRoomSource = readFileSync(
  new URL('../components/TacticalWarRoom.tsx', import.meta.url),
  'utf8',
);
const autoSyncWorkspaceSource = readFileSync(
  new URL('../components/AutoSyncWorkspace.tsx', import.meta.url),
  'utf8',
);
const mobileClubHomeSource = readFileSync(
  new URL('../components/shell/MobileClubHome.tsx', import.meta.url),
  'utf8',
);
const matchLogArchiveSource = readFileSync(
  new URL('../components/MatchLogArchive.tsx', import.meta.url),
  'utf8',
);
const squadListFooterSource = readFileSync(
  new URL('../components/squad/SquadListFooter.tsx', import.meta.url),
  'utf8',
);
const mentoringOptimizerSource = readFileSync(
  new URL('../components/MentoringOptimizerCard.tsx', import.meta.url),
  'utf8',
);
const headToHeadPanelSource = readFileSync(
  new URL('../components/HeadToHeadPanel.tsx', import.meta.url),
  'utf8',
);
const overviewTabSource = readFileSync(
  new URL('../components/player-detail/OverviewTab.tsx', import.meta.url),
  'utf8',
);
const chartPointInspectorSource = readFileSync(
  new URL('../components/charts/ChartPointInspector.tsx', import.meta.url),
  'utf8',
);
const matchdayCompanionSource = readFileSync(
  new URL('../components/MatchdayCompanionView.tsx', import.meta.url),
  'utf8',
);
const playVsInstructionsSource = readFileSync(
  new URL('../components/PlayVsInstructionsCard.tsx', import.meta.url),
  'utf8',
);

test('MobileSheetFrame supports opt-in hideMobileDoneFooter and detail modals enable it', () => {
  assert.match(mobileSheetFrameSource, /hideMobileDoneFooter\?:\s*boolean/);
  assert.match(mobileSheetFrameSource, /hideMobileDoneFooter\s*=\s*false/);
  assert.match(mobileSheetFrameSource, /!hideMobileDoneFooter\s*\?/);
  assert.match(playerDetailModalSource, /<MobileSheetFrame[\s\S]*?hideMobileDoneFooter/);
  assert.match(staffDetailModalSource, /<MobileSheetFrame[\s\S]*?hideMobileDoneFooter/);
});

test('DetailEntitySwitcherBar enforces 44px touch targets on Previous, picker, and Next buttons', () => {
  const minH44Matches = detailEntitySwitcherSource.match(/min-h-\[44px\]/g) ?? [];
  const minW44Matches = detailEntitySwitcherSource.match(/min-w-\[44px\]/g) ?? [];
  assert.ok(
    minH44Matches.length >= 3,
    'Expected Previous, picker, and Next to enforce min-h-[44px]',
  );
  assert.ok(minW44Matches.length >= 2, 'Expected Previous and Next to enforce min-w-[44px]');
});

test('PlayerQuickActionBar wraps shortlist controls to full width on mobile with min-w-[140px] select', () => {
  assert.match(playerModalMobileStripSource, /basis-full sm:basis-auto/);
  assert.match(playerModalMobileStripSource, /min-w-\[140px\]/);
});

test('PlayerDetailModal wraps 5-tab strip with horizontal scroll-fade cues on mobile', () => {
  assert.match(playerDetailModalSource, /tabStripRef/);
  assert.match(playerDetailModalSource, /onScroll=\{updateTabScrollFade\}/);
  assert.match(playerDetailModalSource, /data-tab-fade="left"/);
  assert.match(playerDetailModalSource, /data-tab-fade="right"/);
  assert.match(playerDetailModalSource, /sm:hidden pointer-events-none/);
});

test('SquadFilterDrawer and SquadColumnsPicker adopt target-min and responsive column gap', () => {
  const drawerTargetMins = squadFilterDrawerSource.match(/\btarget-min\b/g) ?? [];
  assert.ok(
    drawerTargetMins.length >= 5,
    `Expected at least 5 target-min controls in SquadFilterDrawer, found ${drawerTargetMins.length}`,
  );

  const pickerTargetMins = squadColumnsPickerSource.match(/\btarget-min\b/g) ?? [];
  assert.equal(
    pickerTargetMins.length,
    2,
    'Expected target-min on Reset Preset button and column toggle buttons',
  );
  assert.match(squadColumnsPickerSource, /gap-2 lg:gap-1\.5/);
});

test('SquadProgressionView constrains baseline selector and uses target-min on controls', () => {
  assert.match(squadProgressionSource, /w-full sm:w-auto max-w-full min-w-0/);
  assert.doesNotMatch(squadProgressionSource, /min-h-\[34px\]/);
  assert.match(
    squadProgressionSource,
    /target-min flex flex-col justify-center text-left min-w-0 flex-1/,
    'Expected SquadProgressionView player impact card header button to include target-min flex flex-col justify-center',
  );
  const progressionTargetMins = squadProgressionSource.match(/\btarget-min\b/g) ?? [];
  assert.ok(
    progressionTargetMins.length >= 7,
    'Expected target-min on baseline select, Clear Snapshots, filter buttons, minor-shift toggles, and player card header buttons',
  );
});

test('SquadTrainingView uses horizontally scrollable flex day strip with 44px min-width buttons', () => {
  assert.doesNotMatch(squadTrainingSource, /grid-cols-7 gap-1/);
  assert.match(squadTrainingSource, /flex overflow-x-auto no-scrollbar mobile-strip-fade gap-1\.5/);
  assert.match(squadTrainingSource, /min-w-\[44px\] flex-1 min-h-\[44px\]/);
});

test('LoanStrategyView, SquadAdviceView, and StaffDirectory adopt target-min on dense mobile controls', () => {
  const loanTargetMins = loanStrategySource.match(/target-min inline-flex items-center/g) ?? [];
  assert.equal(
    loanTargetMins.length,
    4,
    'Expected target-min inline-flex items-center on incoming loan filter link and all three player name buttons',
  );

  const adviceShortlistButtons =
    squadAdviceSource.match(/min-h-\[44px\] desktop-shell:min-h-\[32px\]/g) ?? [];
  assert.ok(
    adviceShortlistButtons.length >= 2,
    'Expected min-h-[44px] desktop-shell:min-h-[32px] on shortlist profile and compare buttons',
  );
  assert.doesNotMatch(
    squadAdviceSource,
    /target-min lg:min-h-\[32px\]/,
    'SquadAdviceView shortlist buttons must not use target-min lg:min-h-[32px]',
  );

  assert.match(staffDirectorySource, /<summary className="target-min py-2 /);
});

test('CompactListToolbar Row 2 and ShortlistView position select wrap cleanly on narrow viewports', () => {
  assert.match(
    compactListToolbarSource,
    /flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1\.5 sm:gap-2/,
  );
  assert.match(
    compactListToolbarSource,
    /w-full basis-full min-w-0 desktop-shell:w-auto desktop-shell:basis-auto desktop-shell:shrink-0/,
  );
  assert.match(compactListToolbarSource, /relative flex-1 min-w-0 sm:min-w-\[200px\]/);
  assert.match(
    compactListToolbarSource,
    /flex flex-wrap sm:flex-nowrap items-center gap-1\.5 min-w-0 sm:shrink-0/,
  );
  assert.match(
    shortlistViewSource,
    /min-w-\[112px\] flex-1 sm:flex-none min-h-\[44px\] desktop-shell:min-h-\[36px\]/,
  );
});

test('shared primary components never shrink touch targets below 36px via sm:min-h- or md:min-h-', () => {
  const guardedComponents = [
    '../components/squad/SquadListToolbar.tsx',
    '../components/CompareTrayToggle.tsx',
    '../components/StatusPillOverflow.tsx',
    '../components/squad/SquadListFooter.tsx',
    '../components/MatchLogArchive.tsx',
    '../components/charts/MatchXgMomentumChart.tsx',
    '../components/MatchLogCard.tsx',
    '../components/CompactListToolbar.tsx',
    '../components/recruitment/RecruitmentHeader.tsx',
    '../components/recruitment/ShortlistView.tsx',
    '../components/TacticalWarRoom.tsx',
    '../components/InteractivePitchBuilder.tsx',
    '../components/analyst/AnalystLevelPicker.tsx',
    '../components/analyst/AnalystComposer.tsx',
    '../components/shell/MobileClubHome.tsx',
    '../components/StaffDirectory.tsx',
    '../components/KnowledgeBasePanel.tsx',
    '../components/SetPiecesAndTraining.tsx',
    '../components/pitch/PresetTeamInstructionsEditor.tsx',
  ];

  const violations: string[] = [];
  const sub36ResponsivePattern = /\b(?:sm|md):min-h-\[(\d+)px\]/g;

  for (const relPath of guardedComponents) {
    const source = readFileSync(new URL(relPath, import.meta.url), 'utf8');
    for (const match of source.matchAll(sub36ResponsivePattern)) {
      const px = Number(match[1]);
      if (px < 36) {
        violations.push(`${relPath}: ${match[0]}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Use desktop-shell:min-h-[...] instead of sm:/md:min-h-[<36px] so landscape phones keep >=36px touch targets: ${violations.join(', ')}`,
  );
});

test('R247: portrait touch floors and KnowledgeBasePanel safe-area insets are enforced', () => {
  assert.match(
    squadListToolbarSource,
    /inline-flex items-center flex-1 sm:flex-initial shrink-0 min-w-\[min\(100%,12\.75rem\)\] max-w-full sm:min-w-\[200px\]/,
  );
  assert.match(
    setPiecesSource,
    /min-h-\[44px\] desktop-shell:min-h-\[36px\][^"]*inline-flex items-center/,
  );
  assert.match(setPiecesSource, /<div className="md:hidden space-y-2\.5"/);
  assert.match(setPiecesSource, /<div className="hidden md:block lg:col-span-8">/);
  assert.match(pitchBuilderSource, /grid-cols-4[^"]*min-w-\[240px\]/);

  assert.match(
    knowledgeBaseSource,
    /paddingTop:\s*'calc\(1rem \+ env\(safe-area-inset-top, 0px\)\)'/,
  );
  assert.match(
    knowledgeBaseSource,
    /paddingBottom:\s*'calc\(1\.25rem \+ env\(safe-area-inset-bottom, 0px\)\)'/,
  );
  assert.match(
    knowledgeBaseSource,
    /min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[32px\] desktop-shell:min-w-\[32px\]/,
  );
  const drawerTabs =
    knowledgeBaseSource.match(/min-h-\[44px\] desktop-shell:min-h-\[36px\]/g) ?? [];
  assert.equal(
    drawerTabs.length,
    3,
    'Expected all three KnowledgeBasePanel drawer tabs to be 44px on mobile and 36px on desktop-shell',
  );
  const kbMechanicsChips =
    knowledgeBaseSource.match(
      /min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[24px\] desktop-shell:min-w-\[24px\] inline-flex items-center justify-center/g,
    ) ?? [];
  assert.equal(
    kbMechanicsChips.length,
    3,
    `Expected 44px mobile / 24px desktop-shell targets on KnowledgeBasePanel category, tier, and status chips, found ${kbMechanicsChips.length}`,
  );
  const knowledgeBaseRolesSource = readFileSync(
    new URL('../components/knowledge-base/KnowledgeBaseRolesTab.tsx', import.meta.url),
    'utf8',
  );
  const kbRolePillTargets =
    knowledgeBaseRolesSource.match(/target-min inline-flex items-center justify-center/g) ?? [];
  assert.ok(
    kbRolePillTargets.length >= 2,
    `Expected target-min on KnowledgeBaseRolesTab role phase and position pills, found ${kbRolePillTargets.length}`,
  );
});

test('R347: Tactics mobile controls enforce 44px touch targets with desktop-shell compaction', () => {
  // PresetTeamInstructionsEditor Mentality select + wrapper padding
  assert.match(presetTeamInstructionsSource, /px-3 py-0 desktop-shell:py-1/);
  assert.match(presetTeamInstructionsSource, /min-h-\[44px\] desktop-shell:min-h-\[30px\]/);

  // PresetTeamInstructionsEditor action buttons, compact/expanded instruction chips, and disclosure toggle
  const editor44Buttons =
    presetTeamInstructionsSource.match(/min-h-\[44px\] desktop-shell:min-h-\[36px\]/g) ?? [];
  assert.equal(
    editor44Buttons.length,
    6,
    `Expected 6 44px mobile / 36px desktop-shell buttons in PresetTeamInstructionsEditor, found ${editor44Buttons.length}`,
  );

  const editorChipGaps =
    presetTeamInstructionsSource.match(/flex flex-wrap gap-2 desktop-shell:gap-1\.5/g) ?? [];
  assert.equal(
    editorChipGaps.length,
    2,
    `Expected compact and expanded chip groups to use gap-2 desktop-shell:gap-1.5, found ${editorChipGaps.length}`,
  );

  // TacticalWarRoom Export Tactic, Touchline View, and mobile Active Suspensions buttons
  assert.match(
    tacticalWarRoomSource,
    /min-h-\[44px\] desktop-shell:min-h-\[36px\][^"]*[\s\S]*?Export Tactic/,
  );
  assert.match(
    tacticalWarRoomSource,
    /min-h-\[44px\] desktop-shell:min-h-\[34px\][^"]*[\s\S]*?Touchline View/,
  );
  assert.match(
    tacticalWarRoomSource,
    /desktop-shell:hidden w-full min-h-\[44px\][^"]*[\s\S]*?Active Suspension/,
  );
  assert.doesNotMatch(tacticalWarRoomSource, /min-h-\[44px\] sm:min-h-\[36px\]/);
});

test('R348: primary views, Squad sub-tabs, and PlayerDetailModal enforce 44px mobile touch targets', () => {
  // AutoSyncWorkspace quick-start dismiss IconButton
  assert.match(
    autoSyncWorkspaceSource,
    /aria-label="Dismiss quick-start tasks"[\s\S]*?min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[24px\] desktop-shell:min-w-\[24px\]/,
  );

  // MobileClubHome Ask Analyst, Match Plan, Last N form strip, and Full Squad buttons
  assert.doesNotMatch(mobileClubHomeSource, /min-h-\[3[68]px\]/);
  assert.match(mobileClubHomeSource, /min-h-\[44px\][^"]*[\s\S]*?Ask Analyst/);
  assert.match(mobileClubHomeSource, /min-h-\[44px\][^"]*[\s\S]*?Match Plan/);
  assert.match(
    mobileClubHomeSource,
    /w-full min-h-\[44px\][^"]*[\s\S]*?Last \{summary\.recentForm\.length\}/,
  );
  assert.match(mobileClubHomeSource, /min-h-\[44px\][^"]*[\s\S]*?Full Squad →/);

  // MatchLogArchive Season Chronicle, Venue, and Formation All short filter chips
  assert.match(
    matchLogArchiveSource,
    /inline-flex items-center justify-center min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[26px\] desktop-shell:min-w-0/,
  );
  const matchFilterMinW44 =
    matchLogArchiveSource.match(
      /min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[36px\] desktop-shell:min-w-0 inline-flex items-center justify-center/g,
    ) ?? [];
  assert.equal(
    matchFilterMinW44.length,
    2,
    `Expected Venue and Formation All chips in MatchLogArchive to enforce 44px mobile min-width, found ${matchFilterMinW44.length}`,
  );

  // SquadListFooter pagination buttons
  assert.doesNotMatch(squadListFooterSource, /min-h-\[40px\]/);
  const footer44Buttons =
    squadListFooterSource.match(/min-h-\[44px\] desktop-shell:min-h-\[32px\]/g) ?? [];
  assert.equal(
    footer44Buttons.length,
    2,
    `Expected both SquadListFooter pagination buttons to enforce min-h-[44px] desktop-shell:min-h-[32px], found ${footer44Buttons.length}`,
  );

  // MentoringOptimizerCard FM27 Why, HeadToHeadPanel Why, OverviewTab Open Profile, ChartPointInspector pills
  assert.match(
    mentoringOptimizerSource,
    /min-h-\[44px\] desktop-shell:min-h-\[36px\][^"]*[\s\S]*?FM27 Why/,
  );
  assert.match(
    headToHeadPanelSource,
    /min-h-\[44px\] desktop-shell:min-h-\[36px\][^"]*[\s\S]*?Why/,
  );
  assert.match(
    overviewTabSource,
    /min-h-\[44px\] desktop-shell:min-h-\[36px\][^"]*[\s\S]*?Open Profile →/,
  );
  assert.match(
    chartPointInspectorSource,
    /min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[36px\] desktop-shell:min-w-0/,
  );
});

test('R471: Tactics and Matchday Companion enforce 44px mobile touch targets across all 6 button groups', () => {
  // 1. Opposition Show Overlay ToggleButton in InteractivePitchBuilder
  assert.match(
    pitchBuilderSource,
    /pressed=\{showOpponentOverlay\}[\s\S]*?min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[28px\] desktop-shell:min-w-0[\s\S]*?Show Overlay/,
  );

  // 2. Five Rest-Defence corridor DisclosureButton controls in InteractivePitchBuilder
  assert.match(
    pitchBuilderSource,
    /controlsId=\{laneDetailPanelId\}[\s\S]*?min-h-\[44px\] desktop-shell:min-h-0 flex flex-col justify-center/,
  );

  // 3. Rest-Defence lane detail Close button in InteractivePitchBuilder
  assert.match(
    pitchBuilderSource,
    /setSelectedLaneName\(null\)[\s\S]*?inline-flex items-center justify-center min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[30px\] desktop-shell:min-w-0 px-3 rounded-md[\s\S]*?Close/,
  );

  // 4. Slot editor View Card and Cover buttons in InteractivePitchBuilder
  assert.match(
    pitchBuilderSource,
    /min-h-\[44px\] desktop-shell:min-h-\[30px\][^"]*[\s\S]*?View Card/,
  );
  assert.match(
    pitchBuilderSource,
    /min-h-\[44px\] desktop-shell:min-h-\[30px\][^"]*[\s\S]*?Cover \(\{selectedSlotCoverCandidates\.length\}\)/,
  );

  // 5. MatchdayCompanionView Keep Screen Awake and Reset Match Checklist buttons
  assert.match(
    matchdayCompanionSource,
    /inline-flex items-center gap-1\.5 min-h-\[44px\] desktop-shell:min-h-\[30px\][\s\S]*?Keep Screen Awake/,
  );
  assert.match(
    matchdayCompanionSource,
    /inline-flex items-center justify-center min-h-\[44px\] desktop-shell:min-h-\[30px\][^"]*[\s\S]*?Reset Match Checklist/,
  );

  // 6. PlayVsInstructionsCard FM27 Why button
  assert.match(
    playVsInstructionsSource,
    /min-h-\[44px\] desktop-shell:min-h-\[36px\][^"]*[\s\S]*?FM27 Why/,
  );
  assert.doesNotMatch(playVsInstructionsSource, /className="min-h-\[36px\]/);
});

test('R677: wrapping horizontal action bars never combine flex-wrap with unconditional shrink-0', () => {
  const guardedActionBarFiles = [
    '../components/recruitment/ShortlistView.tsx',
    '../components/MentoringOptimizerCard.tsx',
    '../components/MatchLogCard.tsx',
    '../components/recruitment/ContractExpiryCentre.tsx',
    '../components/recruitment/ContractHorizonView.tsx',
    '../components/PlayVsInstructionsCard.tsx',
    '../components/SaveSnapshotDiffPanel.tsx',
    '../components/playbook/PersonalPlaybookManager.tsx',
    '../components/PwaStatusBanners.tsx',
  ];

  const violations: string[] = [];
  const classAttrPattern = /\b(?:className|actionsClassName)=["'`]([^"'`]+)["'`]/g;

  for (const relPath of guardedActionBarFiles) {
    const source = readFileSync(new URL(relPath, import.meta.url), 'utf8');
    for (const match of source.matchAll(classAttrPattern)) {
      const classes = match[1];
      if (!/\bflex-wrap\b/.test(classes)) continue;
      // Allow vertical modal footers inside flex-col containers.
      if (/\bflex-col(?:-reverse)?\b/.test(classes)) continue;
      if (/(?<![a-z0-9:-])shrink-0\b/.test(classes)) {
        violations.push(`${relPath}: ${classes}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Use responsive shrink-0 (e.g. desktop-shell:shrink-0) with min-w-0 max-w-full instead of unconditional flex-wrap + shrink-0:\n${violations.join('\n')}`,
  );

  // MentoringOptimizerCard member role toggle and reassign select stay bounded on narrow screens
  assert.match(
    mentoringOptimizerSource,
    /aria-label=\{`\$\{sec\.toggleLabel\}: \$\{m\.name\}`\}[\s\S]*?min-w-0 max-w-full desktop-shell:shrink-0/,
  );
  assert.match(
    mentoringOptimizerSource,
    /aria-label=\{`Reassign \$\{m\.name\}`\}[\s\S]*?min-w-0 max-w-full desktop-shell:shrink-0/,
  );
});

test('R680: Recruitment, Staff, Analytics charts, and SharedTacticsPitchView enforce 44px mobile targets with desktop-shell overrides and clean wrapping', () => {
  const finishingDumbbellSource = readFileSync(
    new URL('../components/charts/FinishingDumbbellChart.tsx', import.meta.url),
    'utf8',
  );
  const wagePulseSource = readFileSync(
    new URL('../components/charts/WageValueAndPulseCharts.tsx', import.meta.url),
    'utf8',
  );
  const ageMinutesSource = readFileSync(
    new URL('../components/charts/AgeMinutesCurveChart.tsx', import.meta.url),
    'utf8',
  );
  const outputPizzaSource = readFileSync(
    new URL('../components/charts/OutputPercentilePizzaChart.tsx', import.meta.url),
    'utf8',
  );
  const sharedTacticsSource = readFileSync(
    new URL('../components/share/SharedTacticsPitchView.tsx', import.meta.url),
    'utf8',
  );

  // StaffDirectory mobile pagination footer wraps cleanly and uses 44px mobile / 32px desktop-shell buttons
  assert.match(
    staffDirectorySource,
    /p-3 flex flex-wrap items-center justify-between gap-2 surface-recessed/,
  );
  const staffPaginationButtons =
    staffDirectorySource.match(/min-h-\[44px\] desktop-shell:min-h-\[32px\] rounded-xl/g) ?? [];
  assert.equal(
    staffPaginationButtons.length,
    2,
    'Expected both StaffDirectory mobile pagination buttons to use min-h-[44px] desktop-shell:min-h-[32px]',
  );
  assert.doesNotMatch(staffDirectorySource, /(?<![a-z0-9:-])min-h-\[40px\]/);

  // FinishingDumbbellChart & WageValueAndPulseCharts mode tabs
  assert.equal(
    (finishingDumbbellSource.match(/min-h-\[44px\] desktop-shell:min-h-\[38px\]/g) ?? []).length,
    2,
    'Expected both FinishingDumbbellChart mode tabs to use min-h-[44px] desktop-shell:min-h-[38px]',
  );
  assert.equal(
    (wagePulseSource.match(/min-h-\[44px\] desktop-shell:min-h-\[38px\]/g) ?? []).length,
    2,
    'Expected both WageValueAndPulseCharts mode tabs to use min-h-[44px] desktop-shell:min-h-[38px]',
  );

  // AgeMinutesCurveChart player pills & overflow badge
  assert.equal(
    (ageMinutesSource.match(/min-h-\[44px\] desktop-shell:min-h-\[38px\]/g) ?? []).length,
    2,
    'Expected AgeMinutesCurveChart player pills and overflow badge to use min-h-[44px] desktop-shell:min-h-[38px]',
  );

  // OutputPercentilePizzaChart cohort tabs & slice buttons
  assert.equal(
    (outputPizzaSource.match(/min-h-\[44px\] desktop-shell:min-h-\[32px\]/g) ?? []).length,
    2,
    'Expected both OutputPercentilePizzaChart cohort tabs to use min-h-[44px] desktop-shell:min-h-[32px]',
  );
  assert.match(outputPizzaSource, /w-full min-h-\[44px\] desktop-shell:min-h-\[36px\]/);

  // SharedTacticsPitchView phase tablist wraps cleanly on 320px viewports with 44px mobile / 36px desktop-shell tabs
  assert.match(
    sharedTacticsSource,
    /className="flex flex-wrap max-w-full gap-1 p-1 rounded-lg surface-recessed border border-slate-800 self-start sm:self-auto"/,
  );
  assert.match(sharedTacticsSource, /min-h-\[44px\] desktop-shell:min-h-\[36px\]/);
});

test('R681: Wave 3 preserves ChartRankedListToggle wrap, ResponsiveChartFrame parity, League All widths, and Shortlist/Header polish', () => {
  const chartToggle = readFileSync(
    new URL('../components/ChartRankedListToggle.tsx', import.meta.url),
    'utf8',
  );
  const mentoringMap = readFileSync(
    new URL('../components/MentoringInfluenceMap.tsx', import.meta.url),
    'utf8',
  );
  const trajectory = readFileSync(
    new URL('../components/LeagueTrajectoryChart.tsx', import.meta.url),
    'utf8',
  );
  const leaguePanel = readFileSync(
    new URL('../components/LeagueReportPanel.tsx', import.meta.url),
    'utf8',
  );
  const shortlist = readFileSync(
    new URL('../components/recruitment/ShortlistView.tsx', import.meta.url),
    'utf8',
  );
  const appHeader = readFileSync(
    new URL('../components/shell/AppHeader.tsx', import.meta.url),
    'utf8',
  );

  assert.match(
    chartToggle,
    /flex-wrap max-w-full min-w-0 items-center[\s\S]*?desktop-shell:shrink-0/,
  );
  assert.match(mentoringMap, /ResponsiveChartFrame/);
  assert.match(mentoringMap, /useCompactChartViewport/);
  assert.match(mentoringMap, /r=\{isCompactViewport \? 36 : 22\}/);
  assert.match(trajectory, /ResponsiveChartFrame/);
  assert.doesNotMatch(trajectory, /fontSize=\{10\}/);
  assert.match(
    leaguePanel,
    /hidden sm:table-cell !pl-2 !pr-1 !py-1 sm:w-16 sm:min-w-16 sm:max-w-16/,
  );
  assert.match(leaguePanel, /stickyLeftClassName: isAllView \? 'left-0 sm:left-16' : 'left-0'/);
  assert.match(shortlist, /View Dossier/);
  assert.match(shortlist, /Apply Cap Filter/);
  assert.match(appHeader, /gap-2 xl:gap-4/);
});

test('R709: secondary drawers, squad tables, and diagnostics enforce 44x44px mobile touch targets with desktop-shell overrides', () => {
  const squadDataTable = readFileSync(
    new URL('../components/squad/SquadDataTable.tsx', import.meta.url),
    'utf8',
  );
  const compareTrayToggle = readFileSync(
    new URL('../components/CompareTrayToggle.tsx', import.meta.url),
    'utf8',
  );
  const leaguePanel = readFileSync(
    new URL('../components/LeagueReportPanel.tsx', import.meta.url),
    'utf8',
  );
  const calibrationLab = readFileSync(
    new URL('../components/Fm27BinaryCalibrationLab.tsx', import.meta.url),
    'utf8',
  );
  const governanceTab = readFileSync(
    new URL('../components/calibration/CalibrationGovernanceTab.tsx', import.meta.url),
    'utf8',
  );
  const playbookManager = readFileSync(
    new URL('../components/playbook/PersonalPlaybookManager.tsx', import.meta.url),
    'utf8',
  );
  const recruitmentHeader = readFileSync(
    new URL('../components/recruitment/RecruitmentHeader.tsx', import.meta.url),
    'utf8',
  );
  const clubGovernanceBanner = readFileSync(
    new URL('../components/ClubGovernanceBanner.tsx', import.meta.url),
    'utf8',
  );
  const statusPillOverflow = readFileSync(
    new URL('../components/StatusPillOverflow.tsx', import.meta.url),
    'utf8',
  );
  const loanWatchSection = readFileSync(
    new URL('../components/recruitment/LoanWatchSection.tsx', import.meta.url),
    'utf8',
  );

  // SquadDataTable: no bare min-h-8 overriding target-min on mobile; scoped to desktop-shell:min-h-8
  assert.doesNotMatch(squadDataTable, /target-min inline-flex items-center gap-1 min-h-8/);
  assert.equal(
    (squadDataTable.match(/target-min inline-flex items-center gap-1 desktop-shell:min-h-8/g) ?? [])
      .length,
    2,
  );

  // CompareTrayToggle & LeagueReportPanel: 44px mobile min-width with desktop-shell:min-w-0
  assert.match(
    compareTrayToggle,
    /min-h-\[44px\] desktop-shell:min-h-\[30px\] min-w-\[44px\] desktop-shell:min-w-0/,
  );
  assert.match(
    leaguePanel,
    /min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[36px\] desktop-shell:min-w-0/,
  );

  // Hardcoded mobile sub-44px controls upgraded with desktop-shell compact overrides
  assert.doesNotMatch(
    calibrationLab,
    /(?<![:\w-])min-h-\[(?:26|28|30|32|34|36|38|40)px\]/,
    'Fm27BinaryCalibrationLab should not have unprefixed sub-44px mobile min-h classes',
  );
  assert.doesNotMatch(
    governanceTab,
    /(?<![:\w-])min-h-\[(?:32|36)px\]/,
    'CalibrationGovernanceTab should not have unprefixed sub-44px mobile min-h classes',
  );
  assert.match(
    knowledgeBaseSource,
    /onClick=\{handleResetFilters\}[\s\S]*?min-h-\[44px\] desktop-shell:min-h-\[30px\][\s\S]*?Reset filters/,
  );
  const knowledgeBaseRolesTab = readFileSync(
    new URL('../components/knowledge-base/KnowledgeBaseRolesTab.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    knowledgeBaseRolesTab,
    /value=\{roleSearch\}[\s\S]*?min-h-\[44px\] desktop-shell:min-h-\[38px\]/,
  );
  assert.doesNotMatch(playbookManager, /(?<![:\w-])min-h-\[40px\]/);
  assert.doesNotMatch(recruitmentHeader, /(?<![:\w-])min-h-\[38px\]/);
  assert.doesNotMatch(clubGovernanceBanner, /(?<![:\w-])min-h-\[36px\]/);
  assert.match(
    statusPillOverflow,
    /min-h-\[44px\] min-w-\[44px\] desktop-shell:min-h-\[28px\] desktop-shell:min-w-\[28px\]/,
  );
  assert.doesNotMatch(loanWatchSection, /(?<![:\w-])min-h-\[40px\]/);
});

test('R760: save sync/proof disclosure controls and Rest-Defence corridor bar enforce 44px mobile targets and responsive wrapping', () => {
  const liveFmSaveProofCard = readFileSync(
    new URL('../components/LiveFmSaveProofCard.tsx', import.meta.url),
    'utf8',
  );
  const fmUploadProgressCard = readFileSync(
    new URL('../components/FmUploadProgressCard.tsx', import.meta.url),
    'utf8',
  );

  // LiveFmSaveProofCard: both DisclosureButtons use target-min + desktop-shell:min-h-[36px] without bare min-h-[36px]
  assert.doesNotMatch(liveFmSaveProofCard, /(?<![:\w-])min-h-\[36px\]/);
  assert.equal(
    (liveFmSaveProofCard.match(/target-min desktop-shell:min-h-\[36px\]/g) ?? []).length,
    2,
    'Expected target-min desktop-shell:min-h-[36px] on Technical details and Save Reader Info buttons',
  );

  // FmUploadProgressCard: Technical details button uses target-min + desktop-shell:min-h-[36px] without bare min-h-[36px]
  assert.doesNotMatch(fmUploadProgressCard, /(?<![:\w-])min-h-\[36px\]/);
  assert.match(
    fmUploadProgressCard,
    /target-min desktop-shell:min-h-\[36px\][\s\S]*?technicalDetailsLabel/,
  );

  // AutoSyncWorkspace: inline Re-import .fm Save uses ActionButton (44px mobile floor) with compact desktop-shell override
  assert.match(
    autoSyncWorkspaceSource,
    /<ActionButton[\s\S]*?desktop-shell:min-h-\[32px\][\s\S]*?Re-import \.fm Save/,
  );

  // InteractivePitchBuilder: 5-Lane Rest-Defence bar wraps on mobile (< sm) and restores 5 columns on sm+
  assert.match(
    pitchBuilderSource,
    /grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-1\.5[\s\S]*?col-span-2 sm:col-span-1/,
  );
});
