import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  mapParsedPlayersToRecruitmentTargets,
  parseFmStructuredExport,
  parseHtmlTableRows,
  mergeParsedPlayersIntoSquad,
  parseTransferValueToAmount,
  parseWageToWeekly,
} from './fmFileImporter';
import { SQUAD_PLAYERS } from '../data/squadData';
import { IN_POSSESSION_ROLES, OUT_OF_POSSESSION_ROLES } from './fm27RoleMatcher';
import { analyzePlayerCard } from './playerCardAnalysis';
import { buildPlayerCardModel } from './playerCardExport';
import { buildDynamicSetPieceRoutines } from './fmSyncEngine';
import {
  buildMentoringOptimizationPlan,
  formatMentoringPlanForAnalyst,
} from './mentoringOptimizer';
import { buildSquadTransferAudit } from './transferAudit';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';

const IP_ROLE_NAMES = new Set(IN_POSSESSION_ROLES.map((r) => r.name));
const OOP_ROLE_NAMES = new Set(OUT_OF_POSSESSION_ROLES.map((r) => r.name));

test('parseFmStructuredExport parses real FM27 Attributes CSV with all 36 outfield attributes and merges into squad', () => {
  const csvPath = path.resolve(
    process.cwd(),
    'src/utils/__fixtures__/player-database_20261118_093343_11119b9e.csv',
  );
  const rawCsv = fs.readFileSync(csvPath, 'utf-8');

  const parsed = parseFmStructuredExport(rawCsv, 'player-database_20261118_093343.csv');
  assert.equal(parsed.format, 'CSV');
  assert.equal(parsed.exportType, 'FM_ATTRIBUTES_TABLE');
  assert.equal(parsed.parsedPlayers.length, 28);
  assert.equal(parsed.attributeCoverageCount, 36);
  assert.equal(parsed.hasWagesSynced, false);
  assert.equal(parsed.detectedClubName, null);

  const epolo = parsed.parsedPlayers.find((p) => p.name === 'Mbey Epolo');
  assert.ok(epolo);
  assert.equal(epolo.attributes?.finishing, 13);
  assert.equal(epolo.attributes?.determination, 16);

  const devos = parsed.parsedPlayers.find((p) => p.name === 'Arthur Devos');
  assert.ok(devos?.attributes);
  // Spot-check Technical, Mental, and Physical optional attributes beyond the original 12
  assert.equal(devos.attributes.crossing, 10);
  assert.equal(devos.attributes.dribbling, 8);
  assert.equal(devos.attributes.heading, 8);
  assert.equal(devos.attributes.longThrows, 5);
  assert.equal(devos.attributes.marking, 6);
  assert.equal(devos.attributes.technique, 9);
  assert.equal(devos.attributes.corners, 6);
  assert.equal(devos.attributes.freeKicks, 1);
  assert.equal(devos.attributes.longShots, 6);
  assert.equal(devos.attributes.penalties, 1);
  assert.equal(devos.attributes.aggression, 14);
  assert.equal(devos.attributes.anticipation, 12);
  assert.equal(devos.attributes.bravery, 10);
  assert.equal(devos.attributes.composure, 7);
  assert.equal(devos.attributes.concentration, 11);
  assert.equal(devos.attributes.flair, 9);
  assert.equal(devos.attributes.leadership, 5);
  assert.equal(devos.attributes.positioning, 8);
  assert.equal(devos.attributes.teamwork, 11);
  assert.equal(devos.attributes.vision, 7);
  assert.equal(devos.attributes.agility, 14);
  assert.equal(devos.attributes.balance, 7);
  assert.equal(devos.attributes.naturalFitness, 10);
  assert.equal(devos.attributes.strength, 9);
  // Zero Fake Data: absent GK attributes stay undefined
  assert.equal(devos.attributes.reflexes, undefined);
  assert.equal(devos.attributes.handling, undefined);

  const merged = mergeParsedPlayersIntoSquad(SQUAD_PLAYERS, parsed.parsedPlayers);
  assert.equal(merged.matchedCount, 28);
  const mergedDevos = merged.updatedSquad.find((p) => p.name === 'Arthur Devos');
  assert.ok(mergedDevos);
  assert.equal(mergedDevos.attributes.crossing, 10);
  assert.equal(mergedDevos.attributes.vision, 7);
  assert.equal(mergedDevos.attributes.reflexes, undefined);
  assert.ok(Number.isNaN(mergedDevos.wagePw));
  assert.ok(IP_ROLE_NAMES.has(mergedDevos.ipRole));
  assert.ok(OOP_ROLE_NAMES.has(mergedDevos.oopRole));
});

test('parseFmStructuredExport parses GK-only 11-attribute fixtures (full names and 3-letter codes) without outfield columns', () => {
  const gkFullCsv = [
    'Name,Pos,Aerial Reach,Command of Area,Communication,Eccentricity,Handling,Kicking,One on Ones,Punching (Tendency),Reflexes,Rushing Out (Tendency),Throwing',
    'Diogo Costa,GK,15,14,15,7,16,15,16,9,17,13,14',
  ].join('\n');

  const parsedFull = parseFmStructuredExport(gkFullCsv, 'gk-full.csv');
  assert.equal(parsedFull.exportType, 'FM_ATTRIBUTES_TABLE');
  assert.equal(parsedFull.attributeCoverageCount, 11);
  assert.equal(parsedFull.parsedPlayers.length, 1);
  const gk = parsedFull.parsedPlayers[0];
  assert.deepEqual(gk.attributes, {
    aerialReach: 15,
    commandOfArea: 14,
    communication: 15,
    eccentricity: 7,
    handling: 16,
    kicking: 15,
    oneOnOnes: 16,
    punching: 9,
    reflexes: 17,
    rushingOut: 13,
    throwing: 14,
  });

  const merged = mergeParsedPlayersIntoSquad([], parsedFull.parsedPlayers);
  assert.equal(merged.matchedCount, 1);
  assert.equal(merged.updatedSquad[0].attributes.reflexes, 17);
  assert.equal(merged.updatedSquad[0].attributes.crossing, undefined);
  assert.ok(IP_ROLE_NAMES.has(merged.updatedSquad[0].ipRole));
  assert.ok(OOP_ROLE_NAMES.has(merged.updatedSquad[0].oopRole));

  const gkShortHtml = `
    <table>
      <tr><th>Player</th><th>Pos</th><th>Aer</th><th>Cmd</th><th>Com</th><th>Ecc</th><th>Han</th><th>Kic</th><th>1v1</th><th>Pun</th><th>Ref</th><th>TRO</th><th>Thr</th></tr>
      <tr><td>Mike Maignan</td><td>GK</td><td>16</td><td>15</td><td>14</td><td>8</td><td>16</td><td>15</td><td>17</td><td>10</td><td>18</td><td>14</td><td>15</td></tr>
    </table>
  `;
  const parsedShort = parseFmStructuredExport(gkShortHtml, 'gk-short.html');
  assert.equal(parsedShort.exportType, 'FM_ATTRIBUTES_TABLE');
  assert.equal(parsedShort.attributeCoverageCount, 11);
  assert.equal(parsedShort.parsedPlayers[0].attributes?.oneOnOnes, 17);
  assert.equal(parsedShort.parsedPlayers[0].attributes?.rushingOut, 14);
  assert.equal(parsedShort.parsedPlayers[0].attributes?.reflexes, 18);
});

