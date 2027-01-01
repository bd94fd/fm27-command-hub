/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { CurrencyProvider } from '../../context/CurrencyContext';
import type { PlayerRecord, ShortlistRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type {
  ShortlistAuditSummary,
  ShortlistTargetAdvice,
} from '../../utils/shortlistAdviceEngine';
import {
  normalizeShortlistAgentQuotes,
  normalizeSingleAgentQuote,
} from '../../utils/shortlistAgentQuotesSchema';
import {
  formatAgentQuoteBadge,
  upsertShortlistAgentQuote,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
} from '../../utils/shortlistAgentQuotes';
import {
  getShortlistUnavailableReason,
  isShortlistTargetUnavailableOrDismissed,
} from '../../utils/shortlistFilterEngine';
import { buildProgressionSnapshot, saveProgressionArchive } from '../../utils/progressionDiff';
import { AgentQuoteEditorModal } from './AgentQuoteEditorModal';
import { ShortlistView } from './ShortlistView';

function makePlayer(uid: number, name: string): PlayerRecord {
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
    expires: '2028-06-30',
    contractExpiryMonths: 18,
    nation: 'England',
    wagePw: 1200,
    status: 'Starter',
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Pressing Midfielder',
    notes: '',
    attributes: { pace: 13, passing: 14, vision: 14, stamina: 14 },
  };
}

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string },
): RecruitmentTarget {
  return {
    age: 23,
    nationality: 'England',
    primaryPosition: 'MC',
    currentClub: 'Bristol Rovers',
    currentWagePw: 1200,
    transferValue: 300_000,
    transferValueState: 'ok',
    demandedWageEur: 1200,
    contractExpiryMonths: 18,
    isFreeAgent: false,
    personality: 'Resolute',
    secondaryPositions: [],
    attributes: { passing: 15, vision: 15, firstTouch: 14, decisions: 14, stamina: 14 },
    ...overrides,
  };
}

function makeAdvice(target: RecruitmentTarget): ShortlistTargetAdvice {
  return {
    target,
    syntheticPlayer: makePlayer(target.uid, target.name),
    bucketCode: 'CM',
    exactSlot: 'MC',
    tier: 'direct_xi_upgrade',
    tierLabel: 'Direct XI Upgrade',
    badgeTone: 'emerald',
    priorityScore: 85,
    isActionable: true,
    bestIpRole: 'Deep-Lying Playmaker',
    bestOopRole: 'Pressing Midfielder',
    ipRoleFitPct: 84,
    oopRoleFitPct: 80,
    dnaFitPct: 82,
    archetypeName: 'Tempo Controller',
    archetypeScore: 82,
    targetIncumbent: null,
    incumbentRoleLabel: 'First-Team Starter',
    comparison: null,
    footballDelta: 4,
    budget: {
      passesBudgetGate: true,
      dealRoute: 'cash_fee',
      estimatedFee: target.transferValue ?? 0,
      feeLabel: '£300K',
      expectedWagePw: 1200,
      netWeeklyWageDelta: -100,
      budgetSummary: 'Within budget',
      whenViableNote: null,
    },
    character: {
      modifier: 2,
      personalityLabel: 'Resolute',
      positiveSignals: ['Resolute'],
      riskSignals: [],
      traitNotes: [],
      hasSeriousRedFlag: false,
    },
    matchedNeed: null,
    headline: 'Immediate upgrade in midfield',
    howFitsNow: 'Steps straight into the starting XI.',
    howFitsFuture: 'Prime years ahead.',
    whyUpgradeOrHold: 'Stronger passing and composure than current starter.',
    dealStructureAdvice: 'Cash fee within remaining budget.',
  };
}

function makeAudit(items: ShortlistTargetAdvice[]): ShortlistAuditSummary {
  return {
    items,
    byBucketCode: { GK: [], RB: [], CB: [], LB: [], DM: [], CM: items, AM: [], W: [], ST: [] },
    bySquadPlayerId: {},
    directUpgrades: items,
    gapFillersNow: [],
    cheaperBackups: [],
    futureSuccessors: [],
    budgetBlocked: [],
    belowLevel: [],
    actionableCount: items.length,
    loanViableTargets: [],
  };
}

