import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseFmStructuredExport,
  mergeParsedPlayersIntoSquad,
  parseWageToWeekly,
} from './fmFileImporter';
import { SQUAD_PLAYERS } from '../data/squadData';
import { IP_ROLE_NAMES, OOP_ROLE_NAMES } from './fm27RoleMatcher';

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
