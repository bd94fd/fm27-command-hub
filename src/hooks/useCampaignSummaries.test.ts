import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHook } from '../testUtils/hookTestHarness.ts';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27.ts';
import type { HydratedSaveState } from '../utils/fmSaveHydrator.ts';
import { useCampaignSummaries } from './useCampaignSummaries.ts';

function makePlayer(name: string, wagePw?: number): PlayerRecord {
  return {
    id: name.toLowerCase().replace(/\s+/g, '-'),
    name,
    wagePw,
  } as unknown as PlayerRecord;
}

function makeMatch(id: string, source: 'FM_SAVE' | 'CHAT', result: string): MatchLogEntry {
  return {
    id,
    date: '2026-09-01',
    competition: 'Premier League',
    opponent: 'Rival FC',
    venue: 'Home',
    result,
    source,
  } as unknown as MatchLogEntry;
}

test('useCampaignSummaries computes finite weekly wages, CHAT match counts, and club/manager fallbacks', (t) => {
  const players = [
    makePlayer('Starter One', 25_000),
    makePlayer('Starter Two', 15_500),
    makePlayer('No Wage', undefined),
    makePlayer('NaN Wage', Number.NaN),
    makePlayer('Inf Wage', Number.POSITIVE_INFINITY),
  ];
  const matches = [
    makeMatch('m1', 'FM_SAVE', '2-1'),
    makeMatch('m2', 'CHAT', '1-0'),
    makeMatch('m3', 'CHAT', '3-1'),
  ];

  const { result, rerender, unmount } = renderHook(
    (props: {
      players: PlayerRecord[];
      matches: MatchLogEntry[];
      saveDate: string;
      hydratedFmSave: HydratedSaveState | null;
      importedClubName?: string;
    }) => useCampaignSummaries(props),
    {
      initialProps: {
        players,
        matches,
        saveDate: '2026-09-10',
        hydratedFmSave: {
          decodedPayload: {
            meta: { clubName: 'Derby County', managerName: 'Bobby' },
          },
        } as unknown as HydratedSaveState | null,
        importedClubName: 'Fallback Club' as string | undefined,
      },
    },
  );
  t.after(unmount);

  assert.equal(result.current.playerBasicWeekly, 40_500);
  assert.equal(result.current.manualMatchCount, 2);
  assert.equal(result.current.hasManualMatches, true);
  assert.equal(result.current.clubName, 'Derby County');
  assert.equal(result.current.managerName, 'Bobby');
  assert.ok(result.current.summary);

  // Fallback 1: importedClubName when hydratedFmSave has no clubName
  rerender({
    players,
    matches: [makeMatch('m1', 'FM_SAVE', '2-1')],
    saveDate: '2026-09-10',
    hydratedFmSave: null,
    importedClubName: 'Imported FC',
  });
  assert.equal(result.current.clubName, 'Imported FC');
  assert.equal(result.current.managerName, '--');
  assert.equal(result.current.manualMatchCount, 0);
  assert.equal(result.current.hasManualMatches, false);

  // Fallback 2: 'Imported Squad' when players exist without club name
  rerender({
    players,
    matches: [],
    saveDate: '2026-09-10',
    hydratedFmSave: null,
    importedClubName: '',
  });
  assert.equal(result.current.clubName, 'Imported Squad');

  // Fallback 3: 'FM27 Command Hub' when no players and no club name
  rerender({
    players: [],
    matches: [],
    saveDate: '2026-09-10',
    hydratedFmSave: null,
    importedClubName: undefined,
  });
  assert.equal(result.current.clubName, 'FM27 Command Hub');
  assert.equal(result.current.playerBasicWeekly, 0);
});
