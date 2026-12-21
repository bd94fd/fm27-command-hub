/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  normalizeShortlistAgentQuotes,
  normalizeSingleAgentQuote,
  upsertShortlistAgentQuote,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
} from './shortlistAgentQuotesSchema';
import {
  clearDismissedTargetsInSquad,
  computeAdaptiveWageCeiling,
  findDismissedTargetsInSquad,
} from './shortlistAgentQuotes';
import { normalizeProgressionArchive } from './progressionArchiveSchema';
import { buildProgressionSnapshot, evaluateDismissedTargetRecheck } from './progressionDiff';

function makePlayer(
  uid: number,
  name: string,
  overrides: Partial<PlayerRecord> = {},
): PlayerRecord {
  return {
    id: `p-${uid}`,
    uid,
    name,
    position: 'MC',
    number: 8,
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.15,
    assists: 2,
    xA: 1.8,
    xAPer90: 0.18,
    drbPer90: 1.1,
    prPassesPer90: 5.0,
    hdrPct: 50,
    intPer90: 1.4,
    tckPct: 72,
    personality: 'Resolute',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2029-06-30',
    contractExpiryMonths: 24,
    nation: 'England',
    wagePw: 5000,
    status: 'Starter',
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Pressing Midfielder',
    notes: '',
    attributes: { pace: 13, passing: 14, vision: 14, stamina: 14 },
    ...overrides,
  };
}

function makeTarget(
  uid: number,
  name: string,
  overrides: Partial<RecruitmentTarget> = {},
): RecruitmentTarget {
  return {
    uid,
    name,
    age: 23,
    nationality: 'Portugal',
    primaryPosition: 'DC',
    currentClub: 'SL Benfica',
    currentWagePw: 12000,
    transferValue: 10_000_000,
    transferValueState: 'ok',
    demandedWageEur: 18000,
    contractExpiryMonths: 18,
    expires: '2029-06-30',
    isFreeAgent: false,
    personality: 'Resolute',
    secondaryPositions: [],
    attributes: { tackling: 15, marking: 15, composure: 14 },
    ...overrides,
  };
}

describe('R602: Dismissal baseline schema & ProgressionSnapshot budget fields', () => {
  test('normalizes dismissedSaveDate, dismissedClubName, and dismissedWageBudgetWeekly while keeping legacy records valid', () => {
    const modern = normalizeSingleAgentQuote({
      targetUid: 101,
      interest: 'unsure',
      dealType: 'permanent',
      quotedWagePw: 22000,
      quotedFee: 12_000_000,
      updatedAt: '2027-08-15',
      dismissReason: 'too_expensive',
      dismissedAt: '2027-08-15',
      dismissedSaveDate: '2027-08-10',
      dismissedClubName: '  Brighton  ',
      dismissedWageBudgetWeekly: 150000.4,
    });
    assert.ok(modern);
    assert.equal(modern.dismissedSaveDate, '2027-08-10');
    assert.equal(modern.dismissedClubName, 'Brighton');
    assert.equal(modern.dismissedWageBudgetWeekly, 150000);

    // Legacy record without dismissedSaveDate or budget remains valid
    const legacy = normalizeSingleAgentQuote({
      targetUid: 102,
      interest: 'not_interested',
      dealType: 'permanent',
      quotedWagePw: null,
      quotedFee: null,
      updatedAt: '2027-07-01',
      dismissReason: 'unwilling',
      dismissedAt: '2027-07-01',
    });
    assert.ok(legacy);
    assert.equal(legacy.dismissReason, 'unwilling');
    assert.equal(legacy.dismissedSaveDate, undefined);
    assert.equal(legacy.dismissedWageBudgetWeekly, undefined);

    // Restoring (clearing dismissReason) strips dismissal baseline fields
    const restored = normalizeSingleAgentQuote({
      ...modern,
      dismissReason: undefined,
    });
    assert.ok(restored);
    assert.equal(restored.dismissReason, undefined);
    assert.equal(restored.dismissedSaveDate, undefined);
    assert.equal(restored.dismissedClubName, undefined);
    assert.equal(restored.dismissedWageBudgetWeekly, undefined);

    const map = normalizeShortlistAgentQuotes({ '101': modern, '102': legacy });
    assert.equal(Object.keys(map).length, 2);

    const upserted = upsertShortlistAgentQuote({}, modern);
    assert.equal(upserted['101']?.dismissedSaveDate, '2027-08-10');
  });

  test('buildProgressionSnapshot & normalizeProgressionArchive store optional club budgets and preserve legacy snapshots', () => {
    const snapWithBudgets = buildProgressionSnapshot(
      '2027-08-01',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-08-01T10:00:00Z',
      [makeTarget(201, 'Tomas Araujo')],
      undefined,
      { wageBudgetWeekly: 160000, transferBudget: 25_000_000 },
    );
    assert.equal(snapWithBudgets.clubWageBudgetWeekly, 160000);
    assert.equal(snapWithBudgets.clubTransferBudget, 25_000_000);

    // Legacy snapshot without budget fields normalizes cleanly
    const legacySnap = buildProgressionSnapshot(
      '2027-07-01',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-07-01T10:00:00Z',
    );
    assert.equal(legacySnap.clubWageBudgetWeekly, undefined);
    assert.equal(legacySnap.clubTransferBudget, undefined);

    const normalized = normalizeProgressionArchive([snapWithBudgets, legacySnap]);
    assert.equal(normalized.length, 2);
    assert.equal(normalized[0]?.clubWageBudgetWeekly, undefined);
    assert.equal(normalized[1]?.clubWageBudgetWeekly, 160000);
    assert.equal(normalized[1]?.clubTransferBudget, 25_000_000);
  });
});

