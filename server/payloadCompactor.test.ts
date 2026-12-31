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

  it('R586: handles truncateStringValue when maxLen <= 3, plain-object string shrinking in trimFieldToBudget, and tiny-budget key deletion in buildMinimalFallback', () => {
    // 1. truncateStringValue with maxLen <= 3 via trimFieldToBudget on a prioritized string
    // Base payload: {"k":"A","s":"012345678901234567890123456789"} (47 chars)
    // With maxChars = 27: excess = 20, targetLen = max(0, 30 - 20 - 16) = 0 -> maxLen <= 3 branch
    const tinyStringTrim = compactJsonPayload(
      { k: 'A', s: '012345678901234567890123456789' },
      { maxChars: 27, preserveKeys: ['k'], trimPriorityKeys: ['s'] },
    );
    assert.ok(tinyStringTrim.length <= 27);
    const parsedTinyStr = JSON.parse(tinyStringTrim) as { k: string; s: string };
    assert.equal(parsedTinyStr.k, 'A');
    assert.equal(parsedTinyStr.s, '');

    // Also exercise maxLen === 3 where value.slice(0, maxLen) returns non-empty prefix without '...'
    // Base: {"k":"A","s":"012345678901234567890123456789"} (46 chars)
    // For targetLen = 3: excess = 46 - 35 = 11 => targetLen = 30 - 11 - 16 = 3
    const shortSliceTrim = compactJsonPayload(
      { k: 'A', s: '012345678901234567890123456789' },
      { maxChars: 35, preserveKeys: ['k'], trimPriorityKeys: ['s'] },
    );
    assert.ok(shortSliceTrim.length <= 35);
    const parsedShortSlice = JSON.parse(shortSliceTrim) as { k: string; s: string };
    assert.equal(parsedShortSlice.k, 'A');
    assert.equal(parsedShortSlice.s, '012');

    // 2. Plain-object string shrinking in trimFieldToBudget (array shrinking does nothing; string shrinking [240, 120, 48, 16] fits budget)
    const nestedObjTrim = compactJsonPayload(
      {
        clubName: 'KVV Zelzate',
        details: {
          summary: 'S'.repeat(400),
          tacticalNote: 'T'.repeat(400),
          extra: {
            deep: 'D'.repeat(400),
          },
        },
      },
      { maxChars: 200, preserveKeys: ['clubName'], trimPriorityKeys: ['details'] },
    );
    assert.ok(nestedObjTrim.length <= 200);
    const parsedNestedObj = JSON.parse(nestedObjTrim) as {
      clubName: string;
      details: { summary: string; tacticalNote: string; extra: { deep: string } };
    };
    assert.equal(parsedNestedObj.clubName, 'KVV Zelzate');
    assert.ok(parsedNestedObj.details.summary.length <= 48);
    assert.ok(parsedNestedObj.details.summary.endsWith('...'));

    // Also cover the case where even maxStr=16 in plain-object trimFieldToBudget is still over budget (returns null and falls through)
    const nestedObjFallthrough = compactJsonPayload(
      {
        clubName: 'KVV Zelzate',
        details: {
          a: 'A'.repeat(100),
          b: 'B'.repeat(100),
          c: 'C'.repeat(100),
          d: 'D'.repeat(100),
          e: 'E'.repeat(100),
        },
      },
      { maxChars: 60, preserveKeys: ['clubName'], trimPriorityKeys: ['details'] },
    );
    assert.ok(nestedObjFallthrough.length <= 60);
    assert.deepEqual(JSON.parse(nestedObjFallthrough), { clubName: 'KVV Zelzate' });

    // 3. Tiny-budget key deletion in buildMinimalFallback:
    // Base '{"payloadTruncated":true}' is 25 chars.
    // With maxChars = 40:
    // - numeric key `veryLongNumericKeyName: 123456` exceeds 40 -> added then deleted (L294-296)
    // - string key `q: '""""""""'` has remaining = 40 - 25 - 1 - 8 = 6 > 4, truncates to '"""...' whose escaped JSON exceeds 40 -> deleted (L301-303)
    // - null key `n: null` fits (34 chars) -> kept
    // - string key `anotherLongStringKey` now has remaining <= 4 -> skipped (L299)
    const unshrinkablePreserved: Record<string, number> = {};
    for (let i = 0; i < 20; i += 1) {
      unshrinkablePreserved[`m${i}`] = i;
    }
    const fallbackTight = compactJsonPayload(
      {
        veryLongNumericKeyName: 123456,
        q: '""""""""',
        n: null,
        anotherLongStringKey: 'hello world',
        blob: unshrinkablePreserved,
      },
      {
        maxChars: 40,
        preserveKeys: ['veryLongNumericKeyName', 'q', 'n', 'anotherLongStringKey', 'blob'],
      },
    );
    assert.ok(fallbackTight.length <= 40);
    const parsedTight = JSON.parse(fallbackTight) as Record<string, unknown>;
    assert.equal(parsedTight.payloadTruncated, true);
    assert.equal(parsedTight.n, null);
    assert.equal('veryLongNumericKeyName' in parsedTight, false);
    assert.equal('q' in parsedTight, false);
    assert.equal('anotherLongStringKey' in parsedTight, false);

    // 4. getAtPath non-object intermediate, string trim exhaustion to targetLen=0, plain-object array shrink fit, and Pass 4 preserved shrink fit
    // 4a. Non-object intermediate in dot-path + string field that cannot fit even when truncated to ''
    const stringExhausted = compactJsonPayload(
      {
        clubName: 'KVV Zelzate',
        match: 'not-an-object',
        note: 'N'.repeat(120),
        extra: 'E'.repeat(120),
      },
      {
        maxChars: 50,
        preserveKeys: ['clubName'],
        trimPriorityKeys: ['match.timeline', 'note'],
      },
    );
    assert.ok(stringExhausted.length <= 50);
    assert.equal((JSON.parse(stringExhausted) as { clubName: string }).clubName, 'KVV Zelzate');

    // 4b. Plain-object trimFieldToBudget fits via nested array shrinking ([6, 3, 1, 0])
    const nestedArrayFit = compactJsonPayload(
      {
        clubName: 'KVV Zelzate',
        section: {
          items: Array.from({ length: 12 }, (_, i) => `item-${i}`),
        },
      },
      {
        maxChars: 95,
        preserveKeys: ['clubName'],
        trimPriorityKeys: ['section'],
      },
    );
    assert.ok(nestedArrayFit.length <= 95);
    const parsedNestedArr = JSON.parse(nestedArrayFit) as {
      clubName: string;
      section: { items: string[] };
    };
    assert.equal(parsedNestedArr.clubName, 'KVV Zelzate');
    assert.ok(parsedNestedArr.section.items.length <= 6);

    // 4c. Pass 4 shrinks preserved key's long string to fit budget without hitting buildMinimalFallback
    const pass4Fit = compactJsonPayload(
      {
        clubName: 'KVV Zelzate',
        preservedNotes: 'P'.repeat(400),
      },
      {
        maxChars: 160,
        preserveKeys: ['clubName', 'preservedNotes'],
      },
    );
    assert.ok(pass4Fit.length <= 160);
    const parsedPass4 = JSON.parse(pass4Fit) as { clubName: string; preservedNotes: string };
    assert.equal(parsedPass4.clubName, 'KVV Zelzate');
    assert.ok(parsedPass4.preservedNotes.endsWith('...'));
    assert.equal('payloadTruncated' in parsedPass4, false);

    // 4d. Undefined payload (safeStringify returns null), toJSON returning array (cloneToJsonObject non-object),
    // prioritized array exhausting to empty (items.length <= 2 -> 0 -> return null), and Pass 2 fitting
    const undefOut = compactJsonPayload(undefined, { maxChars: 60 });
    assert.deepEqual(JSON.parse(undefOut), { payloadTruncated: true });

    const toJsonArrOut = compactJsonPayload(
      { toJSON: () => ['a'.repeat(80), 'b'.repeat(80)] },
      { maxChars: 40 },
    );
    assert.ok(toJsonArrOut.length <= 40);
    assert.doesNotThrow(() => JSON.parse(toJsonArrOut));

    const arrExhausted = compactJsonPayload(
      {
        clubName: 'KVV Zelzate',
        tags: ['one', 'two'],
        longExtra: 'L'.repeat(300),
      },
      {
        maxChars: 140,
        preserveKeys: ['clubName'],
        trimPriorityKeys: ['tags'],
      },
    );
    assert.ok(arrExhausted.length <= 140);
    const parsedArrExhausted = JSON.parse(arrExhausted) as {
      clubName: string;
      tags: string[];
      longExtra: string;
    };
    assert.equal(parsedArrExhausted.clubName, 'KVV Zelzate');
    assert.deepEqual(parsedArrExhausted.tags, []);
  });

  it('trims match.managerNote before activePlaybookRules, squadProfileSummary, and divisionLevel while keeping legacy match.notes', () => {
    const activePlaybookRules = 'Keep compact mid-block and trigger press on wide passes. '.repeat(
      18,
    );
    const squadProfileSummary = 'Young high-work-rate squad built for vertical transitions.';
    const divisionLevel = 'Belgian National Division 1';
    const activeTacticRoles = 'ST: Pressing Forward (IP) / Tracking Striker (OOP)';

    const compact = compactMatchDebriefPayload(
      {
        clubName: 'KVV Zelzate',
        activeShape: '4-3-3 DM Wide',
        activeTacticRoles,
        divisionLevel,
        squadProfileSummary,
        activePlaybookRules,
        match: {
          opponent: 'KVK Ninove',
          score: '2 - 1',
          managerNote: 'M'.repeat(16_000),
        },
      },
      2_500,
    );

    assert.ok(compact.length <= 2_500);
    const parsed = JSON.parse(compact) as {
      clubName: string;
      activeShape: string;
      activeTacticRoles: string;
      divisionLevel: string;
      squadProfileSummary: string;
      activePlaybookRules: string;
      match: { opponent: string; score: string; managerNote: string };
    };
    assert.equal(parsed.activePlaybookRules, activePlaybookRules);
    assert.equal(parsed.squadProfileSummary, squadProfileSummary);
    assert.equal(parsed.divisionLevel, divisionLevel);
    assert.equal(parsed.activeTacticRoles, activeTacticRoles);
    assert.equal(parsed.match.opponent, 'KVK Ninove');
    assert.equal(parsed.match.score, '2 - 1');
    assert.ok(parsed.match.managerNote.length < 2_500);
    assert.ok(parsed.match.managerNote.endsWith('...'));

    // Legacy match.notes still trims ahead of activePlaybookRules
    const legacyCompact = compactMatchDebriefPayload(
      {
        clubName: 'KVV Zelzate',
        activeShape: '4-3-3 DM Wide',
        activeTacticRoles,
        activePlaybookRules,
        match: {
          opponent: 'KVK Ninove',
          score: '2 - 1',
          notes: 'N'.repeat(8_000),
        },
      },
      2_500,
    );
    assert.ok(legacyCompact.length <= 2_500);
    const parsedLegacy = JSON.parse(legacyCompact) as {
      activePlaybookRules: string;
      match: { notes: string };
    };
    assert.equal(parsedLegacy.activePlaybookRules, activePlaybookRules);
    assert.ok(parsedLegacy.match.notes.endsWith('...'));
  });

  it('protects match and activeTacticRoles during tight-budget Pass 3 compaction', () => {
    const activeTacticRoles = 'DM: Anchor (IP) / Screening Midfielder (OOP) | ST: Pressing Forward';
    const compact = compactMatchDebriefPayload(
      {
        clubName: 'KVV Zelzate',
        activeShape: '4-3-3 DM Wide',
        activeTacticRoles,
        divisionLevel: 'Belgian National Division 1',
        squadProfileSummary: 'S'.repeat(600),
        activePlaybookRules: 'R'.repeat(600),
        extraTelemetryBlob: {
          metricA: 'A'.repeat(400),
          metricB: 'B'.repeat(400),
        },
        match: {
          opponent: 'KVK Ninove',
          score: '3 - 0',
          result: 'W',
          managerNote: 'M'.repeat(4_000),
        },
      },
      300,
    );

    assert.ok(compact.length <= 300);
    const parsed = JSON.parse(compact) as {
      clubName: string;
      activeShape: string;
      activeTacticRoles: string;
      match?: { opponent: string; score: string; result: string };
      extraTelemetryBlob?: unknown;
    };
    assert.equal(parsed.clubName, 'KVV Zelzate');
    assert.equal(parsed.activeShape, '4-3-3 DM Wide');
    assert.equal(parsed.activeTacticRoles, activeTacticRoles);
    assert.ok(parsed.match, 'match object should survive Pass 3 under tight budgets');
    assert.equal(parsed.match.opponent, 'KVK Ninove');
    assert.equal(parsed.match.score, '3 - 0');
    assert.equal(parsed.match.result, 'W');
    assert.equal('extraTelemetryBlob' in parsed, false);
  });
});
