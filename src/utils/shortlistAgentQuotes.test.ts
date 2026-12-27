/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  keepDismissedAgentQuoteHidden,
  restoreDismissedAgentQuote,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
} from './shortlistAgentQuotes';

function makeQuote(overrides: Partial<ShortlistAgentQuote> = {}): ShortlistAgentQuote {
  return {
    targetUid: 101,
    interest: 'not_interested',
    dealType: 'permanent',
    quotedWagePw: null,
    quotedFee: null,
    notes: '',
    updatedAt: '2026-08-01',
    dismissReason: 'too_expensive',
    dismissedAt: '2026-08-01',
    dismissedSaveDate: '01/08/2026',
    dismissedClubName: 'KVV Zelzate',
    dismissedWageBudgetWeekly: 12000,
    ...overrides,
  };
}

describe('R696 shortlistAgentQuotes restore & keep-hidden helpers', () => {
  test('restoreDismissedAgentQuote removes quote when only dismissal metadata was saved', () => {
    const map: ShortlistAgentQuoteMap = { '101': makeQuote({ targetUid: 101 }) };
    const result = restoreDismissedAgentQuote(map, 101, { today: '2026-12-21' });
    assert.equal(result.action, 'removed');
    assert.equal(result.updatedQuote, null);
    assert.equal(result.nextQuotes['101'], undefined);
  });

  test('restoreDismissedAgentQuote strips dismissal metadata and flips not_interested to unsure when quote has substantive details', () => {
    const map: ShortlistAgentQuoteMap = {
      '102': makeQuote({
        targetUid: 102,
        interest: 'not_interested',
        quotedWagePw: 2500,
        notes: 'Ask again in January',
      }),
    };
    const result = restoreDismissedAgentQuote(map, 102, { today: '2026-12-21' });
    assert.equal(result.action, 'updated');
    assert.ok(result.updatedQuote);
    assert.equal(result.updatedQuote.interest, 'unsure');
    assert.equal(result.updatedQuote.quotedWagePw, 2500);
    assert.equal(result.updatedQuote.notes, 'Ask again in January');
    assert.equal(result.updatedQuote.updatedAt, '2026-12-21');
    assert.equal(result.updatedQuote.dismissReason, undefined);
    assert.equal(result.updatedQuote.dismissedSaveDate, undefined);
  });

  test('restoreDismissedAgentQuote preserves interested status when substantive quote is restored and returns noop for missing uid', () => {
    const map: ShortlistAgentQuoteMap = {
      '103': makeQuote({
        targetUid: 103,
        interest: 'interested',
        quotedFee: 150000,
        dismissReason: 'too_expensive',
      }),
    };
    const result = restoreDismissedAgentQuote(map, 103, { today: '2026-12-21' });
    assert.equal(result.action, 'updated');
    assert.equal(result.updatedQuote?.interest, 'interested');

    const noop = restoreDismissedAgentQuote(map, 999);
    assert.equal(noop.action, 'noop');
    assert.equal(noop.nextQuotes, map);
  });

  test('keepDismissedAgentQuoteHidden advances dismissedSaveDate and preserves existing dismissal fields', () => {
    const map: ShortlistAgentQuoteMap = {
      '104': makeQuote({
        targetUid: 104,
        dismissReason: 'too_expensive',
        dismissedSaveDate: '01/08/2026',
      }),
    };
    const result = keepDismissedAgentQuoteHidden(map, {
      uid: 104,
      dismissReason: 'too_expensive',
      latestSaveDate: '15/01/2027',
      clubName: 'KVV Zelzate',
      wageBudgetWeekly: 18500,
      today: '2026-12-21',
    });
    assert.ok(result.updatedQuote);
    assert.equal(result.updatedQuote.dismissedSaveDate, '15/01/2027');
    assert.equal(result.updatedQuote.dismissedWageBudgetWeekly, 18500);
    assert.equal(result.updatedQuote.updatedAt, '2026-12-21');

    const missing = keepDismissedAgentQuoteHidden(map, {
      uid: 999,
      dismissReason: 'too_expensive',
      latestSaveDate: '15/01/2027',
    });
    assert.equal(missing.updatedQuote, null);
    assert.equal(missing.nextQuotes, map);
  });
});