describe('R602: evaluateDismissedTargetRecheck triggers, legacy fallback & squad auto-clear', () => {
  test('flags free agency, Bosman <=6m, price drop, release clause drop, club move, >=10% wage budget rise, and >=120d window', () => {
    const baseSnap = buildProgressionSnapshot(
      '2027-08-01',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-08-01T10:00:00Z',
      [
        makeTarget(201, 'Tomas Araujo', { isFreeAgent: false, transferValue: 15_000_000 }),
        makeTarget(202, 'Assan Ouedraogo', {
          currentClub: 'RB Leipzig',
          contractExpiryMonths: 11,
          expires: '2028-06-30',
          transferValue: 18_000_000,
        }),
        makeTarget(203, 'Price Drop Target', {
          transferValue: 10_000_000,
          contractDetails: {
            promisedPlayingTime: '',
            optionalExtensionYears: 0,
            bonuses: {},
            loanWageContributionPct: null,
            releaseClauses: [{ type: 'minimum_fee', amount: 14_000_000 }],
          },
        }),
        makeTarget(204, 'Club Mover', {
          currentClub: 'Genoa',
          transferValue: 8_000_000,
        }),
        makeTarget(205, 'Unwilling Target', {
          currentClub: 'Genoa',
          transferValue: 8_000_000,
        }),
      ],
      undefined,
      { wageBudgetWeekly: 150_000, transferBudget: 20_000_000 },
    );

    const latestSnap = buildProgressionSnapshot(
      '2028-01-15',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk'), makePlayer(206, 'Luka Sucic')],
      '2028-01-15T10:00:00Z',
      [
        makeTarget(201, 'Tomas Araujo', {
          isFreeAgent: true,
          currentClub: '',
          transferValue: 0,
          transferValueState: 'zero',
        }),
        makeTarget(202, 'Assan Ouedraogo', {
          currentClub: 'RB Leipzig',
          contractExpiryMonths: 5,
          expires: '2028-06-30',
          transferValue: 18_000_000,
        }),
        makeTarget(203, 'Price Drop Target', {
          transferValue: 7_500_000,
          contractDetails: {
            promisedPlayingTime: '',
            optionalExtensionYears: 0,
            bonuses: {},
            loanWageContributionPct: null,
            releaseClauses: [{ type: 'minimum_fee', amount: 9_000_000 }],
          },
        }),
        makeTarget(204, 'Club Mover', {
          currentClub: 'Fiorentina',
          transferValue: 8_000_000,
        }),
        makeTarget(205, 'Unwilling Target', {
          currentClub: 'Genoa',
          transferValue: 8_000_000,
        }),
      ],
      undefined,
      { wageBudgetWeekly: 171_000, transferBudget: 24_000_000 }, // +14% wage budget
    );

    const quotes: ShortlistAgentQuoteMap = {
      '201': {
        targetUid: 201,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 22_000,
        quotedFee: 15_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
        dismissedAt: '2027-08-01',
        dismissedSaveDate: '2027-08-01',
        dismissedWageBudgetWeekly: 150_000,
      },
      '202': {
        targetUid: 202,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 24_000,
        quotedFee: 18_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
        dismissedAt: '2027-08-01',
        dismissedSaveDate: '2027-08-01',
        dismissedWageBudgetWeekly: 150_000,
      },
      '203': {
        targetUid: 203,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: 10_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'other',
        dismissedAt: '2027-08-01',
        dismissedSaveDate: '2027-08-01',
      },
      '204': {
        targetUid: 204,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: null,
        updatedAt: '2027-08-01',
        dismissReason: 'wrong_profile',
        dismissedAt: '2027-08-01',
        dismissedSaveDate: '2027-08-01',
      },
      '205': {
        targetUid: 205,
        interest: 'not_interested',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: null,
        updatedAt: '2027-08-01',
        dismissReason: 'unwilling',
        dismissedAt: '2027-08-01',
        dismissedSaveDate: '2027-08-01',
      },
      '206': {
        targetUid: 206,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 18_000,
        quotedFee: 10_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
        dismissedAt: '2027-08-01',
        dismissedSaveDate: '2027-08-01',
      },
    };

    const report = evaluateDismissedTargetRecheck({
      archive: [baseSnap, latestSnap],
      agentQuotes: quotes,
      clubName: 'Brighton',
      currencySymbol: '£',
    });

    // Luka Sucic (206) joined the squad -> reported in signedIntoSquad and excluded from items
    assert.deepEqual(report.signedIntoSquad, [{ uid: 206, name: 'Luka Sucic' }]);
    assert.equal(
      report.items.some((i) => i.uid === 206),
      false,
    );

    const byUid = new Map(report.items.map((item) => [item.uid, item]));
    assert.ok(byUid.get(201)?.triggers.some((t) => t.kind === 'free_agent'));
    assert.ok(byUid.get(202)?.triggers.some((t) => t.kind === 'bosman_6m'));
    assert.ok(
      byUid
        .get(202)
        ?.triggers.some((t) => t.kind === 'wage_budget_rise' && t.label === 'Wage Budget +14%'),
    );
    assert.ok(byUid.get(203)?.triggers.some((t) => t.kind === 'price_drop'));
    assert.ok(byUid.get(203)?.triggers.some((t) => t.kind === 'clause_drop'));
    // Non-too_expensive dismissal should NOT receive wage_budget_rise
    assert.equal(
      byUid.get(203)?.triggers.some((t) => t.kind === 'wage_budget_rise'),
      false,
    );
    assert.ok(
      byUid
        .get(204)
        ?.triggers.some((t) => t.kind === 'club_move' && t.label === 'Moved → Fiorentina'),
    );
    assert.ok(byUid.get(205)?.triggers.some((t) => t.kind === 'new_window_120d'));
  });

  test('does not re-trigger after Keep Hidden updates dismissedSaveDate to latest save date, and falls back cleanly for legacy records', () => {
    const s1 = buildProgressionSnapshot(
      '2027-08-01',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-08-01T10:00:00Z',
      [makeTarget(301, 'Legacy Target', { isFreeAgent: false })],
    );
    const s2 = buildProgressionSnapshot(
      '2027-09-15',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-09-15T10:00:00Z',
      [makeTarget(301, 'Legacy Target', { isFreeAgent: true })],
    );

    // Legacy quote without dismissedSaveDate falls back to previous snapshot (s1)
    const legacyQuote: ShortlistAgentQuote = {
      targetUid: 301,
      interest: 'unsure',
      dealType: 'permanent',
      quotedWagePw: null,
      quotedFee: null,
      updatedAt: '2027-08-05',
      dismissReason: 'too_expensive',
      dismissedAt: '2027-08-05',
    };
    const firstReport = evaluateDismissedTargetRecheck({
      archive: [s1, s2],
      agentQuotes: { '301': legacyQuote },
      clubName: 'Brighton',
    });
    assert.equal(firstReport.items.length, 1);
    assert.equal(firstReport.items[0]?.triggers[0]?.kind, 'free_agent');

    // After Keep Hidden updates dismissedSaveDate to s2.saveDate, no trigger fires
    const keptHiddenQuote: ShortlistAgentQuote = {
      ...legacyQuote,
      dismissedSaveDate: '2027-09-15',
    };
    const secondReport = evaluateDismissedTargetRecheck({
      archive: [s1, s2],
      agentQuotes: { '301': keptHiddenQuote },
      clubName: 'Brighton',
    });
    assert.equal(secondReport.items.length, 0);
  });

  test('does not trigger wage_budget_rise when increase is under 10%', () => {
    const s1 = buildProgressionSnapshot(
      '2027-08-01',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-08-01T10:00:00Z',
      [makeTarget(401, 'Expensive Player')],
      undefined,
      { wageBudgetWeekly: 100_000 },
    );
    const s2 = buildProgressionSnapshot(
      '2027-09-01',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-09-01T10:00:00Z',
      [makeTarget(401, 'Expensive Player')],
      undefined,
      { wageBudgetWeekly: 109_000 }, // +9%
    );

    const report = evaluateDismissedTargetRecheck({
      archive: [s1, s2],
      agentQuotes: {
        '401': {
          targetUid: 401,
          interest: 'unsure',
          dealType: 'permanent',
          quotedWagePw: 20_000,
          quotedFee: 10_000_000,
          updatedAt: '2027-08-01',
          dismissReason: 'too_expensive',
          dismissedSaveDate: '2027-08-01',
          dismissedWageBudgetWeekly: 100_000,
        },
      },
      clubName: 'Brighton',
    });
    assert.equal(report.items.length, 0);
  });

  test('R658: rejects unset price drops and reversed snapshot overrides in evaluateDismissedTargetRecheck', () => {
    const julySnap = buildProgressionSnapshot(
      '2027-07-01',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-07-01T10:00:00Z',
      [
        makeTarget(601, 'Risen Target', { transferValue: 8_000_000, transferValueState: 'ok' }),
        makeTarget(602, 'Unset Target', { transferValue: 10_000_000, transferValueState: 'ok' }),
      ],
    );
    const augustSnap = buildProgressionSnapshot(
      '2027-08-01',
      'Brighton',
      [makePlayer(1, 'Lewis Dunk')],
      '2027-08-01T10:00:00Z',
      [
        makeTarget(601, 'Risen Target', { transferValue: 12_000_000, transferValueState: 'ok' }),
        makeTarget(602, 'Unset Target', { transferValue: 0, transferValueState: 'unset' }),
      ],
    );

    const quotes: ShortlistAgentQuoteMap = {
      '601': {
        targetUid: 601,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 20_000,
        quotedFee: 12_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
        dismissedAt: '2027-08-01',
        dismissedSaveDate: '2027-08-01',
      },
      '602': {
        targetUid: 602,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 20_000,
        quotedFee: 10_000_000,
        updatedAt: '2027-07-01',
        dismissReason: 'too_expensive',
        dismissedAt: '2027-07-01',
        dismissedSaveDate: '2027-07-01',
      },
    };

    // 1. Forward diff from July -> August: 'ok' (£10M) -> 'unset' (£0) emits zero price_drop triggers
    const forward = evaluateDismissedTargetRecheck({
      archive: [julySnap, augustSnap],
      agentQuotes: quotes,
      clubName: 'Brighton',
      currencySymbol: '£',
    });
    assert.equal(forward.items.length, 0);

    // 2. Historical override (2027-07-01 latest) against future 2027-08-01 dismissal emits zero items
    const historicalOverride = evaluateDismissedTargetRecheck({
      archive: [julySnap, augustSnap],
      agentQuotes: quotes,
      clubName: 'Brighton',
      currencySymbol: '£',
      latestSnapshotOverride: julySnap,
    });
    assert.equal(historicalOverride.items.length, 0);

    // 3. Explicit reversed baseline/latest overrides emit zero items
    const reversedOverride = evaluateDismissedTargetRecheck({
      archive: [julySnap, augustSnap],
      agentQuotes: quotes,
      clubName: 'Brighton',
      currencySymbol: '£',
      baselineSnapshotOverride: augustSnap,
      latestSnapshotOverride: julySnap,
    });
    assert.equal(reversedOverride.items.length, 0);
  });
});

