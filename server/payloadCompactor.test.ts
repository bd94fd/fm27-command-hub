import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_AGGREGATE_PROMPT_CHARS,
  MAX_JOURNEY_REPORT_PAYLOAD_CHARS,
  MAX_JOURNEY_SUMMARY_CHARS,
  MAX_MATCH_DEBRIEF_PAYLOAD_CHARS,
  MAX_MATCH_SUMMARY_CHARS,
  MAX_TACTIC_SUMMARY_CHARS,
} from './config.ts';
import {
  compactJourneySummaryPayload,
  compactJsonPayload,
  compactMatchDebriefPayload,
} from './payloadCompactor.ts';

function buildRichJourneyPayload(noteCount: number, noteLength: number): Record<string, unknown> {
  return {
    clubName: 'KVV Zelzate',
    fromDate: '2026-09-01',
    toDate: '2026-12-15',
    fromSeason: '2026/27',
    toSeason: '2026/27',
    sameSeason: true,
    totalSavesTracked: 8,
    leagueTableSnapshot: {
      previous: { position: 6, played: 8, points: 14 },
      current: { position: 2, played: 18, points: 39 },
    },
    competitionBreakdown: {
      previousSave: { league: { played: 8, won: 4 } },
      currentSave: { league: { played: 18, won: 12 } },
    },
    wageBreakdown: {
      clubPayrollWeeklyFrom: 42000,
      clubPayrollWeeklyTo: 45500,
    },
    kpiDeltas: {
      pointsDelta: 25,
      winRateDelta: 16.7,
    },
    timeline: Array.from({ length: 8 }, (_, idx) => ({
      date: `2026-10-${String(idx + 10).padStart(2, '0')}`,
      summary: `Save checkpoint ${idx + 1}: ${'T'.repeat(noteLength)}`,
    })),
    thingsToNote: Array.from(
      { length: noteCount },
      (_, idx) => `Note ${idx + 1}: ${'N'.repeat(noteLength)}`,
    ),
    improved: ['Pressing intensity improved across away fixtures'],
    worsened: ['Set-piece xGA rose slightly in November'],
    topRisers: [{ name: 'J. Peeters', pos: 'ST', age: 21, starDelta: 0.5 }],
    topFallers: [{ name: 'M. De Vos', pos: 'DC', age: 33, starDelta: -0.5 }],
    topProductionDeltas: [
      { name: 'J. Peeters', goalsDelta: 9, assistsDelta: 4, ratingDelta: 0.38 },
      { name: 'L. Janssens', goalsDelta: 5, assistsDelta: 7, ratingDelta: 0.24 },
    ],
    arrivals: ['K. Vermeulen (AMR, 19y)', 'D. Claes (DM, 22y)'],
    departures: ['R. Maes (DL, 31y)'],
    contractChanges: [
      { name: 'J. Peeters', previousExpiry: '2027-06-30', currentExpiry: '2030-06-30' },
    ],
  };
}

