import test from 'node:test';
import assert from 'node:assert/strict';
import { doesDateRangeSpanYears, formatDisplayDate, formatShortChartDate } from './dateFormat';
import {
  MISSING_VALUE,
  formatDisplayDate as formattingDisplayDate,
  formatShortChartDate as formattingShortChartDate,
} from './formatting';
import type { MatchLogEntry } from '../types/fm27';
import { buildOpponentConquestSummary } from './opponentConquest';
import { buildSeasonDataGraphics } from './seasonDataGraphics';
import { buildNextMatchBriefing } from './nextMatchBriefing';
import { buildManagerActionRadar } from './managerActionRadar';
import { checkFormattingSource } from '../../scripts/check-formatting-contract.mjs';

test('formatDisplayDate normalizes ISO, DMY, timestamps, and text dates to YYYY-MM-DD', () => {
  assert.equal(formatDisplayDate('2027-06-30'), '2027-06-30');
  assert.equal(formatDisplayDate('2027-6-5'), '2027-06-05');
  assert.equal(formatDisplayDate('30/06/2027'), '2027-06-30');
  assert.equal(formatDisplayDate('5/6/2027'), '2027-06-05');
  assert.equal(formatDisplayDate('01-11-2027'), '2027-11-01');
  assert.equal(formatDisplayDate('2027-06-30T14:22:00.000Z'), '2027-06-30');
  assert.equal(formatDisplayDate('15 Feb 2027'), '2027-02-15');
  assert.equal(formatDisplayDate('Feb 15, 2027'), '2027-02-15');
});

test('formatDisplayDate handles placeholders, non-date strings, bare years, and impossible dates safely', () => {
  for (const placeholder of [
    null,
    undefined,
    '',
    '  ',
    '-',
    '--',
    'N/A',
    'Unknown',
    '\u2014',
    '\u2013',
  ]) {
    assert.equal(formatDisplayDate(placeholder), MISSING_VALUE);
  }

  assert.equal(formatDisplayDate('End of season'), 'End of season');
  assert.equal(formatDisplayDate('2026'), '2026');
  assert.equal(formatDisplayDate('2026-02-31'), '2026-02-31');
  assert.equal(formatDisplayDate('31/02/2028'), '31/02/2028');
});

test('formatting.ts re-exports canonical formatDisplayDate and formatShortChartDate', () => {
  assert.equal(formattingDisplayDate, formatDisplayDate);
  assert.equal(formattingShortChartDate, formatShortChartDate);
  assert.equal(doesDateRangeSpanYears(['2026-11-15', '2027-01-10']), true);
  assert.equal(formatShortChartDate('2027-06-30', true), "30 Jun '27");
});

test('R845: desktop data builders normalize DMY and text dates to canonical YYYY-MM-DD', () => {
  const sampleMatches = [
    {
      id: 'm-1',
      date: '14/02/2027',
      competition: 'Premier League',
      opponent: 'Aston Villa',
      venue: 'H',
      score: '3-0',
      result: 'W',
      xGFor: 2.4,
      xGAgainst: 0.4,
    },
    {
      id: 'm-2',
      date: '8 Feb 2027',
      competition: 'Premier League',
      opponent: 'Chelsea',
      venue: 'A',
      score: '1-2',
      result: 'L',
      xGFor: 1.1,
      xGAgainst: 1.8,
    },
  ] as unknown as MatchLogEntry[];

  const conquest = buildOpponentConquestSummary(sampleMatches);
  const villaRow = conquest.rows.find((row) => row.opponent === 'Aston Villa');
  const chelseaRow = conquest.rows.find((row) => row.opponent === 'Chelsea');
  assert.equal(villaRow?.lastFacedDate, '2027-02-14');
  assert.equal(chelseaRow?.lastFacedDate, '2027-02-08');

  const graphics = buildSeasonDataGraphics({
    matches: sampleMatches,
    clubName: 'Test FC',
    saveDate: '2027-02-21',
  });
  assert.deepEqual(
    graphics.goalMargins.map((pt) => pt.date),
    ['2027-02-08', '2027-02-14'],
  );

  const briefing = buildNextMatchBriefing({
    upcomingFixtures: [
      {
        dateDmy: '21/02/2027',
        dateIso: '2027-02-21',
        opponent: 'Arsenal',
        venue: 'H',
        competition: 'Premier League',
      },
    ],
    leagueStanding: null,
  });
  assert.equal(briefing?.dateLabel, '2027-02-21');

  const briefingDmyOnly = buildNextMatchBriefing({
    upcomingFixtures: [
      {
        dateDmy: '21/02/2027',
        dateIso: '',
        opponent: 'Arsenal',
        venue: 'A',
        competition: 'FA Cup',
      },
    ],
    leagueStanding: null,
  });
  assert.equal(briefingDmyOnly?.dateLabel, '2027-02-21');

  const radar = buildManagerActionRadar({
    hydrated: null,
    players: [],
    staff: [],
    saveDate: '21/02/2027',
    latestJourneyReport: { fromDate: '14/02/2027' } as Parameters<
      typeof buildManagerActionRadar
    >[0]['latestJourneyReport'],
  });
  assert.equal(radar.sinceLabel, 'Compared with 2027-02-14');
});

