import test from 'node:test';
import assert from 'node:assert/strict';
import type { ActiveSuspensionRecord } from '../types/fmSave.ts';
import {
  classifyCompetitionKind,
  hasActiveMatchesRemaining,
  isSuspensionActiveForCompetition,
} from './suspensionHelpers.ts';

function makeBan(overrides: Partial<ActiveSuspensionRecord> = {}): ActiveSuspensionRecord {
  return {
    playerUid: 1,
    playerName: 'P1',
    competitionName: '',
    scope: 'league',
    matchesRemaining: 1,
    reason: 'Red card',
    ...overrides,
  };
}

test('classifyCompetitionKind distinguishes continental, cup, league, and unknown names', () => {
  assert.equal(classifyCompetitionKind(''), 'unknown');
  assert.equal(classifyCompetitionKind(null), 'unknown');
  assert.equal(classifyCompetitionKind('--'), 'unknown');
  assert.equal(classifyCompetitionKind('League / Cup'), 'unknown');
  assert.equal(classifyCompetitionKind('UEFA Champions League'), 'continental');
  assert.equal(classifyCompetitionKind('Europa Conference League'), 'continental');
  assert.equal(classifyCompetitionKind('Croky Cup'), 'cup');
  assert.equal(classifyCompetitionKind('FA Trophy'), 'cup');
  assert.equal(classifyCompetitionKind('Eerste Nationale VV'), 'league');
});

test('isSuspensionActiveForCompetition evaluates remaining matches, scope, and competition name', () => {
  assert.equal(
    isSuspensionActiveForCompetition(makeBan({ matchesRemaining: 0 }), 'Eerste Nationale VV'),
    false,
  );
  assert.equal(isSuspensionActiveForCompetition(makeBan({ scope: 'all' }), 'Croky Cup'), true);
  assert.equal(isSuspensionActiveForCompetition(makeBan({ scope: 'cup' }), null), true);
  assert.equal(
    isSuspensionActiveForCompetition(
      makeBan({ scope: 'league', competitionName: 'Croky Cup' }),
      'Croky Cup',
    ),
    true,
  );
  assert.equal(isSuspensionActiveForCompetition(makeBan({ scope: 'cup' }), '--'), true);
  assert.equal(
    isSuspensionActiveForCompetition(makeBan({ scope: 'cup' }), 'Eerste Nationale VV'),
    false,
  );
  assert.equal(isSuspensionActiveForCompetition(makeBan({ scope: 'cup' }), 'Croky Cup'), true);
  assert.equal(
    isSuspensionActiveForCompetition(makeBan({ scope: 'continental' }), 'UEFA Europa League'),
    true,
  );
  assert.equal(
    isSuspensionActiveForCompetition(makeBan({ scope: 'continental' }), 'Eerste Nationale VV'),
    false,
  );
  assert.equal(
    isSuspensionActiveForCompetition(makeBan({ scope: 'league' }), 'Eerste Nationale VV'),
    true,
  );
  assert.equal(isSuspensionActiveForCompetition(makeBan({ scope: 'league' }), 'Croky Cup'), false);
  assert.equal(
    isSuspensionActiveForCompetition(
      makeBan({ scope: 'custom' as ActiveSuspensionRecord['scope'] }),
      'Eerste Nationale VV',
    ),
    true,
  );
});

test('R687: isSuspensionActiveForCompetition rejects NaN, non-finite, and non-positive matchesRemaining while preserving undefined', () => {
  assert.equal(
    isSuspensionActiveForCompetition(makeBan({ matchesRemaining: Number.NaN }), 'Premier League'),
    false,
  );
  assert.equal(
    isSuspensionActiveForCompetition(
      makeBan({ matchesRemaining: Number.POSITIVE_INFINITY }),
      'Premier League',
    ),
    false,
  );
  assert.equal(
    isSuspensionActiveForCompetition(
      makeBan({ matchesRemaining: Number.NEGATIVE_INFINITY }),
      'Premier League',
    ),
    false,
  );
  assert.equal(
    isSuspensionActiveForCompetition(makeBan({ matchesRemaining: -2 }), 'Premier League'),
    false,
  );
  assert.equal(
    isSuspensionActiveForCompetition(makeBan({ matchesRemaining: 0 }), 'Premier League'),
    false,
  );
  assert.equal(
    isSuspensionActiveForCompetition(makeBan({ matchesRemaining: undefined }), 'Premier League'),
    true,
  );
});

test('R687: isSuspensionActiveForCompetition uses exact normalized competition matching without substring cross-blocking', () => {
  // Overlapping competition names must NOT cross-block in either direction
  assert.equal(
    isSuspensionActiveForCompetition(
      makeBan({ scope: 'league', competitionName: 'Premier League' }),
      'Premier League Cup',
    ),
    false,
  );
  assert.equal(
    isSuspensionActiveForCompetition(
      makeBan({ scope: 'cup', competitionName: 'Premier League Cup' }),
      'Premier League',
    ),
    false,
  );
  // Exact normalized match (case/whitespace insensitive) still applies even when scope disagrees
  assert.equal(
    isSuspensionActiveForCompetition(
      makeBan({ scope: 'league', competitionName: '  Premier League Cup  ' }),
      'premier league cup',
    ),
    true,
  );
  // Exact match for league competition applies
  assert.equal(
    isSuspensionActiveForCompetition(
      makeBan({ scope: 'league', competitionName: 'Premier League' }),
      'Premier League',
    ),
    true,
  );
  // Unknown/omitted next competition preserves conservative exclusion
  assert.equal(
    isSuspensionActiveForCompetition(
      makeBan({ scope: 'league', competitionName: 'Premier League' }),
      '',
    ),
    true,
  );
});

test('hasActiveMatchesRemaining rejects <= 0 and non-finite counts while preserving undefined', () => {
  assert.equal(hasActiveMatchesRemaining({ matchesRemaining: undefined }), true);
  assert.equal(hasActiveMatchesRemaining({ matchesRemaining: 1 }), true);
  assert.equal(hasActiveMatchesRemaining({ matchesRemaining: 3 }), true);
  assert.equal(hasActiveMatchesRemaining({ matchesRemaining: 0 }), false);
  assert.equal(hasActiveMatchesRemaining({ matchesRemaining: -1 }), false);
  assert.equal(hasActiveMatchesRemaining({ matchesRemaining: Number.NaN }), false);
  assert.equal(hasActiveMatchesRemaining({ matchesRemaining: Number.POSITIVE_INFINITY }), false);
  assert.equal(hasActiveMatchesRemaining({ matchesRemaining: Number.NEGATIVE_INFINITY }), false);
});