describe('R602: Adaptive wage ceiling & squad auto-clear helpers', () => {
  test('computeAdaptiveWageCeiling requires >=2 Too Expensive refusals with quoted wages and respects club wage budget', () => {
    const singleRefusal: ShortlistAgentQuoteMap = {
      '1': {
        targetUid: 1,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 22_000,
        quotedFee: 10_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
      },
    };
    assert.equal(computeAdaptiveWageCeiling(singleRefusal, 200_000), null);

    const twoRefusals: ShortlistAgentQuoteMap = {
      ...singleRefusal,
      '2': {
        targetUid: 2,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 25_000,
        quotedFee: 12_000_000,
        updatedAt: '2027-08-02',
        dismissReason: 'too_expensive',
      },
    };
    const hintHighBudget = computeAdaptiveWageCeiling(twoRefusals, 200_000);
    assert.ok(hintHighBudget);
    assert.equal(hintHighBudget.refusalCount, 2);
    assert.equal(hintHighBudget.lowestRefusedWagePw, 22_000);
    assert.equal(hintHighBudget.suggestedMaxWagePw, 19_800);

    // Tighter club wage budget further caps the suggested weekly wage ceiling
    const hintTightBudget = computeAdaptiveWageCeiling(twoRefusals, 100_000);
    assert.ok(hintTightBudget);
    assert.equal(hintTightBudget.suggestedMaxWagePw, 15_000);
  });

  test('findDismissedTargetsInSquad and clearDismissedTargetsInSquad auto-clear signed players and ignore trialists', () => {
    const quotes: ShortlistAgentQuoteMap = {
      '501': {
        targetUid: 501,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: 18_000,
        quotedFee: 8_000_000,
        updatedAt: '2027-08-01',
        dismissReason: 'too_expensive',
      },
      '502': {
        targetUid: 502,
        interest: 'not_interested',
        dealType: 'free',
        quotedWagePw: null,
        quotedFee: 0,
        updatedAt: '2027-08-01',
        dismissReason: 'unwilling',
      },
      '503': {
        targetUid: 503,
        interest: 'interested',
        dealType: 'permanent',
        quotedWagePw: 10_000,
        quotedFee: 4_000_000,
        updatedAt: '2027-08-01',
      },
    };

    const squad = [
      makePlayer(501, 'Luka Sucic'),
      makePlayer(502, 'Trialist Player', { onTrial: true }),
      makePlayer(503, 'Interested Signed Player'),
    ];

    const matches = findDismissedTargetsInSquad(quotes, squad);
    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.uid, 501);

    const { nextQuotes, cleared } = clearDismissedTargetsInSquad(quotes, squad);
    assert.deepEqual(cleared, [{ uid: 501, name: 'Luka Sucic' }]);
    assert.equal(nextQuotes['501'], undefined);
    assert.ok(nextQuotes['502']);
    assert.ok(nextQuotes['503']);
  });
});
