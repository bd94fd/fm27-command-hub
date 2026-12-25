/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  compareProgressionSnapshots,
  MAX_PROGRESSION_SNAPSHOTS,
  normalizeProgressionArchive,
} from './progressionArchiveSchema';

describe('progressionArchiveSchema', () => {
  test('compareProgressionSnapshots sorts chronologically by saveDate, falls back on invalid dates, and tie-breaks by capturedAt', () => {
    assert.ok(
      compareProgressionSnapshots(
        { saveDate: '01/10/2026', capturedAt: '2026-10-01T12:00:00Z' },
        { saveDate: '15/11/2026', capturedAt: '2026-11-15T08:00:00Z' },
      ) < 0,
    );

    assert.ok(
      compareProgressionSnapshots(
        { saveDate: '15/11/2026', capturedAt: '2026-11-15T08:00:00Z' },
        { saveDate: '01/10/2026', capturedAt: '2026-10-01T12:00:00Z' },
      ) > 0,
    );

    // Same saveDate -> capturedAt tie-breaker
    assert.ok(
      compareProgressionSnapshots(
        { saveDate: '14/03/2027', capturedAt: '2027-03-14T09:00:00Z' },
        { saveDate: '14/03/2027', capturedAt: '2027-03-14T15:00:00Z' },
      ) < 0,
    );

    // Invalid / bare-year dates coerce to 0 and tie-break by capturedAt
    assert.ok(
      compareProgressionSnapshots(
        { saveDate: '2027', capturedAt: '' },
        { saveDate: 'not-a-date', capturedAt: '2027-01-01T00:00:00Z' },
      ) < 0,
    );
  });

  test('normalizeProgressionArchive rejects non-arrays and malformed entries and applies default clubName/capturedAt', () => {
    assert.equal(normalizeProgressionArchive(null).length, 0);
    assert.equal(normalizeProgressionArchive('invalid').length, 0);
    assert.equal(normalizeProgressionArchive({}).length, 0);

    const normalized = normalizeProgressionArchive([
      null,
      42,
      { saveDate: 123, players: {} },
      { saveDate: '01/02/2027', players: null },
      {
        saveDate: '01/02/2027',
        players: {
          1001: {
            uid: 1001,
            name: 'Sam Peeters',
            position: 'ST (C)',
            age: 22,
            attributes: { pace: 16 },
          },
        },
      },
    ]);

    assert.equal(normalized.length, 1);
    assert.equal(normalized[0].clubName, 'Managed Club');
    assert.equal(normalized[0].capturedAt, '');
    assert.equal(normalized[0].shortlistTargets, undefined);
    assert.equal(normalized[0].mentoringGroups, undefined);
  });

  test('normalizeProgressionArchive cleans shortlistTargets and strips invalid target records', () => {
    const normalized = normalizeProgressionArchive([
      {
        saveDate: '14/03/2027',
        clubName: 'KVV Zelzate',
        capturedAt: '2027-03-14T10:00:00Z',
        players: {},
        shortlistTargets: {
          badPrimitive: 'not-an-object',
          badUidZero: { uid: 0, name: 'Zero UID' },
          badUidNaN: { uid: Number.NaN, name: 'NaN UID' },
          blankName: { uid: 10, name: '   ' },
          validFull: {
            uid: 501.4,
            name: '  Arne Target  ',
            currentClub: '  Club Brugge  ',
            transferValue: 750_000,
            transferValueState: 'capped',
            currentWagePw: 1800,
            contractExpiryMonths: -4.2,
            expires: ' 30/06/2028 ',
            isFreeAgent: 1,
            minReleaseClause: 2_500_000,
          },
          validSparse: {
            uid: 502,
            name: 'Sparse Target',
            currentClub: '   ',
            transferValue: Number.POSITIVE_INFINITY,
            transferValueState: 'bogus_state',
            currentWagePw: 'invalid',
            contractExpiryMonths: Number.NaN,
            expires: '   ',
            isFreeAgent: false,
            minReleaseClause: null,
          },
        },
      },
      {
        saveDate: '15/03/2027',
        clubName: 'KVV Zelzate',
        capturedAt: '2027-03-15T10:00:00Z',
        players: {},
        shortlistTargets: {
          onlyInvalid: { uid: -5, name: 'Negative' },
        },
      },
    ]);

    assert.equal(normalized.length, 2);

    const targets = normalized[0].shortlistTargets!;
    assert.equal(Object.keys(targets).length, 2);
    assert.deepEqual(targets[501], {
      uid: 501,
      name: 'Arne Target',
      currentClub: 'Club Brugge',
      transferValue: 750_000,
      transferValueState: 'capped',
      currentWagePw: 1800,
      contractExpiryMonths: 0,
      expires: '30/06/2028',
      isFreeAgent: true,
      minReleaseClause: 2_500_000,
    });
    assert.deepEqual(targets[502], {
      uid: 502,
      name: 'Sparse Target',
      transferValue: null,
      currentWagePw: null,
      contractExpiryMonths: 0,
      isFreeAgent: false,
      minReleaseClause: null,
    });
    assert.equal(normalized[1].shortlistTargets, undefined);
  });

  test('normalizeProgressionArchive normalizes mentoringGroups, trims/slices strings, and caps at 16 groups', () => {
    const longMember = 'M'.repeat(150);
    const longLabel = 'L'.repeat(100);
    const rawGroups = [
      null,
      { label: 'No members array', members: 'invalid' },
      { label: 'Empty members', members: ['   ', 123] },
      {
        groupNumber: 3.7,
        label: `  ${longLabel}  `,
        members: [`  ${longMember}  `, '', 42],
      },
      // 17 more valid groups to exercise the 16-group cap and fallback groupNumber/label
      ...Array.from({ length: 17 }, (_, idx) => ({
        groupNumber: idx === 0 ? -1 : idx + 10,
        label: idx === 0 ? '   ' : `Unit ${idx + 1}`,
        members: [`Player ${idx + 1}`],
      })),
    ];

    const normalized = normalizeProgressionArchive([
      {
        saveDate: '14/03/2027',
        clubName: 'KVV Zelzate',
        capturedAt: '2027-03-14T10:00:00Z',
        players: {},
        mentoringGroups: rawGroups,
      },
      {
        saveDate: '15/03/2027',
        clubName: 'KVV Zelzate',
        capturedAt: '2027-03-15T10:00:00Z',
        players: {},
        mentoringGroups: [{ members: ['   '] }],
      },
    ]);

    const groups = normalized[0].mentoringGroups!;
    assert.equal(groups.length, 16);
    assert.equal(groups[0].groupNumber, 4);
    assert.equal(groups[0].label.length, 80);
    assert.equal(groups[0].members.length, 1);
    assert.equal(groups[0].members[0].length, 120);

    // Second valid group had groupNumber -1 and blank label -> defaults to Group 2
    assert.equal(groups[1].groupNumber, 2);
    assert.equal(groups[1].label, 'Group 2');

    // Empty-after-filter mentoringGroups omitted
    assert.equal(normalized[1].mentoringGroups, undefined);
  });

  test('normalizeProgressionArchive sorts chronologically and trims to MAX_PROGRESSION_SNAPSHOTS newest entries', () => {
    const total = MAX_PROGRESSION_SNAPSHOTS + 15;
    // Generate in reverse chronological order so sorting is verified alongside trimming
    const raw = Array.from({ length: total }, (_, idx) => {
      const dayOffset = total - idx;
      const date = new Date(Date.UTC(2026, 0, 1 + dayOffset));
      const dd = String(date.getUTCDate()).padStart(2, '0');
      const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
      const yyyy = date.getUTCFullYear();
      return {
        saveDate: `${dd}/${mm}/${yyyy}`,
        clubName: 'KVV Zelzate',
        capturedAt: date.toISOString(),
        players: {},
      };
    });

    const normalized = normalizeProgressionArchive(raw);
    assert.equal(normalized.length, MAX_PROGRESSION_SNAPSHOTS);
    // Chronologically ascending: first is older than last
    assert.ok(compareProgressionSnapshots(normalized[0], normalized[normalized.length - 1]) < 0);
    // Newest entry (dayOffset = total) is retained at the tail
    assert.equal(normalized[normalized.length - 1].saveDate, raw[0].saveDate);
  });

  test('R557: normalizeProgressionArchive strips 0 and invalid persisted player attributes while keeping valid 1-20 values', () => {
    const normalized = normalizeProgressionArchive([
      {
        saveDate: '01/10/2026',
        clubName: 'KVV Zelzate',
        capturedAt: '2026-10-01T10:00:00Z',
        players: {
          1001: {
            uid: 1001,
            name: 'Fast Sync Player',
            position: 'MC',
            age: 21,
            attributes: {
              passing: 0,
              determination: 0,
              pace: -3,
              stamina: Number.NaN,
              vision: Number.POSITIVE_INFINITY,
              finishing: '14',
              tackling: 12,
              composure: 20,
              agility: 25,
            },
          },
          1002: {
            uid: 1002,
            name: 'No Attrs Player',
            position: 'DC',
            age: 24,
            attributes: null,
          },
        },
      },
    ]);

    assert.equal(normalized.length, 1);
    assert.deepEqual(normalized[0].players[1001].attributes, {
      tackling: 12,
      composure: 20,
      agility: 20,
    });
    assert.deepEqual(normalized[0].players[1002].attributes, {});
  });

  test('R768: normalizeProgressionArchive cleans worldwideU18Intake, strips CA/PA and raw attributes, and preserves legacy undefined vs empty {}', () => {
    const normalized = normalizeProgressionArchive([
      {
        saveDate: '01/02/2028',
        clubName: 'KVV Zelzate',
        capturedAt: '2028-02-01T10:00:00Z',
        players: {},
      },
      {
        saveDate: '15/02/2028',
        clubName: 'KVV Zelzate',
        capturedAt: '2028-02-15T10:00:00Z',
        players: {},
        worldwideU18Intake: {},
      },
      {
        saveDate: '18/03/2028',
        clubName: 'KVV Zelzate',
        capturedAt: '2028-03-18T10:00:00Z',
        players: {},
        worldwideU18Intake: {
          badNonObj: 'nope',
          badUid: { uid: 0, name: 'Zero', age: 16 },
          badName: { uid: 10, name: '   ', age: 16 },
          tooOld: { uid: 11, name: 'Senior Target', age: 19, position: 'ST' },
          zeroAge: { uid: 12, name: 'Unknown Age', age: 0, position: 'ST' },
          validProspect: {
            uid: 8001.2,
            name: '  Mateus Silva  ',
            position: '  ST (C)  ',
            age: 16,
            currentClub: '  Santos  ',
            nationality: '  Brazil  ',
            metaScore: 14.234,
            clubDnaFitPct: 86.4,
            bestArchetypeShortLabel: '  High-Press Winger  ',
            physicalEngineScore: 78.2,
            determination: 17,
            pace: 15,
            transferValue: 1_250_000,
            transferValueState: 'ok',
            // Attempted leaks that must be stripped
            ca: 115,
            pa: 182,
            currentAbility: 115,
            potentialAbility: 182,
            attributes: { pace: 15, finishing: 14 },
          },
          sparseProspect: {
            uid: 8002,
            name: 'Sparse Prospect',
            position: '',
            age: 17,
            metaScore: 99,
            clubDnaFitPct: -5,
            bestArchetypeShortLabel: '',
            physicalEngineScore: Number.NaN,
            determination: 0,
            pace: 0,
            transferValue: 'bad',
            transferValueState: 'bogus',
          },
        },
      },
    ]);

    assert.equal(normalized.length, 3);
    // Legacy snapshot without worldwideU18Intake stays undefined
    assert.equal(normalized[0].worldwideU18Intake, undefined);
    // Explicit empty map stays defined as {}
    assert.deepEqual(normalized[1].worldwideU18Intake, {});
    // Valid + sanitized entries
    const map = normalized[2].worldwideU18Intake;
    assert.ok(map);
    assert.deepEqual(Object.keys(map).sort(), ['8001', '8002']);

    const mateus = map[8001] as unknown as Record<string, unknown>;
    assert.equal(mateus.uid, 8001);
    assert.equal(mateus.name, 'Mateus Silva');
    assert.equal(mateus.position, 'ST (C)');
    assert.equal(mateus.age, 16);
    assert.equal(mateus.currentClub, 'Santos');
    assert.equal(mateus.nationality, 'Brazil');
    assert.equal(mateus.metaScore, 14.23);
    assert.equal(mateus.clubDnaFitPct, 86);
    assert.equal(mateus.bestArchetypeShortLabel, 'High-Press Winger');
    assert.equal(mateus.physicalEngineScore, 78);
    assert.equal(mateus.determination, 17);
    assert.equal(mateus.pace, 15);
    assert.equal(mateus.transferValue, 1_250_000);
    assert.equal(mateus.transferValueState, 'ok');
    assert.equal('ca' in mateus, false);
    assert.equal('pa' in mateus, false);
    assert.equal('currentAbility' in mateus, false);
    assert.equal('potentialAbility' in mateus, false);
    assert.equal('attributes' in mateus, false);

    const sparse = map[8002];
    assert.equal(sparse.position, 'MID');
    assert.equal(sparse.metaScore, null);
    assert.equal(sparse.clubDnaFitPct, null);
    assert.equal(sparse.bestArchetypeShortLabel, 'General');
    assert.equal(sparse.physicalEngineScore, 0);
    assert.equal(sparse.determination, 0);
    assert.equal(sparse.pace, 0);
    assert.equal(sparse.transferValue, null);
    assert.equal(sparse.transferValueState, undefined);
  });

  test('R783: normalizeProgressionArchive strips capped £300M U18 valuations and normalizes worldwideU18SeenUids', () => {
    const normalized = normalizeProgressionArchive([
      {
        saveDate: '01/02/2028',
        clubName: 'KVV Zelzate',
        capturedAt: '2028-02-01T10:00:00Z',
        players: {},
        worldwideU18Intake: {
          8101: {
            uid: 8101,
            name: 'Capped Prospect',
            position: 'ST (C)',
            age: 16,
            metaScore: 14,
            clubDnaFitPct: 80,
            bestArchetypeShortLabel: 'Poacher',
            physicalEngineScore: 75,
            determination: 15,
            pace: 16,
            transferValue: 300_000_000,
            transferValueState: 'capped',
          },
          8102: {
            uid: 8102,
            name: 'Unset Prospect',
            position: 'MC',
            age: 17,
            metaScore: 13,
            clubDnaFitPct: 74,
            bestArchetypeShortLabel: 'Box-to-Box',
            physicalEngineScore: 70,
            determination: 14,
            pace: 14,
            transferValue: 500_000,
            transferValueState: 'unset',
          },
        },
        worldwideU18SeenUids: [8101, 8102.4, 8101, 0, -5, Number.NaN, 'bad', 9999],
      },
      {
        saveDate: '01/01/2028',
        clubName: 'KVV Zelzate',
        capturedAt: '2028-01-01T10:00:00Z',
        players: {},
        worldwideU18SeenUids: 'not-an-array',
      },
    ]);

    assert.equal(normalized.length, 2);
    // Legacy/non-array worldwideU18SeenUids stays undefined
    assert.equal(normalized[0].worldwideU18SeenUids, undefined);
    // Capped and unset transferValues normalize to null
    assert.equal(normalized[1].worldwideU18Intake?.[8101]?.transferValue, null);
    assert.equal(normalized[1].worldwideU18Intake?.[8101]?.transferValueState, 'capped');
    assert.equal(normalized[1].worldwideU18Intake?.[8102]?.transferValue, null);
    assert.equal(normalized[1].worldwideU18Intake?.[8102]?.transferValueState, 'unset');
    // worldwideU18SeenUids deduplicates positive finite rounded integers
    assert.deepEqual(normalized[1].worldwideU18SeenUids, [8101, 8102, 9999]);
  });

  test('R774: normalizeFormerPlayersMap rejects invalid inputs, falls back status to retired_or_removed, trims fields, clamps abilityStars, and caps at 150 entries', () => {
    // Build a 160-entry map to verify the 150-entry cap
    const oversizedFormerPlayers: Record<string, unknown> = {};
    for (let i = 1; i <= 160; i += 1) {
      oversizedFormerPlayers[String(5000 + i)] = {
        uid: 5000 + i,
        name: `Departed ${i}`,
        position: 'MC',
        age: 24,
        status: 'at_new_club',
        currentClub: 'Club X',
        attributes: { passing: 13 },
      };
    }

    const normalized = normalizeProgressionArchive([
      {
        saveDate: '01/01/2028',
        clubName: 'KVV Zelzate',
        capturedAt: '2028-01-01T10:00:00Z',
        players: {},
        formerPlayers: 'not-a-record',
      },
      {
        saveDate: '01/02/2028',
        clubName: 'KVV Zelzate',
        capturedAt: '2028-02-01T10:00:00Z',
        players: {},
        formerPlayers: {
          badPrimitive: 'invalid',
          zeroUid: { uid: 0, name: 'Zero' },
          negUid: { uid: -4, name: 'Neg' },
          nanKey: { name: 'NaN Key' },
        },
      },
      {
        saveDate: '01/03/2028',
        clubName: 'KVV Zelzate',
        capturedAt: '2028-03-01T10:00:00Z',
        players: {},
        formerPlayers: {
          '3001': {
            uid: 3001.4,
            name: '  Lukas Peeters  ',
            position: '  ST (C)  ',
            age: 25.6,
            status: 'on_loan',
            currentClub: '  KV Kortrijk  ',
            parentClub: '  KVV Zelzate  ',
            onLoan: true,
            isFreeAgent: false,
            abilityStars: 7.5, // clamped to 5
            attributes: { finishing: 15, pace: 99 },
          },
          '3002': {
            // uid omitted -> falls back to key '3002'
            name: '   ',
            position: '   ',
            age: Number.NaN,
            status: 'bogus_status', // falls back to retired_or_removed
            currentClub: '   ',
            parentClub: '   ',
            isFreeAgent: true,
            abilityStars: 0, // <= 0 omitted
            attributes: { passing: 12 },
          },
          '3003': {
            uid: 3003,
            name: 'Valid Stars',
            position: 'DC',
            age: 27,
            status: 'free_agent',
            abilityStars: 3.5,
            attributes: {},
          },
        },
      },
      {
        saveDate: '01/04/2028',
        clubName: 'KVV Zelzate',
        capturedAt: '2028-04-01T10:00:00Z',
        players: {},
        formerPlayers: oversizedFormerPlayers,
      },
    ]);

    assert.equal(normalized.length, 4);
    assert.equal(normalized[0].formerPlayers, undefined);
    assert.equal(normalized[1].formerPlayers, undefined);

    const fp = normalized[2].formerPlayers;
    assert.ok(fp);
    assert.deepEqual(Object.keys(fp).sort(), ['3001', '3002', '3003']);

    assert.deepEqual(fp[3001], {
      uid: 3001,
      name: 'Lukas Peeters',
      position: 'ST (C)',
      age: 26,
      status: 'on_loan',
      currentClub: 'KV Kortrijk',
      onLoan: true,
      parentClub: 'KVV Zelzate',
      abilityStars: 5,
      attributes: { finishing: 15, pace: 20 },
    });

    assert.deepEqual(fp[3002], {
      uid: 3002,
      name: '',
      position: '',
      age: 0,
      status: 'retired_or_removed',
      isFreeAgent: true,
      attributes: { passing: 12 },
    });
    assert.equal('currentClub' in fp[3002], false);
    assert.equal('parentClub' in fp[3002], false);
    assert.equal('abilityStars' in fp[3002], false);

    assert.equal(fp[3003].status, 'free_agent');
    assert.equal(fp[3003].abilityStars, 3.5);

    // 150-entry cap enforced
    const capped = normalized[3].formerPlayers;
    assert.ok(capped);
    assert.equal(Object.keys(capped).length, 150);
  });
});
