import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { campaignFromSampleClub, type SampleClubFixture } from './sampleClubFixture.ts';
import { EMPTY_CLUB_META, SQUAD_PLAYERS } from './squadData.ts';
import {
  campaignPersistSnapshot,
  clearedCampaignState,
  initialCampaignState,
} from '../utils/campaignState.ts';
import { parseFmStructuredExport } from '../utils/fmFileImporter.ts';
import { EmptyStatePanel } from '../components/EmptyStatePanel.tsx';
import { EMPTY_STATES } from '../utils/emptyStateCopy.ts';
import { DemoModeBanner } from '../components/shell/DemoModeBanner.tsx';
import { ClubBaselineStrip } from '../components/shell/ClubBaselineStrip.tsx';
import { computeCompetitiveSummary } from '../utils/competitiveSummary.ts';
import {
  classifyStaffDepartment,
  STAFF_ATTRIBUTE_LABELS,
  type StaffDepartmentGroup,
} from '../utils/staffRatings.ts';

const readText = (relPath: string) => readFileSync(path.join(process.cwd(), relPath), 'utf8');
const SAMPLE_CLUB_FIXTURE = JSON.parse(
  readText('public/sample-club-fixture.json'),
) as SampleClubFixture;

test('R306: squadData boots empty while SAMPLE_CLUB_FIXTURE provides 22 realistic players with Zero Raw CA/PA', () => {
  assert.equal(SQUAD_PLAYERS.length, 0);
  assert.equal(EMPTY_CLUB_META.clubName, 'Awaiting .fm Save');

  assert.equal(SAMPLE_CLUB_FIXTURE.players.length, 22);
  assert.ok(SAMPLE_CLUB_FIXTURE.matches.length >= 5);
  assert.ok(SAMPLE_CLUB_FIXTURE.clubName.length > 0);

  const ids = new Set<string>();
  const numbers = new Set<number>();
  let gkCount = 0;

  for (const player of SAMPLE_CLUB_FIXTURE.players) {
    assert.ok(!ids.has(player.id), `duplicate id ${player.id}`);
    ids.add(player.id);
    assert.ok(!numbers.has(player.number), `duplicate number ${player.number}`);
    numbers.add(player.number);
    if (player.position === 'GK') gkCount += 1;

    assert.ok(
      player.ability >= 1.0 && player.ability <= 5.0,
      `ability out of 1.0-5.0 star range for ${player.name}: ${player.ability}`,
    );
    assert.ok(
      player.potential >= 1.0 && player.potential <= 5.0,
      `potential out of 1.0-5.0 star range for ${player.name}: ${player.potential}`,
    );
    const rawKeys = Object.keys(player as unknown as Record<string, unknown>);
    for (const forbidden of ['ca', 'pa', 'currentAbility', 'potentialAbility']) {
      assert.ok(!rawKeys.includes(forbidden), `forbidden raw field ${forbidden} on ${player.name}`);
    }
  }

  assert.ok(gkCount >= 2, `expected at least 2 goalkeepers, got ${gkCount}`);
});

test('R306: campaignFromSampleClub enters isolated demo mode and clearedCampaignState resets cleanly', () => {
  const initial = initialCampaignState();
  assert.equal(initial.isDemoMode, false);
  assert.equal(initial.players.length, 0);

  const demo = campaignFromSampleClub(SAMPLE_CLUB_FIXTURE);
  assert.equal(demo.isDemoMode, true);
  assert.equal(demo.players.length, 22);
  assert.equal(demo.matches.length, SAMPLE_CLUB_FIXTURE.matches.length);
  assert.equal(demo.clubName, SAMPLE_CLUB_FIXTURE.clubName);
  assert.equal(demo.hydratedFmSave, null);

  const persistable = campaignPersistSnapshot({
    players: demo.players,
    matches: demo.matches,
    staff: demo.staff,
    recruitmentCases: demo.recruitmentCases,
    shortlists: demo.shortlists,
    saveDate: demo.saveDate,
    nextFixture: demo.nextFixture,
    leagueStandingSub: demo.leagueStandingSub,
    wageSpend: demo.wageSpend,
    balance: demo.balance,
    clubName: demo.clubName,
    hydratedFmSave: demo.hydratedFmSave,
    activeShape: demo.activeShape,
    customSlots: demo.customSlots,
    customSlotsByShape: demo.customSlotsByShape,
    customTacticPresets: demo.customTacticPresets,
    activeTacticPresetId: demo.activeTacticPresetId,
    importedTrainingSchedule: demo.importedTrainingSchedule,
    applyToAnalystOnly: demo.applyToAnalystOnly,
  });
  assert.equal('isDemoMode' in persistable, false);

  const cleared = clearedCampaignState();
  assert.equal(cleared.isDemoMode, false);
  assert.equal(cleared.players.length, 0);
  assert.equal(cleared.matches.length, 0);
  assert.equal(cleared.staff.length, 0);
  assert.equal(cleared.clubName, undefined);
});