test('parseWageToWeekly and mergeParsedPlayersIntoSquad handle £/€/$, K/M, p/w, p/m, p/a wages on initial and incremental merge', () => {
  assert.equal(parseWageToWeekly('£1,200 p/w'), 1200);
  assert.equal(parseWageToWeekly('€52K p/a'), 1000);
  assert.equal(parseWageToWeekly('$4,000 p/m'), 923);
  assert.equal(parseWageToWeekly('£1.5M p/a'), 28846);
  assert.equal(parseWageToWeekly('-'), undefined);
  assert.equal(parseWageToWeekly('N/A'), undefined);

  const csv = [
    'Name,Pos,Club,Wage p/w,Pac,Sta,Pas',
    'Alex Mercer,ST (C),KVV Zelzate,"£1,200 p/w",14,13,11',
    'Lukas Weber,M (C),KVV Zelzate,€52K p/a,12,15,14',
    'Mateo Silva,D (C),KVV Zelzate,"$4,000 p/m",11,14,12',
    'Trialist Kid,AM (C),KVV Zelzate,-,13,12,11',
  ].join('\n');

  const parsed = parseFmStructuredExport(csv, 'wages-and-club.csv');
  assert.equal(parsed.hasWagesSynced, true);
  assert.equal(parsed.detectedClubName, 'KVV Zelzate');
  assert.equal(parsed.parsedPlayers[0].wagePw, 1200);
  assert.equal(parsed.parsedPlayers[1].wagePw, 1000);
  assert.equal(parsed.parsedPlayers[2].wagePw, 923);
  assert.equal(parsed.parsedPlayers[3].wagePw, undefined);

  const initial = mergeParsedPlayersIntoSquad([], parsed.parsedPlayers);
  assert.equal(initial.updatedSquad[0].wagePw, 1200);
  assert.equal(initial.updatedSquad[1].wagePw, 1000);
  assert.equal(initial.updatedSquad[2].wagePw, 923);
  assert.ok(Number.isNaN(initial.updatedSquad[3].wagePw));

  // Incremental update: Alex Mercer gets a raise and higher passing + vision
  const updateCsv = ['Name,Salary,Pas,Vis,Cmp', 'Alex Mercer,"£1,800 p/w",13,14,12'].join('\n');
  const parsedUpdate = parseFmStructuredExport(updateCsv, 'raise.csv');
  const merged = mergeParsedPlayersIntoSquad(initial.updatedSquad, parsedUpdate.parsedPlayers);
  assert.equal(merged.matchedCount, 1);
  const alex = merged.updatedSquad.find((p) => p.name === 'Alex Mercer');
  assert.equal(alex?.wagePw, 1800);
  assert.equal(alex?.attributes.passing, 13);
  assert.equal(alex?.attributes.vision, 14);
  assert.equal(alex?.attributes.composure, 12);
  assert.ok(
    merged.changedPlayers.some(
      (c) => c.name === 'Alex Mercer' && c.changes.some((line) => line.includes('Wage')),
    ),
  );
});

test('parseFmStructuredExport extracts modal club name from Club or Team column and rejects raw 1-200 CA/PA integers', () => {
  const rawCaPaCsv = [
    'Name,Pos,Team,CA,PA,Pac,Sta,Pas',
    'Player One,ST (C),Wrexham AFC,145,165,14,13,12',
    'Player Two,M (C),Wrexham AFC,132,150,12,15,14',
    'Loanee Three,D (C),Salford City,118,130,11,14,11',
  ].join('\n');

  const parsedRaw = parseFmStructuredExport(rawCaPaCsv, 'raw-ca-pa.csv');
  assert.equal(parsedRaw.detectedClubName, 'Wrexham AFC');
  assert.equal(parsedRaw.parsedPlayers[0].ability, undefined);
  assert.equal(parsedRaw.parsedPlayers[0].potential, undefined);

  const starCsv = [
    'Name,Pos,Club,Ability,Potential,Pac,Sta,Pas',
    'Player One,ST (C),Wrexham AFC,3.5,4.5,14,13,12',
  ].join('\n');
  const parsedStars = parseFmStructuredExport(starCsv, 'stars.csv');
  assert.equal(parsedStars.detectedClubName, 'Wrexham AFC');
  assert.equal(parsedStars.parsedPlayers[0].ability, 3.5);
  assert.equal(parsedStars.parsedPlayers[0].potential, 4.5);
});

test('parseFmStructuredExport disambiguates Pos (Position vs Positioning) and Nat (Nation vs Natural Fitness)', () => {
  const csv = ['Name,Pos,Nat,Pos,Nat,Pac,Sta', 'Jan Vertonghen,D (C),BEL,16,13,10,12'].join('\n');
  const parsed = parseFmStructuredExport(csv, 'disambiguate.csv');
  assert.equal(parsed.exportType, 'FM_ATTRIBUTES_TABLE');
  assert.equal(parsed.parsedPlayers[0].position, 'D (C)');
  assert.equal(parsed.parsedPlayers[0].nation, 'BEL');
  assert.equal(parsed.parsedPlayers[0].attributes?.positioning, 16);
  assert.equal(parsed.parsedPlayers[0].attributes?.naturalFitness, 13);
});

test('parseFmStructuredExport parses real FM27 Stats CSV and updates squad stats & ratings', () => {
  const csvPath = path.resolve(
    process.cwd(),
    'src/utils/__fixtures__/player-database_20261118_093204_3aa9853a.csv',
  );
  const rawCsv = fs.readFileSync(csvPath, 'utf-8');

  const parsed = parseFmStructuredExport(rawCsv, 'player-database_20261118_093204.csv');
  assert.equal(parsed.format, 'CSV');
  assert.equal(parsed.exportType, 'FM_STATS_TABLE');
  assert.equal(parsed.parsedPlayers.length, 28);

  // Initialize base squad from parsed export
  const initial = mergeParsedPlayersIntoSquad([], parsed.parsedPlayers);
  assert.equal(initial.matchedCount, 28);

  // Modify Mbey Epolo in parsed delta to simulate a new matchday export
  const epoloDelta = parsed.parsedPlayers.find((p) => p.name === 'Mbey Epolo');
  assert.ok(epoloDelta);
  epoloDelta.goals = 5;
  epoloDelta.minutes = 401;
  epoloDelta.rating = 7.45;

  const merged = mergeParsedPlayersIntoSquad(initial.updatedSquad, parsed.parsedPlayers);
  assert.equal(merged.matchedCount, 28);
  const updatedEpolo = merged.updatedSquad.find((p) => p.name === 'Mbey Epolo');
  assert.equal(updatedEpolo?.goals, 5);
  assert.equal(updatedEpolo?.minutes, 401);
  assert.equal(updatedEpolo?.rating, 7.45);
  assert.ok(
    merged.changedPlayers.some(
      (c) => c.name === 'Mbey Epolo' && c.changes.some((s) => s.includes('Goals')),
    ),
  );
});

