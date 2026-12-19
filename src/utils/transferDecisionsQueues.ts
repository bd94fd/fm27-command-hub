/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure Action-First Transfers Decisions Queue builder (R139).
 * Groups expiring contracts, move-on / wage relief candidates, loan decisions,
 * and positional gaps into 4 ordered queues and selects the first non-empty
 * urgent queue to open by default. Zero fake data and zero raw CA/PA.
 */

import type {
  PlayerAdviceItem,
  PositionalNeed,
  SquadAudit,
} from '../components/recruitment/recruitmentTypes';

export type DecisionQueueId = 'expiring' | 'sell_high' | 'move_on' | 'loans' | 'gaps';

export interface TransferDecisionsSummary {
  expiringCount: number;
  sellHighCount?: number;
  moveOnItems: PlayerAdviceItem[];
  moveOnWeeklySavings: number;
  loansCount: number;
  gapsCount: number;
  totalActionableCount: number;
  defaultOpenQueue: DecisionQueueId;
}

const MOVE_ON_VERDICTS = new Set(['Sell / Transfer List', 'Replace Before Selling', 'Let Expire']);

export function buildTransferDecisionsSummary(params: {
  scopedPlayerAdvice: readonly PlayerAdviceItem[];
  audit: SquadAudit;
  /** R158: club-owned players currently away on loan (Loan Watch). */
  loansOutCount?: number;
  /** R521: owned players flagged by the multi-signal sell-high timing engine. */
  sellHighCount?: number;
  expiringPlayerCount: number;
  expiringStaffCount: number;
  thinPositions: readonly PositionalNeed[];
  successionGapPositions: readonly PositionalNeed[];
}): TransferDecisionsSummary {
  const {
    scopedPlayerAdvice,
    audit,
    expiringPlayerCount,
    expiringStaffCount,
    thinPositions,
    successionGapPositions,
  } = params;

  const expiringCount = Math.max(0, expiringPlayerCount) + Math.max(0, expiringStaffCount);
  const sellHighCount = Math.max(0, params.sellHighCount ?? 0);

  const moveOnItems = scopedPlayerAdvice
    .filter((item) => MOVE_ON_VERDICTS.has(item.verdict))
    .sort((a, b) => (b.player.wagePw || 0) - (a.player.wagePw || 0));

  const moveOnWeeklySavings = moveOnItems.reduce((sum, item) => {
    const wage = item.player.wagePw;
    return sum + (typeof wage === 'number' && Number.isFinite(wage) && wage > 0 ? wage : 0);
  }, 0);

  const loansCount =
    audit.loanAdvice.incomingLoanPriorities.length +
    audit.loanAdvice.developmentLoansOut.length +
    audit.loanAdvice.activeLoansMonitor.length +
    (params.loansOutCount ?? 0);

  const gapCodes = new Set<string>();
  for (const pos of thinPositions) gapCodes.add(pos.code);
  for (const pos of successionGapPositions) gapCodes.add(pos.code);
  const gapsCount = gapCodes.size;

  const totalActionableCount =
    expiringCount + sellHighCount + moveOnItems.length + loansCount + gapsCount;

  let defaultOpenQueue: DecisionQueueId = 'expiring';
  if (expiringCount > 0) defaultOpenQueue = 'expiring';
  else if (sellHighCount > 0) defaultOpenQueue = 'sell_high';
  else if (moveOnItems.length > 0) defaultOpenQueue = 'move_on';
  else if (loansCount > 0) defaultOpenQueue = 'loans';
  else if (gapsCount > 0) defaultOpenQueue = 'gaps';

  return {
    expiringCount,
    sellHighCount,
    moveOnItems,
    moveOnWeeklySavings,
    loansCount,
    gapsCount,
    totalActionableCount,
    defaultOpenQueue,
  };
}
