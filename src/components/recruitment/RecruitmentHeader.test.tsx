/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { makeComponentSquad } from '../../test/componentFixtures';
import type { RecruitmentTarget } from '../../types/fmSave';
import { buildSquadTransferAudit } from '../../utils/transferAudit';
import type { AuditView } from './recruitmentTypes';
import { RecruitmentHeader } from './RecruitmentHeader';

describe('R723 RecruitmentHeader interactions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('supports squad scope toggles, Knowledge Base launch, sub-tab switches, and layout modes (header, rail, full)', () => {
    const players = makeComponentSquad();
    const audit = buildSquadTransferAudit(players, '15/08/2026', undefined, undefined);
    const scopeChanges: boolean[] = [];
    const kbQueries: Array<string | undefined> = [];
    const viewChanges: AuditView[] = [];

    const scoutedTargets: RecruitmentTarget[] = [
      {
        uid: 8001,
        name: 'Target One',
        age: 21,
        nationality: 'BEL',
        primaryPosition: 'ST (C)',
        currentClub: 'KSC Lokeren',
        shortlistOrigin: 'in_game_shortlist',
        currentWagePw: 1200,
        transferValue: 250_000,
        isFreeAgent: false,
        contractExpiryMonths: 14,
        demandedWageEur: 1300,
        attributes: {},
      },
    ];

    const baseProps = {
      clubName: 'KVV Zelzate',
      saveDate: '15/08/2026',
      youthReservesCount: 3,
      includeYouthInAudit: false,
      setIncludeYouthInAudit: (v: boolean) => scopeChanges.push(v),
      firstTeamPlayers: players.slice(0, 11),
      players,
      transferWindows: null,
      financialRunway: null,
      audit,
      registrationCheck: null,
      competitionRules: null,
      thinPositions: [],
      successionGapPositions: [],
      view: 'decisions' as AuditView,
      setView: (v: AuditView) => viewChanges.push(v),
      scopedPlayerAdvice: audit.playerAdvice,
      expiringPlayerCount: 2,
      expiringStaffCount: 1,
      scoutedTargets,
      trackedTargets: scoutedTargets,
      relegatedClubsCount: 2,
      onOpenKnowledgeBase: (q?: string) => kbQueries.push(q),
    };

    // 1. Header layout mode
    const view = render(<RecruitmentHeader {...baseProps} layoutMode="header" />);
    const scopeGroup = screen.getByRole('group', { name: 'Squad audit scope' });
    const scopeGroupTokens = scopeGroup.className.split(/\s+/);
    assert.ok(scopeGroupTokens.includes('flex-wrap'));
    assert.ok(scopeGroupTokens.includes('min-w-0'));
    assert.ok(scopeGroupTokens.includes('max-w-full'));
    assert.equal(scopeGroupTokens.includes('shrink-0'), false);

    const allSquadBtn = screen.getByRole('button', { name: /All Squad/i });
    const firstTeamBtn = screen.getByRole('button', { name: /First Team/i });
    for (const btn of [firstTeamBtn, allSquadBtn]) {
      const tokens = btn.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-[44px]'));
      assert.ok(tokens.includes('whitespace-normal'));
      assert.ok(tokens.includes('max-w-full'));
    }

    fireEvent.click(allSquadBtn);
    fireEvent.click(firstTeamBtn);
    assert.deepEqual(scopeChanges, [true, false]);

    fireEvent.click(screen.getByRole('button', { name: /FM27 Why/i }));
    assert.deepEqual(kbQueries, ['recruitment SCR contracts']);

    fireEvent.click(screen.getByRole('tab', { name: /Shortlist/i }));
    assert.deepEqual(viewChanges, ['shortlist']);

    // Expand mobile strategy summary bar in header mode
    const summaryToggle = screen.getByRole('button', { name: /players ≤12m/i });
    fireEvent.click(summaryToggle);
    assert.equal(summaryToggle.getAttribute('aria-expanded'), 'true');

    // 2. Rail layout mode
    view.rerender(<RecruitmentHeader {...baseProps} layoutMode="rail" />);
    assert.ok(screen.getAllByText(/Club Strategy/i).length >= 1);

    // 3. Full layout mode (mobile viewport) — state persists as expanded, clicking collapses it
    harness.matchMedia.setMatches((q) => q.includes('max-width: 767px'));
    view.rerender(
      <RecruitmentHeader {...baseProps} layoutMode="full" includeYouthInAudit={true} />,
    );
    const fullSummaryToggle = screen.getByRole('button', { name: /players ≤12m/i });
    assert.equal(fullSummaryToggle.getAttribute('aria-expanded'), 'true');
    fireEvent.click(fullSummaryToggle);
    assert.equal(fullSummaryToggle.getAttribute('aria-expanded'), 'false');

    fireEvent.click(screen.getByRole('button', { name: /FM27 Why/i }));
    assert.equal(kbQueries.length, 2);
  });

  test('R764: renders reconciled transfer budget and pending-bid exposure in the rail and summary strip', () => {
    const players = makeComponentSquad();
    const audit = buildSquadTransferAudit(players, '15/08/2027', {
      balanceNum: 10_000_000,
      wagePayrollWeekly: 25_000,
      wageBudgetWeekly: 40_000,
      transferBudgetRemaining: 5_000_000,
    });

    render(
      <RecruitmentHeader
        clubName="KVV Zelzate"
        saveDate="15/08/2027"
        youthReservesCount={0}
        includeYouthInAudit={false}
        setIncludeYouthInAudit={() => {}}
        firstTeamPlayers={players}
        players={players}
        transferWindows={null}
        agreedDeals={[
          {
            playerUid: 501,
            playerName: 'Agreed Midfielder',
            position: 'MC',
            age: 22,
            fromClub: 'Genk',
            dealType: 'transfer',
            transferDate: '2028-01-01',
            weeklyWage: 5_000,
            transferFee: 1_500_000,
          },
        ]}
        activeTransferOffers={[
          {
            id: 502,
            direction: 'incoming',
            playerUid: 502,
            playerName: 'Pending Winger',
            otherClubName: 'Anderlecht',
            fee: 2_000_000,
            status: 'Pending',
          },
        ]}
        financialRunway={null}
        audit={audit}
        registrationCheck={null}
        competitionRules={null}
        thinPositions={[]}
        successionGapPositions={[]}
        view="decisions"
        setView={() => {}}
        scopedPlayerAdvice={audit.playerAdvice}
        expiringPlayerCount={0}
        expiringStaffCount={0}
        scoutedTargets={[]}
        trackedTargets={[]}
        layoutMode="rail"
      />,
    );

    // Stage 2: £5.0M - £1.5M = £3.5M; Stage 3: £3.5M - £2.0M = £1.5M
    assert.ok(screen.getAllByText(/£3\.50?M/).length >= 1);
    assert.ok(screen.getAllByText(/£1\.50?M/).length >= 1);

    // R838: Active Bids StatusBadge wraps cleanly inside a min-w-0 container
    const activeBidsBadge = screen.getByText(/Active Bids \(1\)/i);
    assert.ok(activeBidsBadge.className.split(/\s+/).includes('whitespace-normal'));
    assert.ok(activeBidsBadge.className.split(/\s+/).includes('max-w-full'));
    assert.ok(activeBidsBadge.parentElement?.className.split(/\s+/).includes('min-w-0'));
  });

  test('MobileSummaryBar wraps secondary status text without truncation in header and full modes', () => {
    const players = makeComponentSquad();
    const audit = buildSquadTransferAudit(players, '15/08/2027', {
      balanceNum: 112_400_000,
      wagePayrollWeekly: 25_000,
      wageBudgetWeekly: 40_000,
      transferBudgetRemaining: 50_000_000,
    });

    const commonProps = {
      clubName: 'Arsenal',
      saveDate: '15/08/2027',
      youthReservesCount: 0,
      includeYouthInAudit: false,
      setIncludeYouthInAudit: () => {},
      firstTeamPlayers: players,
      players,
      transferWindows: null,
      financialRunway: null,
      audit,
      registrationCheck: null,
      competitionRules: null,
      thinPositions: [],
      successionGapPositions: [],
      view: 'decisions' as AuditView,
      setView: () => {},
      scopedPlayerAdvice: audit.playerAdvice,
      expiringPlayerCount: 5,
      expiringStaffCount: 0,
      scoutedTargets: [],
      trackedTargets: [],
    };

    const view = render(<RecruitmentHeader {...commonProps} layoutMode="header" />);
    for (const mode of ['header', 'full'] as const) {
      if (mode === 'full') {
        view.rerender(<RecruitmentHeader {...commonProps} layoutMode="full" />);
      }
      const summaryBtn = screen.getByRole('button', { name: /players ≤12m/i });
      const btnTokens = summaryBtn.className.split(/\s+/);
      assert.ok(btnTokens.includes('flex-wrap'));
      assert.ok(btnTokens.includes('gap-x-2'));
      assert.ok(btnTokens.includes('gap-y-1'));

      const secondarySpan = Array.from<HTMLElement>(summaryBtn.querySelectorAll('span')).find(
        (el) => /players ≤12m/i.test(el.textContent ?? '') && !el.querySelector('span'),
      );
      assert.ok(secondarySpan);
      const secondaryTokens = secondarySpan.className.split(/\s+/);
      assert.ok(secondaryTokens.includes('min-w-0'));
      assert.ok(secondaryTokens.includes('break-words'));
      assert.equal(secondaryTokens.includes('truncate'), false);

      const contentWrapper = secondarySpan.parentElement;
      assert.ok(contentWrapper);
      const wrapperTokens = contentWrapper.className.split(/\s+/);
      assert.ok(wrapperTokens.includes('flex-wrap'));
      assert.ok(wrapperTokens.includes('flex-1'));
      assert.ok(wrapperTokens.includes('min-w-0'));
      assert.equal(wrapperTokens.includes('truncate'), false);

      const toggleLabel = Array.from<HTMLElement>(summaryBtn.querySelectorAll('span')).find((el) =>
        /^(Summary|Hide)$/.test((el.textContent ?? '').trim()),
      );
      assert.ok(toggleLabel);
      assert.ok(toggleLabel.className.split(/\s+/).includes('ml-auto'));
    }
  });
});