test('parseFmStructuredExport parses FM27 Ctrl+P HTML table exports cleanly', () => {
  const html = `
    <html><body><table>
      <tr><th>Name</th><th>Pos</th><th>Apps</th><th>Mins</th><th>Av Rat</th><th>Gls</th><th>Ast</th></tr>
      <tr><td>Mbey Epolo</td><td>ST (C)</td><td>5</td><td>401</td><td>7.35</td><td>5</td><td>1</td></tr>
      <tr><td>Matteo Polizzi</td><td>M/AM (RL)</td><td>2 (3)</td><td>293</td><td>7.15</td><td>0</td><td>2</td></tr>
    </table></body></html>
  `;

  const parsed = parseFmStructuredExport(html, 'squad-stats-md5.html');
  assert.equal(parsed.format, 'HTML');
  assert.equal(parsed.exportType, 'FM_STATS_TABLE');
  assert.equal(parsed.parsedPlayers.length, 2);
  assert.equal(parsed.parsedPlayers[0].name, 'Mbey Epolo');
  assert.equal(parsed.parsedPlayers[0].goals, 5);
  assert.equal(parsed.parsedPlayers[1].assists, 2);
  assert.equal(parsed.validation.status, 'valid');
  assert.deepEqual(parsed.validation.missingRequirements, []);
  assert.equal(parsed.validation.message, null);
});

test('R239: parseFmStructuredExport returns typed validation diagnostics for missing columns and empty player rows', () => {
  const missingBoth = parseFmStructuredExport(
    'Club,Date,Competition\nKVV Zelzate,12/10/2027,League',
    'squad-export.csv',
  );
  assert.equal(missingBoth.parsedPlayers.length, 0);
  assert.equal(missingBoth.validation.status, 'missing_columns');
  assert.deepEqual(missingBoth.validation.missingRequirements, [
    'Player Name',
    'at least 3 attributes, season stats, or wages',
  ]);
  assert.deepEqual(missingBoth.validation.detectedHeaders, ['Club', 'Date', 'Competition']);
  assert.match(missingBoth.validation.message ?? '', /Missing required columns: Player Name/);

  const missingDataCols = parseFmStructuredExport(
    'Name,Pos,Club\nAlex Mercer,ST (C),KVV Zelzate',
    'names-only.csv',
  );
  assert.equal(missingDataCols.parsedPlayers.length, 0);
  assert.equal(missingDataCols.validation.status, 'missing_columns');
  assert.deepEqual(missingDataCols.validation.missingRequirements, [
    'at least 3 attributes, season stats, or wages',
  ]);

  const noPlayerRows = parseFmStructuredExport(
    'Name,Pos,Wage p/w,Pac,Sta,Pas\n,ST (C),£1,000,14,13,12',
    'empty-rows.csv',
  );
  assert.equal(noPlayerRows.parsedPlayers.length, 0);
  assert.equal(noPlayerRows.validation.status, 'no_player_rows');
  assert.deepEqual(noPlayerRows.validation.missingRequirements, ['at least 1 player row']);
  assert.match(noPlayerRows.validation.message ?? '', /no player rows were detected/i);
});

test('R262: parseWageToWeekly parses European dot/space/NBSP thousands and comma decimals with K/M suffixes', () => {
  assert.equal(parseWageToWeekly('€1.200 p/w'), 1200);
  assert.equal(parseWageToWeekly('€1 200 p/w'), 1200);
  assert.equal(parseWageToWeekly('€1\u00A0200 p/w'), 1200);
  assert.equal(parseWageToWeekly('€52,5K p/a'), 1010);
  assert.equal(parseWageToWeekly('€1,5M p/a'), 28846);
  assert.equal(parseWageToWeekly('€4.000 p/m'), 923);
  assert.equal(parseWageToWeekly('€1.250.000 p/a'), 24038);
});

test('R262: parseFmStructuredExport parses European semicolon CSV stats, comma star ratings, and ignores contract Expires for detectedDate', () => {
  const euroSemicolonCsv = [
    'Name;Pos;Mins;Av Rat;xG;xA;Hdr %;Wage p/w;Ability;Potential;Expires',
    'Koen De Vries;ST (C);1.240;7,45;1,82;0,95;64,5%;€1.200 p/w;3,5★;4,5★;30/6/2029',
    'Luc Peeters;M (C);1 080;7,12;0,45;1,30;58,0%;€52,5K p/a;3,0★;4,0★;30/6/2028',
  ].join('\n');

  const parsed = parseFmStructuredExport(euroSemicolonCsv, 'euro-stats.csv');
  assert.equal(parsed.format, 'CSV');
  assert.equal(parsed.exportType, 'FM_STATS_TABLE');
  assert.equal(parsed.parsedPlayers.length, 2);
  assert.equal(parsed.detectedDate, null);

  const koen = parsed.parsedPlayers[0];
  assert.equal(koen.minutes, 1240);
  assert.equal(koen.rating, 7.45);
  assert.equal(koen.xG, 1.82);
  assert.equal(koen.xA, 0.95);
  assert.equal(koen.hdrPct, 64.5);
  assert.equal(koen.wagePw, 1200);
  assert.equal(koen.ability, 3.5);
  assert.equal(koen.potential, 4.5);
  assert.equal(koen.expires, '30/6/2029');

  const luc = parsed.parsedPlayers[1];
  assert.equal(luc.minutes, 1080);
  assert.equal(luc.rating, 7.12);
  assert.equal(luc.wagePw, 1010);
  assert.equal(luc.ability, 3.0);
  assert.equal(luc.potential, 4.0);
});

test('R262: detectedDate is scoped to schedule Date columns or explicit non-table metadata, never player Expires', () => {
  const scheduleCsv = [
    'Date,Time,Opponent,Venue,Competition',
    '12/10/2027,15:00,KRC Genk,H,Pro League',
    '19/10/2027,19:45,Club Brugge,A,Pro League',
  ].join('\n');
  const parsedSchedule = parseFmStructuredExport(scheduleCsv, 'fixtures.csv');
  assert.equal(parsedSchedule.exportType, 'FM_SCHEDULE_TABLE');
  assert.equal(parsedSchedule.detectedDate, '19/10/2027');

  const htmlWithContractExpires = `
    <html><body>
      <table>
        <tr><th>Name</th><th>Pos</th><th>Mins</th><th>Av Rat</th><th>Expires</th></tr>
        <tr><td>Jan Peeters</td><td>D (C)</td><td>1.240</td><td>7,45</td><td>30/6/2029</td></tr>
      </table>
    </body></html>
  `;
  const parsedHtml = parseFmStructuredExport(htmlWithContractExpires, 'squad.html');
  assert.equal(parsedHtml.detectedDate, null);
  assert.equal(parsedHtml.parsedPlayers[0].expires, '30/6/2029');

  const rtfWithExplicitDateMeta = [
    'Game Date: 15/10/2027',
    '| Name | Pos | Mins | Av Rat | Exp |',
    '| Jan Peeters | D (C) | 1.240 | 7,45 | 30/6/2029 |',
  ].join('\n');
  const parsedRtf = parseFmStructuredExport(rtfWithExplicitDateMeta, 'squad.rtf');
  assert.equal(parsedRtf.detectedDate, '15/10/2027');
});