describe('R742 cross-UID & normalized-name agent quote lookup', () => {
  test('applyAgentQuotesToTargets, buildResolvedAgentQuoteMap, and formatAgentQuotesForAnalyst resolve quotes across duplicate UIDs and normalized names', async () => {
    const { applyAgentQuotesToTargets, buildResolvedAgentQuoteMap, formatAgentQuotesForAnalyst } =
      await import('./shortlistAgentQuotes');

    const freshInGameTarget = {
      uid: 1001,
      name: 'Jean-Luc Rossi',
      club: 'RFC Liege',
      nationality: 'Belgium',
      age: 22,
      primaryPosition: 'ST',
      positionText: 'ST',
      transferValue: 90_000,
      transferValueState: 'ok' as const,
      demandedWageEur: 1200,
      isFreeAgent: false,
      isLoanCandidate: false,
      contractExpiryDmy: '30/06/2028',
      contractExpiryMonths: 9,
      attributes: {},
    };
    const pinnedAliasTarget = {
      ...freshInGameTarget,
      uid: 9001,
      name: '  jean-luc rossi ',
    };
    const unchangedTarget = {
      ...freshInGameTarget,
      uid: 2002,
      name: 'Other Player',
    };

    const quotes: ShortlistAgentQuoteMap = {
      '9001': makeQuote({
        targetUid: 9001,
        interest: 'interested',
        dealType: 'free',
        quotedWagePw: 850,
        quotedFee: 0,
        notes: 'Eager to sign',
        dismissReason: undefined,
      }),
    };

    const overlaid = applyAgentQuotesToTargets([freshInGameTarget, unchangedTarget], quotes, [
      freshInGameTarget,
      pinnedAliasTarget,
    ]);
    assert.equal(overlaid[0].uid, 1001);
    assert.equal(overlaid[0].isFreeAgent, true);
    assert.equal(overlaid[0].transferValue, 0);
    assert.equal(overlaid[0].demandedWageEur, 850);
    assert.equal(overlaid[1], unchangedTarget, 'Unmatched target reference should be preserved');

    const resolvedMap = buildResolvedAgentQuoteMap([freshInGameTarget], quotes, [
      freshInGameTarget,
      pinnedAliasTarget,
    ]);
    assert.equal(resolvedMap['1001']?.quotedWagePw, 850);

    const formatted = formatAgentQuotesForAnalyst([freshInGameTarget], quotes, 650, '£', [
      freshInGameTarget,
      pinnedAliasTarget,
    ]);
    assert.ok(formatted?.includes('Jean-Luc Rossi (ST)'));
    assert.ok(formatted?.includes('Eager to sign'));

    // Direct UID quote takes precedence over alias UID quote without emitting duplicate lines
    const dualQuotes: ShortlistAgentQuoteMap = {
      ...quotes,
      '1001': makeQuote({
        targetUid: 1001,
        interest: 'interested',
        dealType: 'permanent',
        quotedWagePw: 1100,
        quotedFee: 50_000,
        notes: 'Direct UID quote wins',
        dismissReason: undefined,
      }),
    };
    const dualFormatted = formatAgentQuotesForAnalyst([freshInGameTarget], dualQuotes, 650, '£', [
      freshInGameTarget,
      pinnedAliasTarget,
    ]);
    assert.ok(dualFormatted?.includes('Direct UID quote wins'));
    assert.ok(!dualFormatted?.includes('Eager to sign'));
  });

  test('R749: shortlistAgentQuotesDismissal covers restore and keep-hidden fallback branches', () => {
    const feeOnly = restoreDismissedAgentQuote(
      {
        '301': makeQuote({
          targetUid: 301,
          interest: 'interested',
          quotedWagePw: null,
          quotedFee: 25_000,
          notes: '',
        }),
      },
      301,
    );
    assert.equal(feeOnly.action, 'updated');
    assert.equal(feeOnly.updatedQuote?.interest, 'interested');
    assert.match(feeOnly.updatedQuote?.updatedAt ?? '', /^\d{4}-\d{2}-\d{2}$/);

    const notesOnly = restoreDismissedAgentQuote(
      {
        '302': makeQuote({
          targetUid: 302,
          interest: 'not_interested',
          quotedWagePw: 0,
          quotedFee: 0,
          notes: 'Check again in January',
        }),
      },
      302,
      { today: '2026-12-23' },
    );
    assert.equal(notesOnly.action, 'updated');
    assert.equal(notesOnly.updatedQuote?.interest, 'unsure');
    assert.equal(notesOnly.updatedQuote?.updatedAt, '2026-12-23');

    const keepMinimal = keepDismissedAgentQuoteHidden(
      {
        '303': makeQuote({
          targetUid: 303,
          dismissReason: undefined,
          dismissedAt: undefined,
          dismissedSaveDate: '10/08/2026',
          dismissedClubName: 'Existing FC',
          dismissedWageBudgetWeekly: undefined,
        }),
      },
      {
        uid: 303,
        dismissReason: 'unwilling',
        clubName: '   ',
      },
    );
    assert.equal(keepMinimal.updatedQuote?.dismissReason, 'unwilling');
    assert.equal(keepMinimal.updatedQuote?.dismissedSaveDate, '10/08/2026');
    assert.equal(keepMinimal.updatedQuote?.dismissedClubName, 'Existing FC');
    assert.equal(keepMinimal.updatedQuote?.dismissedWageBudgetWeekly, null);
    assert.match(keepMinimal.updatedQuote?.dismissedAt ?? '', /^\d{4}-\d{2}-\d{2}$/);

    const keepActiveDate = keepDismissedAgentQuoteHidden(
      {
        '304': makeQuote({
          targetUid: 304,
          dismissedSaveDate: '10/08/2026',
          dismissedWageBudgetWeekly: 9000,
        }),
      },
      {
        uid: 304,
        dismissReason: 'too_expensive',
        activeSaveDate: '01/09/2026',
        clubName: 'New Club',
        today: '2026-12-23',
      },
    );
    assert.equal(keepActiveDate.updatedQuote?.dismissedSaveDate, '01/09/2026');
    assert.equal(keepActiveDate.updatedQuote?.dismissedClubName, 'New Club');
    assert.equal(keepActiveDate.updatedQuote?.dismissedWageBudgetWeekly, 9000);
  });
});