test('R391: SAMPLE_CLUB_FIXTURE populates valid backroom staff across all departments and falls back cleanly when omitted', () => {
  const staff = SAMPLE_CLUB_FIXTURE.staff ?? [];
  assert.ok(staff.length >= 12, `expected at least 12 sample staff records, got ${staff.length}`);

  const ids = new Set<string>();
  const departments = new Set<StaffDepartmentGroup>();
  const attrKeys = Object.keys(STAFF_ATTRIBUTE_LABELS) as Array<
    keyof typeof STAFF_ATTRIBUTE_LABELS
  >;

  for (const member of staff) {
    assert.ok(!ids.has(member.id), `duplicate staff id ${member.id}`);
    ids.add(member.id);
    assert.equal(member.club, SAMPLE_CLUB_FIXTURE.clubName);
    assert.ok(member.name.length > 0);
    assert.ok(member.role.length > 0);
    assert.ok(member.age >= 25 && member.age <= 75, `unrealistic age for ${member.name}`);
    assert.match(member.expires, /^\d{2}\/\d{2}\/\d{4}$/, `invalid expiry date for ${member.name}`);
    assert.ok(
      member.wagePw === null || (Number.isFinite(member.wagePw) && member.wagePw > 0),
      `invalid wagePw for ${member.name}: ${String(member.wagePw)}`,
    );

    departments.add(classifyStaffDepartment(member));

    for (const key of attrKeys) {
      const val = member.attributes[key];
      assert.ok(
        typeof val === 'number' && Number.isInteger(val) && val >= 1 && val <= 20,
        `attribute ${key} out of 1-20 integer range for ${member.name}: ${String(val)}`,
      );
    }

    const rawKeys = Object.keys(member as unknown as Record<string, unknown>);
    for (const forbidden of ['ca', 'pa', 'currentAbility', 'potentialAbility']) {
      assert.ok(!rawKeys.includes(forbidden), `forbidden raw field ${forbidden} on ${member.name}`);
    }
  }

  for (const requiredDept of ['coaching', 'scouting', 'medical', 'board'] as const) {
    assert.ok(departments.has(requiredDept), `missing sample staff department: ${requiredDept}`);
  }

  const demo = campaignFromSampleClub(SAMPLE_CLUB_FIXTURE);
  assert.equal(demo.staff.length, staff.length);
  assert.deepEqual(demo.staff, staff);

  const { staff: _omitted, ...partialFixture } = SAMPLE_CLUB_FIXTURE;
  const partialDemo = campaignFromSampleClub(partialFixture);
  assert.deepEqual(partialDemo.staff, []);
});

test('R306: public starter CSV template matches fixture headers exactly and parses cleanly', () => {
  const fixtureCsv = readText(
    'src/utils/__fixtures__/player-database_20261118_093204_3aa9853a.csv',
  );
  const templateCsv = readText('public/fm27-starter-squad-template.csv');

  const fixtureHeader = fixtureCsv.split(/\r?\n/)[0]?.trim();
  const templateHeader = templateCsv.split(/\r?\n/)[0]?.trim();
  assert.equal(templateHeader, fixtureHeader);

  const parsed = parseFmStructuredExport(templateCsv, 'fm27-starter-squad-template.csv');
  assert.equal(parsed.format, 'CSV');
  assert.equal(parsed.validation.status, 'valid');
  assert.ok(parsed.parsedPlayers.length >= 3);
  for (const row of parsed.parsedPlayers) {
    assert.ok(row.ability !== undefined && row.ability >= 1.0 && row.ability <= 5.0);
    assert.ok(row.potential !== undefined && row.potential >= 1.0 && row.potential <= 5.0);
  }
});

