/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R416 regression guards:
 * Unify all six core desktop workspaces (Hub, Squad, Tactics, Transfers, Matches, Staff)
 * on WorkspaceViewShell with a visible level-1 SectionHeading on the left and flat
 * right-aligned 36px MobileSubTabBar pill tabs on the right at desktop-shell:.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MobileSubTabBar } from '../components/mobile/MobileSubTabBar';
import { WorkspaceHeaderRow, WorkspaceViewShell } from '../components/shell/WorkspaceViewShell';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R416: WorkspaceHeaderRow and WorkspaceViewShell support single-row desktop headers and optional headerClassName', () => {
  const html = renderToStaticMarkup(
    React.createElement(WorkspaceViewShell, {
      headerClassName: 'hidden desktop-shell:block',
      header: React.createElement(WorkspaceHeaderRow, {
        leading: React.createElement('h1', null, 'Club Hub'),
        trailing: React.createElement('div', { role: 'tablist' }, 'Tabs'),
      }),
      bareContent: true,
      children: React.createElement('div', null, 'Workspace body'),
    }),
  );

  assert.match(html, /data-view-shell="workspace"/);
  assert.match(
    html,
    /data-surface="strip" class="surface-strip pb-2 sm:pb-2\.5 min-w-0 hidden desktop-shell:block"/,
  );
  assert.match(
    html,
    /flex flex-col desktop-shell:flex-row desktop-shell:items-center desktop-shell:justify-between gap-2 min-w-0/,
  );
  assert.match(html, /Club Hub/);
  assert.match(html, /role="tablist"/);
});

test('R416: MobileSubTabBar grid2 and grid3 drop the bordered p-1 wrapper box at desktop-shell:', () => {
  for (const layout of ['grid2', 'grid3'] as const) {
    const html = renderToStaticMarkup(
      React.createElement(MobileSubTabBar, {
        idPrefix: `r416-${layout}`,
        ariaLabel: `Test ${layout}`,
        layout,
        activeId: 'a',
        onChange: () => {},
        items: [
          { id: 'a', label: 'Alpha' },
          { id: 'b', label: 'Beta' },
        ],
      }),
    );

    assert.match(html, /desktop-shell:flex/);
    assert.match(html, /desktop-shell:p-0/);
    assert.match(html, /desktop-shell:border-0/);
    assert.match(html, /desktop-shell:bg-transparent/);
    assert.match(html, /min-h-\[44px\] desktop-shell:min-h-\[36px\]/);
  }
});

test('R416: all six core workspaces adopt WorkspaceViewShell header standardization, Matches replaces Tap wording, and Tactics removes duplicate FM27 KB', () => {
  const autoSync = readSrc('src/components/AutoSyncWorkspace.tsx');
  assert.match(autoSync, /<WorkspaceViewShell[\s\S]*?header=\{desktopHubHeader\}/);
  assert.match(autoSync, /<WorkspaceHeaderRow\b/);
  assert.match(autoSync, /Club Hub/);
  assert.match(autoSync, /<MobileSubTabBar[\s\S]*?idPrefix="hub"/);
  assert.doesNotMatch(autoSync, /border-b-2 border-b-emerald-500/);

  const matchLog = readSrc('src/components/MatchLogArchive.tsx');
  assert.match(matchLog, /<WorkspaceHeaderRow\b/);
  assert.match(matchLog, /Matches & Analytics/);
  assert.match(matchLog, /Select League, Cup, or Friendlies below to filter/);
  assert.doesNotMatch(matchLog, /Tap League, Cup, or Friendlies below/);
  assert.doesNotMatch(matchLog, /<MobileSubTabBar[\s\S]*?className="desktop-shell:hidden"/);

  const warRoom = readSrc('src/components/TacticalWarRoom.tsx');
  assert.match(warRoom, /<WorkspaceHeaderRow\b/);
  assert.doesNotMatch(warRoom, /CANONICAL_LABELS\.knowledgeBase/);
  assert.match(warRoom, /Export Tactic/);

  const staff = readSrc('src/components/StaffDirectory.tsx');
  assert.match(staff, /<WorkspaceViewShell[\s\S]*?header=\{staffShellHeader\}/);
  assert.match(staff, /<WorkspaceHeaderRow\b/);

  const recruitment = readSrc('src/components/recruitment/RecruitmentHeader.tsx');
  assert.match(recruitment, /<WorkspaceHeaderRow\b/);
  assert.match(recruitment, /pt-0\.5 desktop-shell:pt-0/);

  const squad = readSrc('src/components/SquadAnalyticsTable.tsx');
  assert.match(squad, /<WorkspaceViewShell\b/);
  assert.match(
    squad,
    /flex flex-col desktop-shell:flex-row desktop-shell:items-center desktop-shell:justify-between/,
  );
});

test('R478: desktop-visible recruitment, drawer, toolbar, and chart components use device-neutral phrasing instead of Tap prompts', () => {
  const squadAdvice = readSrc('src/components/recruitment/SquadAdviceView.tsx');
  assert.match(squadAdvice, /Open full Player Card →/);
  assert.doesNotMatch(squadAdvice, /Tap for full Player Card/);

  const contractHorizon = readSrc('src/components/recruitment/ContractHorizonView.tsx');
  assert.match(contractHorizon, />View details</);
  assert.doesNotMatch(contractHorizon, /Tap to view/);

  const kbPanel = readSrc('src/components/KnowledgeBasePanel.tsx');
  assert.match(kbPanel, /group-open:hidden[\s\S]*?Open guide/);
  assert.match(kbPanel, /group-open:inline[\s\S]*?Hide guide/);
  assert.doesNotMatch(kbPanel, /Tap to read guide/);

  const pitchHeatmap = readSrc('src/components/charts/PitchZoneHeatmap.tsx');
  assert.match(pitchHeatmap, /Select any zone to inspect real squad cover/);
  assert.doesNotMatch(pitchHeatmap, /Tap any zone/);

  const scatterCharts = readSrc('src/components/charts/SquadScatterAndPlannerCharts.tsx');
  assert.match(scatterCharts, /Select any marker to inspect player or target details/);
  assert.doesNotMatch(scatterCharts, /Tap any marker/);

  const ageCurve = readSrc('src/components/charts/AgeMinutesCurveChart.tsx');
  assert.match(ageCurve, /select any player/);
  assert.doesNotMatch(ageCurve, /tap any player/i);

  const wagePulse = readSrc('src/components/charts/WageValueAndPulseCharts.tsx');
  assert.match(wagePulse, /select to inspect/);
  assert.match(wagePulse, /select a bar/);
  assert.doesNotMatch(wagePulse, /tap to inspect/i);
  assert.doesNotMatch(wagePulse, /tap a bar/i);

  const toolbar = readSrc('src/components/CompactListToolbar.tsx');
  assert.match(toolbar, /Ascending \(select to reverse\)/);
  assert.match(toolbar, /Descending \(select to reverse\)/);
  assert.doesNotMatch(toolbar, /tap to reverse/i);
});