describe('R854 same-tab shortlistAgentQuotes sync', () => {
  test('writeShortlistAgentQuotes notifies same-tab listeners in persistent and Demo Mode storage with strict isolation', async () => {
    const { createMemoryStorage } = await import('./browserStorage.ts');
    const { subscribeShortlistAgentQuotesUpdates, writeShortlistAgentQuotes } =
      await import('./shortlistAgentQuotesSchema.ts');

    const persistentBacking = new Map<string, string>();
    const persistentStorage = {
      getItem: (key: string) => persistentBacking.get(key) ?? null,
      setItem: (key: string, value: string) => {
        persistentBacking.set(key, value);
      },
      removeItem: (key: string) => {
        persistentBacking.delete(key);
      },
    };
    const demoStorage = createMemoryStorage();
    const throwingStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };

    let persistentCalls = 0;
    let demoCalls = 0;
    let throwingCalls = 0;

    const unsubPersistent = subscribeShortlistAgentQuotesUpdates(() => {
      persistentCalls += 1;
    }, persistentStorage);
    const unsubDemo = subscribeShortlistAgentQuotesUpdates(() => {
      demoCalls += 1;
    }, demoStorage);
    const unsubThrowing = subscribeShortlistAgentQuotesUpdates(() => {
      throwingCalls += 1;
    }, throwingStorage);

    try {
      const quoteMap = { '101': makeQuote({ targetUid: 101 }) };
      assert.equal(writeShortlistAgentQuotes(quoteMap, persistentStorage).ok, true);
      assert.equal(persistentCalls, 1);
      assert.equal(demoCalls, 0);

      assert.equal(writeShortlistAgentQuotes(quoteMap, demoStorage).ok, true);
      assert.equal(demoCalls, 1);
      assert.equal(persistentCalls, 1);

      // Failed writes must not notify same-tab subscribers
      assert.equal(writeShortlistAgentQuotes(quoteMap, throwingStorage).ok, false);
      assert.equal(throwingCalls, 0);

      // Unsubscribing stops further notifications
      unsubPersistent();
      assert.equal(writeShortlistAgentQuotes(quoteMap, persistentStorage).ok, true);
      assert.equal(persistentCalls, 1);
    } finally {
      unsubPersistent();
      unsubDemo();
      unsubThrowing();
    }
  });
});
