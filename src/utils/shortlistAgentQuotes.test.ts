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