test('R306: EmptyStatePanel and ClubBaselineStrip render Try Sample Club and Demo Mode controls', () => {
  const emptyHtml = renderToStaticMarkup(
    React.createElement(EmptyStatePanel, {
      copy: EMPTY_STATES.squad,
      onRequestImport: () => {},
      onTrySampleClub: () => {},
    }),
  );
  assert.match(emptyHtml, /Try Sample Club/);
  assert.match(emptyHtml, /min-h-\[44px\]/);

  const desktopStripHtml = renderToStaticMarkup(
    React.createElement(ClubBaselineStrip, {
      clubName: 'FC Northbridge',
      hydrated: null,
      hasSave: true,
      saveDate: '2026-11-14',
      nextFixture: 'vs Westvale Athletic (H)',
      wageSpend: '£218K/wk',
      summary: computeCompetitiveSummary([]),
      leagueStandingSub: '3rd · 12 GP · 25 Pts',
      hasManualMatches: false,
      isDemoMode: true,
      onImportOwnSave: () => {},
      onExitDemoMode: () => {},
      onOpenDataAndSave: () => {},
    }),
  );
  assert.match(desktopStripHtml, /data-demo-mode-banner="desktop"/);
  assert.match(desktopStripHtml, /border-emerald-500\/35/);
  assert.match(desktopStripHtml, />Demo Mode</);
  assert.match(desktopStripHtml, />Exit Demo</);
  assert.doesNotMatch(desktopStripHtml, /Import Your Save/);
  assert.doesNotMatch(desktopStripHtml, /Demo Mode · Sample Club</);

  const clubStripSrc = readText('src/components/shell/ClubBaselineStrip.tsx');
  assert.doesNotMatch(clubStripSrc, /DemoModeBanner/);

  const mobileBannerHtml = renderToStaticMarkup(
    React.createElement(DemoModeBanner, {
      variant: 'mobile',
      onImportOwnSave: () => {},
      onExitDemoMode: () => {},
    }),
  );
  assert.match(mobileBannerHtml, /data-demo-mode-banner="mobile"/);
  assert.match(mobileBannerHtml, /Demo Mode · Sample Club/);
  assert.match(mobileBannerHtml, /Import Your Save/);
  assert.match(mobileBannerHtml, /Exit Demo/);
  assert.match(mobileBannerHtml, /flex flex-wrap items-center gap-1\.5 min-w-0 max-w-full/);
  assert.doesNotMatch(mobileBannerHtml, /gap-1\.5 shrink-0/);
  assert.doesNotMatch(mobileBannerHtml, /\bwhitespace-nowrap\b/);
  assert.match(
    mobileBannerHtml,
    /min-h-\[44px\] max-w-full[\s\S]*?text-center[\s\S]*?Import Your Save/,
  );
  assert.match(mobileBannerHtml, /min-h-\[44px\] max-w-full[\s\S]*?text-center[\s\S]*?Exit Demo/);

  const standaloneDesktopBannerHtml = renderToStaticMarkup(
    React.createElement(DemoModeBanner, {
      variant: 'desktop',
    }),
  );
  assert.match(standaloneDesktopBannerHtml, /data-demo-mode-banner="desktop"/);
  assert.match(standaloneDesktopBannerHtml, /flex flex-wrap items-center gap-2 min-w-0 max-w-full/);
  assert.doesNotMatch(standaloneDesktopBannerHtml, /gap-2 shrink-0/);
  assert.doesNotMatch(standaloneDesktopBannerHtml, /\bwhitespace-nowrap\b/);
  assert.doesNotMatch(standaloneDesktopBannerHtml, /Import Your Save/);
  assert.doesNotMatch(standaloneDesktopBannerHtml, /Exit Demo/);
});

test('R306: sampleClubFixture is dynamically imported only and stays out of initial entry bundle', () => {
  const appSrc = readText('src/CommandHubApp.tsx');
  assert.doesNotMatch(appSrc, /^import\s+.*sampleClubFixture/m);
  assert.match(appSrc, /await import\('\.\/data\/sampleClubFixture'\)/);

  const persistenceSrc = readText('src/hooks/useSavePersistence.ts');
  assert.match(persistenceSrc, /isDemoMode\?: boolean/);
  assert.match(persistenceSrc, /if \(isDemoMode\)/);
  assert.match(persistenceSrc, /isDemoModeRef\.current/);

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (existsSync(distAssetsDir)) {
    const distFixtureJson = path.resolve(process.cwd(), 'dist', 'sample-club-fixture.json');
    assert.ok(existsSync(distFixtureJson), 'Expected dist/sample-club-fixture.json to be emitted');
    assert.ok(
      readFileSync(distFixtureJson, 'utf8').includes('FC Northbridge'),
      'Expected FC Northbridge sample club data in dist/sample-club-fixture.json',
    );
    const jsAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
    const indexSampleChunks = jsAssets.filter(
      (name) =>
        name.startsWith('index-') &&
        readFileSync(path.join(distAssetsDir, name), 'utf8').includes('FC Northbridge'),
    );
    assert.equal(
      indexSampleChunks.length,
      0,
      `sampleClubFixture must never be bundled into index-*.js (found ${indexSampleChunks.join(', ')})`,
    );
  }
});