test('R262: mergeParsedPlayersIntoSquad leaves absent attributes undefined, ability/potential NaN, and personality -- on empty-squad imports', () => {
  const statsOnlyCsv = [
    'Name;Pos;Mins;Av Rat;xG;Wage p/w;Expires',
    'Bram Janssens;M (C);1.240;7,45;1,82;€1 200 p/w;30/6/2029',
  ].join('\n');

  const parsed = parseFmStructuredExport(statsOnlyCsv, 'partial-stats.csv');
  const merged = mergeParsedPlayersIntoSquad([], parsed.parsedPlayers);
  assert.equal(merged.updatedSquad.length, 1);

  const player = merged.updatedSquad[0];
  assert.equal(player.minutes, 1240);
  assert.equal(player.rating, 7.45);
  assert.equal(player.xG, 1.82);
  assert.equal(player.wagePw, 1200);
  assert.equal(player.personality, '--');
  assert.ok(Number.isNaN(player.ability));
  assert.ok(Number.isNaN(player.potential));
  assert.equal(player.attributes.pace, undefined);
  assert.equal(player.attributes.acceleration, undefined);
  assert.equal(player.attributes.stamina, undefined);
  assert.equal(player.attributes.jumpingReach, undefined);
  assert.equal(player.attributes.determination, undefined);
  assert.equal(player.attributes.passing, undefined);
  assert.equal(player.attributes.finishing, undefined);
  assert.equal(player.attributes.tackling, undefined);
  assert.equal(player.attributes.firstTouch, undefined);
  assert.equal(player.attributes.decisions, undefined);
  assert.equal(player.attributes.workRate, undefined);
  assert.equal(player.attributes.offTheBall, undefined);

  // Incremental merge onto partial player formats star rating diff without NaN★
  const starUpdate = parseFmStructuredExport(
    'Name;Pos;Ability;Potential;Pac;Sta;Pas\nBram Janssens;M (C);3,5★;4,0★;14;15;13',
    'stars-update.csv',
  );
  const updated = mergeParsedPlayersIntoSquad(merged.updatedSquad, starUpdate.parsedPlayers);
  assert.equal(updated.updatedSquad[0].ability, 3.5);
  assert.equal(updated.updatedSquad[0].potential, 4.0);
  assert.equal(updated.updatedSquad[0].attributes.pace, 14);
  assert.equal(updated.updatedSquad[0].attributes.finishing, undefined);
  const diffLines = updated.changedPlayers[0]?.changes ?? [];
  assert.ok(diffLines.some((line) => line === 'CA --→3.5★'));
  assert.ok(diffLines.every((line) => !line.includes('NaN')));
});

test('R262: downstream analysis, set pieces, mentoring, transfer audit, and Analyst context handle partial players without NaN or undefined strings', () => {
  const partialCsv = [
    'Name;Pos;Mins;Av Rat;xG;Wage p/w;Expires',
    'Bram Janssens;M (C);1.240;7,45;1,82;€1.200 p/w;30/6/2029',
    'Niels Vermeer;D (C);900;7,05;0,12;€850 p/w;30/6/2028',
    'Tom De Smet;ST (C);640;7,20;3,40;€1 100 p/w;30/6/2027',
  ].join('\n');

  const parsed = parseFmStructuredExport(partialCsv, 'euro-partial.csv');
  const { updatedSquad } = mergeParsedPlayersIntoSquad([], parsed.parsedPlayers);
  const first = updatedSquad[0];

  const analysis = analyzePlayerCard(first, updatedSquad, null, undefined, '15/10/2027');
  assert.ok(!analysis.scoutingVerdict.includes('NaN'));
  assert.ok(!analysis.scoutingVerdict.includes('undefined'));

  const cardModel = buildPlayerCardModel({
    player: first,
    analysis,
    effectiveIpRole: first.ipRole,
    effectiveOopRole: first.oopRole,
    isGoalkeeper: false,
    scoutBadges: [],
  });
  assert.ok(!cardModel.starLine.includes('NaN'));
  assert.ok(cardModel.keyGrid.every((tile) => tile.value === null));

  const setPieces = buildDynamicSetPieceRoutines(updatedSquad);
  for (const routine of setPieces.routines) {
    assert.ok(!routine.auditNote.includes('undefined'));
    for (const assignment of routine.assignments) {
      assert.ok(!assignment.player.includes('undefined'));
    }
  }

  const mentoring = buildMentoringOptimizationPlan(updatedSquad);
  const mentoringText = formatMentoringPlanForAnalyst(mentoring);
  assert.ok(!mentoringText.includes('NaN'));
  assert.ok(!mentoringText.includes('undefined'));

  const audit = buildSquadTransferAudit(updatedSquad, '15/10/2027');
  for (const advice of audit.playerAdvice) {
    assert.ok(!advice.headline.includes('NaN'));
    assert.ok(!advice.rationale.includes('NaN'));
    assert.ok(!advice.rationale.includes('undefined'));
  }

  const analystContext = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Bobby Dean',
    saveDate: '15/10/2027',
    nextFixture: 'TBD',
    leagueStandingSub: 'Pro League',
    wageSpend: '€3.150 p/w',
    balance: '€50.000',
    players: updatedSquad,
    matches: [],
    hydratedFmSave: null,
  });
  assert.ok(!analystContext.includes('NaN★'));
  assert.ok(!analystContext.includes('Pundefined'));
});

test('mapParsedPlayersToRecruitmentTargets parses text, dashed, and ISO expiry dates and rejects impossible dates', () => {
  const targets = mapParsedPlayersToRecruitmentTargets(
    [
      { name: 'Text Date Target', position: 'ST', expires: '30 Jun 2028' },
      { name: 'Dashed Date Target', position: 'CM', expires: '30-06-2028' },
      { name: 'Iso Date Target', position: 'CB', expires: '2028-06-30' },
      { name: 'Impossible Date Target', position: 'GK', expires: '31/02/2028' },
    ],
    { referenceDate: '15 Feb 2027' },
  );

  assert.equal(targets[0].contractExpiryMonths, 16);
  assert.equal(targets[1].contractExpiryMonths, 16);
  assert.equal(targets[2].contractExpiryMonths, 16);
  assert.equal(targets[3].contractExpiryMonths, 0);
});

test('R384: mergeParsedPlayersIntoSquad upserts unmatched signings with unique IDs and sequential numbers', () => {
  const existingCsvLines = [
    'Name,Pos,Age,Goals,Pac,Sta,Pas,Fin',
    ...Array.from(
      { length: 20 },
      (_, idx) => `Existing Player ${idx + 1},M (C),24,${idx},13,14,13,12`,
    ),
  ];
  const initialParsed = parseFmStructuredExport(existingCsvLines.join('\n'), 'initial-20.csv');
  const initial = mergeParsedPlayersIntoSquad([], initialParsed.parsedPlayers);
  assert.equal(initial.mode, 'initial');
  assert.equal(initial.updatedSquad.length, 20);
  assert.equal(initial.addedCount, 20);
  assert.equal(initial.replacedCount, 0);

  const midSeasonLines = [
    'Name,Pos,Age,Goals,Pac,Sta,Pas,Fin',
    ...Array.from(
      { length: 20 },
      (_, idx) => `Existing Player ${idx + 1},M (C),24,${idx + 2},13,14,13,12`,
    ),
    'New Signing One,ST (C),21,5,16,14,12,15',
    'New Signing Two,D (C),23,1,12,15,12,8',
    'New Signing Three,GK,25,0,10,13,11,5',
  ];
  const midSeasonParsed = parseFmStructuredExport(midSeasonLines.join('\n'), 'midseason-23.csv');
  const merged = mergeParsedPlayersIntoSquad(initial.updatedSquad, midSeasonParsed.parsedPlayers);

  assert.equal(merged.mode, 'merge');
  assert.equal(merged.matchedCount, 20);
  assert.equal(merged.addedCount, 3);
  assert.equal(merged.replacedCount, 0);
  assert.equal(merged.updatedSquad.length, 23);

  const ids = new Set(merged.updatedSquad.map((p) => p.id));
  assert.equal(ids.size, 23, 'All player IDs must remain unique');

  const appended = merged.updatedSquad.slice(20);
  assert.deepEqual(
    appended.map((p) => ({ name: p.name, number: p.number })),
    [
      { name: 'New Signing One', number: 21 },
      { name: 'New Signing Two', number: 22 },
      { name: 'New Signing Three', number: 23 },
    ],
  );
  assert.equal(merged.updatedSquad[0].goals, 2);

  // Re-importing the exact same squad view must not duplicate players or IDs
  const repeated = mergeParsedPlayersIntoSquad(merged.updatedSquad, midSeasonParsed.parsedPlayers);
  assert.equal(repeated.mode, 'merge');
  assert.equal(repeated.matchedCount, 23);
  assert.equal(repeated.addedCount, 0);
  assert.equal(repeated.replacedCount, 0);
  assert.equal(repeated.updatedSquad.length, 23);
  assert.equal(new Set(repeated.updatedSquad.map((p) => p.id)).size, 23);
});