describe('R367: shortlist dismissal schema, default exclusion, quick actions, and watchlist diff badges', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ url: 'http://localhost/' });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('normalizeSingleAgentQuote validates all 5 dismissReason values and drops invalid values', () => {
    for (const reason of [
      'unwilling',
      'too_expensive',
      'wrong_profile',
      'signed_elsewhere',
      'other',
    ] as const) {
      const clean = normalizeSingleAgentQuote({
        targetUid: 101,
        interest: 'not_interested',
        dealType: 'permanent',
        quotedWagePw: 2000,
        quotedFee: 100000,
        updatedAt: '2026-12-01',
        dismissReason: reason,
        dismissedAt: '2026-12-01',
      });
      assert.ok(clean);
      assert.equal(clean.dismissReason, reason);
      assert.equal(clean.dismissedAt, '2026-12-01');
    }

    const withInvalid = normalizeSingleAgentQuote({
      targetUid: 102,
      interest: 'unsure',
      dealType: 'loan_1yr',
      quotedWagePw: null,
      quotedFee: null,
      updatedAt: '2026-12-01',
      dismissReason: 'bogus_reason',
      dismissedAt: '2026-12-01',
    });
    assert.ok(withInvalid);
    assert.equal(withInvalid.dismissReason, undefined);
    assert.equal(withInvalid.dismissedAt, undefined);

    const map = normalizeShortlistAgentQuotes({
      '101': {
        targetUid: 101,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: null,
        updatedAt: '2026-12-01',
        dismissReason: 'too_expensive',
        dismissedAt: '2026-12-01',
      },
    });
    assert.equal(map['101']?.dismissReason, 'too_expensive');
    assert.equal(formatAgentQuoteBadge(map['101']!).label, 'Dismissed · Too Expensive');

    const upserted = upsertShortlistAgentQuote({}, map['101']!);
    assert.equal(upserted['101']?.dismissReason, 'too_expensive');
  });

  test('isShortlistTargetUnavailableOrDismissed flags capped, not_interested, and dismissed targets', () => {
    const okTarget = makeTarget({ uid: 1, name: 'Active Target', transferValueState: 'ok' });
    const cappedTarget = makeTarget({
      uid: 2,
      name: 'Capped Target',
      transferValueState: 'capped',
    });

    assert.equal(isShortlistTargetUnavailableOrDismissed(okTarget, null), false);
    assert.equal(getShortlistUnavailableReason(cappedTarget, null), 'not_for_sale');
    assert.equal(
      getShortlistUnavailableReason(okTarget, {
        targetUid: 1,
        interest: 'not_interested',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: null,
        updatedAt: '2026-12-01',
      }),
      'not_interested',
    );
    assert.equal(
      getShortlistUnavailableReason(okTarget, {
        targetUid: 1,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: null,
        updatedAt: '2026-12-01',
        dismissReason: 'wrong_profile',
        dismissedAt: '2026-12-01',
      }),
      'dismissed',
    );
  });

  test('AgentQuoteEditorModal shows reason picker when marking not_interested and saves dismissReason', () => {
    const target = makeTarget({ uid: 201, name: 'Owen Brooks' });
    let savedQuote: ShortlistAgentQuote | null = null;

    render(
      <CurrencyProvider currencySymbol="£">
        <AgentQuoteEditorModal
          target={target}
          existingQuote={null}
          onClose={() => {}}
          onSave={(q) => {
            savedQuote = q;
          }}
          onClear={() => {}}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Not Interested' }));
    assert.ok(screen.getByRole('group', { name: 'Dismissal reason' }));
    fireEvent.click(screen.getByRole('button', { name: 'Too Expensive' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Quote' }));

    assert.ok(savedQuote);
    assert.equal((savedQuote as ShortlistAgentQuote).interest, 'not_interested');
    assert.equal((savedQuote as ShortlistAgentQuote).dismissReason, 'too_expensive');
    assert.ok((savedQuote as ShortlistAgentQuote).dismissedAt);
  });

  test('R761: AgentQuoteEditorModal uses rem-scaled auto-fit grids and min-w-0/max-w-full form bounds', () => {
    const target = makeTarget({ uid: 202, name: 'Estevao Willian' });

    render(
      <CurrencyProvider currencySymbol="£">
        <AgentQuoteEditorModal
          target={target}
          existingQuote={null}
          onClose={() => {}}
          onSave={() => {}}
          onClear={() => {}}
        />
      </CurrencyProvider>,
    );

    const form = harness.document.querySelector('form');
    assert.ok(form, 'Expected agent quote form to render');
    const formTokens = form.className.split(/\s+/);
    assert.ok(formTokens.includes('min-w-0'));
    assert.ok(formTokens.includes('max-w-full'));

    const interestBtn = screen.getByRole('button', { name: 'Interested' });
    const interestGrid = interestBtn.parentElement;
    assert.ok(interestGrid);
    const interestGridTokens = interestGrid.className.split(/\s+/);
    assert.ok(
      interestGridTokens.includes('grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))]'),
    );
    assert.equal(interestGridTokens.includes('grid-cols-3'), false);

    const dealBtn = screen.getByRole('button', { name: 'Permanent' });
    const dealGrid = dealBtn.parentElement;
    assert.ok(dealGrid);
    const dealGridTokens = dealGrid.className.split(/\s+/);
    assert.ok(dealGridTokens.includes('grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))]'));
    assert.equal(dealGridTokens.includes('grid-cols-3'), false);

    for (const label of [
      'Interested',
      'Unsure',
      'Not Interested',
      'Free',
      '1-Yr Loan',
      'Permanent',
    ]) {
      const btn = screen.getByRole('button', { name: label });
      const tokens = btn.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-[44px]'), `"${label}" must keep 44px mobile touch height`);
      assert.ok(tokens.includes('min-w-0'), `"${label}" must include min-w-0`);
    }
  });

  test('ShortlistView hides unavailable/dismissed targets by default, toggles reveal with count, and supports quick dismiss/restore', () => {
    const activeTarget = makeTarget({ uid: 301, name: 'Active Midfielder' });
    const cappedTarget = makeTarget({
      uid: 302,
      name: 'Not For Sale Star',
      transferValueState: 'capped',
    });
    const dismissedTarget = makeTarget({ uid: 303, name: 'Dismissed Target' });

    const quotes: ShortlistAgentQuoteMap = {
      '303': {
        targetUid: 303,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: null,
        updatedAt: '2026-12-01',
        dismissReason: 'signed_elsewhere',
        dismissedAt: '2026-12-01',
      },
    };

    let savedQuote: ShortlistAgentQuote | null = null;
    let clearedUid: number | null = null;

    render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={makeAudit([
            makeAdvice(activeTarget),
            makeAdvice(cappedTarget),
            makeAdvice(dismissedTarget),
          ])}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          agentQuotes={quotes}
          onSaveAgentQuote={(q) => {
            savedQuote = q;
          }}
          onClearAgentQuote={(uid) => {
            clearedUid = uid;
          }}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CurrencyProvider>,
    );

    // Active target is visible; capped & dismissed are hidden by default
    assert.ok(screen.getByText('Active Midfielder'));
    assert.equal(screen.queryByText('Not For Sale Star'), null);
    assert.equal(screen.queryByText('Dismissed Target'), null);

    // Quick dismiss on active card
    fireEvent.click(
      screen.getByRole('button', { name: 'Dismiss Active Midfielder from active shortlist' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Wrong Profile' }));
    assert.ok(savedQuote);
    assert.equal((savedQuote as ShortlistAgentQuote).targetUid, 301);
    assert.equal((savedQuote as ShortlistAgentQuote).dismissReason, 'wrong_profile');

    // Toggle Show Hidden (2) to reveal capped & dismissed cards
    const toggleBtn = screen.getByRole('button', { name: /Show Hidden \(2\)/i });
    fireEvent.click(toggleBtn);
    assert.ok(screen.getByText('Not For Sale Star'));
    assert.ok(screen.getByText('Dismissed Target'));

    // Quick restore on dismissed card clears quote
    fireEvent.click(
      screen.getByRole('button', { name: 'Restore Dismissed Target to active shortlist' }),
    );
    assert.equal(clearedUid, 303);
  });

  test('ShortlistView shows explicit Reveal Hidden Targets CTA when every target is hidden and filters custom lists too', () => {
    const cappedOnly = makeTarget({
      uid: 401,
      name: 'Only Capped Target',
      transferValueState: 'capped',
    });
    const customLists: ShortlistRecord[] = [
      {
        id: 'list-1',
        name: 'Priority Targets',
        description: 'Custom shortlist',
        playerIds: ['401'],
        createdAt: '2026-12-01',
      },
    ];

    render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={makeAudit([makeAdvice(cappedOnly)])}
          trackedTargets={[]}
          shortlists={customLists}
          clubName="KVV Zelzate"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CurrencyProvider>,
    );

    assert.equal(screen.queryByText('Only Capped Target'), null);
    const revealBtn = screen.getByRole('button', { name: 'Reveal 1 Hidden Target' });
    fireEvent.click(revealBtn);
    assert.ok(screen.getByText('Only Capped Target'));
  });

  test('ShortlistView renders compact watchlist diff badges from progression archive snapshots', async () => {
    const squad = [makePlayer(5001, 'Squad Player')];
    const baseTarget = makeTarget({
      uid: 501,
      name: 'Watchlist Target',
      currentClub: 'Westerlo',
      transferValue: 600_000,
      contractExpiryMonths: 14,
    });
    const latestTarget = makeTarget({
      uid: 501,
      name: 'Watchlist Target',
      currentClub: 'KV Mechelen',
      transferValue: 400_000,
      contractExpiryMonths: 10,
    });

    const snap1 = buildProgressionSnapshot(
      '2026-09-01',
      'KVV Zelzate',
      squad,
      '2026-09-01T00:00:00Z',
      [baseTarget],
    );
    const snap2 = buildProgressionSnapshot(
      '2026-12-01',
      'KVV Zelzate',
      squad,
      '2026-12-01T00:00:00Z',
      [latestTarget],
    );
    saveProgressionArchive([snap1, snap2]);

    render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={makeAudit([makeAdvice(latestTarget)])}
          trackedTargets={[]}
          clubName="KVV Zelzate"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CurrencyProvider>,
    );

    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.ok(screen.getByText(/Price -£200K/));
    // R937: Secondary save-diff pills beyond STATUS_PILL_CAPS.card (2) collapse into the "+N more" popover
    const overflowBtn = screen.getByRole('button', { name: /Show 2 more status tags/i });
    fireEvent.click(overflowBtn);
    assert.ok(screen.getByText('Expiring ≤12m'));
    assert.ok(screen.getByText('Moved → KV Mechelen'));
  });

  test('R455: chip counts and Budget-Ready Moves header exclude dismissed/unavailable targets until Show Hidden is toggled, and Pinned stays scoped to active list', () => {
    const activeTarget = makeTarget({ uid: 601, name: 'Visible Starter' });
    const dismissedTarget = makeTarget({ uid: 602, name: 'Dismissed Starter' });
    const marketPinnedOnly = makeTarget({
      uid: 603,
      name: 'Market Pinned Target',
      shortlistOrigin: 'save_market_scan',
      contractExpiryMonths: 4,
    });

    const quotes: ShortlistAgentQuoteMap = {
      '602': {
        targetUid: 602,
        interest: 'unsure',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: null,
        updatedAt: '2026-12-01',
        dismissReason: 'too_expensive',
        dismissedAt: '2026-12-01',
      },
    };

    render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={makeAudit([
            makeAdvice(activeTarget),
            makeAdvice(dismissedTarget),
            makeAdvice(marketPinnedOnly),
          ])}
          trackedTargets={[activeTarget, dismissedTarget, marketPinnedOnly]}
          clubName="KVV Zelzate"
          agentQuotes={quotes}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CurrencyProvider>,
    );

    // Open Filters drawer to inspect non-zero Recommendation Tier chips (R953)
    fireEvent.click(screen.getByRole('button', { name: /^Filters/i }));

    // Only 1 visible In-Game target; dismissedTarget is hidden and marketPinnedOnly is in Expiring Market
    assert.ok(screen.getByRole('button', { name: 'All (1)' }));
    assert.ok(screen.getByRole('button', { name: 'Upgrades for XI (1)' }));
    assert.ok(screen.getByRole('button', { name: 'Budget-Ready (1)' }));
    assert.ok(screen.getByRole('button', { name: '★ Pinned (1)' }));
    assert.ok(screen.getByText('1 Budget-Ready Moves'));

    // Toggling Show Hidden restores dismissedTarget across all chips and header badge,
    // while marketPinnedOnly still does not inflate In-Game Pinned count
    fireEvent.click(screen.getByRole('button', { name: /Show Hidden \(1\)/i }));
    assert.ok(screen.getByRole('button', { name: 'All (2)' }));
    assert.ok(screen.getByRole('button', { name: 'Upgrades for XI (2)' }));
    assert.ok(screen.getByRole('button', { name: 'Budget-Ready (2)' }));
    assert.ok(screen.getByRole('button', { name: '★ Pinned (2)' }));
    assert.ok(screen.getByText('2 Budget-Ready Moves'));
  });

  test('R840: standard and custom unavailable shortlist cards avoid low-opacity container utilities and use recessed dashed styling with StatusBadge indicators', () => {
    const cappedTarget = makeTarget({
      uid: 701,
      name: 'Capped Unavailable Target',
      transferValueState: 'capped',
    });
    const dismissedTarget = makeTarget({
      uid: 702,
      name: 'Dismissed Unavailable Target',
      transferValueState: 'ok',
    });
    const quotes: ShortlistAgentQuoteMap = {
      '702': {
        targetUid: 702,
        interest: 'not_interested',
        dealType: 'permanent',
        quotedWagePw: null,
        quotedFee: null,
        updatedAt: '2026-12-01',
        dismissReason: 'unwilling',
        dismissedAt: '2026-12-01',
      },
    };
    const customLists: ShortlistRecord[] = [
      {
        id: 'list-r840',
        name: 'Custom Unavailable List',
        description: 'Custom shortlist with unavailable targets',
        playerIds: ['701', '702'],
        createdAt: '2026-12-01',
      },
    ];
    let restoredUid: number | null = null;
    let inspectedName: string | null = null;

    const lowOpacityRe = /\bopacity-(?:50|55|60|65|70|75|80|85|90)\b/;

    render(
      <CurrencyProvider currencySymbol="£">
        <ShortlistView
          shortlistAudit={makeAudit([makeAdvice(cappedTarget), makeAdvice(dismissedTarget)])}
          trackedTargets={[]}
          shortlists={customLists}
          clubName="KVV Zelzate"
          agentQuotes={quotes}
          onClearAgentQuote={(uid) => {
            restoredUid = uid;
          }}
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={(t) => {
            inspectedName = t.name;
          }}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
          compareTrayTargets={[]}
        />
      </CurrencyProvider>,
    );

    // Reveal hidden targets in standard In-Game Shortlist
    const showHiddenBtn = screen.getByRole('button', { name: /Show Hidden \(2\)/i });
    assert.equal(showHiddenBtn.getAttribute('aria-pressed'), 'false');
    fireEvent.click(showHiddenBtn);
    assert.equal(
      screen.getByRole('button', { name: /Show Hidden \(2\)/i }).getAttribute('aria-pressed'),
      'true',
    );

    const standardArticles = [
      screen.getByRole('button', { name: 'Capped Unavailable Target' }).closest('article'),
      screen.getByRole('button', { name: 'Dismissed Unavailable Target' }).closest('article'),
    ];
    for (const article of standardArticles) {
      assert.ok(article, 'Expected <article> container for standard unavailable card');
      assert.equal(
        lowOpacityRe.test(article.className),
        false,
        `Standard unavailable card must not apply low-opacity container utility: ${article.className}`,
      );
      assert.match(article.className, /\bsurface-recessed\b/);
      assert.match(article.className, /\bborder-dashed\b/);
    }
    assert.ok(screen.getByText('Not For Sale'));
    assert.ok(screen.getByText(/Dismissed/));

    // Verify Select, Inspect, and Restore remain operable on standard unavailable cards
    const selectCheckbox = screen.getByLabelText('Select Capped Unavailable Target');
    fireEvent.click(selectCheckbox);
    const selectedArticle = screen
      .getByRole('button', { name: 'Capped Unavailable Target' })
      .closest('article');
    assert.match(selectedArticle?.className ?? '', /\bborder-emerald-500\/70\b/);

    fireEvent.click(screen.getByRole('button', { name: 'Capped Unavailable Target' }));
    assert.equal(inspectedName, 'Capped Unavailable Target');
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Restore Dismissed Unavailable Target to active shortlist',
      }),
    );
    assert.equal(restoredUid, 702);

    // Switch to Custom Shortlist and verify custom unavailable cards also avoid low-opacity utilities
    fireEvent.click(screen.getByRole('button', { name: /Custom Unavailable List/i }));
    const customArticles = [
      screen.getByRole('button', { name: 'Capped Unavailable Target' }).closest('article'),
      screen.getByRole('button', { name: 'Dismissed Unavailable Target' }).closest('article'),
    ];
    for (const article of customArticles) {
      assert.ok(article, 'Expected <article> container for custom unavailable card');
      assert.equal(
        lowOpacityRe.test(article.className),
        false,
        `Custom unavailable card must not apply low-opacity container utility: ${article.className}`,
      );
      assert.match(article.className, /\bsurface-recessed\b/);
    }
    // Custom dismissed card displays its StatusBadge alongside Not For Sale on capped card
    assert.ok(screen.getByText('Not For Sale'));
    assert.ok(screen.getByText(/Dismissed/));
  });

  test('AgentQuoteEditorModal handles null target, free/loan deal modes, validation errors, dismiss toggle, and Clear action', () => {
    const saved: ShortlistAgentQuote[] = [];
    const cleared: number[] = [];
    let closedCount = 0;

    // Null target renders nothing
    const { rerender } = render(
      <CurrencyProvider currencySymbol="£">
        <AgentQuoteEditorModal
          target={null}
          existingQuote={null}
          onClose={() => {
            closedCount += 1;
          }}
          onSave={(q) => saved.push(q)}
          onClear={(uid) => cleared.push(uid)}
        />
      </CurrencyProvider>,
    );
    assert.equal(screen.queryByText(/Log FM27 Agent Quote/i), null);

    // Loan candidate target with invalid input -> validation error -> valid free-agent submit
    const loanTarget = makeTarget({
      uid: 801,
      name: 'Loan Prospect',
      isLoanCandidate: true,
    });
    rerender(
      <CurrencyProvider currencySymbol="£">
        <AgentQuoteEditorModal
          target={loanTarget}
          existingQuote={null}
          saveDate="2027-03-14"
          clubName="Arsenal FC"
          wageBudgetWeekly={500_000}
          onClose={() => {
            closedCount += 1;
          }}
          onSave={(q) => saved.push(q)}
          onClear={(uid) => cleared.push(uid)}
        />
      </CurrencyProvider>,
    );

    // Loan deal type defaults for loan candidate — exercise wage & fee validation errors
    const wageInput = screen.getByLabelText(/Our Weekly Wage Share/i);
    fireEvent.change(wageInput, { target: { value: 'not-a-number' } });
    const feeInput = screen.getByLabelText(/Monthly Loan Fee/i);
    fireEvent.change(feeInput, { target: { value: 'bad-fee' } });
    assert.equal(screen.getAllByRole('alert').length, 2);
    fireEvent.change(feeInput, { target: { value: '2.5k' } });

    // Switch to Free deal type and toggle dismiss picker on & off
    fireEvent.click(screen.getByRole('button', { name: /^Free$/i }));
    fireEvent.change(screen.getByLabelText(/Quoted Wage Demand/i), { target: { value: '1.2k' } });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Target' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear Dismissal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Quote' }));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].dealType, 'free');
    assert.equal(saved[0].quotedFee, 0);

    // Existing quote with Clear button
    const existing: ShortlistAgentQuote = {
      targetUid: 801,
      interest: 'unsure',
      dealType: 'permanent',
      quotedWagePw: 2000,
      quotedFee: 100_000,
      notes: 'Needs regular football',
      updatedAt: '2027-03-10',
    };
    rerender(
      <CurrencyProvider currencySymbol="£">
        <AgentQuoteEditorModal
          target={loanTarget}
          existingQuote={existing}
          onClose={() => {
            closedCount += 1;
          }}
          onSave={(q) => saved.push(q)}
          onClear={(uid) => cleared.push(uid)}
        />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Clear$/i }));
    assert.deepEqual(cleared, [801]);
    assert.ok(closedCount >= 2);
  });
});