describe('payloadCompactor', () => {
  it('aligns route payload budgets with securityGuard caps inside aggregate prompt budget', () => {
    assert.ok(
      MAX_MATCH_DEBRIEF_PAYLOAD_CHARS >= MAX_MATCH_SUMMARY_CHARS + MAX_TACTIC_SUMMARY_CHARS,
    );
    assert.equal(MAX_JOURNEY_REPORT_PAYLOAD_CHARS, MAX_JOURNEY_SUMMARY_CHARS);
    assert.ok(MAX_MATCH_DEBRIEF_PAYLOAD_CHARS < MAX_AGGREGATE_PROMPT_CHARS);
    assert.ok(MAX_JOURNEY_REPORT_PAYLOAD_CHARS < MAX_AGGREGATE_PROMPT_CHARS);
  });

  it('serializes 11k-16k match debrief payloads as compact valid JSON without truncation', () => {
    const matchSummary = {
      date: '2026-12-12',
      competition: 'Belgian National Division 1',
      opponent: 'KVK Ninove',
      venue: 'Home',
      result: 'W',
      score: '3 - 1',
      xGFor: 2.41,
      xGAgainst: 0.78,
      events: Array.from({ length: 65 }, (_, idx) => ({
        minute: idx + 1,
        detail: `Key tactical phase ${idx + 1} with wide overloads and half-space passes (${'X'.repeat(115)})`,
      })),
      closingAuditMarker: 'TAIL_PRESERVED_MATCH',
    };
    const matchSize = JSON.stringify(matchSummary).length;
    assert.ok(matchSize >= 11_000 && matchSize <= MAX_MATCH_SUMMARY_CHARS);

    const compact = compactMatchDebriefPayload({
      clubName: 'KVV Zelzate',
      activeShape: '4-3-3 DM Wide',
      activeTacticRoles: 'ST: Pressing Forward (IP) / Tracking Striker (OOP)',
      match: matchSummary,
    });

    assert.ok(compact.length <= MAX_MATCH_DEBRIEF_PAYLOAD_CHARS);
    assert.ok(!compact.includes('\n  '), 'Output should be compact JSON without 2-space indent');
    const parsed = JSON.parse(compact) as {
      clubName: string;
      activeShape: string;
      activeTacticRoles: string;
      match: { closingAuditMarker: string };
    };
    assert.equal(parsed.clubName, 'KVV Zelzate');
    assert.equal(parsed.activeShape, '4-3-3 DM Wide');
    assert.equal(parsed.match.closingAuditMarker, 'TAIL_PRESERVED_MATCH');
  });

  it('serializes 14k-24k journey payloads as compact valid JSON preserving tail turnover sections', () => {
    const journey = buildRichJourneyPayload(18, 600);
    const rawSize = JSON.stringify(journey).length;
    assert.ok(rawSize > 14_000 && rawSize <= MAX_JOURNEY_SUMMARY_CHARS);

    const compact = compactJourneySummaryPayload(journey);
    assert.ok(compact.length <= MAX_JOURNEY_REPORT_PAYLOAD_CHARS);
    const parsed = JSON.parse(compact) as Record<string, unknown>;
    assert.deepEqual(parsed.topProductionDeltas, journey.topProductionDeltas);
    assert.deepEqual(parsed.arrivals, journey.arrivals);
    assert.deepEqual(parsed.departures, journey.departures);
    assert.deepEqual(parsed.contractChanges, journey.contractChanges);
  });

  it('trims timeline and thingsToNote before tail arrays when journey payload exceeds budget', () => {
    const journey = buildRichJourneyPayload(20, 700);
    const rawSize = JSON.stringify(journey).length;
    assert.ok(rawSize > 16_000);

    const budget = 8_000;
    const compact = compactJourneySummaryPayload(journey, budget);
    assert.ok(compact.length <= budget);

    const parsed = JSON.parse(compact) as Record<string, unknown>;
    assert.deepEqual(parsed.leagueTableSnapshot, journey.leagueTableSnapshot);
    assert.deepEqual(parsed.competitionBreakdown, journey.competitionBreakdown);
    assert.deepEqual(parsed.wageBreakdown, journey.wageBreakdown);
    assert.deepEqual(parsed.kpiDeltas, journey.kpiDeltas);
    assert.deepEqual(parsed.topProductionDeltas, journey.topProductionDeltas);
    assert.deepEqual(parsed.arrivals, journey.arrivals);
    assert.deepEqual(parsed.departures, journey.departures);
    assert.deepEqual(parsed.contractChanges, journey.contractChanges);
    assert.ok(Array.isArray(parsed.timeline));
    assert.ok((parsed.timeline as unknown[]).length < (journey.timeline as unknown[]).length);
  });

  it('preserves core match metadata when trimming over-budget match debrief payloads', () => {
    const oversizedMatch = {
      opponent: 'KVK Ninove',
      score: '2 - 0',
      timeline: Array.from({ length: 40 }, (_, i) => `Minute ${i}: ${'E'.repeat(250)}`),
      longNotes: 'L'.repeat(6_000),
    };
    const compact = compactMatchDebriefPayload(
      {
        clubName: 'KVV Zelzate',
        activeShape: '4-3-3 DM Wide',
        activeTacticRoles: 'DM: Anchor (IP) / Screening Midfielder (OOP)',
        match: oversizedMatch,
      },
      1_500,
    );

    assert.ok(compact.length <= 1_500);
    const parsed = JSON.parse(compact) as Record<string, unknown>;
    assert.equal(parsed.clubName, 'KVV Zelzate');
    assert.equal(parsed.activeShape, '4-3-3 DM Wide');
    assert.equal(parsed.activeTacticRoles, 'DM: Anchor (IP) / Screening Midfielder (OOP)');
  });

  it('handles string trimming, non-preserved key dropping, and minimal truncation fallback cleanly', () => {
    // Direct string field trimming in trimPriorityKeys
    const stringTrimmed = compactJsonPayload(
      { clubName: 'Zelzate', notes: 'A'.repeat(2_000) },
      { maxChars: 180, preserveKeys: ['clubName'], trimPriorityKeys: ['notes'] },
    );
    assert.ok(stringTrimmed.length <= 180);
    const parsedString = JSON.parse(stringTrimmed) as { clubName: string; notes: string };
    assert.equal(parsedString.clubName, 'Zelzate');
    assert.ok(parsedString.notes.endsWith('...'));

    // Non-preserved key dropping when trimPriorityKeys is empty
    const dropped = compactJsonPayload(
      {
        clubName: 'Zelzate',
        extraA: { nested: 'X'.repeat(500), arr: ['1', '2', '3', '4', '5'] },
        extraB: { nested: 'Y'.repeat(500) },
      },
      { maxChars: 60, preserveKeys: ['clubName'] },
    );
    assert.ok(dropped.length <= 60);
    const parsedDropped = JSON.parse(dropped) as { clubName: string };
    assert.equal(parsedDropped.clubName, 'Zelzate');

    // Unshrinkable preserved nested object falls back to minimal valid JSON with payloadTruncated: true
    const hugePreserved: Record<string, string> = {};
    for (let i = 0; i < 40; i += 1) {
      hugePreserved[`metric_${i}`] = `value_${i}`;
    }
    const fallback = compactJsonPayload(
      {
        clubName: 'KVV Zelzate',
        sameSeason: true,
        totalSavesTracked: 12,
        leagueTableSnapshot: hugePreserved,
      },
      {
        maxChars: 120,
        preserveKeys: ['clubName', 'sameSeason', 'totalSavesTracked', 'leagueTableSnapshot'],
      },
    );
    assert.ok(fallback.length <= 120);
    const parsedFallback = JSON.parse(fallback) as Record<string, unknown>;
    assert.equal(parsedFallback.payloadTruncated, true);
    assert.equal(parsedFallback.clubName, 'KVV Zelzate');
    assert.equal(parsedFallback.sameSeason, true);
    assert.equal(parsedFallback.totalSavesTracked, 12);
  });

  it('handles non-object roots, circular objects, and tiny budgets with valid JSON', () => {
    const nonObj = compactJsonPayload('Z'.repeat(500), { maxChars: 60 });
    assert.ok(nonObj.length <= 60);
    assert.deepEqual(JSON.parse(nonObj), { payloadTruncated: true });

    const circular: Record<string, unknown> = { clubName: 'Zelzate' };
    circular.self = circular;
    const circularOut = compactJsonPayload(circular, {
      maxChars: 80,
      preserveKeys: ['clubName'],
    });
    assert.ok(circularOut.length <= 80);
    assert.doesNotThrow(() => JSON.parse(circularOut));

    const tiny = compactJsonPayload(
      { clubName: 'Zelzate', pad: 'X'.repeat(100) },
      { maxChars: 10 },
    );
    assert.equal(tiny, '{}');
    assert.deepEqual(JSON.parse(tiny), {});
  });

  it('R541: updates nested dot-path lengths accurately so Pass 3 drops largest remaining keys first', () => {
    // Initially `match` is larger than `bigNotes`, but trimming `match.timeline` shrinks `match`
    // below `bigNotes`. Pass 3 must therefore drop `bigNotes` before `match`.
    const payload = {
      clubName: 'KVV Zelzate',
      match: {
        id: 'm1',
        timeline: Array.from({ length: 12 }, (_, i) => `Event ${i}: ${'T'.repeat(80)}`),
      },
      bigNotes: {
        a: '1234567890123456789012345678901234567890',
        b: '1234567890123456789012345678901234567890',
        c: '1234567890123456789012345678901234567890',
      },
      smallTag: 'keep',
    };

    const compact = compactJsonPayload(payload, {
      maxChars: 110,
      preserveKeys: ['clubName'],
      trimPriorityKeys: ['match.timeline'],
    });
    assert.ok(compact.length <= 110);
    const parsed = JSON.parse(compact) as Record<string, unknown>;
    assert.equal(parsed.clubName, 'KVV Zelzate');
    assert.equal('bigNotes' in parsed, false, 'Pass 3 should drop largest remaining key first');
    assert.equal('match' in parsed, true, 'Smaller trimmed parent key should be retained');
    assert.equal(parsed.smallTag, 'keep');

    // Deleting every droppable key (including down to the last key) handles comma removal accurately
    const allDropped = compactJsonPayload(
      {
        a: 'A'.repeat(60),
        b: 'B'.repeat(60),
      },
      { maxChars: 2 },
    );
    assert.equal(allDropped, '{}');
  });

  it('R541: preserves scalar keys in minimal fallback for circular inputs', () => {
    const circular: Record<string, unknown> = {
      clubName: 'KVV Zelzate',
      totalSavesTracked: 5,
    };
    circular.self = circular;

    const out = compactJsonPayload(circular, {
      maxChars: 120,
      preserveKeys: ['clubName', 'totalSavesTracked'],
      trimPriorityKeys: ['self'],
    });
    assert.ok(out.length <= 120);
    const parsed = JSON.parse(out) as Record<string, unknown>;
    assert.equal(parsed.payloadTruncated, true);
    assert.equal(parsed.clubName, 'KVV Zelzate');
    assert.equal(parsed.totalSavesTracked, 5);
  });

  it('R541: avoids repeated full-object JSON.stringify calls during multi-pass compaction', () => {
    const journey = buildRichJourneyPayload(30, 800);
    const origStringify = JSON.stringify;
    let fullObjectCalls = 0;

    JSON.stringify = ((
      value: unknown,
      replacer?: Parameters<typeof JSON.stringify>[1],
      space?: Parameters<typeof JSON.stringify>[2],
    ) => {
      if (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        'clubName' in (value as Record<string, unknown>) &&
        'leagueTableSnapshot' in (value as Record<string, unknown>)
      ) {
        fullObjectCalls += 1;
      }
      return origStringify(value, replacer as never, space);
    }) as typeof JSON.stringify;

    try {
      const compact = compactJourneySummaryPayload(journey, 4_000);
      assert.ok(compact.length <= 4_000);
      assert.doesNotThrow(() => JSON.parse(compact));
      // One call for initial length check + one call for final serialization once within budget
      assert.ok(
        fullObjectCalls <= 2,
        `Expected at most 2 full-object JSON.stringify calls, got ${fullObjectCalls}`,
      );
    } finally {
      JSON.stringify = origStringify;
    }
  });
});