test('R384: mergeParsedPlayersIntoSquad auto-replaces zero-overlap starter CSV squad with real squad', () => {
  const starterCsv = fs.readFileSync(
    path.resolve(process.cwd(), 'public/fm27-starter-squad-template.csv'),
    'utf-8',
  );
  const starterParsed = parseFmStructuredExport(starterCsv, 'fm27-starter-squad-template.csv');
  const starterSquad = mergeParsedPlayersIntoSquad([], starterParsed.parsedPlayers);
  assert.equal(starterSquad.updatedSquad.length, 3);
  assert.deepEqual(
    starterSquad.updatedSquad.map((p) => p.name),
    ['Callum Mercer', 'Tomasz Kowalski', 'Matteo Conti'],
  );

  const realClubCsv = [
    'Name,Pos,Club,Wage p/w,Pac,Sta,Pas,Fin',
    'Kobe Wouters,M (C),KVV Zelzate,"£1,200 p/w",13,15,14,11',
    'Seppe Claes,D (C),KVV Zelzate,"£950 p/w",12,14,12,8',
    'Sam Peeters,ST (C),KVV Zelzate,"£1,500 p/w",16,13,11,15',
    'Niels Vermeulen,GK,KVV Zelzate,"£800 p/w",10,12,10,5',
  ].join('\n');
  const realParsed = parseFmStructuredExport(realClubCsv, 'kvv-zelzate.csv');
  const replaced = mergeParsedPlayersIntoSquad(starterSquad.updatedSquad, realParsed.parsedPlayers);

  assert.equal(replaced.mode, 'replace');
  assert.equal(replaced.matchedCount, 0);
  assert.equal(replaced.addedCount, 4);
  assert.equal(replaced.replacedCount, 3);
  assert.deepEqual(
    replaced.updatedSquad.map((p) => p.name),
    ['Kobe Wouters', 'Seppe Claes', 'Sam Peeters', 'Niels Vermeulen'],
  );
  assert.deepEqual(
    replaced.updatedSquad.map((p) => p.number),
    [1, 2, 3, 4],
  );
});

test('R384: mergeParsedPlayersIntoSquad leaves existing squad untouched when parsedPlayers is empty', () => {
  const starterCsv = fs.readFileSync(
    path.resolve(process.cwd(), 'public/fm27-starter-squad-template.csv'),
    'utf-8',
  );
  const starterParsed = parseFmStructuredExport(starterCsv, 'fm27-starter-squad-template.csv');
  const starterSquad = mergeParsedPlayersIntoSquad([], starterParsed.parsedPlayers);
  const emptyRes = mergeParsedPlayersIntoSquad(starterSquad.updatedSquad, []);
  assert.equal(emptyRes.matchedCount, 0);
  assert.equal(emptyRes.addedCount, 0);
  assert.equal(emptyRes.replacedCount, 0);
  assert.equal(emptyRes.updatedSquad, starterSquad.updatedSquad);
});

test('R399: mapParsedPlayersToRecruitmentTargets returns 1m for valid same-month dates on/after ref and 0m for past or missing dates', () => {
  const targets = mapParsedPlayersToRecruitmentTargets(
    [
      { name: 'Zero Day Target', position: 'MC', expires: '20/06/2027' },
      { name: 'Ten Day Target', position: 'MC', expires: '30/06/2027' },
      { name: 'Fifteen Day Target', position: 'MC', expires: '05/07/2027' },
      { name: 'Sixteen Day Target', position: 'MC', expires: '06/07/2027' },
      { name: 'Past Same Month', position: 'MC', expires: '19/06/2027' },
      { name: 'Past Prior Month', position: 'MC', expires: '31/05/2027' },
      { name: 'Missing Date', position: 'MC' },
      { name: 'Unparseable Date', position: 'MC', expires: 'Unknown' },
    ],
    { referenceDate: '20/06/2027' },
  );

  const byName = Object.fromEntries(targets.map((t) => [t.name, t.contractExpiryMonths]));
  assert.equal(byName['Zero Day Target'], 1);
  assert.equal(byName['Ten Day Target'], 1);
  assert.equal(byName['Fifteen Day Target'], 1);
  assert.equal(byName['Sixteen Day Target'], 1);
  assert.equal(byName['Past Same Month'], 0);
  assert.equal(byName['Past Prior Month'], 0);
  assert.equal(byName['Missing Date'], 0);
  assert.equal(byName['Unparseable Date'], 0);
});

test('R404: parseHtmlTableRows decodes numeric decimal/hex and named currency and accented Latin entities in pure JS', () => {
  const html = `
    <html><body><table>
      <tr><th>Name</th><th>Pos</th><th>Transfer Value</th><th>Wage p/a</th><th>Mins</th><th>Av Rat</th></tr>
      <tr><td>Jos&eacute; Gim&eacute;nez</td><td>D (C)</td><td>&#163;25.0M</td><td>&euro;1.200K p/a</td><td>1,440</td><td>7.30</td></tr>
      <tr><td>&Ouml;mer Toprak &amp; Co</td><td>D (C)</td><td>&#xA3;1,500K</td><td>&#8364;52,5K p/a</td><td>900</td><td>7.05</td></tr>
      <tr><td>&pound;100 &ndash; &mdash; &#99999999;</td><td>M (C)</td><td>&amp;lt;test&amp;gt;</td><td>-</td><td>0</td><td>-</td></tr>
    </table></body></html>
  `;

  const rows = parseHtmlTableRows(html);
  assert.equal(rows[1][0], 'José Giménez');
  assert.equal(rows[1][2], '£25.0M');
  assert.equal(rows[1][3], '€1.200K p/a');
  assert.equal(rows[2][0], 'Ömer Toprak & Co');
  assert.equal(rows[2][2], '£1,500K');
  assert.equal(rows[2][3], '€52,5K p/a');
  // Single-pass decoding: &amp;lt; becomes &lt; (not <), out-of-range numeric entity stays untouched
  assert.equal(rows[3][0], '£100 – — &#99999999;');
  assert.equal(rows[3][2], '&lt;test&gt;');

  const parsed = parseFmStructuredExport(html, 'atletico-view.html');
  assert.equal(parsed.format, 'HTML');
  const gimenez = parsed.parsedPlayers[0];
  assert.equal(gimenez.name, 'José Giménez');
  assert.equal(gimenez.transferValue, 25_000_000);
  // R481: K-suffixed values parse in decimal mode (€1.200K p/a = €1,200/yr => €23/wk)
  assert.equal(gimenez.wagePw, 23);

  const existingSquad = mergeParsedPlayersIntoSquad(
    [],
    [
      {
        name: 'José Giménez',
        position: 'D (C)',
        minutes: 900,
        rating: 7.1,
        personality: 'Resolute',
        expires: '30/6/2028',
        nation: 'URU',
      },
    ],
  ).updatedSquad;

  const merged = mergeParsedPlayersIntoSquad(existingSquad, [gimenez]);
  assert.equal(merged.matchedCount, 1);
  assert.equal(merged.addedCount, 0);
  assert.equal(merged.updatedSquad[0].minutes, 1440);
  assert.equal(merged.updatedSquad[0].rating, 7.3);
  assert.equal(merged.updatedSquad[0].wagePw, 23);
});

