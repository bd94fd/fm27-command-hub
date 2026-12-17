import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { MatchLogEntry } from '../types/fm27';
import {
  buildRollingXgTrend,
  formatRollingXgTrendSummary,
  MIN_ROLLING_XG_MATCHES,
} from './rollingXgTrend';

function makeMatch(
  overrides: Partial<MatchLogEntry> & { id: string; opponent: string },
): MatchLogEntry {
  return {
    eventNumber: 1,
    date: '2026-09-01',
    competition: 'Belgian 1st Division',
    venue: 'H',
    result: 'W',
    score: '2-1',
    xGFor: 1.6,
    xGAgainst: 0.9,
    possession: 54,
    shotsFor: '14',
    shotsAgainst: '8',
    cccFor: 2,
    cccAgainst: 1,
    passCompletion: 82,
    goalTimeline: '',
    potm: '',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

describe('rollingXgTrend (R116)', () => {
  it('excludes friendlies and matches with missing xG while enforcing minimum sample size', () => {
    const matches: MatchLogEntry[] = [
      makeMatch({
        id: 'f1',
        opponent: 'Preseason XI',
        competition: 'Friendly',
        xGFor: 3.5,
        xGAgainst: 0.2,
      }),
      makeMatch({ id: 'm1', opponent: 'Club A', xGFor: 1.4, xGAgainst: 1.0 }),
      makeMatch({ id: 'm2', opponent: 'Club B', xGFor: null, xGAgainst: 1.2 }),
      makeMatch({ id: 'm3', opponent: 'Club C', xGFor: 1.8, xGAgainst: 0.8 }),
    ];

    const model = buildRollingXgTrend(matches);
    assert.equal(model.hasEnoughData, false);
    assert.equal(model.totalCompetitiveWithXg, 2);
    assert.equal(model.minMatchesRequired, MIN_ROLLING_XG_MATCHES);
    assert.equal(formatRollingXgTrendSummary(matches), null);
  });

  it('computes accurate 5-match rolling averages and detects an improving tactical trend', () => {
    const matches: MatchLogEntry[] = [
      makeMatch({ id: 'm1', opponent: 'Team 1', xGFor: 0.8, xGAgainst: 1.6 }),
      makeMatch({ id: 'm2', opponent: 'Team 2', xGFor: 1.0, xGAgainst: 1.5 }),
      makeMatch({ id: 'm3', opponent: 'Team 3', xGFor: 1.1, xGAgainst: 1.4 }),
      makeMatch({ id: 'm4', opponent: 'Team 4', xGFor: 1.2, xGAgainst: 1.3 }),
      makeMatch({ id: 'm5', opponent: 'Team 5', xGFor: 1.4, xGAgainst: 1.2 }),
      makeMatch({ id: 'm6', opponent: 'Team 6', xGFor: 2.0, xGAgainst: 0.7 }),
      makeMatch({ id: 'm7', opponent: 'Team 7', xGFor: 2.2, xGAgainst: 0.6 }),
      makeMatch({ id: 'm8', opponent: 'Team 8', xGFor: 2.4, xGAgainst: 0.5 }),
    ];

    const model = buildRollingXgTrend(matches, 5);
    assert.equal(model.hasEnoughData, true);
    assert.equal(model.points.length, 8);
    assert.equal(model.points[4].rollingXgFor, 1.1);
    assert.equal(model.points[4].rollingXgAgainst, 1.4);
    assert.equal(model.points[4].windowCount, 5);

    // Latest 5: m4..m8 -> xGFor (1.2+1.4+2.0+2.2+2.4)/5 = 1.84; xGAgainst (1.3+1.2+0.7+0.6+0.5)/5 = 0.86
    assert.equal(model.latest?.rollingXgFor, 1.84);
    assert.equal(model.latest?.rollingXgAgainst, 0.86);
    assert.equal(model.latest?.rollingXgDiff, 0.98);
    assert.equal(model.direction, 'improving');
    assert.match(model.verdict, /Chance creation rising/);
    assert.match(model.verdict, /rest defence tightening/);

    const analystLine = formatRollingXgTrendSummary(matches, 5);
    assert.ok(analystLine?.startsWith('Rolling xG Trend:'));
    assert.ok(analystLine?.includes('1.84 xG vs 0.86 xGA'));
  });

  it('detects a declining trend when xG For drops and xG Against rises', () => {
    const matches: MatchLogEntry[] = [
      makeMatch({ id: 'm1', opponent: 'A', xGFor: 2.2, xGAgainst: 0.6 }),
      makeMatch({ id: 'm2', opponent: 'B', xGFor: 2.0, xGAgainst: 0.7 }),
      makeMatch({ id: 'm3', opponent: 'C', xGFor: 1.9, xGAgainst: 0.8 }),
      makeMatch({ id: 'm4', opponent: 'D', xGFor: 0.9, xGAgainst: 1.7 }),
      makeMatch({ id: 'm5', opponent: 'E', xGFor: 0.7, xGAgainst: 1.9 }),
      makeMatch({ id: 'm6', opponent: 'F', xGFor: 0.6, xGAgainst: 2.1 }),
    ];

    const model = buildRollingXgTrend(matches, 5);
    assert.equal(model.direction, 'declining');
    assert.match(model.verdict, /Chance creation dipping/);
    assert.match(model.verdict, /rest defence leaking/);
  });

  it('includes friendlies when includeFriendlies is true while keeping formatRollingXgTrendSummary competitive-only (R240)', () => {
    const friendlies: MatchLogEntry[] = [
      makeMatch({
        id: 'f1',
        opponent: 'Preseason A',
        competition: 'Friendly',
        xGFor: 1.5,
        xGAgainst: 0.7,
      }),
      makeMatch({
        id: 'f2',
        opponent: 'Preseason B',
        competition: 'Friendly',
        xGFor: 2.0,
        xGAgainst: 0.6,
      }),
      makeMatch({
        id: 'f3',
        opponent: 'Preseason C',
        competition: 'Friendly',
        xGFor: 2.5,
        xGAgainst: 0.5,
      }),
    ];

    // Default remains competitive-only (and Analyst summary stays null)
    const competitiveOnly = buildRollingXgTrend(friendlies, 5);
    assert.equal(competitiveOnly.hasEnoughData, false);
    assert.equal(competitiveOnly.totalCompetitiveWithXg, 0);
    assert.match(competitiveOnly.verdict, /competitive matches/);
    assert.equal(formatRollingXgTrendSummary(friendlies, 5), null);

    // Opt-in includeFriendlies plots the friendly trendline
    const withFriendlies = buildRollingXgTrend(friendlies, 5, { includeFriendlies: true });
    assert.equal(withFriendlies.hasEnoughData, true);
    assert.equal(withFriendlies.totalCompetitiveWithXg, 3);
    assert.equal(withFriendlies.points.length, 3);
    assert.equal(withFriendlies.latest?.rollingXgFor, 2);
    assert.equal(withFriendlies.latest?.rollingXgAgainst, 0.6);

    // Insufficient-data verdict omits competitive-only wording when includeFriendlies is true
    const tooFewFriendlies = buildRollingXgTrend(friendlies.slice(0, 2), 5, {
      includeFriendlies: true,
    });
    assert.equal(tooFewFriendlies.hasEnoughData, false);
    assert.equal(tooFewFriendlies.totalCompetitiveWithXg, 2);
    assert.doesNotMatch(tooFewFriendlies.verdict, /competitive/i);
    assert.match(tooFewFriendlies.verdict, /matches with decoded xG in this scope/);
  });

  it('sorts newest-first D Mon YYYY matches chronologically without mutating input (R396)', () => {
    const chronological: MatchLogEntry[] = [
      makeMatch({
        id: 'm1',
        eventNumber: 1,
        date: '1 Oct 2026',
        opponent: 'Club One',
        xGFor: 0.6,
        xGAgainst: 1.8,
      }),
      makeMatch({
        id: 'm2',
        eventNumber: 2,
        date: '8 Oct 2026',
        opponent: 'Club Two',
        xGFor: 0.7,
        xGAgainst: 1.8,
      }),
      makeMatch({
        id: 'm3',
        eventNumber: 3,
        date: '15 Oct 2026',
        opponent: 'Club Three',
        xGFor: 0.8,
        xGAgainst: 1.8,
      }),
      makeMatch({
        id: 'm4',
        eventNumber: 4,
        date: '22 Oct 2026',
        opponent: 'Club Four',
        xGFor: 2.2,
        xGAgainst: 0.6,
      }),
      makeMatch({
        id: 'm5',
        eventNumber: 5,
        date: '29 Oct 2026',
        opponent: 'Club Five',
        xGFor: 2.4,
        xGAgainst: 0.5,
      }),
      makeMatch({
        id: 'm6',
        eventNumber: 6,
        date: '5 Nov 2026',
        opponent: 'Club Six',
        xGFor: 2.5,
        xGAgainst: 0.7,
      }),
    ];

    const newestFirst = [...chronological].reverse();
    const originalNewestFirstIds = newestFirst.map((m) => m.id);

    const fromChronoW3 = buildRollingXgTrend(chronological, 3);
    const fromNewestW3 = buildRollingXgTrend(newestFirst, 3);
    assert.deepEqual(fromNewestW3, fromChronoW3);
    assert.equal(fromNewestW3.direction, 'improving');
    assert.equal(fromNewestW3.netDelta, 2.87);
    assert.equal(fromNewestW3.latest?.match.id, 'm6');
    assert.deepEqual(
      fromNewestW3.points.map((p) => p.match.id),
      ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'],
    );

    const fromChronoW5 = buildRollingXgTrend(chronological, 5);
    const fromNewestW5 = buildRollingXgTrend(newestFirst, 5);
    assert.deepEqual(fromNewestW5, fromChronoW5);
    assert.equal(fromNewestW5.direction, 'improving');
    assert.ok(fromNewestW5.netDelta > 0);
    assert.equal(
      formatRollingXgTrendSummary(newestFirst, 5),
      formatRollingXgTrendSummary(chronological, 5),
    );
    assert.equal(
      formatRollingXgTrendSummary(newestFirst, 3),
      formatRollingXgTrendSummary(chronological, 3),
    );

    // Must not mutate input array
    assert.deepEqual(
      newestFirst.map((m) => m.id),
      originalNewestFirstIds,
    );
  });
});
