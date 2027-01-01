import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27.ts';
import type { ActiveSuspensionRecord } from '../types/fmSave.ts';
import {
  buildSuspensionLookup,
  classifyCompetitionKind,
  formatSuspensionRemaining,
  getPlayerSuspension,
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

test('R968: buildSuspensionLookup and getPlayerSuspension keep UID authoritative over duplicate names while preserving legacy name-only bans', () => {
  const suspendedCarlos = {
    id: 'p-101',
    uid: 101,
    name: 'Carlos Silva',
    position: 'MC',
  } as PlayerRecord;
  const eligibleCarlos = {
    id: 'p-202',
    uid: 202,
    name: 'Carlos Silva',
    position: 'ST',
  } as PlayerRecord;

  const uidBan = makeBan({
    playerUid: 101,
    playerName: 'Carlos Silva',
    competitionName: 'Premier League',
    scope: 'league',
    matchesRemaining: 2,
  });

  const lookup = buildSuspensionLookup(
    [suspendedCarlos, eligibleCarlos],
    [uidBan],
    'Premier League',
  );
  assert.equal(lookup.byUid.get(101), uidBan);
  assert.equal(lookup.byNameLower.size, 0);
  assert.equal(getPlayerSuspension(suspendedCarlos, lookup), uidBan);
  assert.equal(getPlayerSuspension(eligibleCarlos, lookup), undefined);

  // Even if a caller manually populates byNameLower with a conflicting positive UID ban,
  // getPlayerSuspension refuses to apply it to a player with a different positive UID.
  const manualLookup = {
    byUid: new Map<number, ActiveSuspensionRecord>(),
    byNameLower: new Map<string, ActiveSuspensionRecord>([['carlos silva', uidBan]]),
    nextCompetitionName: 'Premier League',
  };
  assert.equal(getPlayerSuspension(eligibleCarlos, manualLookup), undefined);
  assert.equal(getPlayerSuspension(suspendedCarlos, manualLookup), uidBan);

  // Legacy/manual bans without a positive playerUid still match by normalized name.
  const legacyBan = makeBan({
    playerUid: 0,
    playerName: '  Legacy Name  ',
    competitionName: 'Premier League',
    scope: 'league',
    matchesRemaining: 1,
  });
  const legacyPlayer = {
    id: 'p-303',
    uid: 303,
    name: 'legacy name',
    position: 'DC',
  } as PlayerRecord;
  const legacyLookup = buildSuspensionLookup([legacyPlayer], [legacyBan], 'Premier League');
  assert.equal(legacyLookup.byUid.size, 0);
  assert.equal(getPlayerSuspension(legacyPlayer, legacyLookup), legacyBan);

  // Per-player activeSuspensions fallback remains intact when lookup maps do not match.
  const perPlayerBan = makeBan({
    playerUid: 404,
    playerName: 'Attached Ban',
    competitionName: 'Premier League',
    scope: 'league',
    matchesRemaining: undefined,
  });
  const attachedPlayer = {
    id: 'p-404',
    uid: 404,
    name: 'Attached Ban',
    position: 'DR',
    activeSuspensions: [perPlayerBan],
  } as PlayerRecord;
  const emptyLookup = buildSuspensionLookup([], [], 'Premier League');
  assert.equal(getPlayerSuspension(attachedPlayer, emptyLookup), perPlayerBan);
});

test('R968: formatSuspensionRemaining formats positive counts as Nm and uses clean fallback otherwise', () => {
  assert.equal(formatSuspensionRemaining(1), '1m');
  assert.equal(formatSuspensionRemaining(3), '3m');
  assert.equal(formatSuspensionRemaining(undefined), 'Active ban');
  assert.equal(formatSuspensionRemaining(null), 'Active ban');
  assert.equal(formatSuspensionRemaining(0), 'Active ban');
  assert.equal(formatSuspensionRemaining(-2), 'Active ban');
  assert.equal(formatSuspensionRemaining(Number.NaN), 'Active ban');
  assert.equal(formatSuspensionRemaining(Number.POSITIVE_INFINITY), 'Active ban');
  assert.equal(formatSuspensionRemaining(undefined, ''), '');
});