test('R404/R481: parseWageToWeekly and parseTransferValueToAmount parse K/M values in decimal mode while preserving unsuffixed locale thousands separators', () => {
  assert.equal(parseWageToWeekly('£1,200 p/w'), 1_200);
  assert.equal(parseWageToWeekly('€1.200 p/w'), 1_200);
  assert.equal(parseWageToWeekly('£1,200K p/a'), 23);
  assert.equal(parseWageToWeekly('€1.200K p/a'), 23);
  assert.equal(parseWageToWeekly('€52,5K p/a'), 1_010);
  assert.equal(parseWageToWeekly('€1,5M p/a'), 28_846);
  assert.equal(parseWageToWeekly('£1.5M p/a'), 28_846);

  assert.equal(parseTransferValueToAmount('£1,500K'), 1_500);
  assert.equal(parseTransferValueToAmount('€1.500K'), 1_500);
  assert.equal(parseTransferValueToAmount('£25.0M'), 25_000_000);
  assert.equal(parseTransferValueToAmount('€1,5M'), 1_500_000);
  assert.equal(parseTransferValueToAmount('£1,500K - £2,500K'), 2_000);
});

test('R404: mergeParsedPlayersIntoSquad uses two-pass sibling-safe matching without overwriting unmatched siblings', () => {
  const initialSquad = mergeParsedPlayersIntoSquad(
    [],
    [
      {
        name: 'Jude Bellingham',
        position: 'AM (C)',
        minutes: 1200,
        goals: 8,
        rating: 7.4,
        personality: 'Model Citizen',
        expires: '30/6/2029',
        nation: 'ENG',
      },
      {
        name: 'Jobe Bellingham',
        position: 'M (C)',
        minutes: 600,
        goals: 2,
        rating: 6.95,
        personality: 'Driven',
        expires: '30/6/2028',
        nation: 'ENG',
      },
      {
        name: 'Jan Vertonghen',
        position: 'D (C)',
        minutes: 900,
        goals: 1,
        rating: 7.1,
        personality: 'Professional',
        expires: '30/6/2027',
        nation: 'BEL',
      },
    ],
  ).updatedSquad;

  // Partial import with only Jude Bellingham must not spill over onto Jobe Bellingham
  const judeOnly = mergeParsedPlayersIntoSquad(initialSquad, [
    { name: 'Jude Bellingham', minutes: 1500, goals: 12, rating: 7.65 },
  ]);
  assert.equal(judeOnly.matchedCount, 1);
  assert.equal(judeOnly.addedCount, 0);
  const jude = judeOnly.updatedSquad.find((p) => p.name === 'Jude Bellingham');
  const jobe = judeOnly.updatedSquad.find((p) => p.name === 'Jobe Bellingham');
  assert.equal(jude?.minutes, 1500);
  assert.equal(jude?.goals, 12);
  assert.equal(jobe?.minutes, 600);
  assert.equal(jobe?.goals, 2);
  assert.equal(jobe?.rating, 6.95);

  // Ambiguous surname-only import ("J. Bellingham") must not match either sibling,
  // while unique surname fallback ("J. Vertonghen") still resolves cleanly
  const fallbackRes = mergeParsedPlayersIntoSquad(initialSquad, [
    { name: 'J. Bellingham', minutes: 999, goals: 9 },
    { name: 'J. Vertonghen', minutes: 1080, goals: 3 },
  ]);
  assert.equal(fallbackRes.matchedCount, 1);
  assert.equal(fallbackRes.addedCount, 1);
  assert.equal(fallbackRes.updatedSquad.find((p) => p.name === 'Jude Bellingham')?.minutes, 1200);
  assert.equal(fallbackRes.updatedSquad.find((p) => p.name === 'Jobe Bellingham')?.minutes, 600);
  assert.equal(fallbackRes.updatedSquad.find((p) => p.name === 'Jan Vertonghen')?.minutes, 1080);
  assert.equal(fallbackRes.updatedSquad.find((p) => p.name === 'Jan Vertonghen')?.goals, 3);

  // Multiple remaining import rows sharing a unique squad surname must not mismerge
  const multiRemaining = mergeParsedPlayersIntoSquad(initialSquad, [
    { name: 'Jude Bellingham', minutes: 1300 },
    { name: 'A. Vertonghen', minutes: 500 },
    { name: 'B. Vertonghen', minutes: 700 },
  ]);
  assert.equal(multiRemaining.matchedCount, 1);
  assert.equal(multiRemaining.addedCount, 2);
  assert.equal(multiRemaining.updatedSquad.find((p) => p.name === 'Jan Vertonghen')?.minutes, 900);
});

test('R404: placeholder values (-, —, N/A) are filtered on parse and never overwrite valid squad metadata on merge', () => {
  const csv = [
    'Name,Pos,Apps,Mins,Av Rat,Personality,Expires,Nat',
    'Jude Bellingham,-,—,1500,7.55,N/A,-,—',
  ].join('\n');

  const parsed = parseFmStructuredExport(csv, 'placeholders.csv');
  assert.equal(parsed.parsedPlayers.length, 1);
  const delta = parsed.parsedPlayers[0];
  assert.equal(delta.position, undefined);
  assert.equal(delta.apps, undefined);
  assert.equal(delta.personality, undefined);
  assert.equal(delta.expires, undefined);
  assert.equal(delta.nation, undefined);
  assert.equal(delta.minutes, 1500);
  assert.equal(delta.rating, 7.55);

  const existingSquad = mergeParsedPlayersIntoSquad(
    [],
    [
      {
        name: 'Jude Bellingham',
        position: 'AM (C)',
        apps: '18 (2)',
        minutes: 1200,
        rating: 7.4,
        personality: 'Model Citizen',
        expires: '30/6/2029',
        nation: 'ENG',
      },
    ],
  ).updatedSquad;

  // Test both parsed delta and direct placeholder delta passed to mergeParsedPlayersIntoSquad
  const merged = mergeParsedPlayersIntoSquad(existingSquad, [
    {
      name: 'Jude Bellingham',
      position: '-',
      apps: '—',
      minutes: 1500,
      personality: 'N/A',
      expires: '-',
      nation: '—',
    },
  ]);
  assert.equal(merged.matchedCount, 1);
  const updated = merged.updatedSquad[0];
  assert.equal(updated.minutes, 1500);
  assert.equal(updated.position, 'AM (C)');
  assert.equal(updated.apps, '18 (2)');
  assert.equal(updated.personality, 'Model Citizen');
  assert.equal(updated.expires, '30/6/2029');
  assert.equal(updated.nation, 'ENG');
});

