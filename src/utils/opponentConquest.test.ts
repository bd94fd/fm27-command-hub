/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { MatchLogEntry } from '../types/fm27';
import {
  buildOpponentConquestSummary,
  filterOpponentConquestRows,
  formatOpponentHomeAwayLabel,
  matchesOpponentFilter,
  normalizeOpponentName,
  sortOpponentConquestRows,
} from './opponentConquest';

function makeMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: overrides.id ?? 'm-1',
    eventNumber: overrides.eventNumber ?? 1,
    date: overrides.date ?? '15/08/2026',
    competition: overrides.competition ?? 'Belgian First Division B',
    opponent: overrides.opponent ?? 'KVK Tienen',
    venue: overrides.venue ?? 'H',
    result: overrides.result ?? 'W',
    score: overrides.score ?? '2 - 0',
    xGFor: 1.8,
    xGAgainst: 0.6,
    possession: 55,
    shotsFor: '14',
    shotsAgainst: '7',
    cccFor: 2,
    cccAgainst: 0,
    passCompletion: 84,
    goalTimeline: '',
    potm: '',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

describe('opponentConquest selector (R800)', () => {
  test('returns clean empty summary when no matches are provided', () => {
    const summary = buildOpponentConquestSummary([]);
    assert.equal(summary.totalMatches, 0);
    assert.equal(summary.totalOpponents, 0);
    assert.equal(summary.beatenCount, 0);
    assert.equal(summary.unbeatenCount, 0);
    assert.equal(summary.awayConqueredCount, 0);
    assert.equal(summary.nemesis, null);
    assert.equal(summary.longestUnbeatenStreak, 0);
    assert.equal(summary.longestWinlessStreak, 0);
    assert.deepEqual(summary.rows, []);
  });

  test('normalizes opponent names with whitespace and casing differences and matches filter', () => {
    assert.equal(normalizeOpponentName('  Club   NXT  '), 'club nxt');
    assert.equal(normalizeOpponentName(null), '');
    assert.equal(normalizeOpponentName(undefined), '');
    assert.equal(matchesOpponentFilter({ opponent: 'Club NXT' }, null), true);
    assert.equal(matchesOpponentFilter({ opponent: '  club   nxt ' }, 'club nxt'), true);
    assert.equal(matchesOpponentFilter({ opponent: 'KVK Tienen' }, 'club nxt'), false);

    const summary = buildOpponentConquestSummary([
      makeMatch({
        id: 'm-1',
        date: '10/08/2026',
        opponent: '  KVK   Tienen ',
        venue: 'H',
        result: 'W',
        score: '2 - 0',
      }),
      makeMatch({
        id: 'm-2',
        date: '20/11/2026',
        opponent: 'kvk tienen',
        venue: 'A',
        result: 'W',
        score: '3 - 1',
      }),
      makeMatch({
        id: 'm-blank',
        date: '25/11/2026',
        opponent: '   ',
        venue: 'H',
        result: 'D',
        score: '0 - 0',
      }),
    ]);

    assert.equal(summary.totalMatches, 3);
    assert.equal(summary.totalOpponents, 1);
    assert.equal(summary.beatenCount, 1);
    assert.equal(summary.unbeatenCount, 0);
    assert.equal(summary.awayConqueredCount, 1);
    assert.equal(summary.rows[0]?.normalizedKey, 'kvk tienen');
    assert.equal(summary.rows[0]?.opponent, 'kvk tienen');
    assert.equal(summary.rows[0]?.played, 2);
    assert.equal(summary.rows[0]?.wins, 2);
    assert.equal(summary.rows[0]?.goalsFor, 5);
    assert.equal(summary.rows[0]?.goalsAgainst, 1);
    assert.equal(summary.rows[0]?.goalDiff, 4);
    assert.equal(summary.rows[0]?.ppg, 3);
    assert.equal(summary.rows[0]?.homeConquered, true);
    assert.equal(summary.rows[0]?.awayConquered, true);
    assert.equal(summary.rows[0]?.lastFacedDate, '20/11/2026');
  });

  test('computes Home/Away conquest flags and formatted venue labels accurately', () => {
    const summary = buildOpponentConquestSummary([
      // Home conquered only
      makeMatch({
        id: 'm-1',
        date: '10/08/2026',
        opponent: 'Royal Knokke FC',
        venue: 'H',
        result: 'W',
        score: '3 - 1',
      }),
      makeMatch({
        id: 'm-2',
        date: '15/01/2027',
        opponent: 'Royal Knokke FC',
        venue: 'A',
        result: 'D',
        score: '1 - 1',
      }),
      // Away conquered only
      makeMatch({
        id: 'm-3',
        date: '20/08/2026',
        opponent: 'R. Francs Borains',
        venue: 'H',
        result: 'L',
        score: '0 - 1',
      }),
      makeMatch({
        id: 'm-4',
        date: '20/01/2027',
        opponent: 'R. Francs Borains',
        venue: 'A',
        result: 'W',
        score: '2 - 0',
      }),
      // Unbeaten (0 wins)
      makeMatch({
        id: 'm-5',
        date: '25/08/2026',
        opponent: 'Olympic Charleroi',
        venue: 'H',
        result: 'D',
        score: '1 - 1',
      }),
      makeMatch({
        id: 'm-6',
        date: '25/01/2027',
        opponent: 'Olympic Charleroi',
        venue: 'A',
        result: 'D',
        score: '0 - 0',
      }),
    ]);

    const knokke = summary.rows.find((r) => r.opponent === 'Royal Knokke FC');
    const borains = summary.rows.find((r) => r.opponent === 'R. Francs Borains');
    const charleroi = summary.rows.find((r) => r.opponent === 'Olympic Charleroi');

    assert.ok(knokke);
    assert.equal(knokke.status, 'beaten');
    assert.equal(knokke.homeConquered, true);
    assert.equal(knokke.awayConquered, false);
    assert.equal(formatOpponentHomeAwayLabel(knokke), 'H: Conquered · A: Pending');

    assert.ok(borains);
    assert.equal(borains.status, 'beaten');
    assert.equal(borains.homeConquered, false);
    assert.equal(borains.awayConquered, true);
    assert.equal(formatOpponentHomeAwayLabel(borains), 'H: Pending · A: Conquered');

    assert.ok(charleroi);
    assert.equal(charleroi.status, 'unbeaten');
    assert.equal(charleroi.homeConquered, false);
    assert.equal(charleroi.awayConquered, false);
    assert.equal(formatOpponentHomeAwayLabel(charleroi), 'H: 0W · A: 0W');
  });

  test('identifies Nemesis only at 2+ winless meetings and tie-breaks by meetings then worst GD', () => {
    // Only 1 winless meeting -> no Nemesis
    const singleLoss = buildOpponentConquestSummary([
      makeMatch({
        id: 'single-1',
        date: '10/08/2026',
        opponent: 'Single Bogey',
        result: 'L',
        score: '0 - 4',
      }),
    ]);
    assert.equal(singleLoss.nemesis, null);

    // Multiple candidates: Club NXT (3 meetings, -2 GD) vs Anderlecht B (3 meetings, -5 GD) vs Genk B (2 meetings, -8 GD)
    const summary = buildOpponentConquestSummary([
      makeMatch({
        id: 'g1',
        date: '01/08/2026',
        opponent: 'Genk B',
        result: 'L',
        score: '0 - 4',
      }),
      makeMatch({
        id: 'g2',
        date: '08/08/2026',
        opponent: 'Genk B',
        result: 'L',
        score: '0 - 4',
      }),
      makeMatch({
        id: 'c1',
        date: '15/08/2026',
        opponent: 'Club NXT',
        result: 'D',
        score: '1 - 1',
      }),
      makeMatch({
        id: 'c2',
        date: '22/08/2026',
        opponent: 'Club NXT',
        result: 'L',
        score: '0 - 1',
      }),
      makeMatch({
        id: 'c3',
        date: '29/08/2026',
        opponent: 'Club NXT',
        result: 'L',
        score: '1 - 2',
      }),
      makeMatch({
        id: 'a1',
        date: '05/09/2026',
        opponent: 'Anderlecht B',
        result: 'L',
        score: '0 - 2',
      }),
      makeMatch({
        id: 'a2',
        date: '12/09/2026',
        opponent: 'Anderlecht B',
        result: 'L',
        score: '0 - 2',
      }),
      makeMatch({
        id: 'a3',
        date: '19/09/2026',
        opponent: 'Anderlecht B',
        result: 'L',
        score: '0 - 1',
      }),
    ]);

    assert.ok(summary.nemesis);
    assert.equal(summary.nemesis.opponent, 'Anderlecht B');
    assert.equal(summary.nemesis.played, 3);
    assert.equal(summary.nemesis.goalDiff, -5);
  });

  test('computes club-wide longest unbeaten and winless streaks from chronologically sorted matches', () => {
    // Provide matches intentionally out of chronological order
    const matches: MatchLogEntry[] = [
      makeMatch({ id: 'm5', date: '05/09/2026', opponent: 'Club E', result: 'L', score: '0 - 1' }),
      makeMatch({ id: 'm2', date: '15/08/2026', opponent: 'Club B', result: 'D', score: '1 - 1' }),
      makeMatch({ id: 'm1', date: '08/08/2026', opponent: 'Club A', result: 'W', score: '2 - 0' }),
      makeMatch({ id: 'm4', date: '29/08/2026', opponent: 'Club D', result: 'D', score: '0 - 0' }),
      makeMatch({ id: 'm3', date: '22/08/2026', opponent: 'Club C', result: 'W', score: '3 - 1' }),
      makeMatch({ id: 'm6', date: '12/09/2026', opponent: 'Club F', result: 'D', score: '2 - 2' }),
      makeMatch({ id: 'm7', date: '19/09/2026', opponent: 'Club G', result: 'L', score: '1 - 2' }),
    ];
    // Chronological sequence: W, D, W, D, L, D, L
    // Longest unbeaten (W/D): 4 (m1..m4)
    // Longest winless (D/L): 4 (m4..m7)
    const summary = buildOpponentConquestSummary(matches);
    assert.equal(summary.longestUnbeatenStreak, 4);
    assert.equal(summary.longestWinlessStreak, 4);
  });

  test('filters and sorts opponent rows deterministically across all 7 columns', () => {
    const summary = buildOpponentConquestSummary([
      makeMatch({
        id: '1',
        date: '01/08/2026',
        opponent: 'Alpha FC',
        venue: 'H',
        result: 'W',
        score: '4 - 0',
      }),
      makeMatch({
        id: '2',
        date: '08/08/2026',
        opponent: 'Alpha FC',
        venue: 'A',
        result: 'W',
        score: '2 - 0',
      }),
      makeMatch({
        id: '3',
        date: '15/08/2026',
        opponent: 'Beta United',
        venue: 'H',
        result: 'W',
        score: '1 - 0',
      }),
      makeMatch({
        id: '4',
        date: '22/08/2026',
        opponent: 'Gamma SC',
        venue: 'A',
        result: 'L',
        score: '0 - 3',
      }),
      makeMatch({
        id: '5',
        date: '29/08/2026',
        opponent: 'Gamma SC',
        venue: 'H',
        result: 'D',
        score: '1 - 1',
      }),
      makeMatch({
        id: '6',
        date: '05/09/2026',
        opponent: 'Gamma SC',
        venue: 'A',
        result: 'L',
        score: '0 - 2',
      }),
    ]);

    assert.equal(filterOpponentConquestRows(summary.rows, 'all').length, 3);
    assert.equal(filterOpponentConquestRows(summary.rows, 'beaten').length, 2);
    assert.equal(filterOpponentConquestRows(summary.rows, 'unbeaten').length, 1);
    assert.equal(filterOpponentConquestRows(summary.rows, 'away_conquered').length, 1);

    assert.deepEqual(
      sortOpponentConquestRows(summary.rows, 'opponent', 'asc').map((r) => r.opponent),
      ['Alpha FC', 'Beta United', 'Gamma SC'],
    );
    assert.deepEqual(
      sortOpponentConquestRows(summary.rows, 'opponent', 'desc').map((r) => r.opponent),
      ['Gamma SC', 'Beta United', 'Alpha FC'],
    );
    assert.deepEqual(
      sortOpponentConquestRows(summary.rows, 'status', 'asc').map((r) => r.opponent),
      ['Gamma SC', 'Alpha FC', 'Beta United'],
    );
    assert.deepEqual(
      sortOpponentConquestRows(summary.rows, 'homeAway', 'desc').map((r) => r.opponent),
      ['Alpha FC', 'Beta United', 'Gamma SC'],
    );
    assert.deepEqual(
      sortOpponentConquestRows(summary.rows, 'played', 'desc').map((r) => r.opponent),
      ['Gamma SC', 'Alpha FC', 'Beta United'],
    );
    assert.deepEqual(
      sortOpponentConquestRows(summary.rows, 'wdl', 'desc').map((r) => r.opponent),
      ['Alpha FC', 'Beta United', 'Gamma SC'],
    );
    assert.deepEqual(
      sortOpponentConquestRows(summary.rows, 'goalDiff', 'asc').map((r) => r.opponent),
      ['Gamma SC', 'Beta United', 'Alpha FC'],
    );
    assert.deepEqual(
      sortOpponentConquestRows(summary.rows, 'ppg', 'desc').map((r) => r.opponent),
      ['Alpha FC', 'Beta United', 'Gamma SC'],
    );
  });
});
