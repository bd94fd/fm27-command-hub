import test from 'node:test';
import assert from 'node:assert/strict';
import type { ActiveSuspensionRecord } from '../types/fmSave.ts';
import { classifyCompetitionKind, isSuspensionActiveForCompetition } from './suspensionHelpers.ts';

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