test('R404: Hdrs W/90 is never mapped into hdrPct while Hdr % continues to parse normally', () => {
  const per90Csv = ['Name,Pos,Mins,Av Rat,Hdrs W/90', 'Virgil van Dijk,D (C),1800,7.45,4.2'].join(
    '\n',
  );
  const parsedPer90 = parseFmStructuredExport(per90Csv, 'aerial-per90.csv');
  assert.equal(parsedPer90.parsedPlayers.length, 1);
  assert.equal(parsedPer90.parsedPlayers[0].hdrPct, undefined);

  const pctCsv = [
    'Name,Pos,Mins,Av Rat,Hdrs W/90,Hdr %',
    'Virgil van Dijk,D (C),1800,7.45,4.2,78.5%',
  ].join('\n');
  const parsedPct = parseFmStructuredExport(pctCsv, 'aerial-pct.csv');
  assert.equal(parsedPct.parsedPlayers.length, 1);
  assert.equal(parsedPct.parsedPlayers[0].hdrPct, 78.5);
});

test('R470: parseHtmlTableRows and toNumber fast paths preserve nested HTML, entities, NBSP, and European thousands separator parity', () => {
  const html = [
    '<table>',
    '  <tr><th>Name</th><th>Pos</th><th>Age</th><th>Mins</th><th>Av Rat</th><th>Pac</th><th>Acc</th><th>Fin</th></tr>',
    '  <tr>',
    '    <td><span><b>Ren&eacute;</b>&nbsp;&nbsp;M&#252;ller &amp; &#x00C9;ric</span></td>',
    '    <td>ST (C)</td>',
    '    <td>24</td>',
    '    <td>1.200</td>',
    '    <td>7.15</td>',
    '    <td>16</td>',
    '    <td>15</td>',
    '    <td>-</td>',
    '  </tr>',
    '  <tr>',
    '    <td>&nbsp;Plain   Name&nbsp;</td>',
    '    <td>M (C)</td>',
    '    <td>19</td>',
    '    <td>850</td>',
    '    <td>1.200</td>',
    '    <td>9</td>',
    '    <td>11</td>',
    '    <td>—</td>',
    '  </tr>',
    '</table>',
  ].join('\n');

  const rows = parseHtmlTableRows(html);
  assert.equal(rows.length, 3);
  assert.equal(rows[1][0], 'René Müller & Éric');
  assert.equal(rows[2][0], 'Plain Name');

  const parsed = parseFmStructuredExport(html, 'r470-fast-path.html');
  assert.equal(parsed.parsedPlayers.length, 2);

  const first = parsed.parsedPlayers[0];
  assert.equal(first.name, 'René Müller & Éric');
  assert.equal(first.age, 24);
  assert.equal(first.minutes, 1200, '"1.200" in integer Mins column must parse as 1200');
  assert.equal(first.rating, 7.15);
  assert.equal(first.attributes?.pace, 16);
  assert.equal(first.attributes?.acceleration, 15);
  assert.equal(first.attributes?.finishing, undefined);

  const second = parsed.parsedPlayers[1];
  assert.equal(second.name, 'Plain Name');
  assert.equal(second.age, 19);
  assert.equal(second.minutes, 850);
  assert.equal(second.rating, 1.2, '"1.200" in decimal Av Rat column must parse as 1.2');
  assert.equal(second.attributes?.pace, 9);
  assert.equal(second.attributes?.acceleration, 11);
  assert.equal(second.attributes?.finishing, undefined);
});

test('R481: parseTransferValueToAmount and parseWageToWeekly parse 3-decimal suffixed currency values accurately while preserving unsuffixed locale separators', () => {
  // 3-decimal suffixed values must be treated as decimals, never thousands separators
  assert.equal(parseTransferValueToAmount('£1.250M'), 1_250_000);
  assert.equal(parseTransferValueToAmount('€1,250M'), 1_250_000);
  assert.equal(parseTransferValueToAmount('£1.250M - £2.500M'), 1_875_000);
  assert.equal(parseWageToWeekly('£1.500K p/w'), 1_500);
  assert.equal(parseWageToWeekly('€1,500K p/w'), 1_500);
  assert.equal(parseWageToWeekly('£1.040M p/a'), 20_000);

  // Unsuffixed locale thousands separators remain integers
  assert.equal(parseWageToWeekly('£1,200 p/w'), 1_200);
  assert.equal(parseWageToWeekly('€1.200 p/w'), 1_200);
  assert.equal(parseTransferValueToAmount('£1,200'), 1_200);
  assert.equal(parseTransferValueToAmount('€1.200'), 1_200);
});

test('R864: detects export currency symbols across EUR HTML, USD CSV, value-only, mixed-currency, ISO-code, and symbol-less exports and grounds analyst context with zero GBP fallback', () => {
  // 1) Bundesliga EUR HTML export
  const eurHtml = [
    '<table>',
    '  <tr><th>Name</th><th>Club</th><th>Pos</th><th>Age</th><th>Wage</th><th>Transfer Value</th><th>Pac</th><th>Sta</th><th>Pas</th></tr>',
    '  <tr><td>Lukas Weber</td><td>SC Freiburg</td><td>ST (C)</td><td>24</td><td>€25,000 p/w</td><td>€8.5M</td><td>15</td><td>14</td><td>13</td></tr>',
    '  <tr><td>Jonas Brandt</td><td>SC Freiburg</td><td>M (C)</td><td>26</td><td>€18,000 p/w</td><td>€6.0M</td><td>13</td><td>15</td><td>16</td></tr>',
    '</table>',
  ].join('\n');
  const parsedEur = parseFmStructuredExport(eurHtml, 'freiburg-squad.html');
  assert.equal(parsedEur.detectedCurrencySymbol, '€');
  assert.equal(parsedEur.hasWagesSynced, true);

  const eurMerged = mergeParsedPlayersIntoSquad([], parsedEur.parsedPlayers);
  const eurContext = buildLiveTacticalAnalystContext({
    clubName: parsedEur.detectedClubName ?? 'SC Freiburg',
    managerName: 'Manager',
    saveDate: '15/09/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    currencySymbol: parsedEur.detectedCurrencySymbol ?? undefined,
    players: eurMerged.updatedSquad,
    matches: [],
    hydratedFmSave: null,
  });
  assert.ok(eurContext.includes('€'), 'EUR export analyst context must emit €');
  assert.ok(!eurContext.includes('£'), 'EUR export analyst context must emit zero £ fallback');

  // 2) MLS USD CSV export
  const usdCsv = [
    'Name,Club,Pos,Age,Wage,Transfer Value,Pac,Sta,Pas',
    'Diego Ramirez,LAFC,ST (C),25,"$15,000 p/w",$4.2M,16,14,12',
    'Tyler Brooks,LAFC,D (C),27,"$12,000 p/w",$2.8M,13,15,13',
  ].join('\n');
  const parsedUsd = parseFmStructuredExport(usdCsv, 'lafc-squad.csv');
  assert.equal(parsedUsd.detectedCurrencySymbol, '$');

  const usdMerged = mergeParsedPlayersIntoSquad([], parsedUsd.parsedPlayers);
  const usdContext = buildLiveTacticalAnalystContext({
    clubName: parsedUsd.detectedClubName ?? 'LAFC',
    managerName: 'Manager',
    saveDate: '15/09/2027',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    currencySymbol: parsedUsd.detectedCurrencySymbol ?? undefined,
    players: usdMerged.updatedSquad,
    matches: [],
    hydratedFmSave: null,
  });
  assert.ok(usdContext.includes('$'), 'USD export analyst context must emit $');
  assert.ok(!usdContext.includes('£'), 'USD export analyst context must emit zero £ fallback');

  // 3) Value-only export without Wage column
  const valueOnlyCsv = [
    'Name,Club,Pos,Age,Transfer Value,Pac,Sta,Pas',
    'Marco Rossi,Bologna,M (C),23,€12.5M,14,15,15',
    'Luca Bianchi,Bologna,D (C),26,€9.0M,13,14,12',
  ].join('\n');
  const parsedValueOnly = parseFmStructuredExport(valueOnlyCsv, 'bologna-values.csv');
  assert.equal(parsedValueOnly.detectedCurrencySymbol, '€');
  assert.equal(parsedValueOnly.hasWagesSynced, false);

  // 4) Mixed-currency export picks most frequent symbol
  const mixedCsv = [
    'Name,Pos,Wage,Transfer Value',
    'Player A,ST,"€10,000 p/w",€2.0M',
    'Player B,CM,"€12,000 p/w",€3.0M',
    'Player C,CB,"£5,000 p/w",£1.0M',
  ].join('\n');
  assert.equal(parseFmStructuredExport(mixedCsv, 'mixed.csv').detectedCurrencySymbol, '€');

  // 5) ISO codes without symbols
  const isoCsv = ['Name,Pos,Wage,Transfer Value', 'Player ISO,ST,USD 10000 p/w,USD 2.5M'].join(
    '\n',
  );
  assert.equal(parseFmStructuredExport(isoCsv, 'iso-usd.csv').detectedCurrencySymbol, '$');

  // 6) Symbol-less export returns null
  const symbolLessCsv = ['Name,Pos,Age,Pac,Sta,Pas', 'Plain Player,CM,22,14,15,13'].join('\n');
  assert.equal(
    parseFmStructuredExport(symbolLessCsv, 'no-currency.csv').detectedCurrencySymbol,
    null,
  );
});

