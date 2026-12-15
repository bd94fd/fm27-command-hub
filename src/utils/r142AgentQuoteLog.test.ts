import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  applyAgentQuotesToTargets,
  formatAgentQuoteBadge,
  formatAgentQuotesForAnalyst,
  readShortlistAgentQuotes,
  removeShortlistAgentQuote,
  SHORTLIST_AGENT_QUOTES_KEY,
  upsertShortlistAgentQuote,
  writeShortlistAgentQuotes,
} from './shortlistAgentQuotes';
import { AgentQuoteEditorModal } from '../components/recruitment/AgentQuoteEditorModal';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, val: string) => {
      map.set(key, val);
    },
  };
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 8801,
    name: 'Hasan Bulut',
    currentClub: 'Oud-Heverlee Leuven',
    primaryPosition: 'AM (C)',
    age: 20,
    nationality: 'BEL',
    personality: 'Balanced',
    currentWagePw: 100,
    demandedWageEur: 0,
    transferValue: 180000,
    transferValueState: 'ok',
    isFreeAgent: false,
    isLoanCandidate: true,
    contractExpiryMonths: 32,
    expires: '2030-06-30',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      jumpingReach: 10,
      determination: 14,
      passing: 14,
      finishing: 13,
      tackling: 8,
      firstTouch: 14,
      decisions: 14,
      workRate: 14,
      offTheBall: 14,
    },
    ...overrides,
  };
}

test('R142: shortlistAgentQuotes validates storage cleanly and survives corrupt JSON', () => {
  const storage = createMemoryStorage();
  storage.setItem(SHORTLIST_AGENT_QUOTES_KEY, '{broken');
  assert.deepEqual(readShortlistAgentQuotes(storage), {});

  storage.setItem(
    SHORTLIST_AGENT_QUOTES_KEY,
    JSON.stringify({
      bad: { targetUid: -1, interest: 'maybe', dealType: 'invalid' },
      good: {
        targetUid: 8801,
        interest: 'interested',
        dealType: 'loan_1yr',
        quotedWagePw: 250,
        quotedFee: 0,
        notes: 'Wants Regular Starter',
        updatedAt: '2026-12-02',
      },
    }),
  );
  const parsed = readShortlistAgentQuotes(storage);
  assert.equal(Object.keys(parsed).length, 1);
  assert.equal(parsed['8801']?.quotedWagePw, 250);
  assert.equal(parsed['8801']?.interest, 'interested');
});

test('R142: upsert, remove, applyAgentQuotesToTargets, and formatAgentQuotesForAnalyst work end-to-end', () => {
  const storage = createMemoryStorage();
  const bulut = makeTarget();

  let quotes = upsertShortlistAgentQuote(
    {},
    {
      targetUid: 8801,
      interest: 'interested',
      dealType: 'loan_1yr',
      quotedWagePw: 250,
      quotedFee: 0,
      notes: 'Regular Starter promise',
      updatedAt: '2026-12-02',
    },
  );
  writeShortlistAgentQuotes(quotes, storage);
  assert.equal(readShortlistAgentQuotes(storage)['8801']?.quotedWagePw, 250);

  const badge = formatAgentQuoteBadge(quotes['8801']);
  assert.equal(badge.tone, 'emerald');
  assert.match(badge.label, /Agent: Interested · 1-Yr Loan · £250\/wk/);

  const overlaid = applyAgentQuotesToTargets([bulut], quotes);
  assert.equal(overlaid[0].demandedWageEur, 250);
  // Original save target object is never mutated
  assert.equal(bulut.demandedWageEur, 0);

  const analystBlock = formatAgentQuotesForAnalyst([bulut], quotes);
  assert.ok(analystBlock);
  assert.match(analystBlock, /VERIFIED FM27 AGENT QUOTES/);
  assert.match(analystBlock, /Hasan Bulut/);
  assert.match(analystBlock, /£250\/wk/);

  const notInterestedBadge = formatAgentQuoteBadge({
    ...quotes['8801'],
    interest: 'not_interested',
  });
  assert.equal(notInterestedBadge.tone, 'rose');
  assert.equal(notInterestedBadge.label, 'Agent: Not Interested');

  quotes = removeShortlistAgentQuote(quotes, 8801);
  assert.equal(formatAgentQuotesForAnalyst([bulut], quotes), null);
});

test('R142: AgentQuoteEditorModal renders Interest, Deal Type, and Quoted Wage controls cleanly', () => {
  const html = renderToStaticMarkup(
    React.createElement(AgentQuoteEditorModal, {
      target: makeTarget(),
      existingQuote: null,
      onClose: () => undefined,
      onSave: () => undefined,
      onClear: () => undefined,
    }),
  );
  assert.match(html, /Log FM27 Agent Quote/);
  assert.match(html, /Hasan Bulut/);
  assert.match(html, /Interested/);
  assert.match(html, /Not Interested/);
  assert.match(html, /1-Yr Loan/);
  assert.match(html, /Save Quote/);
});
