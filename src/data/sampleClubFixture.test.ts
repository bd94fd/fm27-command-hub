import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SAMPLE_CLUB_FIXTURE } from './sampleClubFixture.ts';
import { EMPTY_CLUB_META, SQUAD_PLAYERS } from './squadData.ts';
import {
  campaignFromSampleClub,
  campaignPersistSnapshot,
  clearedCampaignState,
  initialCampaignState,
} from '../utils/campaignState.ts';
import { parseFmStructuredExport } from '../utils/fmFileImporter.ts';
import { EmptyStatePanel } from '../components/EmptyStatePanel.tsx';
import { EMPTY_STATES } from '../utils/emptyStateCopy.ts';
import { ClubBaselineStrip } from '../components/shell/ClubBaselineStrip.tsx';
import { computeCompetitiveSummary } from '../utils/competitiveSummary.ts';

const readText = (relPath: string) => readFileSync(path.join(process.cwd(), relPath), 'utf8');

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
  assert.equal(cleared.clubName, undefined);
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

  const baselineHtml = renderToStaticMarkup(
    React.createElement(ClubBaselineStrip, {
      activeTab: 'sync',
      clubName: SAMPLE_CLUB_FIXTURE.clubName,
      hydrated: null,
      hasSave: true,
      saveDate: SAMPLE_CLUB_FIXTURE.saveDate,
      nextFixture: SAMPLE_CLUB_FIXTURE.nextFixture,
      wageSpend: SAMPLE_CLUB_FIXTURE.wageSpend,
      summary: computeCompetitiveSummary(SAMPLE_CLUB_FIXTURE.matches),
      leagueStandingSub: SAMPLE_CLUB_FIXTURE.leagueStandingSub,
      hasManualMatches: false,
      isDemoMode: true,
      onImportOwnSave: () => {},
      onExitDemoMode: () => {},
    }),
  );
  assert.match(baselineHtml, /Demo Mode · Sample Club/);
  assert.match(baselineHtml, /Import Your Save/);
  assert.match(baselineHtml, /Exit Demo/);
});

test('R306: sampleClubFixture is dynamically imported only and stays out of initial entry bundle', () => {
  const appSrc = readText('src/App.tsx');
  assert.doesNotMatch(appSrc, /^import\s+.*sampleClubFixture/m);
  assert.match(appSrc, /await import\('\.\/data\/sampleClubFixture'\)/);

  const persistenceSrc = readText('src/hooks/useSavePersistence.ts');
  assert.match(persistenceSrc, /isDemoMode\?: boolean/);
  assert.match(persistenceSrc, /if \(isDemoMode\)/);
  assert.match(persistenceSrc, /isDemoModeRef\.current/);

  const distAssetsDir = path.resolve(process.cwd(), 'dist', 'assets');
  if (existsSync(distAssetsDir)) {
    const jsAssets = readdirSync(distAssetsDir).filter((name) => name.endsWith('.js'));
    const sampleChunks = jsAssets.filter((name) =>
      readFileSync(path.join(distAssetsDir, name), 'utf8').includes('FC Northbridge'),
    );
    assert.ok(
      sampleChunks.length >= 1,
      'Expected FC Northbridge sample club fixture in a built chunk',
    );
    const indexSampleChunks = sampleChunks.filter((name) => name.startsWith('index-'));
    assert.equal(
      indexSampleChunks.length,
      0,
      `sampleClubFixture must never be bundled into index-*.js (found ${indexSampleChunks.join(', ')})`,
    );
  }
});