test('R845: check-formatting-contract flags raw date renders in components while allowing formatted dates and non-display keys', () => {
  const badComponent = [
    '<span>{m.dateDmy}</span>',
    '<p>{report.saveDate}</p>',
    'const msg = `From ${hydrated.saveDateLabel}`;',
    'const span = <span>{progressionDiff.baselineSaveDate}</span>;',
    'const range = `${journey.fromDate} → ${journey.toDate}`;',
    'const nem = `Last faced ${nem.lastFacedDate}`;',
  ].join('\n');
  const badHits: string[] = checkFormattingSource(badComponent, 'src/components/DemoCard.tsx');
  assert.equal(badHits.length, 6);
  for (const hit of badHits) {
    assert.match(hit, /\[raw-date-display\]/);
  }

  const goodComponent = [
    '<li key={`${m.dateDmy}-${idx}`}>{formatDisplayDate(m.dateDmy)}</li>',
    '<span>{formatShortChartDate(first.saveDate, includeYear)}</span>',
    '<Child saveDate={payload.saveDate} fromDate={state.fromDate} toDate={state.toDate} />',
    'const refreshKey = `${hydrated?.saveDateLabel || ""}-${count}`;',
  ].join('\n');
  assert.deepEqual(checkFormattingSource(goodComponent, 'src/components/DemoCard.tsx'), []);

  // Scoped to non-key expressions — dedup/cache keys do not trigger raw-date-display.
  assert.deepEqual(
    checkFormattingSource('const key = `${snap.saveDate}-${m.dateDmy}`;', 'src/utils/helper.ts'),
    [],
  );
});

test('R914: check-formatting-contract catches raw loanEnd, inGameDate, contractEnd, and dueDateDmy renders while allowing canonical formatters and prop forwarding', () => {
  const badComponent = [
    '<span>{player.loanDetails.loanEnd}</span>',
    '<div>{snapshot.inGameDate}</div>',
    '<td>{player.contractEnd ?? MISSING_VALUE}</td>',
    '<span>Due {pc.dueDateDmy}</span>',
    'const label = `Ends ${item.loanEnd} · ${pt.inGameDate}`;',
  ].join('\n');
  const badHits: string[] = checkFormattingSource(badComponent, 'src/components/LoanPanel.tsx');
  assert.equal(badHits.length, 5);
  for (const hit of badHits) {
    assert.match(hit, /\[raw-date-display\]/);
  }

  // Resolved allowlisted utilities are now enforced too.
  for (const rel of [
    'src/utils/hydrateExecutiveLabels.ts',
    'src/utils/managerActionRadar.ts',
    'src/utils/saveHistoryPoint.ts',
  ]) {
    const utilHits: string[] = checkFormattingSource(
      'const text = `Since ${report.fromDate}`;',
      rel,
    );
    assert.equal(utilHits.length, 1, `Expected violation for ${rel}`);
    assert.match(utilHits[0], /\[raw-date-display\]/);
  }

  const goodComponent = [
    '<span>{formatContractExpiry(player.loanDetails.loanEnd)}</span>',
    '<td>{formatContractYear(player.contractEnd)}</td>',
    '<div>{formatDisplayDate(snapshot.inGameDate)}</div>',
    '<span>Due {formatDisplayDate(pc.dueDateDmy)}</span>',
    '<Child loanEnd={player.loanEnd} inGameDate={snap.inGameDate} contractEnd={p.contractEnd} dueDateDmy={pc.dueDateDmy} />',
    'const promKey = (p: { dueDateDmy?: string }) => `${p.dueDateDmy ?? "none"}`;',
    '{turn.inGameDate && turn.inGameDate !== "--" && <span>{formatDisplayDate(turn.inGameDate)}</span>}',
  ].join('\n');
  assert.deepEqual(checkFormattingSource(goodComponent, 'src/components/LoanPanel.tsx'), []);
});

test('R935: check-formatting-contract catches raw dueDate, expectedReturn, expectedReturnRaw, and priorSnapshotDate renders while allowing formatDisplayDate', () => {
  const badSnippets = [
    '<span>{pr.dueDate}</span>',
    'const detail = `due ${lead.dueDate}`;',
    '<div>Return {absence.expectedReturn}</div>',
    'const label = `Return ${item.expectedReturnRaw}`;',
    '<span>{ledger.priorSnapshotDate}</span>',
  ];
  for (const snippet of badSnippets) {
    const hits: string[] = checkFormattingSource(snippet, 'src/components/GovernancePanel.tsx');
    assert.ok(
      hits.some((h) => h.includes('[raw-date-display]')),
      `Expected [raw-date-display] for: ${snippet}`,
    );
  }

  const goodSnippets = [
    '<span>{formatDisplayDate(pr.dueDate)}</span>',
    'const detail = `due ${formatDisplayDate(lead.dueDate)}`;',
    '<div>Return {formatDisplayDate(absence.expectedReturn)}</div>',
    'const label = `Return ${formatDisplayDate(item.expectedReturnRaw)}`;',
    '<span>{formatDisplayDate(ledger.priorSnapshotDate)}</span>',
  ];
  assert.deepEqual(
    checkFormattingSource(goodSnippets.join('\n'), 'src/components/GovernancePanel.tsx'),
    [],
  );
});