test('R905: strips raw 1-200 and negative PA columns from headers, rawPreviewLines, and promptContext across CSV, HTML, RTF, and all export types while preserving star columns', () => {
  // 1) Attributes CSV with raw 1-200 CA and PA
  const rawCsv = [
    'Name,Pos,Age,CA,PA,Pac,Sta,Pas',
    'Bukayo Saka,AM (R),25,172,184,16,15,15',
    'Martin Odegaard,M (C),27,168,182,14,16,18',
  ].join('\n');
  const parsedCsv = parseFmStructuredExport(rawCsv, 'squad-ca-pa.csv');
  assert.equal(parsedCsv.exportType, 'FM_ATTRIBUTES_TABLE');
  assert.equal(parsedCsv.headers.includes('CA'), false);
  assert.equal(parsedCsv.headers.includes('PA'), false);
  assert.ok(parsedCsv.headers.includes('Pac'));
  for (const leaked of ['172', '184', '168', '182']) {
    assert.equal(parsedCsv.promptContext.includes(leaked), false);
    assert.equal(parsedCsv.rawPreviewLines.join('\n').includes(leaked), false);
  }
  assert.ok(parsedCsv.promptContext.includes('Bukayo Saka'));

  // 2) Stats HTML with negative PA range values (-9, -8.5)
  const negPaHtml = `
    <table>
      <tr><th>Name</th><th>Pos</th><th>Av Rat</th><th>Minutes</th><th>Potential Ability</th><th>Ability</th></tr>
      <tr><td>Ethan Nwaneri</td><td>AM (C)</td><td>7.35</td><td>1420</td><td>-9</td><td>3.5</td></tr>
      <tr><td>Myles Lewis-Skelly</td><td>D (L)</td><td>7.18</td><td>1280</td><td>-8.5</td><td>3.0</td></tr>
    </table>
  `;
  const parsedHtml = parseFmStructuredExport(negPaHtml, 'youth-stats.html');
  assert.equal(parsedHtml.exportType, 'FM_STATS_TABLE');
  assert.equal(parsedHtml.headers.includes('Potential Ability'), false);
  assert.equal(parsedHtml.headers.includes('Ability'), true);
  assert.equal(parsedHtml.parsedPlayers[0].ability, 3.5);
  assert.equal(parsedHtml.parsedPlayers[0].potential, undefined);
  assert.equal(parsedHtml.promptContext.includes('-9'), false);
  assert.equal(parsedHtml.promptContext.includes('-8.5'), false);
  assert.ok(parsedHtml.promptContext.includes('3.5'));

  // 3) Generic RTF pipe export with CA/PA slash column
  const rtfGeneric = [
    '| Player | Club | CA/PA | Notes |',
    '| --- | --- | --- | --- |',
    '| Wonderkid A | Arsenal | 145/175 | High upside |',
    '| Wonderkid B | Arsenal | 120/-10 | U19 standout |',
  ].join('\n');
  const parsedRtf = parseFmStructuredExport(rtfGeneric, 'shortlist-notes.rtf');
  assert.equal(parsedRtf.exportType, 'FM_GENERIC_TABLE');
  assert.equal(parsedRtf.headers.includes('CA/PA'), false);
  assert.equal(parsedRtf.promptContext.includes('145/175'), false);
  assert.equal(parsedRtf.promptContext.includes('120/-10'), false);
  assert.ok(parsedRtf.promptContext.includes('High upside'));

  // 4) Schedule CSV with an accidental raw Potential column
  const scheduleCsv = [
    'Date,Opponent,Venue,Potential',
    '12/09/2027,Chelsea,H,175',
    '19/09/2027,Liverpool,A,180',
  ].join('\n');
  const parsedSchedule = parseFmStructuredExport(scheduleCsv, 'fixtures.csv');
  assert.equal(parsedSchedule.exportType, 'FM_SCHEDULE_TABLE');
  assert.equal(parsedSchedule.headers.includes('Potential'), false);
  assert.equal(parsedSchedule.promptContext.includes('175'), false);
  assert.equal(parsedSchedule.promptContext.includes('180'), false);
  assert.ok(parsedSchedule.promptContext.includes('Chelsea'));

  // 5) Valid 0.5-5.0 star rating CSV stays completely intact in headers, parsedPlayers, and promptContext
  const starCsv = [
    'Name,Pos,Ability,Potential,Pac,Sta,Pas',
    'Bukayo Saka,AM (R),4.5,5.0,16,15,15',
  ].join('\n');
  const parsedStars = parseFmStructuredExport(starCsv, 'stars-only.csv');
  assert.equal(parsedStars.headers.includes('Ability'), true);
  assert.equal(parsedStars.headers.includes('Potential'), true);
  assert.equal(parsedStars.parsedPlayers[0].ability, 4.5);
  assert.equal(parsedStars.parsedPlayers[0].potential, 5.0);
  assert.ok(parsedStars.promptContext.includes('4.5'));
  assert.ok(parsedStars.promptContext.includes('5.0'));
});
